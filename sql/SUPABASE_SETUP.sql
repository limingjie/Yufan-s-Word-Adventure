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
  updated_at                timestamptz DEFAULT now(),
  updated_by                uuid REFERENCES profiles(id) ON DELETE SET NULL
);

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
  play_seconds_used int NOT NULL DEFAULT 0 CHECK (play_seconds_used BETWEEN 0 AND 600),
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
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'learner'
  ) THEN
    RAISE EXCEPTION 'Only authenticated learners can play Tiny Lander';
  END IF;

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
    v_used := LEAST(600, COALESCE(v_row.play_seconds_used, 0) + v_elapsed);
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

  RETURN GREATEST(0, 600 - v_used);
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
