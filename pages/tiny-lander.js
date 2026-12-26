import { getCurrentUser } from "../js/auth.js";
import {
    getDailyProgress,
    getLearnerSettings,
    getTinyLanderProgress,
    tinyLanderHeartbeat,
    saveTinyLanderProgress,
} from "../js/db.js";
import { buildMissions, allMissionsDone } from "../js/lib/missions.js";
import {
    GAME_WIDTH,
    GAME_HEIGHT,
    FIXED_DT,
    INITIAL_LIVES,
    TERRAIN_STEP,
    TERRAIN_COLS,
    SAFE_LANDING_VX,
    SAFE_LANDING_VY,
    GENTLE_LANDING_VX,
    GENTLE_LANDING_VY,
    VERY_GENTLE_LANDING_VX,
    VERY_GENTLE_LANDING_VY,
    checkpointForLevel,
    isCheckpointClearLevel,
    livesAfterLevelClear,
    isSafeTouchdown,
    computeLandingStars,
    computeLandingScore,
    totalStarsEarned,
    formatRemainingTime,
    buildLevel,
    createInitialLanderState,
    stepLander,
} from "../js/lib/tiny-lander.js";

const MUTE_KEY = "tinyLanderMuted";
const HEARTBEAT_MS = 5000;
const AUTOSAVE_MS = 5000;

function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function esc(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

// ============================================================================
// WebAudio sound effects (gesture-gated for iPad Safari, no external files)
// ============================================================================

function createSoundEngine() {
    let ctx = null;
    let thrustGain = null;
    let thrustSource = null;
    let muted = localStorage.getItem(MUTE_KEY) === "1";
    let thrustActive = false;

    function ensureContext() {
        if (muted) return null;
        if (!ctx) {
            const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
            if (!AudioCtx) return null;
            ctx = new AudioCtx();
        }
        if (ctx.state === "suspended") {
            ctx.resume().catch(() => {});
        }
        return ctx;
    }

    function ensureThrustNode() {
        const audio = ensureContext();
        if (!audio || thrustSource) return;

        // Filtered white noise buffer for soft thruster rumble
        const bufferSize = Math.floor(audio.sampleRate * 0.5);
        const buffer = audio.createBuffer(1, bufferSize, audio.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }

        const src = audio.createBufferSource();
        src.buffer = buffer;
        src.loop = true;

        const filter = audio.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 340;

        const gain = audio.createGain();
        gain.gain.value = 0;

        src.connect(filter);
        filter.connect(gain);
        gain.connect(audio.destination);
        src.start();

        thrustSource = src;
        thrustGain = gain;
    }

    function setThrust(active, isMain) {
        const shouldPlay = !muted && active;
        if (shouldPlay && !thrustGain) {
            ensureThrustNode();
        }
        if (!thrustGain || !ctx) return;
        const target = shouldPlay ? (isMain ? 0.08 : 0.038) : 0;
        if (shouldPlay !== thrustActive || shouldPlay) {
            thrustGain.gain.setTargetAtTime(target, ctx.currentTime, 0.03);
        }
        thrustActive = shouldPlay;
    }

    function playLand(stars) {
        setThrust(false, false);
        const audio = ensureContext();
        if (!audio) return;
        const notes = stars >= 3 ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
        const now = audio.currentTime;
        notes.forEach((freq, idx) => {
            const osc = audio.createOscillator();
            const gain = audio.createGain();
            osc.type = "triangle";
            osc.frequency.setValueAtTime(freq, now + idx * 0.08);
            gain.gain.setValueAtTime(0.001, now + idx * 0.08);
            gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.08 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.24);
            osc.connect(gain);
            gain.connect(audio.destination);
            osc.start(now + idx * 0.08);
            osc.stop(now + idx * 0.08 + 0.26);
        });
    }

    function playCrash() {
        setThrust(false, false);
        const audio = ensureContext();
        if (!audio) return;
        const now = audio.currentTime;

        const bufferSize = Math.floor(audio.sampleRate * 0.35);
        const buffer = audio.createBuffer(1, bufferSize, audio.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
        }
        const src = audio.createBufferSource();
        src.buffer = buffer;

        const filter = audio.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(420, now);
        filter.frequency.exponentialRampToValueAtTime(80, now + 0.35);

        const gain = audio.createGain();
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(audio.destination);
        src.start(now);
    }

    return {
        unlock: ensureContext,
        isMuted: () => muted,
        toggleMute() {
            muted = !muted;
            localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
            if (muted) setThrust(false, false);
            else ensureContext();
            return muted;
        },
        setThrust,
        playLand,
        playCrash,
        dispose() {
            setThrust(false, false);
            try {
                thrustSource?.stop();
            } catch { /* ignore */ }
            thrustSource = null;
            thrustGain = null;
            if (ctx && ctx.state !== "closed") {
                ctx.close().catch(() => {});
            }
            ctx = null;
        },
    };
}

// ============================================================================
// Page entry
// ============================================================================

export async function render(container) {
    container.innerHTML = `
        <div class="tl-status-wrap">
            <div class="tl-status-card">
                <div class="empty-icon">🚀</div>
                <p>Preparing launch pad…</p>
            </div>
        </div>`;

    const [user, settings, initialProgress] = await Promise.all([
        getCurrentUser(),
        getLearnerSettings(),
        getTinyLanderProgress(),
    ]);
    const daily = await getDailyProgress(user?.id, settings);
    const missions = buildMissions(daily, settings);

    // 1. Enforce unlock rule directly on the game page
    if (!allMissionsDone(missions)) {
        const remaining = missions.filter((m) => !m.done);
        container.innerHTML = `
            <div class="tl-status-wrap">
                <div class="tl-status-card">
                    <div class="tl-status-icon">🔒</div>
                    <h2>Tiny Lander is Locked</h2>
                    <p class="tl-status-sub">
                        Complete all of today's missions at your ${settings.missionPassPct}% pass rate to unlock
                        ${settings.gameDailyMinutes === 0 ? "<strong>unlimited</strong> play today" : `<strong>${settings.gameDailyMinutes} minutes</strong> of play today`}.
                    </p>
                    <div class="tl-remaining-list">
                        ${remaining
                            .map((m) => {
                                const detail = m.locked
                                    ? `Add ${m.unlockTarget} words first`
                                    : `${m.current} / ${m.target}`;
                                return `
                                    <div class="tl-remaining-item">
                                        <span>${m.icon} ${esc(m.title)}</span>
                                        <span class="tl-remaining-count">${esc(detail)}</span>
                                    </div>`;
                            })
                            .join("")}
                    </div>
                    <a href="#/learner/home" class="btn btn-primary tl-action-btn">← Back to Missions</a>
                </div>
            </div>`;
        return;
    }

    // 2. Sync today's date reset with DB if needed, without burning time unnecessarily
    const today = localYMD(new Date());
    let progress = initialProgress;
    let remainingSeconds = progress.secondsLeft;

    if (progress.play_date !== today) {
        try {
            const hbLeft = await tinyLanderHeartbeat(today);
            if (Number.isFinite(remainingSeconds)) remainingSeconds = hbLeft;
            progress = { ...progress, play_date: today, secondsLeft: remainingSeconds };
        } catch (err) {
            console.error("Tiny Lander heartbeat unavailable:", err);
            container.innerHTML = `
                <div class="tl-status-wrap">
                    <div class="tl-status-card">
                        <div class="tl-status-icon">🛠️</div>
                        <h2>Tiny Lander Setup Needed</h2>
                        <p class="tl-status-sub">
                            Tiny Lander could not connect to the database yet. Ask a parent to run the latest database setup.
                        </p>
                        <a href="#/learner/home" class="btn btn-primary tl-action-btn">← Back Home</a>
                    </div>
                </div>`;
            return;
        }
    }

    // 3. Enforce the configured daily cap on entry
    if (remainingSeconds <= 0) {
        renderTimeUpScreen(container, progress, settings.gameDailyMinutes);
        return;
    }

    // 4. Render game shell & start interactive session
    renderGameView(container, progress, remainingSeconds, settings.gameDailyMinutes);
}

function renderTimeUpScreen(container, progress, gameDailyMinutes = 10) {
    const stars = totalStarsEarned(progress.stars_by_level);
    container.innerHTML = `
        <div class="tl-status-wrap">
            <div class="tl-status-card">
                <div class="tl-status-icon">🌙 🚀</div>
                <h2>Time's up — see you tomorrow!</h2>
                <p class="tl-status-sub">
                    You used all ${gameDailyMinutes} minutes of Tiny Lander today. Your progress is safely saved.
                </p>
                <div class="tl-summary-pills">
                    <div class="tl-summary-pill"><strong>Level</strong><span>${progress.current_level}</span></div>
                    <div class="tl-summary-pill"><strong>Best Score</strong><span>${progress.best_score.toLocaleString()}</span></div>
                    <div class="tl-summary-pill"><strong>Total Stars</strong><span>⭐ ${stars}</span></div>
                </div>
                <a href="#/learner/home" class="btn btn-primary tl-action-btn">← Back Home</a>
            </div>
        </div>`;
}

// ============================================================================
// Interactive Game Session
// ============================================================================

function renderGameView(container, initialProgress, initialRemainingSeconds, gameDailyMinutes = 10) {
    const sound = createSoundEngine();

    container.innerHTML = `
        <div class="tl-page" id="tlPage">
            <div class="tl-rotate-hint" role="note">
                📱 Rotate your iPad to landscape for the widest view — still playable here!
            </div>

            <header class="tl-topbar">
                <a href="#/learner/home" class="tl-top-btn tl-home-btn" id="tlHomeBtn" aria-label="Back Home">← Home</a>

                <div class="tl-hud">
                    <div class="tl-hud-pill">
                        <span class="tl-hud-lbl">Level</span>
                        <strong id="hudLevel">1</strong>
                    </div>
                    <div class="tl-hud-pill">
                        <span class="tl-hud-lbl">Lives</span>
                        <strong id="hudLives">❤️ 5</strong>
                    </div>
                    <div class="tl-hud-pill">
                        <span class="tl-hud-lbl">Score</span>
                        <strong id="hudScore">0</strong>
                    </div>
                    <div class="tl-hud-pill tl-hud-fuel">
                        <span class="tl-hud-lbl">Fuel</span>
                        <div class="tl-fuel-bar"><div class="tl-fuel-fill" id="hudFuelFill"></div></div>
                    </div>
                    <div class="tl-hud-pill tl-hud-vel" id="hudVelPill">
                        <span class="tl-hud-lbl">H / V</span>
                        <strong id="hudVel">0 / 0</strong>
                    </div>
                    <div class="tl-hud-pill tl-hud-time" id="hudTimePill">
                        <span class="tl-hud-lbl">Time</span>
                        <strong id="hudTime">${formatRemainingTime(initialRemainingSeconds)}</strong>
                    </div>
                </div>

                <div class="tl-top-actions">
                    <button type="button" class="tl-top-btn" id="tlPauseBtn" aria-label="Pause game">⏸</button>
                    <button type="button" class="tl-top-btn" id="tlMuteBtn" aria-label="Toggle sound">${sound.isMuted() ? "🔇" : "🔊"}</button>
                </div>
            </header>

            <section class="tl-stage" id="tlStage">
                <div class="tl-viewport" id="tlViewport">
                    <canvas class="tl-canvas" id="tlCanvas"></canvas>

                    <div class="tl-controls" id="tlControls" aria-label="Flight controls">
                        <div class="tl-thumb-left">
                            <button type="button" class="tl-ctrl-btn tl-dir-btn" data-action="left" aria-label="Thrust Left">◀</button>
                            <button type="button" class="tl-ctrl-btn tl-dir-btn" data-action="right" aria-label="Thrust Right">▶</button>
                        </div>
                        <div class="tl-thumb-right">
                            <button type="button" class="tl-ctrl-btn tl-thrust-btn" data-action="main" aria-label="Main Thrust">
                                <span class="tl-thrust-flame">🔥</span>
                                <span class="tl-thrust-label">THRUST</span>
                            </button>
                        </div>
                    </div>

                    <div class="tl-overlay" id="tlOverlay" style="display:none"></div>
                </div>
            </section>

            <footer class="tl-credit">
                Inspired by Tiny Lander by tscha70, CH32V003 port by wagiminator
            </footer>
        </div>`;

    const stageEl = document.getElementById("tlStage");
    const viewportEl = document.getElementById("tlViewport");
    const canvas = document.getElementById("tlCanvas");
    const ctx = canvas.getContext("2d");
    const overlayEl = document.getElementById("tlOverlay");
    const muteBtn = document.getElementById("tlMuteBtn");
    const pauseBtn = document.getElementById("tlPauseBtn");

    const hudLevel = document.getElementById("hudLevel");
    const hudLives = document.getElementById("hudLives");
    const hudScore = document.getElementById("hudScore");
    const hudFuelFill = document.getElementById("hudFuelFill");
    const hudVelPill = document.getElementById("hudVelPill");
    const hudVel = document.getElementById("hudVel");
    const hudTimePill = document.getElementById("hudTimePill");
    const hudTime = document.getElementById("hudTime");

    // ------------------------------------------------------------------------
    // Mutable game session state
    // ------------------------------------------------------------------------
    let destroyed = false;
    let remainingSeconds = initialRemainingSeconds;
    let currentLevel = initialProgress.current_level;
    let highestLevel = initialProgress.highest_level;
    let score = initialProgress.score;
    let bestScore = initialProgress.best_score;
    let lives = initialProgress.lives > 0 ? initialProgress.lives : INITIAL_LIVES;
    let starsByLevel = { ...(initialProgress.stars_by_level || {}) };

    let levelData = buildLevel(currentLevel);
    let lander = createInitialLanderState(levelData);
    let mode = "ready"; // 'ready' | 'playing' | 'paused' | 'landed' | 'crashed' | 'gameover' | 'timeup'
    let crashReason = "";
    let lastLanding = null;
    let shakeTime = 0;
    const particles = [];

    // Restore saved mid-flight state PAUSED if present & valid
    const rs = initialProgress.resume_state;
    if (rs && Number.isFinite(rs.level) && Number.isFinite(rs.x) && Number.isFinite(rs.y)) {
        currentLevel = Math.max(1, Math.min(999, Math.round(rs.level)));
        levelData = buildLevel(currentLevel);
        score = Math.max(0, Math.round(rs.score ?? score));
        lives = Math.max(1, Math.min(9, Math.round(rs.lives ?? lives)));
        lander = {
            x: Math.max(12, Math.min(GAME_WIDTH - 12, Number(rs.x))),
            y: Math.max(13, Math.min(GAME_HEIGHT - 15, Number(rs.y))),
            vx: Number(rs.vx) || 0,
            vy: Number(rs.vy) || 0,
            fuel: Math.max(0, Number(rs.fuel) ?? levelData.fuel),
            thrustMain: false,
            thrustLeft: false,
            thrustRight: false,
        };
        mode = "paused";
    }

    // ------------------------------------------------------------------------
    // Deterministic background stars per level
    // ------------------------------------------------------------------------
    function makeStars(seed) {
        let a = seed * 1103515245 + 12345;
        const rand = () => {
            a = (a * 1664525 + 1013904223) >>> 0;
            return a / 4294967296;
        };
        const out = [];
        for (let i = 0; i < 65; i++) {
            out.push({
                x: rand() * GAME_WIDTH,
                y: rand() * (GAME_HEIGHT * 0.72),
                r: 0.7 + rand() * 1.5,
                depth: 0.03 + rand() * 0.07,
                phase: rand() * Math.PI * 2,
            });
        }
        return out;
    }
    let bgStars = makeStars(currentLevel);

    // ------------------------------------------------------------------------
    // Canvas sizing (16:9, Retina DPR, safe across resize & orientationchange)
    // ------------------------------------------------------------------------
    function resizeCanvas() {
        if (destroyed) return;
        const availW = Math.max(240, stageEl.clientWidth);
        const availH = Math.max(160, stageEl.clientHeight);
        let width = availW;
        let height = (width * 9) / 16;
        if (height > availH) {
            height = availH;
            width = (height * 16) / 9;
        }
        viewportEl.style.width = `${Math.floor(width)}px`;
        viewportEl.style.height = `${Math.floor(height)}px`;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.round(GAME_WIDTH * dpr);
        canvas.height = Math.round(GAME_HEIGHT * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const onResize = () => {
        resizeCanvas();
        drawFrame(performance.now());
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);

    // ------------------------------------------------------------------------
    // Multi-touch Pointer Events + Keyboard input
    // ------------------------------------------------------------------------
    const activePointers = new Map(); // pointerId -> 'left' | 'right' | 'main'
    const keyState = { left: false, right: false, main: false };
    const ctrlButtons = [...document.querySelectorAll(".tl-ctrl-btn")];

    function syncControlButtonStyles() {
        const activeActions = new Set(activePointers.values());
        for (const btn of ctrlButtons) {
            const act = btn.dataset.action;
            btn.classList.toggle("is-pressed", activeActions.has(act) || keyState[act]);
        }
    }

    function currentInput() {
        const activeActions = new Set(activePointers.values());
        return {
            left: keyState.left || activeActions.has("left"),
            right: keyState.right || activeActions.has("right"),
            main: keyState.main || activeActions.has("main"),
        };
    }

    function clearAllInputs() {
        activePointers.clear();
        keyState.left = false;
        keyState.right = false;
        keyState.main = false;
        sound.setThrust(false, false);
        syncControlButtonStyles();
    }

    for (const btn of ctrlButtons) {
        const action = btn.dataset.action;
        btn.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            sound.unlock();
            activePointers.set(e.pointerId, action);
            try {
                btn.setPointerCapture(e.pointerId);
            } catch { /* ignore if unsupported */ }
            syncControlButtonStyles();
        });

        const releasePointer = (e) => {
            if (activePointers.has(e.pointerId)) {
                activePointers.delete(e.pointerId);
                syncControlButtonStyles();
            }
        };
        btn.addEventListener("pointerup", releasePointer);
        btn.addEventListener("pointercancel", releasePointer);
        btn.addEventListener("lostpointercapture", releasePointer);
    }

    // Prevent Safari page scroll, rubber-banding, double-tap zoom & selection on playfield
    const preventPlayTouch = (e) => {
        if (e.target.closest(".tl-overlay")) return;
        e.preventDefault();
    };
    const preventContext = (e) => e.preventDefault();
    stageEl.addEventListener("touchstart", preventPlayTouch, { passive: false });
    stageEl.addEventListener("touchmove", preventPlayTouch, { passive: false });
    stageEl.addEventListener("contextmenu", preventContext);

    const onKeyDown = (e) => {
        if (destroyed) return;
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
            e.preventDefault();
        }
        sound.unlock();
        if (e.code === "ArrowLeft" || e.code === "KeyA") keyState.left = true;
        if (e.code === "ArrowRight" || e.code === "KeyD") keyState.right = true;
        if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "Space") {
            keyState.main = true;
        }
        if ((e.code === "KeyP" || e.code === "Escape") && !e.repeat) {
            if (mode === "playing") pauseGame();
            else if (mode === "paused") resumeGame();
        }
        if (e.code === "Enter" && !e.repeat && mode !== "playing") {
            const primary = overlayEl.querySelector("[data-primary-cta]");
            primary?.click();
        }
        syncControlButtonStyles();
    };

    const onKeyUp = (e) => {
        if (e.code === "ArrowLeft" || e.code === "KeyA") keyState.left = false;
        if (e.code === "ArrowRight" || e.code === "KeyD") keyState.right = false;
        if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "Space") keyState.main = false;
        syncControlButtonStyles();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearAllInputs);

    // ------------------------------------------------------------------------
    // Persistence helpers (RPC-backed)
    // ------------------------------------------------------------------------
    function buildSavePayload(includeResume) {
        return {
            current_level: currentLevel,
            highest_level: highestLevel,
            score,
            best_score: bestScore,
            lives,
            stars_by_level: starsByLevel,
            resume_state: includeResume
                ? {
                    level: currentLevel,
                    x: Math.round(lander.x * 100) / 100,
                    y: Math.round(lander.y * 100) / 100,
                    vx: Math.round(lander.vx * 100) / 100,
                    vy: Math.round(lander.vy * 100) / 100,
                    fuel: Math.round(lander.fuel * 100) / 100,
                    lives,
                    score,
                }
                : null,
        };
    }

    function persistProgress(includeResume) {
        const payload = buildSavePayload(includeResume);
        saveTinyLanderProgress(payload).catch((err) => {
            console.error("Tiny Lander save failed:", err);
        });
    }

    // ------------------------------------------------------------------------
    // HUD & Overlays
    // ------------------------------------------------------------------------
    function updateHud() {
        hudLevel.textContent = `${currentLevel}`;
        hudLives.textContent = `❤️ ${lives}`;
        hudScore.textContent = score.toLocaleString();

        const fuelPct = levelData.fuel > 0 ? Math.max(0, Math.min(100, (lander.fuel / levelData.fuel) * 100)) : 0;
        hudFuelFill.style.width = `${fuelPct.toFixed(1)}%`;
        hudFuelFill.classList.toggle("is-low", fuelPct <= 25);

        const vx = Math.round(lander.vx);
        const vy = Math.round(lander.vy);
        hudVel.textContent = `${vx} / ${vy}`;
        const safe = isSafeTouchdown(lander.vx, lander.vy);
        const caution = !safe && vy <= SAFE_LANDING_VY * 1.25 && Math.abs(lander.vx) <= SAFE_LANDING_VX * 1.25;
        hudVelPill.classList.toggle("is-safe", safe);
        hudVelPill.classList.toggle("is-caution", caution);
        hudVelPill.classList.toggle("is-danger", !safe && !caution);

        hudTime.textContent = formatRemainingTime(remainingSeconds);
        hudTimePill.classList.toggle("is-warning", remainingSeconds <= 60 && remainingSeconds > 0);
    }

    function showOverlay(html) {
        overlayEl.innerHTML = `<div class="tl-modal">${html}</div>`;
        overlayEl.style.display = "flex";
    }

    function hideOverlay() {
        overlayEl.style.display = "none";
        overlayEl.innerHTML = "";
    }

    function showReadyOverlay() {
        const cp = checkpointForLevel(currentLevel);
        showOverlay(`
            <div class="tl-modal-kicker">Level ${currentLevel}${levelData.isProcedural ? " · Endless Sector" : ""}</div>
            <h3>${esc(levelData.name)}</h3>
            <p class="tl-modal-desc">
                Land gently on the checkered pad. Bonus star for ${levelData.fuelBonus}+ fuel left!
            </p>
            <div class="tl-modal-meta">
                <span>🎯 Pad ${levelData.pad.width}px</span>
                <span>⛽ Fuel ${levelData.fuel}</span>
                <span>🚩 Checkpoint Lv ${cp}</span>
            </div>
            <div class="tl-modal-actions">
                <button type="button" class="btn btn-primary tl-action-btn" id="tlLaunchBtn" data-primary-cta>🚀 Launch</button>
            </div>`);
        document.getElementById("tlLaunchBtn").addEventListener("click", () => {
            sound.unlock();
            startPlaying();
        });
    }

    function showPausedOverlay() {
        const totalStars = totalStarsEarned(starsByLevel);
        showOverlay(`
            <div class="tl-modal-kicker">Flight Paused</div>
            <h3>Level ${currentLevel}: ${esc(levelData.name)}</h3>
            <div class="tl-modal-meta">
                <span>❤️ ${lives}</span>
                <span>🏆 ${score.toLocaleString()}</span>
                <span>⭐ ${totalStars}</span>
                <span>⏱️ ${formatRemainingTime(remainingSeconds)}</span>
            </div>
            <div class="tl-modal-actions">
                <button type="button" class="btn btn-primary tl-action-btn" id="tlContinueBtn" data-primary-cta>▶ Continue</button>
                <a href="#/learner/home" class="btn btn-secondary tl-action-btn">← Home</a>
            </div>`);
        document.getElementById("tlContinueBtn").addEventListener("click", () => {
            sound.unlock();
            resumeGame();
        });
    }

    function showLandedOverlay(info) {
        const starIcons = [0, 1, 2].map((i) => (i < info.stars ? "⭐" : "☆")).join(" ");
        showOverlay(`
            <div class="tl-modal-kicker">Safe Touchdown!</div>
            <div class="tl-stars-display">${starIcons}</div>
            <h3>+${info.earned.toLocaleString()} pts</h3>
            <div class="tl-star-breakdown">
                <span class="${info.gentle ? "earned" : ""}">${info.gentle ? "✓" : "○"} Gentle landing</span>
                <span class="${info.veryGentle ? "earned" : ""}">${info.veryGentle ? "✓" : "○"} Feather landing</span>
                <span class="${info.fuelStar ? "earned" : ""}">${info.fuelStar ? "✓" : "○"} Fuel bonus (${Math.round(lander.fuel)}/${levelData.fuelBonus})</span>
            </div>
            ${info.extraLife ? `<div class="tl-bonus-pill">❤️ +1 Extra Life at Checkpoint!</div>` : ""}
            <div class="tl-modal-actions">
                <button type="button" class="btn btn-primary tl-action-btn" id="tlNextBtn" data-primary-cta>Next: Level ${currentLevel} →</button>
            </div>`);
        document.getElementById("tlNextBtn").addEventListener("click", () => {
            sound.unlock();
            loadLevel(currentLevel, true);
        });
    }

    function showCrashOverlay() {
        showOverlay(`
            <div class="tl-modal-kicker tl-kicker-danger">Crash Landing</div>
            <h3>${esc(crashReason)}</h3>
            <p class="tl-modal-desc">Lives remaining: <strong>❤️ ${lives}</strong></p>
            <div class="tl-modal-actions">
                <button type="button" class="btn btn-primary tl-action-btn" id="tlRetryBtn" data-primary-cta>↻ Retry Level ${currentLevel}</button>
            </div>`);
        document.getElementById("tlRetryBtn").addEventListener("click", () => {
            sound.unlock();
            loadLevel(currentLevel, true);
        });
    }

    function showGameOverOverlay(checkpointLv) {
        showOverlay(`
            <div class="tl-modal-kicker tl-kicker-danger">Out of Lives</div>
            <h3>Mission Run Ended</h3>
            <div class="tl-modal-meta">
                <span>Run Score: ${score.toLocaleString()}</span>
                <span>Best: ${bestScore.toLocaleString()}</span>
                <span>Stars Kept: ⭐ ${totalStarsEarned(starsByLevel)}</span>
            </div>
            <p class="tl-modal-desc">Restart at Checkpoint <strong>Level ${checkpointLv}</strong> with 5 lives.</p>
            <div class="tl-modal-actions">
                <button type="button" class="btn btn-primary tl-action-btn" id="tlRestartCpBtn" data-primary-cta>🔄 Restart Level ${checkpointLv}</button>
                <a href="#/learner/home" class="btn btn-secondary tl-action-btn">← Home</a>
            </div>`);
        document.getElementById("tlRestartCpBtn").addEventListener("click", () => {
            sound.unlock();
            score = 0;
            lives = INITIAL_LIVES;
            currentLevel = checkpointLv;
            loadLevel(currentLevel, true);
        });
    }

    function showTimeUpOverlay() {
        const stars = totalStarsEarned(starsByLevel);
        showOverlay(`
            <div class="tl-modal-kicker">Daily Limit Reached</div>
            <h3>🌙 Time's up — see you tomorrow!</h3>
            <p class="tl-modal-desc">
                Your ${gameDailyMinutes} minutes for today are up. Your progress and flight position are saved!
            </p>
            <div class="tl-modal-meta">
                <span>Level ${currentLevel}</span>
                <span>Best ${bestScore.toLocaleString()}</span>
                <span>⭐ ${stars}</span>
            </div>
            <div class="tl-modal-actions">
                <a href="#/learner/home" class="btn btn-primary tl-action-btn" data-primary-cta>← Back Home</a>
            </div>`);
    }

    // ------------------------------------------------------------------------
    // Mode transitions
    // ------------------------------------------------------------------------
    function loadLevel(lv, autoPlay) {
        if (remainingSeconds <= 0) {
            triggerTimeUp();
            return;
        }
        currentLevel = lv;
        highestLevel = Math.max(highestLevel, currentLevel);
        levelData = buildLevel(currentLevel);
        lander = createInitialLanderState(levelData);
        bgStars = makeStars(currentLevel);
        particles.length = 0;
        clearAllInputs();
        updateHud();
        persistProgress(false);
        if (autoPlay) {
            startPlaying();
        } else {
            mode = "ready";
            showReadyOverlay();
        }
    }

    function startPlaying() {
        mode = "playing";
        hideOverlay();
        lastTime = performance.now();
        accumulator = 0;
        persistProgress(false);
    }

    function pauseGame() {
        if (mode !== "playing") return;
        mode = "paused";
        clearAllInputs();
        persistProgress(true);
        showPausedOverlay();
    }

    function resumeGame() {
        if (mode !== "paused" || remainingSeconds <= 0) return;
        mode = "playing";
        hideOverlay();
        lastTime = performance.now();
        accumulator = 0;
    }

    function triggerTimeUp() {
        if (mode === "timeup") return;
        const wasFlying = mode === "playing" || mode === "paused";
        mode = "timeup";
        remainingSeconds = 0;
        clearAllInputs();
        stopTimers();
        persistProgress(wasFlying);
        updateHud();
        showTimeUpOverlay();
    }

    pauseBtn.addEventListener("click", () => {
        if (mode === "playing") pauseGame();
        else if (mode === "paused") resumeGame();
    });

    muteBtn.addEventListener("click", () => {
        const nowMuted = sound.toggleMute();
        muteBtn.textContent = nowMuted ? "🔇" : "🔊";
    });

    // ------------------------------------------------------------------------
    // Particle FX
    // ------------------------------------------------------------------------
    function spawnExhaustParticles() {
        if (lander.thrustMain) {
            for (let i = 0; i < 2; i++) {
                particles.push({
                    x: lander.x + (Math.random() - 0.5) * 6,
                    y: lander.y + 13,
                    vx: lander.vx * 0.25 + (Math.random() - 0.5) * 40,
                    vy: lander.vy * 0.2 + 70 + Math.random() * 55,
                    life: 0.24 + Math.random() * 0.14,
                    maxLife: 0.38,
                    size: 2 + Math.random() * 2.5,
                    color: Math.random() > 0.35 ? "#ff9f1c" : "#fde047",
                });
            }
        }
        if (lander.thrustLeft) {
            particles.push({
                x: lander.x + 11,
                y: lander.y,
                vx: 65 + Math.random() * 35,
                vy: (Math.random() - 0.5) * 25,
                life: 0.18,
                maxLife: 0.18,
                size: 2,
                color: "#bae6fd",
            });
        }
        if (lander.thrustRight) {
            particles.push({
                x: lander.x - 11,
                y: lander.y,
                vx: -65 - Math.random() * 35,
                vy: (Math.random() - 0.5) * 25,
                life: 0.18,
                maxLife: 0.18,
                size: 2,
                color: "#bae6fd",
            });
        }
    }

    function spawnCrashBurst(x, y) {
        for (let i = 0; i < 36; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 40 + Math.random() * 190;
            particles.push({
                x,
                y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 35,
                life: 0.55 + Math.random() * 0.45,
                maxLife: 1.0,
                size: 2.5 + Math.random() * 3.5,
                color: i % 3 === 0 ? "#ff5470" : i % 3 === 1 ? "#ff9f1c" : "#fef08a",
            });
        }
    }

    function spawnLandingDust(x, y) {
        for (let i = 0; i < 16; i++) {
            const dir = i % 2 === 0 ? -1 : 1;
            particles.push({
                x: x + dir * (6 + Math.random() * 10),
                y,
                vx: dir * (25 + Math.random() * 65),
                vy: -12 - Math.random() * 30,
                life: 0.45 + Math.random() * 0.25,
                maxLife: 0.7,
                size: 2.5 + Math.random() * 2,
                color: "#cbd5e1",
            });
        }
    }

    function stepParticles(dt) {
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vy += 45 * dt;
            p.life -= dt;
            if (p.life <= 0) particles.splice(i, 1);
        }
    }

    // ------------------------------------------------------------------------
    // Fixed-timestep simulation + Canvas drawing
    // ------------------------------------------------------------------------
    function drawMountains(offsetX, color, peaks, baseY) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, GAME_HEIGHT);
        for (let i = 0; i < peaks.length; i++) {
            const px = (i / (peaks.length - 1)) * (GAME_WIDTH + 120) - 60 + offsetX;
            ctx.lineTo(px, baseY - peaks[i]);
        }
        ctx.lineTo(GAME_WIDTH + 60, GAME_HEIGHT);
        ctx.closePath();
        ctx.fill();
    }

    function drawFrame(nowMs) {
        ctx.save();

        // Brief screen shake on crash
        if (shakeTime > 0) {
            const mag = shakeTime * 16;
            ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
        }

        // 1. Gradient sky (no purple)
        const sky = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
        sky.addColorStop(0, "#091224");
        sky.addColorStop(0.55, "#142744");
        sky.addColorStop(1, "#1e3a5f");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

        // 2. Parallax stars
        const camShift = lander.x - GAME_WIDTH / 2;
        for (const s of bgStars) {
            const sx = ((s.x - camShift * s.depth) % GAME_WIDTH + GAME_WIDTH) % GAME_WIDTH;
            const alpha = 0.45 + 0.45 * Math.sin(nowMs * 0.002 + s.phase);
            ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(sx, s.y, s.r, 0, Math.PI * 2);
            ctx.fill();
        }

        // 3. Distant parallax mountain layers
        drawMountains(-camShift * 0.06, "#10213b", [90, 145, 110, 180, 130, 165, 95, 150, 105], GAME_HEIGHT - 80);
        drawMountains(-camShift * 0.12, "#172d4f", [60, 110, 75, 128, 92, 135, 70, 115, 80], GAME_HEIGHT - 45);

        // 4. Ceiling rock (if present)
        const hasCeiling = levelData.ceilingY.some((y) => y > 0);
        if (hasCeiling) {
            const ceilGrad = ctx.createLinearGradient(0, 0, 0, 220);
            ceilGrad.addColorStop(0, "#111827");
            ceilGrad.addColorStop(1, "#273549");
            ctx.fillStyle = ceilGrad;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            for (let i = 0; i < TERRAIN_COLS; i++) {
                ctx.lineTo(i * TERRAIN_STEP, levelData.ceilingY[i]);
            }
            ctx.lineTo(GAME_WIDTH, 0);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = "#475569";
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let i = 0; i < TERRAIN_COLS; i++) {
                const x = i * TERRAIN_STEP;
                const y = levelData.ceilingY[i];
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }

        // 5. Floor terrain with subtle strata & ridge highlight
        const floorGrad = ctx.createLinearGradient(0, 260, 0, GAME_HEIGHT);
        floorGrad.addColorStop(0, "#334155");
        floorGrad.addColorStop(0.5, "#1e293b");
        floorGrad.addColorStop(1, "#0f172a");
        ctx.fillStyle = floorGrad;
        ctx.beginPath();
        ctx.moveTo(0, GAME_HEIGHT);
        for (let i = 0; i < TERRAIN_COLS; i++) {
            ctx.lineTo(i * TERRAIN_STEP, levelData.floorY[i]);
        }
        ctx.lineTo(GAME_WIDTH, GAME_HEIGHT);
        ctx.closePath();
        ctx.fill();

        // Subtle strata texture inside floor
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
        ctx.lineWidth = 2;
        for (let band = 1; band <= 4; band++) {
            ctx.beginPath();
            for (let i = 0; i < TERRAIN_COLS; i++) {
                const x = i * TERRAIN_STEP;
                const y = levelData.floorY[i] + band * 26;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        ctx.restore();

        // Crisp terrain ridge line
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let i = 0; i < TERRAIN_COLS; i++) {
            const x = i * TERRAIN_STEP;
            const y = levelData.floorY[i];
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // 6. Glowing checkered landing pad
        const pad = levelData.pad;
        const safeNow = isSafeTouchdown(lander.vx, lander.vy);
        const beaconColor = safeNow ? "#2ec4b6" : "#ff5470";
        const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.008);

        // Soft glow halo above pad
        const padGlow = ctx.createRadialGradient(
            pad.x + pad.width / 2, pad.y, 4,
            pad.x + pad.width / 2, pad.y, pad.width * 0.85,
        );
        padGlow.addColorStop(0, safeNow ? "rgba(46, 196, 182, 0.28)" : "rgba(255, 159, 28, 0.22)");
        padGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = padGlow;
        ctx.fillRect(pad.x - 30, pad.y - 45, pad.width + 60, 50);

        // Pad deck
        const tileW = 8;
        const padH = 8;
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(pad.x, pad.y - 2, pad.width, padH);
        const numTiles = Math.floor(pad.width / tileW);
        for (let t = 0; t < numTiles; t++) {
            ctx.fillStyle = t % 2 === 0 ? "#ff9f1c" : "#1e293b";
            ctx.fillRect(pad.x + t * tileW, pad.y - 2, tileW, 5);
        }
        ctx.strokeStyle = "#fde68a";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(pad.x, pad.y - 2, pad.width, padH);

        // Edge beacons
        for (const bx of [pad.x + 3, pad.x + pad.width - 3]) {
            ctx.fillStyle = beaconColor;
            ctx.globalAlpha = pulse;
            ctx.beginPath();
            ctx.arc(bx, pad.y - 5, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
        }

        // 7. Particles
        for (const p of particles) {
            ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;

        // 8. Lander spacecraft (hidden when exploded on crash)
        if (mode !== "crashed" && mode !== "gameover") {
            drawLander(nowMs);
        }

        ctx.restore();
    }

    function drawLander(nowMs) {
        const { x, y } = lander;
        ctx.save();
        ctx.translate(x, y);

        // Main thrust flame
        if (lander.thrustMain) {
            const flicker = 12 + Math.sin(nowMs * 0.05) * 4 + Math.random() * 5;
            ctx.fillStyle = "#ff9f1c";
            ctx.beginPath();
            ctx.moveTo(-6, 11);
            ctx.lineTo(0, 11 + flicker);
            ctx.lineTo(6, 11);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = "#fef08a";
            ctx.beginPath();
            ctx.moveTo(-3, 11);
            ctx.lineTo(0, 11 + flicker * 0.6);
            ctx.lineTo(3, 11);
            ctx.closePath();
            ctx.fill();
        }

        // Side RCS jets
        if (lander.thrustLeft) {
            ctx.fillStyle = "#bae6fd";
            ctx.beginPath();
            ctx.moveTo(10, -2);
            ctx.lineTo(20 + Math.random() * 4, 0);
            ctx.lineTo(10, 2);
            ctx.closePath();
            ctx.fill();
        }
        if (lander.thrustRight) {
            ctx.fillStyle = "#bae6fd";
            ctx.beginPath();
            ctx.moveTo(-10, -2);
            ctx.lineTo(-20 - Math.random() * 4, 0);
            ctx.lineTo(-10, 2);
            ctx.closePath();
            ctx.fill();
        }

        // Landing legs + skids
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-7, 6);
        ctx.lineTo(-11, 14);
        ctx.moveTo(7, 6);
        ctx.lineTo(11, 14);
        ctx.moveTo(-13, 14);
        ctx.lineTo(-8, 14);
        ctx.moveTo(8, 14);
        ctx.lineTo(13, 14);
        ctx.stroke();

        // Thruster bell
        ctx.fillStyle = "#64748b";
        ctx.beginPath();
        ctx.moveTo(-5, 7);
        ctx.lineTo(-7, 11);
        ctx.lineTo(7, 11);
        ctx.lineTo(5, 7);
        ctx.closePath();
        ctx.fill();

        // Main capsule body
        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.moveTo(0, -13);
        ctx.lineTo(10, -4);
        ctx.lineTo(9, 7);
        ctx.lineTo(-9, 7);
        ctx.lineTo(-10, -4);
        ctx.closePath();
        ctx.fill();

        // Trim stripe
        ctx.fillStyle = "#ff9f1c";
        ctx.fillRect(-9, 2, 18, 3);

        // Cockpit visor
        ctx.fillStyle = "#3b82f6";
        ctx.beginPath();
        ctx.arc(0, -4, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#93c5fd";
        ctx.beginPath();
        ctx.arc(-1.4, -5.4, 1.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
    }

    // ------------------------------------------------------------------------
    // Main loop & timers (5s heartbeat, 5s flight autosave, 1s UI clock)
    // ------------------------------------------------------------------------
    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let heartbeatTimer = null;
    let autosaveTimer = null;
    let clockTimer = null;

    function tick(now) {
        if (destroyed) return;
        const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
        lastTime = now;

        if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);

        if (mode === "playing") {
            const input = currentInput();
            accumulator += dt;
            while (accumulator >= FIXED_DT && mode === "playing") {
                const preVx = lander.vx;
                const preVy = lander.vy;
                const res = stepLander(lander, levelData, input, FIXED_DT);
                lander = res.state;
                accumulator -= FIXED_DT;

                if (res.outcome === "landed") {
                    const stars = computeLandingStars(preVx, preVy, lander.fuel, levelData.fuelBonus);
                    const earned = computeLandingScore(levelData.levelScore, stars);
                    const gentle = preVy <= GENTLE_LANDING_VY && Math.abs(preVx) <= GENTLE_LANDING_VX;
                    const veryGentle = preVy <= VERY_GENTLE_LANDING_VY && Math.abs(preVx) <= VERY_GENTLE_LANDING_VX;
                    const fuelStar = lander.fuel >= levelData.fuelBonus;

                    score += earned;
                    bestScore = Math.max(bestScore, score);
                    const prevStars = Number(starsByLevel[String(currentLevel)] || 0);
                    if (stars > prevStars) starsByLevel[String(currentLevel)] = stars;

                    const clearedLevel = currentLevel;
                    const nextLives = livesAfterLevelClear(lives, clearedLevel);
                    const extraLife = nextLives > lives;
                    lives = nextLives;
                    currentLevel = Math.min(999, clearedLevel + 1);
                    highestLevel = Math.max(highestLevel, currentLevel);

                    mode = "landed";
                    clearAllInputs();
                    spawnLandingDust(lander.x, levelData.pad.y);
                    sound.playLand(stars);
                    persistProgress(false);

                    lastLanding = { stars, earned, gentle, veryGentle, fuelStar, extraLife };
                    showLandedOverlay(lastLanding);
                } else if (res.outcome === "crashed") {
                    crashReason = res.reason || "Crashed!";
                    lives = Math.max(0, lives - 1);
                    shakeTime = 0.45;
                    spawnCrashBurst(lander.x, lander.y);
                    sound.playCrash();
                    clearAllInputs();

                    if (lives <= 0) {
                        const cp = checkpointForLevel(currentLevel);
                        mode = "gameover";
                        const finalRunScore = score;
                        // Persist checkpoint restart target with 5 lives so leaving on game-over is clean
                        currentLevel = cp;
                        lives = INITIAL_LIVES;
                        score = 0;
                        persistProgress(false);
                        // Keep run score visible in overlay
                        score = finalRunScore;
                        showGameOverOverlay(cp);
                        score = 0;
                        lives = INITIAL_LIVES;
                    } else {
                        mode = "crashed";
                        persistProgress(false);
                        showCrashOverlay();
                    }
                }
            }

            if (mode === "playing") {
                spawnExhaustParticles();
                sound.setThrust(lander.thrustMain || lander.thrustLeft || lander.thrustRight, lander.thrustMain);
            }
        } else {
            sound.setThrust(false, false);
        }

        stepParticles(dt);
        updateHud();
        drawFrame(now);
        rafId = requestAnimationFrame(tick);
    }

    async function sendHeartbeat() {
        if (destroyed || document.visibilityState !== "visible" || remainingSeconds <= 0) return;
        try {
            const left = await tinyLanderHeartbeat(localYMD(new Date()));
            if (destroyed) return;
            if (Number.isFinite(remainingSeconds)) remainingSeconds = left;
            updateHud();
            if (remainingSeconds <= 0) {
                triggerTimeUp();
            }
        } catch (err) {
            console.error("Tiny Lander heartbeat failed:", err);
        }
    }

    function startTimers() {
        stopTimers();
        if (destroyed || document.visibilityState !== "visible" || remainingSeconds <= 0) return;
        heartbeatTimer = setInterval(sendHeartbeat, HEARTBEAT_MS);
        autosaveTimer = setInterval(() => {
            if (!destroyed && document.visibilityState === "visible" && mode === "playing") {
                persistProgress(true);
            }
        }, AUTOSAVE_MS);
        clockTimer = setInterval(() => {
            if (!destroyed && document.visibilityState === "visible" && remainingSeconds > 1) {
                remainingSeconds -= 1;
                updateHud();
            }
        }, 1000);
    }

    function stopTimers() {
        if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
        if (autosaveTimer) { clearInterval(autosaveTimer); autosaveTimer = null; }
        if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
    }

    const onVisibilityChange = () => {
        if (destroyed) return;
        if (document.visibilityState === "hidden") {
            clearAllInputs();
            stopTimers();
            if (mode === "playing") {
                mode = "paused";
                persistProgress(true);
            }
        } else if (document.visibilityState === "visible") {
            if (mode === "paused") {
                showPausedOverlay();
            }
            if (remainingSeconds > 0 && mode !== "timeup") {
                startTimers();
            }
        }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const cleanup = () => {
        if (destroyed) return;
        const wasActiveFlight = mode === "playing" || mode === "paused";
        if (wasActiveFlight) {
            persistProgress(true);
        }
        destroyed = true;
        cancelAnimationFrame(rafId);
        stopTimers();
        clearAllInputs();
        sound.dispose();
        window.removeEventListener("resize", onResize);
        window.removeEventListener("orientationchange", onResize);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("keyup", onKeyUp);
        window.removeEventListener("blur", clearAllInputs);
        stageEl.removeEventListener("touchstart", preventPlayTouch);
        stageEl.removeEventListener("touchmove", preventPlayTouch);
        stageEl.removeEventListener("contextmenu", preventContext);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        globalThis.removeEventListener("hashchange", cleanup);
        window.removeEventListener("pagehide", cleanup);
    };
    globalThis.addEventListener("hashchange", cleanup);
    window.addEventListener("pagehide", cleanup);

    // Boot view
    resizeCanvas();
    updateHud();
    if (mode === "paused") showPausedOverlay();
    else showReadyOverlay();
    startTimers();
    rafId = requestAnimationFrame(tick);
}
