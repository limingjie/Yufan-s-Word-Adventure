// ============================================================================
// Tiny Lander — Pure game engine, levels, physics, scoring & checkpoints
// Zero DOM/browser dependencies so Deno unit tests can import directly.
// ============================================================================

export const GAME_WIDTH = 960;
export const GAME_HEIGHT = 540;
export const FIXED_DT = 1 / 60;
export const DAILY_PLAY_LIMIT_SECONDS = 600;

export const INITIAL_LIVES = 5;
export const MAX_LIVES = 9;
export const CHECKPOINT_INTERVAL = 5;

export const TERRAIN_STEP = 12;
export const TERRAIN_COLS = 81; // 80 * 12 = 960

// Physics & fuel tuning constants
export const GRAVITY = 78; // px/s^2
export const MAIN_THRUST = 190; // px/s^2 upward
export const SIDE_THRUST = 135; // px/s^2 horizontal
export const HORIZONTAL_DAMPING = 0.996; // per 60Hz tick
export const MAX_VX = 260;
export const MAX_VY = 280;
export const MAIN_FUEL_RATE = 18; // units/sec
export const SIDE_FUEL_RATE = 7; // units/sec (main > side)

// Landing safety & star thresholds
export const SAFE_LANDING_VY = 62;
export const SAFE_LANDING_VX = 42;
export const GENTLE_LANDING_VY = 44;
export const GENTLE_LANDING_VX = 28;
export const VERY_GENTLE_LANDING_VY = 26;
export const VERY_GENTLE_LANDING_VX = 16;

// Lander collision dimensions (relative to center x, y)
export const LANDER_HALF_W = 12;
export const LANDER_TOP = 13;
export const LANDER_BOTTOM = 15;

// ----------------------------------------------------------------------------
// Pure helpers: checkpoints, lives, stars, scoring, time formatting
// ----------------------------------------------------------------------------

export function checkpointForLevel(level) {
    const lv = Math.max(1, Math.min(999, Math.floor(Number(level) || 1)));
    return Math.floor((lv - 1) / CHECKPOINT_INTERVAL) * CHECKPOINT_INTERVAL + 1;
}

export function isCheckpointClearLevel(level) {
    const lv = Math.floor(Number(level) || 0);
    return lv > 0 && lv % CHECKPOINT_INTERVAL === 0;
}

export function livesAfterLevelClear(lives, clearedLevel) {
    const cur = Math.max(0, Math.min(MAX_LIVES, Math.floor(Number(lives) || 0)));
    return isCheckpointClearLevel(clearedLevel) ? Math.min(MAX_LIVES, cur + 1) : cur;
}

export function isSafeTouchdown(vx, vy) {
    return vy >= -15 && vy <= SAFE_LANDING_VY && Math.abs(vx) <= SAFE_LANDING_VX;
}

export function computeLandingStars(vx, vy, fuel, fuelBonus) {
    if (!isSafeTouchdown(vx, vy)) return 0;
    let stars = 0;
    const absVx = Math.abs(vx);
    if (vy <= GENTLE_LANDING_VY && absVx <= GENTLE_LANDING_VX) {
        stars += 1;
    }
    if (vy <= VERY_GENTLE_LANDING_VY && absVx <= VERY_GENTLE_LANDING_VX) {
        stars += 1;
    }
    if (fuel >= fuelBonus) {
        stars += 1;
    }
    return stars;
}

export function computeLandingScore(levelScore, stars) {
    const base = Math.max(0, Math.floor(Number(levelScore) || 0));
    const s = Math.max(0, Math.min(3, Math.floor(Number(stars) || 0)));
    return base * (1 + s);
}

export function totalStarsEarned(starsByLevel) {
    if (!starsByLevel || typeof starsByLevel !== "object") return 0;
    let sum = 0;
    for (const val of Object.values(starsByLevel)) {
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) sum += Math.min(3, Math.floor(n));
    }
    return sum;
}

export function formatRemainingTime(seconds) {
    if (!Number.isFinite(seconds)) return "∞"; // daily limit set to 0 = no limit
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

// ----------------------------------------------------------------------------
// Deterministic PRNG & terrain interpolation
// ----------------------------------------------------------------------------

function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function interpolateAnchors(anchors, x) {
    if (!anchors || anchors.length === 0) return 0;
    if (x <= anchors[0][0]) return anchors[0][1];
    for (let i = 0; i < anchors.length - 1; i++) {
        const [x0, y0] = anchors[i];
        const [x1, y1] = anchors[i + 1];
        if (x <= x1) {
            const span = Math.max(1, x1 - x0);
            const t = (x - x0) / span;
            const mu = (1 - Math.cos(t * Math.PI)) / 2; // smooth cosine curve
            return y0 + (y1 - y0) * mu;
        }
    }
    return anchors[anchors.length - 1][1];
}

// ----------------------------------------------------------------------------
// 30 Designed Levels (6 progressive 5-level stages)
// ----------------------------------------------------------------------------

const DESIGNED_LEVEL_SPECS = [
    // Stage 1: Open Sky Basics (1..5)
    {
        level: 1, name: "Training Meadow",
        start: { x: 480, y: 110 }, pad: { x: 420, width: 120, y: 458 },
        fuel: 260, fuelBonus: 130, levelScore: 100, roughness: 4,
        floor: [[0, 405], [180, 445], [340, 458], [620, 458], [780, 435], [960, 395]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 2, name: "Gentle Drift",
        start: { x: 220, y: 105 }, pad: { x: 640, width: 114, y: 446 },
        fuel: 255, fuelBonus: 120, levelScore: 110, roughness: 6,
        floor: [[0, 430], [160, 415], [360, 385], [520, 442], [790, 446], [960, 390]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 3, name: "Sunlit Valley",
        start: { x: 760, y: 110 }, pad: { x: 185, width: 108, y: 462 },
        fuel: 250, fuelBonus: 115, levelScore: 120, roughness: 7,
        floor: [[0, 370], [140, 455], [330, 462], [510, 360], [720, 425], [960, 415]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 4, name: "Twin Foothills",
        start: { x: 160, y: 115 }, pad: { x: 430, width: 102, y: 436 },
        fuel: 245, fuelBonus: 110, levelScore: 130, roughness: 8,
        floor: [[0, 410], [220, 330], [380, 436], [580, 436], [740, 325], [960, 410]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 5, name: "High Plateau",
        start: { x: 790, y: 100 }, pad: { x: 432, width: 96, y: 342 },
        fuel: 240, fuelBonus: 105, levelScore: 150, roughness: 8,
        floor: [[0, 460], [220, 455], [390, 342], [570, 342], [740, 450], [960, 435]],
        ceiling: [[0, 0], [960, 0]],
    },

    // Stage 2: Mesas, Peaks & Early Overhangs (6..10)
    {
        level: 6, name: "Ridge Hop",
        start: { x: 145, y: 125 }, pad: { x: 735, width: 92, y: 444 },
        fuel: 235, fuelBonus: 98, levelScore: 160, roughness: 9,
        floor: [[0, 420], [290, 290], [490, 360], [660, 444], [870, 444], [960, 380]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 7, name: "Crater Basin",
        start: { x: 480, y: 95 }, pad: { x: 435, width: 90, y: 472 },
        fuel: 225, fuelBonus: 95, levelScore: 170, roughness: 10,
        floor: [[0, 290], [180, 330], [375, 472], [585, 472], [780, 315], [960, 285]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 8, name: "Mesa Step",
        start: { x: 820, y: 115 }, pad: { x: 155, width: 86, y: 318 },
        fuel: 230, fuelBonus: 95, levelScore: 185, roughness: 9,
        floor: [[0, 340], [120, 318], [280, 318], [460, 445], [660, 300], [960, 440]],
        ceiling: [[0, 0], [960, 0]],
    },
    {
        level: 9, name: "Sky Shelf",
        start: { x: 160, y: 130 }, pad: { x: 720, width: 84, y: 435 },
        fuel: 225, fuelBonus: 90, levelScore: 200, roughness: 10,
        floor: [[0, 440], [280, 395], [500, 305], [680, 435], [860, 435], [960, 360]],
        ceiling: [[0, 0], [320, 0], [490, 128], [670, 88], [840, 0], [960, 0]],
    },
    {
        level: 10, name: "Canyon Gate",
        start: { x: 155, y: 120 }, pad: { x: 745, width: 82, y: 448 },
        fuel: 225, fuelBonus: 90, levelScore: 220, roughness: 10,
        floor: [[0, 420], [250, 350], [440, 380], [640, 448], [880, 448], [960, 370]],
        ceiling: [[0, 0], [260, 0], [430, 165], [610, 110], [790, 0], [960, 0]],
    },

    // Stage 3: Overhangs & Arches (11..15)
    {
        level: 11, name: "Stone Arch",
        start: { x: 805, y: 120 }, pad: { x: 150, width: 80, y: 442 },
        fuel: 220, fuelBonus: 86, levelScore: 235, roughness: 10,
        floor: [[0, 380], [110, 442], [290, 442], [490, 345], [700, 415], [960, 405]],
        ceiling: [[0, 0], [330, 0], [495, 168], [660, 125], [810, 0], [960, 0]],
    },
    {
        level: 12, name: "Double Spire",
        start: { x: 480, y: 105 }, pad: { x: 760, width: 78, y: 452 },
        fuel: 220, fuelBonus: 85, levelScore: 250, roughness: 11,
        floor: [[0, 440], [230, 260], [410, 410], [610, 285], [725, 452], [960, 420]],
        ceiling: [[0, 0], [180, 75], [340, 0], [580, 0], [750, 95], [960, 65]],
    },
    {
        level: 13, name: "Bunker Pocket",
        start: { x: 165, y: 120 }, pad: { x: 445, width: 76, y: 458 },
        fuel: 215, fuelBonus: 82, levelScore: 265, roughness: 10,
        floor: [[0, 390], [260, 330], [400, 458], [565, 458], [720, 320], [960, 380]],
        ceiling: [[0, 0], [250, 90], [460, 145], [690, 105], [960, 0]],
    },
    {
        level: 14, name: "Slalom Chute",
        start: { x: 140, y: 115 }, pad: { x: 775, width: 74, y: 376 },
        fuel: 215, fuelBonus: 80, levelScore: 280, roughness: 10,
        floor: [[0, 440], [260, 315], [460, 455], [660, 376], [890, 376], [960, 330]],
        ceiling: [[0, 0], [240, 95], [465, 195], [670, 95], [960, 50]],
    },
    {
        level: 15, name: "Windy Perch",
        start: { x: 815, y: 110 }, pad: { x: 145, width: 72, y: 312 },
        fuel: 210, fuelBonus: 78, levelScore: 300, roughness: 11,
        floor: [[0, 335], [115, 312], [260, 312], [440, 440], [640, 295], [960, 425]],
        ceiling: [[0, 0], [340, 60], [560, 135], [760, 0], [960, 0]],
    },

    // Stage 4: Cavern Runs (16..20)
    {
        level: 16, name: "Cave Mouth",
        start: { x: 135, y: 130 }, pad: { x: 755, width: 70, y: 454 },
        fuel: 210, fuelBonus: 76, levelScore: 320, roughness: 10,
        floor: [[0, 415], [260, 385], [480, 355], [685, 454], [890, 454], [960, 390]],
        ceiling: [[0, 0], [210, 45], [450, 175], [700, 175], [960, 110]],
    },
    {
        level: 17, name: "Low Ceiling",
        start: { x: 790, y: 135 }, pad: { x: 155, width: 68, y: 446 },
        fuel: 205, fuelBonus: 75, levelScore: 340, roughness: 10,
        floor: [[0, 430], [120, 446], [280, 446], [470, 375], [670, 355], [960, 415]],
        ceiling: [[0, 120], [240, 145], [470, 200], [690, 180], [960, 55]],
    },
    {
        level: 18, name: "Crystal Tunnel",
        start: { x: 155, y: 245 }, pad: { x: 760, width: 66, y: 422 },
        fuel: 200, fuelBonus: 72, levelScore: 360, roughness: 9,
        floor: [[0, 420], [250, 380], [490, 360], [690, 422], [895, 422], [960, 360]],
        ceiling: [[0, 130], [240, 165], [490, 195], [730, 155], [960, 120]],
    },
    {
        level: 19, name: "Stalactite Hall",
        start: { x: 480, y: 155 }, pad: { x: 448, width: 64, y: 468 },
        fuel: 195, fuelBonus: 72, levelScore: 380, roughness: 10,
        floor: [[0, 330], [220, 385], [395, 468], [565, 468], [740, 370], [960, 320]],
        ceiling: [[0, 95], [230, 175], [410, 70], [550, 70], [730, 185], [960, 95]],
    },
    {
        level: 20, name: "Deep Vault",
        start: { x: 145, y: 165 }, pad: { x: 785, width: 64, y: 348 },
        fuel: 205, fuelBonus: 72, levelScore: 400, roughness: 10,
        floor: [[0, 430], [250, 345], [470, 445], [710, 348], [900, 348], [960, 290]],
        ceiling: [[0, 65], [250, 175], [470, 210], [720, 145], [960, 90]],
    },

    // Stage 5: Precision Peaks (21..25)
    {
        level: 21, name: "Razor Crest",
        start: { x: 825, y: 135 }, pad: { x: 452, width: 60, y: 318 },
        fuel: 195, fuelBonus: 68, levelScore: 420, roughness: 10,
        floor: [[0, 450], [220, 420], [420, 318], [545, 318], [720, 440], [960, 390]],
        ceiling: [[0, 90], [260, 165], [480, 115], [700, 170], [960, 60]],
    },
    {
        level: 22, name: "Narrow Notch",
        start: { x: 145, y: 140 }, pad: { x: 452, width: 58, y: 468 },
        fuel: 190, fuelBonus: 68, levelScore: 440, roughness: 9,
        floor: [[0, 340], [270, 305], [418, 468], [545, 468], [690, 295], [960, 345]],
        ceiling: [[0, 60], [270, 150], [480, 195], [690, 145], [960, 60]],
    },
    {
        level: 23, name: "Switchback Cave",
        start: { x: 135, y: 215 }, pad: { x: 785, width: 58, y: 452 },
        fuel: 195, fuelBonus: 66, levelScore: 460, roughness: 9,
        floor: [[0, 410], [230, 340], [450, 445], [650, 330], [745, 452], [960, 390]],
        ceiling: [[0, 100], [240, 175], [460, 235], [660, 160], [960, 120]],
    },
    {
        level: 24, name: "Cliffhanger",
        start: { x: 825, y: 150 }, pad: { x: 135, width: 56, y: 316 },
        fuel: 190, fuelBonus: 66, levelScore: 480, roughness: 9,
        floor: [[0, 350], [110, 316], [235, 316], [420, 465], [630, 310], [960, 435]],
        ceiling: [[0, 110], [260, 130], [460, 220], [670, 145], [960, 65]],
    },
    {
        level: 25, name: "Needle Eye",
        start: { x: 480, y: 115 }, pad: { x: 454, width: 54, y: 468 },
        fuel: 185, fuelBonus: 65, levelScore: 500, roughness: 8,
        floor: [[0, 290], [250, 315], [424, 468], [538, 468], [710, 310], [960, 285]],
        ceiling: [[0, 90], [290, 175], [415, 225], [545, 225], [670, 175], [960, 90]],
    },

    // Stage 6: Ace Pilot Gauntlet (26..30)
    {
        level: 26, name: "Serpent Gorge",
        start: { x: 130, y: 195 }, pad: { x: 790, width: 54, y: 344 },
        fuel: 190, fuelBonus: 64, levelScore: 525, roughness: 9,
        floor: [[0, 420], [230, 330], [450, 450], [660, 344], [895, 344], [960, 285]],
        ceiling: [[0, 85], [230, 175], [460, 235], [680, 165], [960, 115]],
    },
    {
        level: 27, name: "Skyline Drop",
        start: { x: 825, y: 120 }, pad: { x: 145, width: 52, y: 464 },
        fuel: 185, fuelBonus: 62, levelScore: 550, roughness: 9,
        floor: [[0, 380], [115, 464], [240, 464], [430, 295], [650, 390], [960, 360]],
        ceiling: [[0, 120], [260, 185], [460, 145], [680, 210], [960, 50]],
    },
    {
        level: 28, name: "Iron Corridor",
        start: { x: 140, y: 235 }, pad: { x: 795, width: 50, y: 438 },
        fuel: 185, fuelBonus: 60, levelScore: 575, roughness: 8,
        floor: [[0, 405], [240, 385], [480, 365], [720, 438], [895, 438], [960, 385]],
        ceiling: [[0, 140], [240, 215], [480, 210], [720, 185], [960, 135]],
    },
    {
        level: 29, name: "Falcon Ledge",
        start: { x: 810, y: 155 }, pad: { x: 456, width: 48, y: 314 },
        fuel: 180, fuelBonus: 58, levelScore: 600, roughness: 8,
        floor: [[0, 445], [230, 415], [426, 314], [534, 314], [725, 440], [960, 370]],
        ceiling: [[0, 110], [250, 200], [480, 155], [710, 210], [960, 70]],
    },
    {
        level: 30, name: "Commander Finale",
        start: { x: 135, y: 155 }, pad: { x: 795, width: 48, y: 456 },
        fuel: 185, fuelBonus: 58, levelScore: 650, roughness: 9,
        floor: [[0, 390], [230, 320], [435, 445], [630, 305], [755, 456], [890, 456], [960, 355]],
        ceiling: [[0, 75], [230, 165], [440, 225], [640, 150], [800, 180], [960, 110]],
    },
];

function buildProceduralSpec(level) {
    const rng = mulberry32(level * 2654435761 + 17);
    const tier = Math.min(1.0, (level - 30) / 50); // scales gradually 31..80+

    const padWidth = Math.round(52 - tier * 10); // 52 down to 42
    const leftStart = level % 2 === 1;
    const startX = leftStart ? Math.round(120 + rng() * 90) : Math.round(750 + rng() * 90);
    const padX = leftStart
        ? Math.round(670 + rng() * (220 - padWidth))
        : Math.round(70 + rng() * 200);
    const padY = Math.round(315 + rng() * 155);

    const floor = [];
    const ceiling = [];
    const segs = 6;
    for (let i = 0; i <= segs; i++) {
        const ax = Math.round((i / segs) * GAME_WIDTH);
        let fy = Math.round(300 + rng() * 165);
        // Pull floor anchors near pad toward pad.y
        if (Math.abs(ax - (padX + padWidth / 2)) < 110) fy = padY;
        floor.push([ax, fy]);

        const hasCeil = rng() < 0.72 + tier * 0.25;
        const cy = hasCeil ? Math.round(65 + rng() * (115 + tier * 40)) : 0;
        ceiling.push([ax, cy]);
    }

    const travelDist = Math.abs(startX - (padX + padWidth / 2));
    const startY = Math.round(Math.max(105, Math.min(220, ceiling[leftStart ? 1 : segs - 1][1] + 55)));
    const fuel = Math.round(175 + (travelDist / 960) * 35 - tier * 18);
    const fuelBonus = Math.round(fuel * 0.34);

    return {
        level,
        name: `Sector ${level}`,
        isProcedural: true,
        start: { x: startX, y: startY },
        pad: { x: padX, width: padWidth, y: padY },
        fuel,
        fuelBonus,
        levelScore: 650 + (level - 30) * 25,
        roughness: 9,
        floor,
        ceiling,
    };
}

export function buildLevel(levelNumber) {
    const lv = Math.max(1, Math.min(999, Math.floor(Number(levelNumber) || 1)));
    const spec = lv <= DESIGNED_LEVEL_SPECS.length
        ? DESIGNED_LEVEL_SPECS[lv - 1]
        : buildProceduralSpec(lv);

    const floorY = new Array(TERRAIN_COLS);
    const ceilingY = new Array(TERRAIN_COLS);

    const padStart = spec.pad.x;
    const padEnd = spec.pad.x + spec.pad.width;
    const padCenter = (padStart + padEnd) / 2;

    for (let i = 0; i < TERRAIN_COLS; i++) {
        const x = i * TERRAIN_STEP;
        let fy = interpolateAnchors(spec.floor, x);
        let cy = interpolateAnchors(spec.ceiling, x);

        // Add subtle deterministic rocky detail away from the pad
        const distToPad = x < padStart ? padStart - x : x > padEnd ? x - padEnd : 0;
        const padBlend = Math.min(1, distToPad / 36);
        const ripple = Math.sin(i * 0.85 + lv * 1.7) * spec.roughness
            + Math.cos(i * 1.9 - lv * 0.9) * (spec.roughness * 0.45);
        fy = fy + ripple * padBlend;

        if (cy > 8) {
            const ceilRipple = Math.sin(i * 0.75 + lv * 2.1) * (spec.roughness * 0.8);
            cy = Math.max(0, cy + ceilRipple);
        }

        // Flatten pad + bracketing grid columns so sampleTerrainY is exact across the pad
        if (x >= padStart - TERRAIN_STEP && x <= padEnd + TERRAIN_STEP) {
            fy = spec.pad.y;
        } else if (distToPad < 36) {
            const blend = distToPad / 36;
            fy = spec.pad.y * (1 - blend) + fy * blend;
        }

        // Guarantee clearance above landing pad
        if (x >= padStart - 24 && x <= padEnd + 24) {
            cy = Math.min(cy, spec.pad.y - 96);
        }

        // Guarantee clearance around start position
        if (Math.abs(x - spec.start.x) <= 48) {
            if (x < padStart - TERRAIN_STEP || x > padEnd + TERRAIN_STEP) {
                fy = Math.max(fy, spec.start.y + 62);
            }
            cy = Math.min(cy, spec.start.y - 44);
        }

        // Guarantee navigable corridor along X span from start to pad (never alter pad height)
        const minSpan = Math.min(spec.start.x, padCenter) - 24;
        const maxSpan = Math.max(spec.start.x, padCenter) + 24;
        if (x >= minSpan && x <= maxSpan && fy - cy < 76) {
            if (x >= padStart - TERRAIN_STEP && x <= padEnd + TERRAIN_STEP) {
                cy = Math.max(0, fy - 96);
            } else {
                const mid = (fy + cy) / 2;
                cy = Math.max(0, mid - 38);
                fy = Math.min(GAME_HEIGHT - 14, mid + 38);
            }
        }

        floorY[i] = Math.round(Math.max(120, Math.min(GAME_HEIGHT - 12, fy)));
        ceilingY[i] = Math.round(Math.max(0, Math.min(floorY[i] - 58, cy)));
    }

    return {
        level: lv,
        name: spec.name,
        isProcedural: !!spec.isProcedural,
        start: { ...spec.start },
        pad: { ...spec.pad },
        fuel: spec.fuel,
        fuelBonus: spec.fuelBonus,
        levelScore: spec.levelScore,
        floorY,
        ceilingY,
    };
}

// ----------------------------------------------------------------------------
// Terrain sampling & physics simulation
// ----------------------------------------------------------------------------

export function sampleTerrainY(arr, x) {
    const clampedX = Math.max(0, Math.min(GAME_WIDTH, x));
    const exactIdx = clampedX / TERRAIN_STEP;
    const i0 = Math.floor(exactIdx);
    const i1 = Math.min(TERRAIN_COLS - 1, i0 + 1);
    const frac = exactIdx - i0;
    return arr[i0] + (arr[i1] - arr[i0]) * frac;
}

export function createInitialLanderState(levelData) {
    return {
        x: levelData.start.x,
        y: levelData.start.y,
        vx: 0,
        vy: 0,
        fuel: levelData.fuel,
        thrustMain: false,
        thrustLeft: false,
        thrustRight: false,
    };
}

export function stepLander(state, levelData, input, dt = FIXED_DT) {
    const hasFuel = state.fuel > 0;
    const mainActive = Boolean(hasFuel && input?.main);
    const hDir = hasFuel ? ((input?.right ? 1 : 0) - (input?.left ? 1 : 0)) : 0;

    let fuelUsed = 0;
    if (mainActive) fuelUsed += MAIN_FUEL_RATE * dt;
    if (hDir !== 0) fuelUsed += SIDE_FUEL_RATE * dt;

    const nextFuel = Math.max(0, state.fuel - fuelUsed);

    let vx = state.vx + hDir * SIDE_THRUST * dt;
    let vy = state.vy + GRAVITY * dt - (mainActive ? MAIN_THRUST * dt : 0);

    // Subtle horizontal damping for touch friendliness
    vx *= Math.pow(HORIZONTAL_DAMPING, dt * 60);
    if (Math.abs(vx) < 0.05 && hDir === 0) vx = 0;

    vx = Math.max(-MAX_VX, Math.min(MAX_VX, vx));
    vy = Math.max(-MAX_VY, Math.min(MAX_VY, vy));

    let x = state.x + vx * dt;
    const y = state.y + vy * dt;

    // Gentle side screen bounds
    if (x < LANDER_HALF_W) {
        x = LANDER_HALF_W;
        vx = 0;
    } else if (x > GAME_WIDTH - LANDER_HALF_W) {
        x = GAME_WIDTH - LANDER_HALF_W;
        vx = 0;
    }

    const nextState = {
        x,
        y,
        vx,
        vy,
        fuel: nextFuel,
        thrustMain: mainActive,
        thrustLeft: hDir < 0,
        thrustRight: hDir > 0,
    };

    // Check landing pad touchdown first
    const pad = levelData.pad;
    const leftSkid = x - (LANDER_HALF_W - 2);
    const rightSkid = x + (LANDER_HALF_W - 2);
    const onPadX = leftSkid >= pad.x - 2 && rightSkid <= pad.x + pad.width + 2;
    const prevBottom = state.y + LANDER_BOTTOM;
    const nextBottom = y + LANDER_BOTTOM;

    if (onPadX && nextBottom >= pad.y && prevBottom <= pad.y + 14) {
        if (isSafeTouchdown(vx, vy)) {
            return {
                state: {
                    ...nextState,
                    y: pad.y - LANDER_BOTTOM,
                    vx: 0,
                    vy: 0,
                    thrustMain: false,
                    thrustLeft: false,
                    thrustRight: false,
                },
                outcome: "landed",
            };
        }
        return {
            state: {
                ...nextState,
                y: pad.y - LANDER_BOTTOM,
                thrustMain: false,
                thrustLeft: false,
                thrustRight: false,
            },
            outcome: "crashed",
            reason: "Too fast for safe touchdown!",
        };
    }

    // Check ceiling / top-edge collision
    if (y - LANDER_TOP <= 0) {
        return { state: nextState, outcome: "crashed", reason: "Hit upper boundary!" };
    }
    const topChecks = [
        [x - 8, y - LANDER_TOP],
        [x, y - LANDER_TOP],
        [x + 8, y - LANDER_TOP],
        [x - LANDER_HALF_W, y],
        [x + LANDER_HALF_W, y],
    ];
    for (const [cx, cy] of topChecks) {
        const ceilY = sampleTerrainY(levelData.ceilingY, cx);
        if (ceilY > 0 && cy <= ceilY) {
            return { state: nextState, outcome: "crashed", reason: "Ceiling impact!" };
        }
    }

    // Check floor terrain collision
    const floorChecks = [
        [x - (LANDER_HALF_W - 2), y + LANDER_BOTTOM],
        [x, y + LANDER_BOTTOM],
        [x + (LANDER_HALF_W - 2), y + LANDER_BOTTOM],
        [x - LANDER_HALF_W, y + 4],
        [x + LANDER_HALF_W, y + 4],
    ];
    for (const [fx, fy] of floorChecks) {
        if (fy >= sampleTerrainY(levelData.floorY, fx)) {
            return { state: nextState, outcome: "crashed", reason: "Terrain impact!" };
        }
    }

    return { state: nextState, outcome: "flying" };
}
