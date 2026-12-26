import test from "node:test";
import assert from "node:assert/strict";
import { RANKS, getRankInfo, getRankProgress } from "../js/lib/growth.js";

test("the ladder has 17 ranks with strictly increasing thresholds", () => {
    assert.equal(RANKS.length, 17);
    for (let i = 1; i < RANKS.length; i++)
        assert.ok(RANKS[i].minSun > RANKS[i - 1].minSun, `rank ${i + 1}`);
    assert.equal(RANKS[0].minSun, 0);
    assert.equal(RANKS[16].name, "Garden Legend");
    assert.equal(RANKS[16].minSun, 280_000);
});

test("from rank 9 on, each gap grows by exactly 5,000", () => {
    for (let i = 10; i < RANKS.length; i++) {
        const gap = RANKS[i].minSun - RANKS[i - 1].minSun;
        const prevGap = RANKS[i - 1].minSun - RANKS[i - 2].minSun;
        assert.equal(gap - prevGap, 5_000, `gap into rank ${i + 1}`);
    }
});

test("no existing threshold rose in the rebalance (nobody is demoted)", () => {
    const old = [0, 50, 200, 500, 1_200, 3_000, 6_000, 15_000, 30_000, 80_000];
    for (let i = 0; i < old.length; i++)
        assert.ok(RANKS[i].minSun <= old[i], `rank ${i + 1}`);
});

test("Yufan at 82,259 Sunlight is Royal Botanist with World Botanist next", () => {
    const info = getRankInfo(82_259);
    assert.equal(info.name, "Royal Botanist");
    assert.equal(info.level, 12);
    assert.equal(info.next.name, "World Botanist");
    assert.equal(info.next.minSun, 110_000);
    const pct = getRankProgress(82_259);
    assert.ok(pct > 0 && pct < 100);
});

test("rank boundaries behave at the new thresholds", () => {
    assert.equal(getRankInfo(34_999).name, "Nature Sage");
    assert.equal(getRankInfo(35_000).name, "Master Botanist");
    assert.equal(getRankInfo(280_000).name, "Garden Legend");
    assert.equal(getRankInfo(999_999).next, null);
    assert.equal(getRankProgress(280_000), 100);
});
