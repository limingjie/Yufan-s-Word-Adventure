import {
    getPrioritizedWords,
    getWordsForReviewToday,
    recordTestResult,
    getUserCoins,
    buyGardenItem,
    completeReview,
    getTodayAttemptCounts,
    getLearnerSettings,
} from "../js/db.js";
import { runAfterActivity } from "../js/lib/awards.js";
import { celebrateEvents, comboPopup } from "../js/lib/celebrate.js";
import { playPronunciation, pronButtonsHtml, bindPronButtons } from "../js/lib/lookup.js";
import { cleanExample, pickQuizDefinition, sanitizeChinese } from "../js/lib/sense.js";
import { mountSayIt } from "../js/lib/sayit.js";
import { DEFAULT_LEARNER_SETTINGS, missionThreshold } from "../js/lib/missions.js";
import {
    MODALITIES, testTypeFor, clozeSentence, parseWordList, modalityForLevel,
    buildQuestionPlan, bonusRoundPlan, interleave, requeueWrong, bonusWordsToday,
} from "../js/lib/questions.js";

const FALLBACK_WORDS = ["curious", "adventure", "brilliant", "mysterious", "eloquent"];

// Daily practice cap: a word can be quizzed at most this many times per day in a
// given modality. Past the cap it drops out of the deck — this throttles the
// "re-quiz the same words to farm coins" grind without touching the coin math
// (coins are still earned per attempt; there are simply fewer attempts to make).
// Older words come through the SRS-due drill (curve-drill.js), which self-limits.
const DAILY_QUIZ_CAP = 5;

// Words still under the daily cap for `testType` (used only for the launch-from-
// mission / selector decks; the older-word drill passes its own opts.deck).
async function uncappedDeck(words, testType) {
    const counts = await getTodayAttemptCounts(testType);
    return words.filter((w) => (counts.get(w.id) || 0) < DAILY_QUIZ_CAP);
}

function renderEmptyDeck(container, label) {
    container.innerHTML = `
        <div class="empty-state" style="max-width:480px;margin:2rem auto">
            <span class="empty-icon">📚</span>
            <h3>No ${label} words ready yet</h3>
            <p>Add some new words first, then come back for the quiz.</p>
            <div style="display:flex;gap:0.75rem;justify-content:center;margin-top:1.5rem;flex-wrap:wrap">
                <a href="#/learner/add-word" class="btn btn-primary">Add a Word</a>
                <a href="#/learner/home" class="btn btn-secondary">Home</a>
            </div>
        </div>`;
}

function renderCapReached(container, label) {
    container.innerHTML = `
        <div class="empty-state" style="max-width:480px;margin:2rem auto">
            <span class="empty-icon">🎉</span>
            <h3>Great practising!</h3>
            <p>You've done today's ${label} quiz plenty of times. Practise older
               words for more coins, or come back tomorrow for fresh ones.</p>
            <div style="display:flex;gap:0.75rem;justify-content:center;margin-top:1.5rem;flex-wrap:wrap">
                <a href="#/learner/curve-drill" class="btn btn-primary">Practise older words</a>
                <a href="#/learner/garden"      class="btn btn-secondary">Garden</a>
            </div>
        </div>`;
}

// Quiz deck size starts at the learner's new-word goal, but grows to cover ALL
// of today's new words so the practice missions can still be completed.
function deckSizeFor(words, settings) {
    const today = localYMD(new Date());
    const newToday = words.filter((w) => w.created_at && localYMD(new Date(w.created_at)) === today).length;
    return Math.max(settings.dailyNewWords, newToday);
}

function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function wordsCreatedToday(words) {
    const today = localYMD(new Date());
    return words.filter((word) => {
        if (!word.created_at) return false;
        const storedDate = String(word.created_at).slice(0, 10);
        return storedDate === today || localYMD(new Date(word.created_at)) === today;
    });
}

export async function render(container) {
    // Deck is ordered today's-words-first, then by memory curve (getPrioritizedWords).
    const [settings, allWords] = await Promise.all([getLearnerSettings(), getPrioritizedWords()]);

    if (allWords.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="max-width:480px;margin:2rem auto">
                <span class="empty-icon">📚</span>
                <h3>No words yet</h3>
                <p>Add at least one word to start a quiz.</p>
                <a href="#/learner/add-word" class="btn btn-primary" style="margin-top:1rem">Add a Word</a>
            </div>`;
        return;
    }

    // Launch directly into a mode when a mission set one; else show the selector.
    const presetMode = sessionStorage.getItem("quizMode");
    sessionStorage.removeItem("quizMode");
    if (presetMode === "mixed" || presetMode === "bonus") {
        await startMixed(container, allWords, { settings, bonusOnly: presetMode === "bonus" });
        return;
    }
    if (presetMode === "meaning" || presetMode === "spelling") {
        // Use the same today's-word query as the working review mission.
        const todayRows = await getWordsForReviewToday("new");
        const todayWords = todayRows.map((row) => row.words).filter(Boolean);
        if (presetMode === "meaning") {
            await startMeaning(container, todayWords, { deck: todayWords, settings });
            return;
        }
        await startSpelling(container, todayWords, { deck: todayWords, settings });
        return;
    }

    // --- Mode selector ---
    container.innerHTML = `
        <div style="max-width:480px;margin:2rem auto;text-align:center">
            <h2 style="margin-bottom:0.5rem">Choose Quiz Mode</h2>
            <p style="color:#666;margin-bottom:2rem">Test your vocabulary knowledge</p>
            <div style="display:grid;gap:1rem">
                <button id="meaningBtn" class="btn btn-primary" style="padding:1.25rem;font-size:1.1rem">
                    📖 Meaning Quiz<br>
                    <small style="font-weight:normal;opacity:0.85">See the word, pick the definition</small>
                </button>
                <button id="spellingBtn" class="btn btn-secondary" style="padding:1.25rem;font-size:1.1rem">
                    ✍️ Spelling Quiz<br>
                    <small style="font-weight:normal;opacity:0.85">See the definition, type the word</small>
                </button>
                <button id="mixedBtn" class="btn btn-secondary" style="padding:1.25rem;font-size:1.1rem">
                    🎧 Mixed Challenge<br>
                    <small style="font-weight:normal;opacity:0.85">Listening, cloze, synonyms &amp; say-it — mixed up</small>
                </button>
                <button id="bonusBtn" class="btn btn-secondary" style="padding:1.25rem;font-size:1.1rem">
                    ⭐ Bonus Round<br>
                    <small style="font-weight:normal;opacity:0.85">Extra questions for today's bonus words</small>
                </button>
            </div>
        </div>`;

    document.getElementById("meaningBtn").addEventListener("click", () => startMeaning(container, allWords, { settings }));
    document.getElementById("spellingBtn").addEventListener("click", () => startSpelling(container, allWords, { settings }));
    document.getElementById("mixedBtn").addEventListener("click", () => startMixed(container, allWords, { settings }));
    document.getElementById("bonusBtn").addEventListener("click", () => startMixed(container, allWords, { settings, bonusOnly: true }));
}

// ============================================================================
// Coin wallet helper — hints are spent live during a quiz. Each hint persists a
// garden_items row (a real coin cost) and we track the running balance locally
// so buttons disable the moment the learner can't afford the next hint.
// ============================================================================
export function makeWallet(startBalance) {
    let balance = startBalance;
    let spent = 0;
    let spending = false;
    return {
        get balance() {
            return balance;
        },
        get spent() {
            return spent;
        },
        get spending() {
            return spending;
        },
        canAfford() {
            return !spending && balance >= 1;
        },
        // Optimistically deduct, then persist. A failed purchase restores the
        // local wallet so quiz hints cannot drift away from real coin rows.
        async spend(code) {
            if (spending || balance < 1) return false;
            spending = true;
            balance -= 1;
            spent += 1;
            try {
                const r = await buyGardenItem(code);
                balance = r.balance;
                return true;
            } catch {
                balance += 1;
                spent -= 1;
                return false;
            } finally {
                spending = false;
            }
        },
    };
}

// ============================================================================
// Meaning quiz
// ============================================================================

// opts (all optional) — used by the older-word mixed drill (curve-drill.js):
//   deck         pre-built word list to quiz (else today-first deck)
//   wallet       shared coin wallet across drill phases
//   advanceSrs   also move each word along the SRS ladder (older-word drill only)
//   onComplete   called with { score, total, maxCombo } instead of the result screen
export async function startMeaning(container, allWords, opts = {}) {
    const settings = opts.settings || DEFAULT_LEARNER_SETTINGS;
    const todayDeck = wordsCreatedToday(allWords);
    if (opts.todayOnly) allWords = todayDeck;
    // allWords is pre-ordered today-first then by memory curve — keep that order.
    // For mission/selector decks, drop words that already hit today's cap.
    let deck = opts.deck;
    if (!deck && opts.todayOnly) {
        // The daily mission must cover every word added today. The attempt cap
        // applies to the free-form selector, not to this fixed mission deck.
        deck = allWords.slice(0, deckSizeFor(allWords, settings));
    } else if (!deck) {
        const pool = await uncappedDeck(allWords, "meaning");
        if (pool.length === 0) {
            renderCapReached(container, "meaning");
            return;
        }
        deck = pool.slice(0, deckSizeFor(pool, settings));
    }
    let idx = 0,
        score = 0,
        combo = 0,
        maxCombo = 0;
    deck = [...deck]; // requeue mutates; never mutate caller deck
    const firstTotal = deck.length; // pass/score count first attempts only
    if (!deck.length) { renderEmptyDeck(container, "meaning"); return; }
    const wallet = opts.wallet || makeWallet((await getUserCoins()).balance);

    function renderQ() {
        const word = deck[idx];
        const options = buildOptions(word, allWords);
        const total = firstTotal;
        const pct = Math.round((idx / total) * 100);
        const hasChi = options.some((o) => o.chinese); // any option has a Chinese meaning

        container.innerHTML = `
            <div style="max-width:560px;margin:0 auto">
                <div style="display:flex;justify-content:space-between;font-size:0.85rem;color:#666;margin-bottom:0.5rem">
                    <span>${Math.min(idx + 1, total)} / ${total}${deck[idx]?._retry ? " · retry" : ""}</span><span>${score} correct${idx > 0 ? ` · ${Math.round((score / idx) * 100)}%` : ""} · 🪙 <span id="walletNum">${wallet.balance}</span></span>
                </div>
                <div class="progress-bar-wrap" style="margin-bottom:1.5rem">
                    <div class="progress-bar-fill" style="width:${pct}%"></div>
                </div>
                <div class="review-card">
                    <div class="review-word">${esc(word.word)}</div>
                    ${word.ipa ? `<div class="review-ipa">${esc(word.ipa)}</div>` : ""}
                    ${word.part_of_speech ? `<div class="review-pos">${esc(word.part_of_speech)}</div>` : ""}
                    <p style="color:#666;margin-top:0.75rem">Which definition is correct?</p>
                    <div class="quiz-options" id="optionGrid"></div>
                    <div class="quiz-hints" style="display:flex;gap:0.5rem;justify-content:center;margin-top:1rem;flex-wrap:wrap">
                        <button id="hint5050" class="coin-btn" type="button">➗ Remove 2 Answers <span class="coin-cost">🪙</span></button>
                        ${hasChi ? `<button id="hintChi" class="coin-btn" type="button">🇨🇳 Reveal Chinese Meanings <span class="coin-cost">🪙</span></button>` : ""}
                    </div>
                </div>
            </div>`;

        const grid = document.getElementById("optionGrid");
        const hint5050 = document.getElementById("hint5050");
        const hintChi = document.getElementById("hintChi");
        const walletNum = document.getElementById("walletNum");
        let answered = false;
        let excludeUsed = false;
        let chiUsed = false;

        function refreshHintButtons() {
            walletNum.textContent = wallet.balance;
            hint5050.disabled = answered || excludeUsed || !wallet.canAfford();
            if (hintChi) hintChi.disabled = answered || chiUsed || !wallet.canAfford();
        }

        const optionBtns = [];
        options.forEach((opt) => {
            const btn = document.createElement("button");
            btn.className = "btn btn-secondary";
            btn.style.cssText =
                "text-align:left;font-size:0.9rem;padding:0.75rem;min-height:56px;display:flex;flex-direction:column;gap:4px;align-items:flex-start";
            btn.innerHTML =
                `<span>${esc(opt.text)}</span>` +
                (opt.chinese
                    ? `<span class="opt-chi" style="display:none;font-size:0.85rem;font-weight:600">🇨🇳 ${esc(opt.chinese)}</span>`
                    : "");
            btn.dataset.correct = opt.id === word.id ? "1" : "0";
            btn.addEventListener("click", async () => {
                if (answered) return;
                answered = true;
                const isCorrect = opt.id === word.id;
                if (isCorrect && !word._retry) {
                    score++;
                    combo++;
                    if (combo > maxCombo) maxCombo = combo;
                    if (combo === 5 || combo === 10 || combo === 20) comboPopup(combo);
                } else {
                    combo = 0;
                }

                grid.querySelectorAll("button").forEach((b) => (b.disabled = true));
                // Not colour-only: ✓/✗ marker + dark text on light tint
                // (white on teal/coral failed contrast).
                const mark = (b, ok) => {
                    b.style.background = ok ? "#d3f4ee" : "#ffe0e6";
                    b.style.color = ok ? "#065f56" : "#8f1d33";
                    b.style.border = `2px solid ${ok ? "#0b7a6e" : "#c92a42"}`;
                    b.insertAdjacentHTML("afterbegin",
                        `<span aria-hidden="true" style="font-weight:800">${ok ? "✓ Correct — " : "✗ Not this — "}</span>`);
                };
                mark(btn, isCorrect);
                if (!isCorrect) {
                    grid.querySelectorAll("button").forEach((b) => {
                        if (b.dataset.correct === "1") mark(b, true);
                    });
                }
                const fb = document.createElement("p");
                fb.setAttribute("role", "status");
                fb.style.cssText = "text-align:center;font-weight:700;margin-top:0.75rem";
                fb.textContent = isCorrect ? (word._retry ? "✓ Got it this time!" : "✓ Correct!")
                    : "✗ Not quite — the ✓ one is correct. You'll see it again soon.";
                if (!isCorrect && !word._retry) {
                    deck.splice(Math.min(deck.length, idx + 4), 0, { ...word, _retry: true });
                }
                grid.after(fb);
                refreshHintButtons();

                await Promise.all([
                    recordTestResult(word.id, "meaning", isCorrect),
                    opts.advanceSrs ? completeReview(word.id, isCorrect) : Promise.resolve(),
                ]);
                const advance = () => {
                    idx++;
                    if (idx < deck.length) renderQ();
                    else if (opts.onComplete) opts.onComplete({ score, total: firstTotal, maxCombo });
                    else
                        showResult(container, score, firstTotal, "meaning", maxCombo, wallet.spent, settings, () =>
                            startMeaning(container, allWords, { ...opts, deck: deck.filter(w => !w._retry), settings }),
                        );
                };
                if (isCorrect) setTimeout(advance, 900);
                else mountStudyCard(fb, word, { yourPick: opt.text }, advance);
            });
            grid.appendChild(btn);
            optionBtns.push(btn);
        });

        // 50/50 — fade out 2 wrong options for one coin.
        hint5050.addEventListener("click", async () => {
            if (answered || excludeUsed || !wallet.canAfford()) return;
            hint5050.disabled = true;
            const ok = await wallet.spend("hint5050");
            if (!ok) {
                refreshHintButtons();
                return;
            }
            const wrong = shuffle(optionBtns.filter((b) => b.dataset.correct === "0")).slice(0, 2);
            wrong.forEach((b) => {
                b.disabled = true;
                b.style.opacity = "0.3";
                b.style.textDecoration = "line-through";
            });
            excludeUsed = true;
            refreshHintButtons();
        });

        // Reveal each option's own Chinese meaning — costs one coin.
        hintChi?.addEventListener("click", async () => {
            if (answered || chiUsed || !wallet.canAfford()) return;
            hintChi.disabled = true;
            const ok = await wallet.spend("hintMeaningChi");
            if (!ok) {
                refreshHintButtons();
                return;
            }
            grid.querySelectorAll(".opt-chi").forEach((el) => {
                el.style.display = "block";
            });
            chiUsed = true;
            refreshHintButtons();
        });

        refreshHintButtons();
    }

    renderQ();
}

// Option text is the shortest clean definition matching the word's own
// part of speech (sense.js pickQuizDefinition). The old longest-line
// pick made the correct option systematically the longest — a length
// cue. Correct and distractor options use the identical pick, and each
// option's Chinese is sanitized so legacy garbage never shows as a hint.

function buildOptions(word, allWords) {
    // Each option carries the Chinese meaning of ITS OWN word, so the "Reveal
    // Chinese Meanings" hint can annotate every option, not just the question.
    const correctText = pickQuizDefinition(word.english_definition, word.part_of_speech) || word.word;
    const correct = { id: word.id, text: correctText, chinese: sanitizeChinese(word.chinese_definition, word.word) };
    const distractors = shuffle(
        allWords
            .filter((w) => w.id !== word.id && w.english_definition)
            .map((w) => ({ id: w.id, text: pickQuizDefinition(w.english_definition, w.part_of_speech), chinese: sanitizeChinese(w.chinese_definition, w.word) }))
            .filter((w) => w.text),
    ).slice(0, 3);

    while (distractors.length < 3) {
        distractors.push({
            id: `fallback-${distractors.length}`,
            text: `Definition of ${FALLBACK_WORDS[distractors.length]}`,
            chinese: null,
        });
    }

    return shuffle([correct, ...distractors]);
}

// ============================================================================
// Spelling quiz
// ============================================================================

// opts: same shape as startMeaning (deck / wallet / advanceSrs / onComplete).
export async function startSpelling(container, allWords, opts = {}) {
    const settings = opts.settings || DEFAULT_LEARNER_SETTINGS;
    const todayDeck = wordsCreatedToday(allWords);
    if (opts.todayOnly) allWords = todayDeck;
    // For mission/selector decks, drop words that already hit today's cap.
    const source = opts.deck || (opts.todayOnly ? allWords : await uncappedDeck(allWords, "spelling"));
    const eligible = opts.todayOnly ? source : source.filter((w) => w.chinese_definition || w.english_definition);
    if (!opts.deck && eligible.length === 0) {
        renderCapReached(container, "spelling");
        return;
    }
    const deck = [...(opts.deck || opts.todayOnly ? eligible : eligible.slice(0, deckSizeFor(eligible, settings)))];
    if (!deck.length) { renderEmptyDeck(container, "spelling"); return; }
    let idx = 0,
        score = 0,
        combo = 0,
        maxCombo = 0;
    const firstTotal = deck.length;
    const wallet = opts.wallet || makeWallet((await getUserCoins()).balance);

    function renderQ() {
        const word = deck[idx];
        const total = firstTotal;
        const pct = Math.round((idx / total) * 100);
        // First & last letter hint is meaningless on 1–3 letter words (it would
        // give away the whole answer), so those words get no hint button.
        const letterCount = [...word.word].filter((ch) => /[a-zA-Z]/.test(ch)).length;
        const showHint = letterCount >= 4;

        container.innerHTML = `
            <div style="max-width:560px;margin:0 auto">
                <div style="display:flex;justify-content:space-between;font-size:0.85rem;color:#666;margin-bottom:0.5rem">
                    <span>${Math.min(idx + 1, total)} / ${total}${deck[idx]?._retry ? " · retry" : ""}</span><span>${score} correct${idx > 0 ? ` · ${Math.round((score / idx) * 100)}%` : ""} · 🪙 <span id="walletNum">${wallet.balance}</span></span>
                </div>
                <div class="progress-bar-wrap" style="margin-bottom:1.5rem">
                    <div class="progress-bar-fill" style="width:${pct}%"></div>
                </div>
                <div class="review-card">
                    <p style="color:#666;margin-bottom:0.5rem">Spell the word that matches:</p>
                    ${spellingClueHtml(word)}
                    <div id="letterBoxes" class="letter-boxes">${letterBoxesHtml(word.word)}</div>
                    <div id="feedback" style="min-height:1.5rem;margin-top:0.75rem;text-align:center;font-weight:600"></div>
                    ${
                        showHint
                            ? `<div style="display:flex;gap:0.5rem;justify-content:center;margin-top:0.5rem;flex-wrap:wrap">
                        <button id="hintSpelling" class="coin-btn" type="button">💡 First &amp; last letter <span class="coin-cost">🪙1</span></button>
                    </div>`
                            : ""
                    }
                    <button id="submitSpelling" class="btn btn-primary btn-block" style="margin-top:1rem">Check</button>
                </div>
            </div>`;

        const boxesWrap = document.getElementById("letterBoxes");
        const submit = document.getElementById("submitSpelling");
        const hintBtn = document.getElementById("hintSpelling");
        const walletNum = document.getElementById("walletNum");
        let answered = false;

        // Editable letter inputs in left-to-right order (non-letter cells are static).
        const inputs = [...boxesWrap.querySelectorAll("input.letter-box")];

        function focusInput(i) {
            if (inputs[i]) inputs[i].focus();
        }
        // Locked hint letters (readOnly) are skipped when moving between boxes.
        function nextEditable(i) {
            let j = i + 1;
            while (j < inputs.length && inputs[j].readOnly) {
                j++;
            }
            return j;
        }
        function prevEditable(i) {
            let j = i - 1;
            while (j >= 0 && inputs[j].readOnly) {
                j--;
            }
            return j;
        }

        inputs.forEach((inp, i) => {
            inp.addEventListener("input", () => {
                inp.value = inp.value.replace(/[^a-zA-Z]/g, "").slice(-1);
                if (inp.value) focusInput(nextEditable(i));
            });
            inp.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    check();
                } else if (e.key === "Backspace" && !inp.value) {
                    // Step back to the previous editable box, never clearing a hint letter.
                    e.preventDefault();
                    const p = prevEditable(i);
                    if (p >= 0) {
                        inputs[p].value = "";
                        focusInput(p);
                    }
                }
            });
        });
        focusInput(0);

        function refreshHint() {
            walletNum.textContent = wallet.balance;
            if (hintBtn) hintBtn.disabled = answered || !wallet.canAfford() || hintBtn.dataset.used === "1";
        }

        // First & last editable letters revealed and locked, for one coin.
        hintBtn?.addEventListener("click", async () => {
            if (answered || !wallet.canAfford() || hintBtn.dataset.used === "1") return;
            hintBtn.disabled = true;
            const ok = await wallet.spend("hintSpelling");
            if (!ok) {
                refreshHint();
                return;
            }
            [inputs[0], inputs.at(-1)].forEach((inp) => {
                inp.value = word.word[Number(inp.dataset.pos)];
                inp.readOnly = true;
                inp.classList.add("revealed");
            });
            hintBtn.dataset.used = "1";
            refreshHint();
            focusInput(inputs.findIndex((inp) => !inp.readOnly));
        });

        function buildGuess() {
            // Reconstruct the word from boxes: static cells already hold their char.
            return [...boxesWrap.children]
                .map((cell) => {
                    if (cell.tagName === "INPUT") return cell.value;
                    return cell.dataset.char ?? "";
                })
                .join("");
        }

        async function check() {
            if (answered) return;
            if (!buildGuess().trim()) {
                const fb = document.getElementById("feedback");
                fb.textContent = "Type the word first — empty answers don't count.";
                fb.style.color = "#8a5a00";
                focusInput(inputs.findIndex((inp) => !inp.readOnly && !inp.value));
                return;
            }
            answered = true;
            const isCorrect = buildGuess().trim().toLowerCase() === word.word.toLowerCase();
            if (isCorrect && !word._retry) {
                score++;
                combo++;
                if (combo > maxCombo) maxCombo = combo;
                if (combo === 5 || combo === 10 || combo === 20) comboPopup(combo);
            } else {
                combo = 0;
            }

            const fb = document.getElementById("feedback");
            fb.textContent = isCorrect ? (word._retry ? "✓ Got it this time!" : "✓ Correct!")
                : `✗ The answer was: ${word.word} — you'll see it again soon.`;
            if (!isCorrect && !word._retry) {
                deck.splice(Math.min(deck.length, idx + 4), 0, { ...word, _retry: true });
            }
            fb.style.color = isCorrect ? "var(--success-color)" : "var(--danger-color)";

            submit.disabled = true;
            inputs.forEach((inp) => (inp.disabled = true));
            refreshHint();

            await Promise.all([
                recordTestResult(word.id, "spelling", isCorrect),
                opts.advanceSrs ? completeReview(word.id, isCorrect) : Promise.resolve(),
            ]);
            const advance = () => {
                idx++;
                if (idx < deck.length) renderQ();
                else if (opts.onComplete) opts.onComplete({ score, total: firstTotal, maxCombo });
                else
                    showResult(container, score, firstTotal, "spelling", maxCombo, wallet.spent, settings, () =>
                        startSpelling(container, allWords, { ...opts, deck: deck.filter(w => !w._retry), settings }),
                    );
            };
            if (isCorrect) setTimeout(advance, 1100);
            else mountStudyCard(fb, word, { yourPick: buildGuess().trim(), spelling: true }, advance);
        }

        submit.addEventListener("click", check);
        refreshHint();
    }

    renderQ();
}

// Prompt for the spelling quiz: part of speech + English + Chinese meanings.
function spellingClueHtml(word) {
    const parts = [];
    if (word.part_of_speech) {
        parts.push(`<p style="color:#888;font-style:italic;margin:0 0 0.35rem">${esc(word.part_of_speech)}</p>`);
    }
    // One definition — the same POS-matching sense the meaning quiz
    // uses — not a multi-sense dump that can contradict the Chinese.
    const def = pickQuizDefinition(word.english_definition, word.part_of_speech);
    if (def) {
        parts.push(`<p style="font-size:1.05rem;font-weight:600;margin:0 0 0.35rem">${esc(def)}</p>`);
    }
    const zh = sanitizeChinese(word.chinese_definition, word.word);
    if (zh) {
        parts.push(
            `<p style="font-size:1.1rem;font-weight:600;margin:0 0 0.5rem">🇨🇳 ${esc(zh)}</p>`,
        );
    }
    return parts.join("") || '<p style="margin-bottom:0.5rem">Spell this word</p>';
}

// One box per character: letters are editable inputs; everything else (spaces,
// hyphens, apostrophes…) is revealed up-front as a static cell.
function letterBoxesHtml(word) {
    return [...word]
        .map((ch, i) => {
            if (/[a-zA-Z]/.test(ch)) {
                return `<input class="letter-box" data-pos="${i}" type="text" inputmode="latin"
                       maxlength="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">`;
            }
            const display = ch === " " ? "&nbsp;" : esc(ch);
            return `<span class="letter-box letter-static" data-char="${esc(ch)}">${display}</span>`;
        })
        .join("");
}

// ============================================================================
// Mixed challenge + Bonus round — listening / cloze / synonym / say-it
// ============================================================================
// Bonus words always mean MORE practice: each bonus word gets two extra
// questions in the Bonus round (bonusRoundPlan), interleaved with new/older
// words. Mixed challenge rotates modality by SRS level over due/today/bonus
// words. Wrong answers correct immediately and requeue a few questions
// later; score/pass count first attempts only. Anti-grind: words at today's
// cap for the mapped test_type are skipped (except bonus round, which is
// the reward for extra words — still capped by plan size).

export async function startMixed(container, allWords, opts = {}) {
    const settings = opts.settings || DEFAULT_LEARNER_SETTINGS;
    const today = localYMD(new Date());
    const bonus = bonusWordsToday(allWords, settings.dailyNewWords, today);
    const bonusIds = new Set(bonus.map(w => w.id));

    let plan;
    if (opts.plan) {
        plan = interleave(opts.plan);
    } else if (opts.bonusOnly) {
        if (!bonus.length) {
            container.innerHTML = `
                <div class="empty-state" style="max-width:480px;margin:2rem auto">
                    <span class="empty-icon">⭐</span>
                    <h3>No bonus words yet today</h3>
                    <p>Add more than ${settings.dailyNewWords} new words and the extra ones
                       unlock a Bonus round with extra questions and extra earning!</p>
                    <div style="display:flex;gap:0.75rem;justify-content:center;margin-top:1.5rem;flex-wrap:wrap">
                        <a href="#/learner/add-word" class="btn btn-primary">Add a Word</a>
                        <a href="#/learner/home" class="btn btn-secondary">Home</a>
                    </div>
                </div>`;
            return;
        }
        const interleavers = allWords.filter(w => !bonusIds.has(w.id)).slice(0, 12);
        plan = bonusRoundPlan(bonus, { interleavers });
    } else {
        // Due-first, then today's (bonus flagged), interleaved.
        const due = allWords.filter(w => (w.next_review_date || today) <= today);
        const pool = (due.length ? due : allWords).slice(0, Math.max(settings.dailyNewWords, bonus.length + settings.dailyNewWords));
        plan = interleave(buildQuestionPlan(pool, { bonusIds }));
    }
    if (!plan.length) { renderEmptyDeck(container, "mixed"); return; }

    // Anti-grind cap per mapped test_type (bonus round exempt: it IS the
    // extra practice, bounded by plan cap).
    if (!opts.bonusOnly && !opts.plan) {
        const counts = {};
        for (const t of ["meaning", "spelling", "listening", "review"]) counts[t] = await getTodayAttemptCounts(t);
        plan = plan.filter(it => (counts[testTypeFor(it.modality)]?.get(it.word.id) || 0) < DAILY_QUIZ_CAP);
        if (!plan.length) { renderCapReached(container, "mixed"); return; }
    }

    const wallet = opts.wallet || makeWallet((await getUserCoins()).balance);
    const queue = [...plan];
    const firstTotal = queue.length;
    let idx = 0, score = 0, combo = 0, maxCombo = 0, answeredFirst = 0;

    function header(item) {
        const pct = Math.round((answeredFirst / firstTotal) * 100);
        const meta = MODALITIES[item.modality];
        return `
            <div style="display:flex;justify-content:space-between;font-size:0.85rem;color:#666;margin-bottom:0.5rem">
                <span>${Math.min(answeredFirst + 1, firstTotal)} / ${firstTotal}${item.retry ? " · retry" : ""}</span>
                <span>${score} first-try correct · 🪙 ${wallet.balance}</span>
            </div>
            <div class="progress-bar-wrap" style="margin-bottom:1.5rem">
                <div class="progress-bar-fill" style="width:${pct}%"></div>
            </div>
            <div style="text-align:center;font-weight:700;margin-bottom:0.75rem">
                ${meta.icon} ${meta.label}${item.bonus ? ' <span style="color:#b7791f">⭐ bonus word</span>' : ""}
            </div>`;
    }

    function speak(word, rate = 0.85) {
        // Broken/404 audio falls back to TTS inside playPronunciation;
        // rate only applies to the TTS path via speakWord default.
        if (word.audio_url_us) { playPronunciation(word.word, "en-US", word.audio_url_us); return; }
        tts(word.word, rate);
    }
    function tts(text, rate = 0.85) {
        try {
            const u = new SpeechSynthesisUtterance(text);
            u.lang = "en-US"; u.rate = rate;
            speechSynthesis.cancel(); speechSynthesis.speak(u);
        } catch { /* no TTS available */ }
    }

    async function finishAnswer(item, isCorrect, feedbackEl) {
        if (!item.retry) {
            answeredFirst++;
            if (isCorrect) {
                score++; combo++;
                if (combo > maxCombo) maxCombo = combo;
                if (combo === 5 || combo === 10 || combo === 20) comboPopup(combo);
            } else combo = 0;
        }
        if (!isCorrect) requeueWrong(queue, idx, item, 3);
        const tag = opts.bonusOnly ? "bonus-round" : "mixed";
        await Promise.all([
            recordTestResult(item.word.id, testTypeFor(item.modality), isCorrect,
                `${tag}:${item.modality}${item.retry ? ":retry" : ":first"}`),
            opts.advanceSrs && !item.retry ? completeReview(item.word.id, isCorrect) : Promise.resolve(),
        ]);
        const advance = () => {
            idx++;
            if (idx < queue.length) renderQ();
            else if (opts.onComplete) opts.onComplete({ score, total: firstTotal, maxCombo });
            else showResult(container, score, firstTotal, opts.bonusOnly ? "bonus" : "mixed",
                maxCombo, wallet.spent, settings, null);
        };
        if (isCorrect) setTimeout(advance, 900);
        else {
            const fbEl = document.getElementById("feedback");
            // Say-it already shows the full word, example and pronunciation
            // on the question screen itself, so its study card would only
            // repeat the same screen — it keeps the timed advance.
            if (fbEl && item.modality !== "say" && item.modality !== "review")
                mountStudyCard(fbEl, item.word, { spelling: item.modality === "spelling" || item.modality === "cloze" }, advance);
            else setTimeout(advance, 1900);
        }
    }

    function choiceQuestion(item, promptHtml, options) {
        // options: [{text, correct}]
        container.innerHTML = `
            <div style="max-width:560px;margin:0 auto">${header(item)}
                <div class="review-card">${promptHtml}
                    <div class="quiz-options" id="optionGrid" style="margin-top:1rem"></div>
                    <div id="feedback" role="status" style="min-height:1.5rem;margin-top:0.75rem;text-align:center;font-weight:700"></div>
                </div>
            </div>`;
        const grid = document.getElementById("optionGrid");
        let answered = false;
        shuffle(options).forEach(opt => {
            const btn = document.createElement("button");
            btn.className = "btn btn-secondary";
            btn.style.cssText = "text-align:left;font-size:1rem;padding:0.85rem;min-height:52px;width:100%";
            btn.textContent = opt.text;
            btn.addEventListener("click", () => {
                if (answered) return;
                answered = true;
                grid.querySelectorAll("button").forEach(b => {
                    b.disabled = true;
                    if (b.textContent === options.find(o => o.correct)?.text) {
                        b.style.background = "#d3f4ee"; b.style.color = "#065f56";
                        b.style.border = "2px solid #0b7a6e";
                        b.insertAdjacentHTML("afterbegin", '<span style="font-weight:800">✓ </span>');
                    }
                });
                if (!opt.correct) {
                    btn.style.background = "#ffe0e6"; btn.style.color = "#8f1d33";
                    btn.style.border = "2px solid #c92a42";
                    btn.insertAdjacentHTML("afterbegin", '<span style="font-weight:800">✗ </span>');
                }
                document.getElementById("feedback").innerHTML = pronButtonsHtml(item.word) + " " +
                    (opt.correct ? (item.retry ? "✓ Got it this time!" : "✓ Correct!")
                        : `✗ Answer: ${item.word.word} — you'll see it again soon.`);
                finishAnswer(item, opt.correct);
            });
            grid.appendChild(btn);
        });
        document.getElementById("playBtn")?.addEventListener("click", () => speak(item.word));
        document.getElementById("slowBtn")?.addEventListener("click", () => tts(item.word.word, 0.55));
        if (item.modality === "listening") speak(item.word);
    }

    function typeQuestion(item, promptHtml) {
        container.innerHTML = `
            <div style="max-width:560px;margin:0 auto">${header(item)}
                <div class="review-card">${promptHtml}
                    <input id="typeInput" type="text" autocomplete="off" autocorrect="off"
                        autocapitalize="off" spellcheck="false" placeholder="Type the word"
                        style="width:100%;min-height:52px;font-size:1.15rem;text-align:center;margin-top:1rem">
                    <div id="feedback" role="status" style="min-height:1.5rem;margin-top:0.75rem;text-align:center;font-weight:700"></div>
                    <button id="checkBtn" class="btn btn-primary btn-block" style="margin-top:0.5rem">Check</button>
                </div>
            </div>`;
        const input = document.getElementById("typeInput");
        const check = document.getElementById("checkBtn");
        let answered = false;
        input.focus();
        const submit = () => {
            if (answered) return;
            if (!input.value.trim()) {
                document.getElementById("feedback").textContent = "Type the word first — empty answers don't count.";
                return;
            }
            answered = true;
            const isCorrect = input.value.trim().toLowerCase() === item.word.word.toLowerCase();
            input.disabled = true; check.disabled = true;
            document.getElementById("feedback").innerHTML = pronButtonsHtml(item.word) + " " +
                (isCorrect ? (item.retry ? "✓ Got it this time!" : "✓ Correct!")
                    : `✗ Answer: ${item.word.word} — you'll see it again soon.`);
            finishAnswer(item, isCorrect);
        };
        check.addEventListener("click", submit);
        input.addEventListener("keydown", e => { if (e.key === "Enter") submit(); });
    }

    function sayQuestion(item) {
        const w = item.word;
        container.innerHTML = `
            <div style="max-width:560px;margin:0 auto">${header(item)}
                <div class="review-card" style="text-align:center">
                    <div class="review-word">${esc(w.word)}</div>
                    ${w.ipa ? `<div class="review-ipa">${esc(w.ipa)}</div>` : ""}
                    <p style="color:#666">Say it out loud, then shadow the voice. Microphone is optional trial practice.</p>
                    <div style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap;margin:1rem 0">
                        <button id="playBtn" class="btn btn-secondary" type="button">🔊 Hear it</button>
                        <button id="slowBtn" class="btn btn-secondary" type="button">🐢 Slow</button>
                    </div><div style="margin:0.35rem 0">${pronButtonsHtml(w)}</div>
                    ${cleanExample(w.example_sentence) ? `<p style="color:#555;font-style:italic">"${esc(cleanExample(w.example_sentence))}"</p>
                    <div style="display:flex;gap:0.5rem;justify-content:center;margin:0.5rem 0">
                        <button id="sayTargetWord" class="btn btn-primary btn-sm" type="button">Say the word</button>
                        <button id="sayTargetSentence" class="btn btn-secondary btn-sm" type="button">Say the sentence</button>
                    </div>` : ""}
                    <div id="sayItTrial"></div>
                    <div id="feedback" role="status" style="min-height:1.5rem;font-weight:700"></div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;margin-top:0.75rem">
                        <button id="sayWrong" class="btn btn-danger" type="button">✗ Still tricky</button>
                        <button id="sayRight" class="btn btn-success" type="button">✓ I said it well</button>
                    </div>
                </div>
            </div>`;
        document.getElementById("playBtn").addEventListener("click", () => speak(w));
        document.getElementById("slowBtn").addEventListener("click", () => tts(w.word, 0.55));
        let sayTarget = w.word;
        mountSayIt(document.getElementById("sayItTrial"), () => sayTarget);
        const tw = document.getElementById("sayTargetWord"), ts = document.getElementById("sayTargetSentence");
        tw?.addEventListener("click", () => { sayTarget = w.word; tw.className = "btn btn-primary btn-sm"; ts.className = "btn btn-secondary btn-sm"; });
        ts?.addEventListener("click", () => { sayTarget = cleanExample(w.example_sentence); ts.className = "btn btn-primary btn-sm"; tw.className = "btn btn-secondary btn-sm"; tts(sayTarget, 0.8); });
        let answered = false;
        const rate = ok => {
            if (answered) return;
            answered = true;
            document.getElementById("feedback").textContent = ok ? "✓ Nice speaking!" : "✗ Keep practising — it will come back soon.";
            finishAnswer(item, ok);
        };
        document.getElementById("sayRight").addEventListener("click", () => rate(true));
        document.getElementById("sayWrong").addEventListener("click", () => rate(false));
    }

    function renderQ() {
        bindPronButtons(container);
        const item = queue[idx];
        const w = item.word;
        const distractors = shuffle(allWords.filter(x => x.id !== w.id)).slice(0, 3);
        switch (item.modality) {
            case "listening":
                choiceQuestion(item, `
                    <p style="color:#666;text-align:center">Listen — which word do you hear?</p>
                    <div style="display:flex;gap:0.5rem;justify-content:center;margin:0.75rem 0">
                        <button id="playBtn" class="btn btn-primary" type="button">🔊 Play again</button>
                        <button id="slowBtn" class="btn btn-secondary" type="button">🐢 Slow</button>
                    </div><div style="text-align:center;margin:0.35rem 0">${pronButtonsHtml(w)}</div>`,
                    [{ text: w.word, correct: true }, ...distractors.map(d => ({ text: d.word, correct: false }))]);
                break;
            case "cloze": {
                const sentence = clozeSentence(w);
                if (!sentence) { item.modality = "spelling"; renderQ(); return; }
                typeQuestion(item, `
                    <p style="color:#666;text-align:center">Fill in the missing word:</p>
                    <p style="font-size:1.15rem;text-align:center;margin:0.75rem 0">"${esc(sentence)}"</p>
                    ${sanitizeChinese(w.chinese_definition, w.word) ? `<p style="text-align:center;color:#888">🇨🇳 ${esc(sanitizeChinese(w.chinese_definition, w.word))}</p>` : ""}`);
                break;
            }
            case "synonym": {
                const syns = parseWordList(w.synonyms);
                const ants = parseWordList(w.antonyms);
                const useAntonym = !syns.length || (ants.length && idx % 2 === 1);
                const answer = useAntonym ? ants[0] : syns[0];
                if (!answer) { item.modality = "meaning"; renderQ(); return; }
                const pool = shuffle(allWords.flatMap(x => parseWordList(x.synonyms))).filter(x => x !== answer).slice(0, 3);
                while (pool.length < 3) pool.push(FALLBACK_WORDS[pool.length]);
                choiceQuestion(item, `
                    <div class="review-word" style="text-align:center">${esc(w.word)}</div><div style="text-align:center;margin:0.35rem 0">${pronButtonsHtml(w)}</div>
                    <p style="color:#666;text-align:center">Which word means ${useAntonym ? "the <strong>opposite</strong>" : "almost the <strong>same</strong>"}?</p>`,
                    [{ text: answer, correct: true }, ...pool.map(t => ({ text: t, correct: false }))]);
                break;
            }
            case "say":
            case "review":
                sayQuestion(item);
                break;
            case "spelling":
                typeQuestion(item, spellingClueHtml(w));
                break;
            default: { // meaning
                const options = buildOptions(w, allWords);
                choiceQuestion(item, `
                    <div class="review-word" style="text-align:center">${esc(w.word)}</div><div style="text-align:center;margin:0.35rem 0">${pronButtonsHtml(w)}</div>
                    <p style="color:#666;text-align:center">Which definition is correct?</p>`,
                    options.map(o => ({ text: o.text, correct: o.id === w.id })));
            }
        }
    }

    renderQ();
}

// ============================================================================
// Wrong-answer study card (2026-12-25, Huimin's request)
// ============================================================================
// A wrong answer used to flash past in about 1-2 seconds. Now the full
// word stays on screen — spelling, pronunciation, meanings, example —
// until the learner taps "Got it — Next". Correct answers keep the fast
// auto-advance pace. Used by every quiz flow below (meaning, spelling,
// mixed/bonus, and through them the older-word Curve Drill).
function studyCardHtml(word, { yourPick = null, spelling = false } = {}) {
    const zh = sanitizeChinese(word.chinese_definition, word.word);
    const example = cleanExample(word.example_sentence);
    return `
    <div class="study-card" style="text-align:left;background:#fff8e6;border:2px solid #f0c75e;border-radius:14px;padding:1rem;margin-top:0.85rem">
        <div style="font-size:1.4rem;font-weight:800;line-height:1.25">${esc(word.word)}</div>
        ${word.part_of_speech ? `<div style="color:#888;font-style:italic">${esc(word.part_of_speech)}</div>` : ""}
        <div style="margin:0.45rem 0">${pronButtonsHtml(word)}</div>
        ${spelling ? `<div style="font-size:1.05rem;margin:0.3rem 0">🔤 ${esc([...word.word].join(" · "))}</div>` : ""}
        ${yourPick ? `<p style="margin:0.35rem 0;color:#8f1d33">✗ Your answer: <strong>${esc(yourPick)}</strong></p>` : ""}
        ${word.english_definition ? `<p style="margin:0.35rem 0"><strong>English:</strong> ${esc(word.english_definition)}</p>` : ""}
        ${zh ? `<p style="margin:0.35rem 0"><strong>中文:</strong> ${esc(zh)}</p>` : ""}
        ${example ? `<p style="margin:0.35rem 0;color:#555;font-style:italic">"${esc(example)}"</p>` : ""}
        <button type="button" class="btn btn-primary btn-block study-next-btn" style="margin-top:0.75rem;min-height:52px">Got it — Next →</button>
    </div>`;
}

function mountStudyCard(afterEl, word, opts, onNext) {
    const card = document.createElement("div");
    card.innerHTML = studyCardHtml(word, opts);
    afterEl.after(card);
    bindPronButtons(card);
    const btn = card.querySelector(".study-next-btn");
    btn.addEventListener("click", () => { btn.disabled = true; onNext(); });
    return card;
}

// ============================================================================
// Result screen
// ============================================================================

async function showResult(container, score, total, mode, maxCombo = 0, hintsSpent = 0, settings = DEFAULT_LEARNER_SETTINGS, onRedo = null) {
    const pct = Math.round((score / total) * 100);
    const perfect = score === total && total > 0;
    const requiredCorrect = missionThreshold(total, settings.missionPassPct);
    const passed = score >= requiredCorrect;
    const trophy = pct >= 80 ? "🌟" : pct >= 50 ? "👍" : "💪";

    const result = await runAfterActivity({
        sessionType: mode === "spelling" ? "quiz-spelling" : mode === "bonus" ? "quiz-bonus" : mode === "mixed" ? "quiz-mixed" : "quiz-meaning",
        answered: total,
        correct: score,
        maxCombo,
        perfectSession: perfect,
    });

    // Hints already cost real coins (persisted), so subtract them from the
    // celebrated earnings to match the wallet the learner now sees.
    const netCoins = Math.max(0, result.coinsDelta - hintsSpent);
    const coinsEvent = result.events.find((e) => e.type === "coins");
    if (coinsEvent) {
        coinsEvent.payload.amount = netCoins;
        if (netCoins === 0) result.events = result.events.filter((e) => e !== coinsEvent);
    }

    container.innerHTML = `
        <div class="review-card" style="max-width:480px;margin:2rem auto;text-align:center">
            <div style="font-size:3rem;margin-bottom:1rem">${trophy}</div>
            <h2>${passed ? "Quiz Passed!" : "Keep Practising"}</h2>
            <p style="font-size:1.15rem;color:#666;margin:0.75rem 0">${score} / ${total} correct (${pct}%)</p>
            ${!passed ? `<p style="color:#666;margin:0.5rem 0">You need ${requiredCorrect} correct answers to complete today's mission.</p>` : ""}
            ${netCoins > 0 ? `<p class="session-coins">🪙 +${netCoins} coins earned!</p>` : ""}
            ${hintsSpent > 0 ? `<p style="font-size:0.85rem;color:#999;margin:0">💡 ${hintsSpent} coin${hintsSpent === 1 ? "" : "s"} spent on hints</p>` : ""}
            <div style="display:flex;gap:0.75rem;justify-content:center;margin-top:1.5rem;flex-wrap:wrap">
                ${!passed && onRedo ? `<button id="redoQuizBtn" class="btn btn-primary">Redo Quiz</button>` : ""}
                <a href="#/learner/garden" class="btn btn-secondary">🌳 Garden</a>
                <a href="#/learner/home" class="btn btn-secondary">Home</a>
            </div>
        </div>`;
    document.getElementById("redoQuizBtn")?.addEventListener("click", onRedo);

    celebrateEvents(result.events);
}

// ============================================================================
// Helpers
// ============================================================================

function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function esc(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}
