// Cottage enlarged 1x1 -> two-floor 2x2: catalog footprint, whole-footprint
// validation/occupancy, grandfathered existing placement, holiday facade.
// Run: node --test tests/cottage-two-floors.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHOP, isPlaceable, isBulkBuy } from '../js/lib/coins.js';

const garden3d = readFileSync(new URL('../js/lib/garden3d.js', import.meta.url), 'utf8');

test('catalog: cottage is a 2x2 buy-one placeable', () => {
    assert.deepEqual(SHOP.cottage.footprint, [2, 2]);
    assert.equal(isPlaceable('cottage'), true);
    assert.equal(isBulkBuy('cottage'), false);
    assert.match(SHOP.cottage.desc, /Two floors · 2×2/);
    // Pond/fountain unchanged.
    assert.deepEqual(SHOP.pond.footprint, [1, 1]);
    assert.deepEqual(SHOP.fountain.footprint, [1, 1]);
});

test('model spans the 2x2 footprint with two floors', () => {
    const house = garden3d.slice(garden3d.indexOf('function buildHouse'),
        garden3d.indexOf('function buildFountain'));
    assert.ok(house.includes('rbox(g, 1.52, 0.82, 1.36'), 'ground floor ~1.5 wide');
    assert.ok(house.includes('1.72, 0.1, 1.72'), 'foundation inside 2x2');
    assert.ok(house.includes('floor band'), 'trim band marks the floor divide');
    assert.ok(house.includes('rbox(g, 1.46, 0.78, 1.3, 0, 1.39'), 'upper floor');
    assert.ok(house.includes('upper-floor windows'));
    assert.ok(house.includes('balcony door'));
    assert.ok(house.includes('bcyl(g, 0.08, 1.62, 0, 2.3'), 'ridge raised for two floors');
    // Balcony stays inside the footprint (front rail z 0.93 < 1).
    assert.ok(house.includes('0, 1.28, 0.93'), 'balcony rail inside 2x2');
});

test('occupancy reserves footprint, grandfathering overlaps', () => {
    const branch = garden3d.slice(garden3d.indexOf('} else if (it.code === "cottage")'),
        garden3d.indexOf('} else if (isStructure(it.code)'));
    assert.ok(branch.includes('footprintCells(it.code, it.col, it.row'));
    assert.ok(branch.includes('isAnchor'), 'anchor always reserved');
    assert.ok(branch.includes('!existing?.occupant'), 'never evicts occupant');
    assert.ok(branch.includes('ref: it.id'));
    // Bounds include the whole footprint.
    assert.ok(garden3d.includes('isDecor(it.code) || it.code === "cottage")'));
    // Tap-select works from any footprint cell.
    assert.ok(garden3d.includes('it.code === "rollercoaster" || it.code === "cottage")'));
});

test('placement validation needs four clear grass blocks', () => {
    const v = garden3d.slice(garden3d.indexOf('if (kind === "structure")'),
        garden3d.indexOf('if (kind === "attraction")'));
    assert.ok(v.includes('footprintCells(code, c, r, rotation)'));
    assert.ok(v.includes('The cottage needs four clear grass blocks (2×2).'));
    assert.ok(v.includes('target.occupant !== "animal"'), 'animal home re-homes');
});

test('holiday decor sits on the enlarged facade', () => {
    assert.ok(garden3d.includes('isCottage ? 0.72 : fd / 2 + 0.03'));
    assert.ok(garden3d.includes('isCottage ? 1.45'));
    // Two-floor facade: holiday decor lifted, ground props stay grounded.
    assert.ok(garden3d.includes('isCottage ? 0.38 : 0'));
    assert.ok(garden3d.includes('-lift / scale'));
    // Gnome cottage spot at footprint centre.
    assert.ok(garden3d.includes('x - SP / 2, TOP + 1.2, z - SP / 2'));
});
