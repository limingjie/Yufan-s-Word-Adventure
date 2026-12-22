import assert from "node:assert/strict";
import { planAutoArrange } from "../js/lib/auto-arrange.js";

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };
const plant = (wordId, kind, level, col, row, word = wordId) =>
    ({ wordId, kind, level, col, row, word });
const key = (p) => `${p.col}:${p.row}`;
const cellSet = (plants) => new Set(plants.map(key));

check("groups by kind, then level, inside the original cells only", () => {
    // Plants already occupy row 5, cols 10..14 (scrambled kinds/levels);
    // a huge empty field around them must not be used.
    const plants = [
        plant("r2", "rose", 3, 10, 5), plant("t2", "tulip", 5, 11, 5),
        plant("r1", "rose", 0, 12, 5), plant("t1", "tulip", 1, 13, 5),
        plant("t3", "tulip", 1, 14, 5, "apple"),
    ];
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 54, minR: 0, maxR: 54 } });
    assert.deepEqual(plan.positions.map((p) => p.wordId), ["t3", "t1", "t2", "r1", "r2"]);
    assert.deepEqual(new Set(plan.positions.map(key)), cellSet(plants));
    assert.equal(plan.expandedCells, 0);
    assert.equal(plan.reusedCells, 5);
});

check("original shape is preserved exactly (L-shaped area)", () => {
    const cells = [[3, 3], [4, 3], [5, 3], [3, 4], [3, 5], [3, 6]];
    const kinds = ["pine", "tulip", "rose", "tulip", "pine", "rose"];
    const plants = cells.map(([c, r], i) => plant("w" + i, kinds[i], i % 3, c, r));
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 20, minR: 0, maxR: 20 } });
    assert.deepEqual(new Set(plan.positions.map(key)), cellSet(plants));
    assert.equal(plan.expandedCells, 0);
    // Same kind gathers: tulips adjacent along the snake, pines adjacent.
    const at = Object.fromEntries(plan.positions.map((p) => [p.wordId, p]));
    const adjacent = (a, b) =>
        Math.abs(at[a].col - at[b].col) + Math.abs(at[a].row - at[b].row) === 1;
    assert.ok(adjacent("w1", "w3"), "tulips together");
    assert.ok(adjacent("w0", "w4"), "pines together");
});

check("snake order keeps consecutive plants adjacent across rows", () => {
    const cells = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]];
    const plants = cells.map(([c, r], i) => plant("w" + i, "pine", 5 - i, c, r));
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 9, minR: 0, maxR: 9 } });
    assert.deepEqual(plan.positions.map((p) => [p.col, p.row]),
        [[0, 0], [1, 0], [2, 0], [2, 1], [1, 1], [0, 1]]);
    assert.deepEqual(plan.positions.map((p) => p.level), [0, 1, 2, 3, 4, 5]);
});

check("blocked original cells are vacated, expansion is minimal and reported", () => {
    // 6 plants in a 3x2 block; a road now runs through col 1 (2 cells),
    // so only 4 original cells are usable and 2 must be added beside
    // the area — not somewhere else in the empty field.
    const blocked = new Set(["1:0", "1:1"]);
    const plants = [
        plant("a", "tulip", 0, 0, 0), plant("b", "tulip", 1, 1, 0),
        plant("c", "rose", 0, 2, 0), plant("d", "rose", 1, 0, 1),
        plant("e", "pine", 0, 1, 1), plant("f", "pine", 1, 2, 1),
    ];
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 20, minR: 0, maxR: 20 } });
    assert.equal(plan.positions.length, 6);
    assert.equal(new Set(plan.positions.map(key)).size, 6);
    for (const p of plan.positions) assert.ok(!blocked.has(key(p)), key(p));
    assert.equal(plan.blockedOriginalCells, 2);
    assert.equal(plan.blockedPlants, 2);
    assert.equal(plan.expandedCells, 2);
    assert.equal(plan.reusedCells, 4);
    // Added cells touch the original area (within one step of it).
    const original = cellSet(plants);
    for (const p of plan.positions) {
        if (original.has(key(p))) continue;
        const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]]
            .some(([dc, dr]) => original.has(`${p.col + dc}:${p.row + dr}`));
        assert.ok(touches, `${key(p)} beside original area`);
    }
});

check("duplicates expand by exactly the shortfall, filling the notch first", () => {
    // 4 plants on 3 cells of an L; the missing corner (1,1) is the notch
    // with two candidate neighbours and must be the expansion cell.
    const plants = [
        plant("a", "tulip", 0, 0, 0), plant("b", "rose", 0, 1, 0),
        plant("c", "pine", 0, 0, 1), plant("d", "cherry", 0, 0, 1),
    ];
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 20, minR: 0, maxR: 20 } });
    assert.equal(plan.duplicatePlants, 1);
    assert.equal(plan.expandedCells, 1);
    assert.ok(plan.positions.some((p) => p.col === 1 && p.row === 1), "notch filled");
    assert.equal(new Set(plan.positions.map(key)).size, 4);
});

check("separate original patches: whole kind that fits jumps ahead", () => {
    // Patch A (left) holds 5 cells, patch B (right, across a road) 6.
    // Tulips 6, roses 5: roses go whole into A, tulips whole into B.
    const blocked = new Set(["5:0", "5:1"]);
    const cellsA = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]];
    const cellsB = [[6, 0], [7, 0], [8, 0], [6, 1], [7, 1], [8, 1]];
    const all = [...cellsA, ...cellsB];
    const plants = all.map(([c, r], i) =>
        plant((i < 6 ? "t" : "r") + i, i < 6 ? "tulip" : "rose", 0, c, r));
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 20, minR: 0, maxR: 20 } });
    assert.deepEqual(new Set(plan.positions.map(key)), cellSet(plants));
    assert.equal(plan.expandedCells, 0);
    assert.ok(plan.positions.filter((p) => p.kind === "tulip").every((p) => p.col >= 6));
    assert.ok(plan.positions.filter((p) => p.kind === "rose").every((p) => p.col <= 4));
});

check("deterministic: input order does not change the layout", () => {
    const plants = Array.from({ length: 60 }, (_, i) =>
        plant("w" + i, ["tulip", "rose", "pine"][i % 3], i % 6, 10 + (i % 10), 10 + ((i / 10) | 0)));
    const bounds = { minC: 0, maxC: 54, minR: 0, maxR: 54 };
    const a = planAutoArrange({ plants, bounds });
    const b = planAutoArrange({ plants: [...plants].reverse(), bounds });
    const byId = (plan) => Object.fromEntries(plan.positions.map((p) => [p.wordId, key(p)]));
    assert.deepEqual(byId(a), byId(b));
    assert.deepEqual(new Set(a.positions.map(key)), cellSet(plants));
});

check("already tidy layout reports zero moves and zero expansion", () => {
    const plants = [plant("a", "tulip", 0, 7, 7), plant("b", "tulip", 1, 8, 7)];
    const plan = planAutoArrange({ plants, bounds: { minC: 0, maxC: 20, minR: 0, maxR: 20 } });
    assert.equal(plan.movedCount, 0);
    assert.equal(plan.expandedCells, 0);
});

check("boxed-in area still expands (nearest free cell, then rings)", () => {
    // 3 plants stacked on one cell, every neighbour blocked, tiny field.
    const blocked = new Set(["1:0", "-1:0", "0:1", "0:-1"]);
    const plants = [plant("a", "tulip", 0, 0, 0), plant("b", "rose", 0, 0, 0), plant("c", "pine", 0, 0, 0)];
    const plan = planAutoArrange({ plants, blocked, bounds: { minC: 0, maxC: 0, minR: 0, maxR: 0 } });
    assert.equal(plan.expandedCells, 2);
    assert.equal(new Set(plan.positions.map(key)).size, 3);
    for (const p of plan.positions) assert.ok(!blocked.has(key(p)));
});

check("2365 plants: stays in original area, fast, unique, unblocked", () => {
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
    // Every position is an original usable cell, except exactly the
    // reported expansion for plants that sat on the road/rail.
    assert.equal(plan.reusedCells + plan.expandedCells, 2365);
    assert.equal(plan.expandedCells, plan.blockedPlants);
    const original = cellSet(plants);
    const outside = plan.positions.filter((p) => !original.has(key(p)));
    assert.equal(outside.length, plan.expandedCells);
    const runs = [];
    for (const p of plan.positions) if (runs[runs.length - 1] !== p.kind) runs.push(p.kind);
    assert.ok(runs.length <= 6 + plan.regionsUsed, `runs=${runs.length}`);
    assert.ok(ms < 250, `plan took ${ms.toFixed(1)}ms`);
    console.log(`   2365-plant plan: ${ms.toFixed(1)}ms, patches ${plan.regionsUsed}/${plan.regionCount}, expanded ${plan.expandedCells}`);
});

console.log(`\n${passed} auto-arrange checks passed`);
