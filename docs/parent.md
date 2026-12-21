# Parent Views

> Detail doc for [AGENTS.md](../AGENTS.md). How the parent-facing pages share
> stats and ordering.

All parent pages (`parent-dashboard`, `parent-words`, `parent-activity`) and the compare screen order learners consistently via `js/lib/parent-stats.js`:

- `loadLearnersSorted()` — fetches learner profiles + stats, sorted by **Sunlight desc, then words desc**.
- `compareByStats(a, b)` — the shared comparator.
- `isInactive(stats)` — true when Sunlight is 0 **or** words is 0. On the dashboard, inactive learners render as a collapsed `<details>` card ("No activity yet") instead of a full card; they're also excluded from the activity chart.
- `fetchStreak(userId)` — consecutive-day activity streak (used by compare).

Navigation between parent pages is the responsibility of the top navbar (`app.js renderNavbar`); pages do **not** repeat nav links beside their `<h2>`. The dashboard's only header action is "Compare learners".

## Per-learner daily goals

Each learner card, including collapsed inactive cards, has a parent-editable
Daily goals form: new words/day (1–50, default 15), older words/day (0–60,
default 30), and pass rate (50–100%, default 85%). Saving applies the values
immediately to today's learner and dashboard mission progress. An older-word
target of 0 turns off that mission. Learners can read their own settings but
cannot insert or update them; this is enforced by `learner_settings` RLS.

Mission history is intentionally re-scored against the learner's current goals.
Past settings are not effective-dated, so changing a goal can change the
completion marks shown for previous days.

Quick goal presets (2026-12-20): each learner card's Daily goals form
has fill-only preset buttons — Wife daily-life 8/16/80%, Son 15/30/90%,
Friend starter 6/12/80%. Nothing changes until the parent presses
Save goals.

A learner with **no saved `learner_settings` row** (e.g. a newly joined
learner) shows a warning in their Daily goals form — on both the active and
collapsed-inactive cards — that the defaults (15 new / 30 older / 85% pass)
are in effect, with a fill-only "Use suggested 6/12/80%" preset button;
nothing saves until Save goals. `getLearnerSettingsMap` tags each entry
`source: 'saved' | 'default-no-row' | 'default-error'`; the warning shows
only for `default-no-row`, never on a read error.

## Weekly retention (measure-first)

Below the learner cards, the dashboard shows **🧠 Weekly retention — last
8 weeks** (`getWeeklyRetention()` in `js/db.js`, pure `weeklyRetention()` in
`js/lib/questions.js`): per learner, first attempt of the day on words added
7+ and 30+ days earlier (30d+ is a subset of 7d+), bucketed into Mon–Sun
calendar weeks with the current week partial, and **n shown for every
figure**. Bars are the weekly 7d+ trend; the 30d+ figure sits under each
week. Faded/striped bars have n<10 and should be read as noise.

The summary chips split 7d+ into **target words** vs **bonus words** (added
beyond the daily new-word target on their creation day, in creation order).
Settings are not effective-dated, so classification uses the learner's
*current* target for all of history — changing a target reclassifies past
words, the same convention as mission-history re-scoring. Deleted words are
excluded. Tests are paginated (`fetchAllRows`, stable `tested_at`+`id`
order) from the Monday starting the window.

This is measurement only (deferred #5a): **collect 2–4 weeks before changing
rewards or targets**; the view itself changes no rewards, goals, or SRS.

## Example backfill (Fix missing examples)

Parent Words carries a collapsible **🧹 Fix missing examples** tool
(`js/lib/example-backfill.js`, mounted above the word list) for repairing
`example_sentence` in bulk: scan one learner or all learners (paginated
`fetchAllRows`, stable `created_at`+`id` order — no 1000-row truncation),
classify each example good / missing / junk (thesaurus text, bare word
lists, copied synonyms/definition, placeholders; anything plausibly a real
sentence counts as good and is never touched), then fill candidates with
the shared `lookupWord()` — deduplicated by word across learners, batched
(default 50), concurrency- and spacing-limited, failures skipped. The
parent previews word / old → new with per-row checkboxes; Apply writes
only ticked rows, each update guarded by the exact old value so a row
changed since the scan is skipped rather than overwritten.
