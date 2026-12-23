import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    FARM_CROPS, FARM_CROP_BY_CODE, CARGO_PLANE_COST, MAX_CARGO_ITEMS,
    cropStage, deterministicYield, deterministicSellPrice, saleQuote,
    farmFootprintCells, seedCodeForCrop, cropCodeFromSeedCode,
} from "../js/lib/farm.js";
import { SHOP, isOneOffItem } from "../js/lib/coins.js";

const TIERS = {
    small: { buy: [2, 4], footprint: 2, growDays: 4, sell: [2, 7] },
    medium: { buy: [5, 10], footprint: 3, growDays: 6, sell: [7, 15] },
    big: { buy: [10, 20], footprint: 4, growDays: 9, sell: [15, 30] },
};

test("catalog: at least 30 crops, tiers follow the price/size/speed spec", () => {
    assert.ok(FARM_CROPS.length >= 30);
    const byTier = { small: 0, medium: 0, big: 0 };
    for (const c of FARM_CROPS) {
        const t = TIERS[c.size];
        assert.ok(t, `${c.code} tier`);
        byTier[c.size]++;
        assert.ok(c.buy >= t.buy[0] && c.buy <= t.buy[1], `${c.code} buy ${c.buy}`);
        assert.equal(c.footprint, t.footprint, `${c.code} footprint`);
        assert.equal(c.growDays, t.growDays, `${c.code} growDays`);
        assert.ok(c.sellMin >= t.sell[0] && c.sellMax <= t.sell[1] && c.sellMin < c.sellMax, `${c.code} sell`);
        assert.ok(c.yieldMin >= 1 && c.yieldMax <= 20 && c.yieldMin <= c.yieldMax, `${c.code} yield 1-20`);
        assert.ok(c.name && c.icon && c.form && c.fruitColor && c.leafColor && c.fruitShape, `${c.code} model fields`);
        assert.equal(FARM_CROP_BY_CODE[c.code], c);
    }
    assert.ok(byTier.small >= 10 && byTier.medium >= 10 && byTier.big >= 10, JSON.stringify(byTier));
    assert.equal(CARGO_PLANE_COST, 500);
    assert.equal(MAX_CARGO_ITEMS, 50);
});

test("seed code round trip", () => {
    for (const c of FARM_CROPS) {
        assert.equal(seedCodeForCrop(c.code), `seed_${c.code}`);
        assert.equal(cropCodeFromSeedCode(`seed_${c.code}`), c.code);
    }
    assert.equal(cropCodeFromSeedCode("house"), null);
});

test("stages: seed, sprout, plant, fruiting, ripe — smaller grows faster", () => {
    const t0 = new Date("2026-01-01T12:00:00Z");
    const at = (crop, d) => cropStage(crop, t0, new Date(t0.getTime() + d * 86400000)).stage;
    for (const c of FARM_CROPS) {
        assert.equal(at(c, 0), "seed", c.code);
        assert.equal(at(c, 1), "sprout", c.code);
        assert.equal(at(c, 2), c.growDays <= 4 ? "fruiting" : "plant", c.code);
        assert.equal(at(c, c.growDays - 1) === "ripe", false, c.code);
        const ripe = cropStage(c, t0, new Date(t0.getTime() + c.growDays * 86400000));
        assert.equal(ripe.stage, "ripe", c.code);
        assert.equal(ripe.daysLeft, 0);
        assert.equal(ripe.scaleCells, c.footprint);
        assert.equal(cropStage(c, t0, t0).scaleCells, 1);
    }
    assert.ok(FARM_CROP_BY_CODE.carrot.growDays < FARM_CROP_BY_CODE.tomato.growDays);
    assert.ok(FARM_CROP_BY_CODE.tomato.growDays < FARM_CROP_BY_CODE.apple.growDays);
});

test("deterministic yield and sell price stay in range and vary", () => {
    for (const c of FARM_CROPS) {
        const yields = new Set(), prices = new Set();
        for (let i = 0; i < 200; i++) {
            const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
            const y = deterministicYield(c, id), p = deterministicSellPrice(c, id);
            assert.ok(y >= c.yieldMin && y <= c.yieldMax, `${c.code} yield ${y}`);
            assert.ok(p >= c.sellMin && p <= c.sellMax, `${c.code} price ${p}`);
            assert.equal(deterministicYield(c, id), y);
            yields.add(y); prices.add(p);
        }
        assert.ok(yields.size > 1 && prices.size > 1, `${c.code} varies`);
    }
});

test("sale quote: rent is half rounded down, owned flies free", () => {
    const items = [{ sell_price: 60 }, { sell_price: 41 }];
    assert.deepEqual(saleQuote(items, false), { gross: 101, rent: 50, net: 51, count: 2, planeOwned: false });
    assert.deepEqual(saleQuote(items, true), { gross: 101, rent: 0, net: 101, count: 2, planeOwned: true });
});

test("footprint cells use the garden anchor convention", () => {
    assert.deepEqual(farmFootprintCells("carrot", 10, 10).map((c) => `${c.col},${c.row}`),
        ["9,9", "9,10", "10,9", "10,10"]);
    assert.equal(farmFootprintCells("tomato", 10, 10).length, 9);
    assert.equal(farmFootprintCells("apple", 10, 10)[0].col, 8);
    assert.equal(farmFootprintCells("apple", 10, 10).length, 16);
});

test("shop: every seed labeled with price/size/days/yield/sell, cargo plane 500 one-off", () => {
    for (const c of FARM_CROPS) {
        const e = SHOP[`seed_${c.code}`];
        assert.ok(e, c.code);
        assert.equal(e.cost, c.buy);
        assert.equal(e.cat, "farm");
        assert.equal(e.farmSeed, true);
        assert.deepEqual(e.footprint, [c.footprint, c.footprint]);
        for (const frag of [`${c.footprint}×${c.footprint}`, `${c.growDays} days`, `${c.sellMin}–${c.sellMax}`])
            assert.ok(e.desc.includes(frag), `${c.code} desc has ${frag}`);
    }
    assert.equal(SHOP.cargoplane.cost, 500);
    assert.equal(SHOP.cargoplane.cargoPlane, true);
    assert.equal(isOneOffItem("cargoplane"), true);
});

test("SQL catalog in SUPABASE_SETUP.sql matches the JS catalog exactly", () => {
    const sql = readFileSync(new URL("../sql/SUPABASE_SETUP.sql", import.meta.url), "utf8");
    const rows = [...sql.matchAll(/\('([a-z]+)',(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/g)]
        .map((m) => ({ code: m[1], footprint: +m[2], growDays: +m[3], sellMin: +m[4], sellMax: +m[5], yieldMin: +m[6], yieldMax: +m[7] }));
    assert.equal(rows.length, FARM_CROPS.length);
    for (const c of FARM_CROPS) {
        const r = rows.find((x) => x.code === c.code);
        assert.ok(r, `${c.code} in SQL`);
        assert.deepEqual(
            { footprint: r.footprint, growDays: r.growDays, sellMin: r.sellMin, sellMax: r.sellMax, yieldMin: r.yieldMin, yieldMax: r.yieldMax },
            { footprint: c.footprint, growDays: c.growDays, sellMin: c.sellMin, sellMax: c.sellMax, yieldMin: c.yieldMin, yieldMax: c.yieldMax },
            c.code);
    }
    for (const frag of ["farm_plant_crop", "farm_collect_crop", "farm_sell_harvest", "ON DELETE RESTRICT"])
        assert.ok(sql.includes(frag), frag);
});
