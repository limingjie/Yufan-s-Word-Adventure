// Older-word drill entry regression: the phased drill's local runReview()
// was replaced by startMixed(), but its call remained at the end of render().
// Safari therefore threw "Can't find variable: runReview" on Start drill.
// Run: node tests/curve-drill.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const drill = readFileSync(new URL("../pages/curve-drill.js", import.meta.url), "utf8");
const quiz = readFileSync(new URL("../pages/quiz.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

check("drill starts through imported startMixed with no stray runReview call", () => {
    assert.ok(drill.includes("import { startMixed, makeWallet } from './quiz.js';"));
    assert.ok(drill.includes("startMixed(container, allWords, {"));
    assert.ok(!/\brunReview\s*\(/.test(drill), "no undefined runReview() call");
});

check("quiz exports the drill entry points it imports", () => {
    assert.ok(quiz.includes("export function makeWallet(startBalance)"));
    assert.ok(quiz.includes("export async function startMixed(container, allWords, opts = {})"));
});

check("route cache-busts the fixed drill module for Safari", () => {
    assert.ok(app.includes("import('../pages/curve-drill.js?v=drill1')"));
});

console.log(`curve-drill: ${passed} passed`);
