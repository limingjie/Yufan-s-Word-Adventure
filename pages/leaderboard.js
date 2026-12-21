import { supabase } from '../js/supabase.js';
import { getCurrentUser } from '../js/auth.js';
import { computeSunlight } from '../js/lib/growth.js';
import { getBonusEarningForUser, fetchAllRows } from '../js/db.js';

const TABS = [
    { key: 'sun',     label: 'Sunlight', icon: '☀️' },
    { key: 'words',   label: 'Words',    icon: '📚' },
    { key: 'mastered', label: 'Mastered', icon: '⭐' },
    { key: 'streak',  label: 'Streak',   icon: '🔥' },
];

export async function render(container) {
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div>`;

    const [user, learnersResult] = await Promise.all([
        getCurrentUser(),
        supabase.from('profiles').select('id,display_name,avatar_color,avatar_emoji').eq('role', 'learner').eq('is_public', true),
    ]);

    if (learnersResult.error) {
        container.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">⚠️</span>
                <h3>Couldn't load the leaderboard</h3>
                <p>${esc(learnersResult.error.message || "Please check your connection and try again.")}</p>
                <button class="btn btn-primary" onclick="location.reload()">Try again</button>
            </div>`;
        return;
    }
    const learners = learnersResult.data || [];

    if (learners.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">🏆</span>
                <h3>No public learners yet</h3>
                <p>Enable your profile in <a href="#/learner/settings">Settings</a> to appear here.</p>
            </div>`;
        return;
    }

    // Fetch stats for all public learners in parallel
    const stats = await Promise.all(learners.map(l => fetchStats(l.id)));
    const rows  = learners.map((l, i) => ({ ...l, ...stats[i] }));

    let activeTab = 'sun';

    function renderTab() {
        const sorted = [...rows].sort((a, b) => {
            if (activeTab === 'sun')     return b.sun - a.sun;
            if (activeTab === 'words')   return b.words - a.words;
            if (activeTab === 'mastered') return b.mastered - a.mastered;
            return b.streak - a.streak;
        });

        const col = {
            sun:     r => `☀️ ${r.sun}`,
            words:   r => `${r.words} words`,
            mastered: r => `${r.mastered} mastered`,
            streak:  r => `${r.streak} days`,
        };

        const rowsHTML = sorted.map((r, i) => {
            const isMe    = r.id === user?.id;
            const initial = (r.display_name || '?')[0].toUpperCase();
            const face    = r.avatar_emoji || initial;
            const medal   = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : null;

            return `
                <div class="leaderboard-row${isMe ? ' me' : ''}">
                    <span class="leaderboard-rank${i < 3 ? ' gold' : ''}">${medal || (i + 1)}</span>
                    <div class="avatar${r.avatar_emoji ? ' avatar-emoji' : ''}" style="background:${r.avatar_color || '#007BFF'};width:34px;height:34px;font-size:0.85rem">${face}</div>
                    <span style="font-weight:${isMe ? '600' : '400'}">${esc(r.display_name)}${isMe ? ' (you)' : ''}</span>
                    <span class="leaderboard-score">${col[activeTab](r)}</span>
                </div>`;
        }).join('');

        const errNote = rows.some((r) => r.statsError)
            ? `<p style="color:#b42318;font-size:0.85rem">⚠️ Some scores couldn't load — numbers may be incomplete.</p>` : '';
        document.getElementById('leaderboardBody').innerHTML = errNote + (rowsHTML || `
            <div class="empty-state"><span class="empty-icon">📊</span><h3>No data yet</h3><p>Complete some reviews to appear here.</p></div>`);

        document.querySelectorAll('.leaderboard-tab').forEach(t => {
            t.classList.toggle('active', t.dataset.tab === activeTab);
        });
    }

    const tabsHTML = TABS.map(t =>
        `<button class="leaderboard-tab${activeTab === t.key ? ' active' : ''}" data-tab="${t.key}">${t.icon} ${t.label}</button>`
    ).join('');

    container.innerHTML = `
        <div style="max-width:560px;margin:0 auto">
            <h2 style="margin-bottom:1.25rem">Leaderboard</h2>
            <div class="leaderboard-tabs">${tabsHTML}</div>
            <div id="leaderboardBody"></div>
        </div>`;

    document.querySelectorAll('.leaderboard-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            activeTab = btn.dataset.tab;
            renderTab();
        });
    });

    renderTab();
}

async function fetchStats(userId) {
    const [wordsRes, testsTakenRes, testsCorrectRes, masteredRes, streakRes, bonus] = await Promise.all([
        supabase.from('words').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('deleted_at', null),
        supabase.from('test_results').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        supabase.from('test_results').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('correct', true),
        supabase.from('review_schedule').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('review_level', 4),
        fetchStreak(userId),
        getBonusEarningForUser(userId),
    ]);

    const statsError = [wordsRes, testsTakenRes, testsCorrectRes, masteredRes]
        .find((r) => r.error)?.error?.message || null;
    const wordsAdded  = wordsRes.count || 0;
    const testsTaken  = testsTakenRes.count || 0;
    const testsCorrect = testsCorrectRes.count || 0;
    const sun         = computeSunlight({ wordsAdded, testsTaken, testsCorrect, bonusSun: bonus.extraSun });
    const mastered    = masteredRes.count || 0;

    return { sun, words: wordsAdded, mastered, streak: streakRes, statsError };
}

async function fetchStreak(userId) {
    // Paginated: unpaginated selects cap at 1000 rows (newest first via
    // the DESC indexes), truncating big learners' streak history.
    const [wordRows, testRows] = await Promise.all([
        fetchAllRows(supabase.from('words').select('id, created_at').eq('user_id', userId)
            .order('created_at', { ascending: true }).order('id', { ascending: true })),
        fetchAllRows(supabase.from('test_results').select('id, tested_at').eq('user_id', userId)
            .order('tested_at', { ascending: true }).order('id', { ascending: true })),
    ]);

    // Local calendar dates, consistent with Home/missions (was UTC, which
    // disagreed near midnight in Vancouver).
    const localYMD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dates = new Set();
    for (const w of wordRows) if (w.created_at) dates.add(localYMD(new Date(w.created_at)));
    for (const t of testRows) if (t.tested_at) dates.add(localYMD(new Date(t.tested_at)));

    if (dates.size === 0) return 0;
    const sorted = [...dates].sort((a, b) => (a < b ? 1 : -1));
    const now = new Date();
    const today = localYMD(now);
    const yesterday = localYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    if (sorted[0] !== today && sorted[0] !== yesterday) return 0;
    let streak = 0;
    const cursor = new Date(sorted[0] + 'T12:00:00');
    for (const date of sorted) {
        if (date === localYMD(cursor)) {
            streak++;
            cursor.setDate(cursor.getDate() - 1);
        } else break;
    }
    return streak;
}

function esc(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
