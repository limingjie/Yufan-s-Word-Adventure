// Fishing: pure species catalog + deterministic catch math (no DB, no DOM).
// Yufan's spec: a cast costs 50 coins and needs an ocean block for the net;
// one cast hauls up 1-5 sea animals that really live around Victoria, BC
// (Salish Sea). Fish are sized by class (small 50% / medium 25% / large 23%
// / extra-large 2%); crabs by carapace band (under 115 mm 25% / 115-130 mm
// 50% / 131-160 mm 23% / 161+ mm 2%). A crab under 115 mm may not be kept:
// keeping one costs a 200-coin fine each when the catch is sorted.
// Prices and generation are deterministic (FNV-1a, same hash as farm.js and
// farm_hash32 in SQL) so the SQL cast RPC produces exactly the catch the
// tests here describe. Generation itself happens server-side (fishing_cast).
export const CAST_COST = 50;
// Fishing is a reward activity (Mingjie, 2026-12-24): it unlocks only
// once ALL of today's missions are done, and the learner gets
// FISHING_DAILY_SECONDS of fishing per day. Time accrues server-side
// (fishing_heartbeat RPC) only while the fishing panel is open, and
// fishing_cast refuses a cast once the day's seconds are used up.
export const FISHING_DAILY_SECONDS = 300; // default: 5 minutes (parent-configurable per learner)
export const FISHING_DAILY_MINUTES = FISHING_DAILY_SECONDS / 60;
export function formatFishingTime(totalSeconds, limitSeconds = FISHING_DAILY_SECONDS) {
    if (!Number.isFinite(totalSeconds) && !Number.isFinite(limitSeconds)) return "∞";
    const raw = Math.floor(Number(totalSeconds) || 0);
    const s = Number.isFinite(limitSeconds) ? Math.max(0, Math.min(limitSeconds, raw)) : Math.max(0, raw);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export const UNDERSIZED_CRAB_MM = 115;
export const FINE_PER_UNDERSIZED_CRAB = 200;
export const CRAB_CHANCE_PERCENT = 35; // each animal: 35% crab, 65% fish
export const MAX_CATCH_PER_CAST = 5;
export const SEAPLANE_MIN_RUN = 10;

export const FISH_CLASS_PROBS = [
    { sizeClass: "small", percent: 50, priceMin: 10, priceMax: 20, fracMin: 0, fracMax: 0.35 },
    { sizeClass: "medium", percent: 25, priceMin: 20, priceMax: 30, fracMin: 0.35, fracMax: 0.6 },
    { sizeClass: "large", percent: 23, priceMin: 30, priceMax: 50, fracMin: 0.6, fracMax: 0.85 },
    { sizeClass: "extra-large", percent: 2, priceMin: 50, priceMax: 1000, fracMin: 0.85, fracMax: 1 },
];
export const CRAB_BAND_PROBS = [
    { band: "undersized", percent: 25, mmMin: null, mmMax: 114 },
    { band: "small", percent: 50, mmMin: 115, mmMax: 130 },
    { band: "medium", percent: 23, mmMin: 131, mmMax: 160 },
    { band: "large", percent: 2, mmMin: 161, mmMax: null },
];

// Real Salish Sea species. Fish sizes are total length in cm (realistic
// adult range found around Victoria); crab sizes are carapace width in mm.
// A generated animal never exceeds its species' realistic maximum.
export const FISH_SPECIES = [
    { code: "copper_rockfish", name: "Copper Rockfish", kind: "fish", minSize: 25, maxSize: 66, color: "#c47b3a", shape: "rockfish" },
    { code: "lingcod", name: "Lingcod", kind: "fish", minSize: 40, maxSize: 152, color: "#5d7a4a", shape: "long" },
    { code: "chinook_salmon", name: "Chinook Salmon", kind: "fish", minSize: 60, maxSize: 147, color: "#7d8fa3", shape: "salmon" },
    { code: "coho_salmon", name: "Coho Salmon", kind: "fish", minSize: 45, maxSize: 98, color: "#93a8bb", shape: "salmon" },
    { code: "pink_salmon", name: "Pink Salmon", kind: "fish", minSize: 40, maxSize: 76, color: "#b08d9e", shape: "salmon" },
    { code: "pacific_halibut", name: "Pacific Halibut", kind: "fish", minSize: 60, maxSize: 240, color: "#6e6257", shape: "flat" },
    { code: "kelp_greenling", name: "Kelp Greenling", kind: "fish", minSize: 25, maxSize: 53, color: "#4f772d", shape: "rockfish" },
    { code: "pile_perch", name: "Pile Perch", kind: "fish", minSize: 20, maxSize: 44, color: "#8a9160", shape: "perch" },
    { code: "starry_flounder", name: "Starry Flounder", kind: "fish", minSize: 30, maxSize: 91, color: "#7a6a53", shape: "flat" },
    { code: "cabezon", name: "Cabezon", kind: "fish", minSize: 30, maxSize: 99, color: "#71563f", shape: "rockfish" },
    { code: "pacific_cod", name: "Pacific Cod", kind: "fish", minSize: 40, maxSize: 119, color: "#9c8a70", shape: "long" },
    { code: "spiny_dogfish", name: "Spiny Dogfish", kind: "fish", minSize: 60, maxSize: 160, color: "#6b7f8c", shape: "shark" },
];
export const CRAB_SPECIES = [
    { code: "red_rock_crab", name: "Red Rock Crab", kind: "crab", minSize: 80, maxSize: 200, color: "#a52a21", shape: "crab" },
    { code: "dungeness_crab", name: "Dungeness Crab", kind: "crab", minSize: 90, maxSize: 230, color: "#8a6d3b", shape: "crab" },
    { code: "graceful_crab", name: "Graceful Crab", kind: "crab", minSize: 60, maxSize: 115, color: "#7f5539", shape: "crab" },
];
export const FISHING_SPECIES = [...FISH_SPECIES, ...CRAB_SPECIES];
export const FISHING_SPECIES_BY_CODE = Object.fromEntries(FISHING_SPECIES.map((s) => [s.code, s]));
export function speciesDef(code) { return FISHING_SPECIES_BY_CODE[code] || null; }

function hash32(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}
export { hash32 as fishingHash32 };

function pickBand(rollPercent, probs) {
    let acc = 0;
    for (const p of probs) { acc += p.percent; if (rollPercent < acc) return p; }
    return probs[probs.length - 1];
}

// Fish sale price: flat hash range per class; extra-large scales with how
// close the fish is to its species' realistic maximum, reaching 1000 only
// for a true maximum-size specimen.
export function fishPrice(sizeClass, frac, key) {
    const def = FISH_CLASS_PROBS.find((p) => p.sizeClass === sizeClass);
    if (!def) return 0;
    if (sizeClass === "extra-large") {
        const xlFrac = Math.min(1, Math.max(0, (frac - def.fracMin) / (def.fracMax - def.fracMin)));
        return 50 + Math.floor(950 * xlFrac * xlFrac);
    }
    const span = def.priceMax - def.priceMin + 1;
    return def.priceMin + (hash32(`${key}:price`) % span);
}

// Crab sale price by actual carapace mm. Undersized crabs cannot be sold.
export function crabPrice(mm, species, key) {
    if (mm < UNDERSIZED_CRAB_MM) return 0;
    if (mm <= 130) return 10 + (hash32(`${key}:price`) % 21); // 10-30
    if (mm <= 160) return 30 + (hash32(`${key}:price`) % 31); // 30-60
    const max = species ? species.maxSize : mm;
    const frac = max > 161 ? Math.min(1, (mm - 161) / (max - 161)) : 1;
    return 50 + Math.floor(950 * frac * frac); // 161+ mm: up to 1000 at species max
}

export function crabBandFor(mm) {
    if (mm < UNDERSIZED_CRAB_MM) return "undersized";
    if (mm <= 130) return "small";
    if (mm <= 160) return "medium";
    return "large";
}
export function isUndersizedCrab(item) {
    return !!item && (item.kind === "crab") && (item.size_mm ?? item.sizeMm ?? 0) < UNDERSIZED_CRAB_MM;
}
export function fineForKept(items) {
    return (items || []).filter(isUndersizedCrab).length * FINE_PER_UNDERSIZED_CRAB;
}

// Deterministic catch generation, mirrored by fishing_cast in SQL.
// castKey is the cast id text; the same keys hash the same way in SQL.
export function generateCatch(castKey) {
    const count = 1 + (hash32(`${castKey}:count`) % MAX_CATCH_PER_CAST);
    const items = [];
    for (let i = 0; i < count; i++) {
        const key = `${castKey}:${i}`;
        const isCrab = (hash32(`${key}:kind`) % 100) < CRAB_CHANCE_PERCENT;
        if (!isCrab) {
            const sp = FISH_SPECIES[hash32(`${key}:species`) % FISH_SPECIES.length];
            const cls = pickBand(hash32(`${key}:class`) % 100, FISH_CLASS_PROBS);
            const sub = (hash32(`${key}:size`) % 1000) / 1000;
            const frac = cls.fracMin + sub * (cls.fracMax - cls.fracMin);
            const sizeCm = Math.round(sp.minSize + frac * (sp.maxSize - sp.minSize));
            items.push({
                kind: "fish", species_code: sp.code, species_name: sp.name,
                size_cm: sizeCm, size_mm: null, size_class: cls.sizeClass,
                sell_price: fishPrice(cls.sizeClass, frac, key),
            });
        } else {
            // Band first, then a species that can actually reach that band
            // (a Graceful Crab never grows to 161 mm), so the band
            // probabilities stay true instead of clamping into "small".
            const band = pickBand(hash32(`${key}:class`) % 100, CRAB_BAND_PROBS);
            const candidates = CRAB_SPECIES.filter((s) =>
                s.maxSize >= (band.mmMin ?? s.minSize) && s.minSize <= (band.mmMax ?? s.maxSize));
            const sp = candidates[hash32(`${key}:species`) % candidates.length];
            const lo = Math.max(sp.minSize, band.mmMin ?? sp.minSize);
            const hi = Math.min(sp.maxSize, band.mmMax ?? sp.maxSize);
            const mm = hi < lo ? sp.maxSize : lo + (hash32(`${key}:size`) % (hi - lo + 1));
            items.push({
                kind: "crab", species_code: sp.code, species_name: sp.name,
                size_cm: null, size_mm: mm, size_class: crabBandFor(mm),
                sell_price: crabPrice(mm, sp, key),
            });
        }
    }
    return items;
}

// Labels (spec wording): the net list reads "Rockfish — small" /
// "Red rock crab 174 mm"; the tray lists every animal on its own line.
export function catchLabel(item) {
    if (!item) return "";
    const name = item.species_name || speciesDef(item.species_code)?.name || item.species_code || "Sea animal";
    if (item.kind === "crab") return `${name} ${item.size_mm} mm`;
    return `${name} — ${item.size_class}`;
}
export function trayLabel(item) {
    if (!item) return "";
    const name = item.species_name || speciesDef(item.species_code)?.name || item.species_code || "Sea animal";
    if (item.kind === "crab") return `Crab: ${name}, size: ${item.size_mm} mm`;
    return `Fish: ${name}, size: ${item.size_class} (${item.size_cm} cm)`;
}

// A small drawn picture per animal: one inline SVG, species colour and a
// shape per species group (no emoji, no external images).
export function catchPictureSvg(item, size = 44) {
    const sp = speciesDef(item?.species_code) || {};
    const color = sp.color || "#4a90d9";
    const dark = "#2f3b46";
    let body;
    if (item?.kind === "crab") {
        body = `<ellipse cx="32" cy="36" rx="17" ry="11" fill="${color}"/>
            <circle cx="20" cy="24" r="6" fill="${color}"/><circle cx="44" cy="24" r="6" fill="${color}"/>
            <path d="M15 38 l-10 4 M16 44 l-10 6 M49 38 l10 4 M48 44 l10 6" stroke="${color}" stroke-width="3" fill="none" stroke-linecap="round"/>
            <circle cx="27" cy="32" r="1.8" fill="${dark}"/><circle cx="37" cy="32" r="1.8" fill="${dark}"/>`;
    } else if (sp.shape === "flat") {
        body = `<ellipse cx="32" cy="34" rx="22" ry="10" fill="${color}"/>
            <circle cx="24" cy="30" r="1.8" fill="${dark}"/><circle cx="30" cy="28" r="1.8" fill="${dark}"/>
            <path d="M10 34 q22 -12 44 0" stroke="${dark}" stroke-width="1.4" fill="none" opacity="0.35"/>`;
    } else if (sp.shape === "shark") {
        body = `<path d="M6 36 Q26 22 48 30 L60 20 L58 34 L60 46 Q40 50 24 46 Q10 42 6 36Z" fill="${color}"/>
            <path d="M30 26 L36 16 L40 27Z" fill="${color}"/><circle cx="16" cy="34" r="1.8" fill="${dark}"/>`;
    } else {
        const fin = sp.shape === "perch" ? `<path d="M26 24 L34 14 L38 25Z" fill="${color}"/>` : `<path d="M28 25 L36 17 L39 26Z" fill="${color}"/>`;
        body = `<path d="M8 34 Q24 20 42 26 L56 18 L54 34 L56 48 Q40 52 24 46 Q12 42 8 34Z" fill="${color}"/>
            ${fin}<circle cx="17" cy="33" r="1.9" fill="${dark}"/>
            <path d="M22 28 q3 6 0 12" stroke="${dark}" stroke-width="1.4" fill="none" opacity="0.35"/>`;
    }
    return `<svg viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="${(item?.species_name || "sea animal").replace(/"/g, "")}">${body}</svg>`;
}

// Seaplane: the longest straight horizontal/vertical run of ocean cells.
// cells may be {col,row} / {c,r} / [col,row] objects or "col:row" /
// "col,row" strings (garden cellKey form). Returns null under 10.
export function findOceanRun(cellsInput) {
    const set = new Set();
    const norm = (c, r) => `${c},${r}`;
    for (const cell of cellsInput || []) {
        if (cell == null) continue;
        if (typeof cell === "string") {
            const [a, b] = cell.split(/[:,]/).map(Number);
            if (Number.isFinite(a) && Number.isFinite(b)) set.add(norm(a, b));
        } else if (Array.isArray(cell)) set.add(norm(cell[0], cell[1]));
        else set.add(norm(cell.col ?? cell.c, cell.row ?? cell.r));
    }
    let best = null;
    const consider = (axis, len, startC, startR) => {
        if (len >= SEAPLANE_MIN_RUN && (!best || len > best.length)) {
            const cells = [];
            for (let i = 0; i < len; i++)
                cells.push(axis === "x" ? { col: startC + i, row: startR } : { col: startC, row: startR + i });
            best = { axis, length: len, start: cells[0], end: cells[cells.length - 1], cells };
        }
    };
    for (const key of set) {
        const [c, r] = key.split(",").map(Number);
        if (!set.has(norm(c - 1, r))) { let len = 0; while (set.has(norm(c + len, r))) len++; consider("x", len, c, r); }
        if (!set.has(norm(c, r - 1))) { let len = 0; while (set.has(norm(c, r + len))) len++; consider("z", len, c, r); }
    }
    return best;
}
