# Learning: SRS, Daily Missions & Quizzes

> Detail doc for [CLAUDE.md](../CLAUDE.md). The learning loop: spaced repetition,
> daily missions, and the quiz types. See also [rewards.md](rewards.md) for what
> activities award.

## Spaced Repetition (SRS)

Fixed interval ladder. No SM-2.

```
Level 0 → 1 day
Level 1 → 3 days
Level 2 → 7 days
Level 3 → 14 days
Level 4 → 30 days
Level 5 → 60 days  (mastered, shown in garden, rarely prompted)

Correct answer: level = min(level + 1, 5), next_review_date = today + interval
Wrong answer:   level = 0, next_review_date = tomorrow
```

"Due today" = `next_review_date <= CURRENT_DATE`
"Mastered" = `review_level >= 4`

**What advances the ladder.** Reaching mastery takes ~4 correct reviews over
~25 days, so most retention work is re-practising *older* words. A flashcard
review (`completeReview`) always advances the ladder. Meaning/spelling quizzes
on **today's** new words do **not** (those are pure same-day practice — missions
3–4). But in the **older-word mixed drill** (mission 5), every modality advances
the ladder: a correct recall in review *or* meaning *or* spelling counts and
reschedules the word. Quiz pages take `advanceSrs` for this (`pages/quiz.js`).

---

## Daily Missions

Defined in `js/lib/missions.js`; progress data comes from `db.getDailyProgress(userId, settings)`. The parent sets each learner's daily new-word target (1–50, default 15), older-word target (0–60, default 30), and pass rate (50–100%, default 85%) in the dashboard. Changes apply immediately, including to today's progress. Shown interactively on `#/learner/home` and read-only on the parent dashboard (`renderMissionList(missions, { readOnly: true })`).

Five missions per day:

1. **Add the learner's daily new-word target** — always unlocked (default 15).
2. **Review today's new words** ┐
3. **Meaning quiz (today's words)** ├─ unlock once mission 1 is met; targets scale to the number of words added today.
4. **Spelling quiz (today's words)** ┘
5. **Practice older words** — always unlocked unless the parent sets the target to 0; the older-word **mixed drill** (see below); target is min(learner's older-word target, still-due curve words), default cap 30.

Missions 2–4 only count `test_results` rows for **today's** new words (mission 2 via `test_type = 'review'`, missions 3–4 via `'meaning'`/`'spelling'`). Mission 5 counts **older** words (created before today) answered correctly in **any** of the three modalities — `getDailyProgress.reviewsCurveDone` is the distinct-older-word union across `review`/`meaning`/`spelling`. The progress number is always **distinct words answered *correctly* today** — a wrong answer does not advance the goal. Completion uses `ceil(target × pass rate / 100)`; with an older-word target of 0, mission 5 is disabled and labeled "Turned off by parent".

### Older-word mixed drill (mission 5)

`pages/curve-drill.js` (route `#/learner/curve-drill`, no nav tab — reached from the mission card). It pulls the SRS-due older words (`getWordsForReviewToday('curve', olderTarget)`, capped by the learner's goal), **round-robins** them across three back-to-back phases — flashcard review → meaning quiz → spelling quiz — and shows **one** result screen with a single `runAfterActivity` for the whole drill. A shared coin wallet carries hint spending across phases. Every phase runs with `advanceSrs`, so each due word climbs the ladder once. The drill reuses the same renderers as the standalone pages: `runReviewSession` (exported from `pages/review.js`) and `startMeaning`/`startSpelling` (exported from `pages/quiz.js`, which take an injected `deck` + `wallet` + `advanceSrs` + `onComplete`).

**Completion threshold:** A mission is "done" once `current >= ceil(target × missionPassPct / 100)` (default 85%, via `missionThreshold(target, passPct)`) — a little slack so a missed word or two doesn't block the day. The displayed target stays the full number; the progress bar snaps to full when the pass mark is reached. The rule is applied in `buildMissions` (learner home + parent dashboard share it, so the view is identical) and mirrored in `getMissionHistory`'s `coreDone`.

**Per-mission color (themed).** Each card is tinted by its `data-key` via a `--mc` CSS variable (left accent stripe + icon chip + progress bar): add = blue, reviewNew = teal, meaning = rose, spelling = orange, reviewCurve = green. The `.mission-card[data-key]` attribute selector outranks the state classes so the stripe keeps its color in every state.

**Today's accuracy + effort in the description.** `getDailyProgress` also returns today's accuracy per tested mission (`reviewsNewAcc`, `reviewsCurveAcc`, `meaningAcc`, `spellingAcc` — % correct over *attempts*, scoped the same way as each mission's count, `null` when nothing attempted yet) plus the matching attempt totals (`reviewsNewTries`, `meaningTries`, `spellingTries`, `reviewsCurveTries`). `buildMissions` carries these as `accuracy`/`attempts` and the mission subtitle appends `🎯 N% · M tries` (the `add` mission has none). Shown on both learner home and parent dashboard.

### Mission history (parent dashboard)

`db.getMissionHistory(userId, days = 14, settings)` returns one row per day (newest first) reconstructed from `words.created_at` and `test_results`: `{ date, wordsAdded, reviewsNew, reviewsCurve, meaning, spelling, totalTests, hasActivity, coreDone }`. Each parent dashboard card has a lazy-loaded "View mission history" toggle that renders the days with activity. History is re-scored with the learner's **current** goals; settings are not effective-dated, so past completion marks may change when a parent edits goals.

`coreDone` reflects the add goal **plus** the three new-word practice missions only — the "review older words" mission is excluded because its point-in-time due-state can't be reconstructed historically.

---

## Quiz Types

Every review and quiz session shows a **live accuracy rate** in the in-session header (e.g. `7 correct · 88%`, computed from answers so far), and the completion screen shows the final `X / Y correct (pct%)`.

**Deck size:** the free quiz deck starts at the learner's daily new-word target (default 15), but if more new words were added today the deck grows to cover **all** of them (`deckSizeFor()` = `max(dailyNewWordsTarget, newWordsToday)`), so the day's practice missions stay completable. Review scope `'new'` is uncapped (`getWordsForReviewToday('new')`); `'curve'` is capped by the learner's older-word target, while free-review scope `'all'` retains its independent 30-word cap.

**Daily practice cap (anti-grind):** in the meaning/spelling selector & mission decks, a word that's already been quizzed `DAILY_QUIZ_CAP = 5` times **today in that modality** drops out of the deck (`db.getTodayAttemptCounts(testType)` → filter in `startMeaning`/`startSpelling` when no `opts.deck`). When everything is capped, the quiz shows a "Great practising!" screen pointing to the older-word drill. This throttles the "re-quiz the same words to farm coins" loop **without touching the coin formula** — coins are still earned per attempt (Decision 13 intact); there are simply fewer attempts to make. Flashcard *review* needs no cap: a rating advances SRS and pushes `next_review_date` out, so each word self-limits to ~once/day. The older-word drill passes its own `opts.deck` (SRS-due words, also ~once/day) and is exempt.

### Meaning Quiz
- Show the word
- 4 options: 1 correct + 3 random distractors from word list
- Option text = **single best definition** via `pickBestDef()`: picks the longest line from `english_definition`, strips the leading "(pos) " tag — prevents the full multi-definition dump from making the answer obvious
- If word list < 4 words, pad with hardcoded common words
- Each option carries the Chinese meaning of **its own** word (`buildOptions` adds `chinese` per option), shown as a hidden `.opt-chi` line under each option button.
- **Two paid hint buttons, each costs 1 coin:**
  - "➗ Remove 2 Answers" — fades out two wrong options.
  - "🇨🇳 Reveal Chinese Meanings" — reveals **every** option's own Chinese meaning (the corresponding Chinese of each definition, not the question word's); only rendered when at least one option has a Chinese meaning.
  - The two are independent (no ordering/gating between them). Each is single-use per question and disables once used, after the question is answered, or when the wallet can't afford it.

### Spelling Quiz

- Prompt shows **part of speech + English definition(s) + Chinese meaning** (all three)
- Input is **one box per letter** (so the word length is visible by default). Editable boxes accept a single letter each and auto-advance; non-letter characters (spaces, hyphens, apostrophes…) render as **pre-revealed** static cells
- **Hint (cost 1 🪙):** "💡 First & last letter" reveals and locks the first and last letter boxes
- Compare case-insensitive, trimmed (reconstructed from the boxes)

### Quiz hint coins

Hints are spent live via `buyGardenItem()` against hidden `SHOP` entries (`hint5050`, `hintMeaningChi`, `hintSpelling`, each `type: 'hint'`, `cost: 1`, `hidden: true`). Because `type: 'hint'` is **not** one-off, every purchase is re-counted in `getUserCoins()` — i.e. each hint really costs a coin. `shopList()` filters out `hidden` items so they never appear in the Garden Shop. The quiz result screen subtracts hint coins from the celebrated earnings.

**Hint button styling:** paid hint buttons use the `.coin-btn` class — a **golden background + border** matching the home coin chip (`.coin-chip`). They do **not** show a minus sign, parentheses, or a number; the cost is shown as a plain `🪙` (just the coin glyph) in a `.coin-cost` span. Used in both quizzes (meaning: "Remove 2 Answers" / "Reveal Chinese Meanings"; spelling: "First & last letter").

### Listening Quiz (Phase 2)
- Use browser `SpeechSynthesis` API — no external API needed
- Speak the word, user types spelling

### Dynamic targets beyond the daily goal

Adding words is never capped. `dynamicTargets(wordsAdded, settings)` in
`js/lib/missions.js` is the single rule: bonus = max(0, added − new target);
effective new/practice target = max(new target, added), so review/meaning/
spelling decks and pass counts (ceil(effective × pass%)) include every bonus
word; effective older target = max(0, older target − bonus), keeping total
daily load stable while extra practice remains voluntarily available
(done mission cards offer "Practice more"; anti-grind cap unchanged).
Tiny Lander unlock and mission history use the same dynamic pass counts;
history rows expose `bonusWords` and per-day `bonusEarning`. Labels celebrate
bonus ("15/15 target · +5 bonus words 🎉 · +10 bonus 🪙/☀️") rather than
punishing extra learning. Bonus words also earn more (prospective from
2026-12-21): +2 extra coins and +2 extra Sunlight per bonus word added, +1
extra each for the first correct answer per modality on a bonus word — see
[rewards.md](rewards.md#bonus-words--jslibbonusjs).

### Effective questions & reviews (Phase A)

`js/lib/questions.js` is the pure planning layer (no schema change;
`test_type` mapping stays inside the existing check constraint:
cloze→`spelling`, synonym→`meaning`, say-it→`review`, listening native).

- **Bonus words always mean more practice.** Beyond the daily target, each
  bonus word gets **two extra questions** in a ⭐ Bonus round mission card
  (listening/cloze/synonym/say-it/meaning/spelling rotation, data permitting),
  interleaved with a few new/older words; count scales with bonus
  (5 bonus → 10 bonus questions + 3 interleavers, cap 30). Bonus earning
  is unchanged and now also pays first-correct listening.
- **New question types from existing data:** 🎧 Listening (audio file or
  speechSynthesis TTS, slow replay, choose the word), ✏️ Cloze (example
  sentence with the word blanked, type it), 🔀 Synonym/antonym match,
  🗣️ Say-it/shadow self-check (no microphone permission). Mixed Challenge
  in the quiz selector rotates these by SRS level: low = recognition
  (meaning/listening), mid = production (spelling/cloze), high =
  listening/cloze/synonym/say-it. Missing example/synonyms fall back
  gracefully.
- **Interleaving:** older-word drill is now one mixed session (due-first,
  modality by level, shuffled, no same word back-to-back) instead of
  blocked review→meaning→spelling phases. Every answer still advances SRS
  once (first attempt only).
- **Wrong → correct → spaced retry:** immediate correction, then the word
  requeues ~3 questions later in the same session (quiz, mixed, bonus,
  review). Score/pass count **first attempts only**; retries are practice
  and cannot farm coins or double-advance SRS. Hints/pass slack and the
  5/day anti-grind cap are preserved (bonus round bounded by plan cap).
- **First-attempt retention:** parent dashboard 🧠 Retention 7d+ = first
  attempt of the day on words created ≥7 days earlier, last 30 days
  (`firstAttemptRetention()`), with sample size; learner home shows it
  subtly once n≥5. This measures remembering later, not same-day cramming.
- **SRS ladder unchanged** (flagged, not silently changed): lapse still
  resets to level 0. Softer lapse / graduation remain a separate decision.
- **Deferred:** microphone pronunciation scoring, AI-generated sentences/
  cloze, productive sentence-writing grading, listening dictation of full
  sentences.
