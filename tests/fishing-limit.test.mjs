import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    FISHING_DAILY_SECONDS, FISHING_DAILY_MINUTES, formatFishingTime,
} from "../js/lib/fishing.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("fishing limit constants: 5 minutes per day", () => {
    assert.equal(FISHING_DAILY_SECONDS, 300);
    assert.equal(FISHING_DAILY_MINUTES, 5);
    assert.equal(formatFishingTime(300), "5:00");
    assert.equal(formatFishingTime(65), "1:05");
    assert.equal(formatFishingTime(9), "0:09");
    assert.equal(formatFishingTime(0), "0:00");
    assert.equal(formatFishingTime(-5), "0:00");
    assert.equal(formatFishingTime(9999), "5:00");
});

test("garden fishing panel is gated on all missions done and runs the timer", () => {
    const garden = read("../pages/garden.js");
    assert.match(garden, /buildMissions\(daily, settings\)/);
    assert.match(garden, /allMissionsDone\(missions\)/);
    assert.match(garden, /Fishing is locked/);
    assert.match(garden, /getFishingTime\(\)/);
    assert.match(garden, /fishingHeartbeat\(true\)/);
    // Closing the panel banks time with a final playing=false heartbeat.
    assert.match(garden, /fishingHeartbeat\(false\)/);
    assert.match(garden, /id="fishTimeLeft"/);
});

test("db helpers read fishing_time and call the heartbeat RPC", () => {
    const db = read("../js/db.js");
    assert.match(db, /from\("fishing_time"\)/);
    assert.match(db, /rpc\("fishing_heartbeat", \{ p_playing: !!playing \}\)/);
    assert.match(db, /tmp_fishing_limit\.sql/);
});

test("setup SQL: fishing_time table, server-dated heartbeat, cast enforcement", () => {
    const sql = read("../sql/SUPABASE_SETUP.sql");
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.fishing_time/);
    assert.match(sql, /seconds_used int NOT NULL DEFAULT 0 CHECK \(seconds_used BETWEEN 0 AND 300\)/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.fishing_heartbeat\(p_playing boolean\)/);
    // The fishing date is computed on the server, never supplied by the client.
    assert.match(sql, /\(now\(\) AT TIME ZONE 'America\/Vancouver'\)::date/);
    assert.doesNotMatch(sql, /fishing_heartbeat\(p_local_date/);
    // Accrual is capped per heartbeat call, like Tiny Lander.
    assert.match(sql, /LEAST\(15, FLOOR\(EXTRACT\(EPOCH FROM \(v_now - v_row\.last_heartbeat_at\)\)\)::int\)/);
    // fishing_cast refuses once the day's 300 seconds are used up.
    const castAt = sql.indexOf("CREATE OR REPLACE FUNCTION public.fishing_cast(");
    const checkAt = sql.indexOf("ft.seconds_used >= 300");
    assert.ok(castAt > 0 && checkAt > castAt, "cast function carries the daily-limit check");
    // No direct writes: only SELECT policies on fishing_time.
    assert.doesNotMatch(sql, /ON public\.fishing_time FOR (INSERT|UPDATE|DELETE)/);
});
