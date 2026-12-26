import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    DEFAULT_LEARNER_SETTINGS, normalizeLearnerSettings, dailyLimitSeconds,
} from "../js/lib/missions.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("limit defaults: game 10, fishing 5, garden 10 minutes", () => {
    assert.equal(DEFAULT_LEARNER_SETTINGS.gameDailyMinutes, 10);
    assert.equal(DEFAULT_LEARNER_SETTINGS.fishingDailyMinutes, 5);
    assert.equal(DEFAULT_LEARNER_SETTINGS.gardenDailyMinutes, 10);
    const d = normalizeLearnerSettings(null);
    assert.equal(d.gameDailyMinutes, 10);
    assert.equal(d.fishingDailyMinutes, 5);
    assert.equal(d.gardenDailyMinutes, 10);
});

test("normalizeLearnerSettings reads the limit columns and enforces ranges", () => {
    const s = normalizeLearnerSettings({
        daily_new_words_target: 15, daily_older_words_target: 30, mission_pass_pct: 85,
        game_daily_minutes: 20, fishing_daily_minutes: 0, garden_daily_minutes: 45,
    });
    assert.equal(s.gameDailyMinutes, 20);
    assert.equal(s.fishingDailyMinutes, 0); // 0 is valid: no limit
    assert.equal(s.gardenDailyMinutes, 45);
    const bad = normalizeLearnerSettings({
        game_daily_minutes: 121, fishing_daily_minutes: 61, garden_daily_minutes: 241,
    });
    assert.equal(bad.gameDailyMinutes, 10);
    assert.equal(bad.fishingDailyMinutes, 5);
    assert.equal(bad.gardenDailyMinutes, 10);
    const neg = normalizeLearnerSettings({ game_daily_minutes: -1, fishing_daily_minutes: 2.5 });
    assert.equal(neg.gameDailyMinutes, 10);
    assert.equal(neg.fishingDailyMinutes, 5);
});

test("dailyLimitSeconds: minutes to seconds, 0 means unlimited", () => {
    assert.equal(dailyLimitSeconds(10), 600);
    assert.equal(dailyLimitSeconds(5), 300);
    assert.equal(dailyLimitSeconds(0), Infinity);
});

test("parent dashboard form carries the three limit fields", () => {
    const page = read("../pages/parent-dashboard.js");
    for (const name of ["gameDailyMinutes", "fishingDailyMinutes", "gardenDailyMinutes"])
        assert.match(page, new RegExp(`name="${name}"`), name);
    const db = read("../js/db.js");
    for (const col of ["game_daily_minutes", "fishing_daily_minutes", "garden_daily_minutes"])
        assert.match(db, new RegExp(col), col);
});

test("garden page is mission-gated and runs the garden timer", () => {
    const garden = read("../pages/garden.js");
    assert.match(garden, /The Garden is Locked/);
    assert.match(garden, /getGardenTime\(\)/);
    assert.match(garden, /gardenHeartbeat\(true\)/);
    assert.match(garden, /gardenHeartbeat\(false\)/);
    assert.match(garden, /id="gardenTimeLeft"/);
    assert.match(garden, /gardenTimeUpOverlay/);
});

test("setup SQL: settings columns, settings-driven heartbeats, garden_time", () => {
    const sql = read("../sql/SUPABASE_SETUP.sql");
    for (const col of ["game_daily_minutes", "fishing_daily_minutes", "garden_daily_minutes"])
        assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${col}`), col);
    // No heartbeat still hard-codes the old 600/300 caps.
    assert.doesNotMatch(sql, /LEAST\(600, COALESCE\(v_row\.play_seconds_used/);
    assert.doesNotMatch(sql, /RETURN GREATEST\(0, 600 - v_used\)/);
    assert.doesNotMatch(sql, /LEAST\(300, COALESCE\(v_row\.seconds_used/);
    assert.doesNotMatch(sql, /RETURN GREATEST\(0, 300 - v_used\)/);
    // Each heartbeat reads its limit from learner_settings.
    assert.match(sql, /SELECT game_daily_minutes FROM public\.learner_settings/);
    assert.match(sql, /SELECT fishing_daily_minutes FROM public\.learner_settings/);
    assert.match(sql, /SELECT garden_daily_minutes FROM public\.learner_settings/);
    // Garden timer mirrors fishing's.
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.garden_time/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.garden_heartbeat\(p_playing boolean\)/);
    // Widened checks so a raised limit can actually accrue.
    assert.match(sql, /play_seconds_used int NOT NULL DEFAULT 0 CHECK \(play_seconds_used BETWEEN 0 AND 86400\)/);
});
