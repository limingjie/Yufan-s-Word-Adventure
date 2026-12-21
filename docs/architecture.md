# Architecture

> Detail doc for [AGENTS.md](../AGENTS.md). Covers file layout, routing, the page
> module pattern, environment/config, and the historical build order.

## File Structure

```
/
├── index.html           — single entry point
├── css/style.css        — global styles, CSS variables
├── AGENTS.md
│
├── js/
│   ├── app.js           — hash router, auth guard, bootstraps pages
│   ├── auth.js          — login, logout, session check, role redirect
│   ├── db.js            — all Supabase queries (single file)
│   ├── supabase.js      — createClient, exports `supabase`
│   ├── config.js        — SUPABASE_URL and SUPABASE_ANON_KEY (gitignored)
│   │
│   └── lib/
│       ├── srs.js           — spaced repetition interval logic
│       ├── growth.js        — Sunlight (XP) calculation + botanical Rank ladder
│       ├── coins.js         — Coin economy (computeCoins) + Garden Shop catalog
│       ├── achievements.js  — granular badge catalog + checkAndAward rules
│       ├── awards.js        — runAfterActivity(): the connector every activity calls
│       ├── celebrate.js     — instant award effects (toast/confetti/coin/badge/rankUp/combo)
│       ├── help.js          — "How do I earn?" modal (Sunlight + Coins), shared home/garden
│       ├── audio.js         — chiptune background music + critter chirps (Web Audio, no files)
│       ├── garden.js        — gardenStats() per-mastery counts (legacy 2D render kept)
│       ├── garden3d.js      — Three.js full-screen 3D voxel garden scene
│       ├── missions.js      — daily mission descriptors + render (learner home & parent dashboard)
│       ├── parent-stats.js  — parent-side learner stats: fetch, Sunlight/words sort, streak
│       ├── lookup.js        — parallel dictionary race (same-sense bundles) + pronunciation chain (Wiktionary→Google→TTS)
│       ├── sense.js         — pure same-sense validation (Chinese/example/archaic) + quiz definition pick
│       ├── topics.js        — built-in word library packs (57 packs, Canadian stages)
│       ├── library-ui.js    — library grid/pick-words/My Packs + Community Lists UI
│       ├── community-packs.js — custom_word_packs DB access + silent local→DB migration
│       ├── custom-packs.js  — pack parse/import/export/AI-prompt helper
│       ├── onboarding.js    — welcome tour + first-squishy card
│       ├── bonus.js         — derived bonus-word earning (prospective 2026-12-21)
│       ├── questions.js     — effective-question modalities (listening/cloze/synonym/say-it)
│       ├── sky.js           — garden sky/climate/holiday layers (localStorage)
│       ├── squishies.js     — squishy catalog helpers + synthesized sounds
│       ├── avatar-picker.js — emoji + background-color picker (Settings → Profile)
│       ├── prefs.js         — device-local prefs (pronunciation accent US/UK)
│       └── tiny-lander.js   — pure Tiny Lander engine (30 designed + procedural levels, physics, stars/checkpoints)
│
├── pages/
│   ├── login.js
│   ├── learner-home.js      — dashboard + missions + medal chip (→Awards) + embedded month calendar
│   ├── word-list.js         — word list + add/edit drawer + trash section
│   ├── review.js            — SRS session; logs each review as test_type 'review'
│   ├── quiz.js
│   ├── curve-drill.js       — older-word mixed drill (mission 5)
│   ├── library.js           — 📚 Word Library tab (packs, pick-words, Community Lists)
│   ├── garden.js            — own garden + read-only Visit Garden (visit/:id)
│   ├── tiny-lander.js       — Tiny Lander daily reward game (iPad-first canvas, multi-touch, DB timer)
│   ├── achievements.js
│   ├── leaderboard.js       — rich learner progress cards + period/sort rankings
│   ├── compare.js           — head-to-head comparison (learner-vs-learner)
│   ├── settings.js          — Profile/avatar, pronunciation, sound, appearance, goals, privacy, password, help, credits
│   ├── parent-dashboard.js  — per-learner stats, daily missions + history, compare
│   ├── parent-words.js      — word list per learner (parent can add/edit)
│   └── parent-activity.js   — per-learner test-result activity log + calendar
│
└── sql/
    ├── SUPABASE_SETUP.sql      — full consolidated schema (all tables, indexes, RLS). Single source of truth; run once.
    ├── LEARNERS_INSERT.sql     — seed profiles; run separately after creating Auth users (FK to auth.users)
    └── IMPORT_YUFAN_WORDS.sql  — one-time data import (119 words for a specific learner UUID)
```

**Schema-change workflow (locked):** there are no committed migration files.
To alter the schema, write a throwaway `sql/tmp_*.sql` (gitignored), run it in
the Supabase SQL Editor, then merge the same DDL into `SUPABASE_SETUP.sql`
(idempotent forms) and delete the tmp file. Only `SUPABASE_SETUP.sql` is committed.

---

## Routing

Hash-based. `app.js` listens to `hashchange` and `DOMContentLoaded`.

| Hash | Page | Role |
|---|---|---|
| `#/login` | Login | Public |
| `#/learner/home` | Dashboard + Calendar | Learner |
| `#/learner/words` | Word List + Add/Edit Drawer | Learner |
| `#/learner/review` | Review Session | Learner — **no nav tab** (reached from Home missions & Garden) |
| `#/learner/quiz` | Quiz Session | Learner |
| `#/learner/curve-drill` | Older-word mixed drill | Learner — no nav tab |
| `#/learner/library` | 📚 Word Library | Learner |
| `#/learner/garden/visit/:id` | Visit Garden (read-only, opt-in) | Learner |
| `#/parent/garden/visit/:id` | Visit Garden (read-only) | Parent |
| `#/parent/leaderboard` | Rich progress leaderboard (sees everyone) | Parent |
| `#/learner/garden` | Word Garden | Learner |
| `#/learner/tiny-lander` | Tiny Lander Reward Game | Learner — **no nav tab** (reached from Home card under Today's Missions) |
| `#/learner/achievements` | Medals & Badges | Learner — **no nav tab** (reached from the Home header medal chip) |
| `#/learner/leaderboard` | Rich progress leaderboard (All time / Week / Today + sort) | Learner |
| `#/learner/compare/:id` | Head-to-Head Comparison | Learner + Parent |
| `#/learner/settings` | Settings (profile, password, privacy) | Learner |
| `#/parent/settings` | Settings (profile, password, privacy) | Parent |
| `#/parent/dashboard` | Stats, Missions & Charts | Parent |
| `#/parent/words` | Learner Word List (add/edit) | Parent |
| `#/parent/activity` | Learner Activity Log + Calendar | Parent |

`#/learner/add-word` redirects to `#/learner/words` (alias kept for backwards compat).

**Compare is learner-vs-learner.** `#/learner/compare/:id` is not in the role route sets, so both roles reach it. A learner compares themselves against `:id`; a parent compares `:id` against the other learner (the parent dashboard's "Compare learners" button links here). `compare.js` reads the viewer's role to pick the left-hand participant and the correct back link, then orders the two by Sunlight/words. Stats come from `js/lib/parent-stats.js`.

**Calendar is embedded in `#/learner/home`** — no separate route. Clicking a day with activity sets `sessionStorage.wordDateFilter` and navigates to `#/learner/words`, which reads and applies the filter on load.

Auth guard: after login, check `profiles.role`. Redirect learner to `#/learner/home`, parent to `#/parent/dashboard`. Block cross-role access.

**Set/change password** (`pages/settings.js` + `auth.setPassword`): any logged-in
session (password, magic-link, recovery or invite) can set a password in
Settings — new + confirm, show/hide, UI minimum 8 characters (Supabase default
is 6), `supabase.auth.updateUser({ password })`, plain-language errors.
Recovery/invite links land tokens in the hash fragment, which is also the
router: `js/supabase.js` captures `type=recovery|invite` before
`createClient` clears the hash, `app.js` ignores auth fragments as routes and
lands on the role's Settings page (also on the `PASSWORD_RECOVERY` auth
event), where a welcome banner focuses the password section. Magic-link
sign-in keeps the normal default-route flow.

**Learner nav tabs** (`app.js renderNavbar`): Home · My Words · 📚 Library · Garden · Leaderboard, plus avatar menu (Profile/Settings/Privacy/Pronunciation/Sound/Help/two-step Logout). Parent tabs: Dashboard · Word Lists · Activity · Leaderboard + avatar menu. **Review and Awards deliberately have no tab** — reviews are launched from the Home missions and the Garden's "💧 … Review all →" CTA (plus the Garden's inline quick-review); Awards (`#/learner/achievements`) is opened from the **medal chip** in the Home header (`🏅 N`, linking to the Awards page, count from `getBadgeCount()`). Both routes remain in `LEARNER_ROUTES`/`ROUTES` so they stay directly reachable.

---

## Page Module Pattern

Every page module exports a single `render(container)` function.

```js
// js/pages/example.js
export async function render(container) {
  container.innerHTML = `<h1>Page Title</h1>`
  // attach event listeners here
}
```

`app.js` calls `render(document.getElementById('app'))` on route change.
Keep all DOM manipulation inside the module that owns it.

---

## Environment / Config

`js/config.js` is gitignored. Structure:
```js
export const SUPABASE_URL = 'https://xxxx.supabase.co'
export const SUPABASE_ANON_KEY = 'your-anon-key'
```

The anon key is safe to expose in browser. RLS enforces security.
No other secrets needed — dictionary/translation/pronunciation APIs require no keys.

---

## Build Order

Build in this sequence. The app should be usable at every step.

1. `index.html` + `style.css` + `app.js` hash router skeleton
2. `supabase.js` + `config.js` + Supabase project setup (tables, RLS, users)
3. `auth.js` + `login.js` — auth flow, role-based redirect
4. `word-list.js` — word list + add/edit drawer (replaces separate add-word page)
5. `review.js` — SRS session, update `review_schedule` on completion
6. `quiz.js` — meaning quiz first, spelling quiz second
7. `learner-home.js` — Sunlight, Coins, streak, due review count, embedded month calendar
8. `achievements.js` — check and display badges
9. `garden.js` — 3D voxel Word Garden (Three.js)
10. `parent-dashboard.js` — Chart.js charts, CSV export
11. Listening quiz — `SpeechSynthesis`, no API needed
12. `leaderboard.js` + `compare.js` + `settings.js` — competition features (Phase 7.5)
    - Rich leaderboard derives progress live (paginated); `leaderboard_snapshots`/`learner_stats_cache` remain in schema but are not the source of truth
    - `profiles.is_public` gates leaderboard visibility; `garden_public` (default false) gates Visit Garden
