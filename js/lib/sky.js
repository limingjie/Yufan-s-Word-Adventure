// ============================================================================
// sky.js — time-of-day sky + climate (weather) for the Word Garden
// ============================================================================
// The sky follows the learner's LOCAL time by default (Auto): colours and
// 3D lighting interpolate continuously between hourly keyframes (dawn →
// morning → midday → afternoon → dusk → night). Rank no longer tints the
// sky. Manual Day/Night overrides and weather (clear/cloudy/rain/snow/candy) are
// chosen in the climate popover and persisted per browser. No external
// weather API, no location permission.

const LS_KEY = "gardenClimate";
const LEGACY_THEME_KEY = "wordAdventureGardenTheme";

// Keyframes: [hour, skyTop, skyHorizon, ambient, ambientColour, sun, sunColour, nightFactor, label]
const KEYFRAMES = [
    [0, "#0b1533", "#1d2c52", 0.52, "#aebfff", 0.42, "#bfd4ff", 1, "Night"],
    [4.5, "#101d42", "#2c3862", 0.52, "#aebfff", 0.42, "#bfd4ff", 1, "Night"],
    [5.5, "#3a5a9c", "#ffb37a", 0.6, "#ffd9b0", 0.75, "#ffb37a", 0.45, "Dawn"],
    [7, "#5ea9dd", "#ffd9a8", 0.72, "#fff0d0", 1.15, "#ffd9a0", 0.05, "Morning"],
    [9, "#4fb2e8", "#cdeffd", 0.78, "#fff4e0", 1.32, "#fff0d0", 0, "Morning"],
    [12, "#38a8e8", "#d8f6ff", 0.82, "#fff6e6", 1.42, "#fff6dc", 0, "Midday"],
    [15, "#45a8e0", "#d0f0ff", 0.8, "#fff4e0", 1.36, "#fff0d0", 0, "Afternoon"],
    [17.5, "#5a9fd8", "#ffd9a0", 0.74, "#ffe8c8", 1.18, "#ffcf92", 0.08, "Golden hour"],
    [19, "#46639f", "#ff9e6e", 0.62, "#ffc9a8", 0.8, "#ff9e6e", 0.5, "Dusk"],
    [20, "#1d2c5c", "#b06a5e", 0.55, "#c9b8d8", 0.5, "#e8a88a", 0.85, "Evening"],
    [21, "#0e1a3d", "#22335e", 0.52, "#aebfff", 0.42, "#bfd4ff", 1, "Night"],
    [24, "#0b1533", "#1d2c52", 0.52, "#aebfff", 0.42, "#bfd4ff", 1, "Night"],
];

function hexRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbCss([r, g, b]) {
    return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}
function mixRgb(a, b, t) {
    return a.map((v, i) => v + (b[i] - v) * t);
}
function mixHex(a, b, t) {
    return rgbCss(mixRgb(hexRgb(a), hexRgb(b), t));
}
const lerp = (a, b, t) => a + (b - a) * t;

/** Interpolated sky/light state for a fractional local hour (0–24). */
export function skyAtHour(hour) {
    const h = ((hour % 24) + 24) % 24;
    let i = 0;
    while (i < KEYFRAMES.length - 2 && KEYFRAMES[i + 1][0] <= h) i++;
    const a = KEYFRAMES[i];
    const b = KEYFRAMES[i + 1];
    const t = (h - a[0]) / (b[0] - a[0] || 1);
    return {
        hour: h,
        top: mixHex(a[1], b[1], t),
        horizon: mixHex(a[2], b[2], t),
        ambient: lerp(a[3], b[3], t),
        ambientColour: mixHex(a[4], b[4], t),
        sun: lerp(a[5], b[5], t),
        sunColour: mixHex(a[6], b[6], t),
        nightFactor: lerp(a[7], b[7], t),
        label: t < 0.5 ? a[8] : b[8],
    };
}

/**
 * Resolve climate settings to a sky state.
 * settings: { sky: "auto"|"day"|"night", weather: "clear"|"cloudy"|"rain"|"snow"|"candy" }
 * opts: { hour (local, fractional), warm (Sunny Day owned boost) }
 */
export function resolveSky(settings, { hour = localHour(), warm = false } = {}) {
    const effectiveHour =
        settings.sky === "day" ? 11.5 : settings.sky === "night" ? 22.5 : hour;
    const s = skyAtHour(effectiveHour);
    s.effectiveHour = effectiveHour;
    s.weather = settings.weather;
    s.mode = settings.sky;

    if (warm && s.nightFactor < 0.5 && settings.weather === "clear") {
        // Sunny Day shop theme: extra-warm daytime light.
        s.horizon = mixHex(rgbToHex(s.horizon), "#ffd76e", 0.35);
        s.sun *= 1.12;
        s.ambient = Math.min(0.95, s.ambient + 0.06);
        s.sunColour = mixHex(rgbToHex(s.sunColour), "#ffe9b0", 0.5);
    }
    if (settings.weather === "cloudy") {
        s.top = mixHex(rgbToHex(s.top), "#8fa3b8", 0.55);
        s.horizon = mixHex(rgbToHex(s.horizon), "#c3ccd4", 0.55);
        s.sun *= 0.55;
        s.ambient *= 0.92;
    } else if (settings.weather === "rain") {
        s.top = mixHex(rgbToHex(s.top), "#5d7288", 0.65);
        s.horizon = mixHex(rgbToHex(s.horizon), "#93a5b4", 0.6);
        s.sun *= 0.4;
        s.ambient *= 0.88;
    } else if (settings.weather === "snow") {
        s.top = mixHex(rgbToHex(s.top), "#a8c4dc", 0.5);
        s.horizon = mixHex(rgbToHex(s.horizon), "#eef4fa", 0.65);
        s.sun *= 0.6;
        s.ambient = Math.min(0.95, s.ambient + 0.05);
    } else if (settings.weather === "candy") {
        // Candy rain (free for everyone): pink-warm sky, soft bright light.
        s.top = mixHex(rgbToHex(s.top), s.nightFactor > 0.55 ? "#7a6aa8" : "#a8d8f0", 0.4);
        s.horizon = mixHex(rgbToHex(s.horizon), "#ffe3ee", 0.6);
        s.sun *= 0.85;
        s.ambient = Math.min(0.95, s.ambient + 0.04);
        s.sunColour = mixHex(rgbToHex(s.sunColour), "#ffd9e8", 0.45);
    }
    s.isNight = s.nightFactor > 0.55;
    // Sun/moon arc: sun crosses 6h→19h, moon 19h→6h (positions 0–1 across).
    if (effectiveHour >= 5.5 && effectiveHour <= 19.5) {
        s.body = "sun";
        s.bodyX = (effectiveHour - 5.5) / 14;
    } else {
        s.body = "moon";
        s.bodyX = ((effectiveHour + 24 - 19.5) % 24) / 10;
    }
    s.bodyY = Math.sin(Math.min(1, Math.max(0, s.bodyX)) * Math.PI); // arc height 0–1
    if (settings.weather === "candy") s.icon = "🍬";
    else if (settings.weather === "rain") s.icon = "🌧️";
    else if (settings.weather === "snow") s.icon = "🌨️";
    else if (settings.weather === "cloudy") s.icon = s.isNight ? "☁️" : "🌥️";
    else s.icon = s.isNight ? "🌙" : s.label === "Dawn" || s.label === "Dusk" ? "🌅" : "🌤️";
    return s;
}

function rgbToHex(css) {
    const m = css.match(/(\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return css;
    return "#" + m.slice(1).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
}

export function localHour(date = new Date()) {
    return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

export function loadClimate(owned = new Set()) {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
            const c = JSON.parse(raw);
            return {
                sky: ["auto", "day", "night"].includes(c.sky) ? c.sky : "auto",
                weather: ["clear", "cloudy", "rain", "snow", "candy"].includes(c.weather)
                    ? c.weather
                    : "clear",
                holiday:
                    c.holiday === "off" || HOLIDAY_INFO[c.holiday] ? c.holiday : "auto",
            };
        }
        // Migration: a manually-chosen Night (owned) stays manual Night;
        // the old forced Sunny Day default becomes Auto (real local time).
        if (localStorage.getItem(LEGACY_THEME_KEY) === "night" && owned.has("night")) {
            return { sky: "night", weather: "clear", holiday: "auto" };
        }
    } catch {
        /* localStorage unavailable */
    }
    return { sky: "auto", weather: "clear", holiday: "auto" };
}

export function saveClimate(climate) {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(climate));
    } catch {
        /* ignore */
    }
}


// ── Seasonal holiday decor (free, auto by local date) ───────────────────────
export const HOLIDAY_INFO = {
    christmas: { label: "Christmas", icon: "🎄" },
    halloween: { label: "Halloween", icon: "🎃" },
    lunar: { label: "Lunar New Year", icon: "🏮" },
    canada: { label: "Canada Day", icon: "🍁" },
    valentine: { label: "Valentine's", icon: "💗" },
    spring: { label: "Spring / Easter", icon: "🌸" },
};
// Lunar New Year dates (approx. table; window is 7 days before → 15 after,
// covering the Lantern Festival).
const LUNAR_NEW_YEAR = {
    2025: [1, 29], 2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13],
    2030: [2, 3], 2031: [1, 23], 2032: [2, 11], 2033: [1, 31], 2034: [2, 19],
    2035: [2, 8], 2036: [1, 28], 2037: [2, 15], 2038: [2, 4], 2039: [1, 24],
    2040: [2, 12],
};
const dayMs = 86_400_000;
const dateOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** Holiday active on a local date, or null. Windows are month-ish so the
 *  garden celebrates for a season, not just one day. */
export function holidayForDate(date = new Date()) {
    const m = date.getMonth() + 1;
    const d = date.getDate();
    if (m === 12) return "christmas"; // Dec 1–31
    if (m === 10) return "halloween"; // Oct 1–31
    // Lunar New Year window (checked before Valentine's: when they overlap
    // in February, lanterns take over from 3 days before the new year).
    for (const y of [date.getFullYear() - 1, date.getFullYear(), date.getFullYear() + 1]) {
        const cny = LUNAR_NEW_YEAR[y];
        if (!cny) continue;
        const start = new Date(y, cny[0] - 1, cny[1]).getTime() - 7 * dayMs;
        const end = new Date(y, cny[0] - 1, cny[1]).getTime() + 15 * dayMs;
        const t = dateOnly(date);
        if (t >= start && t <= end) {
            if (m === 2 && d <= 14 && t < new Date(y, cny[0] - 1, cny[1]).getTime() - 3 * dayMs)
                return "valentine";
            return "lunar";
        }
    }
    if (m === 2 && d <= 14) return "valentine"; // Feb 1–14
    if ((m === 6 && d >= 25) || (m === 7 && d <= 7)) return "canada"; // Jun 25–Jul 7
    if (m === 4) return "spring"; // Apr 1–30
    return null;
}
/** Resolve the Holiday setting ("auto" | "off" | forced holiday) for today. */
export function resolveHoliday(setting, date = new Date()) {
    if (setting === "off") return null;
    if (setting && setting !== "auto" && HOLIDAY_INFO[setting]) return setting;
    return holidayForDate(date);
}
