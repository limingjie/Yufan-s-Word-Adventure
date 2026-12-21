// Logic tests for garden placement performance gating (js/lib/garden3d.js).
// garden3d.js imports Three.js from a CDN, so it cannot be imported in Node;
// instead the pure gardenEditPlan() function is extracted from the source
// and evaluated directly, plus source-level regression checks for the
// expensive paths it gates. Run: node --test tests/garden-edit-plan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../js/lib/garden3d.js', import.meta.url), 'utf8');

// Extract SURFACE_VEHICLE_NETWORKS + gardenEditPlan (pure, no dependencies).
const start = src.indexOf('const SURFACE_VEHICLE_NETWORKS');
const end = src.indexOf('\nexport function createGarden', start);
assert.ok(start >= 0 && end > start, 'gardenEditPlan block found');
const block = src.slice(start, end).replace('export function gardenEditPlan', 'function gardenEditPlan');
const gardenEditPlan = new Function(`${block}; return gardenEditPlan;`)();

test('road/tile/pond edits do not rebuild holiday decor', () => {
    for (const edit of [
        { code: 'road', surface: 'road' },
        { code: 'rail', surface: 'rail' },
        { code: 'trail', surface: 'trail' },
        { code: 'pond' },
        { code: 'fountain' },
        { code: 'crosswalk', crosswalk: true },
        { code: 'squish_cat' },
        { code: 'car', surface: null },
    ]) assert.equal(gardenEditPlan(edit).holiday, false, JSON.stringify(edit));
});

test('bounds/building/cottage/lamp/tree edits rebuild holiday decor', () => {
    assert.equal(gardenEditPlan({ code: 'road', surface: 'road', boundsChanged: true }).holiday, true);
    assert.equal(gardenEditPlan({ code: 'school', building: true }).holiday, true);
    assert.equal(gardenEditPlan({ code: 'cottage' }).holiday, true);
    assert.equal(gardenEditPlan({ code: 'lamppost' }).holiday, true);
    assert.equal(gardenEditPlan({ code: 'roundtree' }).holiday, true);
    assert.equal(gardenEditPlan({ unknown: true }).holiday, true);
});

test('crosswalk reconcile only on road/crosswalk/roundabout edits', () => {
    assert.equal(gardenEditPlan({ code: 'road', surface: 'road' }).crosswalk, true);
    assert.equal(gardenEditPlan({ code: 'highway', surface: 'road' }).crosswalk, true);
    assert.equal(gardenEditPlan({ code: 'crosswalk', crosswalk: true }).crosswalk, true);
    assert.equal(gardenEditPlan({ code: 'roundabout', surface: 'roundabout' }).crosswalk, true);
    assert.equal(gardenEditPlan({ code: 'rail', surface: 'rail' }).crosswalk, false);
    assert.equal(gardenEditPlan({ code: 'pond' }).crosswalk, false);
    assert.equal(gardenEditPlan({ code: 'school', building: true }).crosswalk, false);
    assert.equal(gardenEditPlan({ unknown: true }).crosswalk, true);
});

test('vehicle re-anchor scoped to the edited network', () => {
    assert.deepEqual(gardenEditPlan({ surface: 'road' }).vehicleNetworks, ['road']);
    assert.deepEqual(gardenEditPlan({ surface: 'crossing' }).vehicleNetworks, ['road', 'rail']);
    assert.deepEqual(gardenEditPlan({ surface: 'railbridge' }).vehicleNetworks, ['rail']);
    assert.deepEqual(gardenEditPlan({ surface: 'monorailbridge' }).vehicleNetworks, ['monorail']);
    assert.deepEqual(gardenEditPlan({ surface: 'runway' }).vehicleNetworks, ['runway']);
    assert.deepEqual(gardenEditPlan({ surface: 'ocean' }).vehicleNetworks, ['water']);
    assert.deepEqual(gardenEditPlan({ code: 'pond' }).vehicleNetworks, []);
    assert.deepEqual(gardenEditPlan({ code: 'school', building: true }).vehicleNetworks, []);
    assert.equal(gardenEditPlan({ unknown: true }).vehicleNetworks, null); // all
});

test('source regression checks: expensive paths stay gated', () => {
    // No whole-garden plant hit mesh / raycast target.
    assert.ok(!src.includes('plantHitMesh'), 'plantHitMesh removed');
    // refreshAfterEdit gates holiday + crosswalk through the plan.
    const refresh = src.slice(src.indexOf('function refreshAfterEdit'), src.indexOf('// ── Re-grow'));
    assert.ok(refresh.includes('if (plan.holiday || boundsChanged) buildHoliday();'));
    assert.ok(refresh.includes('if (plan.crosswalk)'));
    assert.ok(!refresh.includes('updateNightGlow();'), 'no full-props night glow on edit');
    // Shared-map reconcile signatures.
    assert.ok(src.includes('function reconcileCrosswalkPlacements(cells = computeCells())'));
    assert.ok(src.includes('function rehomeBlockedAnimals(cells = computeCells())'));
    // Arrange/shop freeze + offscreen pause + shop API.
    assert.ok(src.includes('const frozen = arrange || shopOpen;'));
    assert.ok(src.includes('IntersectionObserver'));
    assert.ok(src.includes('function setShopOpen(on)'));
    // Grass template caches.
    assert.ok(src.includes('grassDecorTemplates'));
    assert.ok(src.includes('cushionTemplates'));
});
