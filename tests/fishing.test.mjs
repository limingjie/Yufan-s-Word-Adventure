import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
    CAST_COST, UNDERSIZED_CRAB_MM, FINE_PER_UNDERSIZED_CRAB, CRAB_CHANCE_PERCENT,
    FISH_CLASS_PROBS, CRAB_BAND_PROBS, FISH_SPECIES, CRAB_SPECIES, FISHING_SPECIES_BY_CODE,
    generateCatch, fishPrice, crabPrice, crabBandFor, isUndersizedCrab, fineForKept,
    catchLabel, trayLabel, catchPictureSvg, findOceanRun, SEAPLANE_MIN_RUN,
} from "../js/lib/fishing.js";

test("spec constants: cast 50, undersized under 115, fine 200, probabilities sum to 100", () => {
    assert.equal(CAST_COST, 50);
    assert.equal(UNDERSIZED_CRAB_MM, 115);
    assert.equal(FINE_PER_UNDERSIZED_CRAB, 200);
    assert.equal(FISH_CLASS_PROBS.reduce((s, p) => s + p.percent, 0), 100);
    assert.deepEqual(FISH_CLASS_PROBS.map((p) => p.percent), [50, 25, 23, 2]);
    assert.equal(CRAB_BAND_PROBS.reduce((s, p) => s + p.percent, 0), 100);
    assert.deepEqual(CRAB_BAND_PROBS.map((p) => p.percent), [25, 50, 23, 2]);
    assert.ok(CRAB_CHANCE_PERCENT > 0 && CRAB_CHANCE_PERCENT < 100);
});

test("species are real Victoria / Salish Sea animals with realistic caps", () => {
    assert.ok(FISH_SPECIES.length >= 8 && CRAB_SPECIES.length >= 3);
    const names = [...FISH_SPECIES, ...CRAB_SPECIES].map((s) => s.name);
    for (const want of ["Copper Rockfish", "Lingcod", "Chinook Salmon", "Pacific Halibut", "Red Rock Crab", "Dungeness Crab"])
        assert.ok(names.includes(want), want);
    for (const s of [...FISH_SPECIES, ...CRAB_SPECIES]) {
        assert.ok(s.minSize > 0 && s.maxSize > s.minSize, s.code);
        assert.equal(FISHING_SPECIES_BY_CODE[s.code], s);
        assert.ok(s.color && s.shape, s.code);
    }
    // Known real-world maxima (never generate bigger than the real animal).
    assert.ok(FISHING_SPECIES_BY_CODE.copper_rockfish.maxSize <= 66);
    assert.ok(FISHING_SPECIES_BY_CODE.pacific_halibut.maxSize <= 258);
    assert.ok(FISHING_SPECIES_BY_CODE.red_rock_crab.maxSize <= 200);
    assert.ok(FISHING_SPECIES_BY_CODE.dungeness_crab.maxSize <= 254);
    assert.ok(FISHING_SPECIES_BY_CODE.graceful_crab.maxSize <= 115);
});

test("catch generation: 1-5 animals, sizes inside species caps, prices in spec ranges", () => {
    for (let n = 0; n < 500; n++) {
        const items = generateCatch(`cast-${n}`);
        assert.ok(items.length >= 1 && items.length <= 5, `count ${items.length}`);
        assert.deepEqual(generateCatch(`cast-${n}`), items, "deterministic");
        for (const it of items) {
            const sp = FISHING_SPECIES_BY_CODE[it.species_code];
            assert.ok(sp, it.species_code);
            if (it.kind === "fish") {
                assert.ok(it.size_cm >= sp.minSize && it.size_cm <= sp.maxSize, `${sp.code} ${it.size_cm}cm`);
                const cls = FISH_CLASS_PROBS.find((p) => p.sizeClass === it.size_class);
                assert.ok(it.sell_price >= cls.priceMin && it.sell_price <= cls.priceMax, `${it.size_class} ${it.sell_price}`);
            } else {
                assert.ok(it.size_mm >= sp.minSize && it.size_mm <= sp.maxSize, `${sp.code} ${it.size_mm}mm`);
                if (it.size_mm < 115) assert.equal(it.sell_price, 0);
                else if (it.size_mm <= 130) assert.ok(it.sell_price >= 10 && it.sell_price <= 30, `${it.size_mm}mm ${it.sell_price}`);
                else if (it.size_mm <= 160) assert.ok(it.sell_price >= 30 && it.sell_price <= 60, `${it.size_mm}mm ${it.sell_price}`);
                else assert.ok(it.sell_price >= 50 && it.sell_price <= 1000, `${it.size_mm}mm ${it.sell_price}`);
            }
        }
    }
});

test("probability bands hold over many casts (hash distribution)", () => {
    let fish = 0, crab = 0;
    const fishClass = {}, crabBand = {};
    for (let n = 0; n < 4000; n++) {
        for (const it of generateCatch(`dist-${n}`)) {
            if (it.kind === "fish") { fish++; fishClass[it.size_class] = (fishClass[it.size_class] || 0) + 1; }
            else { crab++; const b = crabBandFor(it.size_mm); crabBand[b] = (crabBand[b] || 0) + 1; }
        }
    }
    const total = fish + crab;
    assert.ok(Math.abs(crab / total - CRAB_CHANCE_PERCENT / 100) < 0.04, `crab share ${crab / total}`);
    const fc = (k) => (fishClass[k] || 0) / fish, cb = (k) => (crabBand[k] || 0) / crab;
    assert.ok(Math.abs(fc("small") - 0.50) < 0.05, `fish small ${fc("small")}`);
    assert.ok(Math.abs(fc("medium") - 0.25) < 0.05, `fish medium ${fc("medium")}`);
    assert.ok(Math.abs(fc("large") - 0.23) < 0.05, `fish large ${fc("large")}`);
    assert.ok(fc("extra-large") > 0 && fc("extra-large") < 0.06, `fish xl ${fc("extra-large")}`);
    assert.ok(Math.abs(cb("undersized") - 0.25) < 0.06, `crab under ${cb("undersized")}`);
    assert.ok(Math.abs(cb("small") - 0.50) < 0.06, `crab small ${cb("small")}`);
    assert.ok(Math.abs(cb("medium") - 0.23) < 0.06, `crab medium ${cb("medium")}`);
    assert.ok(cb("large") >= 0 && cb("large") < 0.07, `crab large ${cb("large")}`);
});

test("undersized rule: 114 mm is illegal, 115 mm is legal", () => {
    assert.equal(crabBandFor(114), "undersized");
    assert.equal(crabBandFor(115), "small");
    assert.equal(crabBandFor(130), "small");
    assert.equal(crabBandFor(131), "medium");
    assert.equal(crabBandFor(160), "medium");
    assert.equal(crabBandFor(161), "large");
    assert.equal(isUndersizedCrab({ kind: "crab", size_mm: 114 }), true);
    assert.equal(isUndersizedCrab({ kind: "crab", size_mm: 115 }), false);
    assert.equal(isUndersizedCrab({ kind: "fish", size_cm: 20 }), false);
    assert.equal(crabPrice(114, FISHING_SPECIES_BY_CODE.red_rock_crab, "k"), 0);
});

test("fine: 200 per undersized crab kept, legal catch is free", () => {
    const kept = [
        { kind: "crab", size_mm: 100 }, { kind: "crab", size_mm: 90 },
        { kind: "crab", size_mm: 115 }, { kind: "fish", size_cm: 30 },
    ];
    assert.equal(fineForKept(kept), 400);
    assert.equal(fineForKept([{ kind: "crab", size_mm: 174 }]), 0);
    assert.equal(fineForKept([]), 0);
});

test("prices: class/band ranges and the 1000-coin ceiling only at species max", () => {
    for (let i = 0; i < 200; i++) {
        const k = `price-${i}`;
        assert.ok(fishPrice("small", 0.1, k) >= 10 && fishPrice("small", 0.1, k) <= 20);
        assert.ok(fishPrice("medium", 0.5, k) >= 20 && fishPrice("medium", 0.5, k) <= 30);
        assert.ok(fishPrice("large", 0.7, k) >= 30 && fishPrice("large", 0.7, k) <= 50);
        assert.ok(crabPrice(120, null, k) >= 10 && crabPrice(120, null, k) <= 30);
        assert.ok(crabPrice(150, null, k) >= 30 && crabPrice(150, null, k) <= 60);
    }
    assert.equal(fishPrice("extra-large", 1, "k"), 1000);
    assert.equal(fishPrice("extra-large", 0.85, "k"), 50);
    assert.ok(fishPrice("extra-large", 0.9, "k") < 200);
    const dung = FISHING_SPECIES_BY_CODE.dungeness_crab;
    assert.equal(crabPrice(dung.maxSize, dung, "k"), 1000);
    assert.ok(crabPrice(161, dung, "k") < 200);
});

test("labels follow the spec formats and pictures are drawn SVGs", () => {
    const crab = { kind: "crab", species_code: "red_rock_crab", species_name: "Red Rock Crab", size_mm: 174 };
    const fish = { kind: "fish", species_code: "copper_rockfish", species_name: "Copper Rockfish", size_cm: 40, size_class: "small" };
    assert.equal(catchLabel(crab), "Red Rock Crab 174 mm");
    assert.equal(catchLabel(fish), "Copper Rockfish — small");
    assert.equal(trayLabel(crab), "Crab: Red Rock Crab, size: 174 mm");
    assert.equal(trayLabel(fish), "Fish: Copper Rockfish, size: small (40 cm)");
    for (const it of [crab, fish]) {
        const svg = catchPictureSvg(it);
        assert.ok(svg.startsWith("<svg"), "svg picture");
        assert.ok(svg.includes(FISHING_SPECIES_BY_CODE[it.species_code].color), "species colour");
    }
});

test("seaplane run: needs a straight run of at least 10 ocean blocks", () => {
    const row = (n, r = 0, c0 = 0) => Array.from({ length: n }, (_, i) => ({ col: c0 + i, row: r }));
    assert.equal(SEAPLANE_MIN_RUN, 10);
    const run10 = findOceanRun(row(10));
    assert.equal(run10.length, 10); assert.equal(run10.axis, "x");
    assert.equal(findOceanRun(row(9)), null);
    const colRun = findOceanRun(Array.from({ length: 12 }, (_, i) => ({ col: 3, row: i })));
    assert.equal(colRun.axis, "z"); assert.equal(colRun.length, 12);
    // Bent run: 6 + 6 in an L is not a straight run.
    const bent = [...row(6, 0), ...Array.from({ length: 6 }, (_, i) => ({ col: 5, row: i + 1 }))];
    assert.equal(findOceanRun(bent), null);
    // Diagonal does not count; garden cellKey strings do.
    assert.equal(findOceanRun(Array.from({ length: 12 }, (_, i) => `${i}:${i}`)), null);
    const fromKeys = findOceanRun(row(11, 4).map((c) => `${c.col}:${c.row}`));
    assert.equal(fromKeys.length, 11);
    assert.equal(findOceanRun([]), null);
});

test("SQL: species catalog and fishing DDL match in setup + tmp files", () => {
    const setup = readFileSync(new URL("../sql/SUPABASE_SETUP.sql", import.meta.url), "utf8");
    const tmpPath = new URL("../sql/tmp_fishing.sql", import.meta.url);
    assert.ok(existsSync(tmpPath), "standalone tmp_fishing.sql delivered for Mingjie to run");
    const tmp = readFileSync(tmpPath, "utf8");
    for (const sql of [setup, tmp]) {
        for (const frag of ["fishing_cast(", "fishing_keep_catch", "fishing_sell_catch", "fishing_catch_items", "fishing_sales", "fishing_casts"])
            assert.ok(sql.includes(frag), frag);
        const rows = [...sql.matchAll(/\('([a-z_]+)','([^']+)','(fish|crab)',(\d+),(\d+),(\d+)\)/g)]
            .map((m) => ({ code: m[1], name: m[2], kind: m[3], minSize: +m[4], maxSize: +m[5] }));
        assert.equal(rows.length, FISH_SPECIES.length + CRAB_SPECIES.length, "species rows");
        for (const s of [...FISH_SPECIES, ...CRAB_SPECIES]) {
            const r = rows.find((x) => x.code === s.code);
            assert.ok(r, `${s.code} in SQL`);
            assert.deepEqual({ name: r.name, kind: r.kind, minSize: r.minSize, maxSize: r.maxSize },
                { name: s.name, kind: s.kind, minSize: s.minSize, maxSize: s.maxSize }, s.code);
        }
    }
    const db = readFileSync(new URL("../js/db.js", import.meta.url), "utf8");
    for (const frag of ["getFishingSalesNetForUser", "getFishingSpendForUser", "fishingSalesNet", "fishingSpend", "fishing_cast", "fishing_keep_catch", "fishing_sell_catch"])
        assert.ok(db.includes(frag), `db.js ${frag}`);
});
