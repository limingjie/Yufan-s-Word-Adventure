import { supabase } from '../js/supabase.js';
import { srsLabel, srsBadgeClass } from '../js/lib/srs.js';
import { loadLearnersSorted } from '../js/lib/parent-stats.js';
import { lookupWord, prefetchLookup, speakWord, playPronunciation, pronButtonsHtml, ldoceUrl } from '../js/lib/lookup.js';
import { cleanExample, sanitizeChinese } from '../js/lib/sense.js';
import { mountExampleBackfill } from '../js/lib/example-backfill.js';

const PARTS_OF_SPEECH = ['noun','verb','adjective','adverb','pronoun','preposition','conjunction','interjection'];

export async function render(container) {
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div>`;

    // Sorted by XP (then words) descending, consistent with the rest of the parent pages.
    const learners = await loadLearnersSorted();

    if (!learners?.length) {
        container.innerHTML = `<div class="empty-state"><span class="empty-icon">📭</span><h3>No learners found</h3></div>`;
        return;
    }

    // Page state
    let activeLearner    = learners[0];
    let allWords         = [];
    let currentSort      = 'date';
    let editingWordId    = null;
    let lookupResult     = null;
    let lookupSerial     = 0;
    let lastLookupWord   = null; // word the current drawer fields belong to
    let drawerDirty      = false;
    const editedFields   = new Set();
    let audioUrlUK       = null;
    let audioUrlUS       = null;
    let currentWordForms = null;
    let expandedDates    = new Set();
    let dateGroups       = new Map();
    let trashedWords     = [];
    let trashOpen        = false;

    const _now         = new Date();
    const todayStr     = localYMD(_now);
    const yesterdayStr = localYMD(new Date(_now.getFullYear(), _now.getMonth(), _now.getDate() - 1));

    function resetExpandedDates() { expandedDates = new Set([todayStr, yesterdayStr]); }
    resetExpandedDates();

    const tabsHTML = learners.map(l =>
        `<button class="leaderboard-tab${l.id === activeLearner.id ? ' active' : ''}" data-id="${l.id}">${esc(l.display_name)}</button>`
    ).join('');

    container.innerHTML = `
        <div style="max-width:700px;margin:0 auto">
            <div style="display:flex;align-items:center;gap:1rem;margin-bottom:1rem;flex-wrap:wrap">
                <h2 style="margin:0">Word Lists</h2>
            </div>
            <div class="leaderboard-tabs" style="margin-bottom:0.75rem">${tabsHTML}</div>
            <div id="exampleBackfill"></div>
            <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.75rem;flex-wrap:wrap">
                <div style="position:relative">
                    <button id="sortBtn" class="btn btn-secondary btn-sm">📅 By Date ▾</button>
                    <div id="sortMenu" style="display:none;position:absolute;left:0;top:calc(100% + 4px);background:#fff;border:1px solid #dee2e6;border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,.12);z-index:20;min-width:140px;overflow:hidden">
                        <button class="sort-opt" data-sort="date"  style="display:block;width:100%;text-align:left;padding:0.5rem 0.75rem;border:none;background:none;cursor:pointer;font-size:0.85rem">📅 By Date</button>
                        <button class="sort-opt" data-sort="alpha" style="display:block;width:100%;text-align:left;padding:0.5rem 0.75rem;border:none;background:none;cursor:pointer;font-size:0.85rem">A–Z</button>
                        <button class="sort-opt" data-sort="level" style="display:block;width:100%;text-align:left;padding:0.5rem 0.75rem;border:none;background:none;cursor:pointer;font-size:0.85rem">⭐ By Level</button>
                    </div>
                </div>
                <button id="openDrawerBtn" class="btn btn-primary btn-sm" style="margin-left:auto">+ Add Word</button>
            </div>
            <input type="search" id="searchInput" placeholder="Search words…" style="width:100%;margin-bottom:0.75rem">
            <div id="wordList"><div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div></div>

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
                    <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Definitions <span style="font-weight:400;color:#aaa">(one per line)</span></label>
                    <textarea id="drawerEngDef" rows="3" style="font-size:0.9rem;width:100%;resize:vertical"></textarea>
                </div>
                <div style="margin-bottom:0.75rem">
                    <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Chinese</label>
                    <textarea id="drawerChiDef" rows="2" style="font-size:0.9rem;width:100%;resize:vertical"></textarea>
                </div>
                <button id="drawerMoreBtn" style="background:none;border:none;color:#007bff;font-size:0.82rem;padding:0 0 0.6rem;cursor:pointer;text-decoration:underline;display:block">More details ▾</button>
                <div id="drawerMoreSection" style="display:none">
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;margin-bottom:0.5rem">
                        <div>
                            <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">IPA</label>
                            <input type="text" id="drawerIpa" style="font-size:0.9rem;width:100%">
                        </div>
                        <div>
                            <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Part of speech</label>
                            <select id="drawerPos" style="font-size:0.9rem;width:100%">
                                <option value="">—</option>
                                ${PARTS_OF_SPEECH.map(p => `<option value="${p}">${p}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                    <div style="margin-bottom:0.5rem">
                        <label style="font-size:0.78rem;color:#555;display:block;margin-bottom:2px">Example</label>
                        <textarea id="drawerExample" rows="2" style="font-size:0.9rem;width:100%;resize:vertical"></textarea>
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

    // ── Load words ─────────────────────────────────────────────────────────────

    async function loadWords(learner) {
        activeLearner = learner;
        document.getElementById('wordList').innerHTML = `<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div>`;

        const [wordsRes, schedRes] = await Promise.all([
            supabase.from('words').select('*').eq('user_id', learner.id).is('deleted_at', null).order('created_at', { ascending: false }),
            supabase.from('review_schedule').select('word_id,review_level').eq('user_id', learner.id),
        ]);
        const levelMap = new Map((schedRes.data || []).map(s => [s.word_id, s.review_level]));
        allWords = (wordsRes.data || []).map(w => ({ ...w, review_level: levelMap.get(w.id) ?? 0 }));

        resetExpandedDates();
        redraw();
        loadTrash(learner.id);
    }

    // ── List rendering ─────────────────────────────────────────────────────────

    function filteredWords() {
        const q = document.getElementById('searchInput').value.trim().toLowerCase();
        return allWords.filter(w =>
            !q ||
            w.word.toLowerCase().includes(q) ||
            (w.english_definition || '').toLowerCase().includes(q) ||
            (w.chinese_definition || '').includes(q) ||
            (w.synonyms || '').toLowerCase().includes(q)
        );
    }

    function redraw() {
        const words = filteredWords();
        const list  = document.getElementById('wordList');
        if (!list) return;

        if (words.length === 0) {
            list.innerHTML = `<div class="empty-state"><span class="empty-icon">📭</span><h3>No words found</h3><p>Try a different search or click <strong>+ Add Word</strong>.</p></div>`;
            return;
        }

        if (currentSort === 'alpha') {
            list.innerHTML = [...words].sort((a, b) => a.word.localeCompare(b.word)).map(wordCard).join('');
        } else if (currentSort === 'level') {
            list.innerHTML = [...words].sort((a, b) => (b.review_level || 0) - (a.review_level || 0)).map(wordCard).join('');
        } else {
            dateGroups = new Map();
            for (const w of words) {
                const d = w.created_at ? localYMD(new Date(w.created_at)) : 'unknown';
                if (!dateGroups.has(d)) dateGroups.set(d, []);
                dateGroups.get(d).push(w);
            }
            const sortedDates = [...dateGroups.keys()].sort((a, b) => b.localeCompare(a));
            list.innerHTML = sortedDates.map(date => {
                const isExpanded = !!document.getElementById('searchInput').value.trim() || expandedDates.has(date);
                const count      = dateGroups.get(date).length;
                return `
                    <div class="date-group-header" data-date="${date}"
                         style="display:flex;align-items:center;justify-content:space-between;font-size:0.8rem;font-weight:600;color:#888;padding:0.6rem 0 0.3rem;border-top:1px solid #eee;margin-top:0.5rem;cursor:pointer;user-select:none">
                        <span>${formatDate(date)} <span style="font-weight:400">(${count})</span></span>
                        <span class="date-chevron" style="font-size:0.7rem">${isExpanded ? '▾' : '▸'}</span>
                    </div>
                    <div class="date-group-body" data-date="${date}" style="${isExpanded ? '' : 'display:none'}">
                        ${isExpanded ? dateGroups.get(date).map(wordCard).join('') : ''}
                    </div>`;
            }).join('');
        }
    }

    // ── Sort dropdown ─────────────────────────────────────────────────────────

    const SORT_LABELS = { date: '📅 By Date', alpha: 'A–Z', level: '⭐ By Level' };

    document.getElementById('sortBtn').addEventListener('click', e => {
        e.stopPropagation();
        const menu = document.getElementById('sortMenu');
        menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
    });

    document.getElementById('sortMenu').addEventListener('click', e => {
        e.stopPropagation();
        const opt = e.target.closest('.sort-opt');
        if (!opt) return;
        currentSort = opt.dataset.sort;
        document.getElementById('sortBtn').textContent = `${SORT_LABELS[currentSort]} ▾`;
        document.getElementById('sortMenu').style.display = 'none';
        redraw();
    });

    document.addEventListener('click', () => {
        document.getElementById('sortMenu')?.style && (document.getElementById('sortMenu').style.display = 'none');
    });

    // ── Word list click handlers ───────────────────────────────────────────────

    function handleGroupToggle(e) {
        const h = e.target.closest('.date-group-header');
        if (!h) return false;
        const date    = h.dataset.date;
        const body    = document.querySelector(`.date-group-body[data-date="${date}"]`);
        const chevron = h.querySelector('.date-chevron');
        if (expandedDates.has(date)) {
            expandedDates.delete(date);
            body.innerHTML     = '';
            body.style.display = 'none';
            chevron.textContent = '▸';
        } else {
            expandedDates.add(date);
            body.innerHTML     = (dateGroups.get(date) || []).map(wordCard).join('');
            body.style.display = '';
            chevron.textContent = '▾';
        }
        return true;
    }

    function handleMoreToggle(e) {
        const btn = e.target.closest('.expand-more-btn');
        if (!btn) return false;
        e.stopPropagation();
        const extra = document.getElementById('extra-' + btn.dataset.id);
        if (!extra) return true;
        const open = extra.style.display !== 'none';
        extra.style.display = open ? 'none' : 'block';
        btn.textContent = open ? 'More ▾' : 'Less ▴';
        return true;
    }

    async function handleDeleteBtn(e) {
        const btn = e.target.closest('.delete-btn');
        if (!btn) return false;
        e.stopPropagation();
        const { id, word } = btn.dataset;
        if (!confirm(`Move "${word}" to trash?`)) return true;
        btn.textContent = '…';
        btn.disabled    = true;
        await supabase.from('words').update({ deleted_at: new Date().toISOString() }).eq('id', id);
        allWords = allWords.filter(w => w.id !== id);
        redraw();
        loadTrash(activeLearner.id);
        return true;
    }

    function handleEditBtn(e) {
        const btn = e.target.closest('.edit-btn');
        if (!btn) return false;
        e.stopPropagation();
        const word = allWords.find(w => w.id === btn.dataset.id);
        if (word) openDrawerForEdit(word);
        return true;
    }

    document.getElementById('wordList').addEventListener('click', async e => {
        if (handleGroupToggle(e)) return;
        const playBtn = e.target.closest('.play-btn');
        if (playBtn) { e.stopPropagation(); playPronunciation(playBtn.dataset.word, playBtn.dataset.lang || 'en-US', playBtn.dataset.src, playBtn); return; }
        if (handleMoreToggle(e)) return;
        if (await handleDeleteBtn(e)) return;
        if (handleEditBtn(e)) return;
        const header = e.target.closest('.word-card-header');
        if (header) header.closest('.word-card').classList.toggle('expanded');
    });

    document.getElementById('searchInput').addEventListener('input', redraw);

    // ── Learner tabs ──────────────────────────────────────────────────────────

    document.querySelectorAll('.leaderboard-tab').forEach(btn => {
        btn.addEventListener('click', async () => {
            const learner = learners.find(l => l.id === btn.dataset.id);
            if (!learner || learner.id === activeLearner.id) return;
            document.querySelectorAll('.leaderboard-tab').forEach(b => b.classList.toggle('active', b.dataset.id === learner.id));
            allWords  = [];
            trashOpen = false;
            document.getElementById('trashList').style.display  = 'none';
            document.getElementById('trashChevron').textContent = '▶';
            await loadWords(learner);
        });
    });

    // ── Trash ─────────────────────────────────────────────────────────────────

    async function loadTrash(learnerId) {
        const { data } = await supabase.from('words').select('id, word')
            .eq('user_id', learnerId).not('deleted_at', 'is', null)
            .order('deleted_at', { ascending: false });
        trashedWords = data || [];
        document.getElementById('trashLabel').textContent = `🗑 Trash (${trashedWords.length})`;
        document.getElementById('trashSection').style.display = trashedWords.length > 0 ? 'block' : 'none';
        if (trashOpen) renderTrash();
    }

    function renderTrash() {
        document.getElementById('trashList').innerHTML = trashedWords.map(w => `
            <div style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0;border-bottom:1px solid #f0f0f0">
                <span style="flex:1;font-size:0.9rem;color:#aaa;text-decoration:line-through">${esc(w.word)}</span>
                <button class="restore-btn btn btn-secondary btn-sm" data-id="${w.id}" style="font-size:0.75rem;padding:2px 8px">Restore</button>
                <button class="perm-delete-btn btn btn-danger btn-sm" data-id="${w.id}" data-word="${esc(w.word)}" style="font-size:0.75rem;padding:2px 8px">Delete forever</button>
            </div>`).join('') || '<p style="color:#aaa;font-size:0.85rem;margin:0.5rem 0">Trash is empty.</p>';
    }

    document.getElementById('trashToggle').addEventListener('click', () => {
        trashOpen = !trashOpen;
        document.getElementById('trashChevron').textContent = trashOpen ? '▼' : '▶';
        document.getElementById('trashList').style.display  = trashOpen ? 'block' : 'none';
        if (trashOpen) renderTrash();
    });

    document.getElementById('trashList').addEventListener('click', async e => {
        const restoreBtn = e.target.closest('.restore-btn');
        const permBtn    = e.target.closest('.perm-delete-btn');
        if (restoreBtn) {
            restoreBtn.disabled    = true;
            restoreBtn.textContent = '…';
            await supabase.from('words').update({ deleted_at: null }).eq('id', restoreBtn.dataset.id);
            const [wordsRes, schedRes] = await Promise.all([
                supabase.from('words').select('*').eq('user_id', activeLearner.id).is('deleted_at', null).order('created_at', { ascending: false }),
                supabase.from('review_schedule').select('word_id,review_level').eq('user_id', activeLearner.id),
            ]);
            const levelMap = new Map((schedRes.data || []).map(s => [s.word_id, s.review_level]));
            allWords = (wordsRes.data || []).map(w => ({ ...w, review_level: levelMap.get(w.id) ?? 0 }));
            redraw();
            loadTrash(activeLearner.id);
        }
        if (permBtn) {
            if (!confirm(`Permanently delete "${permBtn.dataset.word}"? This cannot be undone.`)) return;
            permBtn.disabled = true;
            await supabase.from('words').delete().eq('id', permBtn.dataset.id);
            loadTrash(activeLearner.id);
        }
    });

    // ── Drawer ────────────────────────────────────────────────────────────────

    function openDrawer() {
        document.getElementById('addDrawer').style.display     = 'block';
        document.getElementById('drawerOverlay').style.display = 'block';
        document.getElementById('drawerWordInput').focus();
    }

    function openDrawerForAdd() {
        editingWordId = null;
        resetDrawer();
        document.getElementById('drawerTitle').textContent   = `Add Word for ${activeLearner.display_name}`;
        document.getElementById('drawerSaveBtn').textContent = 'Save';
        openDrawer();
    }

    function openDrawerForEdit(word) {
        editingWordId = word.id;
        resetDrawer();
        document.getElementById('drawerTitle').textContent   = 'Edit Word';
        document.getElementById('drawerSaveBtn').textContent = 'Update';
        document.getElementById('drawerWordInput').value     = word.word;
        currentWordForms = word.word_forms ?? null;
        lastLookupWord = word.word;
        drawerFill({
            ipa: word.ipa, part_of_speech: word.part_of_speech,
            english_definition: word.english_definition, chinese_definition: word.chinese_definition,
            example_sentence: word.example_sentence, synonyms: word.synonyms,
            antonyms: word.antonyms, quotes: word.quotes, word_forms: word.word_forms,
        });
        audioUrlUS = word.audio_url_us ?? null;
        audioUrlUK = word.audio_url_uk ?? null;
        if (audioUrlUS || audioUrlUK) {
            const parts = (word.ipa || '').split('$');
            const panel = document.getElementById('drawerPronPanel');
            const usBtn = document.getElementById('drawerPronUS');
            const ukBtn = document.getElementById('drawerPronUK');
            panel.style.display = 'block';
            if (audioUrlUS) { usBtn.textContent = parts[0] ? `🔊 US ${parts[0]}` : '🔊 US'; usBtn.dataset.src = audioUrlUS; usBtn.style.display = 'inline-flex'; }
            if (audioUrlUK) { ukBtn.textContent = parts[1] ? `🔊 UK ${parts[1]}` : '🔊 UK'; ukBtn.dataset.src = audioUrlUK; ukBtn.style.display = 'inline-flex'; }
        }
        document.getElementById('drawerDetails').style.display = 'block';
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
        ['drawerStatus','drawerError','drawerSuccess'].forEach(id => {
            const el = document.getElementById(id);
            el.style.display = 'none'; el.textContent = '';
        });
        ['drawerDetails','drawerPronPanel','drawerFormsRow','drawerMoreSection'].forEach(id =>
            (document.getElementById(id).style.display = 'none'));
        ['drawerPronUS','drawerPronUK'].forEach(id => (document.getElementById(id).style.display = 'none'));
        ['drawerWordInput','drawerIpa','drawerEngDef','drawerChiDef','drawerExample','drawerSynonyms','drawerAntonyms','drawerQuotes'].forEach(id =>
            (document.getElementById(id).value = ''));
        document.getElementById('drawerPos').value          = '';
        document.getElementById('drawerFormsChips').innerHTML = '';
        document.getElementById('drawerMoreBtn').textContent  = 'More details ▾';
        lookupResult = null; audioUrlUK = null; audioUrlUS = null; currentWordForms = null;
        drawerDirty = false; editedFields.clear();
        document.getElementById('drawerSuggestions').style.display = 'none';
        lastLookupWord = null;
        ['drawerPronUS','drawerPronUK'].forEach((id) => { const b=document.getElementById(id); b.dataset.src=''; b.dataset.word=''; });
    }

    // Clear every lookup-derived field before a new lookup so nothing from
    // the previous word survives (e.g. coma's "pl.: comas" under ticktock).
    // Hand-edited fields survive a re-lookup of the SAME word; a different
    // word starts completely fresh, editedFields included.
    function clearLookupFields(word) {
        if (word !== lastLookupWord) editedFields.clear();
        ['drawerIpa','drawerPos','drawerEngDef','drawerChiDef','drawerExample','drawerSynonyms','drawerAntonyms','drawerQuotes']
            .forEach((id) => { if (!editedFields.has(id)) document.getElementById(id).value = ''; });
        audioUrlUS = null; audioUrlUK = null; currentWordForms = null;
        renderFormsChips(null);
        document.getElementById('drawerPronPanel').style.display = 'none';
        ['drawerPronUS','drawerPronUK'].forEach((id) => { const b=document.getElementById(id); b.dataset.src=''; b.dataset.word=word; });
        document.getElementById('drawerSuggestions').style.display = 'none';
        lookupResult = null;
        lastLookupWord = word;
    }

    function renderFormsChips(forms) {
        const row   = document.getElementById('drawerFormsRow');
        const chips = document.getElementById('drawerFormsChips');
        if (!forms || !Object.keys(forms).length) { chips.innerHTML = ''; row.style.display = 'none'; return; }
        chips.innerHTML = FORMS_ORDER.filter(k => forms[k])
            .map(k => `<span style="background:#f0f4ff;border-radius:3px;padding:2px 6px;font-size:0.78rem;color:#444">${FORMS_LABELS[k]}: <strong>${esc(forms[k])}</strong></span>`)
            .join('');
        row.style.display = 'block';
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

    function readPayload(word) {
        return {
            word,
            ipa:                document.getElementById('drawerIpa').value.trim()      || null,
            part_of_speech:     document.getElementById('drawerPos').value             || null,
            english_definition: document.getElementById('drawerEngDef').value.trim()   || null,
            chinese_definition: sanitizeChinese(document.getElementById('drawerChiDef').value, word),
            example_sentence:   cleanExample(document.getElementById('drawerExample').value),
            synonyms:           document.getElementById('drawerSynonyms').value.trim() || null,
            antonyms:           document.getElementById('drawerAntonyms').value.trim() || null,
            quotes:             document.getElementById('drawerQuotes').value.trim()   || null,
            audio_url_uk:       audioUrlUK,
            audio_url_us:       audioUrlUS,
            word_forms:         currentWordForms,
        };
    }

    async function saveEdit(payload, okEl) {
        const { data: saved, error } = await supabase.from('words')
            .update({ ...payload, updated_at: new Date().toISOString() })
            .eq('id', editingWordId).select().single();
        if (error) throw error;
        allWords = allWords.map(w => w.id === editingWordId ? { ...w, ...saved } : w);
        redraw();
        drawerDirty = false;
        okEl.textContent = '✓ Updated.'; okEl.style.display = 'block';
        setTimeout(() => closeDrawer(), 1000);
    }

    async function saveAdd(payload, okEl) {
        const { data: newWord, error: err1 } = await supabase.from('words').insert({
            user_id: activeLearner.id, category: 'general', ...payload,
        }).select().single();
        if (err1) throw err1;
        const { error: err2 } = await supabase.from('review_schedule').insert({
            word_id: newWord.id, user_id: activeLearner.id,
            next_review_date: localYMD(new Date()),
            review_level: 0, interval_days: 1,
        });
        if (err2) throw err2;
        allWords = [{ ...newWord, review_level: 0 }, ...allWords];
        redraw();
        resetDrawer();
        document.getElementById('drawerTitle').textContent   = `Add Word for ${activeLearner.display_name}`;
        document.getElementById('drawerSaveBtn').textContent = 'Save';
        const st = document.getElementById('drawerStatus');
        st.style.display = 'block'; st.style.color = '#1e7e34';
        st.textContent = `✓ "${payload.word}" added to ${activeLearner.display_name}'s list!`;
        document.getElementById('drawerWordInput').focus();
    }

    async function drawerSave() {
        const word  = document.getElementById('drawerWordInput').value.trim().toLowerCase();
        const errEl = document.getElementById('drawerError');
        const okEl  = document.getElementById('drawerSuccess');
        errEl.style.display = 'none'; okEl.style.display = 'none';

        if (!word) { errEl.textContent = 'Enter a word first.'; errEl.style.display = 'block'; return; }

        if (editingWordId === null && lookupResult === 'not_found') {
            if (!globalThis.confirm(`"${word}" wasn't found in the dictionary — it may be misspelled. Save anyway?`)) return;
        }

        const dupExists = editingWordId === null
            ? allWords.some(w => w.word === word)
            : allWords.some(w => w.word === word && w.id !== editingWordId);
        if (dupExists) {
            errEl.textContent   = `"${word}" is already in ${activeLearner.display_name}'s list.`;
            errEl.style.display = 'block';
            return;
        }

        const exampleRaw = document.getElementById('drawerExample').value.trim();
        if (exampleRaw && !cleanExample(exampleRaw)) {
            errEl.textContent = 'That example looks like a thesaurus list, not a sentence — please write a real example sentence or clear it.';
            errEl.style.display = 'block';
            return;
        }
        // Chinese-only on save (same rule as the learner drawer): strip
        // any English so it cannot leak spelling-quiz answers.
        document.getElementById('drawerChiDef').value =
            sanitizeChinese(document.getElementById('drawerChiDef').value, word) || '';

        const btn = document.getElementById('drawerSaveBtn');
        btn.textContent = '…'; btn.disabled = true;

        try {
            if (editingWordId) {
                await saveEdit(readPayload(word), okEl);
            } else {
                await saveAdd(readPayload(word), okEl);
            }
        } catch (err) {
            errEl.textContent   = `Could not save: ${err.message}`;
            errEl.style.display = 'block';
        }

        btn.textContent = editingWordId ? 'Update' : 'Save';
        btn.disabled    = false;
    }

    document.getElementById('openDrawerBtn').addEventListener('click', openDrawerForAdd);
    document.getElementById('closeDrawerBtn').addEventListener('click', closeDrawer);
    document.getElementById('drawerOverlay').addEventListener('click', closeDrawer);
    document.getElementById('drawerLookupBtn').addEventListener('click', drawerLookup);
    document.getElementById('drawerWordInput').addEventListener('keydown', e => { if (e.key === 'Enter') drawerLookup(); });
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
    document.getElementById('drawerSaveBtn').addEventListener('click', drawerSave);
    document.getElementById("drawerPronUS").addEventListener("click", (e) => { const b = e.currentTarget; playPronunciation(b.dataset.word || document.getElementById("drawerWordInput").value, "en-US", b.dataset.src, b); });
    document.getElementById("drawerPronUK").addEventListener("click", (e) => { const b = e.currentTarget; playPronunciation(b.dataset.word || document.getElementById("drawerWordInput").value, "en-GB", b.dataset.src, b); });
    document.getElementById('drawerMoreBtn').addEventListener('click', () => {
        const sec  = document.getElementById('drawerMoreSection');
        const open = sec.style.display !== 'none';
        sec.style.display = open ? 'none' : 'block';
        document.getElementById('drawerMoreBtn').textContent = open ? 'More details ▾' : 'Less details ▴';
    });

    mountExampleBackfill(document.getElementById('exampleBackfill'), { learners });

    await loadWords(activeLearner);
}

// ── Module-level helpers ──────────────────────────────────────────────────────









function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function formatDate(dateStr) {
    const today    = new Date();
    const todayStr = localYMD(today);
    const yestStr  = localYMD(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
    if (dateStr === todayStr) return 'Today';
    if (dateStr === yestStr)  return 'Yesterday';
    if (!dateStr || dateStr === 'unknown') return 'Unknown date';
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(y === today.getFullYear() ? {} : { year: 'numeric' }) });
}

function ipaBodyHtml(w) {
    if (!w.ipa) return '';
    const [us, uk] = w.ipa.split('$');
    const chips = [];
    if (us) chips.push(`<span class="pron-chip pron-chip-us" style="opacity:0.88;cursor:default">US ${esc(us)}</span>`);
    if (uk || us) chips.push(`<span class="pron-chip pron-chip-uk" style="opacity:0.88;cursor:default">UK ${esc(uk || us)}</span>`);
    return chips.length ? `<div style="display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.45rem">${chips.join('')}</div>` : '';
}

function wordCardPronRow(w) {
    const parts = [];
    if (w.part_of_speech) parts.push(`<em style="color:#888;font-size:0.8rem">${esc(w.part_of_speech)}</em>`);
    parts.push(pronButtonsHtml(w));
    if (!parts.length) return '';
    const dot = '<span style="color:#ccc;font-size:0.7rem">·</span>';
    return `<span style="display:inline-flex;align-items:center;gap:0.3rem;flex-wrap:nowrap">${dot} ${parts.join(' ' + dot + ' ')}</span>`;
}

function wordCard(w) {
    return `
        <div class="word-card" data-id="${w.id}">
            <div class="word-card-header">
                <span class="word-card-title">${esc(w.word)}</span>
                ${wordCardPronRow(w)}
                <span class="srs-badge ${srsBadgeClass(w.review_level ?? 0)}" style="margin-left:auto">${srsLabel(w.review_level ?? 0)}</span>
            </div>
            <div class="word-card-body">${wordCardBody(w)}</div>
        </div>`;
}

function wordCardBody(w) {
    const lines      = (w.english_definition || '').split('\n').filter(Boolean);
    const primaryDef = lines[0] ? `<p style="font-size:0.93rem;color:#333;margin:0.2rem 0 0.1rem">${esc(lines[0])}</p>` : '';
    const chiHtml    = w.chinese_definition ? `<p style="font-size:1rem;font-weight:500;margin:0.05rem 0 0.25rem">🇨🇳 ${esc(w.chinese_definition)}</p>` : '';
    const extraDefs  = lines.slice(1).length > 0
        ? `<ol style="margin:0 0 0.25rem 1.1rem;padding:0;font-size:0.85rem;color:#555">${lines.slice(1).map(l => '<li>' + esc(l) + '</li>').join('')}</ol>` : '';
    const exHtml  = w.example_sentence ? `<p style="font-size:0.85rem;color:#666;font-style:italic;margin:0.15rem 0">"${esc(w.example_sentence)}"</p>` : '';
    const synHtml = w.synonyms ? `<p style="font-size:0.8rem;color:#555;margin:0.1rem 0"><strong>Syn:</strong> ${esc(w.synonyms)}</p>` : '';
    const antHtml = w.antonyms ? `<p style="font-size:0.8rem;color:#555;margin:0.1rem 0"><strong>Ant:</strong> ${esc(w.antonyms)}</p>` : '';
    const qHtml   = quotesHtml(w.quotes);
    const catHtml = w.category && w.category !== 'general' ? `<p style="font-size:0.78rem;color:#999;margin:0.1rem 0">Category: ${esc(w.category)}</p>` : '';

    const extraContent = extraDefs + exHtml + synHtml + antHtml + qHtml + catHtml;
    const wid = esc(w.id);
    const moreSection = extraContent
        ? `<button class="expand-more-btn" data-id="${wid}" style="background:none;border:none;color:#007bff;font-size:0.8rem;padding:2px 0;margin-top:0.3rem;cursor:pointer;text-decoration:underline">More ▾</button><div id="extra-${wid}" style="display:none;margin-top:0.25rem;border-top:1px solid #f0f0f0;padding-top:0.35rem">${extraContent}</div>`
        : '';

    const actionsHtml = `
        <div style="display:flex;justify-content:flex-end;gap:0.4rem;margin-top:0.6rem;padding-top:0.4rem;border-top:1px solid #f0f0f0">
            <button class="edit-btn btn btn-secondary btn-sm" data-id="${wid}" style="font-size:0.78rem;padding:3px 10px">✏️ Edit</button>
            <button class="delete-btn btn btn-danger btn-sm" data-id="${wid}" data-word="${esc(w.word)}" style="font-size:0.78rem;padding:3px 10px">Trash</button>
        </div>`;

    return ipaBodyHtml(w) + formsHtml(w.word_forms) + chiHtml + primaryDef + moreSection + actionsHtml;
}

// ── API extraction helpers ────────────────────────────────────────────────────









const FORM_SKIP  = new Set(['archaic','obsolete','colloquial','nonstandard','dialectal','rare','informal','alternative','table-tags','inflection-template','error-unrecognized-form','error-unknown-tag','dated','proscribed']);
const FORM_RULES = [
    { key: 'past',           require: ['past'],                               exclude: ['participle'] },
    { key: 'pastParticiple', require: ['past','participle'],                  exclude: [] },
    { key: 'thirdPerson',    require: ['third-person','present','singular'],  exclude: [] },
    { key: 'gerund',         require: ['participle','present'],               exclude: [] },
    { key: 'plural',         require: ['plural'],                             exclude: ['past'] },
    { key: 'comparative',    require: ['comparative'],                        exclude: [] },
    { key: 'superlative',    require: ['superlative'],                        exclude: [] },
];



const FORMS_ORDER  = ['thirdPerson','gerund','past','pastParticiple','plural','comparative','superlative'];
const FORMS_LABELS = { thirdPerson: '3rd', gerund: '-ing', past: 'past', pastParticiple: 'past part.', plural: 'pl.', comparative: 'comp.', superlative: 'superl.' };

function formsHtml(forms) {
    if (!forms || !Object.keys(forms).length) return '';
    const chips = FORMS_ORDER.filter(k => forms[k])
        .map(k => `<span style="background:#f0f4ff;border-radius:3px;padding:1px 5px;font-size:0.75rem;color:#555">${FORMS_LABELS[k]}: <strong>${esc(forms[k])}</strong></span>`)
        .join(' ');
    return `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-bottom:0.25rem">${chips}</div>`;
}

function quotesHtml(quotes) {
    if (!quotes) return '';
    return quotes.split('\n').filter(Boolean).slice(0, 2).map(line => {
        const i    = line.lastIndexOf(' — ');
        const text = i > 0 ? line.slice(0, i) : line;
        const ref  = i > 0 ? line.slice(i + 3) : null;
        const refShort = ref && ref.length > 80 ? ref.slice(0, 80) + '…' : ref;
        const refHtml = refShort ? `<br><small style="color:#999">${esc(refShort)}</small>` : '';
        return `<blockquote style="margin:0.25rem 0;border-left:2px solid #ddd;padding-left:0.5rem;font-size:0.78rem;color:#666"><em>"${esc(text)}"</em>${refHtml}</blockquote>`;
    }).join('');
}

function esc(str) {
    return String(str ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}
