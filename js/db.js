/**
 * Database Query Module
 * All database operations for words, reviews, tests, achievements, leaderboards
 */

import { supabase } from "./supabase.js";
import { getCurrentUser } from "./auth.js";
import { nextLevel, nextReviewDate, intervalDays, selectReviewQueue, sortPrioritizedWords } from "./lib/srs.js?v=p0"; // cache-bust: new exports selectReviewQueue/sortPrioritizedWords
import { computeSunlight } from "./lib/growth.js";
import { computeCoins, itemCost, isOneOffItem } from "./lib/coins.js";
import { CAST_COST, FISHING_DAILY_SECONDS } from "./lib/fishing.js";
import { computeBonusEarning, BONUS_EFFECTIVE_DATE } from "./lib/bonus.js";
import { firstAttemptRetention, weeklyRetention, retentionWindowStart } from "./lib/questions.js";
import { cleanExample, sanitizeChinese } from "./lib/sense.js";
import {
    DEFAULT_LEARNER_SETTINGS,
    normalizeLearnerSettings,
    missionThreshold,
    dynamicTargets,
    dailyLimitSeconds,
} from "./lib/missions.js";

function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Page through ALL matching rows. Supabase/PostgREST caps a single
 * response at 1000 rows by default, so an unpaginated select silently
 * truncates big learners (e.g. the contribution calendar only ever saw
 * the newest ~1000 words via idx_words_user_id_created DESC, hiding
 * earlier months). Callers MUST add a stable .order(...) (timestamp +
 * id tiebreak) so pages cannot overlap or skip rows.
 */
export async function fetchAllRows(queryBuilder, pageSize = 1000) {
    const rows = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await queryBuilder.range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
    }
    return rows;
}

async function getTestCountsForUser(userId) {
    const [takenRes, correctRes] = await Promise.all([
        supabase.from("test_results").select("id", { count: "exact", head: true }).eq("user_id", userId),
        supabase
            .from("test_results")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId)
            .eq("correct", true),
    ]);
    if (takenRes.error) throw takenRes.error;
    if (correctRes.error) throw correctRes.error;
    return {
        testsTaken: takenRes.count || 0,
        testsCorrect: correctRes.count || 0,
    };
}

const LEARNER_SETTINGS_COLUMNS =
    "user_id, daily_new_words_target, daily_older_words_target, mission_pass_pct, game_daily_minutes, fishing_daily_minutes, garden_daily_minutes, updated_at, updated_by";

function settingsToRow(settings) {
    const fields = [
        ["dailyNewWords", "daily_new_words_target", 1, 50],
        ["dailyOlderWords", "daily_older_words_target", 0, 60],
        ["missionPassPct", "mission_pass_pct", 50, 100],
        ["gameDailyMinutes", "game_daily_minutes", 0, 120],
        ["fishingDailyMinutes", "fishing_daily_minutes", 0, 60],
        ["gardenDailyMinutes", "garden_daily_minutes", 0, 240],
    ];
    const row = {};
    for (const [key, column, min, max] of fields) {
        const value = settings?.[key];
        if (!Number.isInteger(value) || value < min || value > max) {
            throw new RangeError(`${key} must be an integer from ${min} to ${max}.`);
        }
        row[column] = value;
    }
    return row;
}

/** Return one learner's settings, defaulting when no row/table is available. */
export async function getLearnerSettings(userId) {
    if (!userId) {
        const user = await getCurrentUser();
        userId = user?.id;
    }
    if (!userId) return { ...DEFAULT_LEARNER_SETTINGS };

    const { data, error } = await supabase
        .from("learner_settings")
        .select(LEARNER_SETTINGS_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
    if (error) {
        console.error("Could not read learner settings; using defaults:", error);
        return { ...DEFAULT_LEARNER_SETTINGS };
    }
    return normalizeLearnerSettings(data);
}

/**
 * Fetch all requested settings in one query for the parent dashboard.
 * Each value carries a `source` so the dashboard can tell a saved row from
 * silently-applied defaults: 'saved' | 'default-no-row' | 'default-error'.
 * Only 'default-no-row' means the parent has never saved goals for that
 * learner; on a read error we cannot claim that, hence 'default-error'.
 */
export async function getLearnerSettingsMap(userIds) {
    const ids = [...new Set(userIds || [])];
    const settingsById = new Map(
        ids.map((id) => [id, { ...DEFAULT_LEARNER_SETTINGS, source: "default-no-row" }]),
    );
    if (!ids.length) return settingsById;

    const { data, error } = await supabase
        .from("learner_settings")
        .select(LEARNER_SETTINGS_COLUMNS)
        .in("user_id", ids);
    if (error) {
        console.error("Could not read learner settings; using defaults:", error);
        for (const id of ids) settingsById.set(id, { ...DEFAULT_LEARNER_SETTINGS, source: "default-error" });
        return settingsById;
    }
    for (const row of data || []) {
        settingsById.set(row.user_id, { ...normalizeLearnerSettings(row), source: "saved" });
    }
    return settingsById;
}

/**
 * Bonus-word earning for a learner, derived from history (bonus.js).
 * Only rows from around the effective date are fetched; the pure
 * calculator applies the exact local-date cutoff. Settings RLS means a
 * learner reading another learner falls back to the default target —
 * parent and own views are exact.
 */
export async function getBonusEarningForUser(userId, settings) {
    const empty = computeBonusEarning({ dailyNewWords: settings?.dailyNewWords });
    if (!userId) return empty;
    try {
        const since = new Date(BONUS_EFFECTIVE_DATE + "T12:00:00");
        since.setDate(since.getDate() - 2); // timezone slack; calculator filters exactly
        const sinceIso = since.toISOString();
        const [learnerSettings, words, tests] = await Promise.all([
            settings || getLearnerSettings(userId),
            fetchAllRows(supabase.from("words").select("id, created_at, deleted_at")
                .eq("user_id", userId).gte("created_at", sinceIso).order("created_at", { ascending: true })),
            fetchAllRows(supabase.from("test_results").select("word_id, test_type, correct, tested_at")
                .eq("user_id", userId).eq("correct", true).gte("tested_at", sinceIso)
                .order("tested_at", { ascending: true })),
        ]);
        return computeBonusEarning({ words, tests, dailyNewWords: learnerSettings.dailyNewWords });
    } catch (err) {
        console.error("Could not compute bonus earning; treating as none:", err);
        return empty;
    }
}

export async function getBonusEarning() {
    const user = await getCurrentUser();
    if (!user) return computeBonusEarning({});
    return getBonusEarningForUser(user.id);
}

/** Save settings as the authenticated parent; RLS independently enforces this. */
export async function saveLearnerSettings(userId, settings) {
    if (!userId) throw new Error("A learner is required.");
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated.");

    const row = {
        user_id: userId,
        ...settingsToRow(settings),
        updated_at: new Date().toISOString(),
        updated_by: user.id,
    };
    const { error } = await supabase.from("learner_settings").upsert(row, { onConflict: "user_id" });
    if (error) throw error;
}

// ============================================================================
// WORDS
// ============================================================================

/**
 * Add a new word
 */
export async function addWord(wordData) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data, error } = await supabase
        .from("words")
        .insert({
            user_id: user.id,
            word: wordData.word,
            ipa: wordData.ipa || null,
            part_of_speech: wordData.partOfSpeech || null,
            english_definition: wordData.englishDefinition || null,
            // Chinese-only + real-sentence example, enforced at save for
            // every caller (drawers, library, imports): garbage becomes
            // null rather than a stored spelling-quiz leak / junk clue.
            chinese_definition: sanitizeChinese(wordData.chineseDefinition, wordData.word),
            example_sentence: cleanExample(wordData.exampleSentence),
            category: wordData.category || "general",
            audio_url_uk: wordData.audioUrlUK || null,
            audio_url_us: wordData.audioUrlUS || null,
            word_forms: wordData.wordForms || null,
            synonyms: wordData.synonyms || null,
            antonyms: wordData.antonyms || null,
            quotes: wordData.quotes || null,
        })
        .select()
        .single();

    if (error) throw error;

    // Auto-create review schedule entry so the word is due immediately
    await supabase.from("review_schedule").insert({
        word_id: data.id,
        user_id: user.id,
        next_review_date: localYMD(new Date()),
        review_level: 0,
        interval_days: 1,
    });

    return data;
}

/**
 * Get all words for current user
 */
export async function getWords(options = {}) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    let query = supabase
        .from("words")
        .select("*")
        .eq("user_id", user.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });

    if (options.limit) {
        query = query.limit(options.limit);
        const { data, error } = await query;
        if (error) throw error;
        return data || [];
    }

    return fetchAllRows(query);
}

/**
 * Get all words with their current SRS review_level merged in.
 * Page through results so learners with >1000 words do not lose mastered rows
 * from the tail of the dataset.
 */
export async function getWordsWithSRS(userId) {
    if (!userId) {
        const user = await getCurrentUser();
        if (!user) throw new Error("Not authenticated");
        userId = user.id;
    }

    const wordsQuery = supabase
        .from("words")
        .select("*")
        .eq("user_id", userId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

    const scheduleQuery = supabase.from("review_schedule").select("word_id,review_level").eq("user_id", userId)
        .order("word_id", { ascending: true });

    const [wordsData, scheduleData] = await Promise.all([fetchAllRows(wordsQuery), fetchAllRows(scheduleQuery)]);

    const levelMap = new Map((scheduleData || []).map((s) => [s.word_id, s.review_level]));
    return (wordsData || []).map((w) => ({ ...w, review_level: levelMap.get(w.id) ?? 0 }));
}

/**
 * Get word by ID
 */
export async function getWord(wordId) {
    const { data, error } = await supabase.from("words").select("*").eq("id", wordId).single();

    if (error) throw error;
    return data;
}

/**
 * Update word
 */
export async function updateWord(wordId, updates) {
    const clean = { ...updates };
    if ("chinese_definition" in clean)
        clean.chinese_definition = sanitizeChinese(clean.chinese_definition, clean.word);
    if ("example_sentence" in clean)
        clean.example_sentence = cleanExample(clean.example_sentence);
    const { data, error } = await supabase.from("words").update(clean).eq("id", wordId).select().single();

    if (error) throw error;
    return data;
}

/**
 * Soft-delete a word (moves it to trash)
 */
export async function deleteWord(wordId) {
    const { error } = await supabase.from("words").update({ deleted_at: new Date().toISOString() }).eq("id", wordId);

    if (error) throw error;
    return true;
}

/**
 * Restore a soft-deleted word from trash
 */
export async function restoreWord(wordId) {
    const { error } = await supabase.from("words").update({ deleted_at: null }).eq("id", wordId);

    if (error) throw error;
    return true;
}

/**
 * Permanently delete a word (irreversible)
 */
export async function permanentlyDeleteWord(wordId) {
    const { error } = await supabase.from("words").delete().eq("id", wordId);

    if (error) throw error;
    return true;
}

/**
 * Get all trashed (soft-deleted) words for current user
 */
export async function getTrashedWords() {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data, error } = await supabase
        .from("words")
        .select("*")
        .eq("user_id", user.id)
        .not("deleted_at", "is", null)
        .order("deleted_at", { ascending: false });

    if (error) throw error;
    return data || [];
}

/**
 * Get words count for user (excludes trashed)
 */
export async function getWordsCount() {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { count, error } = await supabase
        .from("words")
        .select("id", { count: "exact" })
        .eq("user_id", user.id)
        .is("deleted_at", null);

    if (error) throw error;
    return count;
}

// ============================================================================
// REVIEW SCHEDULE
// ============================================================================

/**
 * Get words due for review today, ordered by review priority
 * (overdueDays x (1 + level/5), see js/lib/srs.js) so long-overdue
 * high-level words are not starved by a level-0 backlog.
 *
 * scope:
 *   'all'   — all due words, today's new words first, capped at 30 (default)
 *   'new'   — only words created today (uncapped, due date ignored so the
 *             mission stays retryable after a wrong answer)
 *   'curve' — only older due words (created before today), capped at the
 *             learner's older-word target
 */
export async function getWordsForReviewToday(scope = "all", olderTarget = DEFAULT_LEARNER_SETTINGS.dailyOlderWords) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const today = localYMD(new Date());

    let query = supabase
        .from("review_schedule")
        .select(
            `
      id,
      word_id,
      review_level,
      next_review_date,
      words!inner(*)
    `,
        )
        .eq("user_id", user.id);

    if (scope !== "new") query = query.lte("next_review_date", today);

    // Paginated: an unpaginated select silently truncates at PostgREST's
    // 1000-row cap. Stable order (due date + unique word_id) so pages
    // cannot overlap or skip; final queue order is selectReviewQueue's.
    const data = await fetchAllRows(
        query.order("next_review_date", { ascending: true }).order("word_id", { ascending: true }),
    );

    const active = (data || []).filter((row) => row.words?.deleted_at == null);
    return selectReviewQueue(active, { scope, today, olderTarget });
}

/**
 * Update review schedule after review
 */
export async function updateReviewSchedule(reviewId, updates) {
    const { data, error } = await supabase.from("review_schedule").update(updates).eq("id", reviewId).select().single();

    if (error) throw error;
    return data;
}

// ============================================================================
// TEST RESULTS
// ============================================================================

/**
 * Record test result
 */
export async function recordTestResult(wordId, testType, isCorrect, response = null) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data, error } = await supabase
        .from("test_results")
        .insert({
            user_id: user.id,
            word_id: wordId,
            test_type: testType,
            correct: isCorrect,
            response: response,
        })
        .select()
        .single();

    if (error) throw error;
    return data;
}

/**
 * Get test results for a word
 */
export async function getTestResults(wordId) {
    const { data, error } = await supabase
        .from("test_results")
        .select("*")
        .eq("word_id", wordId)
        .order("tested_at", { ascending: false });

    if (error) throw error;
    return data;
}

/**
 * Get user's accuracy percentage
 */
export async function getUserAccuracy() {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { testsTaken, testsCorrect } = await getTestCountsForUser(user.id);
    if (testsTaken === 0) return 0;
    return Math.round((testsCorrect / testsTaken) * 100);
}

// ============================================================================
// ACHIEVEMENTS
// ============================================================================

/**
 * Award achievement to user
 */
export async function awardAchievement(achievementCode) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data, error } = await supabase
        .from("achievements")
        .insert({
            user_id: user.id,
            achievement_code: achievementCode,
        })
        .select()
        .single();

    if (error && !error.message.includes("duplicate")) {
        throw error;
    }

    return data;
}

/**
 * Check if user has achievement
 */
export async function hasAchievement(achievementCode) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data, error } = await supabase
        .from("achievements")
        .select("id")
        .eq("user_id", user.id)
        .eq("achievement_code", achievementCode)
        .single();

    if (error?.code === "PGRST116") return false; // Not found
    if (error) throw error;

    return !!data;
}

/**
 * Get all user's achievements
 */
export async function getUserAchievements() {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data, error } = await supabase
        .from("achievements")
        .select("*")
        .eq("user_id", user.id)
        .order("earned_at", { ascending: false });

    if (error) throw error;
    return data || [];
}

// ============================================================================
// LEADERBOARDS & COMPETITION
// ============================================================================

/**
 * Get XP leaderboard (top learners by XP)
 */
export async function getXPLeaderboard(limit = 10) {
    const { data, error } = await supabase
        .from("leaderboard_snapshots")
        .select(
            `
      id,
      user_id,
      total_xp,
      current_level,
      profiles!inner(id, display_name, avatar_color)
    `,
        )
        .eq("profiles.is_public", true)
        .eq("profiles.role", "learner")
        .eq("snapshot_date", localYMD(new Date()))
        .order("total_xp", { ascending: false })
        .limit(limit);

    if (error) throw error;
    return data || [];
}

/**
 * Get mastered words leaderboard
 */
export async function getMasteredWordsLeaderboard(limit = 10) {
    const { data, error } = await supabase
        .from("leaderboard_snapshots")
        .select(
            `
      id,
      user_id,
      mastered_words_count,
      profiles!inner(id, display_name, avatar_color)
    `,
        )
        .eq("profiles.is_public", true)
        .eq("profiles.role", "learner")
        .eq("snapshot_date", localYMD(new Date()))
        .order("mastered_words_count", { ascending: false })
        .limit(limit);

    if (error) throw error;
    return data || [];
}

/**
 * Get streaks leaderboard
 */
export async function getStreaksLeaderboard(limit = 10) {
    const { data, error } = await supabase
        .from("leaderboard_snapshots")
        .select(
            `
      id,
      user_id,
      current_streak,
      profiles!inner(id, display_name, avatar_color)
    `,
        )
        .eq("profiles.is_public", true)
        .eq("profiles.role", "learner")
        .eq("snapshot_date", localYMD(new Date()))
        .order("current_streak", { ascending: false })
        .limit(limit);

    if (error) throw error;
    return data || [];
}

/**
 * Get learner profile
 */
export async function getLearnerProfile(learnerId) {
    const { data, error } = await supabase
        .from("profiles")
        .select(
            `
      *,
      achievements!inner(achievement_code)
    `,
        )
        .eq("id", learnerId)
        .eq("is_public", true)
        .eq("role", "learner")
        .single();

    if (error) throw error;
    return data;
}

/**
 * Get head-to-head comparison
 */
export async function comparelearners(learnerId1, learnerId2) {
    const today = localYMD(new Date());

    const { data, error } = await supabase
        .from("leaderboard_snapshots")
        .select(
            `
      user_id,
      total_xp,
      current_level,
      mastered_words_count,
      current_streak,
      accuracy_pct,
      profiles!inner(id, display_name, avatar_color)
    `,
        )
        .in("user_id", [learnerId1, learnerId2])
        .eq("snapshot_date", today);

    if (error) throw error;
    return data || [];
}

/**
 * Get all public learners
 */
export async function getPublicLearners() {
    const { data, error } = await supabase
        .from("profiles")
        .select(
            `
      id,
      display_name,
      avatar_color,
      role
    `,
        )
        .eq("is_public", true)
        .eq("role", "learner")
        .order("display_name");

    if (error) throw error;
    return data || [];
}

// ============================================================================
// STATS & CALCULATIONS
// ============================================================================

/**
 * Calculate user stats (for leaderboard cache)
 */
export async function calculateUserStats(userId) {
    try {
        // Words added
        const { count: wordsCount } = await supabase
            .from("words")
            .select("id", { count: "exact" })
            .eq("user_id", userId);

        const [{ testsTaken: testsCount, testsCorrect }, bonus] = await Promise.all([
            getTestCountsForUser(userId),
            getBonusEarningForUser(userId),
        ]);
        const accuracy = testsCount > 0 ? Math.round((testsCorrect / testsCount) * 100) : 0;

        const totalSun = computeSunlight({ wordsAdded: wordsCount || 0, testsTaken: testsCount, testsCorrect, bonusSun: bonus.extraSun });
        const level = Math.floor(totalSun / 100) + 1;

        return {
            wordsCount: wordsCount || 0,
            testsCount,
            testsCorrect,
            accuracy,
            totalSun,
            level,
        };
    } catch (err) {
        console.error("Error calculating stats:", err);
        return null;
    }
}

// ============================================================================
// XP & STREAK (current user)
// ============================================================================

export async function getUserSunlight() {
    const user = await getCurrentUser();
    if (!user) return { sun: 0, wordsAdded: 0, testsTaken: 0, testsCorrect: 0 };

    const [wordsResult, testCounts, bonus] = await Promise.all([
        supabase.from("words").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        getTestCountsForUser(user.id),
        getBonusEarningForUser(user.id),
    ]);

    const wordsAdded = wordsResult.count || 0;
    const { testsTaken, testsCorrect } = testCounts;
    const sun = computeSunlight({ wordsAdded, testsTaken, testsCorrect, bonusSun: bonus.extraSun });

    return { sun, wordsAdded, testsTaken, testsCorrect, bonus };
}

// ============================================================================
// COINS & GARDEN ITEMS
// ============================================================================
// Coins are the spendable currency. Like Sunlight, *earned* coins are derived
// from countable history (never stored as a running total); only purchases are
// stored (garden_items). balance = earned − Σ(item costs). No drift.
const GARDEN_ITEMS_PAGE_SIZE = 500;

async function getAllGardenItemRows(userId, columns) {
    const rows = [];
    for (let from = 0; ; from += GARDEN_ITEMS_PAGE_SIZE) {
        const { data, error } = await supabase
            .from("garden_items")
            .select(columns)
            .eq("user_id", userId)
            .order("id", { ascending: true })
            .range(from, from + GARDEN_ITEMS_PAGE_SIZE - 1);
        if (error) return { data: null, error };
        rows.push(...(data || []));
        if (!data || data.length < GARDEN_ITEMS_PAGE_SIZE) break;
    }
    return { data: rows, error: null };
}

export async function getBadgeCount() {
    const user = await getCurrentUser();
    if (!user) return 0;
    const { count } = await supabase
        .from("achievements")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id);
    return count || 0;
}

export async function getUserCoins() {
    const user = await getCurrentUser();
    if (!user) return { earned: 0, spent: 0, balance: 0 };

    const [wordsRes, testCounts, badgeRes, itemsRes, bonus, farmSalesNet, fishingSalesNet, fishingSpend] = await Promise.all([
        supabase.from("words").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        getTestCountsForUser(user.id),
        supabase.from("achievements").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        getAllGardenItemRows(user.id, "item_code, col, grid_row"),
        getBonusEarningForUser(user.id),
        getFarmSalesNetForUser(user.id),
        getFishingSalesNetForUser(user.id),
        getFishingSpendForUser(user.id),
    ]);

    const wordsAdded = wordsRes.count || 0;
    const { testsTaken, testsCorrect } = testCounts;
    const badgeCount = badgeRes.count || 0;
    const gardenRows = itemsRes.data || [];
    const parkingCells = new Set(
        gardenRows
            .filter((r) => r.item_code === "parking" && r.col != null && r.grid_row != null)
            .map((r) => `${r.col}:${r.grid_row}`),
    );
    const parkedCars = gardenRows
        .filter((r) => r.item_code === "car" && r.col != null && r.grid_row != null)
        .filter((r) => parkingCells.has(`${r.col}:${r.grid_row}`)).length;

    const earned = computeCoins({ wordsAdded, testsTaken, testsCorrect, badgeCount, parkedCars, bonusCoins: bonus.extraCoins + farmSalesNet + fishingSalesNet });
    const seenOneOff = new Set();
    const spent = (Array.isArray(itemsRes.data) ? itemsRes.data : []).reduce((s, r) => {
        if (isOneOffItem(r.item_code)) {
            if (seenOneOff.has(r.item_code)) return s;
            seenOneOff.add(r.item_code);
        }
        return s + itemCost(r.item_code);
    }, 0) + fishingSpend;
    return { earned, spent, balance: earned - spent, bonus, farmSalesNet, fishingSalesNet, fishingSpend };
}


// ── Farm (seeds, crops, harvest tray, cargo-plane sales) ────────────────────
// Tables/RPCs come from sql/tmp_farm_seeds_cargo.sql (merged into
// SUPABASE_SETUP.sql). Until that SQL runs, reads degrade to empty and the
// RPC wrappers throw a friendly "not available yet" error. Coins stay
// derived: a sale's net is income in the ledger (farm_sales), never a stored
// balance; planting/collecting/selling are server RPCs so a crop cannot be
// collected twice or an item sold twice.
const FARM_MISSING = /farm_|does not exist|schema cache|42P01|PGRST20/i;
function farmUnavailable(err) {
    return new Error("The farm is not available yet — ask a parent to run the farm setup (sql/tmp_farm_seeds_cargo.sql) first." + (err?.message ? "" : ""));
}

export async function getFarmSalesNetForUser(userId) {
    if (!userId) return 0;
    const { data, error } = await supabase.from("farm_sales").select("net").eq("user_id", userId);
    if (error) return 0; // table missing pre-SQL: no farm income yet
    return (data || []).reduce((sum, r) => sum + (r.net || 0), 0);
}

export async function getFarmCrops(userId) {
    if (!userId) {
        const user = await getCurrentUser();
        if (!user) return [];
        userId = user.id;
    }
    const { data, error } = await supabase
        .from("farm_crops")
        .select("id, user_id, purchase_id, crop_code, col, grid_row, planted_at, harvested_at, created_at")
        .eq("user_id", userId)
        .order("planted_at", { ascending: true });
    if (error) {
        if (FARM_MISSING.test(error.message || "")) return [];
        throw error;
    }
    return data || [];
}

// Tray (unsold) harvest items only, oldest first.
export async function getHarvestItems() {
    const user = await getCurrentUser();
    if (!user) return [];
    const { data, error } = await supabase
        .from("farm_harvest_items")
        .select("id, user_id, crop_code, source_crop_id, sell_price, status, created_at")
        .eq("user_id", user.id)
        .eq("status", "tray")
        .order("created_at", { ascending: true });
    if (error) {
        if (FARM_MISSING.test(error.message || "")) return [];
        throw error;
    }
    return data || [];
}

export async function plantFarmCrop(purchaseId, col, row) {
    const { data, error } = await supabase.rpc("farm_plant_crop", { purchase_id: purchaseId, col, grid_row: row });
    if (error) throw FARM_MISSING.test(error.message || "") ? farmUnavailable(error) : error;
    return data;
}

export async function collectFarmCrop(cropId) {
    const { data, error } = await supabase.rpc("farm_collect_crop", { crop_id: cropId });
    if (error) throw FARM_MISSING.test(error.message || "") ? farmUnavailable(error) : error;
    return data;
}

export async function sellHarvestItems(ids) {
    const { data, error } = await supabase.rpc("farm_sell_harvest", { ids });
    if (error) throw FARM_MISSING.test(error.message || "") ? farmUnavailable(error) : error;
    return data;
}

// ── Fishing (ocean nets, catch sorting, fines, catch sales) ────────────────
// Tables/RPCs come from sql/tmp_fishing.sql (merged into SUPABASE_SETUP.sql
// section 12). Coins stay derived: casting writes a fishing_casts ledger
// row (50-coin cost, plus any undersized-crab fine at sorting time) and a
// sale writes a fishing_sales ledger row; getUserCoins folds both in.
// Generation/keeping/selling are server RPCs, so a catch cannot be kept
// twice, an undersized fine cannot be dodged by editing the client, and
// nothing can be sold twice. Affordability is checked here first (the same
// pattern as buyGardenItemsNow) so the refusal message is friendly.
const FISHING_MISSING = /fishing_|does not exist|schema cache|42P01|PGRST20/i;
function fishingUnavailable(err) {
    return new Error("Fishing is not available yet — ask a parent to run the fishing setup (sql/tmp_fishing.sql) first.");
}

export async function getFishingSalesNetForUser(userId) {
    if (!userId) return 0;
    const { data, error } = await supabase.from("fishing_sales").select("net").eq("user_id", userId);
    if (error) return 0; // table missing pre-SQL: no fishing income yet
    return (data || []).reduce((sum, r) => sum + (r.net || 0), 0);
}

export async function getFishingSpendForUser(userId) {
    if (!userId) return 0;
    const { data, error } = await supabase.from("fishing_casts").select("cost, fine").eq("user_id", userId);
    if (error) return 0; // table missing pre-SQL: no casts yet
    return (data || []).reduce((sum, r) => sum + (r.cost || 0) + (r.fine || 0), 0);
}

// Tray (kept, unsold) catch items only, oldest first. Every animal is its
// own row — the tray lists them one by one.
export async function getCatchItems() {
    const user = await getCurrentUser();
    if (!user) return [];
    const { data, error } = await supabase
        .from("fishing_catch_items")
        .select("id, user_id, cast_id, kind, species_code, species_name, size_cm, size_mm, size_class, sell_price, status, created_at")
        .eq("user_id", user.id)
        .eq("status", "tray")
        .order("created_at", { ascending: true });
    if (error) {
        if (FISHING_MISSING.test(error.message || "")) return [];
        throw error;
    }
    return data || [];
}

export async function castFishingNet(col, row) {
    const { balance } = await getUserCoins();
    if (balance < CAST_COST) {
        throw new Error(`You need ${CAST_COST} coins to cast the net — you have ${balance}. Earn more coins first!`);
    }
    const { data, error } = await supabase.rpc("fishing_cast", { p_col: col, p_grid_row: row });
    if (error) throw FISHING_MISSING.test(error.message || "") ? fishingUnavailable(error) : error;
    return data;
}

// ── Fishing daily time limit (5 minutes, after all missions) ─────────────
// Fishing unlocks only when every daily mission is done (checked in the
// garden page, like Tiny Lander's page-level unlock) and is capped at
// FISHING_DAILY_SECONDS per day. The timer is server-authoritative: the
// fishing_heartbeat RPC accrues elapsed time (max +15s per call, date
// computed server-side in America/Vancouver) only while the client
// reports the fishing panel open, and fishing_cast refuses once the
// day's seconds are used up.
const FISHING_TIME_MISSING = /fishing_time|fishing_heartbeat|does not exist|schema cache|42P01|PGRST20/i;
function fishingTimeUnavailable(err) {
    return new Error("Fishing is not available yet — ask a parent to run the daily limits setup (sql/tmp_daily_limits.sql) first.");
}

/** Today's fishing time state for the current learner (read-only). The limit comes from the learner's settings (fishingDailyMinutes; 0 = no limit, secondsLeft = Infinity). */
export async function getFishingTime() {
    const user = await getCurrentUser();
    if (!user) return { play_date: null, seconds_used: 0, secondsLeft: FISHING_DAILY_SECONDS, limitSeconds: FISHING_DAILY_SECONDS, available: false };
    const settings = await getLearnerSettings(user.id).catch(() => ({ ...DEFAULT_LEARNER_SETTINGS }));
    const limitSeconds = dailyLimitSeconds(settings.fishingDailyMinutes);
    const { data, error } = await supabase
        .from("fishing_time")
        .select("play_date, seconds_used")
        .eq("user_id", user.id)
        .maybeSingle();
    if (error) return { play_date: null, seconds_used: 0, secondsLeft: limitSeconds, limitSeconds, available: false };
    const today = localYMD(new Date());
    const used = data && data.play_date === today
        ? Math.max(0, Math.min(86400, Number(data.seconds_used) || 0))
        : 0;
    return {
        play_date: data?.play_date ?? null,
        seconds_used: used,
        secondsLeft: limitSeconds - used,
        limitSeconds,
        available: true,
    };
}

/** Accrue fishing time server-side; returns seconds of fishing left today (86400 when the learner's limit is off). */
export async function fishingHeartbeat(playing) {
    const { data, error } = await supabase.rpc("fishing_heartbeat", { p_playing: !!playing });
    if (error) throw FISHING_TIME_MISSING.test(error.message || "") ? fishingTimeUnavailable(error) : error;
    return Math.max(0, Math.min(86400, Number(data) || 0));
}

// ── Garden daily time limit (configurable, after all missions) ───────────
// Same mechanism as fishing: garden_time + garden_heartbeat RPC, limit
// from the learner's settings (gardenDailyMinutes; 0 = no limit).
const GARDEN_TIME_MISSING = /garden_time|garden_heartbeat|does not exist|schema cache|42P01|PGRST20/i;
function gardenTimeUnavailable(err) {
    return new Error("Garden time is not available yet — ask a parent to run the daily limits setup (sql/tmp_daily_limits.sql) first.");
}

/** Today's garden time state for the current learner (read-only). */
export async function getGardenTime() {
    const user = await getCurrentUser();
    if (!user) return { play_date: null, seconds_used: 0, secondsLeft: 600, limitSeconds: 600, available: false };
    const settings = await getLearnerSettings(user.id).catch(() => ({ ...DEFAULT_LEARNER_SETTINGS }));
    const limitSeconds = dailyLimitSeconds(settings.gardenDailyMinutes);
    const { data, error } = await supabase
        .from("garden_time")
        .select("play_date, seconds_used")
        .eq("user_id", user.id)
        .maybeSingle();
    if (error) return { play_date: null, seconds_used: 0, secondsLeft: limitSeconds, limitSeconds, available: false };
    const today = localYMD(new Date());
    const used = data && data.play_date === today
        ? Math.max(0, Math.min(86400, Number(data.seconds_used) || 0))
        : 0;
    return {
        play_date: data?.play_date ?? null,
        seconds_used: used,
        secondsLeft: limitSeconds - used,
        limitSeconds,
        available: true,
    };
}

/** Accrue garden time server-side; returns seconds of garden time left today (86400 when the limit is off). */
export async function gardenHeartbeat(playing) {
    const { data, error } = await supabase.rpc("garden_heartbeat", { p_playing: !!playing });
    if (error) throw GARDEN_TIME_MISSING.test(error.message || "") ? gardenTimeUnavailable(error) : error;
    return Math.max(0, Math.min(86400, Number(data) || 0));
}

export async function keepCatch(castId, keepIds) {
    const { data, error } = await supabase.rpc("fishing_keep_catch", { p_cast_id: castId, keep_ids: keepIds });
    if (error) throw FISHING_MISSING.test(error.message || "") ? fishingUnavailable(error) : error;
    return data;
}

export async function sellCatchItems(ids) {
    const { data, error } = await supabase.rpc("fishing_sell_catch", { ids });
    if (error) throw FISHING_MISSING.test(error.message || "") ? fishingUnavailable(error) : error;
    return data;
}

export async function getGardenItems(userId) {
    if (!userId) {
        const user = await getCurrentUser();
        if (!user) return [];
        userId = user.id;
    }
    const result = await getAllGardenItemRows(
        userId,
        "id, item_code, col, grid_row, rotation, paint, airline, coating, custom_label, created_at",
    );
    if (!result.error) return result.data || [];
    // Keep older deployments usable until the consolidated schema is applied.
    if (result.error.code !== "42703") throw result.error;
    const previous = await getAllGardenItemRows(
        userId,
        "id, item_code, col, grid_row, rotation, paint, airline, coating, created_at",
    );
    if (!previous.error) return (previous.data || []).map((item) => ({ ...item, custom_label: null }));
    if (previous.error.code !== "42703") throw previous.error;
    const legacy = await getAllGardenItemRows(userId, "id, item_code, col, grid_row, rotation, paint, created_at");
    if (legacy.error) throw legacy.error;
    return (legacy.data || []).map((item) => ({ ...item, airline: null, coating: null, custom_label: null }));
}

// Plant positions — { word_id, col, grid_row }. A word missing here has no home
// block yet; the garden auto-assigns one and persists it via setPlantPositions.
export async function getGardenPlants(userId) {
    if (!userId) {
        const user = await getCurrentUser();
        if (!user) return [];
        userId = user.id;
    }
    // Paginated: a big garden has >1000 plants and a plain select truncates.
    return fetchAllRows(
        supabase
            .from("garden_plants")
            .select("word_id, col, grid_row")
            .eq("user_id", userId)
            .order("word_id", { ascending: true }),
    );
}

/**
 * Read-only Visit Garden data for another learner.
 *
 * Visibility is learner-controlled and private by default: `garden_public`
 * (separate from leaderboard `is_public`) must be true for another learner
 * to visit. RLS enforces the same rule on garden_items/garden_plants (and
 * grants words/review_schedule reads for the plant popup only when the
 * garden is public); the parent and the owner can always read. If the
 * column does not exist yet (tmp SQL not run), garden_public reads as
 * false — private — never as public.
 *
 * Returns { profile, canVisit, words, items, plantRows, sun }.
 * profile is null when RLS hides the row entirely (private learner).
 */
export async function getGardenVisitData(ownerId) {
    const user = await getCurrentUser();
    if (!user || !ownerId) return { profile: null, canVisit: false, words: [], items: [], plantRows: [], sun: 0, farmCrops: [] };

    const cols = "id, role, display_name, avatar_color, avatar_emoji, is_public, garden_public";
    let { data: profile, error } = await supabase
        .from("profiles").select(cols).eq("id", ownerId).maybeSingle();
    if (error && (error.code === "42703" || error.code === "PGRST204")) {
        // garden_public column not installed yet: treat as private.
        ({ data: profile, error } = await supabase
            .from("profiles")
            .select("id, role, display_name, avatar_color, avatar_emoji, is_public")
            .eq("id", ownerId).maybeSingle());
        if (profile) profile = { ...profile, garden_public: false };
    }
    if (error) throw error;
    if (!profile || profile.role !== "learner")
        return { profile: null, canVisit: false, words: [], items: [], plantRows: [], sun: 0, farmCrops: [] };

    const isSelf = profile.id === user.id;
    let isParentViewer = false;
    if (!isSelf && profile.garden_public !== true) {
        const { data: me } = await supabase
            .from("profiles").select("role").eq("id", user.id).maybeSingle();
        isParentViewer = me?.role === "parent";
    }
    const canVisit = isSelf || isParentViewer || profile.garden_public === true;
    if (!canVisit)
        return { profile, canVisit: false, words: [], items: [], plantRows: [], sun: 0, farmCrops: [] };

    const [words, items, plantRows, stats, farmCrops] = await Promise.all([
        getWordsWithSRS(ownerId),
        getGardenItems(ownerId),
        getGardenPlants(ownerId),
        calculateUserStats(ownerId),
        getFarmCrops(ownerId),
    ]);
    return { profile, canVisit: true, words, items, plantRows, sun: stats?.totalSun || 0, farmCrops };
}

/** Upsert one plant's block position. */
export async function setPlantPosition(wordId, col, gridRow) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");
    const { error } = await supabase
        .from("garden_plants")
        .upsert({ user_id: user.id, word_id: wordId, col, grid_row: gridRow }, { onConflict: "user_id,word_id" });
    if (error) throw error;
}

/** Batch upsert plant positions: [{ wordId, col, gridRow }]. */
export async function setPlantPositions(rows) {
    const user = await getCurrentUser();
    if (!user || !rows?.length) return;
    const payload = rows.map((r) => ({
        user_id: user.id,
        word_id: r.wordId,
        col: r.col,
        grid_row: r.gridRow ?? r.row,
    }));
    const { error } = await supabase.from("garden_plants").upsert(payload, { onConflict: "user_id,word_id" });
    if (error) throw error;
}

/** Move/rotate a placed item (or send it back to the tray with null col/row). */
export async function placeGardenItem(id, col, gridRow, rotation = 0, metadata = {}) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");
    const { paint = null, airline = null, coating = null, custom_label: customLabel = null } = metadata;
    const result = await supabase
        .from("garden_items")
        .update({ col, grid_row: gridRow, rotation, paint, airline, coating, custom_label: customLabel })
        .eq("id", id)
        .eq("user_id", user.id);
    if (!result.error) return;
    if (result.error.code !== "42703") throw result.error;
    const previous = await supabase
        .from("garden_items")
        .update({ col, grid_row: gridRow, rotation, paint, airline, coating })
        .eq("id", id)
        .eq("user_id", user.id);
    if (!previous.error) return;
    if (previous.error.code !== "42703") throw previous.error;
    const legacy = await supabase
        .from("garden_items")
        .update({ col, grid_row: gridRow, rotation, paint })
        .eq("id", id)
        .eq("user_id", user.id);
    if (legacy.error) throw legacy.error;
}

/** Delete a placed/owned item. Coins refund automatically (balance is derived). */
export async function removeGardenItem(id) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");
    const { error } = await supabase.from("garden_items").delete().eq("id", id).eq("user_id", user.id);
    if (error) throw error;
}

let gardenPurchaseQueue = Promise.resolve();

/** Buy a shop item. Re-checks balance before inserting. Returns new balance. */
export async function buyGardenItem(itemCode, metadata = {}) {
    const purchase = gardenPurchaseQueue.catch(() => {}).then(() => buyGardenItemsNow(itemCode, 1, metadata));
    gardenPurchaseQueue = purchase.catch(() => {});
    return purchase;
}

/** Buy several instances in one validated purchase. Returns all inserted ids.
 *  metadata.paint (optional) is stored on each row — the glitter bun keeps
 *  its chosen colour/style there; no schema change. */
export async function buyGardenItems(itemCode, quantity, metadata = {}) {
    const purchase = gardenPurchaseQueue.catch(() => {}).then(() => buyGardenItemsNow(itemCode, quantity, metadata));
    gardenPurchaseQueue = purchase.catch(() => {});
    return purchase;
}

async function buyGardenItemsNow(itemCode, quantity, metadata = {}) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const count = Number.isInteger(quantity) ? quantity : Number.parseInt(quantity, 10);
    if (count < 1 || count > 999) throw new Error("Invalid quantity");

    const cost = itemCost(itemCode);
    if (cost <= 0) throw new Error("Unknown item");
    if (isOneOffItem(itemCode) && count !== 1) throw new Error("One-off items can only be bought once");

    const { balance } = await getUserCoins();
    if (balance < cost * count) throw new Error("Not enough coins");

    if (isOneOffItem(itemCode)) {
        const { data: existing, error: existingError } = await supabase
            .from("garden_items")
            .select("id")
            .eq("user_id", user.id)
            .eq("item_code", itemCode)
            .limit(1);
        if (existingError) throw existingError;
        if ((existing || []).length) throw new Error("Already owned");
    }

    const paint = typeof metadata?.paint === "string" && metadata.paint ? metadata.paint.slice(0, 64) : null;
    const { data, error } = await supabase
        .from("garden_items")
        .insert(Array.from({ length: count }, () => ({
            user_id: user.id,
            item_code: itemCode,
            ...(paint ? { paint } : {}),
        })))
        .select("id");
    if (error) throw error;

    const ids = (data || []).map((row) => row.id);
    return { balance: balance - cost * count, id: ids[0], ids };
}

/**
 * Contribution-calendar activity since startISO, counted per LOCAL day.
 * Returns { added, reviewed } maps of localYMD -> count, where added =
 * words created that day (deleted words excluded) and reviewed = test
 * results that day. Both queries are paginated (fetchAllRows): with
 * >1000 words/tests in the window an unpaginated select returns only
 * the newest 1000 rows (created_at DESC index), so earlier months
 * rendered grey even though the learner was active.
 */
export async function getContributionCalendar(userId, startISO) {
    const [wordRows, testRows] = await Promise.all([
        fetchAllRows(
            supabase.from("words").select("id, created_at").eq("user_id", userId)
                .is("deleted_at", null).gte("created_at", startISO)
                .order("created_at", { ascending: true }).order("id", { ascending: true }),
        ),
        fetchAllRows(
            supabase.from("test_results").select("id, tested_at").eq("user_id", userId)
                .gte("tested_at", startISO)
                .order("tested_at", { ascending: true }).order("id", { ascending: true }),
        ),
    ]);
    const added = {};
    const reviewed = {};
    for (const w of wordRows) {
        const d = localYMD(new Date(w.created_at));
        added[d] = (added[d] || 0) + 1;
    }
    for (const t of testRows) {
        const d = localYMD(new Date(t.tested_at));
        reviewed[d] = (reviewed[d] || 0) + 1;
    }
    return { added, reviewed };
}

export async function getUserStreak() {
    const user = await getCurrentUser();
    if (!user) return 0;

    // Paginated: unpaginated selects cap at 1000 rows, which truncated
    // the streak history of big learners to their newest activity.
    const [wordRows, testRows] = await Promise.all([
        fetchAllRows(
            supabase.from("words").select("id, created_at").eq("user_id", user.id)
                .order("created_at", { ascending: true }).order("id", { ascending: true }),
        ),
        fetchAllRows(
            supabase.from("test_results").select("id, tested_at").eq("user_id", user.id)
                .order("tested_at", { ascending: true }).order("id", { ascending: true }),
        ),
    ]);

    const dates = new Set();
    for (const w of wordRows) dates.add(localYMD(new Date(w.created_at)));
    for (const t of testRows) dates.add(localYMD(new Date(t.tested_at)));

    if (dates.size === 0) return 0;

    const sorted = [...dates].sort((a, b) => (a < b ? 1 : -1));
    const now = new Date();
    const today = localYMD(now);
    const yesterday = localYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));

    if (sorted[0] !== today && sorted[0] !== yesterday) return 0;

    let streak = 0;
    let cursorYMD = sorted[0];

    for (const date of sorted) {
        if (date === cursorYMD) {
            streak++;
            const [y, m, d] = cursorYMD.split("-").map(Number);
            cursorYMD = localYMD(new Date(y, m - 1, d - 1));
        } else {
            break;
        }
    }

    return streak;
}

/**
 * Daily mission progress. The "done" counts are distinct words answered
 * CORRECTLY today (a wrong answer doesn't advance the goal); the *Acc fields are
 * accuracy over attempts.
 * Returns:
 *   wordsAdded        — words created today
 *   reviewsNewDone    — today's new words reviewed correctly today (test_type 'review')
 *   reviewsCurveDone  — older words reviewed correctly today (test_type 'review')
 *   meaningQuizCount  — today's new words answered correctly in a meaning quiz today
 *   spellingQuizCount — today's new words answered correctly in a spelling quiz today
 *   reviewsNewAcc/reviewsCurveAcc/meaningAcc/spellingAcc — % correct over attempts (null if none)
 *   newDue            — today's new words still due (not yet reviewed)
 *   curveDue          — older words still due, capped at the learner's older-word target
 */
export async function getDailyProgress(userId, settings = DEFAULT_LEARNER_SETTINGS) {
    if (!userId) {
        const user = await getCurrentUser();
        userId = user?.id;
    }
    if (!userId)
        return {
            wordsAdded: 0,
            reviewsNewDone: 0,
            reviewsCurveDone: 0,
            meaningQuizCount: 0,
            spellingQuizCount: 0,
            newDue: 0,
            curveDue: 0,
            reviewsNewAcc: null,
            reviewsCurveAcc: null,
            meaningAcc: null,
            spellingAcc: null,
            reviewsNewTries: 0,
            meaningTries: 0,
            spellingTries: 0,
            reviewsCurveTries: 0,
            bonusRoundDone: 0,
            bonusRoundTries: 0,
        };

    const now = new Date();
    const today = localYMD(now);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

    const [wordsRes, testsRes, dueRes] = await Promise.all([
        supabase.from("words").select("id, created_at").eq("user_id", userId).gte("created_at", start).lt("created_at", end).order("created_at", { ascending: true }),
        supabase
            .from("test_results")
            .select("word_id, test_type, correct, response")
            .eq("user_id", userId)
            .gte("tested_at", start)
            .lt("tested_at", end),
        supabase
            .from("review_schedule")
            .select("word_id, words!inner(created_at, deleted_at)")
            .eq("user_id", userId)
            .lte("next_review_date", today),
    ]);

    const todayWordIds = new Set((wordsRes.data || []).map((w) => w.id));
    const wordsAdded = todayWordIds.size;
    const tests = testsRes.data || [];

    // Distinct words answered CORRECTLY today — a failed word does NOT count
    // toward a mission's goal, so getting things wrong lowers the numerator and
    // the learner's mission pass threshold has to be earned.
    const distinctCorrect = (type, pred = () => true) =>
        new Set(tests.filter((t) => t.test_type === type && t.correct && pred(t.word_id)).map((t) => t.word_id)).size;

    // Missions 2-4 track today's NEW words only (they're gated by mission 1).
    const isToday = (id) => todayWordIds.has(id);
    const reviewsNewDone = distinctCorrect("review", isToday);
    const meaningQuizCount = distinctCorrect("meaning", isToday);
    const spellingQuizCount = distinctCorrect("spelling", isToday);

    // Mission 5 (the older-word mixed drill) practices each due word in ONE of
    // three modalities, so its progress is distinct OLDER words answered
    // correctly today across review/meaning/spelling combined.
    const isOlder = (id) => !todayWordIds.has(id);
    const reviewsCurveDone = new Set(
        tests
            .filter(
                (t) =>
                    isOlder(t.word_id) &&
                    t.correct &&
                    (t.test_type === "review" || t.test_type === "meaning" || t.test_type === "spelling" || t.test_type === "listening"),
            )
            .map((t) => t.word_id),
    ).size;

    // Today's accuracy per mission scope (over attempts, not distinct words).
    // null when there are no attempts yet, so the UI can hide it.
    const accuracy = (type, pred = () => true) => {
        const rows = tests.filter((t) => t.test_type === type && pred(t.word_id));
        return rows.length ? Math.round((rows.filter((t) => t.correct).length / rows.length) * 100) : null;
    };
    const reviewsNewAcc = accuracy("review", isToday);
    const meaningAcc = accuracy("meaning", isToday);
    const spellingAcc = accuracy("spelling", isToday);
    // Mission 5 accuracy spans all three modalities on older words.
    const curveRows = tests.filter(
        (t) =>
            isOlder(t.word_id) && (t.test_type === "review" || t.test_type === "meaning" || t.test_type === "spelling" || t.test_type === "listening"),
    );
    const reviewsCurveAcc = curveRows.length
        ? Math.round((curveRows.filter((t) => t.correct).length / curveRows.length) * 100)
        : null;

    // Total attempts per mission scope (the denominator behind each accuracy %),
    // surfaced so the mission card can show effort volume ("🎯 88% · 25 tries").
    const tries = (type, pred = () => true) => tests.filter((t) => t.test_type === type && pred(t.word_id)).length;
    const reviewsNewTries = tries("review", isToday);
    const meaningTries = tries("meaning", isToday);
    const spellingTries = tries("spelling", isToday);
    const reviewsCurveTries = curveRows.length;

    // Still-due queues, split new vs curve.
    const due = (dueRes.data || []).filter((r) => r.words?.deleted_at == null);
    const newDue = due.filter((r) => localYMD(new Date(r.words.created_at)) === today).length;
    const curveDue = Math.min(
        dynamicTargets(wordsAdded, settings).effectiveOlderTarget,
        due.filter((r) => localYMD(new Date(r.words.created_at)) !== today).length,
    );

    // Bonus round: distinct bonus words answered correctly in the round
    // (response tag distinguishes it from the regular missions).
    const bonusIds = new Set((wordsRes.data || []).slice(settings.dailyNewWords).map(w => w.id));
    const bonusRoundDone = new Set(tests
        .filter(t => t.correct && bonusIds.has(t.word_id) && String(t.response || '').startsWith('bonus-round:'))
        .map(t => t.word_id)).size;
    const bonusRoundTries = tests.filter(t => String(t.response || '').startsWith('bonus-round:')).length;

    return {
        wordsAdded,
        bonusRoundDone,
        bonusRoundTries,
        reviewsNewDone,
        reviewsCurveDone,
        meaningQuizCount,
        spellingQuizCount,
        newDue,
        curveDue,
        reviewsNewAcc,
        reviewsCurveAcc,
        meaningAcc,
        spellingAcc,
        reviewsNewTries,
        meaningTries,
        spellingTries,
        reviewsCurveTries,
    };
}

/**
 * Delayed first-attempt retention (parent-facing): first attempt of the day
 * on words created >=7 days earlier, last 30 days. See questions.js.
 */
export async function getFirstAttemptRetention(userId) {
    if (!userId) { const user = await getCurrentUser(); userId = user?.id; }
    if (!userId) return { pct: null, correct: 0, total: 0, minAgeDays: 7, windowDays: 30 };
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 29);
    const [words, tests] = await Promise.all([
        fetchAllRows(supabase.from("words").select("id, created_at").eq("user_id", userId).is("deleted_at", null)
            .order("created_at", { ascending: true }).order("id", { ascending: true })),
        fetchAllRows(supabase.from("test_results").select("id, word_id, test_type, correct, tested_at")
            .eq("user_id", userId).gte("tested_at", cutoff.toISOString())
            .order("tested_at", { ascending: true }).order("id", { ascending: true })),
    ]);
    return firstAttemptRetention({ words, tests });
}

/**
 * Weekly first-attempt retention for the parent dashboard (deferred #5a,
 * measure-first): last 8 Mon–Sun weeks, 7d+/30d+ with n, bonus-origin vs
 * target-word split. Tests are paginated (fetchAllRows, stable order) from
 * the Monday starting the window, so no first-attempt-of-day is missed and
 * big learners are not truncated at PostgREST's 1000-row cap. Read-only:
 * no rewards or targets are changed by this view.
 */
export async function getWeeklyRetention(userId, settings) {
    if (!userId) return null;
    const learnerSettings = settings || await getLearnerSettings(userId);
    const cutoff = retentionWindowStart({ weeks: 8 });
    const [words, tests] = await Promise.all([
        fetchAllRows(supabase.from("words").select("id, created_at, deleted_at")
            .eq("user_id", userId).is("deleted_at", null)
            .order("created_at", { ascending: true }).order("id", { ascending: true })),
        fetchAllRows(supabase.from("test_results").select("id, word_id, correct, tested_at")
            .eq("user_id", userId).gte("tested_at", cutoff.toISOString())
            .order("tested_at", { ascending: true }).order("id", { ascending: true })),
    ]);
    return weeklyRetention({ words, tests, dailyNewWords: learnerSettings.dailyNewWords, weeks: 8 });
}

/**
 * Per-word attempt counts for TODAY in one modality (test_type), as a
 * Map<word_id, count>. Used to enforce the daily practice cap: a word already
 * quizzed DAILY_QUIZ_CAP times today in a modality drops out of that quiz's
 * deck. Coins are unchanged — there are simply fewer attempts to earn from.
 * See pages/quiz.js.
 */
/** Per-word today status: Map<word_id,{review,meaning,spelling,listening:{tries,correct}}>. */
export async function getTodayWordStatus() {
    const user = await getCurrentUser();
    const out = new Map();
    if (!user) return out;
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
    const rows = await fetchAllRows(supabase.from("test_results")
        .select("word_id, test_type, correct").eq("user_id", user.id)
        .gte("tested_at", start).lt("tested_at", end));
    for (const r of rows) {
        if (!out.has(r.word_id)) out.set(r.word_id, {});
        const m = out.get(r.word_id);
        m[r.test_type] ??= { tries: 0, correct: 0 };
        m[r.test_type].tries++;
        if (r.correct) m[r.test_type].correct++;
    }
    return out;
}

export async function getTodayAttemptCounts(testType) {
    const user = await getCurrentUser();
    if (!user) return new Map();
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
    const { data } = await supabase
        .from("test_results")
        .select("word_id")
        .eq("user_id", user.id)
        .eq("test_type", testType)
        .gte("tested_at", start)
        .lt("tested_at", end);
    const counts = new Map();
    for (const r of data || []) counts.set(r.word_id, (counts.get(r.word_id) || 0) + 1);
    return counts;
}

/**
 * Mission completion history for a learner over the last `days` days.
 *
 * Returns one row per day (newest first) with the counts we can reconstruct
 * from history: words added, today's-new-words reviewed/quizzed, and older
 * ("curve") reviews. `coreDone` flags days where the add goal plus all three
 * new-word practice missions were met. The "review older words" mission is
 * omitted from `coreDone` because its due-state can't be reconstructed.
 */
export async function getMissionHistory(userId, days = 14, settings = DEFAULT_LEARNER_SETTINGS) {
    if (!userId) {
        const user = await getCurrentUser();
        userId = user?.id;
    }
    if (!userId) return [];

    const now = new Date();
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
    const start = startDate.toISOString();

    const [wordsRes, testsRes] = await Promise.all([
        supabase
            .from("words")
            .select("id, created_at")
            .eq("user_id", userId)
            .is("deleted_at", null)
            .gte("created_at", start),
        supabase
            .from("test_results")
            .select("word_id, test_type, correct, tested_at")
            .eq("user_id", userId)
            .gte("tested_at", start),
    ]);

    const wordsByDay = new Map(); // ymd -> Set(wordId) of words created that day
    for (const w of wordsRes.data || []) {
        const d = localYMD(new Date(w.created_at));
        if (!wordsByDay.has(d)) wordsByDay.set(d, new Set());
        wordsByDay.get(d).add(w.id);
    }

    const testsByDay = new Map(); // ymd -> test rows
    for (const t of testsRes.data || []) {
        const d = localYMD(new Date(t.tested_at));
        if (!testsByDay.has(d)) testsByDay.set(d, []);
        testsByDay.get(d).push(t);
    }

    const bonusByDate = (await getBonusEarningForUser(userId, settings)).byDate;
    const out = [];
    for (let i = 0; i < days; i++) {
        const dd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const ymd = localYMD(dd);

        const newSet = wordsByDay.get(ymd) || new Set();
        const wordsAdded = newSet.size;
        const dayTests = testsByDay.get(ymd) || [];

        // Distinct words answered CORRECTLY (matches getDailyProgress).
        const distinct = (type, pred) =>
            new Set(dayTests.filter((t) => t.test_type === type && t.correct && pred(t.word_id)).map((t) => t.word_id))
                .size;
        const isNew = (id) => newSet.has(id);

        const reviewsNew = distinct("review", isNew);
        const meaning = distinct("meaning", isNew);
        const spelling = distinct("spelling", isNew);
        // Mission 5 drill: distinct OLDER words correct across all three modalities.
        const reviewsCurve = new Set(
            dayTests
                .filter(
                    (t) =>
                        t.correct &&
                        !isNew(t.word_id) &&
                        (t.test_type === "review" || t.test_type === "meaning" || t.test_type === "spelling" || t.test_type === "listening"),
                )
                .map((t) => t.word_id),
        ).size;

        // History is intentionally re-scored with current settings, not effective-dated settings.
        const practiceNeed = missionThreshold(dynamicTargets(wordsAdded, settings).effectiveNewTarget, settings.missionPassPct);
        const coreDone =
            wordsAdded >= missionThreshold(settings.dailyNewWords, settings.missionPassPct) &&
            reviewsNew >= practiceNeed &&
            meaning >= practiceNeed &&
            spelling >= practiceNeed;

        out.push({
            date: ymd,
            wordsAdded,
            reviewsNew,
            reviewsCurve,
            meaning,
            spelling,
            totalTests: dayTests.length,
            hasActivity: wordsAdded > 0 || dayTests.length > 0,
            coreDone,
            bonusWords: dynamicTargets(wordsAdded, settings).bonusWords,
            bonusEarning: bonusByDate[ymd] || { bonusWords: 0, bonusCorrect: 0, extraCoins: 0, extraSun: 0 },
        });
    }
    return out;
}

/**
 * All active words annotated with SRS review_level + next_review_date,
 * ordered for quiz decks: (1) words added today, (2) older due words —
 * both by review priority (overdueDays x (1 + level/5), js/lib/srs.js) —
 * then (3) future words by next_review_date ascending.
 */
export async function getPrioritizedWords() {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const today = localYMD(new Date());

    // Both fetches paginated with stable orders (timestamp/unique-id
    // tie-breaks) so >1000-row learners are neither truncated nor
    // page-overlapped.
    const [wordsData, scheduleData] = await Promise.all([
        fetchAllRows(
            supabase
                .from("words")
                .select("*")
                .eq("user_id", user.id)
                .is("deleted_at", null)
                .order("created_at", { ascending: false })
                .order("id", { ascending: true }),
        ),
        fetchAllRows(
            supabase
                .from("review_schedule")
                .select("word_id, review_level, next_review_date")
                .eq("user_id", user.id)
                .order("word_id", { ascending: true }),
        ),
    ]);

    const schedMap = new Map((scheduleData || []).map((s) => [s.word_id, s]));
    const words = (wordsData || []).map((w) => {
        const s = schedMap.get(w.id);
        return { ...w, review_level: s?.review_level ?? 0, next_review_date: s?.next_review_date ?? today };
    });

    return sortPrioritizedWords(words, today);
}

/**
 * Update the current user's avatar emoji and/or background color.
 * Pass emoji = null/'' to clear it (fall back to the display-name initial).
 * Either argument may be undefined to leave that field unchanged.
 */
export async function updateAvatar(emoji, color) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const patch = { updated_at: new Date().toISOString() };
    if (emoji !== undefined) patch.avatar_emoji = emoji || null;
    if (color !== undefined) patch.avatar_color = color;

    const { error } = await supabase.from("profiles").update(patch).eq("id", user.id);

    if (error) throw error;
    return true;
}

export async function getMasteredCount() {
    const user = await getCurrentUser();
    if (!user) return 0;

    const { count, error } = await supabase
        .from("review_schedule")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .gte("review_level", 4);

    if (error) return 0;
    return count || 0;
}

// ============================================================================
// SRS REVIEW COMPLETION
// ============================================================================

export async function completeReview(wordId, correct) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");

    const { data: schedule, error: fetchErr } = await supabase
        .from("review_schedule")
        .select("id, review_level")
        .eq("word_id", wordId)
        .eq("user_id", user.id)
        .single();

    if (fetchErr) throw fetchErr;

    const newLevel = nextLevel(schedule.review_level, correct);
    const { error } = await supabase
        .from("review_schedule")
        .update({
            review_level: newLevel,
            next_review_date: nextReviewDate(newLevel),
            interval_days: intervalDays(newLevel),
            updated_at: new Date().toISOString(),
        })
        .eq("id", schedule.id);

    if (error) throw error;
    return newLevel;
}

// Undo one review rating: restore the previous SRS level (due again today)
// and delete the test-result row that rating recorded.
export async function undoReview(wordId, prevLevel, testResultId) {
    const user = await getCurrentUser();
    if (!user) throw new Error("Not authenticated");
    const { error } = await supabase
        .from("review_schedule")
        .update({
            review_level: prevLevel,
            next_review_date: localYMD(new Date()),
            interval_days: intervalDays(prevLevel),
            updated_at: new Date().toISOString(),
        })
        .eq("word_id", wordId)
        .eq("user_id", user.id);
    if (error) throw error;
    if (testResultId) {
        const { error: delErr } = await supabase
            .from("test_results").delete().eq("id", testResultId).eq("user_id", user.id);
        if (delErr) throw delErr;
    }
}

// ============================================================================
// TINY LANDER REWARD GAME
// ============================================================================

const TINY_LANDER_COLUMNS =
    "user_id, current_level, highest_level, score, best_score, lives, stars_by_level, resume_state, play_date, play_seconds_used, last_heartbeat_at, updated_at";

export const DEFAULT_TINY_LANDER_PROGRESS = Object.freeze({
    current_level: 1,
    highest_level: 1,
    score: 0,
    best_score: 0,
    lives: 5,
    stars_by_level: {},
    resume_state: null,
    play_date: null,
    play_seconds_used: 0,
    secondsLeft: 600,
});

export function normalizeTinyLanderProgress(row, today = localYMD(new Date()), limitSeconds = 600) {
    if (!row) {
        return { ...DEFAULT_TINY_LANDER_PROGRESS, stars_by_level: {}, secondsLeft: limitSeconds };
    }
    const playDate = row.play_date || null;
    const usedToday = playDate === today ? Math.max(0, Math.min(86400, Number(row.play_seconds_used) || 0)) : 0;
    return {
        current_level: Math.max(1, Math.min(999, Number(row.current_level) || 1)),
        highest_level: Math.max(1, Math.min(999, Number(row.highest_level) || 1)),
        score: Math.max(0, Number(row.score) || 0),
        best_score: Math.max(0, Number(row.best_score) || 0),
        lives: Math.max(0, Math.min(9, row.lives ?? 5)),
        stars_by_level: row.stars_by_level && typeof row.stars_by_level === "object" ? { ...row.stars_by_level } : {},
        resume_state: row.resume_state && typeof row.resume_state === "object" ? { ...row.resume_state } : null,
        play_date: playDate,
        play_seconds_used: usedToday,
        // limitSeconds is the learner's configured game limit (Infinity
        // when the parent set 0 minutes = no limit).
        secondsLeft: Math.max(0, limitSeconds - usedToday),
    };
}

/** Read the learner's Tiny Lander progress, falling back to defaults if unavailable. */
export async function getTinyLanderProgress(userId) {
    if (!userId) {
        const user = await getCurrentUser();
        userId = user?.id;
    }
    const settings = await getLearnerSettings(userId).catch(() => ({ ...DEFAULT_LEARNER_SETTINGS }));
    const limitSeconds = dailyLimitSeconds(settings.gameDailyMinutes);
    if (!userId) return normalizeTinyLanderProgress(null, localYMD(new Date()), limitSeconds);

    const { data, error } = await supabase
        .from("tiny_lander_progress")
        .select(TINY_LANDER_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();

    if (error) {
        console.error("Could not read Tiny Lander progress; using defaults:", error);
        return normalizeTinyLanderProgress(null, localYMD(new Date()), limitSeconds);
    }
    return normalizeTinyLanderProgress(data, localYMD(new Date()), limitSeconds);
}

/** Advance server-authoritative daily play timer (max +15s/call) and return seconds left today. The server reads the learner's configured game limit; 86400 means the limit is off. */
export async function tinyLanderHeartbeat(localDate = localYMD(new Date())) {
    const { data, error } = await supabase.rpc("tiny_lander_heartbeat", {
        p_local_date: localDate,
    });
    if (error) throw error;
    return Math.max(0, Math.min(86400, Number(data) || 0));
}

/** Persist Tiny Lander progress and optional mid-flight resume_state via SECURITY DEFINER RPC. */
export async function saveTinyLanderProgress(state) {
    const { data, error } = await supabase.rpc("tiny_lander_save", {
        p_state: state,
    });
    if (error) throw error;
    return data;
}
