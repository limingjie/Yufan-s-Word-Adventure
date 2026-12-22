// Manual placement: pond/fountain/cottage, animals and pedestrian are
// learner-placed tray items (no auto centre placement), and pedestrians
// spawn at the placed home. Run: node --test tests/manual-placement.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHOP, isPlaceable, isBulkBuy } from '../js/lib/coins.js';

const MANUAL = ['pond', 'fountain', 'cottage',
    'cat', 'dog', 'rabbit', 'chicken', 'pig', 'cow', 'deer', 'bear',
    'pedestrian'];
const garden3d = readFileSync(new URL('../js/lib/garden3d.js', import.meta.url), 'utf8');
const gardenPage = readFileSync(new URL('../pages/garden.js', import.meta.url), 'utf8');

test('structures, animals and pedestrian are tray placeables', () => {
    for (const code of MANUAL) {
        assert.equal(isPlaceable(code), true, code);
        assert.deepEqual(SHOP[code].footprint, code === 'cottage' ? [2, 2] : [1, 1], code);
        assert.equal(isBulkBuy(code), false, `${code} buys one at a time`);
    }
    // Sky critters / gnome stay ambient (out of scope for this change).
    for (const code of ['butterflies', 'bees', 'bird', 'gnome'])
        assert.equal(isPlaceable(code), false, code);
});

test('no auto-assignment path remains', () => {
    for (const gone of ['assignStructureHomes', 'assignAnimalHomes',
        'addStructure', 'addAnimal', 'randomPedestrianStart',
        'pedestrianSpawnCells'])
        assert.ok(!garden3d.includes(gone), `garden3d: ${gone} removed`);
    assert.ok(!gardenPage.includes('addStructure'), 'page: no addStructure buy path');
    assert.ok(!gardenPage.includes('addAnimal'), 'page: no addAnimal buy path');
    // Buy flow: placeable branch (tray + Place now) is the only route for
    // these codes; unplaced rows (col == null) form the tray.
    assert.ok(gardenPage.includes('isPlaceable(i.item_code) && i.col == null'));
    assert.ok(gardenPage.includes('isPlaceable(i.item_code) && i.col != null'));
});

test('pedestrian spawns at placed home; walkway home never re-homed', () => {
    const addWalker = garden3d.slice(garden3d.indexOf('function addWalker'),
        garden3d.indexOf('function vehicleHomeHeading'));
    assert.ok(addWalker.includes('randomPointInCell(home.c, home.r)'),
        'spawn inside placed home cell');
    assert.ok(!addWalker.includes('randomPedestrianStart'));
    assert.ok(garden3d.includes(
        '!(it.code === "pedestrian" && WALKWAY_SURFACES.has(cell.surface))'),
        'trail/sidewalk home exempt from re-home');
});

test('placement validation kinds cover the manual items', () => {
    // kindOf routes pedestrian/animal/structure to their validators:
    // animal = clear grass, pedestrian = grass/trail/sidewalk,
    // structure = clear block. Rotate stays structure-only.
    assert.ok(garden3d.includes('if (code === "pedestrian") return "pedestrian";'));
    assert.ok(garden3d.includes('if (info?.animal) return "animal";'));
    assert.ok(garden3d.includes('if (isStructure(code)) return "structure";'));
    assert.ok(garden3d.includes('STRUCTURE_CODES.includes(code)'),
        'structures rotatable in Arrange');
});
