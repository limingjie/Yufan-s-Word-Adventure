-- ============================================================================
-- WORD ADVENTURE — FULL DATABASE SETUP (single source of truth)
-- ============================================================================
-- Run this ONCE in the Supabase SQL Editor to create the complete schema.
-- This file is the consolidated schema: every past migration is already folded
-- in. There are no separate migration files.
--
-- MIGRATION POLICY (locked):
--   Do NOT add a new committed MIGRATION_*.sql file. To change the schema:
--     1. Write a throwaway `sql/tmp_*.sql` (gitignored) and run it in the
--        Supabase SQL Editor against the live DB.
--     2. Merge the SAME DDL into this file so a fresh setup stays complete.
--        Use idempotent forms (IF NOT EXISTS / DROP POLICY IF EXISTS …).
--     3. Delete the tmp file. Only this file gets committed.
--
-- Does NOT include LEARNERS_INSERT.sql — create users in Auth first, then run
-- that file separately (it has a FK to auth.users).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================================
-- 1. PROFILES
-- ============================================================================

CREATE TABLE IF NOT EXISTS profiles (
  id            uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('learner', 'parent')),
  display_name  text NOT NULL,
  avatar_color  text DEFAULT '#007BFF',
  avatar_emoji  text DEFAULT NULL,
  is_public     boolean DEFAULT true,
  garden_public boolean NOT NULL DEFAULT false,
  created_at    timestamptz DEFAULT now(),
  updated_at    timestamptz DEFAULT now()
);

-- Visit Garden visibility: learner-controlled, PRIVATE by default, separate
-- from leaderboard is_public. Existing rows get false (private).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS garden_public boolean NOT NULL DEFAULT false;

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own_profile"
  ON profiles FOR SELECT
  USING (id = auth.uid());

CREATE POLICY "anyone_select_public_learners"
  ON profiles FOR SELECT
  USING (is_public = true AND role = 'learner');

DROP POLICY IF EXISTS "anyone_select_garden_public_learners" ON profiles;
CREATE POLICY "anyone_select_garden_public_learners"
  ON profiles FOR SELECT
  USING (garden_public = true AND role = 'learner');

CREATE POLICY "users_update_own_profile"
  ON profiles FOR UPDATE
  USING (id = auth.uid());

CREATE OR REPLACE FUNCTION public.is_parent()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'parent');
$$;
REVOKE ALL ON FUNCTION public.is_parent() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_parent() TO authenticated;

DROP POLICY IF EXISTS "users_update_own_profile" ON profiles;
CREATE POLICY "users_update_own_profile"
  ON profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND (
      (role = 'parent' AND public.is_parent())
      OR (role = 'learner' AND NOT public.is_parent())
    )
  );

DROP POLICY IF EXISTS "parent_select_learner_profiles" ON profiles;
CREATE POLICY "parent_select_learner_profiles"
  ON profiles FOR SELECT
  USING (role = 'learner' AND public.is_parent());

-- ============================================================================
-- 1A. LEARNER_SETTINGS
-- ============================================================================

CREATE TABLE IF NOT EXISTS learner_settings (
  user_id                   uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  daily_new_words_target    int NOT NULL DEFAULT 15 CHECK (daily_new_words_target BETWEEN 1 AND 50),
  daily_older_words_target  int NOT NULL DEFAULT 30 CHECK (daily_older_words_target BETWEEN 0 AND 60),
  mission_pass_pct          int NOT NULL DEFAULT 85 CHECK (mission_pass_pct BETWEEN 50 AND 100),
  game_daily_minutes        int NOT NULL DEFAULT 10 CHECK (game_daily_minutes BETWEEN 0 AND 120),
  fishing_daily_minutes     int NOT NULL DEFAULT 5 CHECK (fishing_daily_minutes BETWEEN 0 AND 60),
  garden_daily_minutes      int NOT NULL DEFAULT 10 CHECK (garden_daily_minutes BETWEEN 0 AND 240),
  updated_at                timestamptz DEFAULT now(),
  updated_by                uuid REFERENCES profiles(id) ON DELETE SET NULL
);

-- Daily time limits (2026-12-25): per-learner minutes for Tiny Lander
-- (game), fishing and the garden; 0 = the limit is off. All three
-- activities open only once every daily mission passes.
ALTER TABLE learner_settings ADD COLUMN IF NOT EXISTS game_daily_minutes int NOT NULL DEFAULT 10 CHECK (game_daily_minutes BETWEEN 0 AND 120);
ALTER TABLE learner_settings ADD COLUMN IF NOT EXISTS fishing_daily_minutes int NOT NULL DEFAULT 5 CHECK (fishing_daily_minutes BETWEEN 0 AND 60);
ALTER TABLE learner_settings ADD COLUMN IF NOT EXISTS garden_daily_minutes int NOT NULL DEFAULT 10 CHECK (garden_daily_minutes BETWEEN 0 AND 240);

ALTER TABLE learner_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "learner_settings_select_own_or_parent" ON learner_settings;
CREATE POLICY "learner_settings_select_own_or_parent"
  ON learner_settings FOR SELECT
  USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent')
  );

DROP POLICY IF EXISTS "learner_settings_parent_insert" ON learner_settings;
CREATE POLICY "learner_settings_parent_insert"
  ON learner_settings FOR INSERT
  WITH CHECK (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent')
    AND EXISTS (SELECT 1 FROM profiles WHERE id = user_id AND role = 'learner')
    AND updated_by = auth.uid()
  );

DROP POLICY IF EXISTS "learner_settings_parent_update" ON learner_settings;
CREATE POLICY "learner_settings_parent_update"
  ON learner_settings FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent')
    AND EXISTS (SELECT 1 FROM profiles WHERE id = user_id AND role = 'learner')
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent')
    AND EXISTS (SELECT 1 FROM profiles WHERE id = user_id AND role = 'learner')
    AND updated_by = auth.uid()
  );

-- ============================================================================
-- 2. WORDS
-- ============================================================================

CREATE TABLE IF NOT EXISTS words (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word                text NOT NULL,
  ipa                 text,
  audio_url_us        text DEFAULT NULL,
  audio_url_uk        text DEFAULT NULL,
  part_of_speech      text,
  english_definition  text,
  chinese_definition  text,
  example_sentence    text,
  word_forms          jsonb DEFAULT NULL,
  synonyms            text DEFAULT NULL,
  antonyms            text DEFAULT NULL,
  quotes              text DEFAULT NULL,
  category            text DEFAULT 'general',
  is_favorite         boolean DEFAULT false,
  deleted_at          timestamptz DEFAULT NULL,
  created_at          timestamptz DEFAULT now(),
  updated_at          timestamptz DEFAULT now()
);

CREATE INDEX idx_words_user_id_created ON words(user_id, created_at DESC);
CREATE INDEX idx_words_user_id_word ON words(user_id, word);
CREATE INDEX idx_words_deleted_at ON words(user_id, deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE words ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own_words"
  ON words FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "users_insert_own_words"
  ON words FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "users_update_own_words"
  ON words FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "users_delete_own_words"
  ON words FOR DELETE
  USING (user_id = auth.uid());

CREATE POLICY "parent_select_learner_words"
  ON words FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

CREATE POLICY "parent_can_write_words"
  ON words FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent'));

CREATE POLICY "public_learner_words_readable"
  ON words FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE is_public = true AND role = 'learner'));

-- Plant popup in a visited garden: words readable only when the owner
-- turned garden visiting on (opt-in; settings copy says visitors can tap
-- plants to see the word). No write access is granted.
DROP POLICY IF EXISTS "garden_public_learner_words_readable" ON words;
CREATE POLICY "garden_public_learner_words_readable"
  ON words FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE garden_public = true AND role = 'learner'));

-- ============================================================================
-- 3. REVIEW_SCHEDULE
-- ============================================================================

CREATE TABLE IF NOT EXISTS review_schedule (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  word_id          uuid NOT NULL UNIQUE REFERENCES words(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  next_review_date date NOT NULL DEFAULT CURRENT_DATE,
  review_level     int DEFAULT 0,
  ease_factor      float DEFAULT 2.5,
  interval_days    int DEFAULT 1,
  created_at       timestamptz DEFAULT now(),
  updated_at       timestamptz DEFAULT now()
);

CREATE INDEX idx_review_schedule_next_date ON review_schedule(next_review_date, user_id);
CREATE INDEX idx_review_schedule_word_id ON review_schedule(word_id);

ALTER TABLE review_schedule ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own_review"
  ON review_schedule FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "users_insert_review"
  ON review_schedule FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "users_update_review"
  ON review_schedule FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "parent_select_learner_reviews"
  ON review_schedule FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

CREATE POLICY "parent_can_write_review_schedule"
  ON review_schedule FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'parent'));

CREATE POLICY "public_learner_review_schedule_readable"
  ON review_schedule FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE is_public = true AND role = 'learner'));

-- Plant growth level in a visited garden (same opt-in as words above).
DROP POLICY IF EXISTS "garden_public_learner_review_schedule_readable" ON review_schedule;
CREATE POLICY "garden_public_learner_review_schedule_readable"
  ON review_schedule FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE garden_public = true AND role = 'learner'));

-- ============================================================================
-- 4. TEST_RESULTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS test_results (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  word_id     uuid NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_type   text NOT NULL CHECK (test_type IN ('meaning', 'spelling', 'listening', 'review')),
  correct     boolean NOT NULL,
  response    text,
  tested_at   timestamptz DEFAULT now()
);

CREATE INDEX idx_test_results_user_id ON test_results(user_id, tested_at DESC);
CREATE INDEX idx_test_results_word_id ON test_results(word_id);
CREATE INDEX idx_test_results_correct ON test_results(user_id, correct);

ALTER TABLE test_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own_tests"
  ON test_results FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "users_insert_tests"
  ON test_results FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "parent_select_learner_tests"
  ON test_results FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

CREATE POLICY "public_learner_test_results_readable"
  ON test_results FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE is_public = true AND role = 'learner'));

-- ============================================================================
-- 5. ACHIEVEMENTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS achievements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  achievement_code text NOT NULL,
  earned_at        timestamptz DEFAULT now()
);

CREATE UNIQUE INDEX idx_achievements_user_code ON achievements(user_id, achievement_code);

ALTER TABLE achievements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own_achievements"
  ON achievements FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "users_insert_achievements"
  ON achievements FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "anyone_select_public_learner_achievements"
  ON achievements FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE is_public = true AND role = 'learner'));

CREATE POLICY "parent_select_learner_achievements"
  ON achievements FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

-- ============================================================================
-- 6. LEADERBOARD_SNAPSHOTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS leaderboard_snapshots (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  snapshot_date        date NOT NULL DEFAULT CURRENT_DATE,
  total_xp             int DEFAULT 0,
  current_level        int DEFAULT 1,
  words_added_count    int DEFAULT 0,
  mastered_words_count int DEFAULT 0,
  current_streak       int DEFAULT 0,
  total_tests          int DEFAULT 0,
  tests_correct        int DEFAULT 0,
  accuracy_pct         float DEFAULT 0.0,
  created_at           timestamptz DEFAULT now(),
  UNIQUE(user_id, snapshot_date)
);

CREATE INDEX idx_leaderboard_date ON leaderboard_snapshots(snapshot_date DESC, total_xp DESC);

ALTER TABLE leaderboard_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone_select_public_leaderboard"
  ON leaderboard_snapshots FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE is_public = true AND role = 'learner'));

CREATE POLICY "users_select_own_leaderboard"
  ON leaderboard_snapshots FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "parent_select_all_leaderboard"
  ON leaderboard_snapshots FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

-- ============================================================================
-- 7. LEARNER_STATS_CACHE
-- ============================================================================

CREATE TABLE IF NOT EXISTS learner_stats_cache (
  user_id              uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  last_updated         timestamptz DEFAULT now(),
  total_xp             int DEFAULT 0,
  current_level        int DEFAULT 1,
  words_added_count    int DEFAULT 0,
  mastered_words_count int DEFAULT 0,
  current_streak       int DEFAULT 0,
  total_tests          int DEFAULT 0,
  tests_correct        int DEFAULT 0,
  accuracy_pct         float DEFAULT 0.0,
  achievements_count   int DEFAULT 0
);

ALTER TABLE learner_stats_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone_select_public_stats_cache"
  ON learner_stats_cache FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE is_public = true AND role = 'learner'));

CREATE POLICY "users_select_own_stats_cache"
  ON learner_stats_cache FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 8. GARDEN_ITEMS  (purchased decorations & cosmetic boosters)
-- ============================================================================
-- Coins are spendable currency; earned coins are derived from activity, only
-- purchases are stored. balance = earned − Σ(item costs), computed in
-- db.getUserCoins(). Boosters are cosmetic-only (never touch SRS/mastery).

-- Items STACK: one row per purchase (quantity = row count per item_code).
-- Placeable items (road/rail/crossing/fence/runway/station/controltower/car/bus/train/privatejet), structures and
-- ground-animal homes also remember WHERE they sit. col/grid_row are NULL while
-- a placeable is still in the tray, or before a structure/animal auto-home is saved.
CREATE TABLE IF NOT EXISTS garden_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  item_code  text NOT NULL,
  col        int,
  grid_row   int,
  rotation   int DEFAULT 0,
  paint      text,
  airline    text,
  coating    text,
  custom_label text,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS col      int;
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS grid_row int;
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS rotation int DEFAULT 0;
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS paint text;
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS airline text;
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS coating text;
ALTER TABLE garden_items ADD COLUMN IF NOT EXISTS custom_label text;

CREATE INDEX IF NOT EXISTS idx_garden_items_user ON garden_items(user_id);

ALTER TABLE garden_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_select_own_garden_items"
  ON garden_items FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "users_insert_own_garden_items"
  ON garden_items FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "users_update_own_garden_items"
  ON garden_items FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "users_delete_own_garden_items"
  ON garden_items FOR DELETE
  USING (user_id = auth.uid());

-- Garden contents follow garden_public ONLY (not leaderboard is_public):
-- a public leaderboard profile does not expose a private garden.
DROP POLICY IF EXISTS "public_learner_garden_items_readable" ON garden_items;
DROP POLICY IF EXISTS "garden_public_learner_garden_items_readable" ON garden_items;
CREATE POLICY "garden_public_learner_garden_items_readable"
  ON garden_items FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE garden_public = true AND role = 'learner'));

CREATE POLICY "parent_select_learner_garden_items"
  ON garden_items FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

-- ── Plant positions ─────────────────────────────────────────────────────────
-- The garden layout is no longer fully derived: every plant remembers its block.
-- A word with no row here = "needs a home" (auto-assigned on next garden open).
-- ON DELETE CASCADE makes orphan cleanup automatic when a word is hard-deleted.
CREATE TABLE IF NOT EXISTS garden_plants (
  user_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word_id  uuid NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  col      int NOT NULL,
  grid_row int NOT NULL,
  PRIMARY KEY (user_id, word_id)
);

CREATE INDEX IF NOT EXISTS idx_garden_plants_user ON garden_plants(user_id);

ALTER TABLE garden_plants ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_rw_own_garden_plants"
  ON garden_plants FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "public_learner_garden_plants_readable" ON garden_plants;
DROP POLICY IF EXISTS "garden_public_learner_garden_plants_readable" ON garden_plants;
CREATE POLICY "garden_public_learner_garden_plants_readable"
  ON garden_plants FOR SELECT
  USING (user_id IN (SELECT id FROM profiles WHERE garden_public = true AND role = 'learner'));

CREATE POLICY "parent_select_learner_garden_plants"
  ON garden_plants FOR SELECT
  USING ((SELECT role FROM profiles WHERE id = auth.uid()) = 'parent');

-- ============================================================================
-- 10. TINY LANDER REWARD GAME (daily 10-min limit + progress via RPCs)
-- ============================================================================

CREATE TABLE IF NOT EXISTS tiny_lander_progress (
  user_id           uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  current_level     int NOT NULL DEFAULT 1 CHECK (current_level BETWEEN 1 AND 999),
  highest_level     int NOT NULL DEFAULT 1 CHECK (highest_level BETWEEN 1 AND 999),
  score             int NOT NULL DEFAULT 0 CHECK (score >= 0),
  best_score        int NOT NULL DEFAULT 0 CHECK (best_score >= 0),
  lives             int NOT NULL DEFAULT 5 CHECK (lives BETWEEN 0 AND 9),
  stars_by_level    jsonb NOT NULL DEFAULT '{}'::jsonb,
  resume_state      jsonb DEFAULT NULL,
  play_date         date DEFAULT NULL,
  play_seconds_used int NOT NULL DEFAULT 0 CHECK (play_seconds_used BETWEEN 0 AND 86400),
  last_heartbeat_at timestamptz DEFAULT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tiny_lander_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tiny_lander_select_own" ON tiny_lander_progress;
CREATE POLICY "tiny_lander_select_own"
  ON tiny_lander_progress FOR SELECT
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "tiny_lander_parent_select_learners" ON tiny_lander_progress;
CREATE POLICY "tiny_lander_parent_select_learners"
  ON tiny_lander_progress FOR SELECT
  USING (
    public.is_parent()
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = user_id AND role = 'learner')
  );

-- No direct INSERT / UPDATE / DELETE policies: all writes go through the
-- SECURITY DEFINER RPCs below so timer and progress cannot be forged.

CREATE OR REPLACE FUNCTION public.tiny_lander_heartbeat(p_local_date date)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_now     timestamptz := now();
  v_row     record;
  v_elapsed int;
  v_used    int;
  v_next_hb timestamptz;
  v_limit   int;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'learner'
  ) THEN
    RAISE EXCEPTION 'Only authenticated learners can play Tiny Lander';
  END IF;

  -- Daily limit from the learner's settings (game_daily_minutes,
  -- default 10; 0 = no limit, represented as a full day).
  v_limit := COALESCE((SELECT game_daily_minutes FROM public.learner_settings WHERE user_id = v_uid), 10) * 60;
  IF v_limit = 0 THEN v_limit := 86400; END IF;

  IF p_local_date IS NULL OR ABS(p_local_date - CURRENT_DATE) > 1 THEN
    RAISE EXCEPTION 'Invalid local date';
  END IF;

  INSERT INTO public.tiny_lander_progress (
    user_id, play_date, play_seconds_used, last_heartbeat_at, updated_at
  )
  VALUES (v_uid, p_local_date, 0, v_now, v_now)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT play_date, play_seconds_used, last_heartbeat_at
  INTO v_row
  FROM public.tiny_lander_progress
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_row.play_date IS DISTINCT FROM p_local_date THEN
    v_used := 0;
    v_next_hb := v_now;
  ELSE
    v_elapsed := CASE
      WHEN v_row.last_heartbeat_at IS NULL THEN 0
      ELSE GREATEST(0, LEAST(15, FLOOR(EXTRACT(EPOCH FROM (v_now - v_row.last_heartbeat_at)))::int))
    END;
    v_used := LEAST(v_limit, COALESCE(v_row.play_seconds_used, 0) + v_elapsed);
    v_next_hb := CASE
      WHEN v_row.last_heartbeat_at IS NULL OR v_elapsed >= 15 THEN v_now
      ELSE v_row.last_heartbeat_at + make_interval(secs => v_elapsed)
    END;
  END IF;

  UPDATE public.tiny_lander_progress
  SET play_date = p_local_date,
      play_seconds_used = v_used,
      last_heartbeat_at = v_next_hb,
      updated_at = v_now
  WHERE user_id = v_uid;

  RETURN GREATEST(0, v_limit - v_used);
END;
$$;

REVOKE ALL ON FUNCTION public.tiny_lander_heartbeat(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tiny_lander_heartbeat(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.tiny_lander_save(p_state jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid           uuid := auth.uid();
  v_now           timestamptz := now();
  v_row           public.tiny_lander_progress%ROWTYPE;
  v_current_level int;
  v_highest_level int;
  v_score         int;
  v_best_score    int;
  v_lives         int;
  v_merged_stars  jsonb;
  v_resume        jsonb;
  v_in_resume     jsonb;
  v_k             text;
  v_v             jsonb;
  v_new_star      int;
  v_old_star      int;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'learner'
  ) THEN
    RAISE EXCEPTION 'Only authenticated learners can save Tiny Lander progress';
  END IF;

  IF p_state IS NULL OR jsonb_typeof(p_state) <> 'object' THEN
    RAISE EXCEPTION 'State payload must be a JSON object';
  END IF;

  INSERT INTO public.tiny_lander_progress (user_id, updated_at)
  VALUES (v_uid, v_now)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.tiny_lander_progress
  WHERE user_id = v_uid
  FOR UPDATE;

  v_current_level := LEAST(999, GREATEST(1, CASE
    WHEN jsonb_typeof(p_state->'current_level') = 'number'
      THEN ROUND((p_state->>'current_level')::numeric)::int
    ELSE v_row.current_level
  END));

  v_highest_level := GREATEST(
    v_row.highest_level,
    v_current_level,
    LEAST(999, GREATEST(1, CASE
      WHEN jsonb_typeof(p_state->'highest_level') = 'number'
        THEN ROUND((p_state->>'highest_level')::numeric)::int
      ELSE v_current_level
    END))
  );

  v_score := GREATEST(0, CASE
    WHEN jsonb_typeof(p_state->'score') = 'number'
      THEN ROUND((p_state->>'score')::numeric)::int
    ELSE v_row.score
  END);

  v_best_score := GREATEST(
    v_row.best_score,
    v_score,
    GREATEST(0, CASE
      WHEN jsonb_typeof(p_state->'best_score') = 'number'
        THEN ROUND((p_state->>'best_score')::numeric)::int
      ELSE v_score
    END)
  );

  v_lives := LEAST(9, GREATEST(0, CASE
    WHEN jsonb_typeof(p_state->'lives') = 'number'
      THEN ROUND((p_state->>'lives')::numeric)::int
    ELSE v_row.lives
  END));

  v_merged_stars := COALESCE(v_row.stars_by_level, '{}'::jsonb);
  IF jsonb_typeof(p_state->'stars_by_level') = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_state->'stars_by_level') LOOP
      IF v_k ~ '^[1-9][0-9]{0,2}$' AND jsonb_typeof(v_v) = 'number' THEN
        v_new_star := LEAST(3, GREATEST(0, ROUND((v_v::text)::numeric)::int));
        v_old_star := COALESCE((v_merged_stars->>v_k)::int, 0);
        IF v_new_star > v_old_star THEN
          v_merged_stars := jsonb_set(v_merged_stars, ARRAY[v_k], to_jsonb(v_new_star), true);
        END IF;
      END IF;
    END LOOP;
  END IF;

  v_resume := v_row.resume_state;
  IF p_state ? 'resume_state' THEN
    IF jsonb_typeof(p_state->'resume_state') = 'null' THEN
      v_resume := NULL;
    ELSIF jsonb_typeof(p_state->'resume_state') = 'object' THEN
      v_in_resume := p_state->'resume_state';
      IF jsonb_typeof(v_in_resume->'level') = 'number'
         AND jsonb_typeof(v_in_resume->'x') = 'number'
         AND jsonb_typeof(v_in_resume->'y') = 'number'
         AND jsonb_typeof(v_in_resume->'vx') = 'number'
         AND jsonb_typeof(v_in_resume->'vy') = 'number'
         AND jsonb_typeof(v_in_resume->'fuel') = 'number'
         AND jsonb_typeof(v_in_resume->'lives') = 'number'
         AND jsonb_typeof(v_in_resume->'score') = 'number' THEN
        v_resume := jsonb_build_object(
          'level', LEAST(999, GREATEST(1, ROUND((v_in_resume->>'level')::numeric)::int)),
          'x',     LEAST(960, GREATEST(0, ROUND((v_in_resume->>'x')::numeric, 2))),
          'y',     LEAST(540, GREATEST(0, ROUND((v_in_resume->>'y')::numeric, 2))),
          'vx',    LEAST(400, GREATEST(-400, ROUND((v_in_resume->>'vx')::numeric, 2))),
          'vy',    LEAST(400, GREATEST(-400, ROUND((v_in_resume->>'vy')::numeric, 2))),
          'fuel',  LEAST(2000, GREATEST(0, ROUND((v_in_resume->>'fuel')::numeric, 2))),
          'lives', LEAST(9, GREATEST(0, ROUND((v_in_resume->>'lives')::numeric)::int)),
          'score', GREATEST(0, ROUND((v_in_resume->>'score')::numeric)::int)
        );
      END IF;
    END IF;
  END IF;

  UPDATE public.tiny_lander_progress
  SET current_level  = v_current_level,
      highest_level  = v_highest_level,
      score          = v_score,
      best_score     = v_best_score,
      lives          = v_lives,
      stars_by_level = v_merged_stars,
      resume_state   = v_resume,
      updated_at     = v_now
  WHERE user_id = v_uid
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'current_level',  v_row.current_level,
    'highest_level',  v_row.highest_level,
    'score',          v_row.score,
    'best_score',     v_row.best_score,
    'lives',          v_row.lives,
    'stars_by_level', v_row.stars_by_level,
    'resume_state',   v_row.resume_state,
    'updated_at',     v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tiny_lander_save(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tiny_lander_save(jsonb) TO authenticated;
-- ============================================================================
-- CUSTOM_WORD_PACKS — Community Lists (shared custom word lists)
-- ============================================================================
-- Learner/parent-created word lists stored in the database and shared
-- with everyone by default ("<username>'s list" in the Word Library).
-- words is a JSON array of [word, chinese, example] triples.

CREATE TABLE IF NOT EXISTS custom_word_packs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  owner_name  text NOT NULL DEFAULT 'A learner',
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  icon        text NOT NULL DEFAULT '⭐',
  subtitle    text NOT NULL DEFAULT '共享词单',
  level       text NOT NULL DEFAULT 'Custom',
  words       jsonb NOT NULL DEFAULT '[]'::jsonb
              CHECK (jsonb_typeof(words) = 'array' AND jsonb_array_length(words) BETWEEN 1 AND 2000),
  is_shared   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_custom_word_packs_owner
  ON custom_word_packs(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_custom_word_packs_shared
  ON custom_word_packs(is_shared, updated_at DESC);

ALTER TABLE custom_word_packs ENABLE ROW LEVEL SECURITY;

-- Read: shared lists for every signed-in user, plus your own private
-- lists; parents can read all (moderation).
DROP POLICY IF EXISTS "custom_packs_select_shared_own_parent" ON custom_word_packs;
CREATE POLICY "custom_packs_select_shared_own_parent"
  ON custom_word_packs FOR SELECT TO authenticated
  USING (is_shared = true OR owner_id = auth.uid() OR public.is_parent());

-- Create: only as yourself.
DROP POLICY IF EXISTS "custom_packs_insert_own" ON custom_word_packs;
CREATE POLICY "custom_packs_insert_own"
  ON custom_word_packs FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

-- Edit/delete: your own lists; parents may manage any list.
DROP POLICY IF EXISTS "custom_packs_update_own_or_parent" ON custom_word_packs;
CREATE POLICY "custom_packs_update_own_or_parent"
  ON custom_word_packs FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.is_parent())
  WITH CHECK (owner_id = auth.uid() OR public.is_parent());

DROP POLICY IF EXISTS "custom_packs_delete_own_or_parent" ON custom_word_packs;
CREATE POLICY "custom_packs_delete_own_or_parent"
  ON custom_word_packs FOR DELETE TO authenticated
  USING (owner_id = auth.uid() OR public.is_parent());

-- ============================================================================
-- 11. Farm: seeds, growing crops, harvest tray and cargo-plane sales.
-- (Same DDL as sql/tmp_farm_seeds_cargo.sql, kept in sync by tests.)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.farm_crops (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    purchase_id uuid NOT NULL UNIQUE REFERENCES public.garden_items(id) ON DELETE RESTRICT,
    crop_code text NOT NULL,
    col integer NOT NULL,
    grid_row integer NOT NULL,
    planted_at timestamptz NOT NULL DEFAULT now(),
    harvested_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS farm_crops_user_idx ON public.farm_crops(user_id);

CREATE TABLE IF NOT EXISTS public.farm_sales (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    gross integer NOT NULL CHECK (gross >= 0),
    rent integer NOT NULL CHECK (rent >= 0 AND rent <= gross),
    net integer NOT NULL CHECK (net = gross - rent),
    plane_owned boolean NOT NULL DEFAULT false,
    item_count integer NOT NULL CHECK (item_count >= 1 AND item_count <= 50),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS farm_sales_user_idx ON public.farm_sales(user_id);

CREATE TABLE IF NOT EXISTS public.farm_harvest_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    crop_code text NOT NULL,
    source_crop_id uuid REFERENCES public.farm_crops(id) ON DELETE SET NULL,
    sell_price integer NOT NULL CHECK (sell_price > 0),
    status text NOT NULL DEFAULT 'tray' CHECK (status IN ('tray', 'sold')),
    sale_id uuid REFERENCES public.farm_sales(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    sold_at timestamptz
);
CREATE INDEX IF NOT EXISTS farm_harvest_user_idx ON public.farm_harvest_items(user_id, status);

ALTER TABLE public.farm_crops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_harvest_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.farm_crops, public.farm_sales, public.farm_harvest_items FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.farm_crops TO authenticated;
GRANT SELECT ON public.farm_sales, public.farm_harvest_items TO authenticated;

-- Crops: read your own, a parent reads all, and a public garden's crops are
-- visible to visitors (read-only scene). Writes are shaped here but the
-- guard trigger below forces every real change through the RPCs.
DROP POLICY IF EXISTS "farm_crops_select" ON public.farm_crops;
CREATE POLICY "farm_crops_select" ON public.farm_crops FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_parent()
        OR user_id IN (SELECT id FROM public.profiles WHERE garden_public = true AND role = 'learner'));
DROP POLICY IF EXISTS "farm_crops_insert_own" ON public.farm_crops;
CREATE POLICY "farm_crops_insert_own" ON public.farm_crops FOR INSERT TO authenticated
    WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "farm_crops_update_own" ON public.farm_crops;
CREATE POLICY "farm_crops_update_own" ON public.farm_crops FOR UPDATE TO authenticated
    USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
-- No DELETE policy: a planted crop can never be removed (and its seed
-- purchase row is protected by ON DELETE RESTRICT).

-- Harvest tray is private: only the owner (and a parent) can read it.
-- No client writes at all; collect/sell RPCs own every change.
DROP POLICY IF EXISTS "farm_harvest_select" ON public.farm_harvest_items;
CREATE POLICY "farm_harvest_select" ON public.farm_harvest_items FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_parent());

-- Sales ledger: owner + parent, plus public-garden owners (their coins-left
-- is already public on the leaderboard, and it is computed from this sum).
DROP POLICY IF EXISTS "farm_sales_select" ON public.farm_sales;
CREATE POLICY "farm_sales_select" ON public.farm_sales FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_parent()
        OR user_id IN (SELECT id FROM public.profiles WHERE garden_public = true AND role = 'learner'));

-- Planted fields are immutable; harvested_at can be set exactly once; and
-- authenticated clients may not write crops directly at all (the RPCs are
-- SECURITY DEFINER and bypass this guard via the postgres owner role).
CREATE OR REPLACE FUNCTION public.farm_crops_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF current_role = 'authenticated' THEN
        RAISE EXCEPTION 'farm crops change only through the farm actions';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.purchase_id <> OLD.purchase_id OR NEW.crop_code <> OLD.crop_code
           OR NEW.col <> OLD.col OR NEW.grid_row <> OLD.grid_row
           OR NEW.planted_at <> OLD.planted_at OR NEW.user_id <> OLD.user_id THEN
            RAISE EXCEPTION 'planted farm crop fields are immutable';
        END IF;
        IF OLD.harvested_at IS NOT NULL AND NEW.harvested_at IS DISTINCT FROM OLD.harvested_at THEN
            RAISE EXCEPTION 'farm crop already harvested';
        END IF;
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS farm_crops_guard ON public.farm_crops;
CREATE TRIGGER farm_crops_guard BEFORE INSERT OR UPDATE ON public.farm_crops
    FOR EACH ROW EXECUTE FUNCTION public.farm_crops_guard();

-- FNV-1a 32-bit, identical to hash32 in js/lib/farm.js (operates on the
-- ASCII key text, so JS charCodeAt and SQL ascii() agree).
CREATE OR REPLACE FUNCTION public.farm_hash32(p_text text)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE h bigint := 2166136261; i integer; b integer;
BEGIN
    FOR i IN 1 .. length(p_text) LOOP
        b := ascii(substr(p_text, i, 1));
        h := ((h # b) * 16777619) % 4294967296;
    END LOOP;
    RETURN h;
END $$;

-- The crop catalog, mirroring js/lib/farm.js exactly (tests assert this).
-- code is the first returned column, matching the VALUES rows below;
-- DROP first because CREATE OR REPLACE cannot change a return type.
DROP FUNCTION IF EXISTS public.farm_crop_info(text);
CREATE OR REPLACE FUNCTION public.farm_crop_info(p_code text)
RETURNS TABLE(code text, footprint integer, grow_days integer, sell_min integer, sell_max integer, yield_min integer, yield_max integer)
LANGUAGE sql IMMUTABLE AS $$
    SELECT * FROM (VALUES
        ('carrot',2,4,2,7,1,6),('radish',2,4,2,6,1,8),('potato',2,4,3,7,2,8),
        ('onion',2,4,3,6,2,9),('garlic',2,4,2,5,1,7),('beet',2,4,3,7,2,10),
        ('lettuce',2,4,2,6,1,7),('cabbage',2,4,4,7,2,9),('spinach',2,4,3,5,1,8),
        ('pea',2,4,4,7,3,12),('cucumber',2,4,4,7,3,12),('strawberry',2,4,4,7,4,14),
        ('tomato',3,6,7,12,4,14),('pepper',3,6,8,13,4,14),('eggplant',3,6,8,13,3,12),
        ('corn',3,6,7,11,3,10),('broccoli',3,6,8,12,2,8),('cauliflower',3,6,8,12,2,8),
        ('zucchini',3,6,9,14,4,15),('bean',3,6,8,12,5,16),('melon',3,6,9,14,2,7),
        ('grape',3,6,10,15,6,18),('sunflower',3,6,7,11,2,9),('blueberry',3,6,9,14,6,18),
        ('pumpkin',4,9,16,26,2,8),('watermelon',4,9,18,28,2,7),('apple',4,9,20,30,6,18),
        ('pear',4,9,19,29,6,18),('peach',4,9,20,30,5,16),('orange',4,9,20,30,6,18),
        ('lemon',4,9,18,27,6,18),('cherry',4,9,20,30,8,20),('pineapple',4,9,16,25,2,8),
        ('banana',4,9,18,28,5,16),('coconut',4,9,20,30,4,14),('avocado',4,9,20,30,4,15)
    ) AS t(code, footprint, grow_days, sell_min, sell_max, yield_min, yield_max)
    WHERE t.code = p_code;
$$;

-- Plant a purchased seed. The whole final footprint must be empty grass:
-- no other growing crop's footprint, no word plant, no placed item anchor.
-- Parameter names match the client RPC call, so every column reference
-- below is table-qualified (purchase_id/col/grid_row are also columns).
CREATE OR REPLACE FUNCTION public.farm_plant_crop(purchase_id uuid, col integer, grid_row integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_user uuid := auth.uid();
    v_item public.garden_items%ROWTYPE;
    v_code text; v_info record; v_crop public.farm_crops%ROWTYPE;
    v_col integer := col; v_row integer := grid_row;
    c0 integer; r0 integer; c1 integer; r1 integer;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('farm:' || v_user::text));
    SELECT * INTO v_item FROM public.garden_items gi WHERE gi.id = purchase_id AND gi.user_id = v_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'seed not found in your tray'; END IF;
    IF v_item.item_code NOT LIKE 'seed\_%' THEN RAISE EXCEPTION 'that is not a seed'; END IF;
    IF v_item.col IS NOT NULL THEN RAISE EXCEPTION 'seed was already placed'; END IF;
    IF EXISTS (SELECT 1 FROM public.farm_crops fc WHERE fc.purchase_id = v_item.id) THEN
        RAISE EXCEPTION 'seed was already planted';
    END IF;
    v_code := substr(v_item.item_code, 6);
    SELECT * INTO v_info FROM public.farm_crop_info(v_code);
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown crop'; END IF;
    c0 := v_col - v_info.footprint / 2; r0 := v_row - v_info.footprint / 2;
    c1 := c0 + v_info.footprint - 1; r1 := r0 + v_info.footprint - 1;
    IF EXISTS (
        SELECT 1 FROM public.farm_crops fc, public.farm_crop_info(fc.crop_code) fi
        WHERE fc.user_id = v_user AND fc.harvested_at IS NULL
          AND fc.col - fi.footprint / 2 <= c1 AND c0 <= fc.col - fi.footprint / 2 + fi.footprint - 1
          AND fc.grid_row - fi.footprint / 2 <= r1 AND r0 <= fc.grid_row - fi.footprint / 2 + fi.footprint - 1
    ) THEN RAISE EXCEPTION 'another crop needs that space to grow'; END IF;
    IF EXISTS (SELECT 1 FROM public.garden_plants gp WHERE gp.user_id = v_user
               AND gp.col BETWEEN c0 AND c1 AND gp.grid_row BETWEEN r0 AND r1) THEN
        RAISE EXCEPTION 'a word plant is growing there';
    END IF;
    IF EXISTS (SELECT 1 FROM public.garden_items gi WHERE gi.user_id = v_user AND gi.id <> v_item.id
               AND gi.col BETWEEN c0 AND c1 AND gi.grid_row BETWEEN r0 AND r1) THEN
        RAISE EXCEPTION 'something is already there';
    END IF;
    INSERT INTO public.farm_crops(user_id, purchase_id, crop_code, col, grid_row)
    VALUES (v_user, v_item.id, v_code, v_col, v_row) RETURNING * INTO v_crop;
    RETURN to_jsonb(v_crop);
END $$;

-- Collect a ripe crop: deterministic yield, one harvest item per fruit,
-- each with its own deterministic sell price. Row lock + harvested_at make
-- a second collect impossible.
CREATE OR REPLACE FUNCTION public.farm_collect_crop(crop_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_user uuid := auth.uid();
    v_crop public.farm_crops%ROWTYPE; v_info record;
    v_yield integer; v_ids uuid[] := '{}'; v_items jsonb := '[]'::jsonb; i integer; v_id uuid; v_price integer;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('farm:' || v_user::text));
    SELECT * INTO v_crop FROM public.farm_crops WHERE id = crop_id AND user_id = v_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'crop not found'; END IF;
    IF v_crop.harvested_at IS NOT NULL THEN RAISE EXCEPTION 'already collected'; END IF;
    SELECT * INTO v_info FROM public.farm_crop_info(v_crop.crop_code);
    IF floor(extract(epoch FROM (now() - v_crop.planted_at)) / 86400) < v_info.grow_days THEN
        RAISE EXCEPTION 'not ripe yet';
    END IF;
    v_yield := v_info.yield_min + (public.farm_hash32(v_crop.crop_code || ':' || v_crop.id::text || ':yield')
               % (v_info.yield_max - v_info.yield_min + 1));
    UPDATE public.farm_crops SET harvested_at = now() WHERE id = v_crop.id;
    FOR i IN 1 .. v_yield LOOP
        v_id := gen_random_uuid();
        v_price := v_info.sell_min + (public.farm_hash32(v_crop.crop_code || ':' || v_id::text || ':sell')
                   % (v_info.sell_max - v_info.sell_min + 1));
        INSERT INTO public.farm_harvest_items(id, user_id, crop_code, source_crop_id, sell_price)
        VALUES (v_id, v_user, v_crop.crop_code, v_crop.id, v_price);
        v_ids := v_ids || v_id;
        v_items := v_items || jsonb_build_object('id', v_id, 'crop_code', v_crop.crop_code, 'sell_price', v_price);
    END LOOP;
    RETURN jsonb_build_object('crop_id', v_crop.id, 'crop_code', v_crop.crop_code,
                              'yield', v_yield, 'item_ids', to_jsonb(v_ids), 'items', v_items);
END $$;

-- Sell 1-50 tray items in one cargo-plane trip. Owning a cargo plane makes
-- the trip free; renting costs half the gross (rounded down). FOR UPDATE +
-- status check make double-selling impossible.
CREATE OR REPLACE FUNCTION public.farm_sell_harvest(ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_user uuid := auth.uid();
    v_count integer; v_gross integer; v_owned boolean; v_rent integer; v_sale public.farm_sales%ROWTYPE;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('farm:' || v_user::text));
    SELECT count(DISTINCT x) INTO v_count FROM unnest(ids) AS x;
    IF v_count IS NULL OR v_count < 1 OR v_count > 50 THEN
        RAISE EXCEPTION 'choose between 1 and 50 things to sell';
    END IF;
    PERFORM 1 FROM public.farm_harvest_items
        WHERE id = ANY(ids) AND user_id = v_user AND status = 'tray' FOR UPDATE;
    SELECT count(*), COALESCE(sum(sell_price), 0) INTO v_count, v_gross
        FROM public.farm_harvest_items
        WHERE id = ANY(ids) AND user_id = v_user AND status = 'tray';
    IF v_count <> (SELECT count(DISTINCT x) FROM unnest(ids) AS x) THEN
        RAISE EXCEPTION 'some of those were already sold';
    END IF;
    v_owned := EXISTS (SELECT 1 FROM public.garden_items WHERE user_id = v_user AND item_code = 'cargoplane');
    v_rent := CASE WHEN v_owned THEN 0 ELSE v_gross / 2 END;
    INSERT INTO public.farm_sales(user_id, gross, rent, net, plane_owned, item_count)
    VALUES (v_user, v_gross, v_rent, v_gross - v_rent, v_owned, v_count) RETURNING * INTO v_sale;
    UPDATE public.farm_harvest_items SET status = 'sold', sale_id = v_sale.id, sold_at = now()
        WHERE id = ANY(ids) AND user_id = v_user AND status = 'tray';
    RETURN to_jsonb(v_sale) || jsonb_build_object('item_ids', to_jsonb(ids));
END $$;

REVOKE ALL ON FUNCTION public.farm_crop_info(text), public.farm_hash32(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.farm_plant_crop(uuid, integer, integer),
    public.farm_collect_crop(uuid), public.farm_sell_harvest(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farm_plant_crop(uuid, integer, integer),
    public.farm_collect_crop(uuid), public.farm_sell_harvest(uuid[]) TO authenticated;

-- ============================================================================
-- 12. Fishing: ocean nets, catch sorting, fines and catch sales; seaplane
-- needs no schema (it is scene-only, from ocean tiles in garden_items).
-- (Same DDL as sql/tmp_fishing.sql, kept in sync by tests.)
-- Coins stay derived: a cast writes a fishing_casts ledger row (cost 50,
-- plus a 200-per-undersized-crab fine recorded at sorting time) and a sale
-- writes a fishing_sales ledger row whose net joins derived earned coins.
-- Generation, keeping and selling run only through the RPCs below.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.fishing_casts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    col integer NOT NULL,
    grid_row integer NOT NULL,
    cost integer NOT NULL DEFAULT 50 CHECK (cost = 50),
    fine integer NOT NULL DEFAULT 0 CHECK (fine >= 0),
    status text NOT NULL DEFAULT 'sorting' CHECK (status IN ('sorting', 'kept')),
    created_at timestamptz NOT NULL DEFAULT now(),
    sorted_at timestamptz
);
CREATE INDEX IF NOT EXISTS fishing_casts_user_idx ON public.fishing_casts(user_id);

CREATE TABLE IF NOT EXISTS public.fishing_sales (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    gross integer NOT NULL CHECK (gross >= 0),
    rent integer NOT NULL CHECK (rent >= 0 AND rent <= gross),
    net integer NOT NULL CHECK (net = gross - rent),
    plane_owned boolean NOT NULL DEFAULT false,
    item_count integer NOT NULL CHECK (item_count >= 1 AND item_count <= 50),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fishing_sales_user_idx ON public.fishing_sales(user_id);

CREATE TABLE IF NOT EXISTS public.fishing_catch_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    cast_id uuid NOT NULL REFERENCES public.fishing_casts(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('fish', 'crab')),
    species_code text NOT NULL,
    species_name text NOT NULL,
    size_cm integer,
    size_mm integer,
    size_class text NOT NULL,
    sell_price integer NOT NULL CHECK (sell_price >= 0),
    status text NOT NULL DEFAULT 'sorting' CHECK (status IN ('sorting', 'tray', 'thrown', 'sold')),
    sale_id uuid REFERENCES public.fishing_sales(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    sold_at timestamptz
);
CREATE INDEX IF NOT EXISTS fishing_catch_user_idx ON public.fishing_catch_items(user_id, status);

ALTER TABLE public.fishing_casts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fishing_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fishing_catch_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fishing_casts, public.fishing_sales, public.fishing_catch_items FROM PUBLIC, anon;
GRANT SELECT ON public.fishing_casts, public.fishing_sales, public.fishing_catch_items TO authenticated;

-- All fishing tables are private: owner + parent reads only, and no client
-- writes at all; the RPCs own every change.
DROP POLICY IF EXISTS "fishing_casts_select" ON public.fishing_casts;
CREATE POLICY "fishing_casts_select" ON public.fishing_casts FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_parent());
DROP POLICY IF EXISTS "fishing_sales_select" ON public.fishing_sales;
CREATE POLICY "fishing_sales_select" ON public.fishing_sales FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_parent());
DROP POLICY IF EXISTS "fishing_catch_select" ON public.fishing_catch_items;
CREATE POLICY "fishing_catch_select" ON public.fishing_catch_items FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_parent());

-- Species catalog, mirroring js/lib/fishing.js exactly (tests assert this).
-- Fish sizes are total length cm; crab sizes are carapace width mm.
DROP FUNCTION IF EXISTS public.fishing_species_info(text);
CREATE OR REPLACE FUNCTION public.fishing_species_info(p_kind text)
RETURNS TABLE(code text, name text, kind text, min_size integer, max_size integer, ord integer)
LANGUAGE sql IMMUTABLE AS $$
    SELECT * FROM (VALUES
        ('copper_rockfish','Copper Rockfish','fish',25,66,0),
        ('lingcod','Lingcod','fish',40,152,1),
        ('chinook_salmon','Chinook Salmon','fish',60,147,2),
        ('coho_salmon','Coho Salmon','fish',45,98,3),
        ('pink_salmon','Pink Salmon','fish',40,76,4),
        ('pacific_halibut','Pacific Halibut','fish',60,240,5),
        ('kelp_greenling','Kelp Greenling','fish',25,53,6),
        ('pile_perch','Pile Perch','fish',20,44,7),
        ('starry_flounder','Starry Flounder','fish',30,91,8),
        ('cabezon','Cabezon','fish',30,99,9),
        ('pacific_cod','Pacific Cod','fish',40,119,10),
        ('spiny_dogfish','Spiny Dogfish','fish',60,160,11),
        ('red_rock_crab','Red Rock Crab','crab',80,200,0),
        ('dungeness_crab','Dungeness Crab','crab',90,230,1),
        ('graceful_crab','Graceful Crab','crab',60,115,2)
    ) AS t(code, name, kind, min_size, max_size, ord)
    WHERE t.kind = p_kind;
$$;

-- Fish price bands (spec): small 10-20, medium 20-30, large 30-50,
-- extra-large 50..1000 scaling with closeness to the species maximum.
CREATE OR REPLACE FUNCTION public.fishing_fish_price(p_class text, p_frac numeric, p_key text)
RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
    IF p_class = 'small' THEN RETURN 10 + (public.farm_hash32(p_key || ':price') % 11); END IF;
    IF p_class = 'medium' THEN RETURN 20 + (public.farm_hash32(p_key || ':price') % 11); END IF;
    IF p_class = 'large' THEN RETURN 30 + (public.farm_hash32(p_key || ':price') % 21); END IF;
    RETURN 50 + floor(950 * power(least(1, greatest(0, (p_frac - 0.85) / 0.15)), 2))::integer;
END $$;

-- Crab price by carapace mm (spec): under 115 cannot be sold (0),
-- 115-130 -> 10-30, 131-160 -> 30-60, 161+ -> 50..1000 at species max.
CREATE OR REPLACE FUNCTION public.fishing_crab_price(p_mm integer, p_max integer, p_key text)
RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
    IF p_mm < 115 THEN RETURN 0; END IF;
    IF p_mm <= 130 THEN RETURN 10 + (public.farm_hash32(p_key || ':price') % 21); END IF;
    IF p_mm <= 160 THEN RETURN 30 + (public.farm_hash32(p_key || ':price') % 31); END IF;
    IF p_max <= 161 THEN RETURN 1000; END IF;
    RETURN 50 + floor(950 * power(least(1, (p_mm - 161)::numeric / (p_max - 161)), 2))::integer;
END $$;

-- Cast a net onto an ocean block: costs 50 coins (ledger row), generates
-- 1-5 animals server-side with the spec probabilities (fish class rolls
-- 50/25/23/2, crab band rolls 25/50/23/2, 35% crab / 65% fish), each sized
-- inside its species' realistic range. The net cell must be an ocean tile
-- the player placed (garden_items item_code 'ocean').
CREATE OR REPLACE FUNCTION public.fishing_cast(p_col integer, p_grid_row integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_user uuid := auth.uid();
    v_cast_id uuid := gen_random_uuid();
    v_key text; v_count integer; i integer;
    v_kind text; v_sp record; v_roll integer; v_class text;
    v_frac numeric; v_sub numeric; v_size integer; v_lo integer; v_hi integer; v_price integer;
    v_items jsonb := '[]'::jsonb; v_id uuid;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('fishing:' || v_user::text));
    -- Daily fishing limit (see fishing_time / fishing_heartbeat below):
    -- the learner's configured fishing_daily_minutes (default 5;
    -- 0 = no limit). Once today's seconds are used, no new cast goes out.
    IF EXISTS (SELECT 1 FROM public.fishing_time ft
               WHERE ft.user_id = v_user
                 AND ft.play_date = (now() AT TIME ZONE 'America/Vancouver')::date
                 AND ft.seconds_used >= (SELECT COALESCE((SELECT fishing_daily_minutes FROM public.learner_settings WHERE user_id = v_user), 5) * 60)
                 AND (SELECT COALESCE((SELECT fishing_daily_minutes FROM public.learner_settings WHERE user_id = v_user), 5)) > 0) THEN
        RAISE EXCEPTION 'Your fishing time for today is up — fishing opens again tomorrow, after your missions.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.garden_items gi
                   WHERE gi.user_id = v_user AND gi.item_code = 'ocean'
                     AND gi.col = p_col AND gi.grid_row = p_grid_row) THEN
        RAISE EXCEPTION 'put the net on an ocean block';
    END IF;
    INSERT INTO public.fishing_casts(id, user_id, col, grid_row, cost)
    VALUES (v_cast_id, v_user, p_col, p_grid_row, 50);
    v_key := v_cast_id::text;
    v_count := 1 + (public.farm_hash32(v_key || ':count') % 5);
    FOR i IN 0 .. v_count - 1 LOOP
        v_kind := CASE WHEN (public.farm_hash32(v_key || ':' || i || ':kind') % 100) < 35 THEN 'crab' ELSE 'fish' END;
        v_roll := public.farm_hash32(v_key || ':' || i || ':class') % 100;
        IF v_kind = 'crab' THEN
            -- Band first, then a species that can reach it (mirrors JS).
            IF v_roll < 25 THEN v_lo := 0; v_hi := 114;
            ELSIF v_roll < 75 THEN v_lo := 115; v_hi := 130;
            ELSIF v_roll < 98 THEN v_lo := 131; v_hi := 160;
            ELSE v_lo := 161; v_hi := 100000;
            END IF;
            SELECT * INTO v_sp FROM public.fishing_species_info('crab') sp
                WHERE sp.max_size >= v_lo AND sp.min_size <= v_hi
                ORDER BY ord OFFSET (public.farm_hash32(v_key || ':' || i || ':species')
                    % (SELECT count(*) FROM public.fishing_species_info('crab') sp2
                       WHERE sp2.max_size >= v_lo AND sp2.min_size <= v_hi)) LIMIT 1;
        ELSE
            SELECT * INTO v_sp FROM public.fishing_species_info(v_kind)
                ORDER BY ord OFFSET (public.farm_hash32(v_key || ':' || i || ':species')
                    % (SELECT count(*) FROM public.fishing_species_info(v_kind))) LIMIT 1;
        END IF;
        IF v_kind = 'fish' THEN
            IF v_roll < 50 THEN v_class := 'small'; v_frac := 0 + (public.farm_hash32(v_key || ':' || i || ':size') % 1000) / 1000.0 * 0.35;
            ELSIF v_roll < 75 THEN v_class := 'medium'; v_frac := 0.35 + (public.farm_hash32(v_key || ':' || i || ':size') % 1000) / 1000.0 * 0.25;
            ELSIF v_roll < 98 THEN v_class := 'large'; v_frac := 0.6 + (public.farm_hash32(v_key || ':' || i || ':size') % 1000) / 1000.0 * 0.25;
            ELSE v_class := 'extra-large'; v_frac := 0.85 + (public.farm_hash32(v_key || ':' || i || ':size') % 1000) / 1000.0 * 0.15;
            END IF;
            v_size := round(v_sp.min_size + v_frac * (v_sp.max_size - v_sp.min_size))::integer;
            v_price := public.fishing_fish_price(v_class, v_frac, v_key || ':' || i);
            v_id := gen_random_uuid();
            INSERT INTO public.fishing_catch_items(id, user_id, cast_id, kind, species_code, species_name, size_cm, size_class, sell_price)
            VALUES (v_id, v_user, v_cast_id, 'fish', v_sp.code, v_sp.name, v_size, v_class, v_price);
            v_items := v_items || jsonb_build_object('id', v_id, 'kind', 'fish', 'species_code', v_sp.code,
                'species_name', v_sp.name, 'size_cm', v_size, 'size_mm', null, 'size_class', v_class, 'sell_price', v_price);
        ELSE
            v_lo := greatest(v_lo, v_sp.min_size); v_hi := least(v_hi, v_sp.max_size);
            IF v_hi < v_lo THEN v_size := v_sp.max_size;
            ELSE v_size := v_lo + (public.farm_hash32(v_key || ':' || i || ':size') % (v_hi - v_lo + 1));
            END IF;
            v_class := CASE WHEN v_size < 115 THEN 'undersized' WHEN v_size <= 130 THEN 'small'
                            WHEN v_size <= 160 THEN 'medium' ELSE 'large' END;
            v_price := public.fishing_crab_price(v_size, v_sp.max_size, v_key || ':' || i);
            v_id := gen_random_uuid();
            INSERT INTO public.fishing_catch_items(id, user_id, cast_id, kind, species_code, species_name, size_mm, size_class, sell_price)
            VALUES (v_id, v_user, v_cast_id, 'crab', v_sp.code, v_sp.name, v_size, v_class, v_price);
            v_items := v_items || jsonb_build_object('id', v_id, 'kind', 'crab', 'species_code', v_sp.code,
                'species_name', v_sp.name, 'size_cm', null, 'size_mm', v_size, 'size_class', v_class, 'sell_price', v_price);
        END IF;
    END LOOP;
    RETURN jsonb_build_object('cast_id', v_cast_id, 'cost', 50, 'items', v_items);
END $$;

-- Finish sorting one cast: the listed animals go into the tray, every
-- other animal from that cast is thrown back. Each undersized crab that
-- goes into the tray records a 200-coin fine on the cast ledger row.
CREATE OR REPLACE FUNCTION public.fishing_keep_catch(p_cast_id uuid, keep_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_user uuid := auth.uid();
    v_cast public.fishing_casts%ROWTYPE;
    v_fine integer; v_kept integer;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('fishing:' || v_user::text));
    SELECT * INTO v_cast FROM public.fishing_casts
        WHERE id = p_cast_id AND user_id = v_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'that net is not yours'; END IF;
    IF v_cast.status <> 'sorting' THEN RAISE EXCEPTION 'that catch was already sorted'; END IF;
    UPDATE public.fishing_catch_items SET status = 'thrown'
        WHERE cast_id = p_cast_id AND user_id = v_user AND status = 'sorting'
          AND NOT (id = ANY(COALESCE(keep_ids, '{}'::uuid[])));
    UPDATE public.fishing_catch_items SET status = 'tray'
        WHERE cast_id = p_cast_id AND user_id = v_user AND status = 'sorting'
          AND id = ANY(COALESCE(keep_ids, '{}'::uuid[]));
    GET DIAGNOSTICS v_kept = ROW_COUNT;
    SELECT count(*) * 200 INTO v_fine FROM public.fishing_catch_items
        WHERE cast_id = p_cast_id AND user_id = v_user AND status = 'tray'
          AND kind = 'crab' AND size_mm < 115;
    UPDATE public.fishing_casts SET status = 'kept', fine = v_fine, sorted_at = now()
        WHERE id = p_cast_id;
    RETURN jsonb_build_object('cast_id', p_cast_id, 'kept', v_kept, 'fine', v_fine);
END $$;

-- Sell 1-50 tray catch in one cargo-plane trip, exactly like farm sales:
-- renting costs half the gross (rounded down); an owned plane flies free.
CREATE OR REPLACE FUNCTION public.fishing_sell_catch(ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_user uuid := auth.uid();
    v_count integer; v_gross integer; v_owned boolean; v_rent integer; v_sale public.fishing_sales%ROWTYPE;
BEGIN
    IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('fishing:' || v_user::text));
    SELECT count(DISTINCT x) INTO v_count FROM unnest(ids) AS x;
    IF v_count IS NULL OR v_count < 1 OR v_count > 50 THEN
        RAISE EXCEPTION 'choose between 1 and 50 things to sell';
    END IF;
    PERFORM 1 FROM public.fishing_catch_items
        WHERE id = ANY(ids) AND user_id = v_user AND status = 'tray' FOR UPDATE;
    SELECT count(*), COALESCE(sum(sell_price), 0) INTO v_count, v_gross
        FROM public.fishing_catch_items
        WHERE id = ANY(ids) AND user_id = v_user AND status = 'tray';
    IF v_count <> (SELECT count(DISTINCT x) FROM unnest(ids) AS x) THEN
        RAISE EXCEPTION 'some of those were already sold';
    END IF;
    v_owned := EXISTS (SELECT 1 FROM public.garden_items WHERE user_id = v_user AND item_code = 'cargoplane');
    v_rent := CASE WHEN v_owned THEN 0 ELSE v_gross / 2 END;
    INSERT INTO public.fishing_sales(user_id, gross, rent, net, plane_owned, item_count)
    VALUES (v_user, v_gross, v_rent, v_gross - v_rent, v_owned, v_count) RETURNING * INTO v_sale;
    UPDATE public.fishing_catch_items SET status = 'sold', sale_id = v_sale.id, sold_at = now()
        WHERE id = ANY(ids) AND user_id = v_user AND status = 'tray';
    RETURN to_jsonb(v_sale) || jsonb_build_object('item_ids', to_jsonb(ids));
END $$;

REVOKE ALL ON FUNCTION public.fishing_species_info(text), public.fishing_fish_price(text, numeric, text),
    public.fishing_crab_price(integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fishing_cast(integer, integer),
    public.fishing_keep_catch(uuid, uuid[]), public.fishing_sell_catch(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fishing_cast(integer, integer),
    public.fishing_keep_catch(uuid, uuid[]), public.fishing_sell_catch(uuid[]) TO authenticated;

-- ── Fishing daily time limit: configurable, only after all missions ──
-- (Same DDL as sql/tmp_daily_limits.sql.) Fishing is a reward activity:
-- the garden page unlocks it only when every daily mission is done
-- (client-checked, like Tiny Lander's unlock), and this table + RPC cap
-- the actual fishing at the learner's fishing_daily_minutes per day
-- (default 5; 0 = no limit). The date is computed
-- server-side in America/Vancouver — the client never supplies it — and
-- time accrues only while the client heartbeats with p_playing = true
-- (the fishing panel is open), at most +15 seconds per call. A final
-- p_playing = false heartbeat banks the last seconds and clears the
-- accrual anchor so closed-panel time is never charged. fishing_cast
-- (above) refuses a new cast once the day's fishing seconds are used up.
CREATE TABLE IF NOT EXISTS public.fishing_time (
    user_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    play_date date DEFAULT NULL,
    seconds_used int NOT NULL DEFAULT 0 CHECK (seconds_used BETWEEN 0 AND 86400),
    last_heartbeat_at timestamptz DEFAULT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.fishing_time ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fishing_time_select_own" ON public.fishing_time;
CREATE POLICY "fishing_time_select_own"
  ON public.fishing_time FOR SELECT
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "fishing_time_parent_select_learners" ON public.fishing_time;
CREATE POLICY "fishing_time_parent_select_learners"
  ON public.fishing_time FOR SELECT
  USING (
    public.is_parent()
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = user_id AND role = 'learner')
  );

-- No direct INSERT / UPDATE / DELETE policies: all writes go through the
-- SECURITY DEFINER heartbeat below so the timer cannot be forged.

CREATE OR REPLACE FUNCTION public.fishing_heartbeat(p_playing boolean)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_now     timestamptz := now();
  v_date    date := (now() AT TIME ZONE 'America/Vancouver')::date;
  v_row     record;
  v_elapsed int;
  v_used    int;
  v_next_hb timestamptz;
  v_limit   int;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'learner'
  ) THEN
    RAISE EXCEPTION 'Only authenticated learners can fish';
  END IF;

  -- Daily limit from the learner's settings (fishing_daily_minutes,
  -- default 5; 0 = no limit, represented as a full day).
  v_limit := COALESCE((SELECT fishing_daily_minutes FROM public.learner_settings WHERE user_id = v_uid), 5) * 60;
  IF v_limit = 0 THEN v_limit := 86400; END IF;

  INSERT INTO public.fishing_time (user_id, play_date, seconds_used, last_heartbeat_at, updated_at)
  VALUES (v_uid, v_date, 0, CASE WHEN p_playing THEN v_now ELSE NULL END, v_now)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT play_date, seconds_used, last_heartbeat_at
  INTO v_row
  FROM public.fishing_time
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_row.play_date IS DISTINCT FROM v_date THEN
    v_used := 0;
    v_next_hb := CASE WHEN p_playing THEN v_now ELSE NULL END;
  ELSE
    v_elapsed := CASE
      WHEN v_row.last_heartbeat_at IS NULL THEN 0
      ELSE GREATEST(0, LEAST(15, FLOOR(EXTRACT(EPOCH FROM (v_now - v_row.last_heartbeat_at)))::int))
    END;
    v_used := LEAST(v_limit, COALESCE(v_row.seconds_used, 0) + v_elapsed);
    v_next_hb := CASE
      WHEN NOT p_playing THEN NULL
      WHEN v_row.last_heartbeat_at IS NULL OR v_elapsed >= 15 THEN v_now
      ELSE v_row.last_heartbeat_at + make_interval(secs => v_elapsed)
    END;
  END IF;

  UPDATE public.fishing_time
  SET play_date = v_date,
      seconds_used = v_used,
      last_heartbeat_at = v_next_hb,
      updated_at = v_now
  WHERE user_id = v_uid;

  RETURN GREATEST(0, v_limit - v_used);
END;
$$;

REVOKE ALL ON FUNCTION public.fishing_heartbeat(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fishing_heartbeat(boolean) TO authenticated;

-- ── Garden daily time limit: configurable, only after all missions ──
-- (Same DDL as sql/tmp_daily_limits.sql.) The garden itself is also a
-- reward activity: the garden page opens only when every daily mission
-- is done (client-checked, like Tiny Lander's unlock), and this table +
-- RPC cap time in the garden at the learner's garden_daily_minutes per
-- day (default 10; 0 = no limit). The date is computed
-- server-side in America/Vancouver — the client never supplies it — and
-- time accrues only while the client heartbeats with p_playing = true
-- (the garden page is open and visible), at most +15 seconds per call.
-- A final p_playing = false heartbeat banks the last seconds and clears
-- the accrual anchor so time away from the garden is never charged.
CREATE TABLE IF NOT EXISTS public.garden_time (
    user_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    play_date date DEFAULT NULL,
    seconds_used int NOT NULL DEFAULT 0 CHECK (seconds_used BETWEEN 0 AND 86400),
    last_heartbeat_at timestamptz DEFAULT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.garden_time ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "garden_time_select_own" ON public.garden_time;
CREATE POLICY "garden_time_select_own"
  ON public.garden_time FOR SELECT
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "garden_time_parent_select_learners" ON public.garden_time;
CREATE POLICY "garden_time_parent_select_learners"
  ON public.garden_time FOR SELECT
  USING (
    public.is_parent()
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = user_id AND role = 'learner')
  );

-- No direct INSERT / UPDATE / DELETE policies: all writes go through the
-- SECURITY DEFINER heartbeat below so the timer cannot be forged.

CREATE OR REPLACE FUNCTION public.garden_heartbeat(p_playing boolean)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_now     timestamptz := now();
  v_date    date := (now() AT TIME ZONE 'America/Vancouver')::date;
  v_row     record;
  v_elapsed int;
  v_used    int;
  v_next_hb timestamptz;
  v_limit   int;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'learner'
  ) THEN
    RAISE EXCEPTION 'Only authenticated learners can use the garden';
  END IF;

  -- Daily limit from the learner's settings (garden_daily_minutes,
  -- default 5; 0 = no limit, represented as a full day).
  v_limit := COALESCE((SELECT garden_daily_minutes FROM public.learner_settings WHERE user_id = v_uid), 10) * 60;
  IF v_limit = 0 THEN v_limit := 86400; END IF;

  INSERT INTO public.garden_time (user_id, play_date, seconds_used, last_heartbeat_at, updated_at)
  VALUES (v_uid, v_date, 0, CASE WHEN p_playing THEN v_now ELSE NULL END, v_now)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT play_date, seconds_used, last_heartbeat_at
  INTO v_row
  FROM public.garden_time
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_row.play_date IS DISTINCT FROM v_date THEN
    v_used := 0;
    v_next_hb := CASE WHEN p_playing THEN v_now ELSE NULL END;
  ELSE
    v_elapsed := CASE
      WHEN v_row.last_heartbeat_at IS NULL THEN 0
      ELSE GREATEST(0, LEAST(15, FLOOR(EXTRACT(EPOCH FROM (v_now - v_row.last_heartbeat_at)))::int))
    END;
    v_used := LEAST(v_limit, COALESCE(v_row.seconds_used, 0) + v_elapsed);
    v_next_hb := CASE
      WHEN NOT p_playing THEN NULL
      WHEN v_row.last_heartbeat_at IS NULL OR v_elapsed >= 15 THEN v_now
      ELSE v_row.last_heartbeat_at + make_interval(secs => v_elapsed)
    END;
  END IF;

  UPDATE public.garden_time
  SET play_date = v_date,
      seconds_used = v_used,
      last_heartbeat_at = v_next_hb,
      updated_at = v_now
  WHERE user_id = v_uid;

  RETURN GREATEST(0, v_limit - v_used);
END;
$$;

REVOKE ALL ON FUNCTION public.garden_heartbeat(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.garden_heartbeat(boolean) TO authenticated;
