// Synthetic tests for review-queue ordering (js/lib/srs.js).
// No framework / npm: run with `node --test tests/srs-queue.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    overdueDays,
    reviewPriorityScore,
    sortByReviewPriority,
    selectReviewQueue,
    sortPrioritizedWords,
    FREE_REVIEW_CAP,
} from '../js/lib/srs.js';

const TODAY = '2026-12-20';
// Noon local-naive timestamps: local date is the written date in any TZ.
const at = (ymd, hh = '12:00:00') => `${ymd}T${hh}`;
const row = (word_id, review_level, next_review_date, created = '2026-12-01') => ({
    word_id, review_level, next_review_date, words: { created_at: at(created) },
});
const ids = (rows) => rows.map((r) => r.word_id ?? r.id);

// Deterministic shuffle (seeded LCG) for input-order independence checks.
function shuffled(arr, seed) {
    const out = [...arr];
    let s = seed;
    for (let i = out.length - 1; i > 0; i--) {
        s = (s * 1103515245 + 12345) % 2147483648;
        const j = s % (i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

test('overdueDays is signed and score weights level', () => {
    assert.equal(overdueDays('2026-12-20', TODAY), 0);
    assert.equal(overdueDays('2026-12-10', TODAY), 10);
    assert.equal(overdueDays('2026-12-21', TODAY), -1);
    assert.equal(reviewPriorityScore(row('a', 0, '2026-11-20'), TODAY), 30); // 30d x 1
    assert.equal(reviewPriorityScore(row('b', 5, '2026-12-04'), TODAY), 32); // 16d x 2
    assert.equal(reviewPriorityScore(row('c', 5, '2026-12-21'), TODAY), 0); // not yet due
});

test('anti-starvation: long-overdue high level beats level-0 backlog in curve cap', () => {
    const backlog = Array.from({ length: 40 }, (_, i) =>
        row(`lvl0-${String(i).padStart(2, '0')}`, 0, '2026-11-20')); // 30d overdue, score 30
    const golden = row('golden', 5, '2026-12-04'); // 16d overdue, score 32
    const queue = selectReviewQueue([...backlog, golden], { scope: 'curve', today: TODAY, olderTarget: 30 });
    assert.equal(queue.length, 30);
    assert.equal(queue[0].word_id, 'golden'); // old level-asc sort put it last / cut it
    // ...but a truly ancient level-0 word still outranks it.
    const ancient = row('ancient', 0, '2026-09-21'); // 90d overdue, score 90
    assert.equal(sortByReviewPriority([golden, ancient], TODAY)[0].word_id, 'ancient');
});

test('determinism: same queue regardless of input order, input not mutated', () => {
    const rows = [
        row('w-b', 2, '2026-12-10', '2026-11-02'),
        row('w-a', 2, '2026-12-10', '2026-11-02'), // full tie -> word_id asc
        row('w-c', 2, '2026-12-10', '2026-11-01'), // earlier created first
        row('w-d', 5, '2026-12-15'),
        row('w-e', 0, '2026-12-01'),
        row('w-f', 3, '2026-12-20'),
    ];
    const expected = ids(sortByReviewPriority(rows, TODAY));
    for (const seed of [1, 7, 42, 1234]) {
        assert.deepEqual(ids(sortByReviewPriority(shuffled(rows, seed), TODAY)), expected);
    }
    assert.deepEqual(ids(rows), ['w-b', 'w-a', 'w-c', 'w-d', 'w-e', 'w-f']); // untouched
    assert.ok(expected.indexOf('w-c') < expected.indexOf('w-a'));
    assert.ok(expected.indexOf('w-a') < expected.indexOf('w-b'));
});

test("scope 'new': today only, uncapped, retryable after wrong answer", () => {
    const fresh = Array.from({ length: 45 }, (_, i) =>
        row(`new-${i}`, 0, TODAY, TODAY));
    const pushedTomorrow = row('retry', 0, '2026-12-21', TODAY); // wrong answer today
    const older = row('older', 0, '2026-12-01');
    const queue = selectReviewQueue([...fresh, pushedTomorrow, older],
        { scope: 'new', today: TODAY, olderTarget: 30 });
    assert.equal(queue.length, 46); // no cap
    assert.ok(ids(queue).includes('retry'));
    assert.ok(!ids(queue).includes('older'));
    assert.equal(queue.at(-1).word_id, 'retry'); // due-today words before not-yet-due
});

test("scope 'curve': older due only, capped at olderTarget (incl. 0)", () => {
    const rows = [
        row('today-word', 0, TODAY, TODAY),
        row('future', 5, '2026-12-25'),
        ...Array.from({ length: 20 }, (_, i) => row(`old-${i}`, 1, '2026-12-10')),
    ];
    const queue = selectReviewQueue(rows, { scope: 'curve', today: TODAY, olderTarget: 12 });
    assert.equal(queue.length, 12);
    assert.ok(queue.every((r) => r.word_id.startsWith('old-')));
    assert.equal(selectReviewQueue(rows, { scope: 'curve', today: TODAY, olderTarget: 0 }).length, 0);
});

test("scope 'all': today first, then priority, capped at 30", () => {
    const todayRows = Array.from({ length: 5 }, (_, i) => row(`today-${i}`, 0, TODAY, TODAY));
    const olderRows = Array.from({ length: 40 }, (_, i) => row(`old-${i}`, 0, '2026-11-20'));
    const golden = row('golden', 5, '2026-12-04');
    const future = row('future', 5, '2026-12-25');
    const queue = selectReviewQueue([...olderRows, golden, future, ...todayRows],
        { scope: 'all', today: TODAY });
    assert.equal(queue.length, FREE_REVIEW_CAP);
    assert.deepEqual(ids(queue.slice(0, 5)).sort(), ids(todayRows).sort());
    assert.equal(queue[5].word_id, 'golden'); // first of the older group
    assert.ok(!ids(queue).includes('future'));
});

test('sortPrioritizedWords: today, due-by-priority, then future by date', () => {
    const word = (id, review_level, next_review_date, created) =>
        ({ id, review_level, next_review_date, created_at: at(created) });
    const words = [
        word('future-late', 5, '2027-01-10', '2026-11-01'),
        word('future-soon', 0, '2026-12-22', '2026-11-01'),
        word('due-lvl0', 0, '2026-11-20', '2026-11-01'), // score 30
        word('due-golden', 5, '2026-12-04', '2026-11-01'), // score 32
        word('added-today', 0, '2026-12-21', TODAY),
    ];
    assert.deepEqual(ids(sortPrioritizedWords(words, TODAY)),
        ['added-today', 'due-golden', 'due-lvl0', 'future-soon', 'future-late']);
    for (const seed of [3, 99]) {
        assert.deepEqual(ids(sortPrioritizedWords(shuffled(words, seed), TODAY)),
            ['added-today', 'due-golden', 'due-lvl0', 'future-soon', 'future-late']);
    }
});
