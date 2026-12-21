// sense.js — same-sense validation helpers (pure, no DOM/network).
//
// One saved word teaches ONE sense: part of speech, English definition,
// Chinese meaning and example sentence must all describe that same sense.
// Lookup (lookup.js) picks a single sense candidate atomically; these
// helpers reject the garbage that used to leak in around the edges:
// - Chinese fields with no CJK, or mixed with kana/hangul/Latin junk
// - thesaurus-list "examples" ("Near-synonym: …", "Holonyms: …")
// - archaic/obsolete/dated senses and form-of definitions
// ("Plural of …", "Alternative form of …")
// and pick the meaning-quiz option text without a length cue.

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
// Letters of any non-CJK script (Latin incl. accents, kana, hangul,
// Cyrillic, Greek, Arabic, Hebrew, Thai, Devanagari, …).
const NON_CJK_LETTER = /[A-Za-zÀ-ɏḀ-ỿͰ-ϿЀ-ӿ֐-׿؀-ۿऀ-ॿ฀-๿぀-ヿ가-힯]/;
const ZH_META = /發音|发音|音標|音标|幫助|帮助|國際|国际|維基|维基|詞條|词条/;

const POS_ALIASES = {
adj: "adjective", adv: "adverb", n: "noun", v: "verb",
prep: "preposition", conj: "conjunction", pron: "pronoun",
interj: "interjection", "proper noun": "noun",
"phrasal verb": "verb", "auxiliary verb": "verb",
"modal verb": "verb", "transitive verb": "verb",
"intransitive verb": "verb",
};

/** Canonical part of speech for comparison ("adj" / "Proper Noun" → …). */
export function normalizePos(pos) {
const p = String(pos || "").trim().toLowerCase().replace(/\s+/g, " ");
if (!p) return null;
return POS_ALIASES[p] || p;
}

const ARCHAIC_LABEL = /^(?:\(\s*(?:archaic|obsolete|dated)\b[^)]*\)|\[\s*(?:archaic|obsolete|dated)\b[^\]]*\]|(?:archaic|obsolete|dated)\s*[:\-–—])/i;
const ARCHAIC_TAGS = new Set(["archaic", "obsolete", "dated"]);

/** True when a sense is marked archaic/obsolete/dated, by tag or label. */
export function isArchaicSense(text, tags) {
const list = Array.isArray(tags)? tags: (tags? [tags]: []);
if (list.some((t) => ARCHAIC_TAGS.has(String(t).trim().toLowerCase()))) return true;
return ARCHAIC_LABEL.test(String(text || "").trim());
}

const FORM_OF = /^(?:alternative (?:form|spelling) of|misspelling of|plural of|singular of|past (?:tense|participle) of|present participle of|third-person singular[^.]* of|comparative of|superlative of|synonym of|antonym of|abbreviation of|initialism of|acronym of)\b/i;

/** "Plural of X" style definitions teach no meaning of their own. */
export function isFormOfDefinition(text) {
return FORM_OF.test(String(text || "").trim());
}

const THESAURUS_LABEL = "(?:near[-]synonyms?|synonyms?|antonyms?|holonyms?|meronyms?|hypernyms?|hyponyms?|troponyms?|coordinate terms?|derived terms?|related terms?|see also|thesaurus|usage notes?|etymology)";
const THESAURUS_START = new RegExp(`^[\\s"'“”\\[(]*${THESAURUS_LABEL}\\b\\s*[:\\-–—]`, "i");
const THESAURUS_ANYWHERE = new RegExp(`\\b${THESAURUS_LABEL}\\s*:`, "i");

/** Thesaurus-list junk that Wiktionary sometimes parks in examples. */
export function isThesaurusJunk(text) {
const s = String(text || "").trim();
if (!s) return false;
if (THESAURUS_START.test(s) || THESAURUS_ANYWHERE.test(s)) return true;
if (/^(?:synonyms?|antonyms?|near[-]synonyms?) of\b/i.test(s)) return true;
return false;
}

/**
* A usable example sentence, or null. Rejects thesaurus lists, wiki
* markup, URLs, bare word lists and fragments — callers treat null as
* "no example" and let lookup fill a real one instead of saving junk.
*/
export function cleanExample(text) {
if (!text) return null;
let s = String(text).trim().replace(/\s+/g, " ");
// Strip one pair of wrapping quotes around the whole sentence.
if (/^["“].*["”]$/.test(s) && s.length > 2) s = s.slice(1, -1).trim();
if (s.length < 8 || s.length > 300) return null;
if (isThesaurusJunk(s) || isArchaicSense(s)) return null;
if (/https?:|www\.|\[\[|\]\]|\{\{|<[^>]+>/.test(s)) return null;
const words = s.match(/[A-Za-z][A-Za-z'-]*/g) || [];
if (words.length < 2) return null;
// Comma-separated term list with no sentence ending: "a, b, c, d".
const commas = (s.match(/,/g) || []).length;
if (commas >= 3 &&!/[.!?]["'”]?$/.test(s)) return null;
return s;
}

/**
* Strict Chinese candidate (lookup / import): must be CJK with Chinese
* punctuation only. Mixed-script garbage ("kredit 信用", kana/hangul
* fragments, pinyin sentences) is rejected whole rather than salvaged,
* so another source — or lookup — can supply a clean meaning.
* A trailing parenthesised pinyin/Latin note is the one exception.
* "Traditional /Simplified" keeps the simplified part.
*/
export function cleanChinese(text, word) {
if (!text) return null;
let s = String(text).trim();
const slash = s.indexOf("/");
if (slash >= 0 && CJK.test(s.slice(slash + 1)) && /\s\/|\/\s/.test(s)) {
s = s.slice(slash + 1).trim(); // Traditional /Simplified
}
s = s.replace(/[（(][^）)]*[A-Za-zÀ-ɏ][^）)]*[）)]\s*$/, "").trim();
if (!CJK.test(s)) return null;
if (word && s.toLowerCase() === String(word).toLowerCase()) return null;
if (ZH_META.test(s) || s.length > 24) return null; // Wiktionary meta lines
if (NON_CJK_LETTER.test(s)) return null;
// Only CJK, Chinese punctuation and separators may remain.
if (/[^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\s，。；、：？！·…—～「」『』《》〈〉（）;,\/()\-]/u.test(s)) return null;
return normalizeChinesePunct(s);
}

/**
* Save-time Chinese enforcement (Decision 6, Chinese-only): strip every
* non-CJK character (ASCII, kana, hangul, emoji…) so English can never
* leak into the Chinese field and give away spelling answers. Returns
* null when no CJK remains — the field is then simply empty.
*/
export function sanitizeChinese(text, word) {
if (!text) return null;
const s = String(text)
.replace(/[^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff，。；、：？！·…—～「」『』《》〈〉（）;,\/()\-]/gu, "")
.trim();
if (!CJK.test(s)) return null;
if (word && s.toLowerCase() === String(word).toLowerCase()) return null;
if (ZH_META.test(s)) return null;
return normalizeChinesePunct(s);
}

function normalizeChinesePunct(s) {
const out = s
.replace(/\//g, "；").replace(/;/g, "；").replace(/,/g, "，")
.replace(/[()]/g, "").replace(/\s+/g, " ")
.replace(/^[；，。、\s]+/, "").replace(/[；、\s]+$/, "")
.trim();
return CJK.test(out)? out: null;
}

/** Do two Chinese glosses share a meaning token? (sense alignment) */
export function chineseOverlap(a, b) {
const tokens = (s) => String(s || "").split(/[；、，,;\/]/).map((t) => t.trim()).filter(Boolean);
const ta = tokens(a), tb = tokens(b);
return ta.some((x) => tb.some((y) =>
x === y || (x.length >= 2 && y.includes(x)) || (y.length >= 2 && x.includes(y))));
}

const REGISTER_LABEL = /^\((?:informal|formal|colloquial|slang|countable|uncountable|transitive|intransitive|usually|often|sometimes|chiefly|mainly|especially|literary|humorous|derogatory|offensive|vulgar|technical|figurative)\)\s*/i;

/** Parse stored english_definition lines into {pos, text, index}. */
export function parseDefinitionLines(text) {
return String(text || "").split("\n").map((raw, index) => {
const line = raw.trim();
if (!line) return null;
const m = line.match(/^\(([^)]+)\)\s*(.+)$/);
// A leading "(noun)" is a POS tag; "(archaic) …" is a sense label
// on an untagged line, not a part of speech.
if (m &&!ARCHAIC_LABEL.test(line) &&!REGISTER_LABEL.test(line)) {
return { pos: normalizePos(m[1]), text: m[2].trim(), index};
}
return { pos: null, text: line, index};
}).filter(Boolean);
}

function isCleanDefinition(line) {
const t = line.text.replace(REGISTER_LABEL, "").trim();
return t.length >= 4 && /[A-Za-z]/.test(t)
&&!isArchaicSense(t) &&!isFormOfDefinition(t) &&!isThesaurusJunk(t);
}

/**
* Meaning-quiz option text: the SHORTEST clean definition whose POS tag
* matches the word's part of speech (untagged lines next, other POS
* last; archaic lines only when nothing clean exists). Picking the
* longest line made the correct option systematically the longest —
* a length cue learners could game without knowing the word. Every
* option (correct + distractors) goes through this same pick, so no
* option is systematically longer than the others.
*/
export function pickQuizDefinition(text, partOfSpeech) {
const lines = parseDefinitionLines(text);
if (!lines.length) return null;
const want = normalizePos(partOfSpeech);
const rank = (l) => (want && l.pos === want? 0: (l.pos? 2: 1));
const byShortest = (a, b) =>
rank(a) - rank(b) || a.text.length - b.text.length || a.index - b.index;
const clean = lines.filter(isCleanDefinition).sort(byShortest);
const pick = clean[0] || lines
.filter((l) =>!isThesaurusJunk(l.text) &&!isFormOfDefinition(l.text))
.sort(byShortest)[0];
if (!pick) return null;
return pick.text.replace(REGISTER_LABEL, "").trim() || null;
}
