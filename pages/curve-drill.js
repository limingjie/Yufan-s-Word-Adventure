// ============================================================================
// Older-word mixed drill — daily mission 5 ("Practice older words")
// ============================================================================
// The SRS-due backlog of OLDER words (created before today) is practiced as
// one interleaved mixed session: modality rotates by SRS level (meaning /
// spelling / listening / cloze / synonym / say-it), shuffled together with
// no same word back-to-back. Wrong answers requeue a few questions later;
// score counts first attempts only.
//
// Unlike the today's-word quizzes (missions 3–4, pure practice), EVERY answer
// here advances the word along the SRS ladder (`advanceSrs`) — a correct recall
// in any modality counts, so the drill is what drains the older-word due queue.
// One reward celebration covers the session (see runAfterActivity below).

import { getWordsForReviewToday, getPrioritizedWords, getUserCoins, getLearnerSettings, getDailyProgress } from '../js/db.js';
import { dynamicTargets } from '../js/lib/missions.js';
import { startMixed, makeWallet } from './quiz.js';
import { buildQuestionPlan } from '../js/lib/questions.js';
import { runAfterActivity } from '../js/lib/awards.js';
import { celebrateEvents } from '../js/lib/celebrate.js';

export async function render(container) {
    const settings = await getLearnerSettings();
    if (settings.dailyOlderWords === 0) {
        renderEmptyState(container, true);
        return;
    }
    // Older due words only (review_schedule rows), by memory curve and learner goal.
    const daily = await getDailyProgress(null, settings);
    const effectiveOlder = dynamicTargets(daily.wordsAdded, settings).effectiveOlderTarget;
    if (effectiveOlder === 0) { renderEmptyState(container, false, true); return; }
    const curveRows = await getWordsForReviewToday('curve', effectiveOlder);

    if (curveRows.length === 0) {
        renderEmptyState(container, false);
        return;
    }

    // allWords feeds the meaning-quiz distractors (needs the whole word list).
    const allWords = await getPrioritizedWords();

    // Interleaved mixed drill: due words first (level ascending from the
    // query), modality rotates by SRS level (listening/cloze/synonym/say-it/
    // meaning/spelling), shuffled together — no blocked phases, no same
    // word back-to-back. Wrong answers requeue a few questions later.
    const dueWords = curveRows.map(r => ({ ...r.words, review_level: r.review_level }));
    const plan = buildQuestionPlan(dueWords, { tag: 'older' });

    // One coin wallet shared across the drill so hint spending carries through.
    const wallet = makeWallet((await getUserCoins()).balance);
    const totals = { score: 0, total: 0, maxCombo: 0 };
    const accumulate = (p) => {
        totals.score   += p.score;
        totals.total   += p.total;
        totals.maxCombo = Math.max(totals.maxCombo, p.maxCombo);
    };

    startMixed(container, allWords, {
        plan, wallet, advanceSrs: true, settings,
        onComplete: (p) => { accumulate(p); finish(); },
    });

    async function finish() {
        const { score, total, maxCombo } = totals;
        const pct     = total > 0 ? Math.round((score / total) * 100) : 0;
        const perfect = total > 0 && score === total;

        // One reward pass for the whole drill (the connector recomputes from
        // history, so a single call is correct and avoids three celebrations).
        const result = await runAfterActivity({
            sessionType: 'review', answered: total, correct: score, maxCombo, perfectSession: perfect,
        });

        // Quiz phases may have spent coins on hints — net them out of the
        // celebrated coins so the number matches the wallet the learner sees.
        const netCoins   = Math.max(0, result.coinsDelta - wallet.spent);
        const coinsEvent = result.events.find(e => e.type === 'coins');
        if (coinsEvent) {
            coinsEvent.payload.amount = netCoins;
            if (netCoins === 0) result.events = result.events.filter(e => e !== coinsEvent);
        }

        let trophy;
        if (pct >= 80)      trophy = '🌟';
        else if (pct >= 50) trophy = '👍';
        else                trophy = '💪';

        container.innerHTML = `
            <div class="review-card" style="max-width:480px;margin:2rem auto;text-align:center">
                <div style="font-size:3rem;margin-bottom:1rem">${trophy}</div>
                <h2>Older Words Practised!</h2>
                <p style="font-size:1.15rem;color:#666;margin:0.75rem 0">${score} / ${total} correct (${pct}%)</p>
                ${netCoins > 0 ? `<p class="session-coins">🪙 +${netCoins} coins earned!</p>` : ''}
                ${wallet.spent > 0 ? `<p style="font-size:0.85rem;color:#999;margin:0">💡 ${wallet.spent} coin${wallet.spent === 1 ? '' : 's'} spent on hints</p>` : ''}
                <div style="display:flex;gap:0.75rem;justify-content:center;margin-top:1.5rem;flex-wrap:wrap">
                    <a href="#/learner/garden" class="btn btn-primary">🌳 See your Garden</a>
                    <a href="#/learner/home"   class="btn btn-secondary">Home</a>
                </div>
            </div>`;

        celebrateEvents(result.events);
    }

    runReview();
}

function renderEmptyState(container, turnedOff, coveredByBonus = false) {
    container.innerHTML = `
        <div class="empty-state" style="max-width:480px;margin:2rem auto">
            <span class="empty-icon">🎉</span>
            <h3>${turnedOff ? 'Older-word practice is turned off' : 'All caught up!'}</h3>
            <p>${turnedOff
                ? 'Your parent has turned off the older-word daily goal.'
                : coveredByBonus ? "Today's bonus new words cover the older-word goal. Extra practice is still welcome tomorrow!"
                : "No older words are due for review right now. Come back tomorrow, or keep adding and practising today's new words."}</p>
            <div style="display:flex;gap:0.75rem;justify-content:center;margin-top:1.5rem;flex-wrap:wrap">
                <a href="#/learner/home" class="btn btn-primary">Home</a>
                <a href="#/learner/garden" class="btn btn-secondary">🌳 Garden</a>
            </div>
        </div>`;
}
