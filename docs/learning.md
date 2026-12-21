# Learning: SRS, Daily Missions & Quizzes

> Detail doc for [AGENTS.md](../AGENTS.md). The learning loop: spaced repetition,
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

**Queue ordering (anti-starvation).** Due words are ordered by priority
score `overdueDays x (1 + level/5)` (`js/lib/srs.js`
`selectReviewQueue`/`sortPrioritizedWords`, pure + unit-tested in
`tests/srs-queue.test.mjs`), not level-ascending — a level-5 word 16 days
overdue (score 32) outranks a level-0 word 30 days overdue (score 30), so
high-level words are not starved by a level-0 backlog. Tie-breaks: overdue
days desc, level desc, due date asc, created asc, word_id asc (total order,
deterministic). Scopes unchanged: `'new'` today-only uncapped, `'curve'`
older due capped at the older-word target, `'all'` today-first capped at
30. Both queue fetches paginate (`fetchAllRows`, stable order) past
PostgREST's 1000-row cap.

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
- Option text = **shortest clean POS-matching definition** via `pickQuizDefinition()` (`js/lib/sense.js`): among lines in `english_definition` whose "(pos)" tag matches the word's part of speech (untagged next, other POS last; archaic/obsolete and thesaurus-junk lines skipped), picks the shortest and strips the tag. Correct and distractor options use the identical pick — the old longest-line pick made the correct option systematically the longest, a length cue. Each option's Chinese hint is sanitized (`sanitizeChinese`) so legacy garbage never shows.
- If word list < 4 words, pad with hardcoded common words
- Each option carries the Chinese meaning of **its own** word (`buildOptions` adds `chinese` per option), shown as a hidden `.opt-chi` line under each option button.
- **Two paid hint buttons, each costs 1 coin:**
  - "➗ Remove 2 Answers" — fades out two wrong options.
  - "🇨🇳 Reveal Chinese Meanings" — reveals **every** option's own Chinese meaning (the corresponding Chinese of each definition, not the question word's); only rendered when at least one option has a Chinese meaning.
  - The two are independent (no ordering/gating between them). Each is single-use per question and disables once used, after the question is answered, or when the wallet can't afford it.

### Spelling Quiz

- Prompt shows **part of speech + one English definition + Chinese meaning**: the same shortest clean POS-matching definition as the meaning quiz (`pickQuizDefinition`), not a multi-sense dump that can contradict the Chinese; Chinese is sanitized on display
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
  The dashboard also has a **weekly retention** view (last 8 Mon–Sun weeks,
  7d+/30d+ per learner with n, weekly trend, target- vs bonus-word split;
  `weeklyRetention()`), measure-first: collect 2–4 weeks before any reward
  or target change. See [parent.md](parent.md).
- **SRS ladder unchanged** (flagged, not silently changed): lapse still
  resets to level 0. Softer lapse / graduation remain a separate decision.
- **Deferred:** microphone pronunciation scoring, AI-generated sentences/
  cloze, productive sentence-writing grading, listening dictation of full
  sentences.

## Onboarding & daily-life topics (2026-12-20)

Learner answers: wife learns for daily communication, 8 new/day, iPhone;
son 15/day AI-picked random topics, bonus words exciting (more garden
coins); son's friend (primary school) excited by garden/squishies.

- First-run welcome cards (`js/lib/onboarding.js`): missions/goal,
  topics, listening/say-it, garden/squishy goal; once per user
  (localStorage), Skip, replay in Settings. Auto-shows only when the
  learner's target is ≤10/day so the son (15/day) is not interrupted.
- Daily-life topic packs (`js/lib/topics.js`): 8 packs × 16 words
  (shopping, food, school, doctor, weather, transport, home,
  work/phrases) with Chinese definitions + examples. One tap on Home
  adds only enough to reach today's target (rest queues for later
  days); after the goal is met the button offers bonus words.
  Existing words are deduped; category = pack id; awards go through
  `runAfterActivity` as usual.
- Parent dashboard quick presets (fill-only, parent must press Save):
  Wife 8/16/80%, Son 15/30/90%, Friend starter 6/12/80%.
- Home shows a first-squishy goal card (coins balance, squishies from
  15 coins) linking to the garden.

## Word library pathway: Grade 7-10 + AWL (2026-12-20)

Son is in Grade 7 (15/day, AI-picked random topics, bonus exciting).
Word source answer: Coxhead's **Academic Word List** (570 word
families, sublists frequency-ordered) for academic core, plus BC
Grade 7-10 subject themes (science/math/ELA/socials/ADST) and fun
topics. Source is shown on every pack card and in the pack browser.

- Grade 7 packs (`GRADE7_PACKS`, 10 packs, 330 words): Academic Core
  (AWL sublists 1-2 curated, 60), Science, Math, Social Studies &
  History, Geography & Earth, Space, Ocean & Nature, Technology &
  Engineering, Literature & Words, Sports & Adventure (30 each =
  2 days at 15/day).
- Later-grades pathway (`PATHWAY_PACKS`, 9 packs × 30): Grade 8
  Science/Math/Humanities, Grade 9-10 Science/Math/Humanities,
  Academic AWL sublists 3, 4, 5 curated.
- Library UI (moved to the 📚 Library tab 2026-12-20, see below): grouped Daily Life / Grade 7 / Grade 8 /
  Grade 9-10 / Academic AWL 3-5 (Grade 7 first when target >10/day,
  Daily Life first otherwise — wife's packs unchanged), search packs
  or words, group filter chips, level badges + source note per card,
  queue progress x/total.
- ⭐ Recommended next pack: continue the most-progressed unfinished
  pack, else first untouched in pathway order (daily first for
  ≤10/day learners, Grade 7 first above that).
- Select-words mode: "Browse & pick words" opens a pack browser with
  checkboxes (owned words checked/disabled), Select all new / Clear /
  Today's N shortcuts; Add selected shows the bonus count explicitly
  when the selection passes today's remaining target. Same dedupe,
  category = pack id, awards via `runAfterActivity`.

## Wife library: daily -> finance/academic/IELTS (2026-12-20)

Wife learns for daily communication, 8/day, iPhone. `WIFE_PACKS`
(12 packs x 16 = 192 entries, 2 days/pack): greetings/small talk,
phone/appointments, housing, parenting/school, finance/banking,
Academic Starter (Coxhead AWL sublist 1), IELTS Foundation
(band 5-6 public topics), IELTS Speaking phrases, work/office,
travel, health/wellness, News & Community Victoria. Level badges
Beginner/Intermediate/IELTS + source on each card; definitions and
examples are original, only headwords/topic areas come from public
AWL/IELTS areas. Library group "Wife Library" sits between Daily
Life and Grade 7; recommended order for <=10/day is daily -> wife
-> grade pathway. Same one-tap target add, queue, dedupe and
Browse & pick words as other packs.

## Primary school library (2026-12-20)

Son's friend is in primary school, excited about the garden and
squishies, starter goal 6/day. `PRIMARY_PACKS` (18 packs x 12 words
= 216 entries, 2 days/pack at 6/day): Grade 1-2 animals, colours &
shapes, food, family, body, school; Grade 3-4 nature, weather,
home, sports, music & art, feelings; Grade 5-6 young scientist,
maps & places, history, tech, adventure, school words. Fun emoji,
level badges "Primary · Grade x-y", simple examples, Chinese
definitions. Library group "Primary School" is shown first (and
recommended first) when the learner's target is <=6/day; wife at
8/day still sees Daily Life / Wife Library first, son above 10/day
still sees Grade 7 first. Same one-tap target add, queue, dedupe
and Browse & pick words as other packs. Note: this also adds the
previously missing "wife" group to the group order so Wife
Library packs actually render in the grid.


## Library tab + add-word prompts (2026-12-20)

Mingjie: prompt the library well when adding new words, and give it a
separate tab so the learning page is not crowded.

- Full library UI (search, group filters, recommended pack, pack grid,
  browse & pick words) moved from Home to `pages/library.js`
  (`#/learner/library`, learner nav tab 📚 Library; Decision 9
  amended). Shared rendering lives in `js/lib/library-ui.js`
  (`mountWordLibrary`, `renderLibraryPrompt`, `libraryPromptHtml`).
- Home keeps a compact prompt card: recommended pack for the
  learner's target, progress bar, top-up copy when below today's goal.
- Add mission CTA opens a chooser: 📚 Pick from Word Library
  (recommended pack named) vs ✏️ Add my own word (manual drawer).
- My Words top and the Add Word drawer show the same prompt card
  (drawer prompt hidden in edit mode; dirty drawer asks before
  navigating away). After a manual save below today's goal, the
  drawer status suggests topping up from the Library; at/above goal
  it celebrates bonus words instead.
- Adding from the Library reports remaining-to-goal and links back to
  Today's Missions. Dedupe, queue, category = pack id, and
  `runAfterActivity` awards unchanged.

## Library extend: My Packs (2026-12-20)

Mingjie: explicit add-from-library button on the first page, and a
way to extend the library.

- Home missions area is one prioritized task card (below): the old
  compact card below missions is gone. My Words header gains a
  "📚 Add from Library" button beside + Add Word (wraps full-width
  on iPhone). Add-mission chooser and drawer prompts unchanged.
- Custom packs (`js/lib/custom-packs.js`, ⭐ My Packs group, first in
  the grid and in recommendations): create/edit/delete in the Library
  tab editor. Paste a word list (one per line, bare comma list, or
  `word, Chinese, example` / tab / pipe / quoted CSV; header rows and
  `#` comments skipped, deduped, cap 200) or pack JSON
  (`{name, icon, zh, level, words:[[word, Chinese, example]]}`,
  validated with plain errors). Import `.txt`/`.csv`/`.json` files;
  export each pack as JSON + text for sharing; template download.
- AI topic helper: topic/level/count fields copy a ready prompt that
  makes any AI chat return importable pack JSON; paste the reply into
  the editor or import it as a file.
- Storage limitation (no schema change): My Packs live in
  localStorage keyed by learner id, on this device/browser only —
  not synced. A parent creates/exports a pack on their device and
  the learner imports the file; there is no parent-side push.
- Entries missing Chinese/example are filled by the existing fast
  lookup when added (3 concurrent), enriched values persist back
  into the local pack, and words with no Chinese found are reported
  for manual edit. Progress/queue/pick-words/dedupe/awards work
  exactly like built-in packs; category = custom pack id.

## Library categories: Canadian education system (2026-12-20)

Mingjie: categorize like elementary / middle / secondary / college,
based on the Canadian system. BC structure used for the Library tab
group chips, filters, group order and level badges:

- 🧸 **Elementary School** (Kindergarten–Grade 5): Grade 1-2 and
  Grade 3-4 packs (12 packs).
- 🎒 **Middle School** (Grade 6–8): Grade 5-6 transition packs,
  Grade 7 packs, Grade 8 packs (19 packs; displayed Grade 7 first,
  then Grade 8, then transition).
- 🗺️ **Secondary School** (Grade 9–12): Grade 9-10 packs and
  Academic AWL sublists 3-5 as pre-university preparation (6 packs).
- 🎓 **College & University**: finance/banking, Academic Starter
  AWL 1, IELTS Foundation and IELTS Speaking (4 packs).
- 💬 **Daily Life & Adult**: daily-life packs plus the remaining
  everyday-communication packs (16 packs).
- 👥 Community Lists first (see below).

Pack ids are unchanged, so word progress and the category stored on
added words are preserved; only grouping (`pack.group`) and the
level badge text are recategorized in `js/lib/topics.js`
(`recategorizePack`). Recommended-pack and group order follow the
learner's stage: target >10/day Middle School first (son, Grade 7
Academic Core first), target <=6/day Elementary first (friend),
otherwise Daily Life & Adult then College & University (wife).


## Community Lists: custom lists in the database (2026-12-20)

Mingjie: a friend's parent added 1,000 words; load custom data into
the database as "<username>'s list", share it to everyone, future
lists always in the database, auto-load on refresh without impacting
the user.

- Table `custom_word_packs` (see `docs/database.md`); lists are
  shared by default, owner can toggle 👥 Shared / 🔒 Private, edit
  and delete are owner-only (parents may manage any). Library group
  is 👥 Community Lists, sub-grouped by owner ("<username>'s list",
  yours first); others browse/pick/add exactly like built-in packs.
- Create/import/AI-prompt editor now saves to the database
  (`js/lib/community-packs.js`); localStorage is only an offline
  read cache, plus a local fallback if the table is not created yet.
- **Silent auto-migration** on Home/Library load
  (`autoMigrateInBackground`, fire-and-forget, small toast on
  success): uploads legacy localStorage packs, and detects
  bulk-added account words (custom category >= 20, or >= 50
  non-built-in words added in one day, or a >= 100-word custom
  category) and creates a shared "<username>'s list" from them.
  Idempotent via owner+name+word-hash dedupe against the DB plus a
  local done-marker; failures retry next refresh, no duplicates.
- **📝 Create list from my words**: all words / last 7 or 30 days /
  one category, up to 2,000 words per list, name defaults to
  "<username>'s list", share toggle. Account words/plants unchanged.
- One-time setup by Mingjie: run `sql/tmp_custom_packs.sql` in the
  Supabase SQL Editor, delete the tmp file, refresh — migration then
  happens by itself on each learner's next visit.

## Home priority card (2026-12-20)

Tasks are prioritized on Home in one card: incomplete work first
(add → review new → quizzes → older practice), rewards (Tiny Lander,
Garden, bonus words) only as the primary action once missions are
complete. Mission rules/targets unchanged; this is presentation and
ordering only (`buildPriorityCard` in `pages/learner-home.js`).

**Say-it trial (optional mic):** Review/Quiz say-it offers a 🎤 trial (`js/lib/sayit.js`): Web Speech Recognition where supported, else record/playback self-check (some iPad Safari). Word or example-sentence target, fuzzy transcript score with heard text, bonus practice only — never mission fail, always skippable, self-rating still decides the answer. Disable in Settings → Pronunciation (device-local). Recognition audio may go to the browser vendor speech service; app stores no recording.
