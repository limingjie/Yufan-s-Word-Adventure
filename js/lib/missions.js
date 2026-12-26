// ============================================================================
// Daily missions — shared between learner home and parent dashboard
// ============================================================================
// Unlock model (NOT a strict sequential chain):
//   1. Add words        — always unlocked
//   2. Review new words  ┐
//   3. Meaning quiz      ├─ unlocked once mission 1 is complete; no order
//   4. Spelling quiz     ┘  dependency among themselves
//   5. Practice older words — always unlocked
//
// Missions 2–4 practice TODAY's new words, so their target scales with the
// number of words actually added today (a learner who adds 22 words must
// review/quiz all 22), but they only unlock after mission 1's goal is met.
//
// Mission 5 is the older-word mixed drill (pages/curve-drill.js): the SRS-due
// backlog of earlier words, practiced ~10/10/10 across review/meaning/spelling.
// Its progress = distinct older words answered correctly today in ANY of those
// three modalities (getDailyProgress.reviewsCurveDone).

export const DEFAULT_LEARNER_SETTINGS = Object.freeze({
    dailyNewWords: 15,
    dailyOlderWords: 30,
    missionPassPct: 85,
    // Daily time limits in minutes, parent-configurable per learner
    // (2026-12-25): Tiny Lander (game), fishing, and the garden itself.
    // All three activities open only once every daily mission is done at
    // the learner's pass rate. 0 minutes = the limit is off (unlimited).
    gameDailyMinutes: 10,
    fishingDailyMinutes: 5,
    gardenDailyMinutes: 10,
});

/** Seconds in a daily-limit setting; 0 minutes means unlimited (Infinity). */
export function dailyLimitSeconds(minutes) {
    const m = Number(minutes);
    if (!Number.isFinite(m) || m < 0) return Infinity;
    return m === 0 ? Infinity : m * 60;
}

const SETTING_RANGES = Object.freeze({
    dailyNewWords: [1, 50],
    dailyOlderWords: [0, 60],
    missionPassPct: [50, 100],
    gameDailyMinutes: [0, 120],
    fishingDailyMinutes: [0, 60],
    gardenDailyMinutes: [0, 240],
});

/** Normalize settings returned by the learner_settings table. */
export function normalizeLearnerSettings(row) {
    const columns = {
        dailyNewWords: 'daily_new_words_target',
        dailyOlderWords: 'daily_older_words_target',
        missionPassPct: 'mission_pass_pct',
        gameDailyMinutes: 'game_daily_minutes',
        fishingDailyMinutes: 'fishing_daily_minutes',
        gardenDailyMinutes: 'garden_daily_minutes',
    };
    const settings = {};
    for (const [key, column] of Object.entries(columns)) {
        const value = row?.[column];
        const [min, max] = SETTING_RANGES[key];
        settings[key] = Number.isInteger(value) && value >= min && value <= max
            ? value
            : DEFAULT_LEARNER_SETTINGS[key];
    }
    return settings;
}

/** Words needed to complete a mission whose full target is `target`. */
export function dynamicTargets(wordsAdded, settings = DEFAULT_LEARNER_SETTINGS) {
    const added = Math.max(0, wordsAdded || 0);
    const bonusWords = Math.max(0, added - settings.dailyNewWords);
    return {
        bonusWords,
        effectiveNewTarget: Math.max(settings.dailyNewWords, added),
        effectiveOlderTarget: Math.max(0, settings.dailyOlderWords - bonusWords),
    };
}

export function missionThreshold(target, passPct = DEFAULT_LEARNER_SETTINGS.missionPassPct) {
    return target > 0 ? Math.ceil(target * passPct / 100) : 0;
}

/**
 * Build the 5 mission descriptors from a getDailyProgress() result.
 * Each descriptor carries its own `done` and `locked` state.
 */
export function buildMissions(daily, settings = DEFAULT_LEARNER_SETTINGS) {
    const dyn = dynamicTargets(daily.wordsAdded, settings);
    const mission1Done   = daily.wordsAdded >= missionThreshold(settings.dailyNewWords, settings.missionPassPct);
    const practiceTarget = dyn.effectiveNewTarget;
    const curveTarget    = Math.min(dyn.effectiveOlderTarget, daily.reviewsCurveDone + daily.curveDue);
    const threshold      = (target) => missionThreshold(target, settings.missionPassPct);

    return [
        {
            key: 'add', icon: '📚', title: `Add ${settings.dailyNewWords}+ new words`,
            current: daily.wordsAdded, target: dyn.effectiveNewTarget, bonusWords: dyn.bonusWords,
            note: dyn.bonusWords ? `${settings.dailyNewWords}/${settings.dailyNewWords} target · +${dyn.bonusWords} bonus words 🎉 · +${dyn.bonusWords * 2} bonus 🪙/☀️` : 'More is always welcome — bonus words earn extra!',
            done: mission1Done, locked: false, cta: dyn.bonusWords ? 'Add even more' : 'Add words',
        },
        {
            key: 'reviewNew', icon: '💧', title: "Review today's new words",
            unlockTarget: settings.dailyNewWords,
            current: daily.reviewsNewDone, target: practiceTarget, accuracy: daily.reviewsNewAcc, attempts: daily.reviewsNewTries,
            note: dyn.bonusWords ? `Includes +${dyn.bonusWords} bonus · first correct +1 🪙/☀️ each` : '', done: mission1Done && daily.reviewsNewDone >= threshold(practiceTarget),
            locked: !mission1Done, cta: 'Start review',
        },
        {
            key: 'meaning', icon: '📖', title: 'Meaning quiz', subtitleSuffix: "(today's words)",
            unlockTarget: settings.dailyNewWords,
            current: daily.meaningQuizCount, target: practiceTarget, accuracy: daily.meaningAcc, attempts: daily.meaningTries,
            note: dyn.bonusWords ? `Includes +${dyn.bonusWords} bonus` : '', done: mission1Done && daily.meaningQuizCount >= threshold(practiceTarget),
            locked: !mission1Done, cta: 'Start quiz',
        },
        {
            key: 'spelling', icon: '✍️', title: 'Spelling quiz', subtitleSuffix: "(today's words)",
            unlockTarget: settings.dailyNewWords,
            current: daily.spellingQuizCount, target: practiceTarget, accuracy: daily.spellingAcc, attempts: daily.spellingTries,
            note: dyn.bonusWords ? `Includes +${dyn.bonusWords} bonus` : '', done: mission1Done && daily.spellingQuizCount >= threshold(practiceTarget),
            locked: !mission1Done, cta: 'Start quiz',
        },
        ...(dyn.bonusWords ? [{
            key: 'bonusRound', icon: '⭐', title: 'Bonus round',
            subtitleSuffix: `(${dyn.bonusWords} bonus words · extra questions)`,
            current: daily.bonusRoundDone || 0, target: dyn.bonusWords,
            attempts: daily.bonusRoundTries || 0,
            note: 'Listening, cloze, synonyms & say-it — bonus words always mean more practice',
            done: mission1Done && (daily.bonusRoundDone || 0) >= threshold(dyn.bonusWords),
            locked: !mission1Done, cta: 'Start bonus round',
        }] : []),
        {
            key: 'reviewCurve', icon: '🔁', title: 'Practice older words',
            subtitleSuffix: settings.dailyOlderWords === 0 ? '' : '(review + quiz)',
            current: daily.reviewsCurveDone, attempts: daily.reviewsCurveTries,
            target: curveTarget, accuracy: daily.reviewsCurveAcc,
            note: dyn.bonusWords && settings.dailyOlderWords > 0 ? `Eased by ${Math.min(dyn.bonusWords, settings.dailyOlderWords)} for bonus words` : '',
            done: settings.dailyOlderWords === 0 || dyn.effectiveOlderTarget === 0 || daily.curveDue === 0 || daily.reviewsCurveDone >= threshold(curveTarget),
            locked: false, disabled: settings.dailyOlderWords === 0, cta: 'Start drill',
            emptyLabel: settings.dailyOlderWords === 0 ? 'Turned off by parent' : dyn.effectiveOlderTarget === 0 ? 'Covered by bonus words 🎉' : 'Nothing due yet',
        },
    ];
}

export function allMissionsDone(missions) {
    return missions.every(m => m.done);
}

/**
 * Render the mission list as HTML.
 * @param {object[]} missions   from buildMissions()
 * @param {object}   opts
 * @param {boolean}  opts.readOnly  no buttons / CTA / active highlight (parent view)
 */
export function renderMissionList(missions, { readOnly = false } = {}) {
    // The first unlocked, incomplete mission gets the highlighted "active" look.
    const activeIndex = readOnly ? -1 : missions.findIndex(m => !m.done && !m.locked);
    const cards = missions.map((m, i) => missionCard(m, i, activeIndex, readOnly)).join('');
    return `<div class="mission-list${readOnly ? ' mission-list-readonly' : ''}">${cards}</div>`;
}

function missionCard(m, i, activeIndex, readOnly) {
    let state;
    if (m.done)               state = 'complete';
    else if (m.locked)        state = 'locked';
    else if (i === activeIndex) state = 'active';
    else                      state = 'available';

    // Show the exact portion (a completed mission at 14/16 reads ~88%, not 100%).
    let pct;
    if (m.target > 0)  pct = Math.min(100, Math.round((m.current / m.target) * 100));
    else               pct = m.done ? 100 : 0;
    const titleHtml = m.title + (m.subtitleSuffix ? ` <span class="mission-suffix">${m.subtitleSuffix}</span>` : '');

    let subtitle;
    if (m.disabled)          subtitle = m.emptyLabel;
    else if (m.locked)       subtitle = `Add ${m.unlockTarget} words first`;
    else if (m.done)         subtitle = m.target > 0 ? `Done — ${m.current} / ${m.target} ✨` : 'All caught up ✨';
    else if (m.target === 0) subtitle = m.emptyLabel || '—';
    else                     subtitle = `${m.current} / ${m.target}`;

    // Today's accuracy for tested missions (null when nothing attempted yet),
    // with the attempt volume so effort is visible: "🎯 88% · 25 tries".
    if (m.note && !m.locked) subtitle += ` <span class="mission-note">${m.note}</span>`;
    if (!m.locked && m.accuracy != null) {
        const tries = m.attempts ? ` · ${m.attempts} ${m.attempts === 1 ? 'try' : 'tries'}` : '';
        subtitle += ` <span class="mission-acc">🎯 ${m.accuracy}%${tries}</span>`;
    }

    const reward = m.done ? '✅' : m.locked ? '🔒' : (state === 'active' ? '▶' : '○');
    const ctaHtml = (!readOnly && !m.locked && !m.disabled && (state === 'active' || m.done))
        ? `<div class="mission-cta">${m.done && m.key !== 'add' ? 'Practice more' : m.cta} →</div>` : '';

    // Locked or read-only cards are non-interactive divs; only active/available
    // learner cards are real buttons.
    const interactive = !readOnly && !m.locked && !m.disabled;
    const tag = interactive ? 'button' : 'div';
    const typeAttr = interactive ? ' type="button"' : '';

    return `
        <${tag} class="mission-card mission-${state}" data-key="${m.key}"${typeAttr}>
            <div class="mission-icon">${m.icon}</div>
            <div class="mission-info">
                <div class="mission-title">${titleHtml}</div>
                <div class="mission-sub">${subtitle}</div>
                <div class="mission-bar-wrap"><div class="mission-bar-fill" style="width:${pct}%"></div></div>
                ${ctaHtml}
            </div>
            <div class="mission-reward">${reward}</div>
        </${tag}>`;
}
