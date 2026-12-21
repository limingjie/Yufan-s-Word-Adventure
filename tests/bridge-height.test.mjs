// Raised-bridge elevation + boat routing (pure helpers, no DOM/WebGL).
// Run: node tests/bridge-height.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// garden3d.js imports Three.js from a CDN, so extract the pure bridge block
// (same approach as tests/garden-edit-plan.test.mjs).
const src = readFileSync(new URL("../js/lib/garden3d.js", import.meta.url), "utf8");
const start = src.indexOf("const BRIDGE_SURFACES");
const end = src.indexOf("const SURFACE_VEHICLE_NETWORKS", start);
assert.ok(start >= 0 && end > start, "bridge block found");
const block = src.slice(start, end).replaceAll("export function ", "function ").replaceAll("export const ", "const ");
const { BRIDGE_DECK_LIFT, BRIDGE_PIER_OFFSET, BRIDGE_PIER_RADIUS, bridgePierPositions, rampStretch, bridgeElevation, bridgeLiftAt, cellCarries } =
    new Function(`${block}; return { BRIDGE_DECK_LIFT, BRIDGE_PIER_OFFSET, BRIDGE_PIER_RADIUS, bridgePierPositions, rampStretch, bridgeElevation, bridgeLiftAt, cellCarries };`)();

const cells = (entries) => new Map(entries.map(([c, r, cell]) => [`${c}:${r}`, cell]));
const L = BRIDGE_DECK_LIFT;
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

check("boats sail under every bridge type", () => {
    for (const bridgeSurface of ["roadbridge", "railbridge", "footbridge"])
        assert.equal(cellCarries({ surface: "ocean", bridgeSurface }, "water"), true, bridgeSurface);
    assert.equal(cellCarries({ surface: "ocean", monorailSurface: "monorailbridge" }, "water"), true);
    assert.equal(cellCarries({ surface: "ocean" }, "water"), true);
    assert.equal(cellCarries({ surface: "road", bridgeSurface: "roadbridge" }, "water"), false);
});

check("road bridge: deck flat, two-cell ramps both banks, continuous edges", () => {
    const m = cells([
        [0, 0, { surface: "road" }], [1, 0, { surface: "road" }],
        [2, 0, { surface: "ocean", bridgeSurface: "roadbridge" }],
        [3, 0, { surface: "ocean", bridgeSurface: "roadbridge" }],
        [4, 0, { surface: "road" }], [5, 0, { surface: "road" }], [6, 0, { surface: "road" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(e.get("2:0").road.center, L);
    assert.equal(e.get("3:0").road.center, L);
    // West bank: cell 1 spans L/2..L, cell 0 spans 0..L/2.
    assert.equal(bridgeLiftAt(e.get("1:0").road, -0.5, 0), L / 2);
    assert.equal(bridgeLiftAt(e.get("1:0").road, 0.5, 0), L);
    assert.equal(bridgeLiftAt(e.get("0:0").road, -0.5, 0), 0);
    assert.equal(bridgeLiftAt(e.get("0:0").road, 0.5, 0), L / 2);
    // East bank mirrors; cell 6 is beyond the ramp and stays flat.
    assert.equal(bridgeLiftAt(e.get("4:0").road, -0.5, 0), L);
    assert.equal(bridgeLiftAt(e.get("5:0").road, 0.5, 0), 0);
    assert.equal(e.get("6:0"), undefined);
});

check("single bank cell ramps the whole lift when approach does not run straight", () => {
    const m = cells([
        [0, 0, { surface: "rail" }],
        [1, 0, { surface: "ocean", bridgeSurface: "railbridge" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(bridgeLiftAt(e.get("0:0").rail, -0.5, 0), 0);
    assert.equal(bridgeLiftAt(e.get("0:0").rail, 0.5, 0), L);
});

check("parallel road beside the span does not ramp", () => {
    const m = cells([
        [2, 0, { surface: "ocean", bridgeSurface: "roadbridge" }],
        [3, 0, { surface: "ocean", bridgeSurface: "roadbridge" }],
        [2, 1, { surface: "road" }], [3, 1, { surface: "road" }],
        [1, 0, { surface: "road" }], [4, 0, { surface: "road" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(e.get("2:1"), undefined);
    assert.equal(e.get("3:1"), undefined);
    assert.ok(e.get("1:0").road && e.get("4:0").road);
});

check("footbridge ramps trail banks at its ends only", () => {
    const m = cells([
        [0, 0, { surface: "trail" }],
        [1, 0, { surface: "ocean", bridgeSurface: "footbridge" }],
        [2, 0, { surface: "ocean", bridgeSurface: "footbridge" }],
        [3, 0, { surface: "sidewalk" }],
        [1, 1, { surface: "trail" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(e.get("1:0").walk.center, L);
    assert.ok(e.get("0:0").walk && e.get("3:0").walk);
    assert.equal(e.get("1:1"), undefined);
});

check("monorail bridge deck and approach ramps", () => {
    const m = cells([
        [0, 0, { surface: "grass", monorailSurface: "monorail" }],
        [1, 0, { surface: "ocean", monorailSurface: "monorailbridge" }],
        [2, 0, { surface: "grass", monorailSurface: "monorail" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(e.get("1:0").monorail.center, L);
    assert.equal(bridgeLiftAt(e.get("0:0").monorail, 0.5, 0), L);
    assert.equal(bridgeLiftAt(e.get("2:0").monorail, -0.5, 0), L);
});

check("two bridges one cell apart meet as a flat elevated link", () => {
    const m = cells([
        [0, 0, { surface: "ocean", bridgeSurface: "roadbridge" }],
        [1, 0, { surface: "road" }],
        [2, 0, { surface: "ocean", bridgeSurface: "roadbridge" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(e.get("1:0").road.kind, "link");
    assert.equal(bridgeLiftAt(e.get("1:0").road, -0.5, 0), L);
    assert.equal(bridgeLiftAt(e.get("1:0").road, 0.5, 0), L);
});

check("legacy grass bridge still decks and ramps", () => {
    const m = cells([
        [0, 0, { surface: "road" }],
        [1, 0, { surface: "roadbridge", bridgeSurface: "roadbridge" }],
    ]);
    const e = bridgeElevation(m);
    assert.equal(e.get("1:0").road.center, L);
    assert.ok(e.get("0:0").road);
});

check("corner piers clear boat channel and vehicle lane on both axes", () => {
    const piers = bridgePierPositions();
    assert.equal(piers.length, 4);
    // Widest boat half-width ~0.34 (ferry + life rings) crossing under the
    // span on either centreline; widest vehicle half-width ~0.26 driving
    // the span/bank ramp on either centreline. Every pier's inner edge
    // must clear both, whichever axis the span runs.
    for (const [ox, oz] of piers) {
        assert.ok(Math.abs(ox) - BRIDGE_PIER_RADIUS > 0.34, `pier x ${ox} in boat channel`);
        assert.ok(Math.abs(oz) - BRIDGE_PIER_RADIUS > 0.34, `pier z ${oz} in boat channel`);
        assert.ok(Math.abs(ox) - BRIDGE_PIER_RADIUS > 0.26, `pier x ${ox} in vehicle lane`);
        assert.ok(Math.abs(oz) - BRIDGE_PIER_RADIUS > 0.26, `pier z ${oz} in vehicle lane`);
        // …while still standing under the deck footprint (cell half = 0.5).
        assert.ok(Math.abs(ox) + BRIDGE_PIER_RADIUS <= 0.56);
        assert.ok(Math.abs(oz) + BRIDGE_PIER_RADIUS <= 0.56);
    }
    assert.equal(BRIDGE_PIER_OFFSET, 0.46);
});

check("ramp stretch makes tilted tile project a full cell (no seam gap)", () => {
    for (const slope of [0, L / 2, L]) {
        const tilt = Math.atan(slope);
        const projected = rampStretch(slope) * Math.cos(tilt);
        assert.ok(Math.abs(projected - 1) < 1e-9, `slope ${slope} projects ${projected}`);
        // Unstretched, the same tile fell short — the reported gap.
        if (slope > 0) assert.ok(Math.cos(tilt) < 0.94, `slope ${slope} gap exists unstretched`);
    }
});

console.log(`\n${passed} bridge-height tests passed`);
