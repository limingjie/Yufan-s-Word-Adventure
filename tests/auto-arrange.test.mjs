import assert from "node:assert/strict";
import { planAutoArrange } from "../js/lib/auto-arrange.js";

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };
const plant = (wordId, kind, level, col = 99, row = 99, word = wordId) =>
    ({ wordId, kind, level, col, row, word });
const key = (p) => `${p.col}:${p.row}`;

check("groups by kind, then level ascending along the snake", () => {
    const plants = [
        plant("r2", "rose", 3), plant("t2", "tulip", 5), plant("r1", "rose", 0),
        plant("t1", "tulip", 1), plant("t3", "tulip", 1, 99, 99, "apple"),
    ];
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 4, minR: 0, maxR: 1 } });
    assert.deepEqual(plan.positions.map((p) => p.wordId), ["t3", "t1", "t2", "r1", "r2"]);
    assert.deepEqual(plan.positions.map((p) => [p.col, p.row]),
        [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
    assert.equal(plan.movedCount, 5);
});

check("snake order keeps consecutive plants adjacent across rows", () => {
    const plants = Array.from({ length: 6 }, (_, i) => plant("w" + i, "pine", i));
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 2, minR: 0, maxR: 1 } });
    assert.deepEqual(plan.positions.map((p) => [p.col, p.row]),
        [[0, 0], [1, 0], [2, 0], [2, 1], [1, 1], [0, 1]]);
});

check("blocked cells are never used and no cell repeats", () => {
    const blocked = new Set(["1:0", "1:1", "1:2"]); // a road column
    const plants = Array.from({ length: 6 }, (_, i) =>
        plant("w" + i, i % 2 ? "rose" : "tulip", i % 3));
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 2, minR: 0, maxR: 2 } });
    assert.equal(new Set(plan.positions.map(key)).size, 6);
    for (const p of plan.positions) assert.ok(!blocked.has(key(p)), key(p));
});

check("largest empty region fills first, small pocket stays empty", () => {
    // 4x2 open field on the left, road column, 1x2 pocket on the right.
    const blocked = new Set(["4:0", "4:1"]);
    const plants = Array.from({ length: 6 }, (_, i) => plant("w" + i, "cherry", 0));
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 5, minR: 0, maxR: 1 } });
    assert.equal(plan.regionsUsed, 1);
    assert.ok(plan.positions.every((p) => p.col <= 3));
});

check("whole kind that fits jumps ahead instead of splitting a big kind", () => {
    // Region A holds 5, region B holds 6. Tulips 6, roses 5:
    // roses go whole into A, tulips whole into B — neither kind splits.
    const blocked = new Set();
    for (let r = 0; r < 2; r++) blocked.add(`5:${r}`); // separator column
    // A: cols 0..4 row 0 only (5 cells); block A row 1.
    for (let c = 0; c <= 4; c++) blocked.add(`${c}:1`);
    const plants = [
        ...Array.from({ length: 6 }, (_, i) => plant("t" + i, "tulip", 0)),
        ...Array.from({ length: 5 }, (_, i) => plant("r" + i, "rose", 0)),
    ];
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 8, minR: 0, maxR: 1 } });
    const tulipCols = plan.positions.filter((p) => p.kind === "tulip").map((p) => p.col);
    const roseCols = plan.positions.filter((p) => p.kind === "rose").map((p) => p.col);
    assert.ok(tulipCols.every((c) => c >= 6), "tulips together in B");
    assert.ok(roseCols.every((c) => c <= 4), "roses together in A");
});

check("deterministic: input order does not change the layout", () => {
    const plants = Array.from({ length: 60 }, (_, i) =>
        plant("w" + i, ["tulip", "rose", "pine"][i % 3], i % 6, i % 10, (i / 10) | 0));
    const bounds = { minC: 0, maxC: 9, minR: 0, maxR: 9 };
    const a = planAutoArrange({ plants, bounds });
    const b = planAutoArrange({ plants: [...plants].reverse(), bounds });
    const byId = (plan) => Object.fromEntries(plan.positions.map((p) => [p.wordId, key(p)]));
    assert.deepEqual(byId(a), byId(b));
});

check("already tidy layout reports zero moves", () => {
    const plants = [plant("a", "tulip", 0, 0, 0), plant("b", "tulip", 1, 1, 0)];
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 1, minR: 0, maxR: 0 } });
    assert.equal(plan.movedCount, 0);
});

check("expands ring by ring when overlaps leave too few free cells", () => {
    // 3 plants stacked on one cell inside a 1x1 field.
    const plants = [plant("a", "tulip", 0, 0, 0), plant("b", "rose", 0, 0, 0), plant("c", "pine", 0, 0, 0)];
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 0, minR: 0, maxR: 0 } });
    assert.ok(plan.expandedRings >= 1);
    assert.equal(new Set(plan.positions.map(key)).size, 3);
});

check("2365 plants: fast, unique, unblocked, kinds contiguous in plan order", () => {
    const kinds = ["tulip", "sunflower", "rose", "cherry", "pine", "mushroom"];
    const plants = Array.from({ length: 2365 }, (_, i) =>
        plant("w" + i, kinds[(i * 7) % 6], i % 6, i % 55, (i / 55) | 0, "word" + i));
    const blocked = new Set();
    for (let r = 0; r < 55; r++) { blocked.add(`20:${r}`); blocked.add(`21:${r}`); } // road
    for (let c = 0; c < 55; c++) blocked.add(`${c}:40`); // rail
    const t0 = performance.now();
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 54, minR: 0, maxR: 54 } });
    const ms = performance.now() - t0;
    assert.equal(plan.positions.length, 2365);
    assert.equal(new Set(plan.positions.map(key)).size, 2365);
    for (const p of plan.positions) assert.ok(!blocked.has(key(p)));
    // Each kind appears in one contiguous run of the assignment order,
    // except a kind split by a region boundary (at most one extra run
    // per region used).
    const runs = [];
    for (const p of plan.positions) if (runs[runs.length - 1] !== p.kind) runs.push(p.kind);
    assert.ok(runs.length <= 6 + plan.regionsUsed, `runs=${runs.length}`);
    assert.ok(ms < 250, `plan took ${ms.toFixed(1)}ms`);
    console.log(`   2365-plant plan: ${ms.toFixed(1)}ms, regions used ${plan.regionsUsed}/${plan.regionCount}`);
});

console.log(`\n${passed} auto-arrange checks passed`);
