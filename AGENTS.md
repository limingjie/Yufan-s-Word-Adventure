# Vocab App — Project Instructions

## What this is
A vocabulary learning website for learners of any age and one parent.
One parent + a small family/friend circle of learners (originally two;
a third learner joined 2026-12-20). No multi-tenancy. The only
social surfaces are the opt-in leaderboard and read-only Visit Garden
(private by default, Decision 17).
Designed to be fully usable on smartphones — responsive layout required throughout.

This file is the **index**: the locked decisions and tech stack live here (always
read), and the per-area detail lives in `docs/*.md` (read on demand — see the
**Detail docs** index at the bottom). When you work on an area, open its detail
doc first; when a change settles a fact, update the matching doc and keep this
index in sync.

---

## Key Decisions (locked — do not change without explicit confirmation)

These are settled product/architecture decisions. **Do not change, reverse, or
"refactor away" any of them without the user explicitly asking.** If a request
seems to conflict with one, call it out and confirm first. If you're unsure
whether something not listed here is also a key decision, **ask the user**.

1. **No framework, no build step, no npm.** Vanilla JS, ES modules, plain CSS. Runtime deps load from CDN only (Supabase, Three.js). Don't introduce React/Tailwind/a bundler/a package.json.
2. **Single parent + small learner circle.** No multi-tenancy, no auth/role beyond `learner`/`parent`. Social surface is limited to the opt-in leaderboard and read-only Visit Garden (Decision 17); no messaging, comments, or public sign-up.
3. **Currencies are derived, never stored as running totals.** Sunlight (`growth.js`) and Coins (`coins.js`) are computed from countable history; only coin *purchases/spends* are persisted (`garden_items`). Never add a stored balance column.
4. **One reward connector.** Every activity (add/review/quiz) goes through `runAfterActivity()` in `awards.js`, which recomputes Sunlight/Coins/badges and returns `events[]`. Don't award XP/coins/badges anywhere else.
5. **SRS is a fixed interval ladder** (0→1,1→3,2→7,3→14,4→30,5→60 days; mastered ≥ level 4). No SM-2 / ease-factor scheduling. Flashcard review always advances the ladder; in the **older-word mixed drill** (mission 5) a correct answer in *any* modality (review/meaning/spelling) advances it too. Today's-word quizzes (missions 3–4) do not.
6. **Chinese field is Chinese-only, enforced at save** (`sanitizeChinese()` in `js/lib/sense.js` strips every non-CJK character on save/update in both drawers and `db.js`; not filtered while typing, to allow IME). This is anti-cheat for the spelling quiz — keep it.
7. **Daily goals are configurable per learner by the parent.** `learner_settings` holds daily new-word target (default 15), older-word target (default 30), and mission pass rate (default 85%). A mission completes at `ceil(target × pass rate / 100)`, counting distinct words answered *correctly*. Five missions: add · review-new · meaning · spelling · **practice-older**. Missions 2–4 are today's new words; mission 5 is the older-word **mixed drill** (`pages/curve-drill.js`) and counts older words correct in *any* modality. An older-word target of 0 disables mission 5. Learner home and parent dashboard share `buildMissions`/`getDailyProgress` so the view is identical. The same table also holds the three daily time limits (game/fishing/garden minutes — see **Daily Limits** below). Changes apply immediately; mission history is re-scored with current settings, not effective-dated settings.
8. **Quiz hints cost coins** via hidden `SHOP` `type:'hint'` entries (non-one-off, so each use deducts a coin), styled with the golden `.coin-btn`. Meaning quiz: "Remove 2 Answers" and "Reveal Chinese Meanings" (per-option Chinese). Spelling quiz: "First & last letter".
9. **Navigation tabs are intentionally minimal.** Learner: Home · My Words · 📚 Library · Garden · Leaderboard. Library earned its tab 2026-12-20 (Mingjie): 57 word packs crowded Home, so the full library moved to `#/learner/library` and Home keeps only a compact recommended-pack card. Review and Awards have **no tab** (reached from Home/Garden, the Home medal chip, and the avatar menu's 🏅 Awards link). Parent: Dashboard · Word Lists · Activity · Leaderboard. Settings lives in the avatar menu for both roles (no Settings tab, no loud Logout).
10. **Word Garden is a full-screen 3D voxel scene** rendered with Three.js (ESM from CDN), flat colours / Minecraft-style blocks — not a 2D view. The legacy 2D SVG garden is not the product. **Everything is a voxel model built in-code** (flat-colour boxes, no external assets): plants (6 growth stages mapped to mastery, with vivid bloom dots so they pop off the grass), sky critters (flapping wings), ground animals, the gnome, structures, vehicles, fences and signs. **Layout is stored, not derived:** each block has a *surface* (grass/road/**trail**/**sidewalk**/rail/**crossing**/**fence**/**runway**/water/stone) and one *occupant* (plant/vehicle/structure/animal); every plant (`garden_plants`) and placeable or positioned item (`col/grid_row/rotation` on `garden_items`) remembers a fixed `(col,row)`. The field is the content bounding box + a 2-cell padding ring and auto-grows. The **placeable playset** (road/**pedestrian-only trail**/**road-adjacent sidewalk**/rail/**level-crossing**/**crosswalk overlay**/**fence**/**runway**/**transit-station**/**control-tower**/car/**bus**/train/**private-jet**, plus buildings such as the Apartment Building and tunnel-forming Mountain) is bought into a tray (shown **at the top** in Arrange mode so it isn't clipped on mobile) and dragged onto blocks; a car/bus needs a road, a train needs a rail, a station needs an adjacent road or rail and auto-rotates to face it, a control tower needs empty grass, and a private jet needs a straight runway of at least 10 connected runway blocks. Roads/trails/sidewalks/rails/fences/runways auto-connect. Crosswalks overlay road tiles without replacing or interrupting the road surface, with zebra bars parallel to the road; about 85% of pedestrians follow connected Sidewalk/Trail/Crosswalk paths and the remaining 15% roam freely. Pedestrians are tray placeables: the learner places the home cell (grass/Sidewalk/Trail), they spawn at that home at garden load, and it sets Arrange position and fenced roaming; they have distinct outfits and species-varied walking speeds. Roads and rails can be laid through a Mountain's footprint to form hidden tunnels with visible connected entrances; vehicles keep following those route networks through the mountain and emerge at the other side. **Vehicles are voxel models that drive or fly** their connected network — road/rail vehicles turn to face travel, arc through corners, random-turn at junctions, re-route on edits, and freeze while arranging (driving position is runtime-only); private jets animate takeoff/landing along valid runways and park on short/broken runways. The **one-surface-per-block rule still holds** — road/rail/fence/runway never share a cell; **level crossings are a dedicated `crossing` tile** that belongs to *both* road and rail networks (cars/buses drive road+crossing, trains rail+crossing) with two boom gates that lower across the road when a train is near and warning lights/crossbucks face road traffic. Road vehicles **keep right**, **queue** behind same-direction vehicles, **slow for curves**, **stop at Canada-style 3-lamp traffic lights** (red/amber/green; four approach heads on 4-way junctions) and at **stop signs** (three signs on 3-way junctions), and hold for a train at a crossing. **Trains and buses dwell at transit stations.** Runway edge lights blink at night, and the tall control tower cabin/beacon glow at night. Structures (pond/fountain/cottage — all **unlimited**, stack) and ground animals/pedestrians are **learner-placed tray items** (Place now or drag; unplaced rows wait in the tray, placed rows keep their spot — never auto-placed); cottage windows glow at night. Animals can be moved/removed in Arrange mode and roam only inside the connected non-fence region containing their placed home. The Garden Shop is a **card grid grouped by category**. See [docs/garden.md](docs/garden.md).
11. **Quiz & review cover ALL of today's new words when more than the learner's daily new-word target were added.** `deckSizeFor() = max(dailyNewWordsTarget, newWordsToday)` (default target 15); review scope `'new'` is uncapped, `'curve'` uses the learner's older-word target, and free-review scope `'all'` stays capped at 30. Keeps the daily missions completable. **Daily practice cap (anti-grind):** a word drops out of the meaning/spelling deck after `DAILY_QUIZ_CAP = 5` attempts **per modality per day** (`getTodayAttemptCounts` filter in `startMeaning`/`startSpelling`). Throttles coin-farming by re-quizzing *without* changing the coin formula (Decision 13 holds — coins are still per-attempt, there are just fewer attempts). Flashcard review and the older-word drill self-limit via SRS due-dates, so they're exempt. Mission cards show `🎯 N% · M tries`.
12. **Word lookup races sources in parallel** (`js/lib/lookup.js`): freedictionaryapi.com, dictionaryapi.dev, MyMemory and zh.wiktionary, all browser-direct (CORS-safe, no backend, no keys). **Sense fields are atomic:** POS/English definition/Chinese/example/synonyms/antonyms/quotes come from one sense candidate of one source (never field-merged across senses); archaic/obsolete/dated and form-of senses, thesaurus-junk examples and non-CJK Chinese are rejected (`js/lib/sense.js`). Pronunciation is a real-voice chain Wiktionary/Wikimedia Commons (CC, credited) → Google gstatic → TTS; dictionaryapi media URLs 404 and are dropped; Longman is an external link only, never embedded. See [docs/word-lookup.md](docs/word-lookup.md).
13. **Earn formulas are fixed.** Sunlight: +1 add / +2 review / +3 correct. Coins: +1 add / +1 answer / +1 correct / +5 badge. Bonus words (beyond daily target, prospective from 2026-12-21) earn +2 extra Sunlight/Coins on add and +1 extra on first correct per modality (`js/lib/bonus.js`, derived, never stored). Gardener rank thresholds are the ESL-milestone ladder in `growth.js`.
14. **One consolidated SQL schema; no committed migration files.** `sql/SUPABASE_SETUP.sql` is the single source of truth (all tables, indexes, RLS). To change the schema, write a throwaway `sql/tmp_*.sql` (gitignored), run it in the Supabase SQL Editor, then merge the same DDL into `SUPABASE_SETUP.sql` (idempotent forms) and delete the tmp file. `sql/LEARNERS_INSERT.sql` (seed) and `sql/IMPORT_YUFAN_WORDS.sql` (one-time data) stay separate. See [docs/database.md](docs/database.md).
15. **Commit message format.** A commit message is a one-line summary, followed by detailed items each starting with `-`. Do **not** append a `Co-Authored-By` trailer (or any other trailer).
16. **Tiny Lander daily reward game.** `#/learner/tiny-lander` (no nav tab; entered from the Home priority card when all missions are done) unlocks for the learner's configured game limit per day (`game_daily_minutes`, default 10 minutes; 0 = no limit) once `allMissionsDone(buildMissions(daily, settings))` is true at the learner's configured pass rate (never hardcode a pass rate). Daily time and progress/mid-flight `resume_state` live in `tiny_lander_progress` behind `SECURITY DEFINER` RPCs (`tiny_lander_heartbeat`, `tiny_lander_save`) with no direct learner writes. Tiny Lander awards no Sunlight, Coins, or badges and never calls `runAfterActivity()`. Built iPad-first with true multi-touch Pointer Events and WebAudio SFX unlocked on user gesture.

17. **Garden visibility is learner-controlled, private by default.** `profiles.garden_public` (default `false`, separate from leaderboard `is_public`) gates read-only Visit Garden (`#/learner/garden/visit/:id`, parent `#/parent/garden/visit/:id`) in UI and RLS; parent/owner always view. Visitors can orbit, tap squishies and hear plant pronunciation — never shop/arrange/review or persist anything. Shop quantity steppers exist only on `bulkBuy` goods (22 connecting tiles/row furniture); everything else buys exactly one per tap, and squishy customisation happens after placing, in Arrange.

18. **Wrong answers wait for the learner (2026-12-25, Huimin's request).** In every quiz flow (meaning, spelling, Mixed/Bonus — and the Curve Drill that reuses them), a wrong answer shows the study card (`studyCardHtml`/`mountStudyCard` in `pages/quiz.js`): the full word — spelling (letter-spaced for spelling/cloze), US/UK pronunciation + IPA, English + Chinese meanings, example, and what the learner picked — and advances **only** when the learner taps "Got it — Next". Correct answers keep the fast timed auto-advance (900/1100 ms). No settings toggle (decided against). Say-it self-rating is the one exception: its question screen already shows the full word, so it keeps the timed advance.

**Garden surface clarification:** Decision 10's exclusive-surface rule applies to the ground layer. Elevated Monorail Track and Monorail Bridge may overlay road or rail cells without replacing their ground routes; see [docs/garden.md](docs/garden.md).

---

## Tech Stack

| Layer               | Choice                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| Frontend            | Vanilla JS, ES modules, no framework, no bundler                                                    |
| Styling             | Plain CSS with CSS variables                                                                        |
| Auth + DB           | Supabase (JS client via CDN)                                                                        |
| Backend             | None — dictionary/translation/pronunciation APIs are called directly from the browser (CORS-safe, no keys) |
| English definitions | Free Dictionary API v1 — `https://freedictionaryapi.com/api/v1/entries/en/{word}?translations=true` |
| Chinese translation | MyMemory API — `https://api.mymemory.translated.net/get?q={text}&langpair=en                        | zh-CN` |
| 3D Garden           | Three.js (ES module from CDN) — `https://cdn.jsdelivr.net/npm/three@0.160.0/+esm`                   |
| Deployment          | Static hosting (GitHub Pages / Netlify)                                                              |

**No npm. No build step. No React. No Tailwind.** Three.js is loaded as an ES
module from CDN (same mechanism as Supabase) — the one runtime dependency; it is
pinned to a version and only imported by `js/lib/garden3d.js`.

Load Supabase from CDN:
```html
<script type="module">
  import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm'
</script>
```

---

## Detail docs

Per-area documentation lives in `docs/`. These are **not** auto-loaded — open the
relevant one before working on that area, and update it when a fact changes.

| Doc                                          | Read it before…                                        | Contains                                                                                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md) | touching routing, app bootstrap, or adding a page/file | Full file tree, hash routes + auth guard, the `render(container)` page pattern, `js/config.js` shape, historical build order                                                                   |
| [docs/database.md](docs/database.md)         | any DB query, schema, or SQL migration                 | Every table (`profiles`, `words`, `review_schedule`, `test_results`, `achievements`, `daily_stats`, leaderboard/stats-cache), IPA storage format, soft-delete, `'review'` test_type, RLS model |
| [docs/word-lookup.md](docs/word-lookup.md)   | the add-word drawer / dictionary lookup                | The two-step Free Dictionary v1 + MyMemory flow, response parsing, audio probing, error handling                                                                                               |
| [docs/learning.md](docs/learning.md)         | SRS, missions, review, or quizzes                      | Interval ladder, per-learner daily goals/pass rate, mission history, meaning/spelling/listening quizzes, paid hints, deck sizing                                                                      |
| [docs/rewards.md](docs/rewards.md)           | anything awarding Sunlight/Coins/badges                | `runAfterActivity` connector, Sunlight earn + Gardener rank ladder, Coin economy + `SHOP`, the full badge catalog + combos, Tiny Lander daily reward boundary                                    |
| [docs/garden.md](docs/garden.md)             | the 3D Word Garden                                     | Three.js voxel scene, elevated monorail overlays, due-plant inline review, top action bar, Garden Shop, critters, audio, controls/disposal                                                     |
| [docs/ui.md](docs/ui.md)                     | word-card UI or any styling/layout                     | Word-list sort/filter + card layout + body order, global UI rules, the no-purple palette, mobile-first responsiveness rules                                                                    |
| [docs/parent.md](docs/parent.md)             | a parent page or compare                               | Shared `parent-stats.js` ordering/inactive/streak helpers and navbar ownership                                                                                                                 |

`docs/archive/` holds the older, user-authored long-form docs (kept for reference;
they may have drifted from the above and from the code — these `docs/*.md` and the
code are the source of truth).
## Fishing & Seaplane (Decision: ocean nets & Harbour Air)

- Fishing lives in `js/lib/fishing.js` + SQL section 12. It is a reward
  activity (2026-12-24): the garden fishing panel unlocks only once all
  of today's missions are done (`allMissionsDone`, client-checked like
  Tiny Lander's unlock), and fishing is capped at the learner's
  configured `fishing_daily_minutes` per day (default 5; 0 = no limit;
  accrued server-side by `fishing_heartbeat` into `fishing_time`
  only while the panel is open; `fishing_cast` refuses once the day is
  used up; a paid cast can always be sorted, and tray sales are not
  time-gated). Deploy `sql/tmp_daily_limits.sql` before use. A cast costs
  50 coins, needs an ocean block, and hauls 1–5 real Victoria sea animals
  (65% fish / 35% crab; fish classes 50/25/23/2, crab bands
  25/50/23/2 by carapace mm). A crab under 115 mm may not be kept —
  keeping one fines 200 coins each at sorting. Catch generation,
  keeping and selling run only through the `fishing_cast` /
  `fishing_keep_catch` / `fishing_sell_catch` RPCs; costs, fines and
  sale nets are ledger rows (`fishing_casts` / `fishing_sales`) folded
  into derived coins, never a stored balance. Kept catch sells from
  the tray by cargo plane under the farm sale rules (max 50, rent
  half, owned plane free). Deploy `sql/tmp_fishing.sql` (setup
  section 12) before use; it reuses `farm_hash32` from section 11.
- The Harbour Air seaplane is scene-only: it appears only when the
  ocean forms a straight run of at least 10 blocks (`findOceanRun`),
  lands, rests and takes off on a loop. Blue, floats, HARBOUR AIR sign.

## Daily Limits (Decision: garden, fishing and game — 2026-12-25)

- All three leisure activities — the **garden itself**, **fishing** and
  **Tiny Lander** — open only once **all of today's missions are done at
  the learner's pass rate** (`allMissionsDone(buildMissions(daily,
  settings))`, client-checked on each page; Visit Garden is never gated
  or timed). Each has a per-learner daily minute limit in
  `learner_settings`, parent-editable on the Parent Dashboard:
  `game_daily_minutes` (default 10, 0–120), `fishing_daily_minutes`
  (default 5, 0–60), `garden_daily_minutes` (default 10, 0–240);
  **0 = the limit is off**. Every heartbeat RPC reads its limit from
  `learner_settings` server-side (never a hard-coded cap), accrues at
  most +15 s per call with a server-side America/Vancouver date, and
  counts only while the activity is open (garden: page open and
  visible; fishing: panel open). Garden time lives in `garden_time` +
  `garden_heartbeat`, mirroring `fishing_time` + `fishing_heartbeat`.
  Deploy `sql/tmp_daily_limits.sql` (it also covers the fishing limit,
  so `tmp_fishing_limit.sql` is superseded).

## Farm (Decision: seeds & cargo plane)

- 36 seed kinds in `js/lib/farm.js` (small 2–4 coins → 2×2 / 4 days /
  sell 2–7; medium 5–10 → 3×3 / 6 days / 7–15; big 10–20 → 4×4 / 9 days /
  15–30; yield 1–20, deterministic in JS + SQL). Planting reserves the
  final footprint on empty grass only; a planted crop can never be moved
  or removed and planting is not undoable.
- Harvest is persistent (`farm_harvest_items`); selling up to 50 items
  per cargo-plane trip writes a `farm_sales` ledger row whose net joins
  derived earned coins. Rent = half the gross (floor); owning the plane
  (500) is free. Plant/collect/sell only via the SQL RPCs — deploy
  `sql/tmp_farm_seeds_cargo.sql` (setup section 11) before use.
