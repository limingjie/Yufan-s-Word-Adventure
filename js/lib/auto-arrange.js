// Auto-arrange word plants: group by kind (species), then level, inside
// the area the plants already occupy. Pure and deterministic so the
// layout can be unit-tested without the 3D scene.
//
// Inputs:
//   plants  [{ wordId, kind, level, col, row, word? }]
//   blocked iterable of "col:row" keys (or { col, row }) that plants must
//           never occupy: buildings, surfaces, items, animals, vehicles.
//   bounds  { minC, maxC, minR, maxR } current field rectangle. It is only
//           a search limit for the rare expansion below, never a source
//           of candidate cells on its own.
//
// Method:
//   1. Candidate cells are exactly the cells plants occupy now, minus
//      blocked cells (a plant grandfathered onto a building/surface
//      cannot stay there). Empty grass elsewhere — however large — is
//      never used, so the plant area keeps its overall shape and place.
//   2. Only when duplicates (several plants sharing a cell), blocked
//      original cells, or unpositioned plants leave fewer candidate
//      cells than plants does the area grow, one cell at a time, by the
//      smallest possible amount: each added cell touches the existing
//      candidate area, preferring holes/notches (most candidate
//      neighbours) so the shape stays compact. The plan reports how many
//      cells were added and why.
//   3. Candidate cells form connected patches (4-neighbour). Patches are
//      taken in geographic order (topmost, then leftmost) and filled in
//      boustrophedon (snake) order, so consecutive plants are neighbours
//      and a level gradient reads along the snake.
//   4. Kind groups are placed whole whenever they fit the rest of a
//      patch: if the next kind is too big for the remaining cells, a
//      later kind that fits is placed there instead of splitting the big
//      kind. A kind is split across patches only when no whole group
//      fits what is left (or the kind itself is bigger than a patch).
//   5. Inside a kind, plants sort by level ascending, then word, then id.

export const AUTO_ARRANGE_KIND_ORDER = [
    "tulip",
    "sunflower",
    "rose",
    "cherry",
    "pine",
    "mushroom",
];

const keyOf = (col, row) => `${col}:${row}`;
const parseKey = (key) => {
    const [col, row] = key.split(":").map(Number);
    return { col, row };
};
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function normalizeBlocked(blocked) {
    const out = new Set();
    for (const entry of blocked || []) {
        if (typeof entry === "string") out.add(entry);
        else if (entry && entry.col != null && entry.row != null)
            out.add(keyOf(entry.col, entry.row));
    }
    return out;
}

function deriveBounds(plants, blocked) {
    let minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
    const see = (c, r) => {
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
    };
    for (const p of plants) if (p.col != null && p.row != null) see(p.col, p.row);
    for (const k of blocked) {
        const { col, row } = parseKey(k);
        if (Number.isFinite(col) && Number.isFinite(row)) see(col, row);
    }
    if (!Number.isFinite(minC)) return { minC: 0, maxC: 0, minR: 0, maxR: 0 };
    return { minC, maxC, minR, maxR };
}

// Grow the candidate set by `deficit` cells, each touching the set so
// far. Holes/notches (most candidate neighbours) fill first, then the
// topmost/leftmost cell, so growth is minimal and deterministic. Cells
// stay inside `rect` while any are available there; the rectangle only
// grows ring by ring when the field itself has no room left. The
// frontier is maintained incrementally so a large garden with a
// three-digit shortfall still plans in milliseconds.
function expandCandidates(candidates, blocked, rect, deficit) {
    let expandedRings = 0;
    let added = 0;
    const inside = (c, r) =>
        c >= rect.minC && c <= rect.maxC && r >= rect.minR && r <= rect.maxR;
    // Frontier: unblocked, non-candidate cells touching the area, with
    // their candidate-neighbour counts.
    const frontier = new Map();
    const touch = (col, row) => {
        for (const [dc, dr] of NEIGHBOURS) {
            const c = col + dc, r = row + dr, k = keyOf(c, r);
            if (blocked.has(k) || candidates.has(k) || !inside(c, r)) continue;
            frontier.set(k, (frontier.get(k) || 0) + 1);
        }
    };
    const addCell = (key) => {
        candidates.add(key);
        frontier.delete(key);
        const { col, row } = parseKey(key);
        touch(col, row);
        added++;
    };
    for (const k of candidates) {
        const { col, row } = parseKey(k);
        touch(col, row);
    }
    if (!candidates.size) {
        // No area yet (no positioned plants): seed the rectangle centre,
        // or the nearest unblocked cell to it, and grow out from there.
        const cc = Math.round((rect.minC + rect.maxC) / 2);
        const cr = Math.round((rect.minR + rect.maxR) / 2);
        if (!blocked.has(keyOf(cc, cr))) frontier.set(keyOf(cc, cr), 1);
    }

    while (added < deficit) {
        if (!frontier.size) {
            // Area boxed in by blocked cells: seed the nearest unblocked
            // cell in the field instead; only grow the field (ring by
            // ring) when it has no unblocked cell left at all.
            let seed = null;
            const anchor = candidates.size
                ? parseKey(candidates.values().next().value)
                : { col: Math.round((rect.minC + rect.maxC) / 2),
                    row: Math.round((rect.minR + rect.maxR) / 2) };
            for (let r = rect.minR; r <= rect.maxR; r++)
                for (let c = rect.minC; c <= rect.maxC; c++) {
                    const k = keyOf(c, r);
                    if (blocked.has(k) || candidates.has(k)) continue;
                    const dist = Math.abs(c - anchor.col) + Math.abs(r - anchor.row);
                    if (!seed || dist < seed.dist ||
                        (dist === seed.dist && (r < seed.row || (r === seed.row && c < seed.col))))
                        seed = { key: k, col: c, row: r, dist };
                }
            if (seed) { addCell(seed.key); continue; }
            rect = {
                minC: rect.minC - 1, maxC: rect.maxC + 1,
                minR: rect.minR - 1, maxR: rect.maxR + 1,
            };
            expandedRings++;
            // The new ring may touch the area; add only ring cells to
            // the frontier (older neighbours are already counted).
            for (const k of candidates) {
                const { col, row } = parseKey(k);
                for (const [dc, dr] of NEIGHBOURS) {
                    const c = col + dc, r = row + dr, nk = keyOf(c, r);
                    const inRing = c === rect.minC || c === rect.maxC ||
                        r === rect.minR || r === rect.maxR;
                    if (!inRing || blocked.has(nk) || candidates.has(nk)) continue;
                    frontier.set(nk, (frontier.get(nk) || 0) + 1);
                }
            }
            continue;
        }
        let best = null;
        for (const [k, neighbours] of frontier) {
            const { col, row } = parseKey(k);
            if (!best || neighbours > best.neighbours ||
                (neighbours === best.neighbours &&
                    (row < best.row || (row === best.row && col < best.col))))
                best = { key: k, col, row, neighbours };
        }
        addCell(best.key);
    }
    return { expandedCells: added, expandedRings, bounds: rect };
}

// Connected patches of candidate cells, geographic order (topmost, then
// leftmost cell) so the result never depends on hash order and kind
// order reads across the garden the way it already lies.
function patches(candidates) {
    const seen = new Set();
    const out = [];
    const sorted = [...candidates].map(parseKey)
        .sort((a, b) => a.row - b.row || a.col - b.col);
    for (const start of sorted) {
        const startKey = keyOf(start.col, start.row);
        if (seen.has(startKey)) continue;
        const cells = [];
        const stack = [start];
        seen.add(startKey);
        while (stack.length) {
            const { col, row } = stack.pop();
            cells.push({ col, row });
            for (const [dc, dr] of NEIGHBOURS) {
                const k = keyOf(col + dc, row + dr);
                if (!candidates.has(k) || seen.has(k)) continue;
                seen.add(k);
                stack.push({ col: col + dc, row: row + dr });
            }
        }
        out.push(cells);
    }
    return out;
}

// Snake order: rows top to bottom, direction alternating per row so the
// end of one row sits beside the start of the next.
function snakeOrder(cells) {
    const byRow = new Map();
    for (const cell of cells) {
        if (!byRow.has(cell.row)) byRow.set(cell.row, []);
        byRow.get(cell.row).push(cell.col);
    }
    const rows = [...byRow.keys()].sort((a, b) => a - b);
    const minRow = rows[0] ?? 0;
    const out = [];
    for (const row of rows) {
        const cols = byRow.get(row).sort((a, b) => a - b);
        if ((row - minRow) % 2 === 1) cols.reverse();
        for (const col of cols) out.push({ col, row });
    }
    return out;
}

export function planAutoArrange({ plants = [], blocked = [], bounds = null } = {}) {
    const blockedSet = normalizeBlocked(blocked);
    const list = [...plants];
    let rect = bounds ? { ...bounds } : deriveBounds(list, blockedSet);

    // The original area: cells plants occupy now. Blocked ones cannot be
    // reused; duplicates collapse to one candidate cell.
    const originalCounts = new Map();
    let unpositioned = 0;
    for (const p of list) {
        if (p.col == null || p.row == null) { unpositioned++; continue; }
        const k = keyOf(p.col, p.row);
        originalCounts.set(k, (originalCounts.get(k) || 0) + 1);
    }
    const candidates = new Set();
    let blockedOriginalCells = 0;
    let blockedPlants = 0;
    for (const [k, count] of originalCounts) {
        if (blockedSet.has(k)) { blockedOriginalCells++; blockedPlants += count; }
        else candidates.add(k);
    }
    const positioned = list.length - unpositioned;
    const duplicatePlants = positioned - originalCounts.size;
    const usableOriginalCells = candidates.size;

    // Grow only by the shortfall duplicates/blocked/unpositioned cause.
    const deficit = list.length - candidates.size;
    let expandedCells = 0;
    let expandedRings = 0;
    if (deficit > 0) {
        ({ expandedCells, expandedRings, bounds: rect } =
            expandCandidates(candidates, blockedSet, rect, deficit));
    }

    const kindRank = (kind) => {
        const i = AUTO_ARRANGE_KIND_ORDER.indexOf(kind);
        return i === -1 ? AUTO_ARRANGE_KIND_ORDER.length : i;
    };
    const byKind = new Map();
    for (const p of list) {
        const kind = p.kind || "unknown";
        if (!byKind.has(kind)) byKind.set(kind, []);
        byKind.get(kind).push(p);
    }
    const groups = [...byKind.entries()]
        .sort(([a], [b]) => kindRank(a) - kindRank(b) || String(a).localeCompare(String(b)))
        .map(([kind, members]) => ({
            kind,
            members: members.sort((a, b) =>
                (a.level ?? 0) - (b.level ?? 0) ||
                String(a.word ?? "").localeCompare(String(b.word ?? "")) ||
                String(a.wordId).localeCompare(String(b.wordId))),
        }));

    const regions = patches(candidates);
    const positions = [];
    const queue = groups.map((g) => ({ kind: g.kind, members: [...g.members] }));
    let regionsUsed = 0;

    for (const region of regions) {
        if (!queue.length) break;
        const cells = snakeOrder(region);
        let at = 0;
        let usedHere = false;
        while (at < cells.length && queue.length) {
            const remaining = cells.length - at;
            let gi = 0;
            if (queue[0].members.length > remaining) {
                // Prefer a later whole kind that fits over splitting this
                // one; largest fitting kind wins, kind order breaks ties.
                let best = -1;
                for (let i = 1; i < queue.length; i++) {
                    const size = queue[i].members.length;
                    if (size <= remaining && (best === -1 || size > queue[best].members.length))
                        best = i;
                }
                if (best !== -1) gi = best;
            }
            const group = queue[gi];
            const take = Math.min(group.members.length, remaining);
            for (let i = 0; i < take; i++) {
                const p = group.members[i];
                const cell = cells[at++];
                positions.push({
                    wordId: p.wordId,
                    kind: group.kind,
                    level: p.level ?? 0,
                    col: cell.col,
                    row: cell.row,
                    changed: p.col !== cell.col || p.row !== cell.row,
                });
            }
            group.members.splice(0, take);
            if (!group.members.length) queue.splice(gi, 1);
            usedHere = true;
        }
        if (usedHere) regionsUsed++;
    }

    const changed = positions.filter((p) => p.changed);
    return {
        positions,
        changed,
        movedCount: changed.length,
        total: list.length,
        groups: groups.map((g) => ({
            kind: g.kind,
            count: g.members.length,
            levels: [...new Set(g.members.map((m) => m.level ?? 0))].sort((a, b) => a - b),
        })),
        regionsUsed,
        regionCount: regions.length,
        availableCells: candidates.size,
        // Original-area accounting for the preview/report.
        originalCells: originalCounts.size,
        usableOriginalCells,
        reusedCells: positions.filter((p) =>
            originalCounts.has(keyOf(p.col, p.row)) && !blockedSet.has(keyOf(p.col, p.row))).length,
        expandedCells,
        duplicatePlants,
        blockedOriginalCells,
        blockedPlants,
        unpositioned,
        expandedRings,
        bounds: rect,
    };
}
