import {
    getWordsWithSRS,
    getWordsForReviewToday,
    getUserSunlight,
    getUserCoins,
    getGardenItems,
    buyGardenItems,
    completeReview,
    recordTestResult,
    getGardenPlants,
    setPlantPosition,
    setPlantPositions,
    placeGardenItem,
    removeGardenItem,
} from "../js/db.js";
import { getRankInfo } from "../js/lib/growth.js";
import { gardenStats } from "../js/lib/garden.js";
import { srsLabel } from "../js/lib/srs.js";
import { createGarden } from "../js/lib/garden3d.js";
import { shopList, SHOP, isPlaceable } from "../js/lib/coins.js";
import { runAfterActivity } from "../js/lib/awards.js";
import { toast, celebrateEvents } from "../js/lib/celebrate.js";
import { showEarnHelp } from "../js/lib/help.js";
import { ensureStarted, stopMusic, audioIcon, mountAudioControls, setAudioTheme } from "../js/lib/audio.js";
import { loadClimate, saveClimate, resolveSky, localHour, resolveHoliday, HOLIDAY_INFO } from "../js/lib/sky.js";

export async function render(container) {
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">🌱</div><p>Growing your garden…</p></div>`;

    const [words, dueRows, sunData, coins, items, plantRows] = await Promise.all([
        getWordsWithSRS(),
        getWordsForReviewToday(),
        getUserSunlight(),
        getUserCoins(),
        getGardenItems(),
        getGardenPlants(),
    ]);

    const dueIds = new Set(dueRows.map((r) => r.word_id));
    const wordById = new Map(words.map((w) => [w.id, w]));
    const rank = getRankInfo(sunData.sun);
    const owned = new Set(items.map((i) => i.item_code));
    const itemCounts = new Map();
    items.forEach((i) => itemCounts.set(i.item_code, (itemCounts.get(i.item_code) || 0) + 1));
    let balance = coins.balance;
    // Sky follows local time (Auto) + chosen weather; see js/lib/sky.js.
    let climate = loadClimate(owned);
    if (climate.sky === "night" && !owned.has("night")) climate.sky = "auto";
    let forcedHour = null; // test hook only
    const currentSky = () =>
        resolveSky(climate, {
            hour: forcedHour ?? localHour(),
            warm: owned.has("sunnyday"),
        });
    let skyState = currentSky();
    let activeHoliday = resolveHoliday(climate.holiday);
    let skyAnim = 0;
    let precipWeather = null;

    // Stored layout: plant positions + positioned ground items. Structures and
    // animals are passed even when col is null so the garden auto-assigns +
    // persists homes for them.
    const STRUCTURES = ["pond", "fountain", "cottage"];
    const isAnimal = (code) => !!SHOP[code]?.animal;
    const isGround = (code) => isPlaceable(code) || STRUCTURES.includes(code) || isAnimal(code);
    const plantPos = new Map(plantRows.map((p) => [p.word_id, { col: p.col, row: p.grid_row }]));
    const placed = items
        .filter(
            (i) =>
                STRUCTURES.includes(i.item_code) ||
                isAnimal(i.item_code) ||
                (isPlaceable(i.item_code) && i.col != null),
        )
        .map((i) => ({
            id: i.id,
            code: i.item_code,
            col: i.col ?? null,
            row: i.grid_row ?? null,
            rotation: i.rotation || 0,
            paint: i.paint || null,
            airline: i.airline || null,
            coating: i.coating || null,
            custom_label: i.custom_label || null,
        }));
    let unplaced = items
        .filter((i) => isPlaceable(i.item_code) && i.col == null)
        .map((i) => ({ id: i.id, code: i.item_code }));
    // Free-roaming decorations only (sky critters / gnome) still passed by code.
    const decorCodes = items.filter((i) => !isGround(i.item_code)).map((i) => i.item_code);

    // Recomputed live after an in-garden review (word objects are shared with `words`).
    const countsHtml = () => {
        const c = gardenStats(words);
        return `
            <span title="Seeds">🌱 ${c[0]}</span>
            <span title="Sprouts">🌿 ${c[1]}</span>
            <span title="Flowers">🌷 ${c[2]}</span>
            <span title="Trees">🌳 ${c[3]}</span>
            <span title="Golden">🏆 ${c[4] + c[5]}</span>`;
    };
    const waterCtaHtml = () => {
        const n = dueIds.size;
        return n > 0
            ? `<a class="btn btn-primary btn-sm" href="#/learner/review">💧 ${n} need watering — Review all →</a>`
            : `<span class="gt-allgood">✓ All plants happy</span>`;
    };

    container.innerHTML = `
        <div class="garden-fs" data-night="${skyState.isNight ? "1" : "0"}" data-weather="${climate.weather}">
            <div class="garden-topbar">
                <div class="gt-row gt-top">
                    <span class="gt-rank">${rank.emoji} ${esc(rank.name)}</span>
                    <span class="gt-sun">☀️ ${sunData.sun}</span>
                    <span class="gt-counts">${countsHtml()}</span>
                    <button id="climateBtn" class="btn btn-secondary btn-sm gt-icon-btn" title="Sky & weather" aria-label="Sky and weather controls" aria-haspopup="dialog" aria-expanded="false">${skyState.icon}</button>
                    <span style="flex:1"></span>
                    <span class="coin-chip" id="coinWallet">🪙 ${balance}</span>
                    <button id="shopBtn" class="btn btn-secondary btn-sm gt-icon-btn">🛒 Shop</button>
                    <button id="musicBtn" class="btn btn-secondary btn-sm gt-icon-btn" title="Sound controls" aria-haspopup="dialog" aria-expanded="false">${audioIcon()}</button>
                    <button id="helpBtn" class="help-btn" title="How to earn">?</button>
                </div>
                <div class="gt-row gt-actions">
                    <span id="waterSlot">${waterCtaHtml()}</span>
                    <button id="arrangeBtn" class="btn btn-secondary btn-sm">✋ Arrange</button>
                </div>
            </div>

            <div class="garden-sky-decor" aria-hidden="true">
                <span class="sky-stars"></span>
                <span id="skyBody" class="sky-body" data-kind="${skyState.body}">${skyBodySvg(skyState.body)}</span>
                <span class="sky-cloud sky-cloud-a">${CLOUD_SVG}</span>
                <span class="sky-cloud sky-cloud-b">${CLOUD_SVG}</span>
                <span class="sky-cloud sky-cloud-c">${CLOUD_SVG}</span>
                <span class="sky-cloud sky-cloud-d">${CLOUD_SVG}</span>
                <span class="sky-cloud sky-cloud-e">${CLOUD_SVG}</span>
            </div>
            <div id="skyPrecip" class="sky-precip" aria-hidden="true"></div>

            ${
                words.length === 0
                    ? `<div class="garden-empty"><div style="font-size:3rem">🌱</div>
                     <p>Add words and review them to grow your garden!</p>
                     <a href="#/learner/words" class="btn btn-primary">Add your first word</a></div>`
                    : `<canvas id="gardenCanvas" class="garden-canvas"></canvas>`
            }

            ${
                words.length
                    ? `
                <div id="gardenNav" class="garden-nav" aria-label="Garden navigation controls">
                    <div class="garden-nav-pad" aria-label="Pan and zoom garden view">
                        <button type="button" class="garden-nav-btn garden-nav-zoom-in" data-nav="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
                        <button type="button" class="garden-nav-btn garden-nav-up" data-nav-pan data-pan-x="0" data-pan-z="1" title="Pan up" aria-label="Pan up">↑</button>
                        <button type="button" id="gardenNavTarget" class="garden-nav-btn garden-nav-target" data-nav="target" title="Set center" aria-label="Set center" aria-pressed="false">⌖</button>
                        <button type="button" class="garden-nav-btn garden-nav-left" data-nav-pan data-pan-x="-1" data-pan-z="0" title="Pan left" aria-label="Pan left">←</button>
                        <button type="button" class="garden-nav-btn garden-nav-home" data-nav="home" title="Recenter" aria-label="Recenter">◎</button>
                        <button type="button" class="garden-nav-btn garden-nav-right" data-nav-pan data-pan-x="1" data-pan-z="0" title="Pan right" aria-label="Pan right">→</button>
                        <button type="button" class="garden-nav-btn garden-nav-zoom-out" data-nav="zoom-out" title="Zoom out" aria-label="Zoom out">−</button>
                        <button type="button" class="garden-nav-btn garden-nav-down" data-nav-pan data-pan-x="0" data-pan-z="-1" title="Pan down" aria-label="Pan down">↓</button>
                        <button type="button" class="garden-nav-btn garden-nav-fit" data-nav="fit" title="Fit all" aria-label="Fit all">⛶</button>
                    </div>
                </div>`
                    : ""
            }

            <div id="plantPopup" class="garden-popup garden-popup-fs" style="display:none">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.4rem">
                    <span id="popupWord" style="font-size:1.4rem;font-weight:700"></span>
                    <span style="display:flex;align-items:center;gap:0.35rem">
                        <span id="popupLevel" style="font-size:0.9rem"></span>
                        <button id="plantPopupClose" class="modal-close" title="Close" style="font-size:1.1rem;line-height:1;padding:0 0.1rem">✕</button>
                    </span>
                </div>
                <p id="popupDef" style="font-size:0.88rem;color:#555;margin:0 0 0.2rem"></p>
                <p id="popupChi" style="font-size:0.9rem;margin:0 0 0.65rem"></p>
                <div id="popupActions"></div>
            </div>

            <div id="shopDrawer" class="garden-shop" style="display:none"></div>

            <div id="arrangeTray" class="garden-tray" style="display:none"></div>
            <div id="itemPanel" class="garden-itempanel" style="display:none"></div>
        </div>`;

    // ── 3D scene ────────────────────────────────────────────────────────────
    let controller = null;
    if (words.length) {
        const canvas = document.getElementById("gardenCanvas");
        controller = createGarden(canvas, {
            words,
            dueIds,
            plantPos,
            placed,
            items: decorCodes, // sky critters / gnome (stack)
            night: skyState.isNight,
            warm: owned.has("sunnyday"),
            light: skyState,
            holiday: activeHoliday,
            onPlantClick: (id) => showPlantPopup(wordById.get(id)),
            onAssignHomes: (homes) => {
                if (homes.length) setPlantPositions(homes).catch(() => {});
            },
            onPlantMoved: (wordId, col, row) => {
                setPlantPosition(wordId, col, row).catch(() => {});
            },
            onItemMoved: (id, col, row, rotation, metadata = {}) => {
                const stored = items.find((i) => i.id === id);
                if (stored) {
                    stored.rotation = Number(rotation ?? stored.rotation ?? 0);
                    if (metadata.custom_label != null) stored.custom_label = metadata.custom_label;
                    if (metadata.paint != null) stored.paint = metadata.paint;
                    if (metadata.airline != null) stored.airline = metadata.airline;
                    if (metadata.coating != null) stored.coating = metadata.coating;
                }
                placeGardenItem(id, col, row, rotation, {
                    paint: metadata.paint ?? stored?.paint ?? null,
                    airline: metadata.airline ?? stored?.airline ?? null,
                    coating: metadata.coating ?? stored?.coating ?? null,
                    custom_label: metadata.custom_label ?? stored?.custom_label ?? null,
                }).catch(() => {});
                if (unplaced.some((u) => u.id === id)) {
                    unplaced = unplaced.filter((u) => u.id !== id);
                    renderTray();
                }
            },
            onItemRemoved: (id) => onItemRemoved(id),
            onSelectItem: (id) => showItemPanel(id),
            onInvalidDrop: (reason) => toast(reason),
            onSetCenterModeChange: (active) => setNavCenterActive(active),
        });
        bindGardenNav();
    }

    function setNavCenterActive(active) {
        const btn = document.getElementById("gardenNavTarget");
        btn?.classList.toggle("active", !!active);
        btn?.setAttribute("aria-pressed", active ? "true" : "false");
    }

    function bindGardenNav() {
        const nav = document.getElementById("gardenNav");
        if (!nav || !controller) return;
        // Hold-to-repeat for pan AND zoom: one step on tap, then smooth
        // continuous movement while held (rAF, time-based so speed is the
        // same at any refresh rate). Stops on up/cancel/leave/blur/hidden —
        // no stuck panning. Other buttons act on click as before.
        let hold = null; // { btn, raf, last, heldMs }
        const stopHold = () => {
            if (!hold) return;
            cancelAnimationFrame(hold.raf);
            hold.btn.classList.remove("active");
            hold = null;
            window.removeEventListener("pointerup", stopHold);
            window.removeEventListener("pointercancel", stopHold);
            window.removeEventListener("blur", stopHold);
            document.removeEventListener("visibilitychange", stopHold);
        };
        const stepHold = (btn, dtMs) => {
            // ~2.2 steps/sec after a 220ms tap grace period.
            const steps = dtMs / 450;
            if (btn.dataset.navPan !== undefined) {
                controller.panView(
                    Number(btn.dataset.panX || 0) * steps,
                    Number(btn.dataset.panZ || 0) * steps,
                );
            } else if (btn.dataset.nav === "zoom-in" || btn.dataset.nav === "zoom-out") {
                controller.zoomView(btn.dataset.nav === "zoom-in" ? "in" : "out", steps);
            }
        };
        nav.addEventListener("pointerdown", (e) => {
            const btn = e.target.closest("[data-nav-pan], [data-nav='zoom-in'], [data-nav='zoom-out']");
            if (!btn || e.button > 0) return;
            e.preventDefault();
            e.stopPropagation();
            stopHold();
            btn.classList.add("active");
            // Immediate single step so a tap feels responsive.
            if (btn.dataset.navPan !== undefined)
                controller.panView(Number(btn.dataset.panX || 0), Number(btn.dataset.panZ || 0));
            else controller.zoomView(btn.dataset.nav === "zoom-in" ? "in" : "out");
            hold = { btn, raf: 0, last: performance.now(), heldMs: 0 };
            const tick = (now) => {
                if (!hold || hold.btn !== btn) return;
                const dt = Math.min(100, now - hold.last);
                hold.last = now;
                hold.heldMs += dt;
                if (hold.heldMs > 220) stepHold(btn, dt);
                hold.raf = requestAnimationFrame(tick);
            };
            hold.raf = requestAnimationFrame(tick);
            window.addEventListener("pointerup", stopHold);
            window.addEventListener("pointercancel", stopHold);
            window.addEventListener("blur", stopHold);
            document.addEventListener("visibilitychange", stopHold);
        });
        nav.addEventListener("pointerleave", stopHold);
        nav.addEventListener("contextmenu", (e) => e.preventDefault());

        nav.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const btn = e.target.closest("[data-nav]");
            if (!btn) return;
            const action = btn.dataset.nav;
            if (action === "zoom-in" || action === "zoom-out") return; // handled on pointerdown
            if (action === "target") {
                const active = btn.classList.contains("active");
                if (active) controller.cancelSetCenterMode();
                else {
                    popup.style.display = "none";
                    panel.style.display = "none";
                    controller.beginSetCenterMode();
                }
            } else {
                controller.cancelSetCenterMode();
                if (action === "home") controller.recenterView();
                if (action === "fit") controller.fitGardenView();
            }
        });
    }

    // Fit the app to the *visible* viewport: iOS Safari's dynamic toolbar
    // and rotation change visualViewport without a reliable window resize,
    // which used to leave the nav pad / popup clipped below the fold.
    const syncAppHeight = () => {
        const h = window.visualViewport?.height || window.innerHeight;
        if (h) document.documentElement.style.setProperty("--garden-app-height", `${Math.round(h)}px`);
    };
    syncAppHeight();
    window.visualViewport?.addEventListener("resize", syncAppHeight);
    window.visualViewport?.addEventListener("scroll", syncAppHeight);
    window.addEventListener("resize", syncAppHeight);
    window.addEventListener("orientationchange", syncAppHeight);

    setAudioTheme(skyState.isNight ? "night" : "day");
    applySky(false);
    // Start soft music on the first tap (browser autoplay rules); prefs persist.
    const startAudioOnce = () => {
        ensureStarted();
        document.removeEventListener("pointerdown", startAudioOnce);
    };
    document.addEventListener("pointerdown", startAudioOnce);

    // Dispose the WebGL scene + stop music when navigating away.
    let cleanedUp = false;
    const cleanupGarden = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        controller?.dispose();
        stopMusic();
        cleanupAudioControls();
        window.visualViewport?.removeEventListener("resize", syncAppHeight);
        window.visualViewport?.removeEventListener("scroll", syncAppHeight);
        window.removeEventListener("resize", syncAppHeight);
        window.removeEventListener("orientationchange", syncAppHeight);
        document.documentElement.style.removeProperty("--garden-app-height");
        document.removeEventListener("pointerdown", startAudioOnce);
        clearInterval(skyTimer);
        document.removeEventListener("visibilitychange", onSkyVisibility);
        cleanupClimateControls();
        if (window.__gardenSky) delete window.__gardenSky;
        globalThis.removeEventListener("hashchange", cleanupGarden);
    };
    globalThis.addEventListener("hashchange", cleanupGarden);

    // ── Top-bar buttons: help + sound controls popover ─────────────────────────
    document.getElementById("helpBtn").addEventListener("click", showEarnHelp);
    const cleanupAudioControls = mountAudioControls(document.getElementById("musicBtn"));
    const cleanupClimateControls = mountClimateControls(document.getElementById("climateBtn"));
    // Sky tracks the clock: refresh every minute and when the tab returns.
    const skyTimer = setInterval(() => applySky(false), 60_000);
    const onSkyVisibility = () => {
        if (!document.hidden) applySky(false);
    };
    document.addEventListener("visibilitychange", onSkyVisibility);
    // Test hook (headless screenshots): force an hour / climate.
    window.__gardenSky = {
        setHour: (h) => { forcedHour = h; applySky(false); },
        setClimate: (c) => { climate = { ...climate, ...c }; applySky(false); },
        state: () => ({ climate, sky: skyState }),
    };

    // ── Plant popup ───────────────────────────────────────────────────────────
    const popup = document.getElementById("plantPopup");
    document.getElementById("plantPopupClose")?.addEventListener("click", (e) => {
        e.stopPropagation();
        popup.style.display = "none";
    });

    function refreshTopbar() {
        document.querySelector(".gt-counts").innerHTML = countsHtml();
        document.getElementById("waterSlot").innerHTML = waterCtaHtml();
    }

    // ── Sky & climate ──────────────────────────────────────────────────────
    function applySky(animate = true) {
        const target = currentSky();
        const fs = document.querySelector(".garden-fs");
        if (!fs) return;
        const paint = (st) => {
            fs.style.setProperty("--sky-top", st.top);
            fs.style.setProperty("--sky-horizon", st.horizon);
            fs.style.setProperty("--sky-stars", String(st.nightFactor));
            fs.dataset.night = st.isNight ? "1" : "0";
            fs.dataset.weather = st.weather;
            fs.dataset.holiday = activeHoliday || "";
            const body = document.getElementById("skyBody");
            if (body) {
                if (body.dataset.kind !== st.body) {
                    body.dataset.kind = st.body;
                    body.innerHTML = skyBodySvg(st.body);
                }
                body.style.left = `${8 + st.bodyX * 84}%`;
                body.style.top = `${34 - st.bodyY * 20}%`;
            }
            const btn = document.getElementById("climateBtn");
            if (btn) btn.textContent = st.icon;
            controller?.setTheme({ night: st.isNight, warm: owned.has("sunnyday"), light: st });
            setAudioTheme(st.isNight ? "night" : "day");
        };
        const nextHoliday = resolveHoliday(climate.holiday);
        if (nextHoliday !== activeHoliday) {
            activeHoliday = nextHoliday;
            controller?.setHoliday(activeHoliday);
        }
        buildPrecip(target.weather, activeHoliday);
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        cancelAnimationFrame(skyAnim);
        if (!animate || reduced || !skyState) {
            skyState = target;
            paint(target);
            return;
        }
        // Smooth ~0.9s colour/light transition on manual changes.
        const from = skyState;
        const t0 = performance.now();
        const parse = (css) => css.match(/\d+/g).map(Number);
        const mixCss = (a, b, t) =>
            `rgb(${parse(a).map((v, i) => Math.round(v + (parse(b)[i] - v) * t)).join(", ")})`;
        const step = (now) => {
            const t = Math.min(1, (now - t0) / 900);
            const e = t * t * (3 - 2 * t);
            paint({
                ...target,
                top: mixCss(from.top, target.top, e),
                horizon: mixCss(from.horizon, target.horizon, e),
                ambientColour: mixCss(from.ambientColour, target.ambientColour, e),
                sunColour: mixCss(from.sunColour, target.sunColour, e),
                ambient: from.ambient + (target.ambient - from.ambient) * e,
                sun: from.sun + (target.sun - from.sun) * e,
                nightFactor: from.nightFactor + (target.nightFactor - from.nightFactor) * e,
                bodyX: from.bodyX + (target.bodyX - from.bodyX) * e,
                bodyY: from.bodyY + (target.bodyY - from.bodyY) * e,
            });
            if (t < 1) skyAnim = requestAnimationFrame(step);
            else skyState = target;
        };
        skyAnim = requestAnimationFrame(step);
    }

    function buildPrecip(weather, holiday = null) {
        const key = weather + "|" + (holiday || "");
        if (key === precipWeather) return;
        precipWeather = key;
        const box = document.getElementById("skyPrecip");
        if (!box) return;
        box.innerHTML = "";
        const petals = holiday === "spring" && weather === "clear";
        if (weather !== "rain" && weather !== "snow" && weather !== "candy" && !petals) return;
        // Deterministic pseudo-random spread; modest counts for iPad.
        const n = weather === "rain" ? 70 : weather === "candy" ? 42 : petals ? 30 : 55;
        let seed = 42;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
        for (let i = 0; i < n; i++) {
            const el = document.createElement("span");
            if (weather === "rain") {
                el.className = "sky-drop";
                el.style.left = `${rnd() * 104 - 2}%`;
                el.style.animationDuration = `${0.55 + rnd() * 0.35}s`;
                el.style.animationDelay = `${-rnd() * 0.9}s`;
                el.style.opacity = String(0.45 + rnd() * 0.5);
            } else if (petals) {
                el.className = "sky-petal";
                el.style.left = `${rnd() * 100}%`;
                el.style.animationDuration = `${7 + rnd() * 6}s`;
                el.style.animationDelay = `${-rnd() * 12}s`;
                el.style.setProperty("--candy-sway", `${(rnd() * 8 - 4).toFixed(1)}vw`);
                el.style.setProperty("--candy-spin", `${Math.round(rnd() * 360 - 180)}deg`);
                el.style.opacity = String(0.65 + rnd() * 0.35);
            } else if (weather === "candy") {
                const palettes = [["#ff8fb8","#ffd3e4"],["#7fd4c1","#d8f6ee"],["#ffc46b","#ffe9c4"],["#a8c8ff","#e2eeff"],["#ff9d8a","#ffe0d6"],["#c3a6ff","#eee6ff"]];
                const [c1, c2] = palettes[i % palettes.length];
                el.className = "sky-candy";
                el.innerHTML = CANDY_SVGS[i % CANDY_SVGS.length](c1, c2);
                el.style.left = `${rnd() * 98}%`;
                el.style.width = `${22 + rnd() * 20}px`;
                el.style.animationDuration = `${6 + rnd() * 5}s`;
                el.style.animationDelay = `${-rnd() * 10}s`;
                el.style.setProperty("--candy-sway", `${(rnd() * 6 - 3).toFixed(1)}vw`);
                el.style.setProperty("--candy-spin", `${Math.round(rnd() * 360 - 180)}deg`);
                el.style.opacity = String(0.85 + rnd() * 0.15);
            } else {
                el.className = "sky-flake";
                el.textContent = "❄";
                el.style.left = `${rnd() * 100}%`;
                el.style.fontSize = `${10 + rnd() * 14}px`;
                el.style.animationDuration = `${5 + rnd() * 5}s`;
                el.style.animationDelay = `${-rnd() * 9}s`;
                el.style.opacity = String(0.6 + rnd() * 0.4);
            }
            box.appendChild(el);
        }
    }

    function setClimate(partial) {
        const next = { ...climate, ...partial };
        // Manual Night anytime is the Night Theme shop item; Auto night
        // (real local time) is free for everyone.
        if (next.sky === "night" && !owned.has("night")) return;
        climate = next;
        saveClimate(climate);
        applySky(true);
    }

    function mountClimateControls(button) {
        const pop = document.createElement("div");
        pop.className = "climate-popover";
        pop.hidden = true;
        pop.setAttribute("role", "dialog");
        pop.setAttribute("aria-label", "Sky and weather controls");
        document.body.appendChild(pop);
        const skyChoices = [
            ["auto", "🕐 Auto"],
            ["day", "☀️ Day"],
            ["night", "🌙 Night"],
        ];
        const weatherChoices = [
            ["clear", "🌤️ Clear"],
            ["cloudy", "☁️ Cloudy"],
            ["rain", "🌧️ Rain"],
            ["snow", "🌨️ Snow"],
            ["candy", "🍬 Candy"],
        ];
        const sync = () => {
            const now = new Date();
            const hh = String(now.getHours()).padStart(2, "0");
            const mm = String(now.getMinutes()).padStart(2, "0");
            const canNight = owned.has("night");
            pop.innerHTML = `
                <div class="climate-head"><strong>Sky &amp; weather</strong>
                    <span class="climate-now">${skyState.icon} ${skyState.label} · ${hh}:${mm}</span></div>
                <div class="climate-label">Sky</div>
                <div class="climate-row">${skyChoices
                    .map(
                        ([v, label]) =>
                            `<button type="button" class="climate-choice${climate.sky === v ? " active" : ""}" data-sky="${v}" ${v === "night" && !canNight ? 'disabled title="Buy Night Theme in the Shop to force night"' : ""}>${label}${v === "night" && !canNight ? " 🔒" : ""}</button>`,
                    )
                    .join("")}</div>
                <div class="climate-label">Weather</div>
                <div class="climate-row">${weatherChoices
                    .map(
                        ([v, label]) =>
                            `<button type="button" class="climate-choice${climate.weather === v ? " active" : ""}" data-weather="${v}">${label}</button>`,
                    )
                    .join("")}</div>
                <div class="climate-label">Holiday decor ${activeHoliday ? `· ${HOLIDAY_INFO[activeHoliday].icon} ${HOLIDAY_INFO[activeHoliday].label}` : ""}</div>
                <select class="climate-select" data-holiday aria-label="Holiday decorations">
                    <option value="auto" ${climate.holiday === "auto" ? "selected" : ""}>🎉 Auto (by date)</option>
                    <option value="off" ${climate.holiday === "off" ? "selected" : ""}>Off</option>
                    ${Object.entries(HOLIDAY_INFO).map(([v, h]) => `<option value="${v}" ${climate.holiday === v ? "selected" : ""}>${h.icon} ${h.label} (preview)</option>`).join("")}
                </select>
                <div class="climate-hint">Auto follows your local time — dawn, midday, dusk and night. 🍬 Candy rain is free for everyone. Holiday decor appears automatically in its season${
                    canNight ? "" : "; night arrives free at night-time, 🔒 Night forces it anytime (Shop)"
                }${owned.has("sunnyday") ? ". ☀️ Sunny Day adds extra-warm daytime light." : "."}</div>`;
            button.setAttribute("aria-expanded", pop.hidden ? "false" : "true");
        };
        const place = () => {
            const r = button.getBoundingClientRect();
            pop.style.top = `${r.bottom + 8}px`;
            pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`;
        };
        const close = () => {
            pop.hidden = true;
            sync();
        };
        const onButton = (e) => {
            e.stopPropagation();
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
        const onChange = (e) => {
            const sel = e.target.closest("[data-holiday]");
            if (!sel) return;
            setClimate({ holiday: sel.value });
            sync();
        };
        const onClick = (e) => {
            const b = e.target.closest("[data-sky], [data-weather]");
            if (!b || b.disabled) return;
            if (b.dataset.sky) setClimate({ sky: b.dataset.sky });
            else setClimate({ weather: b.dataset.weather });
            sync();
        };
        button.addEventListener("click", onButton);
        document.addEventListener("pointerdown", onDocPointer);
        document.addEventListener("keydown", onKey);
        pop.addEventListener("click", onClick);
        pop.addEventListener("change", onChange);
        pop.addEventListener("pointerdown", (e) => e.stopPropagation());
        sync();
        return () => {
            button.removeEventListener("click", onButton);
            document.removeEventListener("pointerdown", onDocPointer);
            document.removeEventListener("keydown", onKey);
            pop.remove();
        };
    }

    function showPlantPopup(word) {
        if (!word) return;
        const level = word.review_level ?? 0;
        const isDue = dueIds.has(word.id);
        const primaryDef = (word.english_definition || "").split("\n").find(Boolean) || "";
        const defEl = document.getElementById("popupDef");
        const chiEl = document.getElementById("popupChi");
        const actions = document.getElementById("popupActions");

        document.getElementById("popupWord").textContent = word.word;
        document.getElementById("popupLevel").textContent = srsLabel(level);
        defEl.textContent = primaryDef;
        chiEl.textContent = word.chinese_definition ? "🇨🇳 " + word.chinese_definition : "";

        if (!isDue) {
            defEl.style.display = chiEl.style.display = "block";
            actions.innerHTML =
                '<span style="color:#52c41a;font-size:0.85rem">✓ Feeling great — no water needed yet</span>';
            popup.style.display = "block";
            return;
        }

        // Due → quick in-garden review (no page jump). Hide the answer first.
        defEl.style.display = chiEl.style.display = "none";
        actions.innerHTML =
            '<button id="gWater" class="btn btn-primary btn-sm" style="width:100%">💧 Water it — do you remember?</button>';
        popup.style.display = "block";
        document.getElementById("gWater").addEventListener("click", (e) => {
            e.stopPropagation();
            defEl.style.display = chiEl.style.display = "block";
            actions.innerHTML = `
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem">
                    <button id="gWrong" class="btn btn-danger btn-sm">✗ Forgot</button>
                    <button id="gRight" class="btn btn-success btn-sm">✓ I knew it</button>
                </div>`;
            document.getElementById("gRight").addEventListener("click", (e) => {
                e.stopPropagation();
                handleGardenReview(word, true);
            });
            document.getElementById("gWrong").addEventListener("click", (e) => {
                e.stopPropagation();
                handleGardenReview(word, false);
            });
        });
    }

    async function handleGardenReview(word, correct) {
        popup.style.display = "none";
        const [newLevel] = await Promise.all([
            completeReview(word.id, correct),
            recordTestResult(word.id, "review", correct),
        ]);
        dueIds.delete(word.id);
        word.review_level = newLevel; // shared ref → gardenStats picks it up
        controller?.growPlant(word.id, newLevel);
        refreshTopbar();

        const result = await runAfterActivity({
            sessionType: "review",
            answered: 1,
            correct: correct ? 1 : 0,
            perfectSession: correct,
            maxCombo: correct ? 1 : 0,
        });
        balance = result.coins.balance;
        document.getElementById("coinWallet").textContent = `🪙 ${balance}`;
        document.querySelector(".gt-sun").textContent = `☀️ ${result.sun}`;
        celebrateEvents(result.events);
    }
    // Tap anywhere that isn't the canvas (raycaster handles that) or the popup closes it.
    document.querySelector(".garden-fs").addEventListener("click", (e) => {
        if (e.target.id === "gardenCanvas") return;
        if (e.target.closest(".garden-topbar, .garden-shop")) return;
        if (popup.style.display === "block" && !popup.contains(e.target)) popup.style.display = "none";
    });

    // ── Arrange mode: tray + drag-to-place + selected-item panel ───────────────
    const tray = document.getElementById("arrangeTray");
    const panel = document.getElementById("itemPanel");
    let arrangeOn = false;

    const arrangeBtn = document.getElementById("arrangeBtn");
    arrangeBtn?.addEventListener("click", () => setArrange(!arrangeOn));

    function setArrange(on) {
        arrangeOn = on && !!controller;
        controller?.setArrangeMode(arrangeOn);
        arrangeBtn.textContent = arrangeOn ? "✓ Done" : "✋ Arrange";
        arrangeBtn.classList.toggle("btn-primary", arrangeOn);
        tray.style.display = arrangeOn ? "flex" : "none";
        panel.style.display = "none";
        popup.style.display = "none";
        if (arrangeOn) renderTray();
    }

    function renderTray() {
        // group unplaced placeable items by code, show one draggable chip each
        const byCode = new Map();
        unplaced.forEach((u) => byCode.set(u.code, (byCode.get(u.code) || 0) + 1));
        const chips = [...byCode.entries()]
            .map(
                ([code, n]) =>
                    `<button class="tray-chip" data-code="${code}">
                <span class="tray-ic">${SHOP[code].icon}</span>
                <span class="tray-name">${esc(SHOP[code].name)}</span>
                <span class="tray-n">×${n}</span>
             </button>`,
            )
            .join("");
        tray.innerHTML = `
            <div class="tray-hint">${
                unplaced.length
                    ? "Drag onto a block. Tap a placed item to rotate or remove it."
                    : "Buy roads, rails, fences, runways, vehicles, towers or squishies in the 🛒 Shop, then drag them here."
            }</div>
            <div class="tray-row">${chips}</div>`;
        tray.querySelectorAll(".tray-chip").forEach((chip) =>
            chip.addEventListener("pointerdown", (e) => {
                e.preventDefault();
                const code = chip.dataset.code;
                const next = unplaced.find((u) => u.code === code);
                if (next) controller?.beginPlaceFromTray(code, next.id, e);
            }),
        );
    }

    function showItemPanel(id) {
        if (!id) {
            panel.style.display = "none";
            return;
        }
        const item = items.find((i) => i.id === id);
        const fp = item ? SHOP[item.item_code]?.footprint : null;
        // Square squishies keep their facing; non-square ones (toast/butter)
        // rotate 0°/90°. Buildings keep the existing rotate behaviour.
        const canRotate = !!fp && !(SHOP[item.item_code]?.squishy && fp[0] === fp[1]);
        const paint =
            item?.item_code === "car"
                ? `
            <span class="car-paint-label">Paint</span>
            ${["red", "blue", "green"].map((color) => `<button class="btn btn-secondary btn-sm car-paint" data-paint="${color}">${color}</button>`).join("")}`
                : "";
        const airplane =
            item?.item_code === "privatejet"
                ? `<label>Airline <select id="planeAirline"><option>Air Canada</option><option>Westjet</option><option>Flair</option><option>China Eastern</option><option>Air China</option></select></label>
                   <label>Coating <select id="planeCoating"><option>Gloss</option><option>Matte</option><option>Metallic</option></select></label>`
                : "";
        const streetLabel =
            item?.item_code === "streetlabel"
                ? `<label>Street name <input id="streetLabel" type="text" maxlength="24" value="${esc(item.custom_label || "YOUR STREET")}"></label>`
                : "";
        panel.innerHTML = `${paint}${airplane}${streetLabel}${canRotate ? '<button id="rotateItem" class="btn btn-secondary btn-sm">↻ Rotate</button>' : ""}<button id="delItem" class="btn btn-danger btn-sm">🗑 Remove</button>`;
        panel.style.display = "flex";
        const airlineSelect = panel.querySelector("#planeAirline");
        const coatingSelect = panel.querySelector("#planeCoating");
        if (airlineSelect) airlineSelect.value = item.airline || "Air Canada";
        if (coatingSelect) coatingSelect.value = item.coating || "Gloss";
        const savePlaneStyle = () => {
            const stored = items.find((i) => i.id === id);
            if (!stored) return;
            stored.airline = airlineSelect.value;
            stored.coating = coatingSelect.value;
            controller?.setPlaneStyle(id, stored.airline, stored.coating);
        };
        airlineSelect?.addEventListener("change", savePlaneStyle);
        coatingSelect?.addEventListener("change", savePlaneStyle);
        panel.querySelector("#streetLabel")?.addEventListener("change", (event) => {
            controller?.setStreetLabel(id, event.currentTarget.value);
        });
        panel.querySelectorAll(".car-paint").forEach((button) =>
            button.addEventListener("click", () => {
                controller?.setCarColor(id, button.dataset.paint);
                const stored = items.find((i) => i.id === id);
                if (stored) stored.paint = button.dataset.paint;
            }),
        );
        panel.querySelector("#rotateItem")?.addEventListener("click", () => {
            controller?.rotateItem(id);
        });
        panel.querySelector("#delItem").addEventListener("click", () => controller?.removeSelected());
    }

    async function onItemRemoved(id) {
        panel.style.display = "none";
        const row = items.find((i) => i.id === id);
        try {
            await removeGardenItem(id);
            if (row) {
                itemCounts.set(row.item_code, Math.max(0, (itemCounts.get(row.item_code) || 1) - 1));
                balance += SHOP[row.item_code]?.cost || 0; // derived balance refunds on delete
                document.getElementById("coinWallet").textContent = `🪙 ${balance}`;
            }
            unplaced = unplaced.filter((u) => u.id !== id);
            toast("Removed — coins refunded.");
        } catch {
            toast("Could not remove that.");
        }
    }

    // ── Shop drawer ─────────────────────────────────────────────────────────
    const drawer = document.getElementById("shopDrawer");
    document.getElementById("shopBtn").addEventListener("click", () => {
        drawer.style.display = drawer.style.display === "none" ? "block" : "none";
        if (drawer.style.display === "block") {
            controller?.cancelSetCenterMode();
            renderShop();
        }
    });

    // Shop renders as a grid of card "blocks", grouped by category (scales better
    // than rows as the catalog grows).
    const CATS = [
        ["paths", "🛣️ Paths & Infrastructure"],
        ["transit", "🚗 Vehicles & Transit"],
        ["attractions", "🎡 Playground & Rides"],
        ["waterfront", "🌊 Waterfront"],
        ["structures", "🏡 Structures"],
        ["squishies", "🧸 Squishies"],
        ["animals", "🐾 Animals"],
        ["decor", "✨ Decorations"],
        ["themes", "🌗 Themes & Boosters"],
    ];
    function shopCard(it) {
        const qty = itemCounts.get(it.code) || 0;
        const oneOff = !!it.oneOff || it.type === "theme" || it.type === "booster";
        let btn;
        if (oneOff && qty > 0) {
            btn =
                it.type === "theme"
                    ? (it.code === "night" ? climate.sky === "night" : climate.sky === "auto")
                        ? `<span class="shop-owned">Active ✓</span>`
                        : `<button class="btn btn-secondary btn-sm shop-theme" data-code="${it.code}">Use</button>`
                    : `<span class="shop-owned">Owned ✓</span>`;
        } else {
            const maxQty = Math.min(999, Math.floor(balance / it.cost));
            btn = `<div class="shop-buy-row">
                <input class="shop-quantity" data-code="${it.code}" type="number" min="1" max="${maxQty}" value="1" aria-label="Quantity of ${esc(it.name)}">
                <button class="btn btn-primary btn-sm shop-buy" data-code="${it.code}" ${maxQty < 1 ? "disabled" : ""}>Buy</button>
            </div>`;
        }
        const countBadge = !oneOff && qty > 0 ? `<span class="shop-count">×${qty}</span>` : "";
        const tag =
            it.type === "theme"
                ? ' <span class="shop-tag">theme</span>'
                : it.type === "booster"
                  ? ' <span class="shop-tag">booster</span>'
                  : "";
        return `
            <div class="shop-item ${qty > 0 ? "owned" : ""}">
                <span class="shop-ic shop-ic-${it.type === "theme" ? "theme" : it.type === "booster" ? "booster" : it.cat || "decor"}">${it.icon}</span>
                <div class="shop-name">${esc(it.name)}${tag}${countBadge}</div>
                ${it.desc ? `<div class="shop-desc">${esc(it.desc)}</div>` : ""}
                <div class="shop-price">${it.cost} 🪙</div>
                ${btn}
            </div>`;
    }
    function renderShop() {
        const all = shopList();
        const sections = CATS.map(([cat, label]) => {
            const cards = all
                .filter((it) => (it.cat || "decor") === cat)
                .map(shopCard)
                .join("");
            return cards
                ? `<div class="shop-section"><h4 class="shop-cat">${label}</h4><div class="shop-grid">${cards}</div></div>`
                : "";
        }).join("");

        drawer.innerHTML = `
            <div class="shop-head">
                <strong>🛒 Garden Shop</strong>
                <span class="coin-chip">🪙 ${balance}</span>
                <button id="shopClose" class="modal-close" style="margin-left:auto">✕</button>
            </div>
            ${sections}`;

        drawer.querySelector("#shopClose").addEventListener("click", () => {
            drawer.style.display = "none";
        });
        drawer.querySelectorAll(".shop-buy").forEach((b) =>
            b.addEventListener("click", () => {
                const input = drawer.querySelector(`.shop-quantity[data-code="${b.dataset.code}"]`);
                buy(b.dataset.code, input?.value);
            }),
        );
        drawer.querySelectorAll(".shop-theme").forEach((b) =>
            b.addEventListener("click", () => {
                // Owned theme card = apply it: Night forces night, Sunny Day
                // returns to Auto with the warm boost.
                setClimate({ sky: b.dataset.code === "night" ? "night" : "auto" });
                renderShop();
            }),
        );
    }

    async function buy(code, requestedQuantity = 1) {
        try {
            const info = SHOP[code];
            const oneOff = !!info.oneOff || info.type === "theme" || info.type === "booster";
            const quantity = oneOff ? 1 : Math.max(1, Math.min(999, Number.parseInt(requestedQuantity, 10) || 1));
            const res = await buyGardenItems(code, quantity);
            balance = res.balance;
            owned.add(code);
            itemCounts.set(code, (itemCounts.get(code) || 0) + res.ids.length);
            res.ids.forEach((id) => items.push({ id, item_code: code, col: null, grid_row: null, rotation: 0 }));
            document.getElementById("coinWallet").textContent = `🪙 ${balance}`;
            if (SHOP[code]?.type === "theme") {
                setClimate({ sky: code === "night" ? "night" : "auto" });
                toast(
                    code === "night"
                        ? "🌙 Night Theme owned — force night anytime from the sky button."
                        : "☀️ Sunny Day owned — extra-warm daytime light.",
                );
            }
            if (isPlaceable(code)) {
                // Goes to the tray; the shop STAYS OPEN so the learner can stock
                // up on roads/rails, then hit ✋ Arrange and drag them on.
                res.ids.forEach((id) => unplaced.push({ id, code }));
                if (arrangeOn) renderTray();
                toast(
                    `${SHOP[code].icon} ${SHOP[code].name} ×${quantity} added to your tray — open ✋ Arrange to place them.`,
                );
                renderShop();
                return;
            }
            if (STRUCTURES.includes(code)) {
                res.ids.forEach((id) => controller?.addStructure(id, code)); // auto-placed + persisted live
                toast(`${SHOP[code].icon} ${SHOP[code].name} ×${quantity} added to your garden!`);
                renderShop();
                return;
            }
            if (isAnimal(code)) {
                res.ids.forEach((id) => controller?.addAnimal(id, code)); // auto-placed + persisted live
                toast(`${SHOP[code].icon} ${SHOP[code].name} ×${quantity} added to your garden!`);
                renderShop();
                return;
            }
            res.ids.forEach(() => controller?.addDecoration(code));
            toast(`${SHOP[code].icon} ${SHOP[code].name} ×${quantity} added to your garden!`);
            renderShop();
        } catch (err) {
            toast(
                err.message === "Not enough coins"
                    ? "🪙 Not enough coins yet — keep learning!"
                    : err.message === "Already owned"
                      ? "Already in your garden."
                      : "Could not buy that.",
            );
        }
    }
}

function esc(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

// ── Soft SVG sky shapes (replace emoji sun/moon/clouds) ─────────────────────
const SUN_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true"><g class="sky-sun-rays">${Array.from({length:12},(_,i)=>`<rect x="47" y="2" width="6" height="16" rx="3" transform="rotate(${i*30} 50 50)"/>`).join("")}</g><circle cx="50" cy="50" r="26" class="sky-sun-core"/><circle cx="42" cy="44" r="4" class="sky-sun-eye"/><circle cx="58" cy="44" r="4" class="sky-sun-eye"/><path d="M40 58 Q50 66 60 58" class="sky-sun-smile"/><circle cx="34" cy="54" r="5" class="sky-cheek"/><circle cx="66" cy="54" r="5" class="sky-cheek"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M68 12 A38 38 0 1 0 88 68 A30 30 0 1 1 68 12Z" class="sky-moon-core"/><circle cx="38" cy="42" r="3.5" class="sky-moon-eye"/><path d="M30 56 Q38 61 46 56" class="sky-moon-smile"/><circle cx="28" cy="52" r="4.5" class="sky-cheek"/><path d="M78 18 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5Z" class="sky-star-shape"/><path d="M88 48 l1.8 4.2 4.2 1.8 -4.2 1.8 -1.8 4.2 -1.8 -4.2 -4.2 -1.8 4.2 -1.8Z" class="sky-star-shape"/></svg>`;
const CLOUD_SVG = `<svg viewBox="0 0 160 90" aria-hidden="true"><path d="M38 78 a24 20 0 0 1 -4-47 a30 26 0 0 1 28-18 a34 28 0 0 1 34-9 a28 24 0 0 1 30 16 a22 19 0 0 1 8 38 a18 14 0 0 1 -12 20Z" class="sky-cloud-shape"/><ellipse cx="62" cy="34" rx="20" ry="10" class="sky-cloud-hi"/></svg>`;
function skyBodySvg(kind) { return kind === "moon" ? MOON_SVG : SUN_SVG; }
// Candy shapes for candy rain: wrapped candy / lollipop / gumdrop, pastel.
const CANDY_SVGS = [
  (c1,c2)=>`<svg viewBox="0 0 60 40" aria-hidden="true"><path d="M14 20 L2 10 L6 20 L2 30Z" fill="${c2}"/><path d="M46 20 L58 10 L54 20 L58 30Z" fill="${c2}"/><ellipse cx="30" cy="20" rx="17" ry="13" fill="${c1}"/><path d="M22 10 Q30 20 22 30 M38 10 Q30 20 38 30" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" opacity=".75"/></svg>`,
  (c1,c2)=>`<svg viewBox="0 0 44 64" aria-hidden="true"><rect x="20" y="30" width="4.5" height="32" rx="2" fill="#fff7ea"/><circle cx="22" cy="20" r="18" fill="${c1}"/><path d="M22 20 m-11 0 a11 11 0 1 1 11 11 a7 7 0 1 0 -7 -7" stroke="${c2}" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`,
  (c1,c2)=>`<svg viewBox="0 0 48 44" aria-hidden="true"><path d="M8 40 a16 26 0 0 1 32 0Z" fill="${c1}"/><circle cx="17" cy="24" r="2.6" fill="#fff" opacity=".85"/><circle cx="27" cy="16" r="2.2" fill="${c2}"/><circle cx="32" cy="29" r="2.6" fill="#fff" opacity=".85"/><rect x="5" y="38" width="38" height="5" rx="2.5" fill="${c2}"/></svg>`,
];
