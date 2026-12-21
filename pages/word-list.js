import {
    getWordsWithSRS,
    getTrashedWords,
    deleteWord,
    restoreWord,
    permanentlyDeleteWord,
    addWord,
    updateWord,
    getLearnerSettings,
    getDailyProgress,
    getTodayWordStatus,
} from "../js/db.js";
import { getCurrentUser } from "../js/auth.js";
import { renderLibraryPrompt } from "../js/lib/library-ui.js";
import { srsLabel, srsBadgeClass } from "../js/lib/srs.js";
import { runAfterActivity } from "../js/lib/awards.js";
import { celebrateEvents } from "../js/lib/celebrate.js";
import { lookupWord, prefetchLookup, speakWord, playPronunciation, pronButtonsHtml, bindPronButtons, ldoceUrl } from "../js/lib/lookup.js";
import { cleanExample, sanitizeChinese } from "../js/lib/sense.js";
import { showLoading } from "../js/lib/loading.js";

const PARTS_OF_SPEECH = [
    "noun",
    "verb",
    "adjective",
    "adverb",
    "pronoun",
    "preposition",
    "conjunction",
    "interjection",
];

export async function render(container) {
    container.innerHTML = `
        <div class="mw-page">
            <div class="mw-toolbar">
                <div class="mw-row mw-row-title">
                    <h2 class="mw-title">My Words</h2>
                    <span id="wordCount" class="mw-count"></span>
                    <span class="mw-spacer"></span>
                    <span id="libraryPromptTop" class="mw-library-slot"></span>
                    <button id="openDrawerBtn" class="btn btn-primary mw-add-btn">+ Add Word</button>
                </div>
                <div class="mw-row">
                    <input type="search" id="searchInput" class="mw-search" placeholder="Search word, meaning, or 中文…">
                    <span class="view-toggle" role="tablist" aria-label="Word scope">
                        <button id="scopeToday" type="button">📅 Today</button>
                        <button id="scopeAll" type="button">All dates</button>
                    </span>
                    <span class="view-toggle" role="tablist" aria-label="View mode">
                        <button id="viewCards" type="button">🃏 Cards</button>
                        <button id="viewTable" type="button">☰ List</button>
                    </span>
                </div>
                <div class="mw-row mw-row-filters">
                    <label class="mw-filter">Sort
                        <select id="sortSelect" aria-label="Sort words">
                            <option value="date">Newest first</option>
                            <option value="alpha">A–Z</option>
                            <option value="level">By level</option>
                        </select>
                    </label>
                    <button id="calPickerBtn" class="btn btn-secondary btn-sm mw-date-btn" title="Show words added on one date">📅 Pick a date</button>
                    <label class="mw-filter">Level
                        <select id="levelFilter" aria-label="Filter by level"><option value="">All levels</option>${[0,1,2,3,4,5].map((l)=>`<option value="${l}">Level ${l}</option>`).join("")}</select>
                    </label>
                    <label class="mw-filter">Category
                        <select id="catFilter" aria-label="Filter by category"><option value="">All categories</option></select>
                    </label>
                </div>
            </div>
            <div id="dateFilterChip" style="display:none;align-items:center;gap:0.5rem;margin-bottom:0.5rem;padding:0.35rem 0.75rem;background:#e8f0fe;border-radius:20px;font-size:0.82rem;color:#1a56db">
                <span id="dateFilterLabel">📅</span>
                <button id="clearDateFilter" style="background:none;border:none;cursor:pointer;font-size:1.1rem;line-height:1;color:#1a56db;padding:0;margin-left:auto">×</button>
            </div>
            <div id="calendarPicker" style="display:none;background:#fff;border:1px solid #dee2e6;border-radius:8px;padding:0.75rem;margin-bottom:0.75rem;box-shadow:0 2px 8px rgba(0,0,0,.08)">
                <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.5rem">
                    <button id="calPickPrev" class="btn btn-secondary btn-sm">←</button>
                    <span id="calPickTitle" style="flex:1;text-align:center;font-weight:600;font-size:0.88rem"></span>
                    <button id="calPickNext" class="btn btn-secondary btn-sm">→</button>
                </div>
                <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:1px;text-align:center;margin-bottom:3px">
                    ${["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => `<div style="font-size:0.65rem;color:#aaa;padding:2px 0">${d}</div>`).join("")}
                </div>
                <div id="calPickGrid" style="display:grid;grid-template-columns:repeat(7,1fr);gap:2px"></div>
            </div>
            <div id="wordList"></div>
            <p class="mw-attribution">🔊 Pronunciation recordings: <a href="https://en.wiktionary.org/" target="_blank" rel="noopener noreferrer">Wiktionary / Wikimedia Commons</a> (CC BY / CC BY-SA — author &amp; license in each button's tooltip); Google audio / device voice as fallback.</p>

            <div id="trashSection" style="display:none;margin-top:1.5rem;border-top:1px solid #eee;padding-top:0.75rem">
                <button id="trashToggle" style="background:none;border:none;color:#888;font-size:0.85rem;cursor:pointer;padding:0;display:flex;align-items:center;gap:0.35rem">
                    <span id="trashLabel">🗑 Trash (0)</span>
                    <span id="trashChevron" style="font-size:0.7rem">▶</span>
                </button>
                <div id="trashList" style="display:none;margin-top:0.5rem"></div>
            </div>
        </div>

        <div id="drawerOverlay" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:100"></div>
        <div id="addDrawer" style="display:none;position:fixed;top:0;right:0;bottom:0;width:min(400px,100vw);background:#fff;box-shadow:-4px 0 24px rgba(0,0,0,.15);z-index:101;overflow-y:auto;padding:1.25rem 1.25rem 2.5rem">
            <div style="display:flex;align-items:center;margin-bottom:1.25rem">
                <h3 id="drawerTitle" style="margin:0;flex:1;font-size:1.1rem">Add Word</h3>
                <button id="closeDrawerBtn" style="background:none;border:none;font-size:1.75rem;line-height:1;cursor:pointer;padding:0 0 0 1rem;color:#666">×</button>
            </div>
            <div id="drawerLibraryPrompt" style="margin-bottom:1rem"></div>

            <div style="display:flex;gap:0.5rem;margin-bottom:0.5rem">
                <input type="text" id="drawerWordInput" autocomplete="off" style="flex:1;text-transform:lowercase;font-size:1rem" placeholder="Word">
                <button id="drawerLookupBtn" class="btn btn-secondary" style="white-space:nowrap">Look Up</button>
            </div>
            <div id="drawerStatus" style="display:none;font-size:0.82rem;color:#666;margin-bottom:0.75rem"></div>
            <div id="drawerSuggestions" style="display:none;flex-wrap:wrap;gap:6px;margin-bottom:0.75rem"></div>

            <div id="drawerDetails" style="display:none">
                <div id="drawerPronPanel" style="display:none;margin-bottom:0.75rem">
                    <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
                        <button id="drawerPronUS" class="pron-chip pron-chip-us" style="display:none">🔊 US</button>
                        <button id="drawerPronUK" class="pron-chip pron-chip-uk" style="display:none">🔊 UK</button>
                        <a id="drawerLdoce" class="pron-source" href="#" target="_blank" rel="noopener noreferrer" style="display:none">Longman ↗</a>
                    </div>
                </div>
                <div id="drawerFormsRow" style="display:none;margin-bottom:0.5rem">
                    <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:4px">Forms</label>
                    <div id="drawerFormsChips" style="display:flex;flex-wrap:wrap;gap:4px"></div>
                </div>
                <div style="margin-bottom:0.5rem">
                    <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Part of speech <span style="color:#dc3545">*</span></label>
                    <select id="drawerPos" style="font-size:0.9rem;width:100%">
                        <option value="">—</option>
                        ${PARTS_OF_SPEECH.map((p) => `<option value="${p}">${p}</option>`).join("")}
                    </select>
                </div>
                <div style="margin-bottom:0.5rem">
                    <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Definitions <span style="color:#dc3545">*</span> <span style="font-weight:400;color:#aaa">(one per line)</span></label>
                    <textarea id="drawerEngDef" rows="3" style="font-size:0.9rem;width:100%;resize:vertical"></textarea>
                </div>
                <div style="margin-bottom:0.75rem">
                    <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Chinese <span style="color:#dc3545">*</span> <span style="font-weight:400;color:#aaa">(Chinese characters only)</span></label>
                    <textarea id="drawerChiDef" rows="2" lang="zh" style="font-size:0.9rem;width:100%;resize:vertical"></textarea>
                </div>

                <button id="drawerMoreBtn" style="background:none;border:none;color:#007bff;font-size:0.82rem;padding:0 0 0.6rem;cursor:pointer;text-decoration:underline;display:block">More details ▾</button>
                <div id="drawerMoreSection" style="display:none">
                    <div style="margin-bottom:0.5rem">
                        <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">IPA</label>
                        <input type="text" id="drawerIpa" style="font-size:0.9rem;width:100%">
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;margin-bottom:0.5rem">
                        <div>
                            <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Synonyms</label>
                            <textarea id="drawerSynonyms" rows="2" style="font-size:0.85rem;width:100%;resize:vertical" placeholder="comma separated"></textarea>
                        </div>
                        <div>
                            <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Antonyms</label>
                            <textarea id="drawerAntonyms" rows="2" style="font-size:0.85rem;width:100%;resize:vertical" placeholder="comma separated"></textarea>
                        </div>
                    </div>
                    <div style="margin-bottom:0.5rem">
                        <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Example</label>
                        <textarea id="drawerExample" rows="2" style="font-size:0.9rem;width:100%;resize:vertical"></textarea>
                    </div>
                    <div style="margin-bottom:0.75rem">
                        <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Quotes <span style="font-weight:400;color:#aaa">(one per line)</span></label>
                        <textarea id="drawerQuotes" rows="3" style="font-size:0.82rem;width:100%;resize:vertical" placeholder="quote text — source"></textarea>
                    </div>
                </div>

                <div id="drawerError"   style="display:none;color:#dc3545;font-size:0.82rem;margin-bottom:0.5rem"></div>
                <div id="drawerSuccess" style="display:none;color:#28a745;font-size:0.82rem;margin-bottom:0.5rem"></div>
                <button id="drawerSaveBtn" class="btn btn-primary btn-block">Save</button>
            </div>
        </div>`;

    showLoading(document.getElementById("wordList"), { label: "Loading your words…", variant: "list", onRetry: () => render(container) });
    let allWords = await getWordsWithSRS();
    const [learnerUser, learnerSettings] = await Promise.all([getCurrentUser(), getLearnerSettings()]).catch(() => [null, { dailyNewWords: 15 }]);
    let learnerDaily = await getDailyProgress(learnerUser?.id, learnerSettings).catch(() => ({ wordsAdded: 0 }));

    // Friendly Library prompts: top of My Words + inside the Add drawer.
    // Recommended pack follows the learner's target (primary/daily/Grade 7).
    function refreshLibraryPrompts() {
        const existing = new Set(allWords.map((w) => String(w.word).toLowerCase()));
        const opts = { user: learnerUser, settings: learnerSettings, daily: learnerDaily, existing };
        renderLibraryPrompt(document.getElementById("libraryPromptTop"), { ...opts, button: true }).catch(() => {});
        renderLibraryPrompt(document.getElementById("drawerLibraryPrompt"), { ...opts, compact: true }).catch(() => {});
    }
    refreshLibraryPrompts();
    let currentSort = "date";
    let scope = sessionStorage.getItem("wordScope") === "today" ? "today" : "all";
    sessionStorage.removeItem("wordScope");
    let viewMode = scope === "today" ? "table" : "cards";
    let tablePage = 0;
    const PAGE_SIZE = 50;
    let todayStatus = new Map();
    getTodayWordStatus().then((m) => { todayStatus = m; if (scope === "today") redraw(); }).catch(() => {});
    let editingWordId = null;
    let lookupResult = null; // null | 'found' | 'not_found'
    let audioUrlUK = null;
    let audioUrlUS = null;
    let currentWordForms = null;
    let lookupSerial = 0;
    let lastLookupWord = null; // word the current drawer fields belong to
    let drawerDirty = false;
    const editedFields = new Set();

    // Date filter passed from Home calendar via sessionStorage
    let dateFilter = sessionStorage.getItem("wordDateFilter") || null;
    sessionStorage.removeItem("wordDateFilter");

    const _now = new Date();
    const todayStr = localYMD(_now);
    const yesterdayStr = localYMD(new Date(_now.getFullYear(), _now.getMonth(), _now.getDate() - 1));
    const expandedDates = new Set([todayStr, yesterdayStr]);
    if (dateFilter) expandedDates.add(dateFilter);
    let dateGroups = new Map();

    // Show date filter chip if navigated here from calendar
    function updateDateChip() {
        const chip = document.getElementById("dateFilterChip");
        if (dateFilter) {
            document.getElementById("dateFilterLabel").textContent = `📅 ${formatDate(dateFilter)}`;
            chip.style.display = "flex";
        } else {
            chip.style.display = "none";
        }
        redraw();
    }

    // Open the add drawer if Home's "+ Add Word" button triggered navigation
    if (sessionStorage.getItem("openAddDrawer")) {
        sessionStorage.removeItem("openAddDrawer");
        // defer until DOM is ready (render hasn't returned yet)
        setTimeout(() => openDrawerForAdd(), 0);
    }

    // ── List rendering ─────────────────────────────────────────────────────────

    function filteredWords() {
        const q = document.getElementById("searchInput").value.trim().toLowerCase();
        let words = allWords.filter(
            (w) =>
                !q ||
                w.word.toLowerCase().includes(q) ||
                (w.english_definition || "").toLowerCase().includes(q) ||
                (w.chinese_definition || "").includes(q) ||
                (w.synonyms || "").toLowerCase().includes(q),
        );
        if (dateFilter) {
            words = words.filter((w) => w.created_at && localYMD(new Date(w.created_at)) === dateFilter);
        }
        if (scope === "today") {
            words = words.filter((w) => w.created_at && localYMD(new Date(w.created_at)) === todayStr);
        }
        const lf = document.getElementById("levelFilter")?.value;
        if (lf !== "" && lf != null) words = words.filter((w) => (w.review_level ?? 0) === Number(lf));
        const cf = document.getElementById("catFilter")?.value;
        if (cf) words = words.filter((w) => (w.category || "general") === cf);
        return words;
    }

    const cardOpts = (w) => ({ status: todayStatus.get(w.id), isToday: scope === "today" });

    function redraw() {
        const words = filteredWords();
        const list = document.getElementById("wordList");
        if (!list) return;
        bindPronButtons(list); // sole .play-btn handler (cards + table); idempotent

        const countEl = document.getElementById("wordCount");
        if (countEl) {
            const total = allWords.length;
            const noun = total === 1 ? "word" : "words";
            countEl.textContent = words.length === total ? `${total} ${noun}` : `${words.length} of ${total} ${noun}`;
        }

        if (words.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <span class="empty-icon">📭</span>
                    <h3>No words found</h3>
                    <p>Try a different search, or click <strong>+ Add Word</strong>.</p>
                </div>`;
            return;
        }

        syncViewToggles();
        if (viewMode === "table") {
            const sorted = [...words].sort((a, b) =>
                currentSort === "alpha" ? a.word.localeCompare(b.word)
                : currentSort === "level" ? (b.review_level || 0) - (a.review_level || 0)
                : String(b.created_at || "").localeCompare(String(a.created_at || "")));
            const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
            tablePage = Math.min(tablePage, pages - 1);
            const pageWords = sorted.slice(tablePage * PAGE_SIZE, (tablePage + 1) * PAGE_SIZE);
            const st = (w, type, icon) => {
                const m = todayStatus.get(w.id)?.[type];
                if (!m) return `<span title="${type}: not yet today" style="opacity:.35">${icon} –</span>`;
                return `<span title="${type}: ${m.correct}/${m.tries} correct today">${icon} ${m.correct ? "✓" : "✗"}${m.tries > 1 ? `×${m.tries}` : ""}</span>`;
            };
            list.innerHTML = `
            <div class="all-words-wrap mw-list-wrap"><table class="all-words-table mw-list-table">
                <thead><tr><th>Word</th><th>Pronounce</th><th>中文</th><th>Level</th><th>Category</th><th>Added</th>${scope === "today" ? "<th>Today: 💧 review · 📖 meaning · ✏️ spelling</th>" : ""}<th></th></tr></thead>
                <tbody>${pageWords.map((w) => `<tr>
                    <td><strong>${esc(w.word)}</strong>${w.ipa ? `<div style="color:#888;font-size:.78rem">${esc(String(w.ipa).split("$")[0])}</div>` : ""}</td>
                    <td class="mw-list-pron">${pronButtonsHtml(w, { hideCredit: true })}</td>
                    <td>${esc(w.chinese_definition || "")}</td>
                    <td><span class="srs-badge ${srsBadgeClass(w.review_level ?? 0)}">${srsLabel(w.review_level ?? 0)}</span></td>
                    <td>${esc(w.category || "general")}</td>
                    <td>${w.created_at ? esc(localYMD(new Date(w.created_at))) : ""}</td>
                    ${scope === "today" ? `<td style="white-space:nowrap">${st(w, "review", "💧")} ${st(w, "meaning", "📖")} ${st(w, "spelling", "✏️")}</td>` : ""}
                    <td class="mw-list-actions"><button class="edit-btn" data-id="${esc(w.id)}" title="Edit ${esc(w.word)}">✏️</button><button class="delete-btn" data-id="${esc(w.id)}" data-word="${esc(w.word)}" title="Delete ${esc(w.word)}">🗑</button></td>
                </tr>`).join("")}</tbody></table></div>
            <div style="display:flex;gap:.5rem;align-items:center;justify-content:center;margin:.6rem 0">
                <button id="pagePrev" class="btn btn-secondary btn-sm" ${tablePage === 0 ? "disabled" : ""}>← Prev</button>
                <span style="font-size:.85rem;color:#666">Page ${tablePage + 1} / ${pages} · ${sorted.length} words</span>
                <button id="pageNext" class="btn btn-secondary btn-sm" ${tablePage >= pages - 1 ? "disabled" : ""}>Next →</button>
            </div>`;
            document.getElementById("pagePrev")?.addEventListener("click", () => { tablePage--; redraw(); });
            document.getElementById("pageNext")?.addEventListener("click", () => { tablePage++; redraw(); });
            bindPronButtons(list);
            return;
        }
        if (currentSort === "alpha") {
            const sorted = [...words].sort((a, b) => a.word.localeCompare(b.word));
            list.innerHTML = `<div class="mw-card-grid">${sorted.map((w) => wordCard(w, cardOpts(w))).join("")}</div>`;
        } else if (currentSort === "level") {
            const sorted = [...words].sort((a, b) => (b.review_level || 0) - (a.review_level || 0));
            list.innerHTML = `<div class="mw-card-grid">${sorted.map((w) => wordCard(w, cardOpts(w))).join("")}</div>`;
        } else {
            // Date sort: group by created_at date, newest first; lazy-expand
            dateGroups = new Map();
            for (const w of words) {
                const d = w.created_at ? localYMD(new Date(w.created_at)) : "unknown";
                if (!dateGroups.has(d)) dateGroups.set(d, []);
                dateGroups.get(d).push(w);
            }
            const sortedDates = [...dateGroups.keys()].sort((a, b) => b.localeCompare(a));
            const searching = !!document.getElementById("searchInput").value.trim();
            list.innerHTML = sortedDates
                .map((date) => {
                    // While searching, every matching group is open so hits
                    // are never hidden inside a collapsed date group.
                    const isExpanded = searching || expandedDates.has(date);
                    const count = dateGroups.get(date).length;
                    return `
                    <div class="date-group-header" data-date="${date}"
                         style="display:flex;align-items:center;justify-content:space-between;font-size:0.8rem;font-weight:600;color:#888;padding:0.6rem 0 0.3rem;border-top:1px solid #eee;margin-top:0.5rem;cursor:pointer;user-select:none">
                        <span>${formatDate(date)} <span style="font-weight:400">(${count})</span></span>
                        <span class="date-chevron" style="font-size:0.7rem">${isExpanded ? "▾" : "▸"}</span>
                    </div>
                    <div class="date-group-body" data-date="${date}" style="${isExpanded ? "" : "display:none"}">
                        ${isExpanded ? `<div class="mw-card-grid">${dateGroups.get(date).map((w) => wordCard(w, cardOpts(w))).join("")}</div>` : ""}
                    </div>`;
                })
                .join("");
        }
    }

    function syncViewToggles() {
        const set = (id, on) => document.getElementById(id)?.classList.toggle("active", on);
        set("scopeToday", scope === "today"); set("scopeAll", scope === "all");
        set("viewCards", viewMode === "cards"); set("viewTable", viewMode === "table");
        const cat = document.getElementById("catFilter");
        if (cat) {
            const cats = [...new Set(allWords.map((w) => w.category || "general"))].sort();
            const sig = cats.join("\u0001");
            if (cat.dataset.sig !== sig) {
                const keep = cat.value;
                cat.dataset.sig = sig;
                cat.innerHTML = `<option value="">All categories</option>` +
                    cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
                cat.value = cats.includes(keep) ? keep : "";
            }
        }
    }
    const setScope = (v) => { scope = v; tablePage = 0; redraw(); };
    document.getElementById("scopeToday").addEventListener("click", () => setScope("today"));
    document.getElementById("scopeAll").addEventListener("click", () => setScope("all"));
    document.getElementById("viewCards").addEventListener("click", () => { viewMode = "cards"; redraw(); });
    document.getElementById("viewTable").addEventListener("click", () => { viewMode = "table"; tablePage = 0; redraw(); });
    document.getElementById("levelFilter").addEventListener("change", () => { tablePage = 0; redraw(); });
    document.getElementById("catFilter").addEventListener("change", () => { tablePage = 0; redraw(); });

    // ── Sort select (one control; "Pick a date" is the calendar filter) ──
    document.getElementById("sortSelect").addEventListener("change", (e) => {
        currentSort = e.target.value;
        tablePage = 0;
        redraw();
    });

    // ── Calendar picker ───────────────────────────────────────────────────────
    let calPickYear = new Date().getFullYear();
    let calPickMonth = new Date().getMonth();

    function computeWordActivity() {
        const counts = {};
        for (const w of allWords) {
            const d = w.created_at ? localYMD(new Date(w.created_at)) : null;
            if (d) counts[d] = (counts[d] || 0) + 1;
        }
        return counts;
    }

    function renderCalPick() {
        document.getElementById("calPickTitle").textContent = new Date(calPickYear, calPickMonth, 1).toLocaleDateString(
            "en-US",
            { month: "long", year: "numeric" },
        );
        const activity = computeWordActivity();
        const today = localYMD(new Date());
        const daysInMonth = new Date(calPickYear, calPickMonth + 1, 0).getDate();
        const firstWeekday = new Date(calPickYear, calPickMonth, 1).getDay();
        const mm = String(calPickMonth + 1).padStart(2, "0");
        let html = "<div></div>".repeat(firstWeekday);
        for (let d = 1; d <= daysInMonth; d++) {
            const ds = `${calPickYear}-${mm}-${String(d).padStart(2, "0")}`;
            html += buildPickDay(ds, d, ds === today, ds === dateFilter, activity[ds] || 0);
        }
        document.getElementById("calPickGrid").innerHTML = html;
    }

    document.getElementById("calPickerBtn").addEventListener("click", (e) => {
        e.stopPropagation();
        const picker = document.getElementById("calendarPicker");
        const open = picker.style.display === "none";
        picker.style.display = open ? "block" : "none";
        if (open) renderCalPick();
    });

    document.getElementById("calendarPicker").addEventListener("click", (e) => {
        e.stopPropagation();
        const cell = e.target.closest("[data-date]");
        if (!cell) return;
        const ds = cell.dataset.date;
        const activity = computeWordActivity();
        if (!activity[ds]) return;
        dateFilter = dateFilter === ds ? null : ds;
        if (dateFilter) expandedDates.add(dateFilter);
        updateDateChip();
        renderCalPick();
        if (dateFilter) document.getElementById("calendarPicker").style.display = "none";
    });

    document.getElementById("calPickPrev").addEventListener("click", (e) => {
        e.stopPropagation();
        calPickMonth--;
        if (calPickMonth < 0) {
            calPickMonth = 11;
            calPickYear--;
        }
        renderCalPick();
    });

    document.getElementById("calPickNext").addEventListener("click", (e) => {
        e.stopPropagation();
        calPickMonth++;
        if (calPickMonth > 11) {
            calPickMonth = 0;
            calPickYear++;
        }
        renderCalPick();
    });

    // Close sort menu and calendar when clicking anywhere else
    document.addEventListener("click", () => {
        document.getElementById("calendarPicker")?.style &&
            (document.getElementById("calendarPicker").style.display = "none");
    });

    // ── Word list click handlers (extracted to keep complexity manageable) ──────

    function handleGroupToggle(e) {
        const groupHeader = e.target.closest(".date-group-header");
        if (!groupHeader) return false;
        const date = groupHeader.dataset.date;
        const body = document.querySelector(`.date-group-body[data-date="${date}"]`);
        const chevron = groupHeader.querySelector(".date-chevron");
        if (expandedDates.has(date)) {
            expandedDates.delete(date);
            body.innerHTML = "";
            body.style.display = "none";
            chevron.textContent = "▸";
        } else {
            expandedDates.add(date);
            body.innerHTML = `<div class="mw-card-grid">${(dateGroups.get(date) || []).map((w) => wordCard(w, cardOpts(w))).join("")}</div>`;
            body.style.display = "";
            chevron.textContent = "▾";
        }
        return true;
    }

    function handleMoreToggle(e) {
        const moreBtn = e.target.closest(".expand-more-btn");
        if (!moreBtn) return false;
        e.stopPropagation();
        const extra = document.getElementById("extra-" + moreBtn.dataset.id);
        if (!extra) return true;
        const open = extra.style.display !== "none";
        extra.style.display = open ? "none" : "block";
        moreBtn.textContent = open ? "More ▾" : "Less ▴";
        return true;
    }

    async function handleDeleteBtn(e) {
        const deleteBtn = e.target.closest(".delete-btn");
        if (!deleteBtn) return false;
        e.stopPropagation();
        const { id, word } = deleteBtn.dataset;
        if (!confirm(`Delete "${word}"? This cannot be undone.`)) return true;
        deleteBtn.textContent = "…";
        deleteBtn.disabled = true;
        await deleteWord(id);
        allWords = allWords.filter((w) => w.id !== id);
        redraw();
        return true;
    }

    function handleEditBtn(e) {
        const editBtn = e.target.closest(".edit-btn");
        if (!editBtn) return false;
        e.stopPropagation();
        const word = allWords.find((w) => w.id === editBtn.dataset.id);
        if (word) openDrawerForEdit(word);
        return true;
    }

    document.getElementById("wordList").addEventListener("click", async (e) => {
        if (handleGroupToggle(e)) return;
        if (e.target.closest(".play-btn")) return; // handled by bindPronButtons
        if (handleMoreToggle(e)) return;
        if (await handleDeleteBtn(e)) return;
        if (handleEditBtn(e)) return;
        // Cards always show their learning summary; "More ▾" toggles extras.
    });

    document.getElementById("searchInput").addEventListener("input", () => { tablePage = 0; redraw(); });
    document.getElementById("clearDateFilter").addEventListener("click", () => {
        dateFilter = null;
        updateDateChip();
    });
    updateDateChip();

    // ── Trash ─────────────────────────────────────────────────────────────────

    let trashedWords = [];
    let trashOpen = false;

    async function loadTrash() {
        trashedWords = await getTrashedWords();
        const section = document.getElementById("trashSection");
        document.getElementById("trashLabel").textContent = `🗑 Trash (${trashedWords.length})`;
        section.style.display = trashedWords.length > 0 ? "block" : "none";
        if (trashOpen) renderTrash();
    }

    function renderTrash() {
        document.getElementById("trashList").innerHTML =
            trashedWords
                .map(
                    (w) => `
            <div style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0;border-bottom:1px solid #f0f0f0">
                <span style="flex:1;font-size:0.9rem;color:#aaa;text-decoration:line-through">${esc(w.word)}</span>
                <button class="restore-btn btn btn-secondary btn-sm" data-id="${w.id}"
                        style="font-size:0.75rem;padding:2px 8px">Restore</button>
                <button class="perm-delete-btn btn btn-danger btn-sm" data-id="${w.id}" data-word="${esc(w.word)}"
                        style="font-size:0.75rem;padding:2px 8px">Delete forever</button>
            </div>`,
                )
                .join("") || '<p style="color:#aaa;font-size:0.85rem;margin:0.5rem 0">Trash is empty.</p>';
    }

    document.getElementById("trashToggle").addEventListener("click", () => {
        trashOpen = !trashOpen;
        document.getElementById("trashChevron").textContent = trashOpen ? "▼" : "▶";
        document.getElementById("trashList").style.display = trashOpen ? "block" : "none";
        if (trashOpen) renderTrash();
    });

    document.getElementById("trashList").addEventListener("click", async (e) => {
        const restoreBtn = e.target.closest(".restore-btn");
        const permBtn = e.target.closest(".perm-delete-btn");

        if (restoreBtn) {
            restoreBtn.disabled = true;
            restoreBtn.textContent = "…";
            await restoreWord(restoreBtn.dataset.id);
            allWords = await getWordsWithSRS();
            redraw();
            await loadTrash();
            return;
        }
        if (permBtn) {
            const { id, word } = permBtn.dataset;
            if (!confirm(`Permanently delete "${word}"? This cannot be undone.`)) return;
            permBtn.disabled = true;
            await permanentlyDeleteWord(id);
            await loadTrash();
        }
    });

    loadTrash();

    // ── Drawer ────────────────────────────────────────────────────────────────

    function openDrawer() {
        document.getElementById("addDrawer").style.display = "block";
        document.getElementById("drawerOverlay").style.display = "block";
        document.getElementById("drawerWordInput").focus();
    }

    function openDrawerForAdd() {
        editingWordId = null;
        document.getElementById("drawerLibraryPrompt").style.display = "block";
        resetDrawer();
        document.getElementById("drawerTitle").textContent = "Add Word";
        document.getElementById("drawerSaveBtn").textContent = "Save";
        openDrawer();
    }

    function openDrawerForEdit(word) {
        editingWordId = word.id;
        document.getElementById("drawerLibraryPrompt").style.display = "none";
        resetDrawer();
        document.getElementById("drawerTitle").textContent = "Edit Word";
        document.getElementById("drawerSaveBtn").textContent = "Update";
        document.getElementById("drawerWordInput").value = word.word;
        currentWordForms = word.word_forms ?? null;
        lastLookupWord = word.word;
        drawerFill({
            ipa: word.ipa,
            part_of_speech: word.part_of_speech,
            english_definition: word.english_definition,
            chinese_definition: word.chinese_definition,
            example_sentence: word.example_sentence,
            synonyms: word.synonyms,
            antonyms: word.antonyms,
            quotes: word.quotes,
            word_forms: word.word_forms,
        });

        // Restore saved audio URLs; parse usIpa$ukIpa for button labels (US first)
        audioUrlUS = word.audio_url_us ?? null;
        audioUrlUK = word.audio_url_uk ?? null;
        if (audioUrlUS || audioUrlUK) {
            const ipaParts = (word.ipa || "").split("$");
            const editUsIpa = ipaParts[0] || "";
            const editUkIpa = ipaParts[1] || "";
            const panel = document.getElementById("drawerPronPanel");
            const usBtn = document.getElementById("drawerPronUS");
            const ukBtn = document.getElementById("drawerPronUK");
            panel.style.display = "block";
            if (audioUrlUS) {
                usBtn.textContent = editUsIpa ? `🔊 US ${editUsIpa}` : "🔊 US";
                usBtn.dataset.src = audioUrlUS;
                usBtn.style.display = "inline-flex";
            }
            if (audioUrlUK) {
                ukBtn.textContent = editUkIpa ? `🔊 UK ${editUkIpa}` : "🔊 UK";
                ukBtn.dataset.src = audioUrlUK;
                ukBtn.style.display = "inline-flex";
            }
        }

        document.getElementById("drawerDetails").style.display = "block";
        openDrawer();
    }

    
    function closeDrawer() {
        if (drawerDirty && !globalThis.confirm("Discard unsaved changes?")) return;
        drawerDirty = false;
        document.getElementById("addDrawer").style.display = "none";
        document.getElementById("drawerOverlay").style.display = "none";
        editingWordId = null;
    }

    function resetDrawer() {
        ["drawerStatus", "drawerError", "drawerSuccess"].forEach((id) => {
            const el = document.getElementById(id);
            el.style.display = "none";
            el.textContent = "";
        });
        document.getElementById("drawerDetails").style.display = "none";
        document.getElementById("drawerPronPanel").style.display = "none";
        document.getElementById("drawerPronUK").style.display = "none";
        document.getElementById("drawerPronUS").style.display = "none";
        document.getElementById("drawerWordInput").value = "";
        document.getElementById("drawerIpa").value = "";
        document.getElementById("drawerPos").value = "";
        document.getElementById("drawerEngDef").value = "";
        document.getElementById("drawerChiDef").value = "";
        document.getElementById("drawerExample").value = "";
        document.getElementById("drawerSynonyms").value = "";
        document.getElementById("drawerAntonyms").value = "";
        document.getElementById("drawerQuotes").value = "";
        document.getElementById("drawerFormsRow").style.display = "none";
        document.getElementById("drawerFormsChips").innerHTML = "";
        document.getElementById("drawerMoreSection").style.display = "none";
        document.getElementById("drawerMoreBtn").textContent = "More details ▾";
        lookupResult = null;
        audioUrlUK = null;
        audioUrlUS = null;
        currentWordForms = null;
        drawerDirty = false;
        editedFields.clear();
        document.getElementById("drawerSuggestions").style.display = "none";
        lastLookupWord = null;
        ["drawerPronUS","drawerPronUK"].forEach((id) => { const b=document.getElementById(id); b.dataset.src=""; b.dataset.word=""; });
    }

    // Clear every lookup-derived field before a new lookup so nothing from
    // the previous word survives (e.g. coma's "pl.: comas" under ticktock).
    // Hand-edited fields survive a re-lookup of the SAME word; a different
    // word starts completely fresh, editedFields included.
    function clearLookupFields(word) {
        if (word !== lastLookupWord) editedFields.clear();
        ["drawerIpa","drawerPos","drawerEngDef","drawerChiDef","drawerExample","drawerSynonyms","drawerAntonyms","drawerQuotes"]
            .forEach((id) => { if (!editedFields.has(id)) document.getElementById(id).value = ""; });
        audioUrlUS = null; audioUrlUK = null; currentWordForms = null;
        renderFormsChips(null);
        document.getElementById("drawerPronPanel").style.display = "none";
        ["drawerPronUS","drawerPronUK"].forEach((id) => { const b=document.getElementById(id); b.dataset.src=""; b.dataset.word=word; });
        document.getElementById("drawerSuggestions").style.display = "none";
        lookupResult = null;
        lastLookupWord = word;
    }

    function renderFormsChips(forms) {
        const row = document.getElementById("drawerFormsRow");
        const chips = document.getElementById("drawerFormsChips");
        if (!forms || !Object.keys(forms).length) {
            chips.innerHTML = "";
            row.style.display = "none";
            return;
        }
        chips.innerHTML = FORMS_ORDER.filter((k) => forms[k])
            .map(
                (k) =>
                    `<span style="background:#f0f4ff;border-radius:3px;padding:2px 6px;font-size:0.78rem;color:#444">${FORMS_LABELS[k]}: <strong>${esc(forms[k])}</strong></span>`,
            )
            .join("");
        row.style.display = "block";
    }

    
    async function drawerLookup() {
        const word = document.getElementById("drawerWordInput").value.trim().toLowerCase();
        if (!word) return;
        clearLookupFields(word);
        const dup = editingWordId === null ? allWords.find((w) => w.word === word) : null;
        const status = document.getElementById("drawerStatus");
        if (dup) {
            status.style.display = "block"; status.style.color = "#e67e22";
            status.textContent = `"${word}" is already in the word list.`;
            return;
        }
        const btn = document.getElementById("drawerLookupBtn");
        const serial = ++lookupSerial;
        status.style.display = "block"; status.style.color = "#666";
        status.textContent = "Looking up…";
        document.getElementById("drawerSuggestions").style.display = "none";
        document.getElementById("drawerDetails").style.display = "block";
        btn.disabled = true;
        // Parallel race with progressive fill; stale results (word edited or a
        // newer lookup started) are dropped by the serial guard. Fields the
        // user edited by hand are never overwritten (drawerFill checks).
        const result = await lookupWord(word, {
            knownWords: allWords.map((w) => w.word),
            onProgress: (r) => { if (serial === lookupSerial && r.word === word) applyLookup(r); },
        });
        btn.disabled = false;
        if (serial !== lookupSerial) return;
        applyLookup(result);
        lookupResult = result.found ? "found" : "not_found";
        if (result.found) {
            status.textContent = result.baseForm
                ? `Found base form "${result.baseForm}" — review and edit before saving.`
                : "Review and edit before saving.";
        } else if (result.suggestions.length) {
            status.style.color = "#b45309"; status.textContent = `"${word}" not found — did you mean? Tap a suggestion, or fill in manually below.`;
            renderSuggestions(result.suggestions);
        } else {
            status.style.color = "#b45309"; status.textContent = `"${word}" not found — check spelling or fill in manually below.`;
        }
    }

    function renderSuggestions(list) {
        const wrap = document.getElementById("drawerSuggestions");
        wrap.innerHTML = "";
        for (const s of list) {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.textContent = s;
            chip.style.cssText = "background:#f0f4ff;border:1px solid #c7d7fe;border-radius:999px;padding:6px 12px;font-size:0.85rem;cursor:pointer;min-height:44px;padding:8px 14px";
            chip.addEventListener("click", () => {
                document.getElementById("drawerWordInput").value = s;
                wrap.style.display = "none";
                drawerLookup();
            });
            wrap.appendChild(chip);
        }
        wrap.style.display = list.length ? "flex" : "none";
    }

    function applyLookup(r) {
        drawerFill(r);
        if (r.audio_url_us) audioUrlUS = r.audio_url_us;
        if (r.audio_url_uk) audioUrlUK = r.audio_url_uk;
        if (r.word_forms) currentWordForms = r.word_forms;
        // Pronunciation buttons always show after a lookup: real audio when
        // found, speech-synthesis TTS fallback otherwise.
        const panel = document.getElementById("drawerPronPanel");
        const usBtn = document.getElementById("drawerPronUS");
        const ukBtn = document.getElementById("drawerPronUK");
        usBtn.textContent = r.usIpa ? `🔊 US ${r.usIpa}` : "🔊 US";
        ukBtn.textContent = r.ukIpa ? `🔊 UK ${r.ukIpa}` : "🔊 UK";
        usBtn.dataset.src = audioUrlUS || ""; ukBtn.dataset.src = audioUrlUK || "";
        usBtn.dataset.word = r.word; ukBtn.dataset.word = r.word;
        const ld = document.getElementById("drawerLdoce"); if (ld) { ld.href = ldoceUrl(r.word); ld.style.display = "inline"; }
        usBtn.style.display = "inline-flex"; ukBtn.style.display = "inline-flex";
        panel.style.display = "block";
    }


    

    
    function drawerFill(data) {
        const set = (id, v) => { if (v != null && !editedFields.has(id)) document.getElementById(id).value = v; };
        set("drawerIpa", data.ipa);
        set("drawerPos", data.part_of_speech);
        set("drawerEngDef", data.english_definition);
        set("drawerChiDef", sanitizeChinese(data.chinese_definition, data.word));
        set("drawerExample", cleanExample(data.example_sentence));
        set("drawerSynonyms", data.synonyms);
        set("drawerAntonyms", data.antonyms);
        set("drawerQuotes", data.quotes);
        renderFormsChips(data.word_forms ?? null);
    }

    async function drawerSave() {
        const word = document.getElementById("drawerWordInput").value.trim().toLowerCase();
        const errEl = document.getElementById("drawerError");
        const okEl = document.getElementById("drawerSuccess");
        errEl.style.display = "none";
        okEl.style.display = "none";

        if (!word) {
            errEl.textContent = "Enter a word first.";
            errEl.style.display = "block";
            return;
        }

        // Spelling warning (only in add mode — edit mode doesn't re-lookup)
        if (editingWordId === null && lookupResult === "not_found") {
            if (!globalThis.confirm(`"${word}" wasn't found in the dictionary — it may be misspelled. Save anyway?`))
                return;
        }

        // Duplicate check
        const dupExists =
            editingWordId === null
                ? allWords.some((w) => w.word === word)
                : allWords.some((w) => w.word === word && w.id !== editingWordId);
        if (dupExists) {
            errEl.textContent = `"${word}" is already in your word list.`;
            errEl.style.display = "block";
            return;
        }

        // Mandatory fields: part of speech, definitions, Chinese.
        const posVal = document.getElementById("drawerPos").value;
        const engVal = document.getElementById("drawerEngDef").value.trim();
        const chiVal = sanitizeChinese(document.getElementById("drawerChiDef").value, word) || "";
        document.getElementById("drawerChiDef").value = chiVal;
        const exampleRaw = document.getElementById("drawerExample").value.trim();
        const exampleVal = cleanExample(exampleRaw);
        if (exampleRaw && !exampleVal) {
            errEl.textContent = "That example looks like a thesaurus list, not a sentence — please write a real example sentence or clear it.";
            errEl.style.display = "block";
            return;
        }
        const missing = [];
        if (!posVal) missing.push("part of speech");
        if (!engVal) missing.push("a definition");
        if (!chiVal) missing.push("the Chinese meaning");
        if (missing.length) {
            errEl.textContent = `Please add ${missing.join(", ")} before saving.`;
            errEl.style.display = "block";
            return;
        }

        const btn = document.getElementById("drawerSaveBtn");
        btn.textContent = "…";
        btn.disabled = true;

        const payload = {
            ipa: document.getElementById("drawerIpa").value.trim() || null,
            partOfSpeech: document.getElementById("drawerPos").value || null,
            englishDefinition: document.getElementById("drawerEngDef").value.trim() || null,
            chineseDefinition: document.getElementById("drawerChiDef").value.trim() || null,
            exampleSentence: exampleVal,
            synonyms: document.getElementById("drawerSynonyms").value.trim() || null,
            antonyms: document.getElementById("drawerAntonyms").value.trim() || null,
            quotes: document.getElementById("drawerQuotes").value.trim() || null,
            audioUrlUK,
            audioUrlUS,
            wordForms: currentWordForms,
        };

        try {
            if (editingWordId) {
                const saved = await updateWord(editingWordId, {
                    word,
                    ipa: payload.ipa,
                    part_of_speech: payload.partOfSpeech,
                    english_definition: payload.englishDefinition,
                    chinese_definition: payload.chineseDefinition,
                    example_sentence: payload.exampleSentence,
                    audio_url_uk: payload.audioUrlUK,
                    audio_url_us: payload.audioUrlUS,
                    word_forms: payload.wordForms,
                    synonyms: payload.synonyms,
                    antonyms: payload.antonyms,
                    quotes: payload.quotes,
                    updated_at: new Date().toISOString(),
                });
                allWords = allWords.map((w) => (w.id === editingWordId ? { ...w, ...saved } : w));
                redraw();
                drawerDirty = false;
                okEl.textContent = "✓ Updated.";
                okEl.style.display = "block";
                setTimeout(() => closeDrawer(), 1000);
            } else {
                const saved = await addWord({ word, category: "general", ...payload });
                allWords = [{ ...saved, review_level: 0 }, ...allWords];
                redraw();

                // Connector recomputes Sunlight/Coins/badges and celebrates word milestones.
                runAfterActivity({ sessionType: "add", wordsAdded: 1 })
                    .then((result) => celebrateEvents(result.events))
                    .catch(() => {});

                resetDrawer();
                document.getElementById("drawerTitle").textContent = "Add Word";
                document.getElementById("drawerSaveBtn").textContent = "Save";
                // Success lives in the status line (outside the details panel
                // resetDrawer hides) so "saved" is actually visible.
                learnerDaily.wordsAdded = (learnerDaily.wordsAdded || 0) + 1;
                refreshLibraryPrompts();
                const st = document.getElementById("drawerStatus");
                st.style.display = "block"; st.style.color = "#1e7e34";
                const leftToday = Math.max(0, learnerSettings.dailyNewWords - learnerDaily.wordsAdded);
                st.innerHTML = leftToday > 0
                    ? `✓ "${word}" saved! ${leftToday} more to reach today's goal — add another, or <a href="#/learner/library">top up from the Word Library 📚</a>.`
                    : `✓ "${word}" saved! Today's goal met 🎉 — bonus words earn extra ⭐.`;
                document.getElementById("drawerWordInput").focus();
            }
        } catch (err) {
            errEl.textContent = `Could not save: ${err.message}`;
            errEl.style.display = "block";
        }

        btn.textContent = editingWordId ? "Update" : "Save";
        btn.disabled = false;
    }

    document.getElementById("openDrawerBtn").addEventListener("click", openDrawerForAdd);
    document.getElementById("drawerLibraryPrompt").addEventListener("click", (e) => {
        if (drawerDirty && !globalThis.confirm("Discard unsaved changes and open the Word Library?")) e.preventDefault();
    });
    document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
    document.getElementById("drawerOverlay").addEventListener("click", closeDrawer);
    document.getElementById("drawerLookupBtn").addEventListener("click", drawerLookup);
    document.getElementById("drawerWordInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") drawerLookup();
    });
    document.getElementById("drawerWordInput").addEventListener("input", (e) => {
        lookupSerial++;
        drawerDirty = true;
        if (lookupResult !== null) {
            lookupResult = null;
            const st = document.getElementById("drawerStatus");
            st.style.display = "block"; st.style.color = "#666";
            st.textContent = "Word changed — tap Look Up again.";
        }
        prefetchLookup(e.target.value);
    });
    document.getElementById("drawerWordInput").addEventListener("blur", (e) => prefetchLookup(e.target.value));
    ["drawerIpa","drawerPos","drawerEngDef","drawerChiDef","drawerExample","drawerSynonyms","drawerAntonyms","drawerQuotes"]
        .forEach((id) => document.getElementById(id).addEventListener("input", () => {
            editedFields.add(id); drawerDirty = true;
        }));
    document.getElementById("drawerSaveBtn").addEventListener("click", drawerSave);
    document.getElementById("drawerPronUK").addEventListener("click", (e) => { const b = e.currentTarget; playPronunciation(b.dataset.word || document.getElementById("drawerWordInput").value, "en-GB", b.dataset.src, b); });
    document.getElementById("drawerPronUS").addEventListener("click", (e) => { const b = e.currentTarget; playPronunciation(b.dataset.word || document.getElementById("drawerWordInput").value, "en-US", b.dataset.src, b); });
    document.getElementById("drawerMoreBtn").addEventListener("click", () => {
        const sec = document.getElementById("drawerMoreSection");
        const btn = document.getElementById("drawerMoreBtn");
        const open = sec.style.display !== "none";
        sec.style.display = open ? "none" : "block";
        btn.textContent = open ? "More details ▾" : "Less details ▴";
    });
}

// ── Module-level helpers ──────────────────────────────────────────────────────











function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDate(dateStr) {
    const today = new Date();
    const todayStr = localYMD(today);
    const yestStr = localYMD(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
    if (dateStr === todayStr) return "Today";
    if (dateStr === yestStr) return "Yesterday";
    if (dateStr === "unknown" || dateStr == null || dateStr === "") return "Unknown date";
    const [y, m, d] = dateStr.split("-").map(Number);
    const yearOpt = y === today.getFullYear() ? {} : { year: "numeric" };
    return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "long", day: "numeric", ...yearOpt });
}

// Rich learning card: everything needed to study is visible without a tap
// (word, IPA pronunciation, Chinese, English meaning, example, level /
// category / date / today's status, actions). Only secondary detail
// (forms, extra definitions, synonyms, quotes) hides behind "More ▾".
// Attribution is one footer for the page, never per-card.
function todayStatusHtml(status) {
    const one = (type, icon, label) => {
        const m = status?.[type];
        if (!m) return `<span class="mw-status mw-status-todo" title="${label}: not yet today">${icon} –</span>`;
        return `<span class="mw-status ${m.correct ? "mw-status-ok" : "mw-status-bad"}" title="${label}: ${m.correct}/${m.tries} correct today">${icon} ${m.correct ? "✓" : "✗"}${m.tries > 1 ? `×${m.tries}` : ""}</span>`;
    };
    return `<span class="mw-status-row">${one("review", "💧", "Review")}${one("meaning", "📖", "Meaning")}${one("spelling", "✏️", "Spelling")}</span>`;
}

function wordCard(w, opts = {}) {
    const level = w.review_level ?? 0;
    const lines = (w.english_definition || "").split("\n").filter(Boolean);
    const added = w.created_at ? formatDate(localYMD(new Date(w.created_at))) : "";
    const meta = [
        w.category && w.category !== "general" ? `<span class="mw-meta-chip">🏷 ${esc(w.category)}</span>` : "",
        added ? `<span class="mw-meta-chip">📅 ${esc(added)}</span>` : "",
        opts.isToday ? todayStatusHtml(opts.status) : "",
    ].filter(Boolean).join("");
    const extra = [
        formsHtml(w.word_forms),
        lines.length > 1 ? `<ol class="mw-extra-defs">${lines.slice(1).map((l) => `<li>${esc(l)}</li>`).join("")}</ol>` : "",
        w.synonyms ? `<p class="mw-extra-line"><strong>Syn:</strong> ${esc(w.synonyms)}</p>` : "",
        w.antonyms ? `<p class="mw-extra-line"><strong>Ant:</strong> ${esc(w.antonyms)}</p>` : "",
        quotesHtml(w.quotes),
    ].filter(Boolean).join("");
    return `
        <article class="word-card mw-card" data-id="${esc(w.id)}">
            <div class="word-card-header">
                <span class="word-card-title">${esc(w.word)}</span>
                ${w.part_of_speech ? `<em class="mw-pos">${esc(w.part_of_speech)}</em>` : ""}
                <span class="srs-badge ${srsBadgeClass(level)}" style="margin-left:auto">${srsLabel(level)}</span>
            </div>
            <div class="mw-card-pron">${pronButtonsHtml(w, { hideCredit: true })}</div>
            ${w.chinese_definition ? `<p class="mw-card-zh">🇨🇳 ${esc(w.chinese_definition)}</p>` : ""}
            ${lines[0] ? `<p class="mw-card-def">${esc(lines[0])}</p>` : ""}
            ${w.example_sentence ? `<p class="mw-card-example">"${esc(w.example_sentence)}"</p>` : ""}
            ${meta ? `<div class="mw-card-meta">${meta}</div>` : ""}
            ${extra ? `<button class="expand-more-btn mw-more-btn" data-id="${esc(w.id)}">More ▾</button>
            <div id="extra-${esc(w.id)}" class="mw-card-extra" style="display:none">${extra}</div>` : ""}
            <div class="mw-card-actions">
                <button class="edit-btn btn btn-secondary btn-sm" data-id="${esc(w.id)}" title="Edit">✏️ Edit</button>
                <button class="delete-btn btn btn-danger btn-sm" data-id="${esc(w.id)}" data-word="${esc(w.word)}" title="Delete">Delete</button>
            </div>
        </article>`;
}

// ── API extraction helpers ────────────────────────────────────────────────────












// ── Word card rendering helpers ───────────────────────────────────────────────

function definitionsHtml(defs) {
    if (!defs) return "";
    const lines = defs.split("\n").filter(Boolean);
    if (lines.length <= 1) return `<p><strong>EN:</strong> ${esc(defs)}</p>`;
    const items = lines.map((l) => `<li>${esc(l)}</li>`).join("");
    return `<ol style="margin:0.1rem 0 0.35rem 1.25rem;padding:0;font-size:0.88rem;color:#333">${items}</ol>`;
}

const FORMS_ORDER = ["thirdPerson", "gerund", "past", "pastParticiple", "plural", "comparative", "superlative"];
const FORMS_LABELS = {
    thirdPerson: "3rd",
    gerund: "-ing",
    past: "past",
    pastParticiple: "past part.",
    plural: "pl.",
    comparative: "comp.",
    superlative: "superl.",
};

function formsHtml(forms) {
    if (!forms || !Object.keys(forms).length) return "";
    const chips = FORMS_ORDER.filter((k) => forms[k])
        .map(
            (k) =>
                `<span style="background:#f0f4ff;border-radius:3px;padding:1px 5px;font-size:0.75rem;color:#555">${FORMS_LABELS[k]}: <strong>${esc(forms[k])}</strong></span>`,
        )
        .join(" ");
    return `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-bottom:0.25rem">${chips}</div>`;
}

function quotesHtml(quotes) {
    if (!quotes) return "";
    return quotes.split("\n").filter(Boolean).slice(0, 2).map(quoteLineHtml).join("");
}

function quoteLineHtml(line) {
    const i = line.lastIndexOf(" — ");
    const text = i > 0 ? line.slice(0, i) : line;
    let refHtml = "";
    if (i > 0) {
        const ref = line.slice(i + 3);
        const short = ref.length > 80 ? `${ref.slice(0, 80)}…` : ref;
        refHtml = `<br><small style="color:#999">${esc(short)}</small>`;
    }
    return `<blockquote style="margin:0.25rem 0;border-left:2px solid #ddd;padding-left:0.5rem;font-size:0.78rem;color:#666"><em>"${esc(text)}"</em>${refHtml}</blockquote>`;
}

function buildPickDay(ds, d, isToday, isSelected, count) {
    let bg, color, border;
    if (isSelected) {
        bg = "#007bff";
        color = "#fff";
        border = "#007bff";
    } else if (isToday) {
        bg = "#f0f6ff";
        color = "#007bff";
        border = "#007bff";
    } else if (count > 0) {
        bg = "#fafff9";
        color = "#333";
        border = "#e8e8e8";
    } else {
        bg = "#fff";
        color = "#ccc";
        border = "#f0f0f0";
    }
    const weight = isToday || isSelected ? "700" : "400";
    const cursor = count > 0 ? "pointer" : "default";
    const countColor = isSelected ? "#fff" : "#007bff";
    const countHtml =
        count > 0 ? `<div style="font-size:0.6rem;color:${countColor};line-height:1.2">${count}</div>` : "";
    return `<div data-date="${ds}" style="min-height:38px;border:1px solid ${border};border-radius:5px;padding:3px 4px;background:${bg};cursor:${cursor}"><div style="font-size:0.72rem;font-weight:${weight};color:${color}">${d}</div>${countHtml}</div>`;
}

function esc(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}
