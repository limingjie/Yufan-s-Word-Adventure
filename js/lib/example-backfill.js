// example-backfill.js — parent tool: fill missing / junk example sentences.
//
// Why: a large share of imported words have no example_sentence at all
// (928 missing at last audit) and some have thesaurus junk in that field
// ("Synonyms: happy, glad, cheerful", bare comma word-lists, the definition
// copied over, …). Examples drive the cloze/listening questions, so the
// parent needs a bulk repair path that is still reviewable word by word.
//
// Flow (mounted on Parent Words, above the word list):
//   1. Scan — paginated fetch (fetchAllRows, stable created_at+id order, so
//      learners with >1000 words are not truncated by PostgREST's cap) of
//      one learner or all learners; classify every example as
//      good / missing / junk. Good examples are never touched.
//   2. Find examples — for the missing/junk words only, run the existing
//      shared lookupWord() (js/lib/lookup.js), deduplicated by word across
//      learners, in batches (default 50) through a small concurrency pool
//      with start-spacing rate limiting. A lookup result is accepted only
//      if it passes the same junk classifier; failures / not-found /
//      junk candidates are skipped and reported, never written.
//   3. Preview — word / learner / old → new with a checkbox per row.
//      Nothing is written until the parent ticks rows and presses Apply.
//   4. Apply — batched updates with progress; each update is guarded by
//      the exact old value (…eq('example_sentence', old), or IS NULL), so
//      a row edited meanwhile — or one that gained a good example — is
//      skipped instead of overwritten. Failures are skipped and listed.

import { supabase } from "../supabase.js";
import { fetchAllRows } from "../db.js";
import { lookupWord } from "./lookup.js";

// ── Pure classification logic (unit-tested) ────────────────────────────────

const PLACEHOLDERS = new Set([
    "-", "—", "–", "...", "…", "n/a", "na", "none", "null", "nil", "tbd",
    "todo", "example", "example sentence", "no example", "no example sentence",
    "(none)", "[none]", "?", "??",
]);

/** Lowercase, strip quotes/punctuation/extra space — for comparisons only. */
export function normalizeExample(text) {
    return String(text ?? "")
        .toLowerCase()
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/^[\s"'“”‘’(\[]+|[\s"'“”‘’)\].!?;:]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

function tokens(text) {
    return normalizeExample(text).split(/[^a-z0-9'-]+/).filter(Boolean);
}

// A bare thesaurus-style list: "happy, glad, joyful, delighted" or
// "big; large; huge" or "quick/fast/rapid". Guard against real sentences
// that merely contain commas ("He ran, jumped, and laughed."): a list is
// mostly single-word segments and has no sentence-ending structure.
function looksLikeWordList(text) {
    const body = text.replace(/[.!?]+$/, "").trim();
    const sep = body.includes(",") ? "," : body.includes(";") ? ";" : null;
    if (sep) {
        const segments = body.split(sep).map((s) => s.trim()).filter(Boolean);
        if (segments.length < 3) return false;
        const segTokens = segments.map((s) => tokens(s));
        if (segTokens.some((t) => t.length === 0 || t.length > 3)) return false;
        const single = segTokens.filter((t) => t.length === 1).length;
        // "happy, glad, joyful" (all single) or "very happy, glad, joyful"
        // (mostly single); "he ran, jumped, and laughed" is 1/3 single.
        return single / segments.length >= 0.6;
    }
    if (/^[a-z][a-z'-]*(\s*\/\s*[a-z][a-z'-]*){2,}$/i.test(body)) return true;
    return false;
}

const THESAURUS_LABEL =
    /^(synonyms?|antonyms?|related words?|similar words?|opposites?|thesaurus|see also|more like this|words related to|other words for)\b/i;
const THESAURUS_ANYWHERE =
    /\b(synonyms?|antonyms?)\s+(for|of)\b|\bthesaurus\b|merriam-webster|thesaurus\.com/i;

/**
 * Classify one row's example_sentence.
 * row: { word, example_sentence, synonyms, antonyms, english_definition }
 * (a bare string is treated as the example text with no row context).
 * Returns { status: "good" | "missing" | "junk", reason: string | null }.
 * Conservative by design: anything plausibly a real sentence is "good"
 * and therefore never overwritten — the parent can still edit it by hand.
 */
export function classifyExample(row) {
    const ctx = typeof row === "string" ? { example_sentence: row } : (row ?? {});
    const raw = ctx.example_sentence;
    if (raw == null || String(raw).trim() === "")
        return { status: "missing", reason: "no example" };
    const text = String(raw).trim();
    const norm = normalizeExample(text);
    if (!norm || PLACEHOLDERS.has(norm))
        return { status: "missing", reason: "placeholder" };

    const junk = (reason) => ({ status: "junk", reason });

    if (THESAURUS_LABEL.test(text) || THESAURUS_ANYWHERE.test(text))
        return junk("thesaurus text");
    if (/https?:\/\/|www\.|<[a-z][^>]*>|&[a-z]+;|\[[^\]]+\]\([^)]+\)/i.test(text))
        return junk("link / markup");
    if (/^\d+[.)]\s/.test(text) && /\s\d+[.)]\s/.test(text))
        return junk("numbered list");
    if (/^\((noun|verb|adjective|adverb|pronoun|preposition|conjunction|interjection)\)/i.test(text))
        return junk("definition, not an example");

    const toks = tokens(text);
    if (toks.length === 0) return junk("no English words");
    const cjk = (text.match(/[一-鿿]/g) || []).length;
    if (cjk > 0 && cjk >= toks.join("").length)
        return junk("Chinese only, no English sentence");
    if (text.length > 320) return junk("too long for an example");

    const wordNorm = normalizeExample(ctx.word ?? "");
    if (wordNorm && norm === wordNorm) return junk("just the word itself");
    if (toks.length < 3) return junk("too short to be a sentence");
    if (new Set(toks).size === 1) return junk("same word repeated");

    // Copied-over fields: the example is really the synonym/antonym list
    // or the definition.
    for (const [field, label] of [["synonyms", "same as synonyms"], ["antonyms", "same as antonyms"]]) {
        const other = normalizeExample(ctx[field] ?? "");
        if (other && norm === other) return junk(label);
    }
    const synToks = new Set(tokens(ctx.synonyms ?? ""));
    if (synToks.size >= 3 && toks.every((t) => synToks.has(t)))
        return junk("only synonym words");
    const defLines = String(ctx.english_definition ?? "")
        .split("\n")
        .map((l) => normalizeExample(l.replace(/^\([^)]*\)\s*/, "")))
        .filter(Boolean);
    if (defLines.includes(norm)) return junk("same as the definition");

    if (looksLikeWordList(text)) return junk("word list, not a sentence");

    return { status: "good", reason: null };
}

/**
 * Is a lookup candidate safe to offer as the replacement example?
 * Must classify "good" in this row's context, differ from the old value,
 * and be at least a short sentence. (It need not contain the exact word:
 * a base-form lookup legitimately yields e.g. "ran" for "running".)
 */
export function isUsableCandidate(candidate, row) {
    if (!candidate || typeof candidate !== "string") return false;
    const text = candidate.trim();
    if (tokens(text).length < 3 || text.length > 320) return false;
    if (normalizeExample(text) === normalizeExample(row?.example_sentence ?? ""))
        return false;
    return classifyExample({ ...row, example_sentence: text }).status === "good";
}

/**
 * Run worker(item, index) over items with bounded concurrency and a
 * minimum spacing between job starts (rate limiting for the dictionary
 * APIs / Supabase). A worker that throws is recorded, never fatal:
 * returns [{ item, ok, value?, error? }] in input order. shouldStop()
 * is polled before each start; unstarted items come back { ok:false,
 * skipped:true } so callers can leave them for a later batch.
 */
export async function runPool(items, worker, opts = {}) {
    const concurrency = Math.max(1, opts.concurrency ?? 3);
    const minIntervalMs = Math.max(0, opts.minIntervalMs ?? 0);
    const results = new Array(items.length);
    let next = 0;
    let done = 0;
    let lastStart = 0;
    let startChain = Promise.resolve();
    const waitTurn = () => {
        // Serialize start-spacing across workers.
        startChain = startChain.then(async () => {
            const wait = lastStart + minIntervalMs - Date.now();
            if (wait > 0) await new Promise((r) => setTimeout(r, wait));
            lastStart = Date.now();
        });
        return startChain;
    };
    async function lane() {
        for (;;) {
            const i = next++;
            if (i >= items.length) return;
            if (opts.shouldStop?.()) {
                results[i] = { item: items[i], ok: false, skipped: true };
                done++;
                opts.onProgress?.(done, items.length);
                continue;
            }
            if (minIntervalMs) await waitTurn();
            try {
                results[i] = { item: items[i], ok: true, value: await worker(items[i], i) };
            } catch (error) {
                results[i] = { item: items[i], ok: false, error };
            }
            done++;
            opts.onProgress?.(done, items.length);
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length || 1) }, lane));
    return results;
}

// ── UI ─────────────────────────────────────────────────────────────────────

const LOOKUP_CONCURRENCY = 3;   // each lookup already races 4 sources
const LOOKUP_SPACING_MS = 400;  // min gap between lookup starts
const APPLY_CONCURRENCY = 4;
const APPLY_SPACING_MS = 80;
const RENDER_PAGE = 200;        // preview rows rendered at a time

function esc(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function mountExampleBackfill(root, { learners }) {
    if (!root || root.dataset.backfillMounted) return;
    root.dataset.backfillMounted = "1";
    const learnerName = new Map(learners.map((l) => [l.id, l.display_name]));

    // entries: [{ row, learner, status, reason, candidate, note,
    //             lookupState: "pending"|"found"|"none", checked, applied }]
    let entries = [];
    let scanned = null; // { total, good, missing, junk, uniqueWords }
    let busy = false;
    let stopRequested = false;
    let renderLimit = RENDER_PAGE;
    let filter = "all"; // all | missing | junk | found | none

    root.innerHTML = `
    <details id="bfDetails" style="border:1px solid #e2e8f0;border-radius:12px;padding:0.75rem 1rem;margin-bottom:1rem;background:#fff">
      <summary style="cursor:pointer;font-weight:600">🧹 Fix missing examples
        <span style="font-weight:400;color:#888;font-size:0.85rem">— fill blank / thesaurus-junk examples from the dictionary, reviewed before saving</span>
      </summary>
      <div style="margin-top:0.75rem;display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
        <label style="font-size:0.85rem;color:#555">Learner
          <select id="bfScope" style="width:auto;margin-left:0.25rem">
            <option value="all">All learners</option>
            ${learners.map((l) => `<option value="${esc(l.id)}">${esc(l.display_name)}</option>`).join("")}
          </select>
        </label>
        <button id="bfScan" class="btn btn-secondary btn-sm">🔎 Scan words</button>
        <span id="bfSummary" style="font-size:0.85rem;color:#555"></span>
      </div>
      <div id="bfControls" style="display:none;margin-top:0.75rem;gap:0.5rem;flex-wrap:wrap;align-items:center">
        <label style="font-size:0.85rem;color:#555">Batch
          <select id="bfBatch" style="width:auto;margin-left:0.25rem">
            <option value="25">25 words</option>
            <option value="50" selected>50 words</option>
            <option value="100">100 words</option>
            <option value="all">all remaining</option>
          </select>
        </label>
        <button id="bfLookup" class="btn btn-secondary btn-sm">📖 Find examples</button>
        <button id="bfSelectAll" class="btn btn-secondary btn-sm">☑ Select all found</button>
        <button id="bfSelectNone" class="btn btn-secondary btn-sm">☐ Select none</button>
        <button id="bfApply" class="btn btn-primary btn-sm" disabled>✓ Apply selected (0)</button>
        <button id="bfStop" class="btn btn-danger btn-sm" style="display:none">⏹ Stop</button>
        <label style="font-size:0.85rem;color:#555;margin-left:auto">Show
          <select id="bfFilter" style="width:auto;margin-left:0.25rem">
            <option value="all">all problems</option>
            <option value="missing">missing only</option>
            <option value="junk">junk only</option>
            <option value="found">with new example</option>
            <option value="none">no example found</option>
          </select>
        </label>
      </div>
      <div id="bfProgressWrap" style="display:none;margin-top:0.75rem">
        <div style="height:10px;background:#eef2f7;border-radius:999px;overflow:hidden">
          <div id="bfProgressBar" style="height:100%;width:0%;background:#2ec4b6;transition:width .2s"></div>
        </div>
        <div id="bfProgressText" style="font-size:0.82rem;color:#555;margin-top:0.3rem"></div>
      </div>
      <div id="bfReport" style="font-size:0.85rem;margin-top:0.5rem"></div>
      <div id="bfList" style="margin-top:0.5rem"></div>
      <button id="bfMore" class="btn btn-secondary btn-sm" style="display:none;margin-top:0.5rem">Show more rows</button>
      <p style="font-size:0.78rem;color:#999;margin-top:0.75rem">
        Good examples are never changed. Lookups use the same dictionary race as Add Word
        (cached words are instant); batches keep the free APIs happy — 50 at a time is a
        good pace. Nothing is saved until you tick rows and press Apply, and each save is
        skipped if that word's example changed in the meantime.
      </p>
    </details>`;

    const $ = (id) => root.querySelector("#" + id);
    const els = {
        scope: $("bfScope"), scan: $("bfScan"), summary: $("bfSummary"),
        controls: $("bfControls"), batch: $("bfBatch"), lookup: $("bfLookup"),
        selectAll: $("bfSelectAll"), selectNone: $("bfSelectNone"),
        apply: $("bfApply"), stop: $("bfStop"), filter: $("bfFilter"),
        progressWrap: $("bfProgressWrap"), progressBar: $("bfProgressBar"),
        progressText: $("bfProgressText"), report: $("bfReport"),
        list: $("bfList"), more: $("bfMore"),
    };

    function setBusy(on, label = "") {
        busy = on;
        stopRequested = false;
        for (const el of [els.scan, els.lookup, els.selectAll, els.selectNone, els.scope, els.batch])
            el.disabled = on;
        els.stop.style.display = on ? "" : "none";
        els.stop.disabled = false;
        els.progressWrap.style.display = on ? "block" : "none";
        if (on) setProgress(0, 1, label);
        refreshApply();
    }
    function setProgress(done, total, label) {
        const pct = total ? Math.round((done / total) * 100) : 0;
        els.progressBar.style.width = pct + "%";
        els.progressText.textContent = `${label} ${done} / ${total} (${pct}%)`;
    }
    function refreshApply() {
        const n = entries.filter((e) => e.checked && e.candidate && !e.applied).length;
        els.apply.textContent = `✓ Apply selected (${n})`;
        els.apply.disabled = busy || n === 0;
    }

    function visibleEntries() {
        return entries.filter((e) => {
            if (e.applied) return false;
            if (filter === "missing" || filter === "junk") return e.status === filter;
            if (filter === "found") return !!e.candidate;
            if (filter === "none") return e.lookupState === "none";
            return true;
        });
    }

    function entryHtml(e) {
        const badge = e.status === "missing"
            ? `<span style="background:#fff4e0;color:#9a6200;border-radius:999px;padding:1px 8px;font-size:0.72rem;font-weight:600">missing</span>`
            : `<span style="background:#ffe3e8;color:#b0233c;border-radius:999px;padding:1px 8px;font-size:0.72rem;font-weight:600">junk · ${esc(e.reason)}</span>`;
        const oldHtml = e.row.example_sentence
            ? `<span style="color:#b0233c;text-decoration:line-through">${esc(e.row.example_sentence)}</span>`
            : `<span style="color:#aaa">— no example —</span>`;
        let newHtml;
        if (e.candidate)
            newHtml = `<span style="color:#147d6f">“${esc(e.candidate)}”</span>` +
                (e.note ? ` <span style="color:#999;font-size:0.78rem">(${esc(e.note)})</span>` : "");
        else if (e.lookupState === "none")
            newHtml = `<span style="color:#aaa">no usable example found${e.note ? ` — ${esc(e.note)}` : ""}</span>`;
        else
            newHtml = `<span style="color:#aaa">not looked up yet</span>`;
        return `
        <label style="display:flex;gap:0.6rem;align-items:flex-start;padding:0.55rem 0;border-bottom:1px solid #f0f0f0;cursor:${e.candidate ? "pointer" : "default"}">
          <input type="checkbox" class="bf-check" data-id="${esc(e.row.id)}"
                 ${e.checked ? "checked" : ""} ${e.candidate ? "" : "disabled"}
                 style="width:auto;margin-top:0.25rem;flex:none">
          <span style="flex:1;min-width:0">
            <span style="font-weight:600">${esc(e.row.word)}</span>
            <span style="color:#888;font-size:0.8rem">· ${esc(e.learner)}</span> ${badge}<br>
            <span style="font-size:0.87rem">${oldHtml} <span style="color:#bbb">→</span> ${newHtml}</span>
          </span>
        </label>`;
    }

    function renderList() {
        const vis = visibleEntries();
        els.list.innerHTML = vis.length
            ? vis.slice(0, renderLimit).map(entryHtml).join("")
            : (scanned ? `<p style="color:#888;font-size:0.9rem;margin:0.5rem 0">🎉 Nothing to fix in this view.</p>` : "");
        els.more.style.display = vis.length > renderLimit ? "" : "none";
        els.more.textContent = `Show more rows (${vis.length - renderLimit} hidden)`;
        refreshApply();
    }

    async function scan() {
        if (busy) return;
        setBusy(true, "Scanning…");
        els.report.innerHTML = "";
        try {
            const ids = els.scope.value === "all" ? learners.map((l) => l.id) : [els.scope.value];
            // Paginated: PostgREST caps one response at 1000 rows; a learner
            // can hold far more. Stable order (created_at + id) per fetchAllRows.
            const rows = await fetchAllRows(
                supabase.from("words")
                    .select("id, user_id, word, example_sentence, synonyms, antonyms, english_definition")
                    .in("user_id", ids)
                    .is("deleted_at", null)
                    .order("created_at", { ascending: true })
                    .order("id", { ascending: true }),
                1000,
            );
            entries = [];
            let good = 0, missing = 0, junk = 0;
            for (const row of rows) {
                const { status, reason } = classifyExample(row);
                if (status === "good") { good++; continue; }
                if (status === "missing") missing++; else junk++;
                entries.push({
                    row, learner: learnerName.get(row.user_id) ?? "?",
                    status, reason, candidate: null, note: null,
                    lookupState: "pending", checked: false, applied: false,
                });
            }
            entries.sort((a, b) =>
                a.learner.localeCompare(b.learner) || a.row.word.localeCompare(b.row.word));
            const uniqueWords = new Set(entries.map((e) => e.row.word.trim().toLowerCase())).size;
            scanned = { total: rows.length, good, missing, junk, uniqueWords };
            scanned.base =
                `${rows.length} words scanned · ${good} good · ${missing} missing · ${junk} junk` +
                (entries.length ? ` · ${uniqueWords} unique words to look up` : "");
            els.summary.textContent = scanned.base;
            els.controls.style.display = entries.length ? "flex" : "none";
            renderLimit = RENDER_PAGE;
            renderList();
        } catch (err) {
            els.summary.textContent = "";
            els.report.innerHTML = `<span style="color:#dc3545">Scan failed: ${esc(err.message || err)}</span>`;
        } finally {
            setBusy(false);
        }
    }

    async function findExamples() {
        if (busy) return;
        // Unique words still pending, in preview order; one lookup serves
        // every learner who has that word.
        const pendingByWord = new Map();
        for (const e of entries) {
            if (e.applied || e.lookupState !== "pending") continue;
            const key = e.row.word.trim().toLowerCase();
            if (!pendingByWord.has(key)) pendingByWord.set(key, []);
            pendingByWord.get(key).push(e);
        }
        const allKeys = [...pendingByWord.keys()];
        if (!allKeys.length) {
            els.report.innerHTML = `<span style="color:#555">Every problem word has been looked up already — re-scan to start over.</span>`;
            return;
        }
        const limit = els.batch.value === "all" ? allKeys.length : Number(els.batch.value);
        const keys = allKeys.slice(0, limit);
        setBusy(true, "Looking up…");
        els.report.innerHTML = "";
        let found = 0, none = 0, lastRender = 0;
        try {
            await runPool(keys, async (key) => {
                const group = pendingByWord.get(key);
                let result = null, failure = null;
                try {
                    result = await lookupWord(key, { knownWords: [] });
                } catch (err) {
                    failure = err; // skip this word, keep the batch going
                }
                for (const e of group) {
                    e.lookupState = "none";
                    if (failure) { e.note = "lookup failed"; continue; }
                    const cand = result?.example_sentence?.trim();
                    if (!result?.found) { e.note = "not in dictionary"; continue; }
                    if (!cand) { e.note = "dictionary has no example"; continue; }
                    if (!isUsableCandidate(cand, e.row)) {
                        e.note = `dictionary example rejected (${classifyExample({ ...e.row, example_sentence: cand }).reason || "not a sentence"})`;
                        continue;
                    }
                    e.candidate = cand;
                    e.lookupState = "found";
                    e.note = result.baseForm ? `from base form “${result.baseForm}”` : null;
                    e.checked = true; // pre-ticked; parent unticks what they dislike
                }
                if (group.some((e) => e.candidate)) found++; else none++;
                if (Date.now() - lastRender > 400) { lastRender = Date.now(); renderList(); }
            }, {
                concurrency: LOOKUP_CONCURRENCY,
                minIntervalMs: LOOKUP_SPACING_MS,
                shouldStop: () => stopRequested,
                onProgress: (done, total) => setProgress(done, total, "Looking up…"),
            });
            const left = allKeys.length - keys.length;
            els.report.innerHTML =
                `<span style="color:#147d6f">📖 ${found} word(s) got an example</span>` +
                (none ? ` · <span style="color:#888">${none} with none usable (skipped)</span>` : "") +
                (left ? ` · ${left} still waiting — press Find examples for the next batch.` : "") +
                (stopRequested ? ` · stopped early; unlooked words stay pending.` : "");
        } finally {
            setBusy(false);
            renderList();
        }
    }

    async function applySelected() {
        if (busy) return;
        const chosen = entries.filter((e) => e.checked && e.candidate && !e.applied);
        if (!chosen.length) return;
        if (!globalThis.confirm(
            `Save the new example for ${chosen.length} word(s)?\n` +
            `Only the example sentence changes; good examples are never touched.`)) return;
        setBusy(true, "Saving…");
        els.report.innerHTML = "";
        let saved = 0;
        const skipped = [];
        try {
            await runPool(chosen, async (e) => {
                // Guard on the exact old value: if the example changed since
                // the scan (edited by hand, fixed in another tab, …) this
                // matches 0 rows and we skip instead of overwriting.
                let q = supabase.from("words")
                    .update({ example_sentence: e.candidate, updated_at: new Date().toISOString() })
                    .eq("id", e.row.id)
                    .eq("user_id", e.row.user_id)
                    .is("deleted_at", null);
                q = e.row.example_sentence == null
                    ? q.is("example_sentence", null)
                    : q.eq("example_sentence", e.row.example_sentence);
                const { data, error } = await q.select("id");
                if (error) throw error;
                if (!data?.length) {
                    skipped.push(`${e.row.word} (${e.learner}) — changed since scan`);
                    e.checked = false;
                    return;
                }
                e.applied = true;
                e.checked = false;
                saved++;
            }, {
                concurrency: APPLY_CONCURRENCY,
                minIntervalMs: APPLY_SPACING_MS,
                shouldStop: () => stopRequested,
                onProgress: (done, total) => setProgress(done, total, "Saving…"),
            }).then((results) => {
                for (const r of results) {
                    if (r.ok || r.skipped) continue;
                    skipped.push(`${r.item.row.word} (${r.item.learner}) — ${r.error?.message || "save failed"}`);
                    r.item.checked = false;
                }
            });
            els.report.innerHTML =
                `<span style="color:#147d6f">✓ Saved ${saved} example(s).</span>` +
                (skipped.length
                    ? ` <span style="color:#b45309">Skipped ${skipped.length}: ${esc(skipped.slice(0, 8).join("; "))}${skipped.length > 8 ? "…" : ""}</span>`
                    : "") +
                (stopRequested ? ` Stopped early — ticked rows that were not saved stay ticked.` : "");
            if (scanned) {
                const left = entries.filter((e) => !e.applied).length;
                els.summary.textContent = `${scanned.base} · ${left} problem(s) left`;
            }
        } finally {
            setBusy(false);
            renderList();
        }
    }

    els.scan.addEventListener("click", scan);
    els.lookup.addEventListener("click", findExamples);
    els.apply.addEventListener("click", applySelected);
    els.stop.addEventListener("click", () => { stopRequested = true; els.stop.disabled = true; });
    els.selectAll.addEventListener("click", () => {
        for (const e of entries) if (e.candidate && !e.applied) e.checked = true;
        renderList();
    });
    els.selectNone.addEventListener("click", () => {
        for (const e of entries) e.checked = false;
        renderList();
    });
    els.filter.addEventListener("change", () => {
        filter = els.filter.value;
        renderLimit = RENDER_PAGE;
        renderList();
    });
    els.more.addEventListener("click", () => { renderLimit += RENDER_PAGE; renderList(); });
    els.list.addEventListener("change", (ev) => {
        const box = ev.target.closest(".bf-check");
        if (!box) return;
        const e = entries.find((x) => x.row.id === box.dataset.id);
        if (e) { e.checked = box.checked; refreshApply(); }
    });
}
