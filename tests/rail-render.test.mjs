// Ground-surface render dispatch: every surface that renders through
// renderCellTiles must have a branch there. Regression: the raised-bridge
// rewrite dropped the plain-rail branch, so rail away from a bridge (and
// not a crossing) rendered as bare grass checkerboard plates while trains
// still routed over it. Run: node tests/rail-render.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../js/lib/garden3d.js", import.meta.url), "utf8");
const start = src.indexOf("function renderCellTiles");
const end = src.indexOf("function addElevatedGroundTile", start);
assert.ok(start >= 0 && end > start, "renderCellTiles found");
const body = src.slice(start, end);

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

check("every ground-template surface has a render branch", () => {
    // runway/monorail render separately in buildGround; roadbridge/
    // railbridge decks render elevated via addElevatedGroundTile.
    for (const s of ["road", "trail", "sidewalk", "rail", "roundabout",
                     "fence", "crossing", "parking", "ocean", "beach"])
        assert.ok(body.includes(`cell?.surface === "${s}"`), `${s} branch present`);
});

check("plain rail renders at ground level, elevated rail does not double-render", () => {
    assert.ok(
        body.includes('if (!elevated && cell?.surface === "rail") addRailTile(x, z, adjacentTrack(c, r, "rail", cells));'),
        "non-elevated rail branch calls addRailTile with rail adjacency",
    );
    // Crossing keeps its own rail rendering (ties skipped, deck drawn).
    assert.ok(body.includes('cell?.surface === "crossing"'), "crossing branch present");
});

check("rail tile template cache key includes the rail neighbour mask", () => {
    const tplStart = src.indexOf("function cellTileTemplate");
    const tpl = src.slice(tplStart, src.indexOf("function grassDecorTemplate", tplStart));
    assert.ok(tpl.includes('["rail", "railbridge", "crossing"].includes(surf)'), "rail mask in template key");
    assert.ok(tpl.includes('mask(adjacentTrack(c, r, "rail", cells))'), "rail adjacency mask computed");
});

console.log(`rail-render: ${passed} passed`);
