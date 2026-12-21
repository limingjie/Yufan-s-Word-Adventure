import { cleanExample, isThesaurusJunk } from './sense.js';

// ============================================================================
// Effective question planning — pure logic shared by quiz / drill / bonus round
// ============================================================================
// Design (Phase A, existing data only, no schema change):
//   * Modality rotates by SRS level: recognition first (meaning/listening),
//     then production (spelling/cloze), then harder retrieval
//     (listening/cloze/synonym/say-it). Varied retrieval beats repeating the
//     same question type (desirable difficulty + transfer).
//   * Bonus words (added beyond the daily target) always get MORE practice:
//     two extra questions each in a Bonus round, interleaved with a few
//     new/older words so the round is mixed practice, not a block drill.
//   * Interleaving: new / older / bonus items are shuffled together with no
//     same word back-to-back where avoidable.
//   * Wrong answers are corrected immediately, then requeued a few questions
//     later in the same session (spaced retry, not instant repeat). Only the
//     FIRST attempt counts toward score/pass — retries are for learning.
//   * test_type mapping stays inside the existing DB check constraint
//     ('meaning' | 'spelling' | 'listening' | 'review'): cloze→spelling,
//     synonym→meaning, say-it→review, listening is native.

export const MODALITIES = Object.freeze({
    meaning:   { icon: '📖', label: 'Meaning',   testType: 'meaning' },
    spelling:  { icon: '✍️', label: 'Spelling',  testType: 'spelling' },
    listening: { icon: '🎧', label: 'Listening', testType: 'listening' },
    cloze:     { icon: '✏️', label: 'Cloze',     testType: 'spelling' },
    synonym:   { icon: '🔀', label: 'Synonym',   testType: 'meaning' },
    say:       { icon: '🗣️', label: 'Say it',    testType: 'review' },
    review:    { icon: '💧', label: 'Review',    testType: 'review' },
});

export function testTypeFor(modality) {
    return MODALITIES[modality]?.testType || 'meaning';
}

/** Split a synonyms/antonyms field (comma/semicolon/newline separated). */
export function parseWordList(field) {
    return String(field || '')
        .split(/[,;\n]/)
        .map(s => s.trim())
        .filter(s => s && !isThesaurusJunk(s)); // legacy "Near-synonym: x" is not an answer
}

export function hasCloze(word) {
    return !!clozeSentence(word);
}

/** Example sentence with the target word (or a simple form) blanked out. */
export function clozeSentence(word) {
    const sentence = cleanExample(word?.example_sentence) || ''; // thesaurus junk is not a cloze sentence
    const target = String(word?.word || '').trim();
    if (!sentence || !target) return null;
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match the word plus common inflections (plural / -ed / -ing / -es).
    const re = new RegExp(`\\b${escaped}(?:e?s|e?d|ing)?\\b`, 'i');
    if (!re.test(sentence)) return null;
    return sentence.replace(re, '_____');
}

export function hasSynonym(word) {
    return parseWordList(word?.synonyms).length > 0 || parseWordList(word?.antonyms).length > 0;
}

/**
 * Which modalities a word can support, hardest-data first. Listening and
 * say-it always work (audio file or speechSynthesis TTS fallback).
 */
export function availableModalities(word) {
    const list = ['meaning', 'spelling', 'listening', 'say'];
    if (hasCloze(word)) list.push('cloze');
    if (hasSynonym(word)) list.push('synonym');
    return list;
}

// Rotation pools by SRS level. Low = recognition, mid = production,
// high = listening / context / productive retrieval.
const LEVEL_POOLS = [
    ['meaning', 'listening', 'meaning', 'say'],                 // 0 seed
    ['meaning', 'spelling', 'listening', 'cloze'],              // 1 sprout
    ['spelling', 'cloze', 'listening', 'synonym'],              // 2 flower
    ['cloze', 'listening', 'synonym', 'say'],                   // 3 tree
    ['listening', 'cloze', 'say', 'synonym'],                   // 4 golden
    ['listening', 'say', 'cloze', 'synonym'],                   // 5 golden+
];

/**
 * Pick a modality for a word by level, rotating deterministically with
 * `seed` (question index) and falling back when data is missing
 * (no example → no cloze; no synonyms → no synonym).
 */
export function modalityForLevel(word, seed = 0) {
    const level = Math.max(0, Math.min(5, word?.review_level ?? word?.level ?? 0));
    const pool = LEVEL_POOLS[level];
    const available = new Set(availableModalities(word));
    for (let i = 0; i < pool.length; i++) {
        const m = pool[(seed + i) % pool.length];
        if (available.has(m)) return m;
    }
    return 'meaning';
}

function hashSeed(str) {
    let h = 2166136261;
    for (const ch of String(str)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    return Math.abs(h);
}

/**
 * Build a question plan: one item per word, modality by level.
 * tag: 'new' | 'older' | 'bonus' (for interleaving + labels).
 */
export function buildQuestionPlan(words, { tag = 'older', bonusIds = new Set() } = {}) {
    return (words || []).map((word, i) => ({
        word,
        modality: modalityForLevel(word, i + hashSeed(word.id ?? word.word)),
        tag: bonusIds.has(word.id) ? 'bonus' : tag,
        bonus: bonusIds.has(word.id),
        retry: false,
    }));
}

/**
 * Bonus round plan: TWO extra questions per bonus word (different
 * modalities), interleaved with up to one non-bonus word per three bonus
 * questions. Count scales with bonus: 1 bonus → 2 questions, 5 → 10 (+3
 * interleavers), capped at 30 questions so a huge day stays finishable.
 */
export function bonusRoundPlan(bonusWords, { interleavers = [], cap = 30 } = {}) {
    const items = [];
    const BONUS_ROTATION = ['listening', 'cloze', 'synonym', 'say', 'meaning', 'spelling'];
    (bonusWords || []).forEach((word, i) => {
        const available = availableModalities(word);
        const pick = (start) => {
            for (let k = 0; k < BONUS_ROTATION.length; k++) {
                const m = BONUS_ROTATION[(start + k) % BONUS_ROTATION.length];
                if (available.includes(m)) return m;
            }
            return 'meaning';
        };
        const first = pick(i * 2);
        let second = pick(i * 2 + 1);
        if (second === first) second = pick(i * 2 + 2);
        items.push({ word, modality: first, tag: 'bonus', bonus: true, retry: false });
        items.push({ word, modality: second, tag: 'bonus', bonus: true, retry: false });
    });
    const mix = (interleavers || [])
        .filter(w => !(bonusWords || []).some(b => b.id === w.id))
        .slice(0, Math.floor(items.length / 3))
        .map((word, i) => ({
            word, modality: modalityForLevel(word, i + 7),
            tag: 'older', bonus: false, retry: false,
        }));
    return interleave([...items, ...mix]).slice(0, cap);
}

export function bonusRoundQuestionCount(bonusCount) {
    if (!bonusCount) return 0;
    return Math.min(30, bonusCount * 2 + Math.floor((bonusCount * 2) / 3));
}

/**
 * Shuffle-ish interleave: mix tags round-robin and avoid the same word
 * twice in a row where possible. Deterministic given rng (tests inject one).
 */
export function interleave(items, rng = Math.random) {
    const pool = [...(items || [])];
    // Fisher–Yates first so tag groups don't keep input order.
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const out = [];
    while (pool.length) {
        const last = out[out.length - 1];
        let pick = pool.findIndex(it => !last || it.word.id !== last.word.id);
        if (pick === -1) pick = 0; // only same-word items left
        // Prefer alternating tags when a choice exists.
        if (last) {
            const alt = pool.findIndex(it => it.word.id !== last.word.id && it.tag !== last.tag);
            if (alt !== -1) pick = alt;
        }
        out.push(pool.splice(pick, 1)[0]);
    }
    return out;
}

/**
 * Requeue a wrong item a few questions later (spaced within-session retry).
 * Mutates and returns the queue; retry items are flagged so scoring can
 * count first attempts only. Each item retries at most once.
 */
export function requeueWrong(queue, currentIndex, item, gap = 3) {
    if (!item || item.retry) return queue;
    const retry = { ...item, retry: true };
    const at = Math.min(queue.length, currentIndex + 1 + gap);
    queue.splice(at, 0, retry);
    return queue;
}

/** Words added today beyond the target, in creation order. */
export function bonusWordsToday(words, dailyNewWords, todayYmd) {
    const today = (words || [])
        .filter(w => w.created_at && localYMD(new Date(w.created_at)) === todayYmd)
        .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    return today.slice(Math.max(0, dailyNewWords));
}

export function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Delayed first-attempt retention: of tests that were the FIRST attempt on
 * that word that day, on words created at least `minAgeDays` earlier, how
 * many were correct? This measures remembering later, not same-day cramming.
 * Window: last `windowDays` days. Returns { pct|null, correct, total }.
 */
export function firstAttemptRetention({ words = [], tests = [], minAgeDays = 7, windowDays = 30, now = new Date() } = {}) {
    const created = new Map(words.map(w => [w.id, w.created_at ? new Date(w.created_at) : null]));
    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (windowDays - 1));
    const sorted = [...tests]
        .filter(t => t && t.tested_at && created.get(t.word_id))
        .sort((a, b) => (a.tested_at < b.tested_at ? -1 : 1));
    const seenDay = new Set();
    let correct = 0, total = 0;
    for (const t of sorted) {
        const at = new Date(t.tested_at);
        const key = `${t.word_id}:${localYMD(at)}`;
        if (seenDay.has(key)) continue;
        seenDay.add(key);
        if (at < cutoff) continue;
        const ageDays = Math.floor((at - created.get(t.word_id)) / 86400000);
        if (ageDays < minAgeDays) continue;
        total++;
        if (t.correct) correct++;
    }
    return { pct: total ? Math.round((correct / total) * 100) : null, correct, total, minAgeDays, windowDays };
}

/** Local-midnight Monday starting the oldest of the last `weeks` calendar
 *  weeks (current partial week included). Fetch tests from here so the
 *  first attempt of the first day is never missed. */
export function retentionWindowStart({ weeks = 8, now = new Date() } = {}) {
    const count = Math.max(1, Math.floor(weeks) || 8);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sinceMonday = (today.getDay() + 6) % 7; // Mon=0 … Sun=6
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() - sinceMonday - (count - 1) * 7);
}

function emptyRetentionStat() {
    return { pct: null, correct: 0, total: 0 };
}
function finishRetentionStat(s) {
    return { pct: s.total ? Math.round((s.correct / s.total) * 100) : null, correct: s.correct, total: s.total };
}
function addRetention(s, correct) {
    s.total++;
    if (correct) s.correct++;
}

/**
 * Weekly first-attempt retention for the parent dashboard (measure-first,
 * deferred #5a): same first-attempt-of-the-day definition as
 * firstAttemptRetention(), bucketed into the last `weeks` Mon–Sun calendar
 * weeks (current week partial), for words aged 7+ and 30+ days, with n for
 * every figure. The 30d+ set is a subset of the 7d+ set.
 *
 * Bonus vs target: a word is "bonus-origin" when it was added beyond the
 * daily new-word target on its creation day (creation order), "target"
 * otherwise. Settings are not effective-dated, so classification uses the
 * learner's CURRENT target for all of history — changing the target
 * reclassifies past words (same convention as mission-history re-scoring).
 * Deleted words are excluded. Pure; no reward/target side effects.
 */
export function weeklyRetention({ words = [], tests = [], dailyNewWords = 15, weeks = 8, now = new Date() } = {}) {
    const count = Math.max(1, Math.floor(weeks) || 8);
    const target = Math.max(1, Math.floor(dailyNewWords) || 15);
    const start = retentionWindowStart({ weeks: count, now });
    const startDay = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate()) / 86400000;

    // Classify each active word once: creation instant + bonus-origin flag.
    const byId = new Map();
    const perDay = new Map();
    const sortedWords = [...words]
        .filter(w => w && w.id != null && w.created_at && !w.deleted_at)
        .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1
            : String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    for (const w of sortedWords) {
        const created = new Date(w.created_at);
        if (Number.isNaN(created.getTime())) continue;
        const ymd = localYMD(created);
        const rank = (perDay.get(ymd) || 0) + 1;
        perDay.set(ymd, rank);
        byId.set(w.id, { created, bonus: rank > target });
    }

    const buckets = Array.from({ length: count }, (_, i) => {
        const monday = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i * 7);
        const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
        return {
            start: localYMD(monday),
            end: localYMD(sunday),
            isCurrent: i === count - 1,
            retention7: emptyRetentionStat(),
            retention30: emptyRetentionStat(),
        };
    });
    const summary = {
        retention7: emptyRetentionStat(),
        retention30: emptyRetentionStat(),
        target7: emptyRetentionStat(),
        bonus7: emptyRetentionStat(),
        target30: emptyRetentionStat(),
        bonus30: emptyRetentionStat(),
    };

    const sortedTests = [...tests]
        .filter(t => t && t.tested_at && byId.has(t.word_id))
        .sort((a, b) => (a.tested_at < b.tested_at ? -1 : a.tested_at > b.tested_at ? 1
            : String(a.id ?? '') < String(b.id ?? '') ? -1 : String(a.id ?? '') > String(b.id ?? '') ? 1 : 0));
    const seenDay = new Set();
    for (const t of sortedTests) {
        const at = new Date(t.tested_at);
        if (Number.isNaN(at.getTime()) || at > now) continue;
        const key = `${t.word_id}:${localYMD(at)}`;
        if (seenDay.has(key)) continue; // first attempt of the day only
        seenDay.add(key);
        const dayNum = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86400000;
        const idx = Math.floor((dayNum - startDay) / 7);
        if (idx < 0 || idx >= count) continue;
        const word = byId.get(t.word_id);
        const ageDays = Math.floor((at - word.created) / 86400000);
        if (ageDays < 7) continue;
        addRetention(buckets[idx].retention7, t.correct);
        addRetention(summary.retention7, t.correct);
        addRetention(word.bonus ? summary.bonus7 : summary.target7, t.correct);
        if (ageDays >= 30) {
            addRetention(buckets[idx].retention30, t.correct);
            addRetention(summary.retention30, t.correct);
            addRetention(word.bonus ? summary.bonus30 : summary.target30, t.correct);
        }
    }

    return {
        weeks: buckets.map(b => ({
            start: b.start,
            end: b.end,
            isCurrent: b.isCurrent,
            retention7: finishRetentionStat(b.retention7),
            retention30: finishRetentionStat(b.retention30),
        })),
        summary: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, finishRetentionStat(v)])),
        dailyNewWords: target,
        windowStart: localYMD(start),
        windowEnd: localYMD(now),
    };
}
