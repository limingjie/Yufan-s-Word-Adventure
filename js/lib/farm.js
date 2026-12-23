// Farm crops: pure catalog + deterministic math (no DB, no DOM).
// Prices/sizes follow Yufan's spec: small buy 2-4 -> 2x2, sell 2-7;
// medium buy 5-10 -> 3x3, sell 7-15; big buy 10-20 -> 4x4, sell 15-30.
// Every seed starts on 1x1 but reserves its final footprint at planting.
// Smaller crops grow faster (4 / 6 / 9 days). Yield is 1-20 per crop.
// Deterministic hash matches farm_hash32 in the SQL so the collect RPC
// produces exactly the yield/prices the UI previewed.
export const CARGO_PLANE_COST = 500;
export const MAX_CARGO_ITEMS = 50;

export const FARM_CROPS = [
    {
        "code": "carrot",
        "name": "Carrot",
        "icon": "🥕",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 2,
        "sellMin": 2,
        "sellMax": 7,
        "yieldMin": 1,
        "yieldMax": 6,
        "form": "root",
        "fruitColor": "#e8730c",
        "leafColor": "#3f9e4d",
        "fruitShape": "long"
    },
    {
        "code": "radish",
        "name": "Radish",
        "icon": "🌱",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 2,
        "sellMin": 2,
        "sellMax": 6,
        "yieldMin": 1,
        "yieldMax": 8,
        "form": "root",
        "fruitColor": "#e8e3d8",
        "leafColor": "#4caf50",
        "fruitShape": "round"
    },
    {
        "code": "potato",
        "name": "Potato",
        "icon": "🥔",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 3,
        "sellMin": 3,
        "sellMax": 7,
        "yieldMin": 2,
        "yieldMax": 8,
        "form": "root",
        "fruitColor": "#b08954",
        "leafColor": "#57a639",
        "fruitShape": "oval"
    },
    {
        "code": "onion",
        "name": "Onion",
        "icon": "🧅",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 3,
        "sellMin": 3,
        "sellMax": 6,
        "yieldMin": 2,
        "yieldMax": 9,
        "form": "root",
        "fruitColor": "#d9c7e7",
        "leafColor": "#66bb6a",
        "fruitShape": "round"
    },
    {
        "code": "garlic",
        "name": "Garlic",
        "icon": "🧄",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 2,
        "sellMin": 2,
        "sellMax": 5,
        "yieldMin": 1,
        "yieldMax": 7,
        "form": "root",
        "fruitColor": "#f2ead8",
        "leafColor": "#81c784",
        "fruitShape": "round"
    },
    {
        "code": "beet",
        "name": "Beetroot",
        "icon": "🫜",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 3,
        "sellMin": 3,
        "sellMax": 7,
        "yieldMin": 2,
        "yieldMax": 10,
        "form": "root",
        "fruitColor": "#a4133c",
        "leafColor": "#43a047",
        "fruitShape": "round"
    },
    {
        "code": "lettuce",
        "name": "Lettuce",
        "icon": "🥬",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 2,
        "sellMin": 2,
        "sellMax": 6,
        "yieldMin": 1,
        "yieldMax": 7,
        "form": "leafy",
        "fruitColor": "#8fd14f",
        "leafColor": "#7ac74f",
        "fruitShape": "leaf"
    },
    {
        "code": "cabbage",
        "name": "Cabbage",
        "icon": "🥬",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 3,
        "sellMin": 4,
        "sellMax": 7,
        "yieldMin": 2,
        "yieldMax": 9,
        "form": "leafy",
        "fruitColor": "#a5d6a7",
        "leafColor": "#66bb6a",
        "fruitShape": "round"
    },
    {
        "code": "spinach",
        "name": "Spinach",
        "icon": "🌿",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 2,
        "sellMin": 3,
        "sellMax": 5,
        "yieldMin": 1,
        "yieldMax": 8,
        "form": "leafy",
        "fruitColor": "#2e7d32",
        "leafColor": "#2e7d32",
        "fruitShape": "leaf"
    },
    {
        "code": "pea",
        "name": "Pea",
        "icon": "🫛",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 3,
        "sellMin": 4,
        "sellMax": 7,
        "yieldMin": 3,
        "yieldMax": 12,
        "form": "vine",
        "fruitColor": "#7ed957",
        "leafColor": "#43a047",
        "fruitShape": "pod"
    },
    {
        "code": "cucumber",
        "name": "Cucumber",
        "icon": "🥒",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 4,
        "sellMin": 4,
        "sellMax": 7,
        "yieldMin": 3,
        "yieldMax": 12,
        "form": "vine",
        "fruitColor": "#2f9e44",
        "leafColor": "#388e3c",
        "fruitShape": "long"
    },
    {
        "code": "strawberry",
        "name": "Strawberry",
        "icon": "🍓",
        "size": "small",
        "footprint": 2,
        "growDays": 4,
        "buy": 4,
        "sellMin": 4,
        "sellMax": 7,
        "yieldMin": 4,
        "yieldMax": 14,
        "form": "bush",
        "fruitColor": "#e63946",
        "leafColor": "#43a047",
        "fruitShape": "oval"
    },
    {
        "code": "tomato",
        "name": "Tomato",
        "icon": "🍅",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 6,
        "sellMin": 7,
        "sellMax": 12,
        "yieldMin": 4,
        "yieldMax": 14,
        "form": "bush",
        "fruitColor": "#e63946",
        "leafColor": "#388e3c",
        "fruitShape": "round"
    },
    {
        "code": "pepper",
        "name": "Bell Pepper",
        "icon": "🫑",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 6,
        "sellMin": 8,
        "sellMax": 13,
        "yieldMin": 4,
        "yieldMax": 14,
        "form": "bush",
        "fruitColor": "#f4a261",
        "leafColor": "#2e7d32",
        "fruitShape": "round"
    },
    {
        "code": "eggplant",
        "name": "Eggplant",
        "icon": "🍆",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 7,
        "sellMin": 8,
        "sellMax": 13,
        "yieldMin": 3,
        "yieldMax": 12,
        "form": "bush",
        "fruitColor": "#6a4c93",
        "leafColor": "#2e7d32",
        "fruitShape": "long"
    },
    {
        "code": "corn",
        "name": "Corn",
        "icon": "🌽",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 5,
        "sellMin": 7,
        "sellMax": 11,
        "yieldMin": 3,
        "yieldMax": 10,
        "form": "leafy",
        "fruitColor": "#ffd23f",
        "leafColor": "#57a639",
        "fruitShape": "ear"
    },
    {
        "code": "broccoli",
        "name": "Broccoli",
        "icon": "🥦",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 6,
        "sellMin": 8,
        "sellMax": 12,
        "yieldMin": 2,
        "yieldMax": 8,
        "form": "leafy",
        "fruitColor": "#2e7d32",
        "leafColor": "#43a047",
        "fruitShape": "head"
    },
    {
        "code": "cauliflower",
        "name": "Cauliflower",
        "icon": "🥦",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 6,
        "sellMin": 8,
        "sellMax": 12,
        "yieldMin": 2,
        "yieldMax": 8,
        "form": "leafy",
        "fruitColor": "#f1fa8c",
        "leafColor": "#66bb6a",
        "fruitShape": "head"
    },
    {
        "code": "zucchini",
        "name": "Zucchini",
        "icon": "🥒",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 7,
        "sellMin": 9,
        "sellMax": 14,
        "yieldMin": 4,
        "yieldMax": 15,
        "form": "vine",
        "fruitColor": "#386641",
        "leafColor": "#2e7d32",
        "fruitShape": "long"
    },
    {
        "code": "bean",
        "name": "Green Bean",
        "icon": "🫘",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 5,
        "sellMin": 8,
        "sellMax": 12,
        "yieldMin": 5,
        "yieldMax": 16,
        "form": "vine",
        "fruitColor": "#43aa8b",
        "leafColor": "#388e3c",
        "fruitShape": "pod"
    },
    {
        "code": "melon",
        "name": "Melon",
        "icon": "🍈",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 8,
        "sellMin": 9,
        "sellMax": 14,
        "yieldMin": 2,
        "yieldMax": 7,
        "form": "gourd",
        "fruitColor": "#b7e4c7",
        "leafColor": "#40916c",
        "fruitShape": "round"
    },
    {
        "code": "grape",
        "name": "Grape",
        "icon": "🍇",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 9,
        "sellMin": 10,
        "sellMax": 15,
        "yieldMin": 6,
        "yieldMax": 18,
        "form": "vine",
        "fruitColor": "#7b2cbf",
        "leafColor": "#2e7d32",
        "fruitShape": "cluster"
    },
    {
        "code": "sunflower",
        "name": "Sunflower",
        "icon": "🌻",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 5,
        "sellMin": 7,
        "sellMax": 11,
        "yieldMin": 2,
        "yieldMax": 9,
        "form": "leafy",
        "fruitColor": "#ffb703",
        "leafColor": "#588157",
        "fruitShape": "head"
    },
    {
        "code": "blueberry",
        "name": "Blueberry",
        "icon": "🫐",
        "size": "medium",
        "footprint": 3,
        "growDays": 6,
        "buy": 8,
        "sellMin": 9,
        "sellMax": 14,
        "yieldMin": 6,
        "yieldMax": 18,
        "form": "bush",
        "fruitColor": "#3a5a97",
        "leafColor": "#386641",
        "fruitShape": "cluster"
    },
    {
        "code": "pumpkin",
        "name": "Pumpkin",
        "icon": "🎃",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 12,
        "sellMin": 16,
        "sellMax": 26,
        "yieldMin": 2,
        "yieldMax": 8,
        "form": "gourd",
        "fruitColor": "#f77f00",
        "leafColor": "#386641",
        "fruitShape": "round"
    },
    {
        "code": "watermelon",
        "name": "Watermelon",
        "icon": "🍉",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 14,
        "sellMin": 18,
        "sellMax": 28,
        "yieldMin": 2,
        "yieldMax": 7,
        "form": "gourd",
        "fruitColor": "#2d6a4f",
        "leafColor": "#1b4332",
        "fruitShape": "oval"
    },
    {
        "code": "apple",
        "name": "Apple Tree",
        "icon": "🍎",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 16,
        "sellMin": 20,
        "sellMax": 30,
        "yieldMin": 6,
        "yieldMax": 18,
        "form": "tree",
        "fruitColor": "#e63946",
        "leafColor": "#2e7d32",
        "fruitShape": "round"
    },
    {
        "code": "pear",
        "name": "Pear Tree",
        "icon": "🍐",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 15,
        "sellMin": 19,
        "sellMax": 29,
        "yieldMin": 6,
        "yieldMax": 18,
        "form": "tree",
        "fruitColor": "#a7c957",
        "leafColor": "#386641",
        "fruitShape": "oval"
    },
    {
        "code": "peach",
        "name": "Peach Tree",
        "icon": "🍑",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 16,
        "sellMin": 20,
        "sellMax": 30,
        "yieldMin": 5,
        "yieldMax": 16,
        "form": "tree",
        "fruitColor": "#ffb4a2",
        "leafColor": "#2e7d32",
        "fruitShape": "round"
    },
    {
        "code": "orange",
        "name": "Orange Tree",
        "icon": "🍊",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 17,
        "sellMin": 20,
        "sellMax": 30,
        "yieldMin": 6,
        "yieldMax": 18,
        "form": "tree",
        "fruitColor": "#fb8500",
        "leafColor": "#1b4332",
        "fruitShape": "round"
    },
    {
        "code": "lemon",
        "name": "Lemon Tree",
        "icon": "🍋",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 15,
        "sellMin": 18,
        "sellMax": 27,
        "yieldMin": 6,
        "yieldMax": 18,
        "form": "tree",
        "fruitColor": "#ffd60a",
        "leafColor": "#2e7d32",
        "fruitShape": "oval"
    },
    {
        "code": "cherry",
        "name": "Cherry Tree",
        "icon": "🍒",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 18,
        "sellMin": 20,
        "sellMax": 30,
        "yieldMin": 8,
        "yieldMax": 20,
        "form": "tree",
        "fruitColor": "#9d0208",
        "leafColor": "#1b4332",
        "fruitShape": "cluster"
    },
    {
        "code": "pineapple",
        "name": "Pineapple",
        "icon": "🍍",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 11,
        "sellMin": 16,
        "sellMax": 25,
        "yieldMin": 2,
        "yieldMax": 8,
        "form": "bush",
        "fruitColor": "#ffd23f",
        "leafColor": "#2f9e44",
        "fruitShape": "oval"
    },
    {
        "code": "banana",
        "name": "Banana Tree",
        "icon": "🍌",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 14,
        "sellMin": 18,
        "sellMax": 28,
        "yieldMin": 5,
        "yieldMax": 16,
        "form": "tree",
        "fruitColor": "#ffe45e",
        "leafColor": "#40916c",
        "fruitShape": "long"
    },
    {
        "code": "coconut",
        "name": "Coconut Palm",
        "icon": "🥥",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 19,
        "sellMin": 20,
        "sellMax": 30,
        "yieldMin": 4,
        "yieldMax": 14,
        "form": "tree",
        "fruitColor": "#8d6e63",
        "leafColor": "#2e7d32",
        "fruitShape": "round"
    },
    {
        "code": "avocado",
        "name": "Avocado Tree",
        "icon": "🥑",
        "size": "big",
        "footprint": 4,
        "growDays": 9,
        "buy": 18,
        "sellMin": 20,
        "sellMax": 30,
        "yieldMin": 4,
        "yieldMax": 15,
        "form": "tree",
        "fruitColor": "#386641",
        "leafColor": "#1b4332",
        "fruitShape": "oval"
    }
];

export const FARM_CROP_BY_CODE = Object.fromEntries(FARM_CROPS.map((c) => [c.code, c]));

export function seedCodeForCrop(code) { return `seed_${code}`; }
export function cropCodeFromSeedCode(code) {
    return typeof code === "string" && code.startsWith("seed_") ? code.slice(5) : null;
}
export function cropDef(cropOrCode) {
    if (!cropOrCode) return null;
    if (typeof cropOrCode === "string") return FARM_CROP_BY_CODE[cropOrCode] || FARM_CROP_BY_CODE[cropCodeFromSeedCode(cropOrCode)] || null;
    return FARM_CROP_BY_CODE[cropOrCode.code || cropOrCode.crop_code] || cropOrCode;
}

function hash32(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}
export function deterministicYield(cropOrCode, id) {
    const c = cropDef(cropOrCode); if (!c) return 0;
    const span = c.yieldMax - c.yieldMin + 1;
    return c.yieldMin + (hash32(`${c.code}:${id}:yield`) % span);
}
export function deterministicSellPrice(cropOrCode, id) {
    const c = cropDef(cropOrCode); if (!c) return 0;
    const span = c.sellMax - c.sellMin + 1;
    return c.sellMin + (hash32(`${c.code}:${id}:sell`) % span);
}

// Stage from whole local days since planting. Fruiting is the last third.
export function cropStage(cropOrCode, plantedAt, now = new Date()) {
    const c = cropDef(cropOrCode);
    const grow = c ? c.growDays : 0;
    const start = plantedAt ? new Date(plantedAt) : now;
    const ageDays = Math.max(0, Math.floor((new Date(now) - start) / 86400000));
    let stage = "seed";
    if (ageDays >= grow && grow > 0) stage = "ripe";
    else if (ageDays >= Math.max(2, grow - Math.ceil(grow / 3))) stage = "fruiting";
    else if (ageDays >= 2) stage = "plant";
    else if (ageDays >= 1) stage = "sprout";
    const progress = grow > 0 ? Math.min(1, ageDays / grow) : 1;
    const side = c ? c.footprint : 1;
    return { stage, ageDays, daysLeft: Math.max(0, grow - ageDays), ripe: stage === "ripe", progress, scaleCells: 1 + (side - 1) * progress };
}

// Final-footprint cells for an anchor, matching the garden convention:
// start = anchor - floor(n/2) on both axes.
export function farmFootprintCells(cropOrCode, col, row) {
    const c = cropDef(cropOrCode); const n = c ? c.footprint : 1;
    const c0 = col - Math.floor(n / 2), r0 = row - Math.floor(n / 2);
    const cells = [];
    for (let dc = 0; dc < n; dc++) for (let dr = 0; dr < n; dr++) cells.push({ col: c0 + dc, row: r0 + dr });
    return cells;
}

// items: [{ sell_price }] (or { price }). Renting the plane costs half the
// gross (rounded down); an owned plane flies free.
export function saleQuote(items, planeOwned) {
    const gross = (items || []).reduce((s, i) => s + (i.sell_price ?? i.price ?? 0), 0);
    const rent = planeOwned ? 0 : Math.floor(gross / 2);
    return { gross, rent, net: gross - rent, count: (items || []).length, planeOwned: !!planeOwned };
}
