// lookup.js — fast parallel word lookup shared by My Words + Parent Words.
// Races freedictionaryapi (Wiktionary) + dictionaryapi.dev + MyMemory zh +
// Wiktionary zh concurrently, merging fields progressively (first good value
// wins, later sources only fill gaps). No API keys, no backend.
// lookupWord(word, { onProgress, knownWords }) -> result; onProgress(snapshot)
// fires as each source lands so the drawer fills in without waiting for all.

const CACHE_KEY = "lookupCache:v3"; // v3: compound variants (ticktock -> tick-tock); v2 could cache form-less results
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

async function probeAudio(url) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    try {
        const r = await fetch(url, { signal: ctl.signal });
        r.body?.cancel();
        return r.ok ? url : null;
    } catch { return null; } finally { clearTimeout(t); }
}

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
        const url = p.audio.startsWith("//") ? "https:" + p.audio : p.audio;
        if (/-uk\.mp3|_uk_|uk\.mp3/i.test(url)) ukAudio ??= url;
        else if (/-us\.mp3|_us_|us\.mp3/i.test(url)) usAudio ??= url;
        else usAudio ??= url;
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
    "example_sentence","synonyms","antonyms","quotes","word_forms","audio_url_us","audio_url_uk"];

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
        quotes: null, word_forms: null, audio_url_us: null, audio_url_uk: null, ms: 0 };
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
    if (result.found && (!result.audio_url_us || !result.audio_url_uk) && !isPhrase) {
        const probeWord = result.baseForm || word;
        const [us, uk] = await Promise.all([
            result.audio_url_us ? null : probeAudio(`https://api.dictionaryapi.dev/media/pronunciations/en/${probeWord}-us.mp3`),
            result.audio_url_uk ? null : probeAudio(`https://api.dictionaryapi.dev/media/pronunciations/en/${probeWord}-uk.mp3`),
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

export function speakWord(word, lang = "en-US") {
    try {
        const u = new SpeechSynthesisUtterance(word);
        u.lang = lang;
        u.rate = 0.85;
        const voice = speechSynthesis.getVoices().find((v) => v.lang === lang)
            || speechSynthesis.getVoices().find((v) => v.lang.startsWith("en"));
        if (voice) u.voice = voice;
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
    } catch { /* TTS unavailable */ }
}
