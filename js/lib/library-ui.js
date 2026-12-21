// Word Library UI — shared by the Library tab, the compact Home card,
// and the add-word prompts. Full pack grid lives only on #/learner/library
// so Home stays focused on today's missions.
import { addWord, fetchAllRows } from "../db.js";
import { getCurrentProfile } from "../auth.js";
import { supabase } from "../supabase.js";
import { runAfterActivity } from "./awards.js";
import { celebrateEvents } from "./celebrate.js";
import { ALL_PACKS, PACK_GROUPS, remainingEntries, addCountForToday, recommendedPack } from "./topics.js";
import {
    loadCustomPacks, upsertCustomPack, deleteCustomPack, enrichCustomPackEntries,
    parsePackText, packToJsonText, packToWordListText,
    PACK_TEMPLATE_TEXT, PACK_TEMPLATE_JSON, aiPackPrompt, MAX_CUSTOM_PACK_WORDS,
} from "./custom-packs.js";
import {
    fetchCommunityPacks, saveCommunityPack, deleteCommunityPack, setPackShared,
    enrichCommunityPack, loadCachedCommunityPacks, localPacksPendingMigration,
    migrateLocalPacks, dismissMigration, MAX_DB_PACK_WORDS, autoMigrateInBackground,
} from "./community-packs.js";
import { lookupWord, pronButtonsHtml, bindPronButtons } from "./lookup.js";
import { cleanChinese, cleanExample } from "./sense.js";

export const escHtml = (t) =>
    String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function groupOrderForTarget(target) {
    // Canadian (BC) categories, learner's own stage first:
    // son (15/day) Middle School, friend (6/day) Elementary,
    // wife (8/day) Daily Life & Adult.
    return target > 10
        ? ["community", "middle", "secondary", "college", "elementary", "adult"]
        : target <= 6
            ? ["community", "elementary", "middle", "adult", "secondary", "college"]
            : ["community", "adult", "college", "elementary", "middle", "secondary"];
}

function downloadText(filename, text, type = "text/plain") {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const builtinCategoryIds = () => new Set(ALL_PACKS.map((p) => p.id));
function autoMigrate(user, ownerName) {
    return autoMigrateInBackground(user, ownerName, builtinCategoryIds(), () => {
        const t = document.createElement("div");
        t.className = "community-toast";
        t.textContent = `👥 Your word list is now shared in Community Lists`;
        document.body.appendChild(t);
        setTimeout(() => t.remove(), 4000);
    });
}

export async function fetchExistingWords(userId) {
    try {
        const { data } = await supabase.from("words").select("word").eq("user_id", userId).is("deleted_at", null);
        return new Set((data || []).map((w) => String(w.word).toLowerCase()));
    } catch {
        return new Set();
    }
}

/**
 * Compact prompt card: recommended pack + progress + link to Library tab.
 * Used on Home and in the Add Word drawer / My Words. `addedToday` lets the
 * copy switch to a top-up nudge when the learner is below today's goal.
 */
export function libraryPromptHtml({ rec, settings, addedToday = 0, compact = false, prominent = false, button = false }) {
    const target = settings?.dailyNewWords ?? 15;
    const leftToday = Math.max(0, target - addedToday);
    if (button) {
        const sub = rec ? `${rec.pack.name} · ${rec.done}/${rec.pack.words.length}` : "Word packs for every level";
        const pct = rec ? Math.round(rec.done / rec.pack.words.length * 100) : 0;
        return `<a href="#/learner/library" class="mw-library-btn" title="Continue: ${escHtml(sub)}">
            <span class="mw-library-btn-main">📚 Add from Library</span>
            <span class="mw-library-btn-sub">${escHtml(sub)}</span>
            <span class="mw-library-btn-bar"><span style="width:${pct}%"></span></span></a>`;
    }
    if (!rec) {
        return `<a href="#/learner/library" class="library-prompt${compact ? " library-prompt-compact" : ""}${prominent ? " library-add-btn" : ""}">
            <span class="library-prompt-icon">📚</span>
            <span class="library-prompt-info"><strong>${prominent ? "📚 Add words from Library" : "Word Library"}</strong>
            <span class="library-prompt-sub">Browse word packs for every level →</span></span></a>`;
    }
    const { pack, done, reason } = rec;
    const sub = leftToday > 0
        ? `${leftToday} more to reach today's ${target} — top up from ${pack.name} (${done}/${pack.words.length} done)`
        : `${reason}: ${pack.name} · ${done}/${pack.words.length} done · bonus words earn extra ⭐`;
    return `<a href="#/learner/library" class="library-prompt${compact ? " library-prompt-compact" : ""}${prominent ? " library-add-btn" : ""}">
        <span class="library-prompt-icon">${pack.icon}</span>
        <span class="library-prompt-info">
            <strong>${prominent ? "📚 Add words from Library" : "📚 Pick from Word Library"}</strong>
            <span class="library-prompt-sub">⭐ ${escHtml(sub)}</span>
            <span class="topic-bar library-prompt-bar"><span style="width:${Math.round(done / pack.words.length * 100)}%"></span></span>
        </span>
        <span class="library-prompt-cta">Open →</span></a>`;
}

/** Fill an element with the prompt card (fetches owned words if not given). */
export async function renderLibraryPrompt(el, { user, settings, daily, existing = null, compact = false, prominent = false, button = false }) {
    if (!el) return null;
    const owned = existing || (await fetchExistingWords(user?.id));
    const rec = recommendedPack(owned, settings.dailyNewWords, [...loadCachedCommunityPacks(user?.id), ...loadCustomPacks(user?.id)]);
    el.innerHTML = libraryPromptHtml({ rec, settings, addedToday: daily?.wordsAdded ?? 0, compact, prominent, button });
    // Silent background upload on Home/My Words load; never blocks.
    getCurrentProfile().then((profile) => {
        const name = profile?.display_name || user?.email?.split("@")[0] || "A learner";
        autoMigrate(user, name);
    }).catch(() => {});
    return rec;
}

/**
 * Mount the full library (search, group filters, recommended, pack grid,
 * browse & pick words) into `root`. `daily` is mutated as words are added
 * so add-counts stay correct within the visit.
 */
export async function mountWordLibrary(root, { user, settings, daily }) {
    root.innerHTML = `
        <div id="topicRecommend"></div>
        <div id="packMigration"></div>
        <div class="library-extend">
            <div class="library-extend-info">
                <strong>👥 Community Lists</strong>
                <span>Lists are saved in the database and shared with everyone by default — look for “&lt;username&gt;'s list” below. Make one from a word list, import a file, ask AI, or turn words you already added into a shared list.</span>
            </div>
            <div class="library-extend-actions">
                <button class="btn btn-primary" id="customPackNew">➕ Create / import list</button>
                <button class="btn" id="packFromMyWords">📝 Create list from my words</button>
                <button class="btn" id="customPackTemplate">⬇ Template</button>
            </div>
        </div>
        <div class="topic-tools">
            <input id="topicSearch" type="search" placeholder="Search packs or words…" aria-label="Search word packs">
            <div id="topicFilters" class="topic-filters"></div>
        </div>
        <div id="topicPacks"><div class="empty-state"><div class="empty-icon">⏳</div><p>Loading packs…</p></div></div>
        <div id="topicMsg" role="status" aria-live="polite" style="font-size:0.88rem;margin-top:0.5rem"></div>`;

    let topicExisting = await fetchExistingWords(user?.id);
    let topicFilter = "all";
    let topicQuery = "";
    const groupOrder = groupOrderForTarget(settings.dailyNewWords);
    const profile = await getCurrentProfile().catch(() => null);
    const ownerName = profile?.display_name || user?.email?.split("@")[0] || "A learner";
    let customPacks = loadCachedCommunityPacks(user?.id);
    let dbAvailable = true;
    try {
        customPacks = await fetchCommunityPacks(user);
    } catch {
        dbAvailable = false; // table not created yet or offline: cache + local fallback
    }
    const localPacks = () => loadCustomPacks(user?.id);
    const allCustom = () => [...customPacks, ...localPacks()];
    const allPacks = () => [...allCustom(), ...ALL_PACKS];
    async function reloadCommunity() {
        try { customPacks = await fetchCommunityPacks(user); dbAvailable = true; }
        catch { dbAvailable = false; }
        drawMigration();
        drawTopicGrid();
    }
    function drawMigration() {
        const el = root.querySelector("#packMigration");
        if (!el) return;
        const pending = localPacksPendingMigration(user?.id);
        if (!pending.length) { el.innerHTML = dbAvailable ? "" :
            `<div class="custom-pack-empty">📴 Community Lists are showing a saved copy — database not reachable yet (run the one-time SQL setup, then refresh). New lists save on this device until then.</div>`; return; }
        el.innerHTML = `<div class="library-extend">
            <div class="library-extend-info"><strong>⬆️ Upload your ${pending.length} local list${pending.length === 1 ? "" : "s"}?</strong>
            <span>${pending.map((pk) => escHtml(pk.name)).join(", ")} — saved on this device only. Upload to the database as <strong>${escHtml(ownerName)}'s list</strong>, shared with everyone, on every device.</span></div>
            <div class="library-extend-actions">
                <button class="btn btn-primary" id="migrateLocalPacks">Upload &amp; share</button>
                <button class="btn" id="dismissMigration">Not now</button>
            </div></div>`;
        el.querySelector("#migrateLocalPacks")?.addEventListener("click", async (e) => {
            e.target.disabled = true; e.target.textContent = "Uploading…";
            try {
                const up = await migrateLocalPacks(user, ownerName);
                await reloadCommunity();
                const msg = root.querySelector("#topicMsg");
                if (msg) msg.textContent = `✓ Uploaded ${up.length} list${up.length === 1 ? "" : "s"} — now shared as ${ownerName}'s list.`;
            } catch (err) {
                e.target.disabled = false; e.target.textContent = "Upload & share";
                const msg = root.querySelector("#topicMsg");
                if (msg) msg.textContent = `Upload failed (is the one-time SQL setup run?): ${err.message || err}`;
            }
        });
        el.querySelector("#dismissMigration")?.addEventListener("click", () => { dismissMigration(user?.id); drawMigration(); drawTopicGrid(); });
    }
    const packById = (id) => allPacks().find((pk) => pk.id === id) || null;
    const refreshHeaderCounts = () => {
        const packs = allPacks();
        const el = document.getElementById("libraryCounts");
        if (el) el.textContent = `${packs.length} packs · ${packs.reduce((n, pk) => n + pk.words.length, 0)} words · goal ${settings.dailyNewWords}/day`;
    };
    root.querySelector("#customPackNew")?.addEventListener("click", () => openPackEditor());
    root.querySelector("#packFromMyWords")?.addEventListener("click", () => openFromMyWords());
    root.querySelector("#customPackTemplate")?.addEventListener("click", () =>
        downloadText("word-pack-template.txt", PACK_TEMPLATE_TEXT + "\n\n--- JSON version ---\n" + PACK_TEMPLATE_JSON));

    root.querySelector("#topicSearch")?.addEventListener("input", (e) => {
        topicQuery = e.target.value.trim().toLowerCase();
        drawTopicGrid();
    });

    function packCard(pack) {
        const left = remainingEntries(pack, topicExisting).length;
        const done = pack.words.length - left;
        const need = addCountForToday({ addedToday: daily.wordsAdded, target: settings.dailyNewWords, remaining: left });
        const label = left === 0 ? "✓ Finished" : need > 0 ? `Add ${need} today` : "Goal met · add bonus ⭐";
        return `<div class="topic-card">
            <div class="topic-icon">${pack.icon}</div>
            <div class="topic-name">${escHtml(pack.name)}</div>
            <span class="topic-badge">${escHtml(pack.level || "")}</span>
            <div class="topic-zh">${escHtml(pack.zh)} · ${done}/${pack.words.length}</div>
            <div class="topic-bar"><span style="width:${Math.round(done / pack.words.length * 100)}%"></span></div>
            <div class="topic-source">${escHtml(pack.source || "")}</div>
            <button class="btn btn-primary topic-add" data-pack="${pack.id}" ${left === 0 ? "disabled" : ""}>${label}</button>
            <button class="btn topic-browse" data-browse="${pack.id}" ${left === 0 ? "disabled" : ""}>Browse &amp; pick words</button>
            ${pack.custom ? `<div class="custom-pack-actions">
                ${pack.mine ? `<button class="btn" data-edit-pack="${pack.id}">✏️ Edit</button>` : ""}
                <button class="btn" data-export-pack="${pack.id}">⬇ Export</button>
                ${pack.dbId && pack.mine ? `<button class="btn" data-share-pack="${pack.id}">${pack.isShared ? "👥 Shared" : "🔒 Private"}</button>` : ""}
                ${pack.mine ? `<button class="btn" data-delete-pack="${pack.id}">🗑</button>` : ""}
            </div>` : ""}
        </div>`;
    }

    function drawTopicGrid() {
        const wrap = root.querySelector("#topicPacks");
        const filters = root.querySelector("#topicFilters");
        const recWrap = root.querySelector("#topicRecommend");
        if (!wrap) return;
        if (filters) {
            filters.innerHTML = [{ id: "all", name: "All", icon: "📚" }, ...groupOrder.map((gid) => PACK_GROUPS.find((g) => g.id === gid)).filter(Boolean)]
                .map((g) => `<button class="topic-chip${topicFilter === g.id ? " active" : ""}" data-filter="${g.id}">${g.icon} ${g.name}</button>`).join("");
            filters.querySelectorAll("[data-filter]").forEach((b) =>
                b.addEventListener("click", () => { topicFilter = b.dataset.filter; drawTopicGrid(); }));
        }
        if (recWrap) {
            const rec = recommendedPack(topicExisting, settings.dailyNewWords, allCustom());
            recWrap.innerHTML = rec ? `<div class="topic-rec">
                <div class="topic-rec-icon">${rec.pack.icon}</div>
                <div class="topic-rec-info">
                    <div class="topic-rec-title">⭐ Recommended next: ${escHtml(rec.pack.name)} <span class="topic-badge">${escHtml(rec.pack.level || "")}</span></div>
                    <div class="topic-rec-sub">${rec.reason} · ${rec.done}/${rec.pack.words.length} done · ${escHtml(rec.pack.source || "")}</div>
                </div>
                <button class="btn btn-primary topic-add" data-pack="${rec.pack.id}">Add today's</button>
                <button class="btn topic-browse" data-browse="${rec.pack.id}">Pick words</button>
            </div>` : "";
        }
        const matches = (pack) => !topicQuery
            || pack.name.toLowerCase().includes(topicQuery)
            || pack.zh.includes(topicQuery)
            || pack.words.some(([w, zh]) => w.toLowerCase().includes(topicQuery) || zh.includes(topicQuery));
        wrap.innerHTML = groupOrder
            .filter((gid) => topicFilter === "all" || topicFilter === gid)
            .map((gid) => {
                const group = PACK_GROUPS.find((g) => g.id === gid);
                const packs = allPacks().filter((pk) => pk.group === gid && matches(pk));
                if (!packs.length) {
                    if (gid === "community" && !topicQuery) return `<div class="topic-group-label">👥 Community Lists</div>
                        <div class="custom-pack-empty">No shared lists yet. Tap <strong>➕ Create / import list</strong> or <strong>📝 Create list from my words</strong> — it will appear here as ${escHtml(ownerName)}'s list for everyone.</div>`;
                    return "";
                }
                if (gid === "community") {
                    const owners = [...new Set(packs.map((pk) => pk.mine ? "__mine" : (pk.ownerName || "A learner")))];
                    return `<div class="topic-group-label">👥 Community Lists <span class="topic-group-sub">Shared by learners &amp; parents</span></div>` +
                        owners.map((owner) => {
                            const mine = owner === "__mine";
                            const list = packs.filter((pk) => mine ? pk.mine : (!pk.mine && (pk.ownerName || "A learner") === owner));
                            return `<div class="topic-group-label community-owner">${mine ? `⭐ ${escHtml(ownerName)}'s list (yours)` : `👤 ${escHtml(owner)}'s list`}</div>
                                <div class="topic-packs">${list.map(packCard).join("")}</div>`;
                        }).join("");
                }
                return `<div class="topic-group-label">${group.icon} ${group.name}${group.sub ? ` <span class="topic-group-sub">${group.sub}</span>` : ""}</div>
                    <div class="topic-packs">${packs.map(packCard).join("")}</div>`;
            }).join("") || `<div style="color:#777;font-size:0.9rem">No packs match “${escHtml(topicQuery)}”.</div>`;
        root.querySelectorAll(".topic-add").forEach((btn) =>
            btn.addEventListener("click", () => addTopicWords(btn)));
        root.querySelectorAll("[data-browse]").forEach((btn) =>
            btn.addEventListener("click", () => openPackBrowser(btn.dataset.browse)));
        root.querySelectorAll("[data-edit-pack]").forEach((btn) =>
            btn.addEventListener("click", () => openPackEditor(packById(btn.dataset.editPack))));
        root.querySelectorAll("[data-export-pack]").forEach((btn) =>
            btn.addEventListener("click", () => {
                const pack = packById(btn.dataset.exportPack);
                if (!pack) return;
                const base = pack.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "word-pack";
                downloadText(`${base}.json`, packToJsonText(pack), "application/json");
                downloadText(`${base}.txt`, packToWordListText(pack));
            }));
        root.querySelectorAll("[data-share-pack]").forEach((btn) =>
            btn.addEventListener("click", async () => {
                const pack = packById(btn.dataset.sharePack);
                if (!pack?.dbId) return;
                try { await setPackShared(pack.dbId, !pack.isShared); await reloadCommunity(); }
                catch (err) { const m = root.querySelector("#topicMsg"); if (m) m.textContent = `Could not change sharing: ${err.message || err}`; }
            }));
        root.querySelectorAll("[data-delete-pack]").forEach((btn) =>
            btn.addEventListener("click", async () => {
                const pack = packById(btn.dataset.deletePack);
                if (!pack || !globalThis.confirm(`Delete list “${pack.name}”? Words already added stay in My Words.`)) return;
                try {
                    if (pack.dbId) { await deleteCommunityPack(pack.dbId); await reloadCommunity(); }
                    else { deleteCustomPack(user?.id, pack.id); drawMigration(); drawTopicGrid(); }
                } catch (err) {
                    const m = root.querySelector("#topicMsg");
                    if (m) m.textContent = `Delete failed: ${err.message || err}`;
                }
            }));
        refreshHeaderCounts();
    }

    async function addEntries(pack, entries, btn) {
        const msg = root.querySelector("#topicMsg");
        if (!entries.length) return 0;
        if (btn) { btn.disabled = true; btn.textContent = "Adding…"; }
        let added = 0;
        let needsEdit = 0;
        try {
            // Custom entries may lack Chinese/example: fill them with the
            // existing fast lookup (3 at a time) before saving, and keep
            // the filled values in the local pack for next time.
            const enriched = new Array(entries.length);
            let cursor = 0;
            const worker = async () => {
                while (cursor < entries.length) {
                    const i = cursor++;
                    const [word, zh, example] = entries[i];
                    // Curated Chinese/example win only when clean; garbage
                    // drops out so lookup fills it. Clean curated values
                    // also steer lookup to the same sense, so the English
                    // definition/POS teach what the Chinese/example teach.
                    const curatedZh = cleanChinese(zh, word);
                    const curatedExample = cleanExample(example);
                    let fill = { chineseDefinition: curatedZh, exampleSentence: curatedExample };
                    // Always look up: curated packs carry Chinese + example
                    // only, so English meaning/IPA/POS/audio come from the
                    // lookup. Clean curated Chinese/example win.
                    {
                        if (msg) msg.textContent = `Looking up meanings… ${i + 1}/${entries.length}`;
                        try {
                            const hit = await lookupWord(word, { preferredChinese: curatedZh, preferredExample: curatedExample });
                            fill = {
                                chineseDefinition: curatedZh || hit.chinese_definition || null,
                                exampleSentence: curatedExample || hit.example_sentence || null,
                                englishDefinition: hit.english_definition || null,
                                partOfSpeech: hit.part_of_speech || null,
                                ipa: hit.ipa || null,
                                audioUrlUS: hit.audio_url_us || null,
                                audioUrlUK: hit.audio_url_uk || null,
                                synonyms: hit.synonyms || null,
                                antonyms: hit.antonyms || null,
                                wordForms: hit.word_forms || null,
                            };
                        } catch { /* add the bare word; learner can edit later */ }
                    }
                    if (!fill.chineseDefinition) needsEdit++;
                    enriched[i] = [word, fill.chineseDefinition || "", fill.exampleSentence || ""];
                    await addWord({ word, category: pack.id, ...fill });
                    topicExisting.add(word.toLowerCase()); added++;
                }
            };
            await Promise.all([worker(), worker(), worker()]);
            if (pack.custom && pack.dbId && pack.mine) {
                try { await enrichCommunityPack(pack, enriched); customPacks = await fetchCommunityPacks(user); } catch { /* meanings still saved on words */ }
            } else if (pack.custom && pack.local) {
                enrichCustomPackEntries(user?.id, pack.id, enriched);
            }
            daily.wordsAdded += added;
            const bonus = Math.max(0, daily.wordsAdded - settings.dailyNewWords);
            const leftToday = Math.max(0, settings.dailyNewWords - daily.wordsAdded);
            msg.innerHTML = `✓ Added ${added} ${escHtml(pack.name)} word${added === 1 ? "" : "s"}${bonus ? ` (+${bonus} bonus ⭐)` : ""} — ` +
                (leftToday > 0
                    ? `${leftToday} more to reach today's goal. Add more here, or <a href="#/learner/home">review in Today's Missions</a>.`
                    : `<a href="#/learner/home">Review them in Today's Missions →</a>`) +
                (needsEdit ? ` ${needsEdit} word${needsEdit === 1 ? "" : "s"} had no Chinese meaning found — edit in My Words.` : "");
            runAfterActivity({ sessionType: "add", wordsAdded: added })
                .then((r) => celebrateEvents(r.events)).catch(() => {});
        } catch (err) {
            msg.textContent = `Added ${added}, then stopped: ${err.message || err}`;
        }
        drawTopicGrid();
        return added;
    }

    async function addTopicWords(btn) {
        const pack = packById(btn.dataset.pack);
        if (!pack) return;
        const left = remainingEntries(pack, topicExisting);
        let n = addCountForToday({ addedToday: daily.wordsAdded, target: settings.dailyNewWords, remaining: left.length });
        if (n === 0) n = addCountForToday({ addedToday: daily.wordsAdded, target: settings.dailyNewWords, remaining: left.length, allowBonus: true });
        if (n) await addEntries(pack, left.slice(0, n), btn);
    }

    // Select-words mode: browse a pack, tick specific words, add selected.
    function openPackBrowser(packId) {
        const pack = packById(packId);
        if (!pack) return;
        document.querySelector(".pack-browser-overlay")?.remove();
        const overlay = document.createElement("div");
        overlay.className = "pack-browser-overlay";
        const rows = pack.words.map(([word, zh, example]) => {
            const owned = topicExisting.has(word.toLowerCase());
            return `<label class="pack-word${owned ? " owned" : ""}">
                <input type="checkbox" value="${escHtml(word)}" ${owned ? "checked disabled" : ""}>
                ${pronButtonsHtml(word, { single: true })}<span class="pack-word-main"><strong>${escHtml(word)}</strong> <span class="pack-word-zh">${escHtml(zh)}</span>
                <span class="pack-word-ex">${escHtml(example)}</span></span>
                ${owned ? '<span class="topic-badge">✓ added</span>' : ""}
            </label>`;
        }).join("");
        overlay.innerHTML = `<div class="pack-browser" role="dialog" aria-label="Pick words from ${escHtml(pack.name)}">
            <div class="pack-browser-head">
                <div><strong>${pack.icon} ${escHtml(pack.name)}</strong> <span class="topic-badge">${escHtml(pack.level || "")}</span>
                <div class="topic-source">${escHtml(pack.source || "")} · tick the words you want</div></div>
                <button class="btn pack-browser-close" aria-label="Close">✕</button>
            </div>
            <div class="pack-browser-tools">
                <button class="btn" data-sel="all">Select all new</button>
                <button class="btn" data-sel="none">Clear</button>
                <button class="btn" data-sel="today">Today's ${settings.dailyNewWords}</button>
            </div>
            <div class="pack-word-list">${rows}</div>
            <button class="btn btn-primary pack-browser-add" disabled>Add selected</button>
        </div>`;
        document.body.appendChild(overlay);
        bindPronButtons(overlay);
        const boxes = [...overlay.querySelectorAll('input[type="checkbox"]:not(:disabled)')];
        const addBtn = overlay.querySelector(".pack-browser-add");
        const sync = () => {
            const n = boxes.filter((b) => b.checked).length;
            const need = Math.max(0, settings.dailyNewWords - daily.wordsAdded);
            const bonus = Math.max(0, n - need);
            addBtn.disabled = n === 0;
            addBtn.textContent = n === 0 ? "Add selected"
                : `Add ${n} selected${bonus ? ` (${bonus} bonus ⭐)` : ""}`;
        };
        boxes.forEach((b) => b.addEventListener("change", sync));
        overlay.querySelectorAll("[data-sel]").forEach((b) => b.addEventListener("click", () => {
            const mode = b.dataset.sel;
            boxes.forEach((box, i) => { box.checked = mode === "all" || (mode === "today" && i < Math.max(1, settings.dailyNewWords - daily.wordsAdded)); });
            sync();
        }));
        const close = () => overlay.remove();
        overlay.querySelector(".pack-browser-close").addEventListener("click", close);
        overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
        addBtn.addEventListener("click", async () => {
            const chosen = new Set(boxes.filter((b) => b.checked).map((b) => b.value.toLowerCase()));
            const entries = remainingEntries(pack, topicExisting).filter(([w]) => chosen.has(w.toLowerCase()));
            close();
            await addEntries(pack, entries, null);
        });
        sync();
    }

    // Create / edit / import a custom pack. Paste a word list or pack
    // JSON, or import a .txt/.csv/.json file. AI helper copies a prompt
    // that makes any AI chat return importable pack JSON.
    function openPackEditor(existing = null) {
        document.querySelector(".pack-editor-overlay")?.remove();
        const overlay = document.createElement("div");
        overlay.className = "pack-browser-overlay pack-editor-overlay";
        overlay.innerHTML = `<div class="pack-browser pack-editor" role="dialog" aria-label="${existing ? "Edit" : "Create"} custom word pack">
            <div class="pack-browser-head">
                <div><strong>${existing ? "✏️ Edit pack" : "➕ Create / import pack"}</strong>
                <div class="topic-source">Saved in the database as ${escHtml(ownerName)}'s list and shared with everyone unless you untick sharing below.</div></div>
                <button class="btn pack-browser-close" aria-label="Close">✕</button>
            </div>
            <div class="pack-editor-grid">
                <label>Pack name<input id="cpName" type="text" maxlength="60" placeholder="e.g. School Science Words" value="${escHtml(existing?.name || "")}"></label>
                <label>Icon<input id="cpIcon" type="text" maxlength="8" value="${escHtml(existing?.icon || "⭐")}"></label>
                <label>Chinese subtitle<input id="cpZh" type="text" maxlength="40" placeholder="我的词包" value="${escHtml(existing?.zh || "")}"></label>
                <label>Level<input id="cpLevel" type="text" maxlength="40" placeholder="Custom / Grade 7 / IELTS" value="${escHtml(existing?.level || "Custom")}"></label>
            </div>
            <label class="pack-editor-words">Words — one per line, or comma list. Chinese + example optional (looked up on add):
                <textarea id="cpWords" rows="9" placeholder="apple, 苹果, An apple a day…&#10;banana&#10;orange, pear, grape">${escHtml(existing ? packToWordListText(existing) : "")}</textarea>
            </label>
            <div class="pack-editor-tools">
                <label class="btn pack-editor-file">📂 Import .txt / .csv / .json<input id="cpFile" type="file" accept=".txt,.csv,.json,text/plain,text/csv,application/json" hidden></label>
                <button class="btn" id="cpTemplate">⬇ Template</button>
                <span id="cpCount" class="topic-source"></span>
            </div>
            <div class="pack-editor-ai">
                <strong>🤖 Ask AI for a topic pack</strong>
                <div class="pack-editor-ai-row">
                    <input id="cpTopic" type="text" placeholder="Topic, e.g. ocean animals">
                    <input id="cpAiLevel" type="text" placeholder="Level" value="${settings.dailyNewWords > 10 ? "Middle School (Grade 7)" : settings.dailyNewWords <= 6 ? "Elementary School" : "Daily Life & Adult / IELTS"}">
                    <input id="cpAiCount" type="number" min="5" max="${MAX_CUSTOM_PACK_WORDS}" value="${settings.dailyNewWords * 2}">
                    <button class="btn" id="cpCopyPrompt">Copy AI prompt</button>
                </div>
                <span class="topic-source">Paste the prompt into any AI chat, then paste its JSON reply into the words box above (or import the file).</span>
            </div>
            <label class="pack-editor-share"><input id="cpShared" type="checkbox" ${existing?.isShared === false ? "" : "checked"}> 👥 Share with everyone (Community Lists)</label>
            <div id="cpMsg" role="status" aria-live="polite"></div>
            <button class="btn btn-primary pack-browser-add" id="cpSave">${existing ? "Save pack" : "Create pack"}</button>
        </div>`;
        document.body.appendChild(overlay);
        const $ = (id) => overlay.querySelector(id);
        const close = () => overlay.remove();
        overlay.querySelector(".pack-browser-close").addEventListener("click", close);
        overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
        const preview = () => {
            const { pack, words, errors } = parsePackText($("#cpWords").value);
            $("#cpCount").textContent = words.length
                ? `${words.length} word${words.length === 1 ? "" : "s"} ready${pack ? ` · JSON pack “${pack.name}”` : ""}${errors.length ? ` · ${errors[0]}` : ""}`
                : (errors[0] || "");
            return { pack, words, errors };
        };
        $("#cpWords").addEventListener("input", preview);
        preview();
        $("#cpFile").addEventListener("change", async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const text = await file.text();
            $("#cpWords").value = text;
            const { pack } = preview();
            if (pack) {
                $("#cpName").value = pack.name; $("#cpIcon").value = pack.icon;
                $("#cpZh").value = pack.zh; $("#cpLevel").value = pack.level;
            } else if (!$("#cpName").value) {
                $("#cpName").value = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
            }
            preview();
        });
        $("#cpTemplate").addEventListener("click", () =>
            downloadText("word-pack-template.txt", PACK_TEMPLATE_TEXT + "\n\n--- JSON version ---\n" + PACK_TEMPLATE_JSON));
        $("#cpCopyPrompt").addEventListener("click", async () => {
            const prompt = aiPackPrompt({
                topic: $("#cpTopic").value.trim() || "my topic",
                level: $("#cpAiLevel").value.trim() || "Grade 7",
                count: Math.min(MAX_CUSTOM_PACK_WORDS, Math.max(5, Number($("#cpAiCount").value) || 30)),
            });
            try {
                await navigator.clipboard.writeText(prompt);
                $("#cpMsg").textContent = "✓ AI prompt copied — paste it into any AI chat, then paste the JSON reply above.";
            } catch {
                $("#cpWords").value = prompt;
                $("#cpMsg").textContent = "Clipboard unavailable — the AI prompt is in the words box; copy it from there.";
            }
        });
        $("#cpSave").addEventListener("click", async () => {
            const { pack: jsonPack, words, errors } = preview();
            const name = $("#cpName").value.trim() || jsonPack?.name || "";
            if (!name) { $("#cpMsg").textContent = "Give the pack a name first."; return; }
            if (!words.length) { $("#cpMsg").textContent = errors[0] || "Add at least one English word."; return; }
            const fields = {
                name,
                icon: $("#cpIcon").value.trim() || jsonPack?.icon || "⭐",
                zh: $("#cpZh").value.trim() || jsonPack?.zh || "我的词包",
                level: $("#cpLevel").value.trim() || jsonPack?.level || "Custom",
                words,
                isShared: $("#cpShared").checked,
            };
            let savedNote;
            try {
                await saveCommunityPack(user, ownerName, fields, existing?.dbId || null);
                if (existing?.local) deleteCustomPack(user?.id, existing.id);
                await reloadCommunity();
                savedNote = `✓ Saved “${name}” (${words.length} words) ${fields.isShared ? `— shared as ${ownerName}'s list` : "— private to you"}.`;
            } catch (err) {
                // Database not set up yet / offline: keep it locally; the
                // migration banner uploads it once the SQL has run.
                try { upsertCustomPack(user?.id, fields, existing?.local ? existing.id : null); }
                catch (e2) { $("#cpMsg").textContent = `Could not save: ${e2.message || e2}`; return; }
                savedNote = `✓ Saved “${name}” on this device — database not reachable yet (${err.message || err}). It will upload on a later visit.`;
                drawMigration();
            }
            topicFilter = "community";
            close();
            drawTopicGrid();
            const msg = root.querySelector("#topicMsg");
            if (msg) msg.textContent = savedNote;
        });
        $("#cpName").focus();
    }


    // Turn words already in this account (e.g. a parent bulk-added
    // 1,000 words) into a shared Community list.
    async function openFromMyWords() {
        document.querySelector(".pack-from-words-overlay")?.remove();
        const overlay = document.createElement("div");
        overlay.className = "pack-browser-overlay pack-from-words-overlay";
        overlay.innerHTML = `<div class="pack-browser pack-editor" role="dialog" aria-label="Create list from my words">
            <div class="pack-browser-head"><div><strong>📝 Create list from my words</strong>
            <div class="topic-source">Words already in your account become a shared list named ${escHtml(ownerName)}'s list. Your words/plants do not change.</div></div>
            <button class="btn pack-browser-close" aria-label="Close">✕</button></div>
            <label>Which words?
                <select id="fwScope">
                    <option value="all">All my words</option>
                    <option value="7">Added in the last 7 days</option>
                    <option value="30">Added in the last 30 days</option>
                </select></label>
            <label>Or one category (optional)<select id="fwCategory"><option value="">— any category —</option></select></label>
            <label>List name<input id="fwName" type="text" maxlength="80" value="${escHtml(ownerName)}'s list"></label>
            <label class="pack-editor-share"><input id="fwShared" type="checkbox" checked> 👥 Share with everyone</label>
            <div id="fwMsg" role="status" aria-live="polite">Loading your words…</div>
            <button class="btn btn-primary pack-browser-add" id="fwCreate" disabled>Create shared list</button>
        </div>`;
        document.body.appendChild(overlay);
        const $ = (id) => overlay.querySelector(id);
        const close = () => overlay.remove();
        overlay.querySelector(".pack-browser-close").addEventListener("click", close);
        overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
        let rows = [];
        try {
            rows = await fetchAllRows(supabase.from("words")
                .select("word,chinese_definition,example_sentence,category,created_at")
                .eq("user_id", user.id).is("deleted_at", null)
                .order("created_at", { ascending: true }).order("id", { ascending: true }));
        } catch (err) { $("#fwMsg").textContent = `Could not load words: ${err.message || err}`; return; }
        const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
        $("#fwCategory").innerHTML = `<option value="">— any category —</option>` +
            cats.map((c) => `<option value="${escHtml(c)}">${escHtml(c)} (${rows.filter((r) => r.category === c).length})</option>`).join("");
        const selected = () => {
            const days = Number($("#fwScope").value) || 0;
            const since = days ? Date.now() - days * 86400000 : 0;
            const cat = $("#fwCategory").value;
            return rows.filter((r) => (!since || new Date(r.created_at).getTime() >= since) && (!cat || r.category === cat));
        };
        const sync = () => {
            const n = selected().length;
            $("#fwMsg").textContent = n
                ? `${n} word${n === 1 ? "" : "s"} selected${n > MAX_DB_PACK_WORDS ? ` — first ${MAX_DB_PACK_WORDS} go in this list` : ""}.`
                : "No words match — try All my words.";
            $("#fwCreate").disabled = n === 0;
        };
        $("#fwScope").addEventListener("change", sync);
        $("#fwCategory").addEventListener("change", sync);
        sync();
        $("#fwCreate").addEventListener("click", async () => {
            const words = selected().slice(0, MAX_DB_PACK_WORDS)
                .map((r) => [r.word, r.chinese_definition || "", r.example_sentence || ""]);
            $("#fwCreate").disabled = true; $("#fwCreate").textContent = "Creating…";
            try {
                const pack = await saveCommunityPack(user, ownerName, {
                    name: $("#fwName").value.trim() || `${ownerName}'s list`,
                    icon: "📝", zh: "共享词单", level: "Custom", words,
                    isShared: $("#fwShared").checked,
                });
                topicFilter = "community";
                close();
                await reloadCommunity();
                const msg = root.querySelector("#topicMsg");
                if (msg) msg.textContent = `✓ Created “${pack.name}” with ${pack.words.length} words${pack.isShared ? " — shared with everyone" : ""}.`;
            } catch (err) {
                $("#fwCreate").disabled = false; $("#fwCreate").textContent = "Create shared list";
                $("#fwMsg").textContent = `Could not create list (is the one-time SQL setup run?): ${err.message || err}`;
            }
        });
    }

    drawMigration();
    drawTopicGrid();
    // Silent background auto-migration (local packs + bulk-added words).
    autoMigrate(user, ownerName).then((done) => { if (done) reloadCommunity(); }).catch(() => {});
    return { getExisting: () => topicExisting };
}
