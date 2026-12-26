# The Reward System & Achievements

> Detail doc for [AGENTS.md](../AGENTS.md). The connected reward backbone — two
> derived currencies plus badges, all wired through one connector.

## The Reward System (connected backbone)

Two currencies + granular badges + instant effects, all wired through one
connector. Every activity page (add word, finish review, finish quiz) calls
`runAfterActivity(hints)` in `js/lib/awards.js`, which recomputes Sunlight,
Coins and badges in one place and returns an `events[]` array that
`js/lib/celebrate.js` renders. **Both currencies are derived from countable
history — never stored as a running total** (only coin *purchases* are stored).

```
activity → awards.runAfterActivity() → { Sunlight↑ rank, Coins↑ balance, new badges }
                                      → events[] → celebrate.js (confetti/coin/badge/rankUp)
```

### Sunlight ☀️ & Gardener Ranks (`js/lib/growth.js`)

Sunlight is the permanent progress currency (drives ranks + leaderboard, never
spent). Same earn formula as the old XP; thresholds unchanged (ESL milestones).

```
Add a word:       +1 Sunlight
Complete review:  +2 Sunlight
Correct answer:   +3 Sunlight
Bonus word added: +2 extra Sunlight (see Bonus words below)
```

Ranks are botanical and describe the *gardener* (kept distinct from per-word
plant stages in `srs.js`):

Rebalanced 2026-12-25 to 17 ranks with gentler gaps (from rank 9 on,
each gap grows by 5,000); no threshold rose, so nobody is demoted:

| Rank | Name | Min ☀️ | | Rank | Name | Min ☀️ |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 🌱 Sprout Scout | 0 | | 10 | 👑 Master Botanist | 35,000 |
| 2 | 🪴 Seedling Sitter | 50 | | 11 | 🌸 Grand Botanist | 55,000 |
| 3 | 🌿 Leaf Learner | 200 | | 12 | 🏵️ Royal Botanist | 80,000 |
| 4 | 🌻 Bud Tender | 500 | | 13 | 🌍 World Botanist | 110,000 |
| 5 | 🐝 Garden Keeper | 1,200 | | 14 | 🌌 Cosmic Botanist | 145,000 |
| 6 | 🌳 Grove Guardian | 2,500 | | 15 | 🪐 Galaxy Gardener | 185,000 |
| 7 | 🍀 Green Thumb | 5,000 | | 16 | ✨ Eternal Gardener | 230,000 |
| 8 | 🏡 Garden Master | 10,000 | | 17 | 🏆 Garden Legend | 280,000 |
| 9 | 🦋 Nature Sage | 20,000 | | | | |

### Coins 🪙 (`js/lib/coins.js`)

The spendable garden currency. `balance = earned − Σ(purchased item costs)`;
earned is derived (`computeCoins`), purchases live in `garden_items`.

```
+1 🪙 per word added · +1 🪙 per answer · +1 🪙 per correct · +5 🪙 per badge
```

### Bonus words ⭐ (`js/lib/bonus.js`)

Words added beyond the learner's daily new-word target earn more, derived
deterministically from history (per-local-day `created_at` order), never
stored. **Prospective from 2026-12-21 (local)** — earlier days earn no bonus,
so existing balances/ranks do not change retroactively.

```
Bonus word added:                    +2 extra 🪙 and +2 extra ☀️
First correct per modality on a
  bonus word (review/meaning/
  spelling, once ever each):         +1 extra 🪙 and +1 extra ☀️
```

Deleted words earn no bonus and repeat correct answers in the same modality
earn no extra, so delete/re-add and answer farming cannot grind it (the
existing anti-grind attempt cap also still applies). Mission labels, Home,
help, leaderboard, parent stats, history (`bonusEarning` per day) and the
shop coin balance all read the same derived totals; `runAfterActivity`
celebrates the delta with a "⭐ Bonus words: +X bonus 🪙 · +Y ☀️" toast.
Note: settings RLS means a learner viewing another learner on the
leaderboard falls back to the default target for that learner's bonus;
own and parent views are exact.

`SHOP` catalog (101 entries) maps `item_code → { name, icon, cost, layer, type, cat, bulkBuy? }`. Only the 22 `bulkBuy` goods (connecting/surface tiles, row-planted lamps/benches/trees, street labels) get a quantity stepper; everything else buys exactly one per tap (quantity forced to 1 in `buy()`).
`type: 'decoration'` (a 3D prop) or `'booster'` (**cosmetic-only — never touches
SRS/mastery**). Spent in the Garden Shop (see [garden.md](garden.md)).

`placeable: true` items (road/rail/crossing/fence/runway/station/controltower/car/bus/icecreamtruck/train/traincar/privatejet, buildings, the thirteen `squishy: true` squishies (incl. the 35🪙 Glitter Bun, whose per-item colour/style variant rides in `garden_items.paint`) in shop category `squishies` — 15–200🪙, footprints 1×1 to 5×1/3×3, and the ten `decor: true` decor extras in category `decor` — 20–80🪙) are dragged
onto chosen blocks and remember their position (`col/grid_row/rotation` on
`garden_items`). Ground animals also keep a persisted home cell there so fences
can constrain their roaming — see [garden.md](garden.md). Removing a placed item
deletes its row, which **refunds** the coins automatically because the balance is
derived (`earned − Σ costs`).

---

## Achievements / Badges (`js/lib/achievements.js`)

Many small, garden-themed, quickly-earned badges (stored in `achievements`,
UNIQUE per code; each is also worth +5 🪙). `ACHIEVEMENTS[code]` carries
`{ icon, label, desc, category, tier }`; the Awards page groups by `category`.
`checkAndAward(stats)` reads stats built by `runAfterActivity`
(`wordsAdded`, `masteredCount`, `streak`, `correctTotal`, `maxCombo`,
`perfectSession`, `allMissions`, `sessionType`) and inserts any newly-passed
rule, returning the new codes.

| Category | Codes (thresholds) |
|---|---|
| Words | FIRST_SEED(1) · SPROUTS_10 · PATCH_25 · GARDEN_50 · GROVE_100 · ORCHARD_250 · FOREST_500 · JUNGLE_1000 |
| Blooms (mastered) | FIRST_BLOOM(1) · BLOOMS_5/10/25/50/100 |
| Streaks | STREAK_3/7/14/30/60/100 |
| Practice | SHARP_25/100/500 (correct) · FIRST_REVIEW · FIRST_QUIZ |
| Skill | HOT_5/10/20 (combo) · PERFECT_REVIEW · PERFECT_QUIZ · GREEN_THUMB_DAY (all daily missions) |

In-session **combos** (5/10/20 correct in a row) fire a `comboPopup` every time;
the first ever also unlocks the matching HOT_x badge. Badges are checked after
every word add, review, and quiz (via `runAfterActivity`).

---

## Tiny Lander Daily Reward (`pages/tiny-lander.js`, `js/lib/tiny-lander.js`)

Tiny Lander is an unlockable mini-game reward rather than a currency source:
- **Unlock rule:** Playable on a given day iff `allMissionsDone(buildMissions(daily, settings))` is true at the learner's configured `learner_settings` pass rate. Enforced both on the Home priority card and directly inside `pages/tiny-lander.js`.
- **Daily budget:** the learner's `game_daily_minutes` (default `10 minutes`; 0 = no limit) per day, read server-side from `learner_settings` by `tiny_lander_heartbeat(p_local_date)` and tracked in `tiny_lander_progress`. Heartbeats fire every 5s only while the page is open and visible; backgrounding pauses the timer and saves mid-flight `resume_state`. Unused minutes do not roll over.
- **Reward boundary:** Tiny Lander grants **no** Sunlight, **no** Coins, and **no** badges, and never calls `runAfterActivity()`.

## Farm income

Selling harvest is coin income, not a stored balance: each cargo-plane
trip writes one `farm_sales` row and `getUserCoins` adds `SUM(net)` to
derived earned coins (the leaderboard does the same). Renting the plane
costs half the gross (floor); an owned cargo plane (500 coins) flies
free. Seeds are ordinary `garden_items` purchases, so buying seeds is
already inside the normal derived spend.
