# Database Schema

> Detail doc for [AGENTS.md](../AGENTS.md). Supabase/Postgres schema for every
> table. The user-authored (and possibly stale) longer version is archived at
> [archive/DATABASE_SCHEMA.md](archive/DATABASE_SCHEMA.md).
>
> **Schema-change workflow (locked).** `sql/SUPABASE_SETUP.sql` is the single,
> consolidated source of truth — there are no committed migration files. To
> change the schema: write a throwaway `sql/tmp_*.sql` (gitignored), run it in
> the Supabase SQL Editor against the live DB, then merge the same DDL into
> `SUPABASE_SETUP.sql` (use idempotent forms — `ADD COLUMN IF NOT EXISTS`,
> `DROP POLICY IF EXISTS … ; CREATE POLICY …`) and delete the tmp file.

### `profiles`
```sql
id            uuid  PRIMARY KEY REFERENCES auth.users
role          text  CHECK (role IN ('learner', 'parent'))
display_name  text  DEFAULT 'User'
avatar_color  text  DEFAULT '#007BFF'   -- used in leaderboards
avatar_emoji  text  DEFAULT NULL        -- optional emoji avatar; falls back to display-name initial. Shown everywhere an avatar renders (home, navbar, garden, parent, compare, leaderboard). Edited inline in Settings → Profile (`js/lib/avatar-picker.js`); Home avatar and navbar menu deep-link there; saving dispatches a `profile-updated` event so the navbar avatar refreshes immediately.
is_public     boolean DEFAULT true      -- controls leaderboard visibility
garden_public boolean NOT NULL DEFAULT false -- Visit Garden opt-in; private by default, separate from is_public
created_at    timestamptz DEFAULT now()
updated_at    timestamptz DEFAULT now()
```

Parents can read learner profile rows regardless of `is_public`; this keeps
private leaderboard settings from hiding a learner from the parent dashboard.
The `parent_select_learner_profiles` policy uses the RLS-safe `is_parent()`
helper. The self-update policy also preserves the caller's current role, so a
learner cannot self-promote to parent and bypass parent-only policies.

### `learner_settings` (per-learner daily goals)
```sql
user_id                   uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE
daily_new_words_target    int NOT NULL DEFAULT 15 CHECK (1..50)
daily_older_words_target  int NOT NULL DEFAULT 30 CHECK (0..60)
mission_pass_pct          int NOT NULL DEFAULT 85 CHECK (50..100)
game_daily_minutes        int NOT NULL DEFAULT 10 CHECK (0..120)
fishing_daily_minutes     int NOT NULL DEFAULT 5 CHECK (0..60)
garden_daily_minutes      int NOT NULL DEFAULT 10 CHECK (0..240)
updated_at                timestamptz DEFAULT now()
updated_by                uuid REFERENCES profiles(id) ON DELETE SET NULL
```

RLS permits learners to read only their own settings. A parent can read learner
settings and insert/update settings only for profiles whose role is `learner`;
the write policies require `updated_by = auth.uid()`. There is no DELETE
policy. Missing rows use defaults. The application also falls back to defaults
and logs read errors when the table is not yet installed, so deploy order is
tolerant; save errors are surfaced to the parent.

Defaults preserve the previous behavior: 15 new words/day, up to 30 older
words/day, and an 85% mission pass rate. Edits apply immediately, including to
today. Mission history is re-scored with current settings; settings are not
effective-dated.

### `words`
```sql
id                  uuid  PRIMARY KEY DEFAULT gen_random_uuid()
user_id             uuid  REFERENCES profiles(id) ON DELETE CASCADE
word                text  NOT NULL
ipa                 text     -- stored as usIpa$ukIpa (US first); single IPA if only one found
audio_url_us        text     -- Wikimedia Commons transcoded mp3 (Wiktionary real voice); dictionaryapi media URLs 404 and are never stored
audio_url_uk        text     -- same, UK accent; missing accent falls back Google gstatic → TTS at play time
part_of_speech      text
english_definition  text     -- multi-line: one definition per line, POS-prefixed e.g. "(noun) a body of water"
chinese_definition  text
example_sentence    text
word_forms          jsonb    -- { past, pastParticiple, thirdPerson, gerund, plural, comparative, superlative }
synonyms            text     -- comma-separated, up to 12
antonyms            text     -- comma-separated, up to 8
quotes              text     -- newline-separated; each line: "quote text — reference", up to 4
category            text  DEFAULT 'general'
is_favorite         boolean DEFAULT false
deleted_at          timestamptz DEFAULT NULL  -- NULL = active; non-NULL = soft-deleted (trash)
created_at          timestamptz DEFAULT now()
updated_at          timestamptz DEFAULT now()
```

Soft delete: `db.deleteWord()` sets `deleted_at = now()`. `db.restoreWord()` clears it. `db.permanentlyDeleteWord()` hard-deletes. All list queries filter `WHERE deleted_at IS NULL`.

**IPA format:** `ipa` stores `usIpa$ukIpa` when both exist (even if identical — signals both were found). Stores bare IPA when only one was found. Display logic in `wordCardPronRow` handles all combinations of IPA count vs audio URL count.

### `review_schedule`
```sql
id                uuid  PRIMARY KEY DEFAULT gen_random_uuid()
word_id           uuid  UNIQUE REFERENCES words(id) ON DELETE CASCADE
user_id           uuid  REFERENCES profiles(id) ON DELETE CASCADE
next_review_date  date  NOT NULL DEFAULT CURRENT_DATE
review_level      int   DEFAULT 0
ease_factor       float DEFAULT 2.5   -- reserved for future SM-2
interval_days     int   DEFAULT 1
created_at        timestamptz DEFAULT now()
updated_at        timestamptz DEFAULT now()
```

### `test_results`
```sql
id         uuid  PRIMARY KEY DEFAULT gen_random_uuid()
word_id    uuid  REFERENCES words(id) ON DELETE CASCADE
user_id    uuid  REFERENCES profiles(id) ON DELETE CASCADE
test_type  text  CHECK (test_type IN ('meaning', 'spelling', 'listening', 'review'))
correct    boolean NOT NULL
response   text
tested_at  timestamptz DEFAULT now()
```

**`'review'` test_type:** `review.js` records each completed SRS review as a `test_results` row with `test_type = 'review'`, so daily missions/history can count reviews separately from meaning-quiz answers. The `test_type` CHECK in `sql/SUPABASE_SETUP.sql` already allows `'review'`. No backfill: reviews logged before this change remain `test_type = 'meaning'`, so they show under the meaning count in older history rather than under reviews. Accuracy, Sunlight, Coins, calendars and parent charts count all `test_results` regardless of type, so they are unaffected.

### `achievements`
```sql
id                uuid  PRIMARY KEY DEFAULT gen_random_uuid()
user_id           uuid  REFERENCES profiles(id) ON DELETE CASCADE
achievement_code  text  NOT NULL
earned_at         timestamptz DEFAULT now()

UNIQUE (user_id, achievement_code)   -- prevent duplicate awards
```

### `garden_items` (shop purchases — coin sink)
```sql
id         uuid PRIMARY KEY DEFAULT gen_random_uuid()
user_id    uuid REFERENCES profiles(id) ON DELETE CASCADE
item_code  text NOT NULL            -- maps to coins.js SHOP
col        int                      -- chosen block for placeables/structures/animals…
grid_row   int                      -- …NULL = tray/unplaced (learner places it)
rotation   int  DEFAULT 0           -- retained for compatibility; UI auto-faces most items
paint      text                      -- car paint or airplane coating metadata
airline    text                      -- airplane airline/livery selection
coating    text                      -- airplane finish: Gloss, Matte, or Metallic
custom_label text                    -- editable text shown on a street-label sign
created_at timestamptz DEFAULT now()
```
Items **stack** (one row per purchase). Coin balance is derived as
`earned − Σ(item costs)` (`getUserCoins`), so deleting a row refunds it; never add
a stored balance. Placeable playset items (road/highway/rail/crossing/fence/runway/station/controltower/car/bus/train/traincar/privatejet/buildings),
pond/fountain/cottage and ground-animal/pedestrian homes carry their
learner-placed position here; `col IS NULL` waits in the Arrange tray.

### `garden_plants` (stored plant positions)
```sql
user_id  uuid REFERENCES profiles(id) ON DELETE CASCADE
word_id  uuid REFERENCES words(id)    ON DELETE CASCADE
col      int NOT NULL
grid_row int NOT NULL
PRIMARY KEY (user_id, word_id)
```
The garden layout is **stored, not derived**: each plant remembers its block. A
word with no row here has no home yet → the garden auto-assigns the nearest free
cell on open and persists it. `ON DELETE CASCADE` cleans up when a word is
hard-deleted. See [garden.md](garden.md).

### `daily_stats` (optional — can be computed dynamically)
```sql
date                date NOT NULL
user_id             uuid REFERENCES profiles(id) ON DELETE CASCADE
words_added         int  DEFAULT 0
reviews_completed   int  DEFAULT 0
tests_completed     int  DEFAULT 0
tests_correct       int  DEFAULT 0
PRIMARY KEY (date, user_id)
```

### `leaderboard_snapshots` (competition feature)
```sql
id          uuid  PRIMARY KEY DEFAULT gen_random_uuid()
user_id     uuid  REFERENCES profiles(id) ON DELETE CASCADE
snapshot_date  date NOT NULL
total_xp    int   DEFAULT 0
mastered_count int DEFAULT 0
streak_days int   DEFAULT 0
created_at  timestamptz DEFAULT now()
```

### `learner_stats_cache` (competition feature — updated after each review/quiz)
```sql
user_id          uuid  PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE
total_xp         int   DEFAULT 0
current_level    int   DEFAULT 1
mastered_words_count int DEFAULT 0
current_streak   int   DEFAULT 0
updated_at       timestamptz DEFAULT now()
```

### `tiny_lander_progress` (Tiny Lander daily reward game)
```sql
user_id           uuid  PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE
current_level     int   NOT NULL DEFAULT 1 CHECK (1..999)
highest_level     int   NOT NULL DEFAULT 1 CHECK (1..999)
score             int   NOT NULL DEFAULT 0 CHECK (score >= 0)
best_score        int   NOT NULL DEFAULT 0 CHECK (best_score >= 0)
lives             int   NOT NULL DEFAULT 5 CHECK (0..9)
stars_by_level    jsonb NOT NULL DEFAULT '{}'
resume_state      jsonb DEFAULT NULL  -- { level, x, y, vx, vy, fuel, lives, score }
play_date         date  DEFAULT NULL
play_seconds_used int   NOT NULL DEFAULT 0 CHECK (0..600)
last_heartbeat_at timestamptz DEFAULT NULL
updated_at        timestamptz NOT NULL DEFAULT now()
```

RLS permits learners to `SELECT` only their own row and parents (`is_parent()`) to `SELECT` learner rows. There are **no** direct INSERT/UPDATE/DELETE policies for learners; all writes flow through two `SECURITY DEFINER` RPCs:
- `tiny_lander_heartbeat(p_local_date date)` → `int` (seconds left today, `0..600`): validates `p_local_date` is within 1 day of server `CURRENT_DATE`, resets `play_seconds_used = 0` when `play_date <> p_local_date`, adds elapsed server time capped at `15` seconds per call, and returns `600 - play_seconds_used`.
- `tiny_lander_save(p_state jsonb)` → `jsonb`: clamps ranges (`level` `1..999`, `lives` `0..9`, scores `>= 0`), enforces monotonic `highest_level`, `best_score`, and per-level `stars_by_level` (`0..3`), sanitizes `resume_state`, and cannot modify `play_date`, `play_seconds_used`, or `last_heartbeat_at`.

**RLS:** Enable RLS on all tables. Core policy: users can only read/write rows where `user_id = auth.uid()`. Parent role gets additional read-only access to learner data. Public leaderboard policies allow reading public learners' `profiles`, `words`, `review_schedule`, `test_results`, and `achievements` where `is_public = true`. Garden contents (`garden_items`, `garden_plants`) follow `garden_public` only — a public leaderboard profile does not expose a private garden; `garden_public = true` additionally grants SELECT on the owner's `profiles` row, `words`, and `review_schedule` so a visitor's plant popup can show the word/level (opt-in, read-only, no writes). Owner and parent read regardless. Before `sql/tmp_garden_public.sql` runs, the app treats a missing `garden_public` column as private. The rich leaderboard paginates history queries (`fetchAllRows`) so >1000 words/tests are not truncated. `learner_settings` remains own/parent-only, so another learner's daily goal is not exposed.


### `custom_word_packs` (Community Lists, 2026-12-20)
```sql
id          uuid  PRIMARY KEY DEFAULT gen_random_uuid()
owner_id    uuid  REFERENCES profiles(id) ON DELETE CASCADE
owner_name  text  -- display_name snapshot, shown as "<username>'s list"
name        text  -- 1..80 chars
icon        text  DEFAULT '⭐'
subtitle    text  DEFAULT '共享词单'
level       text  DEFAULT 'Custom'
words       jsonb -- [[word, chinese, example], ...], 1..2000 entries
is_shared   boolean DEFAULT true
created_at / updated_at timestamptz
```
RLS: authenticated users SELECT shared lists + their own (parents all);
INSERT only as self (`owner_id = auth.uid()`); UPDATE/DELETE own lists
(parents may manage any). One-time setup: run `sql/tmp_custom_packs.sql`
in the Supabase SQL Editor, then delete it (Decision 14); the same DDL
is merged into `sql/SUPABASE_SETUP.sql`.

## Farm tables (sql/tmp_farm_seeds_cargo.sql, setup section 11)

- `farm_crops` — one row per planted seed; `purchase_id` is UNIQUE and
  references the seed's `garden_items` row `ON DELETE RESTRICT` (the seed
  purchase can never be refunded away from under a crop). Planted fields
  are immutable (trigger); there is no client DELETE. RLS: owner + parent
  read, plus visitors when the owner's garden is public.
- `farm_harvest_items` — collected produce, `status` tray → sold, each
  with its deterministic `sell_price`. Owner/parent read only; no client
  writes (the collect/sell RPCs own every change).
- `farm_sales` — one ledger row per cargo-plane trip (gross, rent, net,
  plane_owned, item_count 1–50). Its `net` sum is added to derived earned
  coins in `getUserCoins` and the leaderboard. Read: owner + parent +
  public-garden owners.
