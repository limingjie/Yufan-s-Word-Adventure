// ============================================================================
// audio.js — soft synthesized garden audio (Web Audio, no files/deps)
// ============================================================================
// Gentle generative music-box melody over a warm chord pad (pentatonic,
// varied phrases — no short obvious loop), soft critter/vehicle/squishy
// sounds, and separate Music / Sounds / Ambience controls persisted in
// localStorage. Browser autoplay rules mean sound can only start inside a
// user gesture, so call ensureStarted() from a tap.
//
// Buses: music ─┐
//               ├─ compressor/limiter ─ master ─ destination
//        sfx ───┘        (music ducks briefly under important SFX)
// Music also sends to a generated-impulse reverb + feedback delay.

const LS_KEY = "gardenAudioSettings";
const LEGACY_LS_KEY = "gardenMusicOn";

const DEFAULTS = {
    musicOn: true,
    musicVol: 0.35,
    sfxOn: true,
    sfxVol: 0.7,
    ambienceOn: true,
};

let settings = loadSettings();
let ctx = null;
let master = null;
let comp = null;
let musicDuck = null; // ducking gain (music only)
let musicGain = null; // user music volume
let sfxGain = null; // user sounds volume
let musicFilter = null;
let reverbSend = null;
let delaySend = null;
let active = false; // garden page is mounted
let playing = false; // music scheduler running
let timer = null;
let nextBarTime = 0;
let barIndex = 0;
let night = false;
let nextAmbienceAt = 0; // ctx time; global gate for random ambience
const lastSfxAt = new Map();
let suspendTimer = null;

function loadSettings() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
        const legacy = localStorage.getItem(LEGACY_LS_KEY);
        if (legacy != null) {
            const on = legacy !== "off";
            return { ...DEFAULTS, musicOn: on, sfxOn: on, ambienceOn: on };
        }
    } catch {
        /* localStorage unavailable — defaults */
    }
    return { ...DEFAULTS };
}

function saveSettings() {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(settings));
    } catch {
        /* ignore */
    }
}

export function getAudioSettings() {
    return { ...settings };
}

/** Icon reflecting overall state: 🔇 all off, 🔈 quiet, 🔊 on. */
export function audioIcon() {
    const anyOn = settings.musicOn || settings.sfxOn;
    if (!anyOn) return "🔇";
    const level = Math.max(
        settings.musicOn ? settings.musicVol : 0,
        settings.sfxOn ? settings.sfxVol : 0,
    );
    return level < 0.45 ? "🔈" : "🔊";
}

/** Legacy: true if any sound is enabled. */
export function isOn() {
    return settings.musicOn || settings.sfxOn;
}

function freq(semi) {
    return 440 * Math.pow(2, semi / 12);
}

function makeImpulse(context, seconds = 2.4, decay = 2.6) {
    const rate = context.sampleRate;
    const len = Math.floor(rate * seconds);
    const buffer = context.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < len; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
        }
    }
    return buffer;
}

function ac() {
    if (ctx) return ctx;
    ctx = new (window.AudioContext || window.webkitAudioContext)();

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 8;
    comp.attack.value = 0.004;
    comp.release.value = 0.24;
    master = ctx.createGain();
    master.gain.value = 0.9;
    comp.connect(master);
    master.connect(ctx.destination);

    // Music chain: voices -> lowpass -> duck -> user volume -> comp,
    // with reverb + dotted delay sends tapped after the filter.
    musicFilter = ctx.createBiquadFilter();
    musicFilter.type = "lowpass";
    musicFilter.frequency.value = night ? 1800 : 3200;
    musicFilter.Q.value = 0.4;
    musicDuck = ctx.createGain();
    musicDuck.gain.value = 1;
    musicGain = ctx.createGain();
    musicGain.gain.value = settings.musicVol;
    musicFilter.connect(musicDuck);
    musicDuck.connect(musicGain);
    musicGain.connect(comp);

    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx);
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.32;
    reverbSend = ctx.createGain();
    reverbSend.gain.value = 1;
    reverbSend.connect(reverb);
    reverb.connect(reverbWet);
    reverbWet.connect(musicDuck);

    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.42;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = "lowpass";
    delayFilter.frequency.value = 1600;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.16;
    delaySend = ctx.createGain();
    delaySend.gain.value = 1;
    delaySend.connect(delay);
    delay.connect(delayFilter);
    delayFilter.connect(feedback);
    feedback.connect(delay);
    delayFilter.connect(delayWet);
    delayWet.connect(musicDuck);

    sfxGain = ctx.createGain();
    sfxGain.gain.value = settings.sfxVol;
    sfxGain.connect(comp);
    // A little shared space for SFX too (very low send via musicDuck path
    // would duck them; instead route a small amount through reverb only).
    return ctx;
}

function sfxReady() {
    if (!settings.sfxOn || !ctx) return false;
    // OfflineAudioContext reports "suspended" at suspend() points used for
    // sample rendering; scheduling there is exactly what we want.
    const offline =
        typeof OfflineAudioContext !== "undefined" && ctx instanceof OfflineAudioContext;
    return ctx.state === "running" || offline;
}

function ramp(param, value, timeConstant = 0.05) {
    if (!ctx) return;
    param.setTargetAtTime(value, ctx.currentTime, timeConstant);
}

function applyGains() {
    if (!ctx) return;
    ramp(musicGain.gain, settings.musicOn ? settings.musicVol : 0);
    ramp(sfxGain.gain, settings.sfxOn ? settings.sfxVol : 0);
}

/** Update settings (partial), persist, apply immediately. Returns settings. */
export function updateAudioSettings(partial) {
    settings = { ...settings, ...partial };
    settings.musicVol = Math.min(1, Math.max(0, settings.musicVol));
    settings.sfxVol = Math.min(1, Math.max(0, settings.sfxVol));
    saveSettings();
    if (ctx) {
        applyGains();
        if (active && settings.musicOn && !playing) startScheduler();
        if (!settings.musicOn && playing) stopScheduler();
    }
    return getAudioSettings();
}

/** Legacy toggle: flips everything on/off. Returns new on/off. */
export function toggle() {
    const next = !isOn();
    updateAudioSettings({ musicOn: next, sfxOn: next, ambienceOn: next });
    if (next) ensureStarted();
    return next;
}

/** Night theme: calmer, sparser, lower, darker music. */
export function setAudioTheme(theme) {
    night = theme === "night" || theme === true;
    if (ctx && musicFilter) {
        ramp(musicFilter.frequency, night ? 1800 : 3200, 0.4);
    }
}

// ── Generative music ─────────────────────────────────────────────────────────
// A-minor pentatonic over Am – F – C – G (one chord per bar). Melody is a
// random walk with rests and occasional motif echo, so phrases vary and
// there is no short loop to memorise. Day bar = 3.2s, night bar = 4.8s.

const CHORDS = [
    { root: -12, pad: [0, 3, 7, 12] }, // Am
    { root: -16, pad: [-4, 0, 5, 9] }, // F
    { root: -21, pad: [-3, 0, 4, 7] }, // C (voiced low)
    { root: -19, pad: [-5, -1, 2, 7] }, // G
];
const PENTA = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24];
let melodyIdx = 5;
let lastMotif = [];

function barDur() {
    return night ? 4.8 : 3.2;
}

function musicBoxNote(time, semi, peak) {
    const f = freq(semi);
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(musicFilter);
    out.connect(reverbSend);
    out.connect(delaySend);
    // Fundamental + two soft harmonics, long gentle decay.
    for (const [mult, level] of [
        [1, 1],
        [2, 0.32],
        [3, 0.1],
    ]) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f * mult;
        const g = ctx.createGain();
        const dur = night ? 2.6 : 1.9;
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(peak * level, time + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
        o.connect(g);
        g.connect(out);
        o.start(time);
        o.stop(time + dur + 0.05);
    }
}

function padChord(time, chord, dur) {
    for (const semi of chord.pad) {
        for (const detune of [-4, 4]) {
            const o = ctx.createOscillator();
            o.type = "triangle";
            o.frequency.value = freq(semi - 12);
            o.detune.value = detune;
            const g = ctx.createGain();
            const peak = night ? 0.028 : 0.038;
            g.gain.setValueAtTime(0.0001, time);
            g.gain.linearRampToValueAtTime(peak, time + dur * 0.35);
            g.gain.setValueAtTime(peak, time + dur * 0.7);
            g.gain.linearRampToValueAtTime(0.0001, time + dur * 1.05);
            o.connect(g);
            g.connect(musicFilter);
            g.connect(reverbSend);
            o.start(time);
            o.stop(time + dur * 1.1);
        }
    }
    // Soft root bass.
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq(chord.root);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(night ? 0.06 : 0.085, time + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.95);
    o.connect(g);
    g.connect(musicFilter);
    o.start(time);
    o.stop(time + dur);
}

function scheduleBar(time, bar) {
    const dur = barDur();
    const chord = CHORDS[bar % CHORDS.length];
    padChord(time, chord, dur);
    const steps = 8; // eighth-note grid
    const density = night ? 0.3 : 0.52;
    const motif = [];
    const echo = bar % 4 === 3 && lastMotif.length > 0;
    for (let s = 0; s < steps; s++) {
        let semi = null;
        if (echo && lastMotif[s] != null && Math.random() < 0.75) {
            semi = lastMotif[s];
        } else if (Math.random() < density && !(s === 0 && bar % 4 !== 0 && Math.random() < 0.5)) {
            const move = [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)];
            melodyIdx = Math.min(PENTA.length - 1, Math.max(0, melodyIdx + move));
            semi = PENTA[melodyIdx] + (night ? -5 : 0);
        }
        motif.push(semi);
        if (semi != null) {
            const t = time + (s * dur) / steps + (Math.random() - 0.5) * 0.02;
            musicBoxNote(t, semi, night ? 0.11 : 0.15);
        }
    }
    if (bar % 4 === 0) lastMotif = motif;
}

function schedulerTick() {
    if (!playing || !ctx) return;
    while (nextBarTime < ctx.currentTime + 0.35) {
        scheduleBar(nextBarTime, barIndex);
        nextBarTime += barDur();
        barIndex++;
    }
}

function startScheduler() {
    if (playing || !ctx) return;
    playing = true;
    nextBarTime = ctx.currentTime + 0.06;
    schedulerTick();
    timer = setInterval(schedulerTick, 100);
}

function stopScheduler() {
    playing = false;
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}

export function startMusic() {
    ensureStarted();
}

export function stopMusic() {
    // Leaving the garden: fade, stop scheduler, suspend the context so
    // nothing keeps running (or drains battery) off-page.
    active = false;
    stopScheduler();
    if (ctx && ctx.state === "running") {
        ramp(master.gain, 0.0001, 0.08);
        if (suspendTimer) clearTimeout(suspendTimer);
        suspendTimer = setTimeout(() => {
            if (!active && ctx && ctx.state === "running") ctx.suspend().catch(() => {});
        }, 350);
    }
}
export const stopAudio = stopMusic;

/** Call inside a user gesture; unlocks audio and starts music if enabled. */
export function ensureStarted() {
    ac();
    active = true;
    if (suspendTimer) {
        clearTimeout(suspendTimer);
        suspendTimer = null;
    }
    ramp(master.gain, 0.9, 0.05);
    applyGains();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (nextAmbienceAt === 0) nextAmbienceAt = ctx.currentTime + 9 + Math.random() * 8;
    if (settings.musicOn) startScheduler();
}

// Resume after tab/app switch back (iPad Safari suspends contexts).
if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
        if (!ctx || !active) return;
        if (document.hidden) {
            if (ctx.state === "running") ctx.suspend().catch(() => {});
        } else if (ctx.state === "suspended") {
            ctx.resume().catch(() => {});
            if (playing) {
                nextBarTime = Math.max(nextBarTime, ctx.currentTime + 0.06);
            }
        }
    });
}

function duckMusic(amount = 0.45, hold = 0.5) {
    if (!ctx || !playing) return;
    const t = ctx.currentTime;
    musicDuck.gain.cancelScheduledValues(t);
    musicDuck.gain.setTargetAtTime(amount, t, 0.03);
    musicDuck.gain.setTargetAtTime(1, t + hold, 0.25);
}

// ── Sound helpers ────────────────────────────────────────────────────────────

function tone({ f0, f1 = null, dur, type = "sine", peak = 0.05, attack = 0.01, filterFreq = null, when = 0 }) {
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 != null) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let head = o;
    if (filterFreq) {
        const flt = ctx.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.value = filterFreq;
        flt.Q.value = 0.5;
        o.connect(flt);
        head = flt;
    }
    head.connect(g);
    g.connect(sfxGain);
    o.start(t);
    o.stop(t + dur + 0.05);
    return t;
}

function gateAmbience() {
    if (!settings.ambienceOn || !sfxReady()) return false;
    const now = ctx.currentTime;
    if (now < nextAmbienceAt) return false;
    nextAmbienceAt = now + 20 + Math.random() * 20; // one ambient sound / 20–40s total
    return true;
}

function sfxCooldown(kind, seconds) {
    const now = ctx.currentTime;
    if (now - (lastSfxAt.get(kind) || -99) < seconds) return false;
    lastSfxAt.set(kind, now);
    return true;
}

// ── Critter sounds (soft) ────────────────────────────────────────────────────

function bird() {
    const base = 1500 + Math.random() * 500;
    const chirps = 2 + (Math.random() < 0.5 ? 1 : 0);
    for (let i = 0; i < chirps; i++) {
        tone({
            f0: base * (1 + i * 0.08),
            f1: base * (1.25 + i * 0.08),
            dur: 0.16,
            peak: 0.06,
            attack: 0.02,
            filterFreq: 3200,
            when: i * 0.22,
        });
    }
}

function bee() {
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 135;
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.value = 480;
    flt.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.08);
    g.gain.setValueAtTime(0.05, t + 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 22;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.014;
    lfo.connect(lfoG);
    lfoG.connect(g.gain);
    o.connect(flt);
    flt.connect(g);
    g.connect(sfxGain);
    o.start(t);
    lfo.start(t);
    o.stop(t + 0.75);
    lfo.stop(t + 0.75);
}

function genericChirp() {
    tone({ f0: freq(12), f1: freq(15), dur: 0.14, peak: 0.05, attack: 0.02, filterFreq: 2600 });
    tone({ f0: freq(15), f1: freq(19), dur: 0.16, peak: 0.05, attack: 0.02, filterFreq: 2600, when: 0.16 });
}

/**
 * Critter sound. Random/ambient calls (default) pass the global ambience
 * gate; pass { ambient: false } for tap-triggered sounds.
 */
export function creatureSound(kind, opts = {}) {
    if (kind === "butterfly") return; // silent
    if (opts.ambient === false) {
        if (!sfxReady() || !sfxCooldown(`creature-${kind}`, 0.15)) return;
    } else if (!gateAmbience()) {
        return;
    }
    if (kind === "bee") bee();
    else if (kind === "bird") bird();
    else genericChirp();
}

// ── Vehicle sounds (soft) ────────────────────────────────────────────────────

function carHum() {
    tone({ f0: 72, f1: 104, dur: 0.55, type: "triangle", peak: 0.07, attack: 0.07, filterFreq: 320 });
    tone({ f0: 144, f1: 208, dur: 0.55, type: "sine", peak: 0.024, attack: 0.07, filterFreq: 500 });
}

function trainWhistle() {
    duckMusic(0.55, 0.6);
    for (const f of [330, 494]) {
        tone({ f0: f, dur: 0.7, type: "triangle", peak: 0.055, attack: 0.09, filterFreq: 1400 });
        tone({ f0: f * 2, dur: 0.7, type: "sine", peak: 0.014, attack: 0.09, filterFreq: 1800 });
    }
}

export function vehicleSound(kind, opts = {}) {
    if (opts.ambient === false) {
        if (!sfxReady() || !sfxCooldown(`vehicle-${kind}`, 0.2)) return;
    } else if (!gateAmbience()) {
        return;
    }
    if (kind === "car") carHum();
    else if (kind === "train") trainWhistle();
}

// ── Squishy sounds (softened, character kept) ────────────────────────────────

function boing(big = false) {
    const f0 = big ? 300 : 430;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.48, t + 0.09);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.22, t + 0.22);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.92, t + 0.34);
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    o.connect(flt);
    flt.connect(g);
    g.connect(sfxGain);
    o.start(t);
    o.stop(t + 0.42);
}

function meow() {
    duckMusic(0.45, 0.55);
    const t = ctx.currentTime;
    const base = 480 + Math.random() * 130;
    const dur = 0.42 + Math.random() * 0.2;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(base * 0.84, t);
    o.frequency.exponentialRampToValueAtTime(base * 1.24, t + dur * 0.35);
    o.frequency.exponentialRampToValueAtTime(base * 0.74, t + dur);
    const soft = ctx.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 1900;
    soft.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.19, t + 0.06);
    g.gain.setValueAtTime(0.19, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
    for (const [f0, f1, q, mix] of [
        [1250, 650, 5, 0.9],
        [2100, 1000, 7, 0.4],
    ]) {
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.Q.value = q;
        bp.frequency.setValueAtTime(f0, t);
        bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
        const mg = ctx.createGain();
        mg.gain.value = mix;
        o.connect(bp);
        bp.connect(mg);
        mg.connect(soft);
    }
    soft.connect(g);
    g.connect(sfxGain);
    o.start(t);
    o.stop(t + dur + 0.08);
}

function purr() {
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = 52;
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.value = 220;
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 23;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.045;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.12);
    g.gain.setValueAtTime(0.07, t + 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
    lfo.connect(lfoG);
    lfoG.connect(g.gain);
    o.connect(flt);
    flt.connect(g);
    g.connect(sfxGain);
    o.start(t);
    lfo.start(t);
    o.stop(t + 1);
    lfo.stop(t + 1);
}

/**
 * Soft "pop" when a bought item lands in the garden (Place now / tray
 * drop / auto-placed structure or animal). Tap-triggered, so it skips the
 * ambience gate but still respects the Sounds toggle + volume (sfxReady).
 */
export function placementSound() {
    if (!sfxReady() || !sfxCooldown("placement", 0.12)) return;
    tone({ f0: 520, f1: 880, dur: 0.16, type: "sine", peak: 0.09, attack: 0.012, filterFreq: 2200 });
    tone({ f0: 1040, f1: 1320, dur: 0.12, type: "sine", peak: 0.03, attack: 0.01, filterFreq: 3200, when: 0.05 });
}

export function squishySound(kind) {
    if (!sfxReady()) return;
    if (kind !== "purr" && !sfxCooldown(`squishy-${kind}`, 0.09)) return;
    if (kind === "boing") boing(false);
    else if (kind === "boing-big") boing(true);
    else if (kind === "meow") meow();
    else if (kind === "purr") purr();
}

// ── Controls popover ─────────────────────────────────────────────────────────
/**
 * Attach the sound-controls popover to a button. Returns a cleanup fn.
 * Popover is positioned fixed under the button; tap outside / Esc closes.
 */
export function mountAudioControls(button) {
    const pop = document.createElement("div");
    pop.className = "audio-popover";
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Sound controls");
    pop.innerHTML = `
        <div class="audio-row">
            <label class="audio-label"><input type="checkbox" data-k="musicOn"> 🎵 Music</label>
            <input type="range" min="0" max="100" step="1" data-k="musicVol" aria-label="Music volume">
        </div>
        <div class="audio-row">
            <label class="audio-label"><input type="checkbox" data-k="sfxOn"> 🔊 Sounds</label>
            <input type="range" min="0" max="100" step="1" data-k="sfxVol" aria-label="Sounds volume">
        </div>
        <div class="audio-row">
            <label class="audio-label"><input type="checkbox" data-k="ambienceOn"> 🐦 Ambience</label>
            <span class="audio-hint">occasional birds &amp; vehicles</span>
        </div>`;
    document.body.appendChild(pop);

    const sync = () => {
        const s = getAudioSettings();
        pop.querySelector('[data-k="musicOn"]').checked = s.musicOn;
        pop.querySelector('[data-k="sfxOn"]').checked = s.sfxOn;
        pop.querySelector('[data-k="ambienceOn"]').checked = s.ambienceOn;
        pop.querySelector('[data-k="musicVol"]').value = Math.round(s.musicVol * 100);
        pop.querySelector('[data-k="sfxVol"]').value = Math.round(s.sfxVol * 100);
        // Filled portion of the custom slider track (WebKit has no
        // ::-moz-range-progress equivalent).
        pop.querySelector('[data-k="musicVol"]').style.setProperty(
            "--audio-fill",
            `${Math.round(s.musicVol * 100)}%`,
        );
        pop.querySelector('[data-k="sfxVol"]').style.setProperty(
            "--audio-fill",
            `${Math.round(s.sfxVol * 100)}%`,
        );
        pop.querySelector('[data-k="musicVol"]').disabled = !s.musicOn;
        pop.querySelector('[data-k="sfxVol"]').disabled = !s.sfxOn;
        button.textContent = audioIcon();
        button.setAttribute("aria-expanded", pop.hidden ? "false" : "true");
    };

    const place = () => {
        const r = button.getBoundingClientRect();
        pop.style.top = `${r.bottom + 8}px`;
        pop.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    };

    const close = () => {
        pop.hidden = true;
        sync();
    };
    const onButton = (e) => {
        e.stopPropagation();
        ensureStarted(); // gesture: unlock audio
        pop.hidden = !pop.hidden;
        if (!pop.hidden) place();
        sync();
    };
    const onDocPointer = (e) => {
        if (!pop.hidden && !pop.contains(e.target) && e.target !== button) close();
    };
    const onKey = (e) => {
        if (e.key === "Escape" && !pop.hidden) close();
    };
    const onInput = (e) => {
        const k = e.target.dataset.k;
        if (!k) return;
        ensureStarted();
        const value =
            e.target.type === "checkbox" ? e.target.checked : Number(e.target.value) / 100;
        updateAudioSettings({ [k]: value });
        sync();
    };

    button.addEventListener("click", onButton);
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    pop.addEventListener("input", onInput);
    pop.addEventListener("pointerdown", (e) => e.stopPropagation());
    sync();

    return () => {
        button.removeEventListener("click", onButton);
        document.removeEventListener("pointerdown", onDocPointer);
        document.removeEventListener("keydown", onKey);
        pop.remove();
    };
}

// Test hooks (offline rendering / headless verification only).
export const __test = {
    tick: schedulerTick,
    resetAmbienceGate: () => { nextAmbienceAt = 0; },
    state: () => ({
        ctxState: ctx?.state ?? null,
        playing,
        active,
        night,
        musicGain: musicGain?.gain.value ?? null,
        sfxGain: sfxGain?.gain.value ?? null,
        nextAmbienceIn: ctx ? Math.max(0, nextAmbienceAt - ctx.currentTime) : null,
    }),
};
