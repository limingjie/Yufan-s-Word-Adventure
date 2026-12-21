// Custom Word Library pack parsing + legacy local packs. New lists
// live in Supabase (js/lib/community-packs.js, shared by default);
// localStorage packs here are only the pre-database copies awaiting
// one-time migration, plus an offline fallback. Shape matches
// built-in packs in topics.js:
// { id, icon, name, zh, group:"community", level, source, custom:true,
//   words: [[word, chinese, example], ...] } — chinese/example may be
// "" and are filled by lookup when the word is added. Garbage Chinese
// (no CJK / mixed script) and thesaurus-junk examples are dropped to
// "" here so lookup fills a same-sense value instead of the pack
// winning with junk (see sense.js).

import { cleanChinese, cleanExample } from "./sense.js";

export const CUSTOM_PACK_GROUP = { id: "community", name: "Community Lists", icon: "👥" };
export const MAX_CUSTOM_PACK_WORDS = 200;

const storageKey = (userId) => `wordAdventure.customPacks.v1:${userId || "anonymous"}`;
const hasCjk = (s) => /[\u3400-\u9fff]/.test(String(s || ""));
const clean = (s, max = 300) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export function normalizeEntries(rawWords, maxWords = MAX_CUSTOM_PACK_WORDS) {
    const seen = new Set();
    const words = [];
    const errors = [];
    let droppedFields = 0;
    for (const raw of rawWords || []) {
        const parts = Array.isArray(raw)
            ? raw
            : [raw?.word, raw?.chinese ?? raw?.chinese_definition ?? raw?.zh, raw?.example ?? raw?.example_sentence];
        const word = clean(parts[0], 80);
        if (!word) continue;
        if (/^(word|english|term)$/i.test(word)) continue; // header row
        if (!/[a-z]/i.test(word)) { errors.push(`Skipped “${word}” — no English word found.`); continue; }
        const key = word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const zh = cleanChinese(clean(parts[1], 120), word) || "";
        const example = cleanExample(clean(parts[2], 300)) || "";
        if ((parts[1] && !zh) || (parts[2] && !example)) droppedFields++;
        words.push([word, zh, example]);
        if (words.length >= maxWords) break;
    }
    if (droppedFields) errors.push(
        `${droppedFields} Chinese/example field${droppedFields === 1 ? "" : "s"} looked like garbage and will be looked up instead.`);
    return { words, errors };
}

function splitCsvLine(line) {
    const fields = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
            else if (ch === '"') quoted = false;
            else cur += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === "," || ch === "，" || ch === ";" || ch === "；") { fields.push(cur); cur = ""; }
        else cur += ch;
    }
    fields.push(cur);
    return fields.map((f) => f.trim());
}

/**
 * Parse pasted/imported text into entries. Accepted, one per line:
 *   apple
 *   apple, banana, orange            (bare comma list)
 *   apple, 苹果                       (word, Chinese)
 *   apple<TAB>苹果<TAB>An apple a day… (word, Chinese, example)
 *   apple | 苹果 | An apple a day…
 * Quoted CSV fields work too. JSON pack text is handled by
 * parsePackText below.
 */
export function parseWordList(text) {
    const raw = [];
    const errors = [];
    for (const line0 of String(text || "").split(/\r?\n/)) {
        const line = line0.trim();
        if (!line || line.startsWith("#")) continue;
        if (/^(word|english|term)\s*[,\t|]\s*(chinese|中文|definition)/i.test(line)) continue; // header row
        const fields = line.includes("\t") || line.includes("|")
            ? line.split(/\t|\|/).map((f) => f.trim())
            : splitCsvLine(line);
        if (fields.length > 1 && !fields.some(hasCjk)) {
            // No Chinese anywhere: either a bare comma list of words, or
            // word + English example separated by tab/pipe. Comma lines
            // with short fields are a word list; a long last field is an
            // example sentence for the first word.
            const isBareList = !line.includes("\t") && !line.includes("|")
                && fields.every((f) => f.split(/\s+/).length <= 4);
            if (isBareList) { fields.forEach((f) => raw.push([f, "", ""])); continue; }
            raw.push([fields[0], "", fields.slice(1).join(", ")]);
            continue;
        }
        raw.push([fields[0], fields[1] || "", fields.slice(2).join(", ")]);
    }
    const { words, errors: normErrors } = normalizeEntries(raw);
    return { words, errors: [...errors, ...normErrors] };
}

/** Validate a parsed JSON pack object. Returns {pack fields, errors}. */
export function validatePackObject(obj) {
    const errors = [];
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return { pack: null, errors: ["JSON must be an object like {\"name\": \"…\", \"words\": [[\"apple\", \"苹果\", \"…\"]]}."] };
    }
    const name = clean(obj.name, 60);
    if (!name) errors.push("Pack needs a name.");
    if (!Array.isArray(obj.words) || !obj.words.length) errors.push("Pack needs a non-empty \"words\" list.");
    const { words, errors: wordErrors } = normalizeEntries(obj.words || []);
    errors.push(...wordErrors);
    if (!words.length) errors.push("No usable English words found in the pack.");
    if (errors.length && !words.length) return { pack: null, errors };
    return {
        pack: {
            name: name || "My Pack",
            icon: clean(obj.icon, 8) || "⭐",
            zh: clean(obj.zh, 40) || "我的词包",
            level: clean(obj.level, 40) || "Custom",
            words,
        },
        errors,
    };
}

/** Parse editor/import text: JSON pack if it looks like JSON, else word list. */
export function parsePackText(text) {
    const trimmed = String(text || "").trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        let obj;
        try { obj = JSON.parse(trimmed); } catch (e) {
            return { pack: null, words: [], errors: [`JSON did not parse: ${e.message}`] };
        }
        if (Array.isArray(obj)) obj = { name: "Imported Pack", words: obj };
        const { pack, errors } = validatePackObject(obj);
        return { pack, words: pack?.words || [], errors };
    }
    const { words, errors } = parseWordList(trimmed);
    return { pack: null, words, errors };
}

export function loadCustomPacks(userId) {
    try {
        const raw = localStorage.getItem(storageKey(userId));
        const list = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(list)) return [];
        return list
            .map((p) => {
                const { words } = normalizeEntries(p?.words || []);
                if (!p?.id || !words.length) return null;
                return {
                    id: String(p.id), icon: clean(p.icon, 8) || "⭐",
                    name: clean(p.name, 60) || "My Pack", zh: clean(p.zh, 40) || "我的词包",
                    group: "community", level: clean(p.level, 40) || "Custom",
                    source: "On this device · not uploaded yet", custom: true, local: true, mine: true, words,
                };
            })
            .filter(Boolean);
    } catch {
        return [];
    }
}

function saveCustomPacks(userId, packs) {
    localStorage.setItem(storageKey(userId), JSON.stringify(packs.map((p) => ({
        id: p.id, icon: p.icon, name: p.name, zh: p.zh, level: p.level, words: p.words,
    }))));
}

export function upsertCustomPack(userId, fields, existingId = null) {
    const packs = loadCustomPacks(userId);
    const id = existingId || `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const pack = {
        id, icon: clean(fields.icon, 8) || "⭐", name: clean(fields.name, 60) || "My Pack",
        zh: clean(fields.zh, 40) || "我的词包", group: "community",
        level: clean(fields.level, 40) || "Custom",
        source: "On this device · not uploaded yet", custom: true, local: true, mine: true,
        words: normalizeEntries(fields.words).words,
    };
    const idx = packs.findIndex((p) => p.id === id);
    if (idx >= 0) packs[idx] = pack; else packs.unshift(pack);
    saveCustomPacks(userId, packs);
    return pack;
}

export function clearCustomPacks(userId) {
    try { localStorage.removeItem(storageKey(userId)); } catch { /* ignore */ }
}

export function deleteCustomPack(userId, packId) {
    saveCustomPacks(userId, loadCustomPacks(userId).filter((p) => p.id !== packId));
}

/** Persist lookup-filled Chinese/examples back into the local pack. */
export function enrichCustomPackEntries(userId, packId, enriched) {
    const packs = loadCustomPacks(userId);
    const pack = packs.find((p) => p.id === packId);
    if (!pack) return;
    const byWord = new Map(enriched.map(([w, zh, ex]) => [w.toLowerCase(), [zh, ex]]));
    pack.words = normalizeEntries(pack.words.map(([w, zh, ex]) => {
        const hit = byWord.get(w.toLowerCase());
        return hit ? [w, zh || hit[0] || "", ex || hit[1] || ""] : [w, zh, ex];
    })).words;
    saveCustomPacks(userId, packs);
}

export function packToJsonText(pack) {
    return JSON.stringify({
        name: pack.name, icon: pack.icon, zh: pack.zh, level: pack.level,
        words: pack.words,
    }, null, 2);
}

export function packToWordListText(pack) {
    return pack.words.map(([w, zh, ex]) => [w, zh, ex].filter(Boolean).join("\t")).join("\n");
}

export const PACK_TEMPLATE_TEXT = [
    "# One word per line. Chinese and example are optional —",
    "# missing meanings are looked up automatically when adding.",
    "apple\t苹果\tAn apple a day keeps the doctor away.",
    "banana\t香蕉",
    "orange",
    "# Or a bare comma list: pear, peach, grape",
].join("\n");

export const PACK_TEMPLATE_JSON = JSON.stringify({
    name: "My Topic Pack", icon: "⭐", zh: "我的主题词包", level: "Custom",
    words: [
        ["apple", "苹果", "An apple a day keeps the doctor away."],
        ["banana", "香蕉", "The banana is sweet and yellow."],
        ["orange", "", ""],
    ],
}, null, 2);

/** Copy-ready prompt for any AI chat to generate an importable pack. */
export function aiPackPrompt({ topic = "space", level = "Grade 7", count = 30 } = {}) {
    return [
        `Create an English vocabulary word pack about "${topic}" for a ${level} learner.`,
        `Return ONLY valid JSON (no markdown fences, no explanation) in exactly this shape:`,
        `{"name":"${topic} Pack","icon":"⭐","zh":"主题词包","level":"${level}","words":[["word","中文意思","One simple example sentence."], ...]}`,
        `Rules: exactly ${count} entries; useful, level-appropriate words or short phrases;`,
        `Chinese definition in Simplified Chinese only (no English letters);`,
        `one natural example sentence per word using the word; no duplicates.`,
        `I will paste your JSON into my Word Library import box.`,
    ].join("\n");
}
