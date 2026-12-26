import { supabase } from '../js/supabase.js';
import { getRankInfo } from '../js/lib/growth.js';
import {
    getDailyProgress,
    getMissionHistory,
    getLearnerSettingsMap,
    saveLearnerSettings,
    getWeeklyRetention,
} from '../js/db.js';
import {
    buildMissions,
    renderMissionList,
    allMissionsDone,
    missionThreshold,
} from '../js/lib/missions.js';
import { loadLearnersSorted, isInactive } from '../js/lib/parent-stats.js';
import { showLoading } from '../js/lib/loading.js';

let activityChart = null;

export async function render(container, notice = null) {
    activityChart?.destroy();
    activityChart = null;
    showLoading(container, { label: 'Loading dashboard…', variant: 'dashboard', onRetry: () => render(container, notice) });

    // Learners come back sorted by XP (then words) descending.
    const learners = await loadLearnersSorted();

    if (!learners.length) {
        container.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">👶</span>
                <h3>No learners yet</h3>
                <p>Learner accounts appear here once they're created.</p>
            </div>`;
        return;
    }

    const settingsById = await getLearnerSettingsMap(learners.map(l => l.id));
    const dailies = await Promise.all(learners.map(l => getDailyProgress(l.id, settingsById.get(l.id))));
    // Weekly retention is read-only measurement; a failure for one learner
    // shows "unavailable" there and never blocks the rest of the dashboard.
    const weekly = await Promise.all(learners.map(l =>
        getWeeklyRetention(l.id, settingsById.get(l.id)).catch(err => {
            console.error('Weekly retention failed for', l.display_name, err);
            return null;
        })));

    const cardsHTML = learners.map((l, i) => {
        const inner = learnerCardInner(l, dailies[i], settingsById.get(l.id), notice);
        if (isInactive(l.stats)) {
            // 0 XP or 0 words → collapsed; expand on demand.
            return `
                <details class="card learner-collapsed">
                    <summary style="display:flex;align-items:center;gap:0.75rem;cursor:pointer;list-style:none">
                        ${avatarHTML(l, 32)}
                        <div style="font-weight:600">${esc(l.display_name)}</div>
                        <span style="color:#999;font-size:0.82rem;margin-left:auto">No activity yet ▾</span>
                    </summary>
                    <div style="margin-top:1rem">${inner}</div>
                </details>`;
        }
        return `<div class="card">${inner}</div>`;
    }).join('');

    const compareBtn = learners.length >= 2
        ? `<a href="#/learner/compare/${learners[1].id}" class="btn btn-secondary btn-sm" style="margin-left:auto">⚔️ Compare learners</a>`
        : '';

    const activeLearners = learners.filter(l => !isInactive(l.stats));

    container.innerHTML = `
        <div style="max-width:800px;margin:0 auto">
            <div style="display:flex;align-items:center;gap:1rem;margin-bottom:1.5rem;flex-wrap:wrap">
                <h2 style="margin:0">Parent Dashboard</h2>
                ${compareBtn}
            </div>

            ${cardsHTML}

            ${retentionWeeklyHTML(learners, weekly)}

            ${activeLearners.length ? `
            <div class="card" style="margin-top:1rem">
                <h3 style="margin:0 0 1rem">Recent Activity (last 7 days)</h3>
                <div id="activityChart" style="position:relative;height:200px">
                    <canvas id="activityCanvas"></canvas>
                </div>
            </div>` : ''}
        </div>`;

    attachHistoryToggles(container, settingsById);
    attachDailyGoalForms(container);
    if (activeLearners.length) loadChart(activeLearners);
}

// ── Weekly retention (deferred #5a, measure-first) ─────────────────────────
// First attempt of the day on words added 7+/30+ days earlier, last 8
// Mon–Sun weeks, per learner, always with n. Interpretation is deliberately
// conservative: collect 2–4 weeks before changing rewards or targets.

function retentionStatText(stat) {
    if (!stat || stat.pct == null) return '— (n=0)';
    return `${stat.pct}% · ${stat.correct}/${stat.total}`;
}

function retentionChip(label, stat, extraClass = '') {
    const small = stat && stat.total > 0 && stat.total < 10;
    return `<div class="retention-chip ${extraClass}${small ? ' retention-small-n' : ''}">
        <div class="retention-chip-label">${label}</div>
        <div class="retention-chip-value">${retentionStatText(stat)}</div>
    </div>`;
}

function retentionWeekColumn(week) {
    const r7 = week.retention7;
    const r30 = week.retention30;
    const [, m, d] = week.start.split('-').map(Number);
    const height = r7.pct == null ? 0 : Math.max(4, r7.pct);
    const small = r7.total > 0 && r7.total < 10;
    const title = `Week of ${week.start}${week.isCurrent ? ' (current, partial)' : ''}: `
        + `7d+ ${retentionStatText(r7)} · 30d+ ${retentionStatText(r30)}`;
    return `<div class="retention-week${week.isCurrent ? ' retention-week-current' : ''}" title="${title}">
        <div class="retention-week-pct${small || r7.pct == null ? ' retention-muted' : ''}">${r7.pct == null ? '—' : r7.pct + '%'}</div>
        <div class="retention-bar-track" role="img" aria-label="${title}">
            <div class="retention-bar${small ? ' retention-bar-small-n' : ''}" style="height:${height}%"></div>
        </div>
        <div class="retention-week-date">${m}/${d}${week.isCurrent ? '*' : ''}</div>
        <div class="retention-week-n">n=${r7.total}</div>
        <div class="retention-week-30">30d+ ${r30.pct == null ? '—' : r30.pct + '%'}<br>n=${r30.total}</div>
    </div>`;
}

function retentionLearnerHTML(l, weekly) {
    if (!weekly) {
        return `<div class="retention-learner">
            <div class="retention-learner-head">${avatarHTML(l, 32)}<strong>${esc(l.display_name)}</strong></div>
            <p class="retention-note">Weekly retention unavailable right now — the rest of the dashboard is unaffected.</p>
        </div>`;
    }
    const s = weekly.summary;
    const noData = s.retention7.total === 0;
    return `<div class="retention-learner">
        <div class="retention-learner-head">
            ${avatarHTML(l, 32)}<strong>${esc(l.display_name)}</strong>
            <span class="retention-target-note">target ${weekly.dailyNewWords}/day</span>
        </div>
        <div class="retention-chips">
            ${retentionChip('🧠 7d+ · 8 weeks', s.retention7)}
            ${retentionChip('🌳 30d+ · 8 weeks', s.retention30)}
            ${retentionChip('🎯 Target words · 7d+', s.target7)}
            ${retentionChip('✨ Bonus words · 7d+', s.bonus7, 'retention-chip-bonus')}
        </div>
        ${noData
            ? '<p class="retention-note">No 7d+ first attempts in the last 8 weeks yet — this fills in as older words get practised.</p>'
            : `<div class="retention-weeks">${weekly.weeks.map(retentionWeekColumn).join('')}</div>
               <p class="retention-note">Bars = 7d+ by week (Mon start, * = current partial week); faded bars have n&lt;10. `
               + `30d+ is the stricter subset shown under each week. `
               + `Bonus vs target (30d+): target ${retentionStatText(s.target30)} · bonus ${retentionStatText(s.bonus30)}.</p>`}
    </div>`;
}

function retentionWeeklyHTML(learners, weekly) {
    return `<div class="card retention-card">
        <h3 style="margin:0 0 0.5rem">🧠 Weekly retention — last 8 weeks</h3>
        <p class="retention-intro">First attempt of the day on words added <strong>7+ days</strong> (or <strong>30+ days</strong>)
            earlier — remembering later, not same-day practice. Every figure shows its sample size (n).</p>
        <p class="retention-collect">📏 <strong>Collect 2–4 weeks before changing rewards or targets.</strong>
            This view changes nothing. Read <strong>n first</strong>: small samples swing a lot, so one week
            (especially n&lt;10) is noise, not a trend. Bonus words are those added beyond the daily target,
            classified with the <em>current</em> target — changing a target reclassifies history.</p>
        ${learners.map((l, i) => retentionLearnerHTML(l, weekly[i])).join('')}
    </div>`;
}

// ── Learner card ────────────────────────────────────────────────────────────

function learnerCardInner(l, daily, settings, notice) {
    const s        = l.stats;
    const rank     = getRankInfo(s.sun);
    const missions = buildMissions(daily, settings);
    const allDone  = allMissionsDone(missions);
    const noticeText = notice?.learnerId === l.id ? notice.text : '';
    const noticeColor = notice?.learnerId === l.id
        ? (notice.kind === 'success' ? '#237a3b' : '#b42318')
        : '#666';
    const newId = `daily-new-${l.id}`;
    const olderId = `daily-older-${l.id}`;
    const passId = `daily-pass-${l.id}`;
    const preview = goalPreview(settings);
    // Only a learner with no saved learner_settings row gets this warning:
    // the defaults are silently in effect for them. A read error
    // (source 'default-error') must not claim goals were never saved.
    // The suggested button reuses the fill-only .goal-preset handler —
    // nothing is saved until the parent presses Save goals.
    const noSavedGoalsWarning = settings.source === 'default-no-row' ? `
            <div role="note" style="background:#fff8e1;border:1px solid #f0d48a;border-radius:8px;padding:0.65rem 0.75rem;margin-bottom:0.75rem;font-size:0.82rem;color:#6b5410">
                ⚠️ <strong>No saved goals yet</strong> — the defaults
                (${settings.dailyNewWords} new / ${settings.dailyOlderWords} older / ${settings.missionPassPct}% pass)
                are in effect for ${esc(l.display_name)}.
                Suggested starter goals: <strong>6 new / 12 older / 80% pass</strong>.
                <div style="margin-top:0.5rem">
                    <button type="button" class="btn btn-secondary btn-sm goal-preset" data-new="6" data-older="12" data-pass="80">🧸 Use suggested 6/12/80%</button>
                    <span style="margin-left:0.4rem">Fills the form only — press Save goals to apply.</span>
                </div>
            </div>` : '';

    return `
        <div style="display:flex;align-items:center;gap:0.75rem;margin-bottom:1rem">
            ${avatarHTML(l, 44)}
            <div>
                <div style="font-weight:600;font-size:1.05rem">${esc(l.display_name)}</div>
                <span class="level-badge" style="font-size:0.75rem">${rank.emoji} ${rank.name}</span>
            </div>
        </div>
        <div class="stat-cards" style="margin-bottom:1rem">
            <div class="stat-card"><div class="stat-icon">☀️</div><div class="stat-value">${s.sun}</div><div class="stat-label">Sunlight</div></div>
            <div class="stat-card"><div class="stat-icon">📚</div><div class="stat-value">${s.words}</div><div class="stat-label">Words</div></div>
            <div class="stat-card"><div class="stat-icon">⭐</div><div class="stat-value">${s.mastered}</div><div class="stat-label">Mastered</div></div>
            <div class="stat-card"><div class="stat-icon">🎯</div><div class="stat-value">${s.accuracy}%</div><div class="stat-label">Accuracy</div></div>
            <div class="stat-card" title="First attempt of the day on words added 7+ days earlier, last 30 days — remembering later, not same-day practice"><div class="stat-icon">🧠</div><div class="stat-value">${s.retention?.pct == null ? '—' : s.retention.pct + '%'}</div><div class="stat-label">Retention 7d+${s.retention?.total ? ` (n=${s.retention.total})` : ''}</div></div>
        </div>
        <div class="section-label">Today's Missions ${allDone ? '🎉' : ''}</div>
        ${renderMissionList(missions, { readOnly: true })}
        <form class="daily-goals-form" data-id="${l.id}" style="margin-top:1rem;padding:1rem;border:1px solid #e8e8e8;border-radius:12px">
            <h4 style="margin:0 0 0.75rem">Daily goals</h4>
            ${noSavedGoalsWarning}
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:0.65rem">
                <label for="${newId}" style="display:grid;gap:0.3rem;font-size:0.82rem;color:#555">
                    New words/day
                    <input id="${newId}" name="dailyNewWords" type="number" min="1" max="50" step="1" required value="${settings.dailyNewWords}"
                           style="width:100%;min-height:42px;padding:0.55rem;border:1px solid #ccc;border-radius:8px;font:inherit">
                </label>
                <label for="${olderId}" style="display:grid;gap:0.3rem;font-size:0.82rem;color:#555">
                    Older words/day
                    <input id="${olderId}" name="dailyOlderWords" type="number" min="0" max="60" step="1" required value="${settings.dailyOlderWords}"
                           style="width:100%;min-height:42px;padding:0.55rem;border:1px solid #ccc;border-radius:8px;font:inherit">
                </label>
                <label for="${passId}" style="display:grid;gap:0.3rem;font-size:0.82rem;color:#555">
                    Pass rate %
                    <input id="${passId}" name="missionPassPct" type="number" min="50" max="100" step="1" required value="${settings.missionPassPct}"
                           style="width:100%;min-height:42px;padding:0.55rem;border:1px solid #ccc;border-radius:8px;font:inherit">
                </label>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:0.65rem;margin-top:0.65rem">
                <label for="game-min-${l.id}" style="display:grid;gap:0.3rem;font-size:0.82rem;color:#555">
                    🚀 Game limit (min/day)
                    <input id="game-min-${l.id}" name="gameDailyMinutes" type="number" min="0" max="120" step="1" required value="${settings.gameDailyMinutes}"
                           style="width:100%;min-height:42px;padding:0.55rem;border:1px solid #ccc;border-radius:8px;font:inherit">
                </label>
                <label for="fishing-min-${l.id}" style="display:grid;gap:0.3rem;font-size:0.82rem;color:#555">
                    🎣 Fishing limit (min/day)
                    <input id="fishing-min-${l.id}" name="fishingDailyMinutes" type="number" min="0" max="60" step="1" required value="${settings.fishingDailyMinutes}"
                           style="width:100%;min-height:42px;padding:0.55rem;border:1px solid #ccc;border-radius:8px;font:inherit">
                </label>
                <label for="garden-min-${l.id}" style="display:grid;gap:0.3rem;font-size:0.82rem;color:#555">
                    🌷 Garden limit (min/day)
                    <input id="garden-min-${l.id}" name="gardenDailyMinutes" type="number" min="0" max="240" step="1" required value="${settings.gardenDailyMinutes}"
                           style="width:100%;min-height:42px;padding:0.55rem;border:1px solid #ccc;border-radius:8px;font:inherit">
                </label>
            </div>
            <p style="font-size:0.75rem;color:#888;margin:0.4rem 0 0">Garden, fishing and Tiny Lander open only after all missions pass. Limits count time in the activity each day; <b>0 = no limit</b>.</p>
            <div class="goal-presets" role="group" aria-label="Quick goal presets">
                <span>Quick presets:</span>
                <button type="button" class="btn btn-secondary btn-sm goal-preset" data-new="8" data-older="16" data-pass="80">💬 Wife · daily life 8/16/80%</button>
                <button type="button" class="btn btn-secondary btn-sm goal-preset" data-new="15" data-older="30" data-pass="90">🚀 Son 15/30/90%</button>
                <button type="button" class="btn btn-secondary btn-sm goal-preset" data-new="6" data-older="12" data-pass="80">🧸 Friend · starter 6/12/80%</button>
            </div>
            <div class="daily-goals-preview" aria-live="polite" style="font-size:0.82rem;color:#555;margin-top:0.65rem">${preview}</div>
            <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-top:0.65rem">
                <button type="submit" class="btn btn-primary btn-sm">Save goals</button>
                <span class="daily-goals-status" role="status" aria-live="polite" style="font-size:0.82rem;color:${noticeColor}">${esc(noticeText)}</span>
            </div>
            <p style="font-size:0.75rem;color:#888;margin:0.65rem 0 0">Applies today immediately. History is re-scored with current goals.</p>
        </form>
        <button class="history-toggle btn btn-secondary btn-sm" data-id="${l.id}" style="margin-top:0.75rem;font-size:0.8rem">📜 View mission history ▾</button>
        <div class="history-panel" id="history-${l.id}" style="display:none;margin-top:0.5rem"></div>`;
}

function goalPreview(settings) {
    const newPass = missionThreshold(settings.dailyNewWords, settings.missionPassPct);
    const lim = (m) => (m === 0 ? "no limit" : `${m} min`);
    const limits = `Limits/day: 🚀 game ${lim(settings.gameDailyMinutes)} · 🎣 fishing ${lim(settings.fishingDailyMinutes)} · 🌷 garden ${lim(settings.gardenDailyMinutes)}`;
    if (settings.dailyOlderWords === 0) {
        return `Pass: ${newPass} of ${settings.dailyNewWords}+ new · older practice off · extra words expand practice missions · ${limits}`;
    }
    const olderPass = missionThreshold(settings.dailyOlderWords, settings.missionPassPct);
    return `Pass: ${newPass} of ${settings.dailyNewWords}+ new · ${olderPass} of ${settings.dailyOlderWords} older · bonus words expand new practice and ease older goal · ${limits}`;
}

function attachDailyGoalForms(container) {
    container.querySelectorAll('.daily-goals-form').forEach(form => {
        const preview = form.querySelector('.daily-goals-preview');
        const status = form.querySelector('.daily-goals-status');
        const fields = {
            dailyNewWords: form.elements.namedItem('dailyNewWords'),
            dailyOlderWords: form.elements.namedItem('dailyOlderWords'),
            missionPassPct: form.elements.namedItem('missionPassPct'),
            gameDailyMinutes: form.elements.namedItem('gameDailyMinutes'),
            fishingDailyMinutes: form.elements.namedItem('fishingDailyMinutes'),
            gardenDailyMinutes: form.elements.namedItem('gardenDailyMinutes'),
        };
        const values = () => ({
            dailyNewWords: fields.dailyNewWords.valueAsNumber,
            dailyOlderWords: fields.dailyOlderWords.valueAsNumber,
            missionPassPct: fields.missionPassPct.valueAsNumber,
            gameDailyMinutes: fields.gameDailyMinutes.valueAsNumber,
            fishingDailyMinutes: fields.fishingDailyMinutes.valueAsNumber,
            gardenDailyMinutes: fields.gardenDailyMinutes.valueAsNumber,
        });
        const valid = ({ dailyNewWords, dailyOlderWords, missionPassPct, gameDailyMinutes, fishingDailyMinutes, gardenDailyMinutes }) =>
            Number.isInteger(dailyNewWords) && dailyNewWords >= 1 && dailyNewWords <= 50 &&
            Number.isInteger(dailyOlderWords) && dailyOlderWords >= 0 && dailyOlderWords <= 60 &&
            Number.isInteger(missionPassPct) && missionPassPct >= 50 && missionPassPct <= 100 &&
            Number.isInteger(gameDailyMinutes) && gameDailyMinutes >= 0 && gameDailyMinutes <= 120 &&
            Number.isInteger(fishingDailyMinutes) && fishingDailyMinutes >= 0 && fishingDailyMinutes <= 60 &&
            Number.isInteger(gardenDailyMinutes) && gardenDailyMinutes >= 0 && gardenDailyMinutes <= 240;

        form.querySelectorAll('.goal-preset').forEach((b) => b.addEventListener('click', () => {
            fields.dailyNewWords.value = b.dataset.new;
            fields.dailyOlderWords.value = b.dataset.older;
            fields.missionPassPct.value = b.dataset.pass;
            form.dispatchEvent(new Event('input', { bubbles: true }));
            status.textContent = 'Preset filled in — press Save goals to apply.';
            status.style.color = '#666';
        }));
        form.addEventListener('input', () => {
            const settings = values();
            preview.textContent = valid(settings)
                ? goalPreview(settings)
                : 'Enter whole numbers within the allowed ranges.';
            status.textContent = '';
        });

        form.addEventListener('submit', async event => {
            event.preventDefault();
            const settings = values();
            if (!valid(settings)) {
                status.textContent = 'Check the values and try again.';
                status.style.color = '#b42318';
                return;
            }

            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            status.style.color = '#666';
            status.textContent = 'Saving…';
            try {
                await saveLearnerSettings(form.dataset.id, settings);
                await render(container, {
                    learnerId: form.dataset.id,
                    text: 'Saved. Goals are active today.',
                    kind: 'success',
                });
            } catch (error) {
                status.textContent = `Could not save goals: ${error.message || error}`;
                status.style.color = '#b42318';
            } finally {
                button.disabled = false;
            }
        });
    });
}

function avatarHTML(l, size) {
    const initial = (l.display_name || '?')[0].toUpperCase();
    const face    = l.avatar_emoji || initial;
    return `<div class="avatar${l.avatar_emoji ? ' avatar-emoji' : ''}" style="background:${l.avatar_color || '#007BFF'};width:${size}px;height:${size}px;font-size:${size > 36 ? '1.1rem' : '0.85rem'}">${face}</div>`;
}

// ── Mission history (lazy-loaded per learner) ───────────────────────────────

function attachHistoryToggles(container, settingsById) {
    container.querySelectorAll('.history-toggle').forEach(btn => {
        btn.addEventListener('click', async () => {
            const panel = document.getElementById(`history-${btn.dataset.id}`);
            if (!panel) return;
            const open = panel.style.display !== 'none';
            if (open) {
                panel.style.display = 'none';
                btn.textContent = '📜 View mission history ▾';
                return;
            }
            btn.textContent = '📜 Hide mission history ▴';
            panel.style.display = 'block';
            if (!panel.dataset.loaded) {
                panel.innerHTML = `<p style="color:#999;font-size:0.82rem;margin:0.25rem 0">Loading…</p>`;
                const history = await getMissionHistory(btn.dataset.id, 14, settingsById.get(btn.dataset.id));
                panel.innerHTML = renderHistory(history);
                panel.dataset.loaded = '1';
            }
        });
    });
}

function renderHistory(history) {
    const rows = (history || []).filter(d => d.hasActivity);
    if (!rows.length) return `<p style="color:#999;font-size:0.82rem;margin:0.25rem 0">No activity in the last 14 days.</p>`;

    const body = rows.map(d => `
        <div style="display:flex;align-items:center;gap:0.5rem;padding:0.4rem 0;border-bottom:1px solid #f2f2f2;font-size:0.8rem">
            <span style="width:5.5rem;color:#555;font-weight:500;flex-shrink:0">${formatDate(d.date)}</span>
            <span style="color:#666;flex:1">📚 ${d.wordsAdded} · 💧 ${d.reviewsNew} · 📖 ${d.meaning} · ✍️ ${d.spelling} · 🔁 ${d.reviewsCurve}</span>
            <span style="flex-shrink:0">${d.coreDone ? '✅' : '·'}</span>
        </div>`).join('');

    return `
        <div style="font-size:0.72rem;color:#aaa;margin-bottom:0.25rem">📚 added · 💧 new reviews · 📖 meaning · ✍️ spelling · 🔁 older reviews · ✅ goals met</div>
        ${body}`;
}

// ── Activity chart ──────────────────────────────────────────────────────────

async function loadChart(learners) {
    if (typeof Chart === 'undefined') {
        await loadScript('https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js');
    }

    const days = 7;
    const now  = new Date();

    const buckets = [];
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        let label;
        if (i === 0)      label = 'Today';
        else if (i === 1) label = 'Yest.';
        else              label = d.toLocaleDateString('en', { weekday: 'short' });
        buckets.push({ ymd: localYMD(d), label });
    }
    const labels    = buckets.map(b => b.label);
    const bucketMap = new Map(buckets.map((b, i) => [b.ymd, i]));
    const cutoff    = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));

    const datasets = await Promise.all(learners.map(async (l) => {
        const { data: tests } = await supabase
            .from('test_results')
            .select('tested_at')
            .eq('user_id', l.id)
            .gte('tested_at', cutoff.toISOString());

        const counts = new Array(days).fill(0);
        (tests || []).forEach(t => {
            const idx = bucketMap.get(localYMD(new Date(t.tested_at)));
            if (idx !== undefined) counts[idx]++;
        });

        const color = l.avatar_color || '#007BFF';
        return { label: l.display_name, data: counts, borderColor: color, backgroundColor: color + '33', fill: true, tension: 0.3 };
    }));

    const ctx = document.getElementById('activityCanvas');
    if (!ctx) return;

    activityChart?.destroy();
    activityChart = new Chart(ctx, {
        type: 'line',
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'top' } },
            scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } },
        },
    });
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
    });
}

function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function formatDate(dateStr) {
    const today    = new Date();
    const todayStr = localYMD(today);
    const yestStr  = localYMD(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
    if (dateStr === todayStr) return 'Today';
    if (dateStr === yestStr)  return 'Yesterday';
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function esc(str) {
    return String(str ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
