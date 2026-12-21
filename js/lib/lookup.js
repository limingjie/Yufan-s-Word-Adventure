import { getPronAccent } from "./prefs.js";
// lookup.js — fast parallel word lookup shared by My Words + Parent Words.
// Races freedictionaryapi (Wiktionary) + dictionaryapi.dev + MyMemory zh +
// Wiktionary zh concurrently, merging fields progressively (first good value
// wins, later sources only fill gaps). No API keys, no backend.
// lookupWord(word, { onProgress, knownWords }) -> result; onProgress(snapshot)
// fires as each source lands so the drawer fills in without waiting for all.

const CACHE_KEY = "lookupCache:v5"; // v5: Wiktionary/Wikimedia real-voice audio preferred; v4 dropped broken dictionaryapi.dev media URLs
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const memCache = new Map();

const IRREGULAR = {
    children: "child", men: "man", women: "woman", feet: "foot", teeth: "tooth",
    mice: "mouse", geese: "goose", people: "person", went: "go", gone: "go",
    better: "good", best: "good", worse: "bad", worst: "bad", was: "be",
    were: "be", been: "be", has: "have", had: "have", does: "do", did: "do",
    said: "say", made: "make", took: "take", came: "come", saw: "see",
    knew: "know", thought: "think", brought: "bring", bought: "buy",
    caught: "catch", taught: "teach", wrote: "write", ran: "run",
    sang: "sing", sat: "sit", stood: "stand", found: "find", gave: "give",
    told: "tell", became: "become", left: "leave", felt: "feel",
    kept: "keep", slept: "sleep", met: "meet", paid: "pay", sent: "send",
    built: "build", spent: "spend", grew: "grow", drew: "draw",
    broke: "break", chose: "choose", drove: "drive", spoke: "speak",
    forgot: "forget", began: "begin", drank: "drink", swam: "swim",
    lives: "life", wives: "wife", knives: "knife", leaves: "leaf",
    wolves: "wolf", tomatoes: "tomato", potatoes: "potato", heroes: "hero",
    analyses: "analysis", crises: "crisis", data: "datum",
};

export function lemmaCandidates(word) {
    const w = word.toLowerCase();
    const out = [];
    const add = (c) => { if (c && c !== w && c.length >= 2 && !out.includes(c)) out.push(c); };
    if (IRREGULAR[w]) add(IRREGULAR[w]);
    if (w.endsWith("ies") && w.length > 4) add(w.slice(0, -3) + "y");
    if (w.endsWith("ves")) { add(w.slice(0, -3) + "f"); add(w.slice(0, -3) + "fe"); }
    if (/(ches|shes|sses|xes|zes)$/.test(w)) add(w.slice(0, -2));
    if (w.endsWith("ing") && w.length > 5) {
        const stem = w.slice(0, -3);
        if (/(.)\1$/.test(stem)) add(stem.slice(0, -1));
        add(stem); add(stem + "e");
    }
    if (w.endsWith("ed") && w.length > 4) {
        const stem = w.slice(0, -2);
        if (/(.)\1$/.test(stem)) add(stem.slice(0, -1));
        add(stem); add(stem + "e"); add(w.slice(0, -1));
        if (w.endsWith("ied")) add(w.slice(0, -3) + "y");
    }
    if (w.endsWith("est") && w.length > 5) {
        const stem = w.slice(0, -3);
        if (/(.)\1$/.test(stem)) add(stem.slice(0, -1));
        add(stem); add(stem + "e");
        if (w.endsWith("iest")) add(w.slice(0, -4) + "y");
    } else if (w.endsWith("er") && w.length > 4) {
        const stem = w.slice(0, -2);
        if (/(.)\1$/.test(stem)) add(stem.slice(0, -1));
        add(stem); add(stem + "e");
        if (w.endsWith("ier")) add(w.slice(0, -3) + "y");
    }
    if (w.endsWith("es") && w.length > 3) add(w.slice(0, -2));
    if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) add(w.slice(0, -1));
    if (w.endsWith("ly") && w.length > 4) add(w.slice(0, -2));
    return out.slice(0, 4);
}

function editDistance(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 0; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++)
        for (let j = 1; j <= b.length; j++)
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return dp[a.length][b.length];
}

export function localSuggestions(word, knownWords = []) {
    const w = word.toLowerCase();
    return [...new Set(knownWords.map((k) => String(k).toLowerCase()))]
        .filter((k) => k !== w && Math.abs(k.length - w.length) <= 2)
        .map((k) => ({ k, d: editDistance(w, k) }))
        .filter((x) => x.d <= 2)
        .sort((a, b) => a.d - b.d)
        .slice(0, 6)
        .map((x) => x.k);
}

async function fetchJson(url, timeoutMs) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
        const r = await fetch(url, { signal: ctl.signal });
        if (!r.ok) return null;
        return await r.json();
    } catch { return null; } finally { clearTimeout(t); }
}

// Normalize protocol-relative / http audio URLs to https.
export function normalizeAudioUrl(url) {
    if (!url) return null;
    const u = String(url).trim();
    if (u.startsWith("//")) return "https:" + u;
    if (u.startsWith("http://")) return "https://" + u.slice(7);
    return u;
}

// dictionaryapi.dev's media host 404s the very mp3 URLs its API returns
// (verified 2026-12-20: open-us/uk/au.mp3 all 404 text/html), so those
// URLs are never playable — drop them instead of storing dead links.
export function isBrokenAudioUrl(url) {
    return !!url && /api\.dictionaryapi\.dev\/media\//i.test(url);
}

// Probe via an Audio element: playback needs no CORS (gstatic sends no
// Access-Control-Allow-Origin, so a fetch probe would always fail).
function probeAudio(url) {
    return new Promise((resolve) => {
        let done = false;
        const a = new Audio();
        const finish = (v) => { if (!done) { done = true; a.removeAttribute("src"); resolve(v); } };
        a.preload = "metadata";
        a.onloadedmetadata = () => finish(url);
        a.onerror = () => finish(null);
        setTimeout(() => finish(null), 1800);
        a.src = url;
    });
}

// ── Wiktionary / Wikimedia Commons real-voice pronunciation ─────────────
// OpenDictionary (api.opendictionary.dev v3, CORS *, no key) returns the
// Wiktionary entry including Commons audio with accents + license + author.
// mp3Url is Wikimedia's transcoded mp3 (Safari cannot play the ogg original
// reliably), so always prefer mp3Url. Chain: Wiktionary -> Google gstatic
// -> speechSynthesis TTS. Metadata cached per word+accent (incl. negative
// results) so repeat taps are instant and attribution travels with audio.
const PRON_CACHE_KEY = "pronAudio:v1";
const PRON_TTL_MS = 30 * 24 * 3600 * 1000;
const PRON_NEG_TTL_MS = 7 * 24 * 3600 * 1000;
const pronMem = new Map();
const pronInflight = new Map();

function pronCacheGet(word, accent) {
    const key = `${word}:${accent}`;
    if (pronMem.has(key)) return pronMem.get(key);
    try {
        const store = JSON.parse(localStorage.getItem(PRON_CACHE_KEY) || "{}");
        const hit = store[key];
        if (hit && Date.now() - hit.t < (hit.url ? PRON_TTL_MS : PRON_NEG_TTL_MS)) {
            pronMem.set(key, hit); return hit;
        }
    } catch { /* private mode */ }
    return null;
}
function pronCacheSet(word, accent, meta) {
    const key = `${word}:${accent}`;
    const entry = { ...(meta || {}), url: meta?.url || null, t: Date.now() };
    pronMem.set(key, entry);
    try {
        const store = JSON.parse(localStorage.getItem(PRON_CACHE_KEY) || "{}");
        store[key] = entry;
        const keys = Object.keys(store);
        if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((k) => delete store[k]);
        localStorage.setItem(PRON_CACHE_KEY, JSON.stringify(store));
    } catch { /* quota/private mode */ }
    return entry;
}
function pickWiktionaryAudio(data, word, accent) {
    const cands = [];
    for (const e of data?.entries ?? []) for (const a of e.audio ?? []) {
        const accents = (a.accents ?? []).map((x) => String(x).toUpperCase());
        if (!accents.includes(accent)) continue; // exact accent only: AU is not US
        const url = normalizeAudioUrl(a.mp3Url || a.oggUrl);
        if (!url) continue;
        const file = String(a.file || "").toLowerCase();
        let score = a.mp3Url ? 2 : 0;
        if (file.includes(`-${word}.`) || file.includes(`-${word}-`) || file.endsWith(`-${word}.ogg`)) score += 4;
        if (file.startsWith(`en-${accent.toLowerCase()}-`)) score += 2;
        if (a.license?.name) score += 1;
        cands.push({ score, meta: {
            url, author: a.author || null,
            license: a.license?.name || null, licenseUrl: a.license?.url || null,
            sourceUrl: a.sourceUrl || `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`,
            file: a.file || null, accent,
        }});
    }
    cands.sort((x, y) => y.score - x.score);
    return cands[0]?.meta ?? null;
}
export async function resolveWiktionaryAudio(rawWord, accent = "US") {
    const word = String(rawWord || "").trim().toLowerCase();
    if (!word || /\s/.test(word)) return null;
    const hit = pronCacheGet(word, accent);
    if (hit) return hit.url ? hit : null;
    if (pronInflight.has(word)) { await pronInflight.get(word); const h = pronCacheGet(word, accent); return h?.url ? h : null; }
    const job = (async () => {
        const data = await fetchJson(`https://api.opendictionary.dev/api/v3/entries/en/${encodeURIComponent(word)}`, 2200);
        for (const acc of ["US", "UK"]) pronCacheSet(word, acc, data ? pickWiktionaryAudio(data, word, acc) : null);
    })();
    pronInflight.set(word, job);
    try { await job; } finally { pronInflight.delete(word); }
    const h = pronCacheGet(word, accent);
    return h?.url ? h : null;
}
export function prefetchPronunciation(word, lang = "en-US") {
    resolveWiktionaryAudio(word, lang === "en-GB" ? "UK" : "US").catch(() => {});
}
export const ldoceUrl = (word) =>
    `https://www.ldoceonline.com/dictionary/${encodeURIComponent(String(word || "").trim().toLowerCase().replace(/\s+/g, "-"))}`;

// Chinese sanity: must contain CJK, not be the English word, not mostly Latin.
export function cleanChinese(text, word) {
    if (!text) return null;
    let s = String(text).trim();
    const slash = s.indexOf("/");
    if (slash >= 0 && /[\u4e00-\u9fff]/.test(s.slice(slash + 1))) s = s.slice(slash + 1).trim();
    if (!/[\u4e00-\u9fff]/.test(s)) return null;
    if (s.toLowerCase() === word.toLowerCase()) return null;
    if (/發音|发音|音標|音标|幫助|帮助|國際|国际/.test(s) || s.length > 24) return null; // Wiktionary meta lines
    const latin = (s.match(/[a-zA-Z]/g) || []).length;
    const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    if (latin > cjk * 2) return null;
    return s.replace(/[a-zA-Z]+/g, "").replace(/\s+/g, " ").trim() || null;
}

const FORM_SKIP = new Set(["archaic","obsolete","colloquial","nonstandard","dialectal","rare",
    "informal","alternative","table-tags","inflection-template","error-unrecognized-form",
    "error-unknown-tag","dated","proscribed"]);
const FORM_RULES = [
    { key: "past", require: ["past"], exclude: ["participle"] },
    { key: "pastParticiple", require: ["past", "participle"], exclude: [] },
    { key: "thirdPerson", require: ["third-person", "present", "singular"], exclude: [] },
    { key: "gerund", require: ["participle", "present"], exclude: [] },
    { key: "plural", require: ["plural"], exclude: ["past"] },
    { key: "comparative", require: ["comparative"], exclude: [] },
    { key: "superlative", require: ["superlative"], exclude: [] },
];

function extractForms(entry, word) {
    const forms = {};
    for (const f of entry?.forms ?? []) {
        if (f.word === word || (f.tags ?? []).some((t) => FORM_SKIP.has(t))) continue;
        const ts = new Set(f.tags ?? []);
        for (const rule of FORM_RULES)
            if (!forms[rule.key] && rule.require.every((t) => ts.has(t)) && rule.exclude.every((t) => !ts.has(t)))
                forms[rule.key] = f.word;
    }
    return Object.keys(forms).length ? forms : null;
}

function fromFreeDictionary(data, word) {
    const entries = data?.entries ?? [];
    const entry = entries[0];
    if (!entry) return null;
    const ps = entry.pronunciations ?? [];
    const ukIpa = ps.find((p) => p.type === "ipa" && p.tags?.includes("Received Pronunciation"))?.text ?? null;
    const usIpa = ps.find((p) => p.type === "ipa" && p.tags?.includes("General American"))?.text ?? null;
    const baseIpa = ps.find((p) => p.type === "ipa")?.text ?? null;
    const defs = [];
    for (const e of entries) {
        let n = 0;
        for (const s of e.senses ?? []) {
            if (!s.definition) continue;
            defs.push(`${e.partOfSpeech ? `(${e.partOfSpeech}) ` : ""}${s.definition}`);
            if (++n >= 2 || defs.length >= 8) break;
        }
        if (defs.length >= 8) break;
    }
    const collect = (key, max) => {
        const seen = new Set();
        for (const e of entries) for (const s of e.senses ?? []) for (const v of s[key] ?? []) {
            seen.add(v); if (seen.size >= max) return [...seen].join(", ");
        }
        return seen.size ? [...seen].join(", ") : null;
    };
    const quotes = [];
    for (const e of entries) for (const s of e.senses ?? []) for (const q of s.quotes ?? []) {
        if (q.text && quotes.length < 4) quotes.push(q.reference ? `${q.text} — ${q.reference}` : q.text);
    }
    const zh = entry.senses?.[0]?.translations?.find((t) => t.language?.code?.startsWith("zh"))?.word;
    return {
        usIpa: usIpa ?? baseIpa, ukIpa: ukIpa ?? baseIpa,
        part_of_speech: entry.partOfSpeech ?? null,
        english_definition: defs.join("\n") || null,
        chinese_definition: cleanChinese(zh, word),
        example_sentence: entries.flatMap((e) => e.senses ?? []).reduce((f, s) => f ?? s.examples?.[0] ?? null, null),
        synonyms: collect("synonyms", 12), antonyms: collect("antonyms", 8),
        quotes: quotes.join("\n") || null, word_forms: extractForms(entry, word),
    };
}

function fromDictionaryApi(data) {
    const entry = Array.isArray(data) ? data[0] : null;
    if (!entry) return null;
    const phonetics = entry.phonetics ?? [];
    let usAudio = null, ukAudio = null, ipa = entry.phonetic ?? null;
    for (const p of phonetics) {
        if (p.text && !ipa) ipa = p.text;
        if (!p.audio) continue;
        const url = normalizeAudioUrl(p.audio);
        if (isBrokenAudioUrl(url)) continue;
        if (/-uk\.mp3|_uk_|_gb_|uk\.mp3/i.test(url)) ukAudio ??= url;
        else if (/-us\.mp3|_us_|us\.mp3/i.test(url)) usAudio ??= url;
        // -au / unmarked: not US — leave slot empty for probe/TTS.
    }
    const defs = [], syn = new Set(), ant = new Set();
    let example = null;
    for (const m of entry.meanings ?? []) {
        let n = 0;
        for (const d of m.definitions ?? []) {
            if (d.definition && defs.length < 8 && n < 2) {
                defs.push(`(${m.partOfSpeech}) ${d.definition}`); n++;
            }
            if (!example && d.example) example = d.example;
            (d.synonyms ?? []).forEach((s) => syn.add(s));
            (d.antonyms ?? []).forEach((s) => ant.add(s));
        }
        (m.synonyms ?? []).forEach((s) => syn.add(s));
        (m.antonyms ?? []).forEach((s) => ant.add(s));
    }
    return {
        usIpa: ipa, ukIpa: ipa, audio_url_us: usAudio, audio_url_uk: ukAudio,
        part_of_speech: entry.meanings?.[0]?.partOfSpeech ?? null,
        english_definition: defs.join("\n") || null, example_sentence: example,
        synonyms: syn.size ? [...syn].slice(0, 12).join(", ") : null,
        antonyms: ant.size ? [...ant].slice(0, 8).join(", ") : null,
    };
}

function cacheGet(word) {
    if (memCache.has(word)) return memCache.get(word);
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const store = JSON.parse(raw);
        const hit = store[word];
        if (hit && Date.now() - hit.t < CACHE_TTL_MS) { memCache.set(word, hit.r); return hit.r; }
    } catch { /* private mode */ }
    return null;
}

function cacheSet(word, result) {
    memCache.set(word, result);
    try {
        const store = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
        store[word] = { t: Date.now(), r: result };
        const keys = Object.keys(store);
        if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((k) => delete store[k]);
        localStorage.setItem(CACHE_KEY, JSON.stringify(store));
    } catch { /* quota/private mode: memory cache still works */ }
}

const FIELDS = ["usIpa","ukIpa","part_of_speech","english_definition","chinese_definition",
    "example_sentence","synonyms","antonyms","quotes","word_forms","audio_url_us","audio_url_uk","audio_credit_us","audio_credit_uk"];

function mergeInto(result, part) {
    if (!part) return false;
    let changed = false;
    for (const f of FIELDS)
        if (result[f] == null && part[f] != null) { result[f] = part[f]; changed = true; }
    return changed;
}

async function raceSources(word, result, emit) {
    const enc = encodeURIComponent(word);
    const jobs = [
        fetchJson(`https://freedictionaryapi.com/api/v1/entries/en/${enc}?translations=true`, 2500)
            .then((d) => { const part = fromFreeDictionary(d, word);
                if (mergeInto(result, part)) { if (part?.english_definition) result.found = true; emit(); } }),
        fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${enc}`, 2500)
            .then((d) => { const part = fromDictionaryApi(d);
                if (mergeInto(result, part)) { if (part?.english_definition) result.found = true; emit(); } }),
        fetchJson(`https://api.mymemory.translated.net/get?q=${enc}&langpair=en|zh-CN`, 2500)
            .then((d) => {
                const zh = cleanChinese(d?.responseData?.translatedText, word);
                if (zh && mergeInto(result, { chinese_definition: zh })) emit();
            }),
        fetchJson(`https://zh.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&origin=*&titles=${enc}`, 2500)
            .then((d) => {
                const pages = Object.values(d?.query?.pages ?? {});
                const text = pages[0]?.extract ?? "";
                const line = text.split("\n").map((l) => l.trim())
                    .find((l) => /[\u4e00-\u9fff]/.test(l) && l.length <= 40 && !l.includes("=="));
                const zh = cleanChinese(line, word);
                if (zh && mergeInto(result, { chinese_definition: zh })) emit();
            }),
    ];
    await Promise.allSettled(jobs);
}

async function suggestionsFor(word, knownWords) {
    // Datamuse sp= is a spelling *pattern*: sp=aple returns only "aple"
    // itself, so query insertion/substitution wildcard variants instead
    // (a?ple -> apple/ample, a?le -> able) and rank by edit distance.
    const patterns = new Set();
    for (let i = 0; i <= word.length; i++) {
        patterns.add(word.slice(0, i) + "?" + word.slice(i));       // missing letter
        if (i < word.length) patterns.add(word.slice(0, i) + "?" + word.slice(i + 1)); // wrong letter
    }
    const jobs = [...patterns].map((p) =>
        fetchJson(`https://api.datamuse.com/words?sp=${encodeURIComponent(p)}&max=10`, 2000));
    jobs.push(fetchJson(`https://api.datamuse.com/words?sl=${encodeURIComponent(word)}&max=10`, 2000));
    const lists = await Promise.all(jobs);
    const scored = new Map();
    for (const list of lists) for (const x of list ?? []) {
        const w = String(x.word || "").toLowerCase();
        if (!/^[a-z][a-z'-]*$/.test(w) || w === word) continue;
        if (!scored.has(w) || scored.get(w) < (x.score || 0)) scored.set(w, x.score || 0);
    }
    const maxDist = word.length > 7 ? 3 : 2;
    const remote = [...scored.entries()]
        .map(([w, score]) => ({ w, score, d: editDistance(word, w) }))
        .filter((x) => x.d <= maxDist)
        .sort((a, b) => a.d - b.d || b.score - a.score)
        .map((x) => x.w);
    return [...new Set([...localSuggestions(word, knownWords), ...remote])].slice(0, 8);
}

// Compound words dictionaries list hyphenated/spaced: ticktock -> tick-tock.
// Try hyphen insertions (freedictionary only, parallel) and take the first
// entry with a real definition. Only on a miss, length-bounded.
async function compoundVariant(word) {
    if (!/^[a-z]{6,14}$/.test(word)) return null;
    const variants = [];
    for (let i = 3; i <= word.length - 3; i++) variants.push(word.slice(0, i) + "-" + word.slice(i));
    const parts = await Promise.all(variants.map(async (v) => {
        const d = await fetchJson(`https://freedictionaryapi.com/api/v1/entries/en/${encodeURIComponent(v)}?translations=true`, 2500);
        const part = fromFreeDictionary(d, v);
        return part?.english_definition ? { variant: v, part } : null;
    }));
    // Prefer the most balanced split (tick-tock over tic-ktock style hits).
    return parts.filter(Boolean)
        .sort((a, b) => Math.abs(a.variant.indexOf("-") - word.length / 2) - Math.abs(b.variant.indexOf("-") - word.length / 2))[0] ?? null;
}

export async function lookupWord(rawWord, opts = {}) {
    const word = String(rawWord || "").trim().toLowerCase();
    const started = performance.now();
    const result = { word, found: false, baseForm: null, suggestions: [], fromCache: false,
        usIpa: null, ukIpa: null, ipa: null, part_of_speech: null, english_definition: null,
        chinese_definition: null, example_sentence: null, synonyms: null, antonyms: null,
        quotes: null, word_forms: null, audio_url_us: null, audio_url_uk: null, audio_credit_us: null, audio_credit_uk: null, ms: 0 };
    if (!word) return result;
    const emit = () => {
        result.ipa = result.usIpa && result.ukIpa && result.usIpa !== result.ukIpa
            ? `${result.usIpa}$${result.ukIpa}` : (result.usIpa ?? result.ukIpa);
        opts.onProgress?.({ ...result });
    };
    const cached = cacheGet(word);
    if (cached) {
        Object.assign(result, structuredClone(cached), { fromCache: true, ms: Math.round(performance.now() - started) });
        emit();
        return result;
    }
    const isPhrase = /\s/.test(word);
    const wiktJob = isPhrase ? null : Promise.all([
        resolveWiktionaryAudio(word, "US"), resolveWiktionaryAudio(word, "UK")]).catch(() => [null, null]);
    await raceSources(word, result, emit);
    if (!result.found && isPhrase) {
        // Phrase: translation already raced; add first-word dictionary as a hint.
        const first = word.split(/\s+/)[0];
        const hint = { ...result };
        await raceSources(first, hint, () => {});
        if (result.chinese_definition) result.found = true;
        if (hint.english_definition) {
            result.english_definition = `(${first}) ${hint.english_definition.split("\n")[0]}`;
            result.part_of_speech = hint.part_of_speech;
            result.found = true;
            emit();
        }
    }
    if (!result.found && !isPhrase) {
        for (const base of lemmaCandidates(word)) {
            const sub = { ...result, found: false };
            await raceSources(base, sub, () => {});
            if (sub.found) {
                mergeInto(result, sub);
                result.found = true;
                result.baseForm = base;
                emit();
                break;
            }
        }
    }
    if (!result.found && !isPhrase) {
        const hit = await compoundVariant(word);
        if (hit) {
            mergeInto(result, hit.part);
            result.found = true;
            result.baseForm = hit.variant;
            emit();
        }
    }
    if (result.found && wiktJob) {
        const [wus, wuk] = await wiktJob;
        if (wus) { result.audio_url_us = wus.url; result.audio_credit_us = wus; }
        if (wuk) { result.audio_url_uk = wuk.url; result.audio_credit_uk = wuk; }
        if (wus || wuk) emit();
    }
    if (result.found && (!result.audio_url_us || !result.audio_url_uk) && !isPhrase) {
        const probeWord = result.baseForm || word;
        const g = (v) => `https://ssl.gstatic.com/dictionary/static/sounds/20200429/${encodeURIComponent(probeWord)}--_${v}_1.mp3`;
        const [us, uk] = await Promise.all([
            result.audio_url_us ? null : probeAudio(g("us")),
            result.audio_url_uk ? null : probeAudio(g("gb")),
        ]);
        if (us || uk) { result.audio_url_us ??= us; result.audio_url_uk ??= uk; emit(); }
    }
    if (!result.english_definition && !(isPhrase && result.chinese_definition)) result.found = false;
    if (!result.found) result.suggestions = await suggestionsFor(word, opts.knownWords ?? []);
    result.ms = Math.round(performance.now() - started);
    emit();
    if (result.found) cacheSet(word, { ...result, suggestions: [] });
    return result;
}

// Prefetch on typing pause: warms cache only, never touches the form.
const prefetchTimers = new Map();
export function prefetchLookup(word) {
    const w = String(word || "").trim().toLowerCase();
    if (w.length < 3 || cacheGet(w)) return;
    clearTimeout(prefetchTimers.get(w));
    prefetchTimers.set(w, setTimeout(() => { lookupWord(w).catch(() => {}); }, 500));
}

export function speakWord(word, lang = "en-US", onDone = null) {
    try { pronAudio?.pause(); } catch { /* noop */ } // TTS supersedes audio
    try {
        const u = new SpeechSynthesisUtterance(word);
        u.lang = lang;
        u.rate = 0.85;
        const voice = speechSynthesis.getVoices().find((v) => v.lang === lang)
            || speechSynthesis.getVoices().find((v) => v.lang.startsWith("en"));
        if (voice) u.voice = voice;
        if (onDone) { u.onend = onDone; u.onerror = onDone; }
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
        if (onDone) setTimeout(onDone, 4000); // safety: some engines never fire onend
    } catch { onDone?.(); /* TTS unavailable */ }
}

// Shared pronunciation playback: one Audio attempt, immediate TTS
// fallback on error, and a session bad-URL set so repeat taps never
// re-request a dead mp3 (the repeated failed-media rows in DevTools).
const badAudioUrls = new Set();
let pronAudio = null;
// In-flight play dedupe per word+accent: duplicate click handlers (page
// handler + bindPronButtons delegation on the same element — stopPropagation
// does not stop same-element listeners) both awaited the Wiktionary resolve
// on first tap, then both started audio, so it played twice. A second call
// for the same word+accent while one is resolving/playing is a no-op.
const pronPlaying = new Map();
let pronGeneration = 0;
function attemptAudio(url, onFail, btn, onDone = null) {
    try { pronAudio?.pause(); } catch { /* noop */ }
    const a = new Audio(url);
    pronAudio = a;
    let settled = false; // failed over to next source
    let finished = false;
    const finish = () => { if (!finished) { finished = true; if (btn) btn.disabled = false; onDone?.(); } };
    const fail = () => {
        if (settled || finished) return;
        settled = true;
        badAudioUrls.add(url);
        // Kill the element so a slow mp3 cannot start late, after the
        // fallback (Google/TTS) has already spoken — another double-play.
        try { a.pause(); a.removeAttribute("src"); a.load(); } catch { /* noop */ }
        onFail();
    };
    if (btn) btn.disabled = true;
    a.onerror = fail;
    a.onended = finish;
    const t = setTimeout(() => { if (a.readyState < 2) fail(); }, 2500);
    a.onplaying = () => {
        clearTimeout(t);
        settled = true; // playing: a late error must not trigger fallback
        try { speechSynthesis.cancel(); } catch { /* noop */ }
    };
    a.play().catch(fail);
}
function showPronSource(btn, meta) {
    if (!btn || !meta?.url) return;
    btn.title = `Real voice: Wiktionary/Wikimedia Commons${meta.author ? ` · ${meta.author}` : ""}${meta.license ? ` · ${meta.license}` : ""}`;
    const wrap = btn.closest(".pron-btns") || btn.parentElement;
    if (!wrap || wrap.dataset.hideCredit || wrap.querySelector(".pron-source")) return;
    const small = document.createElement("small");
    small.className = "pron-source";
    const a = document.createElement("a");
    a.href = meta.sourceUrl || "https://en.wiktionary.org/";
    a.target = "_blank"; a.rel = "noopener noreferrer";
    a.textContent = `Wiktionary${meta.license ? ` · ${meta.license}` : ""}`;
    a.title = meta.author ? `Recording by ${meta.author}` : "Recording source & license";
    small.appendChild(a);
    wrap.appendChild(small);
}
// Chain: Wiktionary/Wikimedia (cached, prefetched) -> saved/Google audio
// -> TTS. One attempt per source, dead URLs remembered for the session.
export function playPronunciation(word, lang = "en-US", src = null, btn = null) {
    const key = `${String(word || "").trim().toLowerCase()}:${lang}`;
    if (pronPlaying.has(key)) return pronPlaying.get(key); // duplicate handler/tap
    const gen = ++pronGeneration; // a different word/accent supersedes this one
    const job = (async () => {
        const accent = lang === "en-GB" ? "UK" : "US";
        const saved = normalizeAudioUrl(src);
        await new Promise((resolve) => {
            const done = () => { if (btn) btn.disabled = false; resolve(); };
            const tts = () => speakWord(word, lang, done);
            const googleFallback = () => {
                if (gen !== pronGeneration) { done(); return; }
                const url = saved && !isBrokenAudioUrl(saved) && !badAudioUrls.has(saved) ? saved
                    : (!/\s/.test(String(word).trim())
                        ? `https://ssl.gstatic.com/dictionary/static/sounds/20200429/${encodeURIComponent(String(word).trim().toLowerCase())}--_${accent === "UK" ? "gb" : "us"}_1.mp3`
                        : null);
                if (!url || badAudioUrls.has(url)) { tts(); return; }
                attemptAudio(url, () => tts(), btn, done);
            };
            const cached = pronCacheGet(String(word || "").trim().toLowerCase(), accent);
            if (cached?.url && !badAudioUrls.has(cached.url)) {
                showPronSource(btn, cached);
                attemptAudio(cached.url, googleFallback, btn, done);
                return;
            }
            if (saved && /upload\.wikimedia\.org/.test(saved) && !badAudioUrls.has(saved)) {
                attemptAudio(saved, googleFallback, btn, done);
                return;
            }
            if (btn) btn.disabled = true;
            resolveWiktionaryAudio(word, accent).catch(() => null).then((meta) => {
                if (gen !== pronGeneration) { done(); return; } // superseded while resolving
                if (meta?.url && !badAudioUrls.has(meta.url)) {
                    showPronSource(btn, meta);
                    attemptAudio(meta.url, googleFallback, btn, done);
                } else googleFallback();
            });
        });
    })();
    pronPlaying.set(key, job);
    job.finally(() => { if (pronPlaying.get(key) === job) pronPlaying.delete(key); });
    return job;
}

// ── Reusable pronunciation buttons ──────────────────────────────────────
// pronButtonsHtml(wordOrObj, {single}) -> US+UK chips (always shown; TTS
// fallback covers missing/broken audio) or one 🔊 button when single.
// bindPronButtons(root) wires clicks via delegation (idempotent).
function escAttr(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
export function pronButtonsHtml(w, opts = {}) {
    const word = typeof w === "string" ? w : w?.word;
    if (!word) return "";
    const us = typeof w === "object" ? w.audio_url_us : null;
    const uk = typeof w === "object" ? w.audio_url_uk : null;
    const ipaParts = (typeof w === "object" && w.ipa ? String(w.ipa).split("$") : []);
    const credit = (typeof w === "object" && (w.audio_credit_us || w.audio_credit_uk))
        || pronCacheGet(String(word).toLowerCase(), "US")?.url && pronCacheGet(String(word).toLowerCase(), "US")
        || pronCacheGet(String(word).toLowerCase(), "UK");
    const source = !opts.hideCredit && credit?.url ? `<small class="pron-source"><a href="${escAttr(credit.sourceUrl || "https://en.wiktionary.org/")}" target="_blank" rel="noopener noreferrer" title="${escAttr(credit.author ? `Recording by ${credit.author}` : "Recording source & license")}">Wiktionary${credit.license ? ` · ${escAttr(credit.license)}` : ""}</a></small>` : "";
    const btn = (lang, src, label, cls) =>
        `<button type="button" class="play-btn pron-chip ${cls}" data-word="${escAttr(word)}" data-lang="${lang}" data-src="${escAttr(src || "")}" aria-label="Hear ${escAttr(word)} (${label})">🔊 ${label}</button>`;
    if (opts.single) {
        const ukFirst = getPronAccent() === "UK";
        return `<span class="pron-btns"${opts.hideCredit ? ' data-hide-credit="1"' : ""}>${ukFirst ? btn("en-GB", uk, "", "pron-chip-uk") : btn("en-US", us, "", "pron-chip-us")}</span>`;
    }
    const usLabel = ipaParts[0] ? `US ${ipaParts[0]}` : "US";
    const ukLabel = ipaParts[1] ? `UK ${ipaParts[1]}` : "UK";
    const chips = getPronAccent() === "UK"
        ? btn("en-GB", uk, ukLabel, "pron-chip-uk pron-chip-pref") + btn("en-US", us, usLabel, "pron-chip-us")
        : btn("en-US", us, usLabel, "pron-chip-us pron-chip-pref") + btn("en-GB", uk, ukLabel, "pron-chip-uk");
    return `<span class="pron-btns"${opts.hideCredit ? ' data-hide-credit="1"' : ""}>${chips}${source}</span>`;
}
export function bindPronButtons(root = document) {
    if (!root || root.dataset?.pronBound) return;
    if (root.dataset) root.dataset.pronBound = "1";
    const warm = (e) => {
        const b = e.target.closest?.(".play-btn[data-word]");
        if (b) prefetchPronunciation(b.dataset.word, b.dataset.lang || "en-US");
    };
    root.addEventListener("pointerdown", warm);
    root.addEventListener("focusin", warm);
    // Warm cache for small sets (Review/Quiz) so the tap plays instantly;
    // skip big tables to avoid a fetch storm.
    try {
        const btns = [...(root.querySelectorAll?.(".play-btn[data-word]") ?? [])];
        if (btns.length && btns.length <= 16)
            btns.forEach((b, i) => setTimeout(() => prefetchPronunciation(b.dataset.word, b.dataset.lang || "en-US"), i * 150));
    } catch { /* noop */ }
    root.addEventListener("click", (e) => {
        const b = e.target.closest?.(".play-btn[data-word]");
        if (!b || (root !== document && !root.contains(b))) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation(); // same-element page handlers must not replay
        playPronunciation(b.dataset.word, b.dataset.lang || "en-US", b.dataset.src, b);
    });
}
