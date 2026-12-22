// Auto-arrange word plants: group by kind (species), then level, into the
// largest empty grass regions first. Pure and deterministic so the layout
// can be unit-tested without the 3D scene.
//
// Inputs:
//   plants  [{ wordId, kind, level, col, row, word? }]
//   blocked iterable of "col:row" keys (or { col, row }) that plants must
//           never occupy: buildings, surfaces, items, animals, vehicles.
//   bounds  { minC, maxC, minR, maxR } candidate rectangle (the current
//           field). It only grows, ring by ring, when the rectangle does
//           not contain enough unblocked cells for every plant.
//
// Method:
//   1. Connected components (4-neighbour) of unblocked cells, largest
//      first — small pockets stay empty for future building when the
//      plants fit in the big regions.
//   2. Cells inside a region are ordered as a boustrophedon (snake) scan,
//      so consecutive plants are always neighbours and a level gradient
//      reads along the snake.
//   3. Kind groups are placed whole whenever they fit the rest of a
//      region: if the next kind is too big for the remaining cells, a
//      later kind that fits is placed there instead of splitting the big
//      kind. A kind is split across regions only when no whole group fits
//      what is left (or the kind itself is bigger than a whole region).
//   4. Inside a kind, plants sort by level ascending, then word, then id.

export const AUTO_ARRANGE_KIND_ORDER = [
    "tulip",
    "sunflower",
    "rose",
    "cherry",
    "pine",
    "mushroom",
];

const keyOf = (col, row) => `${col}:${row}`;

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
        const [c, r] = k.split(":").map(Number);
        if (Number.isFinite(c) && Number.isFinite(r)) see(c, r);
    }
    if (!Number.isFinite(minC)) return { minC: 0, maxC: 0, minR: 0, maxR: 0 };
    return { minC, maxC, minR, maxR };
}

function countAvailable(bounds, blocked) {
    let n = 0;
    for (let r = bounds.minR; r <= bounds.maxR; r++)
        for (let c = bounds.minC; c <= bounds.maxC; c++)
            if (!blocked.has(keyOf(c, r))) n++;
    return n;
}

// Connected components of unblocked cells, largest first (ties broken by
// topmost, then leftmost cell, so the result never depends on hash order).
function components(bounds, blocked) {
    const seen = new Set();
    const out = [];
    for (let r = bounds.minR; r <= bounds.maxR; r++) {
        for (let c = bounds.minC; c <= bounds.maxC; c++) {
            const start = keyOf(c, r);
            if (blocked.has(start) || seen.has(start)) continue;
            const cells = [];
            const stack = [[c, r]];
            seen.add(start);
            while (stack.length) {
                const [cc, rr] = stack.pop();
                cells.push({ col: cc, row: rr });
                for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const nc = cc + dc, nr = rr + dr;
                    if (nc < bounds.minC || nc > bounds.maxC || nr < bounds.minR || nr > bounds.maxR)
                        continue;
                    const k = keyOf(nc, nr);
                    if (blocked.has(k) || seen.has(k)) continue;
                    seen.add(k);
                    stack.push([nc, nr]);
                }
            }
            out.push(cells);
        }
    }
    const anchor = (cells) =>
        cells.reduce((a, cell) =>
            cell.row < a.row || (cell.row === a.row && cell.col < a.col) ? cell : a);
    out.sort((a, b) => {
        if (b.length !== a.length) return b.length - a.length;
        const aa = anchor(a), bb = anchor(b);
        return aa.row - bb.row || aa.col - bb.col;
    });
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

    // Grow ring by ring only when the field cannot hold every plant
    // (overlaps grandfathered onto buildings/surfaces, duplicate cells).
    let expandedRings = 0;
    while (countAvailable(rect, blockedSet) < list.length) {
        rect = {
            minC: rect.minC - 1, maxC: rect.maxC + 1,
            minR: rect.minR - 1, maxR: rect.maxR + 1,
        };
        expandedRings++;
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

    const regions = components(rect, blockedSet);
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
        availableCells: regions.reduce((n, r) => n + r.length, 0),
        expandedRings,
        bounds: rect,
    };
}
