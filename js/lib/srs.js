const INTERVALS = [1, 3, 7, 14, 30, 60];

export function nextLevel(level, correct) {
    return correct ? Math.min(level + 1, 5) : 0;
}

export function nextReviewDate(level) {
    const days = INTERVALS[Math.min(level, 5)];
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

export function intervalDays(level) {
    return INTERVALS[Math.min(level, 5)];
}

export function isMastered(level) {
    return level >= 4;
}

const MASTERY = [
    { label: '🌱 Seed',         emoji: '🌱', badgeClass: 'srs-seed'    },
    { label: '🌿 Sprout',       emoji: '🌿', badgeClass: 'srs-sprout'  },
    { label: '🌷 Flower',       emoji: '🌷', badgeClass: 'srs-flower'  },
    { label: '🌳 Tree',         emoji: '🌳', badgeClass: 'srs-tree'    },
    { label: '🏆 Golden Tree',  emoji: '🏆', badgeClass: 'srs-golden'  },
    { label: '🏆 Golden Tree',  emoji: '🏆', badgeClass: 'srs-golden'  },
];

export function srsLabel(level) {
    return MASTERY[Math.min(level, 5)].label;
}

export function srsBadgeClass(level) {
    return MASTERY[Math.min(level, 5)].badgeClass;
}

export function masteryEmoji(level) {
    return MASTERY[Math.min(level, 5)].emoji;
}

// ── Review-queue ordering ───────────────────────────────────────────────────
// Pure helpers (no DB, no clock of their own: callers pass `today` as a
// local YYYY-MM-DD string) so queue order is deterministic and testable.
//
// Priority score = overdueDays × (1 + level/5). Weighting by level stops a
// large backlog of level-0 words from starving high-level words that are
// long overdue: a level-5 word 16 days overdue (score 32) outranks a
// level-0 word 30 days overdue (score 30), while a level-0 word 100 days
// overdue still wins. Not-yet-due words score 0.
//
// Tie-breaks, in order: score desc, overdue days desc, level desc,
// next_review_date asc, created_at asc, word_id asc. The final word_id
// tie-break makes the order total — same input, same queue, every time.
//
// Rows may be review_schedule rows ({ word_id, review_level,
// next_review_date, words: { created_at } }) or word rows annotated by
// getPrioritizedWords ({ id, review_level, next_review_date, created_at }).

export const FREE_REVIEW_CAP = 30;

function ymdToUtcMs(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd ?? ''));
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function rowLevel(row) {
    const level = Number(row?.review_level ?? row?.level ?? 0);
    return Number.isFinite(level) ? Math.min(5, Math.max(0, level)) : 0;
}

function rowCreatedAt(row) {
    return row?.words?.created_at ?? row?.created_at ?? '';
}

function rowWordId(row) {
    return String(row?.word_id ?? row?.id ?? '');
}

function localYMDOf(timestamp) {
    const d = new Date(timestamp);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Signed days past due: >0 overdue, 0 due today, <0 not yet due. */
export function overdueDays(nextReviewDate, today) {
    const due = ymdToUtcMs(nextReviewDate);
    const now = ymdToUtcMs(today);
    if (due == null || now == null) return 0;
    return Math.round((now - due) / 86400000);
}

export function reviewPriorityScore(row, today) {
    return Math.max(0, overdueDays(row?.next_review_date, today)) * (1 + rowLevel(row) / 5);
}

export function compareReviewPriority(a, b, today) {
    const byScore = reviewPriorityScore(b, today) - reviewPriorityScore(a, today);
    if (byScore) return byScore;
    const byOverdue = overdueDays(b?.next_review_date, today) - overdueDays(a?.next_review_date, today);
    if (byOverdue) return byOverdue;
    const byLevel = rowLevel(b) - rowLevel(a);
    if (byLevel) return byLevel;
    const aDate = String(a?.next_review_date ?? '9999-12-31').slice(0, 10);
    const bDate = String(b?.next_review_date ?? '9999-12-31').slice(0, 10);
    if (aDate !== bDate) return aDate < bDate ? -1 : 1;
    const aCreated = String(rowCreatedAt(a) || '9999-12-31');
    const bCreated = String(rowCreatedAt(b) || '9999-12-31');
    if (aCreated !== bCreated) return aCreated < bCreated ? -1 : 1;
    const aId = rowWordId(a);
    const bId = rowWordId(b);
    return aId < bId ? -1 : aId > bId ? 1 : 0;
}

/** Sorted copy; input is not mutated. */
export function sortByReviewPriority(rows, today) {
    return [...(rows || [])].sort((a, b) => compareReviewPriority(a, b, today));
}

/**
 * Pick one review scope's queue from schedule rows (deleted words already
 * filtered by the caller):
 *   'new'   — words created today, uncapped, even if a wrong answer already
 *             pushed next_review_date to tomorrow (mission stays retryable)
 *   'curve' — older due words only, priority order, capped at olderTarget
 *   'all'   — due words, today's new words first, then priority order,
 *             capped at FREE_REVIEW_CAP
 */
export function selectReviewQueue(rows, { scope = 'all', today, olderTarget = 30 } = {}) {
    const active = rows || [];
    const isToday = (row) => localYMDOf(rowCreatedAt(row)) === today;
    const isDue = (row) => overdueDays(row?.next_review_date, today) >= 0;

    if (scope === 'new') return sortByReviewPriority(active.filter(isToday), today);

    if (scope === 'curve') {
        const cap = Math.max(0, Math.floor(olderTarget) || 0);
        return sortByReviewPriority(active.filter((row) => !isToday(row) && isDue(row)), today).slice(0, cap);
    }

    const due = active.filter(isDue);
    return [
        ...sortByReviewPriority(due.filter(isToday), today),
        ...sortByReviewPriority(due.filter((row) => !isToday(row)), today),
    ].slice(0, FREE_REVIEW_CAP);
}

/**
 * Quiz-deck order for annotated word rows: (1) added today, (2) older due
 * words — both by review priority — then (3) future words by due date asc
 * (created_at, then id, as tie-breaks). Sorted copy; input not mutated.
 */
export function sortPrioritizedWords(words, today) {
    const rank = (w) => {
        if (localYMDOf(w?.created_at) === today) return 0;
        return overdueDays(w?.next_review_date, today) >= 0 ? 1 : 2;
    };
    return [...(words || [])].sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        if (ra === 2) {
            const aDate = String(a?.next_review_date ?? '9999-12-31').slice(0, 10);
            const bDate = String(b?.next_review_date ?? '9999-12-31').slice(0, 10);
            if (aDate !== bDate) return aDate < bDate ? -1 : 1;
            const aCreated = String(a?.created_at || '9999-12-31');
            const bCreated = String(b?.created_at || '9999-12-31');
            if (aCreated !== bCreated) return aCreated < bCreated ? -1 : 1;
            const aId = rowWordId(a);
            const bId = rowWordId(b);
            return aId < bId ? -1 : aId > bId ? 1 : 0;
        }
        return compareReviewPriority(a, b, today);
    });
}
