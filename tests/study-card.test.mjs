import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const quiz = readFileSync(new URL("../pages/quiz.js", import.meta.url), "utf8");

test("study card carries the complete word information", () => {
    assert.match(quiz, /function studyCardHtml\(word/);
    const card = quiz.slice(quiz.indexOf("function studyCardHtml"), quiz.indexOf("function mountStudyCard"));
    assert.match(card, /pronButtonsHtml\(word\)/);          // pronunciation US/UK + IPA
    assert.match(card, /word\.english_definition/);          // English meaning
    assert.match(card, /chinese_definition/);                // Chinese meaning
    assert.match(card, /example_sentence/);                  // example
    assert.match(card, /part_of_speech/);
    assert.match(card, /yourPick/);                          // what the learner picked
    assert.match(card, /Got it — Next/);                     // closes only on tap
});

test("wrong answers wait for the learner in all three quiz flows", () => {
    // No timed advance remains on a wrong answer anywhere.
    assert.doesNotMatch(quiz, /isCorrect \? 900 : 1800/);
    assert.doesNotMatch(quiz, /isCorrect \? 900 : 1900/);
    // The card is mounted by the meaning, spelling and mixed flows.
    const mounts = quiz.match(/mountStudyCard\(/g) || [];
    assert.ok(mounts.length >= 4, `expected definition + 3 call sites, got ${mounts.length}`);
    // Correct answers keep the fast timed pace.
    assert.match(quiz, /if \(isCorrect\) setTimeout\(advance, 900\)/);
    assert.match(quiz, /if \(isCorrect\) setTimeout\(advance, 1100\)/);
});

test("say-it keeps its timed advance (its screen already shows the full word)", () => {
    assert.match(quiz, /item\.modality !== "say"/);
});
