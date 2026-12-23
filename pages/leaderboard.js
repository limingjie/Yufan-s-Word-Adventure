import { supabase } from '../js/supabase.js';
import { getCurrentProfile, getCurrentUser } from '../js/auth.js';
import { computeSunlight, getRankInfo, getRankProgress } from '../js/lib/growth.js';
import { fetchAllRows } from '../js/db.js';
import { computeBonusEarning } from '../js/lib/bonus.js';
import { computeCoins, isOneOffItem, itemCost } from '../js/lib/coins.js';
import { ACHIEVEMENTS } from '../js/lib/achievements.js';
import {
    DEFAULT_LEARNER_SETTINGS,
    buildMissions,
    dynamicTargets,
    normalizeLearnerSettings,
} from '../js/lib/missions.js';
import { firstAttemptRetention } from '../js/lib/questions.js';
import { showLoading } from '../js/lib/loading.js';

const PERIODS = [
    { key: 'all', label: 'All time', icon: '🏆', sort: 'sun' },
    { key: 'week', label: 'This week', icon: '📅', sort: 'week' },
    { key: 'today', label: 'Today', icon: '🌞', sort: 'today' },
];

const SORTS = [
    { key: 'sun', label: '☀️ Sunlight' },
    { key: 'week', label: '📅 Week new + reviews' },
    { key: 'today', label: '🌞 Today new + reviews' },
    { key: 'words', label: '📚 Total words' },
    { key: 'mastered', label: '⭐ Mastered' },
    { key: 'streak', label: '🔥 Streak' },
    { key: 'coins', label: '🪙 Coins left' },
    { key: 'coinsEarned', label: '🪙 Coins earned total' },
    { key: 'missions', label: '✅ Missions today' },
    { key: 'retention', label: '🧠 Retention 7d+' },
];

export async function render(container) {
    showLoading(container, { label: 'Loading everyone’s progress…', onRetry: () => render(container) });

    const [user, profile, learnersResult] = await Promise.all([
        getCurrentUser(),
        getCurrentProfile(),
        // Never select email or other private profile fields for this page.
        fetchLearnerProfiles(),
    ]);

    if (learnersResult.error) {
        container.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">⚠️</span>
                <h3>Couldn't load the leaderboard</h3>
                <p>${esc(learnersResult.error.message || 'Please check your connection and try again.')}</p>
                <button class="btn btn-primary" onclick="location.reload()">Try again</button>
            </div>`;
        return;
    }

    const isParent = profile?.role === 'parent';
    // RLS already limits profile rows; this client filter is defence in depth.
    // Learners see public learners plus themselves. Parents see everyone.
    const learners = (learnersResult.data || []).filter((learner) =>
        isParent || learner.is_public || learner.id === user?.id);

    if (learners.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">🏆</span>
                <h3>No public learners yet</h3>
                <p>Enable your profile in <a href="#/learner/settings">Settings</a> to appear here.</p>
            </div>`;
        return;
    }

    const settingsById = await fetchVisibleSettings(learners.map((l) => l.id), user?.id, isParent);
    const rows = await Promise.all(learners.map(async (learner) => {
        const settingInfo = settingsById.get(learner.id) || {
            settings: { ...DEFAULT_LEARNER_SETTINGS },
            exact: false,
        };
        try {
            return {
                ...learner,
                ...(await fetchStats(learner.id, settingInfo.settings)),
                settings: settingInfo.settings,
                settingsExact: settingInfo.exact,
                statsError: null,
            };
        } catch (err) {
            console.error('Could not load leaderboard stats for learner:', err);
            return {
                ...learner,
                ...emptyStats(),
                settings: settingInfo.settings,
                settingsExact: settingInfo.exact,
                statsError: err?.message || 'Stats unavailable',
            };
        }
    }));

    let activePeriod = 'all';
    let activeSort = 'sun';

    container.innerHTML = `
        <div class="leaderboard-rich">
            <div class="leaderboard-heading">
                <div>
                    <h2>Leaderboard</h2>
                    <p>See everyone’s learning, garden, streaks and badges.</p>
                </div>
                <label class="leaderboard-sort">
                    <span>Sort by</span>
                    <select id="leaderboardSort" aria-label="Sort leaderboard">
                        ${SORTS.map((s) => `<option value="${s.key}">${s.label}</option>`).join('')}
                    </select>
                </label>
            </div>
            <div class="leaderboard-tabs leaderboard-period-tabs" role="tablist" aria-label="Leaderboard period">
                ${PERIODS.map((p) => `
                    <button class="leaderboard-tab${activePeriod === p.key ? ' active' : ''}"
                        data-period="${p.key}" role="tab" aria-selected="${activePeriod === p.key}">
                        ${p.icon} ${p.label}
                    </button>`).join('')}
            </div>
            <div id="leaderboardBody"></div>
            <p class="leaderboard-privacy-note">
                🔒 Private learners are hidden from other learners${isParent ? ' — as parent, you can see everyone' : ''}.
                Gardens are private by default; a learner chooses in Settings whether others may visit.
                Daily goals are exact for you${isParent ? ' and every learner' : ''}; another learner’s goal is private,
                so their mission count is estimated with the standard goal.
            </p>
        </div>`;

    const sortSelect = container.querySelector('#leaderboardSort');

    function renderCards() {
        const sorted = [...rows].sort((a, b) => compareRows(a, b, activeSort));
        const body = container.querySelector('#leaderboardBody');
        const errorNote = rows.some((r) => r.statsError)
            ? `<p class="leaderboard-error">⚠️ Some progress couldn't load — those cards may be incomplete.</p>`
            : '';
        body.innerHTML = errorNote + `<div class="leaderboard-card-grid">${
            sorted.map((row, index) => learnerCard(row, index, user?.id, activePeriod, isParent)).join('')
        }</div>`;

        container.querySelectorAll('[data-period]').forEach((tab) => {
            const active = tab.dataset.period === activePeriod;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', String(active));
        });
        sortSelect.value = activeSort;
    }

    container.querySelectorAll('[data-period]').forEach((btn) => {
        btn.addEventListener('click', () => {
            activePeriod = btn.dataset.period;
            activeSort = PERIODS.find((p) => p.key === activePeriod)?.sort || 'sun';
            renderCards();
        });
    });
    sortSelect.addEventListener('change', () => {
        activeSort = sortSelect.value;
        renderCards();
    });

    renderCards();
}

// garden_public: learner-controlled Visit Garden visibility, private by
// default, separate from leaderboard is_public. Graceful before the column
// exists (tmp SQL not run): every garden reads as private.
async function fetchLearnerProfiles() {
    const cols = 'id,display_name,avatar_color,avatar_emoji,is_public,garden_public';
    const result = await supabase.from('profiles').select(cols).eq('role', 'learner');
    if (!result.error) return result;
    if (result.error.code !== '42703' && result.error.code !== 'PGRST204') return result;
    const fallback = await supabase.from('profiles')
        .select('id,display_name,avatar_color,avatar_emoji,is_public')
        .eq('role', 'learner');
    if (fallback.data) fallback.data = fallback.data.map((l) => ({ ...l, garden_public: false }));
    return fallback;
}

async function fetchVisibleSettings(ids, currentUserId, isParent) {
    const result = new Map(ids.map((id) => [id, {
        settings: { ...DEFAULT_LEARNER_SETTINGS },
        // No settings row still means the defaults are the learner's effective
        // settings, but only self/parent are allowed to know that. Other
        // learners' rows are hidden by RLS, so their target stays an estimate.
        exact: isParent || id === currentUserId,
    }]));
    if (!ids.length) return result;

    const { data, error } = await supabase
        .from('learner_settings')
        .select('user_id,daily_new_words_target,daily_older_words_target,mission_pass_pct')
        .in('user_id', ids);
    if (error) {
        console.error('Could not read visible learner settings:', error);
        return result;
    }
    for (const row of data || []) {
        result.set(row.user_id, { settings: normalizeLearnerSettings(row), exact: true });
    }
    return result;
}

async function fetchStats(userId, settings) {
    // Every history query is paginated. A plain select caps at 1,000 rows,
    // which silently truncates learners with thousands of words/tests.
    const [words, tests, schedule, gardenItems, achievements, plantsCountRes, farmSalesRes] = await Promise.all([
        fetchAllRows(supabase.from('words')
            .select('id,created_at,deleted_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })),
        fetchAllRows(supabase.from('test_results')
            .select('id,word_id,test_type,correct,tested_at,response')
            .eq('user_id', userId)
            .order('tested_at', { ascending: true })
            .order('id', { ascending: true })),
        fetchAllRows(supabase.from('review_schedule')
            .select('word_id,review_level,next_review_date')
            .eq('user_id', userId)
            .order('word_id', { ascending: true })),
        fetchAllRows(supabase.from('garden_items')
            .select('id,item_code,col,grid_row')
            .eq('user_id', userId)
            .order('id', { ascending: true })),
        fetchAllRows(supabase.from('achievements')
            .select('achievement_code,earned_at')
            .eq('user_id', userId)
            .order('earned_at', { ascending: true })
            .order('achievement_code', { ascending: true })),
        supabase.from('garden_plants')
            .select('word_id', { count: 'exact', head: true })
            .eq('user_id', userId),
        // Farm sale income feeds the same derived coin balance as
        // getUserCoins. The table only exists after
        // sql/tmp_farm_seeds_cargo.sql runs; a missing table means no farm
        // income yet, so its error is ignored below.
        supabase.from('farm_sales').select('net').eq('user_id', userId),
    ]);
    if (plantsCountRes.error) throw plantsCountRes.error;

    return summarizeStats({
        words,
        tests,
        schedule,
        gardenItems,
        achievements,
        gardenPlants: plantsCountRes.count || 0,
        farmSalesNet: farmSalesRes?.error
            ? 0
            : (farmSalesRes?.data || []).reduce((sum, s) => sum + (s.net || 0), 0),
        settings,
    });
}

export function summarizeStats({
    words = [],
    tests = [],
    schedule = [],
    gardenItems = [],
    achievements = [],
    gardenPlants = 0,
    farmSalesNet = 0,
    settings = DEFAULT_LEARNER_SETTINGS,
    now = new Date(),
} = {}) {
    const activeWords = words.filter((w) => w?.created_at && !w.deleted_at);
    const wordById = new Map(activeWords.map((w) => [w.id, w]));
    const testsTaken = tests.length;
    const testsCorrect = tests.filter((t) => t.correct).length;
    const bonus = computeBonusEarning({
        words,
        tests,
        dailyNewWords: settings.dailyNewWords,
        today: localYMD(now),
    });

    // Match the app's derived Sunlight/coin balances. Those formulas count
    // every word row ever added, including a later soft-deleted word, while
    // the visible "total words" below is the current non-deleted collection.
    const sun = computeSunlight({
        wordsAdded: words.length,
        testsTaken,
        testsCorrect,
        bonusSun: bonus.extraSun,
    });
    const parkingCells = new Set(gardenItems
        .filter((r) => r.item_code === 'parking' && r.col != null && r.grid_row != null)
        .map((r) => `${r.col}:${r.grid_row}`));
    const parkedCars = gardenItems
        .filter((r) => r.item_code === 'car' && r.col != null && r.grid_row != null)
        .filter((r) => parkingCells.has(`${r.col}:${r.grid_row}`)).length;
    const earnedCoins = computeCoins({
        wordsAdded: words.length,
        testsTaken,
        testsCorrect,
        badgeCount: achievements.length,
        parkedCars,
        bonusCoins: bonus.extraCoins + (farmSalesNet || 0),
    });
    const seenOneOff = new Set();
    const spentCoins = gardenItems.reduce((sum, item) => {
        if (isOneOffItem(item.item_code)) {
            if (seenOneOff.has(item.item_code)) return sum;
            seenOneOff.add(item.item_code);
        }
        return sum + itemCost(item.item_code);
    }, 0);

    const mastered = schedule.filter((row) =>
        Number(row.review_level) >= 4 && wordById.has(row.word_id)).length;
    const daily = dailyProgress(activeWords, tests, schedule, settings, now);
    const missions = buildMissions(daily, settings);
    const activity = activitySummary(activeWords, tests, now);
    const retention = firstAttemptRetention({ words: activeWords, tests, now });
    const badgeDetails = [...achievements]
        .sort((a, b) => String(b.earned_at || '').localeCompare(String(a.earned_at || '')))
        .map((row) => ({
            code: row.achievement_code,
            earnedAt: row.earned_at,
            ...(ACHIEVEMENTS[row.achievement_code] || {
                label: row.achievement_code,
                icon: '🏅',
            }),
        }));

    return {
        sun,
        rank: getRankInfo(sun),
        rankProgress: getRankProgress(sun),
        // Coins are derived, never stored: earned from history
        // (computeCoins, same as db.getUserCoins), spent = garden item
        // costs (one-off items counted once), remaining = earned - spent.
        coins: earnedCoins - spentCoins,
        coinsEarned: earnedCoins,
        coinsSpent: spentCoins,
        words: activeWords.length,
        mastered,
        accuracy: testsTaken ? Math.round((testsCorrect / testsTaken) * 100) : null,
        testsTaken,
        testsCorrect,
        streak: streakFromDates(activity.dates, now),
        todayAdded: daily.wordsAdded,
        todayTests: activity.today.tests,
        todayReviews: activity.today.tests,
        todayCorrect: activity.today.correct,
        todayActivity: activity.today.total,
        weekWords: activity.week.words,
        weekTests: activity.week.tests,
        weekReviews: activity.week.tests,
        weekCorrect: activity.week.correct,
        weekActivity: activity.week.total,
        weekActiveDays: activity.week.activeDays,
        last7Days: activity.last7Days,
        missionsDone: missions.filter((m) => m.done).length,
        missionsTotal: missions.length,
        missions,
        retention,
        gardenPlants,
        gardenItems: gardenItems.length,
        placedGardenItems: gardenItems.filter((r) => r.col != null && r.grid_row != null).length,
        badges: badgeDetails,
        badgeCount: badgeDetails.length,
        lastActive: activity.lastActive,
    };
}

function dailyProgress(activeWords, tests, schedule, settings, now) {
    const today = localYMD(now);
    const todayWords = activeWords.filter((w) => localYMD(new Date(w.created_at)) === today);
    const todayWordIds = new Set(todayWords.map((w) => w.id));
    const todayTests = tests.filter((t) => t.tested_at && localYMD(new Date(t.tested_at)) === today);
    const distinctCorrect = (type, pred = () => true) => new Set(
        todayTests.filter((t) => t.test_type === type && t.correct && pred(t.word_id)).map((t) => t.word_id),
    ).size;
    const isToday = (id) => todayWordIds.has(id);
    const isOlder = (id) => !todayWordIds.has(id);
    const accuracy = (rows) => rows.length
        ? Math.round((rows.filter((t) => t.correct).length / rows.length) * 100)
        : null;
    const tries = (type, pred = () => true) =>
        todayTests.filter((t) => t.test_type === type && pred(t.word_id)).length;
    const curveRows = todayTests.filter((t) => isOlder(t.word_id)
        && ['review', 'meaning', 'spelling', 'listening'].includes(t.test_type));
    const wordById = new Map(activeWords.map((w) => [w.id, w]));
    const due = schedule.filter((row) => row.next_review_date <= today && wordById.has(row.word_id));
    const bonusIds = new Set(todayWords.slice(settings.dailyNewWords).map((w) => w.id));

    return {
        wordsAdded: todayWords.length,
        reviewsNewDone: distinctCorrect('review', isToday),
        meaningQuizCount: distinctCorrect('meaning', isToday),
        spellingQuizCount: distinctCorrect('spelling', isToday),
        reviewsCurveDone: new Set(curveRows.filter((t) => t.correct).map((t) => t.word_id)).size,
        reviewsNewAcc: accuracy(todayTests.filter((t) => t.test_type === 'review' && isToday(t.word_id))),
        meaningAcc: accuracy(todayTests.filter((t) => t.test_type === 'meaning' && isToday(t.word_id))),
        spellingAcc: accuracy(todayTests.filter((t) => t.test_type === 'spelling' && isToday(t.word_id))),
        reviewsCurveAcc: accuracy(curveRows),
        reviewsNewTries: tries('review', isToday),
        meaningTries: tries('meaning', isToday),
        spellingTries: tries('spelling', isToday),
        reviewsCurveTries: curveRows.length,
        newDue: due.filter((row) => todayWordIds.has(row.word_id)).length,
        curveDue: Math.min(
            dynamicTargets(todayWords.length, settings).effectiveOlderTarget,
            due.filter((row) => !todayWordIds.has(row.word_id)).length,
        ),
        bonusRoundDone: new Set(todayTests
            .filter((t) => t.correct && bonusIds.has(t.word_id)
                && String(t.response || '').startsWith('bonus-round:'))
            .map((t) => t.word_id)).size,
        bonusRoundTries: todayTests.filter((t) => String(t.response || '').startsWith('bonus-round:')).length,
    };
}

function activitySummary(activeWords, tests, now) {
    const byDay = new Map();
    const dates = new Set();
    let lastActive = null;
    const add = (iso, kind, correct = false) => {
        if (!iso) return;
        const at = new Date(iso);
        if (Number.isNaN(at.getTime())) return;
        const ymd = localYMD(at);
        dates.add(ymd);
        if (!lastActive || at > lastActive) lastActive = at;
        const day = byDay.get(ymd) || { words: 0, tests: 0, correct: 0, total: 0 };
        day[kind] += 1;
        if (correct) day.correct += 1;
        day.total += 1;
        byDay.set(ymd, day);
    };
    activeWords.forEach((w) => add(w.created_at, 'words'));
    tests.forEach((t) => add(t.tested_at, 'tests', !!t.correct));

    const last7Days = [];
    for (let offset = 6; offset >= 0; offset--) {
        const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
        const ymd = localYMD(date);
        last7Days.push({
            ymd,
            label: date.toLocaleDateString(undefined, { weekday: 'narrow' }),
            title: date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
            ...(byDay.get(ymd) || { words: 0, tests: 0, correct: 0, total: 0 }),
        });
    }
    const week = last7Days.reduce((sum, day) => ({
        words: sum.words + day.words,
        tests: sum.tests + day.tests,
        correct: sum.correct + day.correct,
        total: sum.total + day.total,
        activeDays: sum.activeDays + (day.total > 0 ? 1 : 0),
    }), { words: 0, tests: 0, correct: 0, total: 0, activeDays: 0 });

    return {
        dates,
        lastActive,
        last7Days,
        week,
        today: last7Days[last7Days.length - 1],
    };
}

function streakFromDates(dates, now) {
    if (!dates.size) return 0;
    const sorted = [...dates].sort((a, b) => (a < b ? 1 : -1));
    const today = localYMD(now);
    const yesterday = localYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    if (sorted[0] !== today && sorted[0] !== yesterday) return 0;
    let streak = 0;
    const cursor = new Date(`${sorted[0]}T12:00:00`);
    for (const date of sorted) {
        if (date !== localYMD(cursor)) break;
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
}

function compareRows(a, b, sortKey) {
    const value = (row) => {
        if (sortKey === 'retention') return row.retention?.pct ?? -1;
        if (sortKey === 'missions') return row.missionsDone * 100 + row.todayActivity;
        return row[sortKey] ?? row.sun ?? 0;
    };
    return value(b) - value(a)
        || b.sun - a.sun
        || b.words - a.words
        || String(a.display_name || '').localeCompare(String(b.display_name || ''));
}

function learnerCard(row, index, currentUserId, period, isParent = false) {
    const isMe = row.id === currentUserId;
    // Garden visibility is the owner's choice (garden_public, default off).
    // Parent and owner always see it; everyone else only when turned on.
    // When private, garden-derived numbers (plants/items, coins left) are
    // masked instead of showing misleading zeroes from RLS-hidden rows.
    const gardenVisible = isParent || isMe || row.garden_public === true;
    const visitHref = isParent
        ? `#/parent/garden/visit/${encodeURIComponent(row.id)}`
        : `#/learner/garden/visit/${encodeURIComponent(row.id)}`;
    const visitHtml = isMe
        ? `<a class="btn btn-secondary btn-sm leaderboard-visit" href="#/learner/garden">🏡 My garden</a>`
        : gardenVisible
            ? `<a class="btn btn-primary btn-sm leaderboard-visit" href="${visitHref}">🏡 Visit garden</a>`
            : `<span class="leaderboard-private-garden" title="This learner has not turned on garden visiting">🔒 Private garden</span>`;
    const initial = (row.display_name || '?').trim().charAt(0).toUpperCase() || '?';
    const face = row.avatar_emoji || initial;
    const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `#${index + 1}`;
    const headline = period === 'week'
        ? `🌱 ${fmt(row.weekWords)} new · 🔁 ${fmt(row.weekReviews)} reviews`
        : period === 'today'
            ? `🌱 ${fmt(row.todayAdded)} new · 🔁 ${fmt(row.todayReviews)} reviews`
            : `☀️ ${fmt(row.sun)} Sunlight`;
    const nextRank = row.rank?.next
        ? `${fmt(Math.max(0, row.rank.next.minSun - row.sun))} to ${row.rank.next.emoji} ${esc(row.rank.next.name)}`
        : 'Highest rank reached 👑';
    const targetText = row.settingsExact
        ? `${fmt(row.todayAdded)} / ${fmt(row.settings.dailyNewWords)}`
        : `${fmt(row.todayAdded)} added`;
    const missionText = `${row.missionsDone} / ${row.missionsTotal}${row.settingsExact ? '' : ' est.'}`;
    const retentionText = row.retention?.pct == null
        ? '—'
        : `${row.retention.pct}%${row.retention.total ? ` (n=${row.retention.total})` : ''}`;
    // Paired bars with SEPARATE scales: new words (~15/day) would be
    // invisible on the reviews scale (~160-335/day) if stacked/shared.
    // Green scales to the busiest new-words day, teal to busiest reviews.
    const maxNew = Math.max(1, ...row.last7Days.map((day) => day.words));
    const maxReviews = Math.max(1, ...row.last7Days.map((day) => day.tests));
    const bars = row.last7Days.map((day) => {
        const h = (n, max) => n ? Math.max(8, Math.round((n / max) * 100)) : 0;
        return `
        <div class="leaderboard-day" title="${esc(day.title)}: ${day.words} new words · ${day.tests} reviews">
            <div class="leaderboard-day-pair">
                <div class="leaderboard-day-track"><span class="leaderboard-seg-new" style="height:${h(day.words, maxNew)}%"></span></div>
                <div class="leaderboard-day-track"><span class="leaderboard-seg-review" style="height:${h(day.tests, maxReviews)}%"></span></div>
            </div>
            <small>${esc(day.label)}</small>
            <strong class="leaderboard-day-new">${day.words || ''} new</strong>
            <strong class="leaderboard-day-rev">${day.tests || ''} rev</strong>
        </div>`;
    }).join('');
    const latestBadges = row.badges.slice(0, 4).map((badge) => `
        <span class="leaderboard-badge" title="${esc(badge.label)}${badge.earnedAt ? ` · ${esc(formatDate(badge.earnedAt))}` : ''}">
            ${esc(badge.icon)} ${esc(badge.label)}
        </span>`).join('');

    return `
        <article class="leaderboard-card${isMe ? ' me' : ''}">
            <header class="leaderboard-card-head">
                <span class="leaderboard-place" aria-label="Rank ${index + 1}">${medal}</span>
                <div class="avatar${row.avatar_emoji ? ' avatar-emoji' : ''} leaderboard-avatar"
                    style="background:${safeColor(row.avatar_color)}">${esc(face)}</div>
                <div class="leaderboard-identity">
                    <h3>${esc(row.display_name || 'Learner')}${isMe ? ' <span class="leaderboard-you">(you)</span>' : ''}</h3>
                    <p>${row.rank.emoji} ${esc(row.rank.name)} · Level ${row.rank.level}${row.is_public ? '' : ' · 🔒 Private'}</p>
                    <small>Last active ${esc(formatLastActive(row.lastActive))}</small>
                </div>
                <div class="leaderboard-headline">${headline}</div>
            </header>

            <div class="leaderboard-rank-progress" aria-label="Rank progress ${row.rankProgress}%">
                <div><span style="width:${row.rankProgress}%"></span></div>
                <small>☀️ ${fmt(row.sun)} · ${nextRank}</small>
            </div>

            <div class="leaderboard-stat-grid">
                ${gardenVisible
                    ? stat('🪙', `${fmt(row.coins)} left`, `Coins · ${fmt(row.coinsEarned)} earned total`)
                    : stat('🪙', '🔒', `Coins left private · ${fmt(row.coinsEarned)} earned total`)}
                ${stat('📚', fmt(row.words), 'Total words')}
                ${stat('⭐', fmt(row.mastered), 'Mastered')}
                ${stat('🔥', `${fmt(row.streak)}d`, 'Streak')}
                ${stat('🌱', targetText, row.settingsExact ? 'New today / goal' : 'New today')}
                ${stat('✅', missionText, 'Missions today')}
                ${stat('🧠', retentionText, 'Retention 7d+')}
                ${gardenVisible
                    ? stat('🏡', `${fmt(row.gardenPlants)} / ${fmt(row.gardenItems)}`, 'Plants / items')
                    : stat('🏡', '🔒', 'Garden private')}
                ${stat('🔁', fmt(row.todayReviews), 'Reviews today')}
            </div>

            <div class="leaderboard-week">
                <div class="leaderboard-week-head">
                    <strong>Last 7 days</strong>
                    <span>🌱 ${fmt(row.weekWords)} new · 🔁 ${fmt(row.weekReviews)} reviews · ${row.weekActiveDays}/7 active</span>
                </div>
                <div class="leaderboard-bars" aria-label="New words and reviews for the last seven days">${bars}</div>
                <div class="leaderboard-legend"><span><i class="leaderboard-seg-new"></i>New words (own scale)</span><span><i class="leaderboard-seg-review"></i>Reviews (own scale)</span></div>
            </div>

            <footer class="leaderboard-card-foot">
                <span>🎯 ${row.accuracy == null ? '—' : `${row.accuracy}%`} review accuracy · ${fmt(row.testsTaken)} reviews</span>
                <span>${gardenVisible ? `🌿 ${fmt(row.placedGardenItems)} placed in garden` : '🔒 Garden is private'}</span>
            </footer>
            <div class="leaderboard-visit-row">${visitHtml}</div>
            <div class="leaderboard-badges">${isMe && !isParent
                ? `<a class="leaderboard-badge-count" href="#/learner/achievements" title="See your medals & badges">🏅 ${fmt(row.badgeCount)} badge${row.badgeCount === 1 ? '' : 's'} →</a>`
                : `<span class="leaderboard-badge-count">🏅 ${fmt(row.badgeCount)} badge${row.badgeCount === 1 ? '' : 's'}</span>`}${latestBadges}</div>
            ${row.statsError ? '<p class="leaderboard-error">Some progress could not load.</p>' : ''}
        </article>`;
}

function stat(icon, value, label) {
    return `<div class="leaderboard-stat"><span>${icon}</span><strong>${esc(value)}</strong><small>${esc(label)}</small></div>`;
}

function emptyStats() {
    const rank = getRankInfo(0);
    return {
        sun: 0,
        rank,
        rankProgress: 0,
        coins: 0,
        coinsEarned: 0,
        coinsSpent: 0,
        words: 0,
        mastered: 0,
        accuracy: null,
        testsTaken: 0,
        testsCorrect: 0,
        streak: 0,
        todayAdded: 0,
        todayTests: 0,
        todayReviews: 0,
        todayCorrect: 0,
        todayActivity: 0,
        weekWords: 0,
        weekTests: 0,
        weekReviews: 0,
        weekCorrect: 0,
        weekActivity: 0,
        weekActiveDays: 0,
        last7Days: activitySummary([], [], new Date()).last7Days,
        missionsDone: 0,
        missionsTotal: 5,
        missions: [],
        retention: { pct: null, correct: 0, total: 0 },
        gardenPlants: 0,
        gardenItems: 0,
        placedGardenItems: 0,
        badges: [],
        badgeCount: 0,
        lastActive: null,
    };
}

function formatLastActive(date) {
    if (!date) return 'not yet';
    const today = localYMD(new Date());
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const ymd = localYMD(date);
    if (ymd === today) return 'today';
    if (ymd === localYMD(yesterdayDate)) return 'yesterday';
    return formatDate(date);
}

function formatDate(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmt(value) {
    return Number(value || 0).toLocaleString();
}

function safeColor(color) {
    return /^#[0-9a-f]{3,8}$/i.test(String(color || '')) ? color : '#007BFF';
}

function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
