// Regression: the Harvest Tray panel could not be closed. It is anchored to
// the bottom of the screen with no height cap, so a tray with many rows grew
// taller than the viewport and pushed the head (and its Close button) off
// the top, with no way to scroll it back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../css/style.css", import.meta.url), "utf8");
const garden = readFileSync(new URL("../pages/garden.js", import.meta.url), "utf8");

test("farm panel is height-capped and scrolls internally", () => {
    const block = css.match(/\.farm-panel\s*\{([^}]*)\}/s)?.[1] || "";
    assert.match(block, /max-height:/, "panel must cap its height to the viewport");
    assert.match(block, /overflow-y:\s*auto/, "panel must scroll its own content");
});

test("farm panel head stays sticky so Close is always reachable", () => {
    assert.match(css, /\.farm-panel \.farm-pop > \.farm-pop-head:first-child\s*\{[^}]*position:\s*sticky/s);
});

test("harvest tray has a top and a bottom close control, both wired", () => {
    assert.ok(garden.includes('id="farmTrayClose"'), "top close button exists");
    assert.ok(garden.includes('id="farmTrayCloseBottom"'), "bottom close button exists");
    assert.match(garden, /#farmTrayClose"\)\.addEventListener\("click"/);
    assert.match(garden, /#farmTrayCloseBottom"\)\?\.addEventListener\("click"/);
});
