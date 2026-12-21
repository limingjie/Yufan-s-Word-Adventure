// Synthetic same-sense tests — run: node scripts/test-sense.mjs
// No network, no framework (Decision 1: no npm). Covers the polyseme
// garbage cases: content / credit / integrity / absorb, where POS,
// definition, Chinese and example used to come from different senses,
// plus non-CJK Chinese, thesaurus-junk examples and archaic senses.
import assert from "node:assert/strict";
import {
    cleanChinese, cleanExample, pickQuizDefinition, sanitizeChinese,
} from "../js/lib/sense.js";
import {
    chooseSenseCandidate, fromDictionaryApi, fromFreeDictionary,
} from "../js/lib/lookup.js";
import { normalizeEntries } from "../js/lib/custom-packs.js";
import { clozeSentence } from "../js/lib/questions.js";

let n = 0;
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };

// ── Chinese garbage ─────────────────────────────────────────────────────
eq(cleanChinese("kredit", "credit"), null, "non-CJK Chinese rejected");
eq(cleanChinese("コンテンツ", "content"), null, "katakana rejected");
eq(cleanChinese("내용", "content"), null, "hangul rejected");
eq(cleanChinese("credit 信用 blah", "credit"), null, "mixed Latin garbage rejected whole");
eq(cleanChinese("信用 (xìnyòng)", "credit"), "信用", "trailing pinyin note stripped");
eq(cleanChinese("內容 /内容", "content"), "内容", "Traditional /Simplified keeps simplified");
eq(cleanChinese("吸收/理解", "absorb"), "吸收；理解", "alternatives kept");
eq(cleanChinese("国际音标", "absorb"), null, "Wiktionary meta rejected");
eq(sanitizeChinese("absorb 吸收カ", "absorb"), "吸收", "save-time strips non-CJK");
eq(sanitizeChinese("kredit", "credit"), null, "save-time no-CJK becomes empty");

// ── Thesaurus-junk examples ─────────────────────────────────────────────
for (const junk of [
    "Near-synonym: contents, insides",
    "Holonyms: book, volume",
    "Meronyms: chapter, page",
    "Synonyms: trust, faith, belief",
    "Coordinate terms: honesty, virtue",
    "See also: absorbent",
    "trust, faith, belief, confidence",
]) eq(cleanExample(junk), null, `junk example rejected: ${junk}`);
eq(cleanExample("The sponge will absorb the water."),
    "The sponge will absorb the water.", "real example kept");

// ── content: noun 内容 vs adjective 满足的 ──────────────────────────────
const content = fromFreeDictionary({ entries: [
    { partOfSpeech: "noun", senses: [{
        definition: "The things that are contained in something.",
        translations: [{ language: { code: "zh" }, word: "内容" }],
        examples: ["Near-synonym: contents, insides"],
        synonyms: ["contents"],
    }] },
    { partOfSpeech: "adjective", senses: [{
        definition: "Satisfied with what one has.",
        translations: [{ language: { code: "zh" }, word: "满足的" }],
        examples: ["I am content with my small garden."],
    }] },
    { partOfSpeech: "verb", senses: [{
        definition: "(archaic) To satisfy or appease someone.",
        translations: [{ language: { code: "zh" }, word: "使满足" }],
        examples: ["He contented himself with little."],
    }] },
] }, "content");
eq(content.candidates.length, 2, "content: archaic sense dropped");
eq(content.candidates[0].example_sentence, null, "content: junk example not attached to noun sense");
const contentNoun = chooseSenseCandidate(content.candidates, { preferredChinese: "内容" });
eq([contentNoun.part_of_speech, contentNoun.chinese_definition, contentNoun.example_sentence],
    ["noun", "内容", null], "content: preferred 内容 picks noun bundle, no borrowed adjective example");
const contentAdj = chooseSenseCandidate(content.candidates, { preferredChinese: "满足的" });
eq([contentAdj.part_of_speech, contentAdj.chinese_definition, contentAdj.example_sentence],
    ["adjective", "满足的", "I am content with my small garden."],
    "content: preferred 满足的 picks adjective bundle with its own example");

// ── credit: 信任 / 信用 / 赞扬, garbage Chinese + junk example ─────────
const credit = fromFreeDictionary({ entries: [
    { partOfSpeech: "noun", senses: [
        { definition: "(obsolete) Belief or trust in something.",
          translations: [{ language: { code: "zh" }, word: "信任" }],
          examples: ["I give credit to his story."] },
        { definition: "Trust in someone's ability to pay later.",
          translations: [
              { language: { code: "zh" }, word: "kredit" },
              { language: { code: "zh" }, word: "信用" }],
          examples: ["Holonyms: banking, finance", "The bank checked her credit first."],
          synonyms: ["trustworthiness"] },
        { definition: "Public praise for something done well.",
          translations: [{ language: { code: "zh" }, word: "赞扬" }],
          examples: ["She deserves credit for the rescue."] },
    ] },
] }, "credit");
eq(credit.candidates.length, 2, "credit: obsolete sense dropped");
eq(credit.candidates[0].chinese_definition, "信用",
    "credit: garbage translation skipped, clean same-sense Chinese used");
eq(credit.candidates[0].example_sentence, "The bank checked her credit first.",
    "credit: junk example skipped for the sense's real example");
const creditPraise = chooseSenseCandidate(credit.candidates, { preferredChinese: "赞扬" });
eq(creditPraise.definition, "Public praise for something done well.",
    "credit: preferred 赞扬 picks praise sense, not the money sense");

// ── integrity: 诚信 vs 完整性 ────────────────────────────────────────────
const integrity = fromDictionaryApi([{ meanings: [
    { partOfSpeech: "noun", synonyms: ["honesty", "wholeness"], definitions: [
        { definition: "The quality of being honest and having strong moral principles.",
          example: "She is a woman of integrity.",
          synonyms: ["honesty"] },
        { definition: "The state of being whole and undivided.",
          example: "Near-synonym: wholeness, unity" },
        { definition: "(dated) Soundness of a structure or system.",
          example: "The integrity of the bridge was tested." },
    ] },
] }], "integrity");
eq(integrity.candidates.length, 2, "integrity: dated sense dropped");
eq(integrity.candidates[0].synonyms, "honesty",
    "integrity: definition-level synonyms only, POS-wide list not mixed in");
eq(integrity.candidates[1].example_sentence, null,
    "integrity: junk example dropped, not replaced by another sense's");

// ── absorb: 吸收 vs 理解 ─────────────────────────────────────────────────
const absorb = fromFreeDictionary({ entries: [
    { partOfSpeech: "verb", senses: [
        { definition: "To take in or soak up a liquid.",
          translations: [{ language: { code: "zh" }, word: "吸收" }],
          examples: ["The sponge will absorb the water."] },
        { definition: "To understand and remember new information.",
          translations: [{ language: { code: "zh" }, word: "理解" }],
          examples: ["Near-synonym: grasp, take in"] },
        { definition: "Alternative form of absorbe." },
    ] },
] }, "absorb");
eq(absorb.candidates.length, 2, "absorb: form-of sense dropped");
const absorbUnderstand = chooseSenseCandidate(absorb.candidates, { preferredChinese: "理解" });
eq([absorbUnderstand.chinese_definition, absorbUnderstand.example_sentence],
    ["理解", null], "absorb: preferred 理解 picks understand sense with no borrowed sponge example");
const absorbPrimary = chooseSenseCandidate(absorb.candidates, {});
eq(absorbPrimary.chinese_definition, "吸收", "absorb: primary sense wins without a preference");

// Whole-word translation aligning with a candidate prefers that sense.
eq(chooseSenseCandidate(absorb.candidates, { fallbackChinese: ["理解"] }).chinese_definition,
    "理解", "absorb: fallback translation alignment prefers its sense");

// ── Meaning quiz: shortest clean POS-matching, no length cue ───────────
const stored = [
    "(noun) The things that are contained in a book, box or other container, taken together.",
    "(adjective) Pleased and satisfied with what one has and not wanting more.",
    "(adjective) Satisfied.",
    "(verb) (archaic) To satisfy.",
].join("\n");
eq(pickQuizDefinition(stored, "adjective"), "Satisfied.",
    "quiz: shortest adjective sense, not the longest line");
eq(pickQuizDefinition(stored, "noun"),
    "The things that are contained in a book, box or other container, taken together.",
    "quiz: noun POS restricts to the noun sense");
eq(pickQuizDefinition("(verb) (archaic) To satisfy.\n(verb) To make content.", "verb"),
    "To make content.", "quiz: archaic line skipped for a clean one");
eq(pickQuizDefinition("Near-synonym: contents", "noun"), null,
    "quiz: thesaurus junk is not an option");

// ── Import validation ───────────────────────────────────────────────────
const imported = normalizeEntries([
    ["credit", "kredit", "Holonyms: banking, finance"],
    ["absorb", "吸收", "The sponge will absorb the water."],
    ["content", "内容", "Near-synonym: contents"],
]);
eq(imported.words, [
    ["credit", "", ""],
    ["absorb", "吸收", "The sponge will absorb the water."],
    ["content", "内容", ""],
], "import: garbage Chinese/example dropped for lookup to fill");
eq(imported.errors.length, 1, "import: dropped fields reported");

// ── Cloze never built on junk ───────────────────────────────────────────
eq(clozeSentence({ word: "content", example_sentence: "Near-synonym: contents, insides" }),
    null, "cloze: junk example yields no cloze");
eq(clozeSentence({ word: "absorb", example_sentence: "The sponge will absorb the water." }),
    "The sponge will _____ the water.", "cloze: real example blanked");

console.log(`test-sense: ${n} assertions passed`);
