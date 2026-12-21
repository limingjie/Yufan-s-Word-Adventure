// ============================================================================
// Bonus-word earning — words added beyond the daily new-word target
// ============================================================================
// Derived deterministically from history (words.created_at order per local
// day + first correct test per modality), never stored. Prospective only:
// bonus earning starts BONUS_EFFECTIVE_DATE (local) so past balances and
// ranks do not change retroactively.
//
// Rates (extra, on top of the normal add/correct earning):
//   bonus word added:                 +2 coins, +2 Sunlight
//   first correct per modality on a
//     bonus word (review/meaning/
//     spelling/listening, once each): +1 coin,  +1 Sunlight
// Deleted words earn no bonus (delete/re-add cannot farm it); duplicate
// correct answers in the same modality earn no extra bonus.

export const BONUS_EFFECTIVE_DATE = '2026-12-21';
export const BONUS_RATES = Object.freeze({
    addCoins: 2,
    addSun: 2,
    correctCoins: 1,
    correctSun: 1,
});
const MODALITIES = new Set(['review', 'meaning', 'spelling', 'listening']);

export function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * @param {object} input
 * @param {Array<{id,created_at,deleted_at?}>} input.words
 * @param {Array<{word_id,test_type,correct,tested_at}>} input.tests
 * @param {number} input.dailyNewWords  learner's daily new-word target
 * @param {string} [input.today]        local YMD, for the today breakdown
 * @returns totals + byDate earning map + bonus word ids
 */
export function computeBonusEarning({ words = [], tests = [], dailyNewWords = 15, today = localYMD(new Date()) } = {}) {
    const target = Math.max(1, dailyNewWords || 15);
    const byDate = {};
    const day = (ymd) => (byDate[ymd] ||= { bonusWords: 0, bonusCorrect: 0, extraCoins: 0, extraSun: 0 });
    const bonusWordIds = new Set();

    const sorted = [...words]
        .filter(w => w && w.id != null && w.created_at && !w.deleted_at)
        .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1
            : String(a.id) < String(b.id) ? -1 : 1));
    const countByDay = new Map();
    for (const w of sorted) {
        const ymd = localYMD(new Date(w.created_at));
        if (ymd < BONUS_EFFECTIVE_DATE) continue;
        const n = (countByDay.get(ymd) || 0) + 1;
        countByDay.set(ymd, n);
        if (n > target) {
            bonusWordIds.add(w.id);
            const d = day(ymd);
            d.bonusWords += 1;
            d.extraCoins += BONUS_RATES.addCoins;
            d.extraSun += BONUS_RATES.addSun;
        }
    }

    const seenCorrect = new Set();
    const sortedTests = [...tests]
        .filter(t => t && t.correct && MODALITIES.has(t.test_type) && bonusWordIds.has(t.word_id) && t.tested_at)
        .sort((a, b) => (a.tested_at < b.tested_at ? -1 : a.tested_at > b.tested_at ? 1 : 0));
    for (const t of sortedTests) {
        const key = `${t.word_id}:${t.test_type}`;
        if (seenCorrect.has(key)) continue;
        seenCorrect.add(key);
        const ymd = localYMD(new Date(t.tested_at));
        if (ymd < BONUS_EFFECTIVE_DATE) continue;
        const d = day(ymd);
        d.bonusCorrect += 1;
        d.extraCoins += BONUS_RATES.correctCoins;
        d.extraSun += BONUS_RATES.correctSun;
    }

    const totals = Object.values(byDate).reduce((acc, d) => ({
        bonusWords: acc.bonusWords + d.bonusWords,
        bonusCorrect: acc.bonusCorrect + d.bonusCorrect,
        extraCoins: acc.extraCoins + d.extraCoins,
        extraSun: acc.extraSun + d.extraSun,
    }), { bonusWords: 0, bonusCorrect: 0, extraCoins: 0, extraSun: 0 });

    const todayEarning = byDate[today] || { bonusWords: 0, bonusCorrect: 0, extraCoins: 0, extraSun: 0 };
    return {
        ...totals,
        bonusWordIds,
        byDate,
        today: todayEarning,
        beforeToday: {
            extraCoins: totals.extraCoins - todayEarning.extraCoins,
            extraSun: totals.extraSun - todayEarning.extraSun,
        },
        effectiveDate: BONUS_EFFECTIVE_DATE,
        rates: BONUS_RATES,
    };
}
