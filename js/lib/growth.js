// ============================================================================
// Sunlight & Gardener Ranks  (formerly XP & Levels — see js/lib/xp.js history)
// ============================================================================
// "Sunlight" ☀️ is the permanent progress currency: it drives the gardener
// rank ladder and the leaderboard, and is never spent. (Coins, in coins.js,
// are the *spendable* currency.)
//
// Rebalanced 2026-12-25 (Mingjie): the old 10-rank ladder's last jump
// (30k → 80k) was too steep — Yufan reached Master Botanist at ~82k
// Sunlight with nowhere to climb. The ladder now has 17 ranks with
// gentler, steadily growing gaps: from rank 9 on, each gap is 5,000
// more than the one before (10k, 15k, 20k, 25k, …). Existing ranks only
// stayed or dropped, so nobody is demoted; extend past rank 17 by
// continuing the +5,000 gap pattern if a learner ever gets there.
//
// Rank names are botanical and describe the *gardener* (the learner), kept
// deliberately distinct from per-word plant stages in srs.js (seed→golden tree).
export const RANKS = [
    { level:  1, name: 'Sprout Scout',     emoji: '🌱', minSun:       0 },
    { level:  2, name: 'Seedling Sitter',  emoji: '🪴', minSun:      50 },
    { level:  3, name: 'Leaf Learner',     emoji: '🌿', minSun:     200 },
    { level:  4, name: 'Bud Tender',       emoji: '🌻', minSun:     500 },
    { level:  5, name: 'Garden Keeper',    emoji: '🐝', minSun:   1_200 },
    { level:  6, name: 'Grove Guardian',   emoji: '🌳', minSun:   2_500 },
    { level:  7, name: 'Green Thumb',      emoji: '🍀', minSun:   5_000 },
    { level:  8, name: 'Garden Master',    emoji: '🏡', minSun:  10_000 },
    { level:  9, name: 'Nature Sage',      emoji: '🦋', minSun:  20_000 },
    { level: 10, name: 'Master Botanist',  emoji: '👑', minSun:  35_000 },
    { level: 11, name: 'Grand Botanist',   emoji: '🌸', minSun:  55_000 },
    { level: 12, name: 'Royal Botanist',   emoji: '🏵️', minSun:  80_000 },
    { level: 13, name: 'World Botanist',   emoji: '🌍', minSun: 110_000 },
    { level: 14, name: 'Cosmic Botanist',  emoji: '🌌', minSun: 145_000 },
    { level: 15, name: 'Galaxy Gardener',  emoji: '🪐', minSun: 185_000 },
    { level: 16, name: 'Eternal Gardener', emoji: '✨', minSun: 230_000 },
    { level: 17, name: 'Garden Legend',    emoji: '🏆', minSun: 280_000 },
];

// +1 per word added, +2 per test taken, +3 per correct answer,
// + bonusSun extra from bonus words beyond the daily target (bonus.js)
export function computeSunlight({ wordsAdded = 0, testsTaken = 0, testsCorrect = 0, bonusSun = 0 } = {}) {
    return wordsAdded * 1 + testsTaken * 2 + testsCorrect * 3 + bonusSun;
}

export function getRankInfo(sun) {
    let info = RANKS[0];
    for (const r of RANKS) {
        if (sun >= r.minSun) info = r;
    }
    const idx = RANKS.indexOf(info);
    return { ...info, sun, next: RANKS[idx + 1] || null };
}

export function getRankProgress(sun) {
    const { minSun, next } = getRankInfo(sun);
    if (!next) return 100;
    return Math.min(100, Math.round(((sun - minSun) / (next.minSun - minSun)) * 100));
}
