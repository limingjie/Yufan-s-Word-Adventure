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
    getGardenVisitData,
    getFarmCrops,
    getHarvestItems,
    plantFarmCrop,
    collectFarmCrop,
    sellHarvestItems,
    getCatchItems,
    castFishingNet,
    keepCatch,
    sellCatchItems,
    getDailyProgress,
    getLearnerSettings,
    getFishingTime,
    fishingHeartbeat,
    getGardenTime,
    gardenHeartbeat,
} from "../js/db.js";
import { getCurrentProfile } from "../js/auth.js";
import { getRankInfo } from "../js/lib/growth.js";
import { gardenStats } from "../js/lib/garden.js";
import { srsLabel } from "../js/lib/srs.js";
import { createGarden, isRotatableCode } from "../js/lib/garden3d.js?v=auto2";
import { shopList, SHOP, isPlaceable } from "../js/lib/coins.js";
import { FARM_CROP_BY_CODE, cropStage, saleQuote, MAX_CARGO_ITEMS } from "../js/lib/farm.js";
import { CAST_COST, UNDERSIZED_CRAB_MM, FINE_PER_UNDERSIZED_CRAB, catchLabel, trayLabel, catchPictureSvg, isUndersizedCrab, fineForKept, FISHING_DAILY_SECONDS, FISHING_DAILY_MINUTES, formatFishingTime } from "../js/lib/fishing.js";
import { buildMissions, allMissionsDone, dailyLimitSeconds } from "../js/lib/missions.js";
import { runAfterActivity } from "../js/lib/awards.js";
import { toast, celebrateEvents, actionToast } from "../js/lib/celebrate.js";
import { showEarnHelp, showContextHelp, coinIcon } from "../js/lib/help.js";
import { ensureStarted, stopMusic, audioIcon, mountAudioControls, setAudioTheme } from "../js/lib/audio.js";
import { BUN_COLORS, BUN_LIDS, BUN_FACES, parseBunVariant, formatBunVariant, bunVariantLabel } from "../js/lib/squishies.js?v=bun1";
import { pronButtonsHtml, bindPronButtons } from "../js/lib/lookup.js";
import { loadClimate, saveClimate, resolveSky, localHour, resolveHoliday, HOLIDAY_INFO, holidayTier } from "../js/lib/sky.js";
import { showLoading } from "../js/lib/loading.js";

/**
 * render(container)          — my own garden (editable)
 * render(container, visitId) — read-only Visit Garden for another learner.
 *   Learner-controlled visibility, private by default (profiles.garden_public);
 *   the parent and the owner can always view. Read-only means: orbit/zoom and
 *   tap squishies/plants (word popup + pronunciation) only — no shop, arrange,
 *   review, climate/settings writes, and no layout persistence callbacks.
 */
export async function render(container, visitId = null) {
    const readOnly = !!visitId;
    showLoading(container, { label: readOnly ? "Opening their garden…" : "Growing your garden…", variant: "garden", onRetry: () => render(container, visitId) });

    let visitProfile = null;
    let viewerIsParent = false;
    let words, dueRows, sunData, coins, items, plantRows;
    let farmCrops = [];
    let harvestItems = [];
    let catchItems = [];
    let gardenSecondsLeft = Infinity;
    let gardenLimitSeconds = Infinity;
    let gardenLimitMinutes = 0;
    if (readOnly) {
        const [visit, me] = await Promise.all([getGardenVisitData(visitId), getCurrentProfile()]);
        if (!visit.canVisit) {
            const back = me?.role === "parent" ? "#/parent/leaderboard" : "#/learner/leaderboard";
            const who = visit.profile?.display_name ? `${esc(visit.profile.display_name)}'s garden` : "This garden";
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">🔒</div>
                    <h3>${who} is private</h3>
                    <p>Gardens are private unless the learner turns on
                       “Let other learners visit my garden” in Settings.</p>
                    <a href="${back}" class="btn btn-primary" style="margin-top:1rem">← Back to Leaderboard</a>
                </div>`;
            return;
        }
        visitProfile = visit.profile;
        viewerIsParent = me?.role === "parent";
        words = visit.words;
        dueRows = [];
        sunData = { sun: visit.sun };
        coins = { balance: 0 };
        items = visit.items;
        plantRows = visit.plantRows;
        farmCrops = visit.farmCrops || [];
    } else {
        // ── Garden gate (2026-12-25): the garden, like fishing and Tiny
        // Lander, opens only after ALL of today's missions are complete
        // at the learner's pass rate, and is capped by the learner's
        // gardenDailyMinutes (0 = no limit). Visits are never gated.
        const gateSettings = await getLearnerSettings();
        const gateDaily = await getDailyProgress(null, gateSettings);
        const gateMissions = buildMissions(gateDaily, gateSettings);
        if (!allMissionsDone(gateMissions)) {
            const remaining = gateMissions.filter((m) => !m.done);
            container.innerHTML = `
                <div class="tl-status-wrap">
                    <div class="tl-status-card">
                        <div class="tl-status-icon">🔒</div>
                        <h2>The Garden is Locked</h2>
                        <p class="tl-status-sub">
                            The garden opens after you finish <strong>all of today's missions</strong>
                            at your ${gateSettings.missionPassPct}% pass rate. Then you get
                            ${gateSettings.gardenDailyMinutes === 0 ? "<strong>unlimited</strong> garden time" : `<strong>${gateSettings.gardenDailyMinutes} minutes</strong> in the garden`} today.
                        </p>
                        <div class="tl-remaining-list">
                            ${remaining.map((m) => `
                                <div class="tl-remaining-item">
                                    <span>${m.icon} ${esc(m.title)}</span>
                                    <span class="tl-remaining-count">${m.locked ? `Add ${m.unlockTarget} words first` : `${m.current} / ${m.target}`}</span>
                                </div>`).join("")}
                        </div>
                        <a href="#/learner/home" class="btn btn-primary tl-action-btn">← Back to Missions</a>
                    </div>
                </div>`;
            return;
        }
        const gtime = await getGardenTime();
        gardenLimitSeconds = gtime.limitSeconds;
        gardenLimitMinutes = gateSettings.gardenDailyMinutes;
        gardenSecondsLeft = gtime.secondsLeft;
        if (Number.isFinite(gardenLimitSeconds) && gardenSecondsLeft <= 0) {
            container.innerHTML = `
                <div class="tl-status-wrap">
                    <div class="tl-status-card">
                        <div class="tl-status-icon">🌙 🌷</div>
                        <h2>Garden time is up for today</h2>
                        <p class="tl-status-sub">
                            You used all ${gardenLimitMinutes} minutes in the garden today.
                            It opens again tomorrow — after your missions.
                        </p>
                        <a href="#/learner/home" class="btn btn-primary tl-action-btn">← Back Home</a>
                    </div>
                </div>`;
            return;
        }
        [words, dueRows, sunData, coins, items, plantRows, farmCrops, harvestItems, catchItems] = await Promise.all([
            getWordsWithSRS(),
            getWordsForReviewToday(),
            getUserSunlight(),
            getUserCoins(),
            getGardenItems(),
            getGardenPlants(),
            getFarmCrops(),
            getHarvestItems(),
            getCatchItems(),
        ]);
    }
    const ownerName = visitProfile?.display_name || "Learner";
    const visitBackHref = viewerIsParent ? "#/parent/leaderboard" : "#/learner/leaderboard";

    const dueIds = new Set(dueRows.map((r) => r.word_id));
    const wordById = new Map(words.map((w) => [w.id, w]));
    const rank = getRankInfo(sunData.sun);
    const owned = new Set(items.map((i) => i.item_code));
    const itemCounts = new Map();
    items.forEach((i) => itemCounts.set(i.item_code, (itemCounts.get(i.item_code) || 0) + 1));
    let balance = coins.balance;
    // Sky follows local time (Auto) + chosen weather; see js/lib/sky.js.
    // Visiting: the owner's climate choice lives in their browser
    // (localStorage), so show the neutral Auto sky/holiday and never read
    // or write the visitor's own climate settings here.
    let climate = readOnly
        ? { sky: "auto", weather: "clear", candy: false, catsdogs: false, holiday: "auto", fireworks: true }
        : loadClimate(owned);
    if (climate.sky === "night" && !owned.has("night")) climate.sky = "auto";
    let forcedHour = null; // test hook only
    const currentSky = () =>
        resolveSky(climate, {
            hour: forcedHour ?? localHour(),
            warm: owned.has("sunnyday"),
        });
    let skyState = currentSky();
    let activeHoliday = resolveHoliday(climate.holiday);
    // Fireworks state declared here: applySky() -> syncFireworks() runs
    // during initial render, long before the fireworks section below.
    let fwRaf = 0, fwTimer = 0, fwShells = [], fwParts = [], fwRunning = false;
    const fwReduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let skyAnim = 0;
    let precipWeather = null;

    // Stored layout: plant positions + positioned ground items. Pond/
    // fountain/cottage, animals and pedestrians are ordinary placeables:
    // col == null waits in the tray for the learner to place (legacy
    // unplaced rows included); placed rows keep their saved spot.
    const isGround = (code) => isPlaceable(code);
    const plantPos = new Map(plantRows.map((p) => [p.word_id, { col: p.col, row: p.grid_row }]));
    const placed = items
        .filter((i) => isPlaceable(i.item_code) && i.col != null)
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
    // A planted seed's purchase row stays in garden_items forever (it is
    // the farm crop's receipt, protected from refund). It is NOT tray stock:
    // hide consumed seeds everywhere and count only unplanted seeds as owned.
    const consumedSeedIds = new Set(farmCrops.map((c) => c.purchase_id));
    farmCrops.forEach((c) => {
        const code = `seed_${c.crop_code}`;
        if (itemCounts.has(code)) itemCounts.set(code, Math.max(0, itemCounts.get(code) - 1));
    });
    let unplaced = items
        .filter((i) => isPlaceable(i.item_code) && i.col == null && !consumedSeedIds.has(i.id))
        .map((i) => ({ id: i.id, code: i.item_code, paint: i.paint || null }));
    // Free-roaming decorations only (sky critters / gnome) still passed by code.
    const decorCodes = items.filter((i) => !isGround(i.item_code)).map((i) => i.item_code);

    // ── Arrange undo/redo history ─────────────────────────────────────────
    // Snapshot-based: baseline = layout after the last edit; each edit
    // pushes the previous baseline (cap 20). Edits are detected in the
    // layout callbacks below and coalesced per tick, so one drag/rotate/
    // restyle/remove (plus any animal re-homing it triggers) is one step.
    // Purchases reset the baseline instead of becoming undoable steps.
    // Read-only visits never build history.
    const HISTORY_CAP = 20;
    let undoStack = [];
    let redoStack = [];
    let autoPreview = null; // auto-arrange preview { original, plan, busy }
    let historyBaseline = null;
    let suppressHistory = true; // until the scene + baseline exist
    let historyTimer = 0;
    let historyBusy = false;
    const pendingDbOps = new Set();
    const trackDb = (promise) => {
        if (!promise?.catch) return promise;
        pendingDbOps.add(promise);
        promise.catch(() => {}).finally(() => pendingDbOps.delete(promise));
        return promise;
    };

    // Recomputed live after an in-garden review (word objects are shared with `words`).
    const countsHtml = () => {
        const raw = gardenStats(words);
        const c = [0, 1, 2, 3, 4, 5].map((i) => Number(raw?.[i]) || 0);
        const total = c.reduce((a, b) => a + b, 0);
        return `
            <span class="gt-total" title="Plants">🌱 ${total}</span>
            <span class="gt-count-detail" title="Seeds">🌱 ${c[0]}</span>
            <span class="gt-count-detail" title="Sprouts">🌿 ${c[1]}</span>
            <span class="gt-count-detail" title="Flowers">🌷 ${c[2]}</span>
            <span class="gt-count-detail" title="Trees">🌳 ${c[3]}</span>
            <span class="gt-count-detail" title="Golden">🏆 ${c[4] + c[5]}</span>`;
    };
    const waterCtaHtml = () => {
        const n = dueIds.size;
        return n > 0
            ? `<a class="btn btn-primary btn-sm" href="#/learner/review">💧 ${n} thirsty — Review →</a>`
            : `<span class="gt-allgood">✓ All plants happy</span>`;
    };

    container.innerHTML = `
        <div class="garden-fs" data-night="${skyState.isNight ? "1" : "0"}" data-weather="${climate.weather}" data-candy="${climate.candy ? "1" : "0"}" data-catsdogs="${climate.catsdogs ? "1" : "0"}">
            <div class="garden-topbar">
                <div class="gt-row gt-top">
                    <button type="button" id="gtStatsBtn" class="gt-stats-chip" aria-expanded="false" title="Garden stats">
                        <span class="gt-rank">${rank.emoji} ${esc(rank.name)}</span>
                        <span class="gt-sun">☀️ ${sunData.sun}</span>
                        <span class="gt-counts">${countsHtml()}</span>
                    </button>
                    ${readOnly ? "" : `<button id="climateBtn" class="btn btn-secondary btn-sm gt-icon-btn" title="Sky & weather" aria-label="Sky and weather controls" aria-haspopup="dialog" aria-expanded="false">${skyState.icon}</button>`}
                    <span style="flex:1"></span>
                    ${readOnly ? "" : `<span class="gt-coin" title="Coins"><span class="gt-coin-dot" aria-hidden="true"></span><b id="coinWallet">${balance}</b></span>${Number.isFinite(gardenLimitSeconds) ? `<span class="gt-coin" title="Garden time left today">⏱️ <b id="gardenTimeLeft">${formatFishingTime(gardenSecondsLeft, gardenLimitSeconds)}</b></span>` : ""}
                    <button id="shopBtn" class="btn btn-secondary btn-sm gt-icon-btn" aria-label="Shop">🛒<span class="gt-label"> Shop</span></button>
                    <button id="harvestBtn" class="btn btn-secondary btn-sm gt-icon-btn" aria-label="Harvest tray" title="Harvest tray — sell what you grew">🧺<span class="gt-label"> Harvest</span><span id="harvestBadge" class="gt-badge" style="display:none"></span></button>
                    <button id="fishBtn" class="btn btn-secondary btn-sm gt-icon-btn" aria-label="Fishing" title="Fishing — cast a net on your ocean">🎣<span class="gt-label"> Fishing</span><span id="fishBadge" class="gt-badge" style="display:none"></span></button>`}
                    <button id="musicBtn" class="btn btn-secondary btn-sm gt-icon-btn" title="Sound controls" aria-haspopup="dialog" aria-expanded="false">${audioIcon()}</button>
                    ${readOnly ? "" : `<button id="helpBtn" class="help-btn" title="How to earn">?</button>`}
                </div>
                <div class="gt-row gt-actions">
                    ${readOnly
                        ? `<span class="gt-visit-banner">👀 Visiting ${esc(ownerName)}'s garden · read-only</span>
                           <a class="btn btn-secondary btn-sm" href="${visitBackHref}">← Leaderboard</a>
                           ${viewerIsParent ? "" : `<a class="btn btn-secondary btn-sm" href="#/learner/garden">🏡 My garden</a>`}`
                        : `<span id="waterSlot">${waterCtaHtml()}</span>
                           <button id="arrangeBtn" class="btn btn-secondary btn-sm">✋ Arrange</button>
                           <button id="undoBtn" class="btn btn-secondary btn-sm gt-history-btn" style="display:none" disabled title="Undo last arrange step (Ctrl/⌘+Z)" aria-label="Undo">↩ <span class="gt-history-label">Undo</span></button>
                           <button id="redoBtn" class="btn btn-secondary btn-sm gt-history-btn" style="display:none" disabled title="Redo (Ctrl/⌘+Shift+Z)" aria-label="Redo">↪ <span class="gt-history-label">Redo</span></button>
                           <button id="autoArrangeBtn" class="btn btn-secondary btn-sm gt-history-btn" style="display:none" title="Group word plants by kind and level">🌱 <span class="gt-history-label">Auto-arrange plants</span></button>
                           <button id="arrangeHelpBtn" class="help-btn" style="display:none" title="Arrange help" aria-label="Arrange help">?</button>`}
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
                <canvas id="skyFireworks" class="sky-fireworks"></canvas>
            </div>
            <div id="skyPrecip" class="sky-precip" aria-hidden="true"></div>

            ${
                words.length === 0
                    ? readOnly
                        ? `<div class="garden-empty"><div style="font-size:3rem">🌱</div>
                         <p>${esc(ownerName)} hasn't planted any words yet.</p>
                         <a href="${visitBackHref}" class="btn btn-primary">← Back to Leaderboard</a></div>`
                        : `<div class="garden-empty"><div style="font-size:3rem">🌱</div>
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
                <div id="popupPron" style="margin:0 0 0.65rem"></div>
                <div id="popupActions"></div>
            </div>

            <div id="shopDrawer" class="garden-shop" style="display:none"></div>

            <div id="arrangeTray" class="garden-tray" style="display:none"></div>
            <div id="itemPanel" class="garden-itempanel" style="display:none"></div>
            <div id="autoArrangePanel" class="garden-itempanel auto-arrange-panel" style="display:none" role="dialog" aria-label="Auto-arrange plants preview"></div>
            <div id="farmPanel" class="garden-itempanel farm-panel" style="display:none" role="dialog" aria-label="Farm"></div>
            <div id="fishPanel" class="garden-itempanel farm-panel" style="display:none" role="dialog" aria-label="Fishing"></div>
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
            sunlight: sunData.sun,
            onPlantClick: (id) => showPlantPopup(wordById.get(id)),
            // Read-only visit: layout callbacks never persist (arrange mode
            // is unreachable, and auto-assigned homes stay visual only).
            onAssignHomes: (homes) => {
                if (!readOnly && homes.length) setPlantPositions(homes).catch(() => {});
            },
            onPlantMoved: (wordId, col, row) => {
                if (readOnly) return;
                trackDb(setPlantPosition(wordId, col, row));
                captureHistory();
            },
            onItemMoved: (id, col, row, rotation, metadata = {}) => {
                if (readOnly) return;
                const stored = items.find((i) => i.id === id);
                if (stored) {
                    stored.rotation = Number(rotation ?? stored.rotation ?? 0);
                    if (metadata.custom_label != null) stored.custom_label = metadata.custom_label;
                    if (metadata.paint != null) stored.paint = metadata.paint;
                    if (metadata.airline != null) stored.airline = metadata.airline;
                    if (metadata.coating != null) stored.coating = metadata.coating;
                }
                if (stored) { stored.col = col; stored.grid_row = row; }
                trackDb(placeGardenItem(id, col, row, rotation, {
                    paint: metadata.paint ?? stored?.paint ?? null,
                    airline: metadata.airline ?? stored?.airline ?? null,
                    coating: metadata.coating ?? stored?.coating ?? null,
                    custom_label: metadata.custom_label ?? stored?.custom_label ?? null,
                }));
                captureHistory();
                if (unplaced.some((u) => u.id === id)) {
                    unplaced = unplaced.filter((u) => u.id !== id);
                    renderTray();
                }
            },
            onItemRemoved: (id) => { if (!readOnly) onItemRemoved(id); },
            onSelectItem: (id) => { if (!readOnly) showItemPanel(id); },
            onInvalidDrop: (reason) => toast(reason),
            onItemPlaced: (id, code) => handleItemPlaced(id, code),
            farmCrops,
            onFarmCropClick: (crop) => showCropPopup(crop),
            onFarmPlant: (payload) => handleFarmPlant(payload),
            onSetCenterModeChange: (active) => setNavCenterActive(active),
        });
        bindGardenNav();
        historyBaseline = controller.getLayoutSnapshot();
        suppressHistory = readOnly;
        syncHistoryButtons();
    }


    // ── Farm: crops, harvest tray, cargo-plane sales ──────────────────────
    const farmPanel = () => document.getElementById("farmPanel");
    const ripeCount = () => farmCrops.filter((c) => !c.harvested_at && cropStage(c, c.planted_at).ripe).length;
    function refreshHarvestBadge() {
        const badge = document.getElementById("harvestBadge");
        if (!badge) return;
        const n = harvestItems.length;
        const ripe = ripeCount();
        badge.style.display = n || ripe ? "" : "none";
        badge.textContent = ripe ? `${n || ""} 🌟`.trim() : String(n);
        badge.title = ripe ? `${ripe} crop(s) ready to collect` : `${n} thing(s) in your harvest tray`;
    }
    refreshHarvestBadge();

    function showCropPopup(crop) {
        if (!crop) return;
        const def = FARM_CROP_BY_CODE[crop.crop_code];
        if (!def) return;
        const st = cropStage(def, crop.planted_at);
        const panelEl = farmPanel();
        const stageLabel = { seed: "🌰 Seed", sprout: "🌱 Sprout", plant: "🌿 Growing plant", fruiting: "🌼 Making fruit", ripe: "🌟 Ripe — ready to collect!" }[st.stage];
        panelEl.innerHTML = `
            <div class="farm-pop">
                <div class="farm-pop-head"><span class="farm-pop-icon">${def.icon}</span>
                    <strong>${esc(def.name)}</strong><span class="farm-chip">${esc(def.size)}</span>
                    <button class="modal-close" id="farmPopClose" aria-label="Close">✕</button></div>
                <p class="farm-pop-line">${stageLabel}${st.ripe ? "" : ` · ${st.daysLeft} day${st.daysLeft === 1 ? "" : "s"} to go`}</p>
                <p class="farm-pop-line">Grows to ${def.footprint}×${def.footprint} · will grow ${def.yieldMin}–${def.yieldMax} ${esc(def.name.toLowerCase())} · each sells ${def.sellMin}–${def.sellMax} coins</p>
                <p class="farm-pop-note">A planted crop can't be moved or removed — its space is saved while it grows.</p>
                ${!readOnly && st.ripe ? `<button class="btn btn-primary" id="farmCollectBtn">🧺 Collect the ${esc(def.name.toLowerCase())}</button>` : ""}
            </div>`;
        panelEl.style.display = "block";
        panelEl.querySelector("#farmPopClose").addEventListener("click", () => { panelEl.style.display = "none"; });
        panelEl.querySelector("#farmCollectBtn")?.addEventListener("click", async (e) => {
            e.target.disabled = true;
            try {
                const res = await collectFarmCrop(crop.id);
                crop.harvested_at = new Date().toISOString();
                controller?.removeFarmCrop(crop.id);
                harvestItems = await getHarvestItems();
                refreshHarvestBadge();
                panelEl.style.display = "none";
                toast(`🧺 You collected ${res?.yield ?? "?"} ${def.icon} ${def.name}! They are in your harvest tray — sell them with the cargo plane.`, 4200);
            } catch (err) {
                toast(err.message || "Could not collect that yet.");
                e.target.disabled = false;
            }
        });
    }

    // Scene already planted the crop optimistically + fired itemPlaced (tray
    // chain). Persist through the RPC; planting is NOT undoable, so history
    // is cleared and the baseline reset on success.
    async function handleFarmPlant(payload) {
        const { seedItemId, purchaseId, crop } = payload || {};
        const pid = purchaseId || seedItemId || crop?.purchase_id;
        try {
            const saved = await plantFarmCrop(pid, payload.col, payload.row);
            const serverCrop = saved && saved.id ? saved : { ...crop, id: crop?.id, purchase_id: pid };
            farmCrops = farmCrops.filter((c) => c.id !== crop?.id && c.purchase_id !== pid);
            farmCrops.push(serverCrop);
            consumedSeedIds.add(pid);
            unplaced = unplaced.filter((u) => u.id !== pid);
            controller?.refreshFarmCrops(farmCrops);
            undoStack = []; redoStack = [];
            if (controller) historyBaseline = controller.getLayoutSnapshot();
            suppressHistory = readOnly;
            syncHistoryButtons();
            refreshHarvestBadge();
            const def = FARM_CROP_BY_CODE[serverCrop.crop_code];
            toast(`🌱 Planted ${def ? def.name : "seeds"}! It grows a little every day — ready in ${def ? def.growDays : "?"} days. It can't be moved now.`, 4200);
        } catch (err) {
            if (crop?.id) controller?.removeFarmCrop(crop.id);
            farmCrops = farmCrops.filter((c) => c.id !== crop?.id);
            toast(`Could not plant there: ${err.message || "try another empty grass space."}`);
        }
        if (arrangeOn) renderTray();
    }

    let harvestSel = new Map(); // crop_code -> selected count
    let catchSel = new Set(); // catch item ids picked for the next trip
    let catchSelInit = false;
    let selling = false;
    function openHarvestPanel() {
        const panelEl = farmPanel();
        const planeOwned = owned.has("cargoplane");
        const groups = new Map();
        for (const it of harvestItems) {
            const g = groups.get(it.crop_code) || [];
            g.push(it); groups.set(it.crop_code, g);
        }
        for (const [code, g] of groups) {
            if (!harvestSel.has(code)) harvestSel.set(code, Math.min(g.length, MAX_CARGO_ITEMS));
            harvestSel.set(code, Math.min(harvestSel.get(code), g.length));
        }
        const selectedItems = () => {
            const out = [];
            for (const [code, g] of groups) out.push(...g.slice(0, harvestSel.get(code) || 0));
            return out.slice(0, MAX_CARGO_ITEMS);
        };
        const draw = () => {
            const sel = selectedItems();
            const quote = saleQuote(sel, planeOwned);
            // Catch section: every animal is its own row (picture + label +
            // its own price), sold in its own cargo-plane trip, same rules.
            for (const it of catchItems) if (!catchSelInit) catchSel.add(it.id);
            catchSelInit = true;
            for (const id of [...catchSel]) if (!catchItems.some((i) => i.id === id)) catchSel.delete(id);
            const catchSelItems = catchItems.filter((i) => catchSel.has(i.id)).slice(0, MAX_CARGO_ITEMS);
            const catchQuote = saleQuote(catchSelItems, planeOwned);
            const catchHtml = catchItems.length ? `
                <div class="farm-pop-head" style="margin-top:0.7rem"><span class="farm-pop-icon">🎣</span><strong>Catch Tray</strong></div>
                ${catchItems.map((it) => `
                <div class="farm-row fish-row${catchSel.has(it.id) ? " fish-selected" : ""}" data-catch-id="${it.id}">
                    <span class="fish-pic">${catchPictureSvg(it, 44)}</span>
                    <span class="farm-row-name"><b>${esc(trayLabel(it))}</b><br>
                    <small>sells for ${coinIcon()} ${it.sell_price}${catchSel.has(it.id) ? " · picked for this trip" : ""}</small></span>
                </div>`).join("")}
                <p class="farm-pop-line">${planeOwned
                    ? "🛩️ Your cargo plane flies free — you keep every coin!"
                    : "🛩️ No cargo plane yet: renting one costs half the sale price."}</p>
                <p class="farm-quote">Sell <b>${catchQuote.count}</b> animal${catchQuote.count === 1 ? "" : "s"} (max ${MAX_CARGO_ITEMS} per trip)<br>
                    Sale price ${coinIcon()} ${catchQuote.gross}${catchQuote.rent ? ` · plane rent −${coinIcon()} ${catchQuote.rent}` : ""} · <b>You get ${coinIcon()} ${catchQuote.net}</b></p>
                <div class="farm-actions">
                    <button class="btn btn-primary" id="catchSellBtn" ${catchQuote.count ? "" : "disabled"}>🛩️ Sell catch by cargo plane</button>
                </div>` : "";
            const rows = [...groups.entries()].map(([code, g]) => {
                const def = FARM_CROP_BY_CODE[code];
                const n = Math.min(harvestSel.get(code) || 0, g.length);
                const prices = g.slice(0, n).reduce((sum, i) => sum + i.sell_price, 0);
                return `<div class="farm-row">
                    <span class="farm-row-icon">${def?.icon || "🧺"}</span>
                    <span class="farm-row-name">${esc(def?.name || code)} <span class="farm-chip">${esc(def?.size || "")}</span><br>
                    <small>${g.length} in tray · sells ${def?.sellMin}–${def?.sellMax} each${n ? ` · picked value ${coinIcon()} ${prices}` : ""}</small></span>
                    <span class="farm-qty">
                        <button class="farm-step" data-code="${code}" data-d="-1" aria-label="Fewer">−</button>
                        <b>${n}</b>
                        <button class="farm-step" data-code="${code}" data-d="1" aria-label="More">+</button>
                    </span></div>`;
            }).join("");
            panelEl.innerHTML = `
                <div class="farm-pop">
                    <div class="farm-pop-head"><span class="farm-pop-icon">🧺</span><strong>Harvest Tray</strong>
                        <button class="modal-close" id="farmTrayClose" aria-label="Close">✕</button></div>
                    ${harvestItems.length ? rows : catchItems.length ? "" : `<p class="farm-pop-line">Nothing to sell yet. Plant seeds, wait for them to ripen, then tap a ripe crop to collect it.</p>`}
                    ${harvestItems.length ? `
                    <p class="farm-pop-line">${planeOwned
                        ? "🛩️ Your cargo plane flies free — you keep every coin!"
                        : "🛩️ No cargo plane yet: renting one costs half the sale price."}</p>
                    <p class="farm-quote">Sell <b>${quote.count}</b> thing${quote.count === 1 ? "" : "s"} (max ${MAX_CARGO_ITEMS} per trip)<br>
                        Sale price ${coinIcon()} ${quote.gross}${quote.rent ? ` · plane rent −${coinIcon()} ${quote.rent}` : ""} · <b>You get ${coinIcon()} ${quote.net}</b></p>
                    <div class="farm-actions">
                        <button class="btn btn-primary" id="farmSellBtn" ${quote.count ? "" : "disabled"}>🛩️ Sell by cargo plane</button>
                        ${planeOwned ? "" : `<button class="btn btn-secondary" id="farmBuyPlaneBtn">Buy my own plane · ${coinIcon()} 500</button>`}
                    </div>` : ""}
                    ${catchHtml}
                    <div class="farm-close-row"><button class="btn btn-secondary" id="farmTrayCloseBottom">Close</button></div>
                </div>`;
            panelEl.querySelector("#farmTrayClose").addEventListener("click", () => { panelEl.style.display = "none"; });
            panelEl.querySelector("#farmTrayCloseBottom")?.addEventListener("click", () => { panelEl.style.display = "none"; });
            panelEl.querySelectorAll(".farm-step").forEach((b) => b.addEventListener("click", () => {
                const code = b.dataset.code;
                const totalOthers = [...groups.entries()].filter(([c2]) => c2 !== code)
                    .reduce((sum, [c2, g2]) => sum + Math.min(harvestSel.get(c2) || 0, g2.length), 0);
                const cap = Math.min(groups.get(code).length, MAX_CARGO_ITEMS - totalOthers);
                harvestSel.set(code, Math.max(0, Math.min(cap, (harvestSel.get(code) || 0) + Number(b.dataset.d))));
                draw();
            }));
            panelEl.querySelector("#farmBuyPlaneBtn")?.addEventListener("click", () => {
                panelEl.style.display = "none";
                shopCat = "farm";
                const drawerEl = document.getElementById("shopDrawer");
                if (drawerEl && drawerEl.style.display === "none") document.getElementById("shopBtn")?.click();
                else renderShop();
            });
            panelEl.querySelector("#farmSellBtn")?.addEventListener("click", async (e) => {
                if (selling) return;
                selling = true; e.target.disabled = true;
                try {
                    const ids = selectedItems().map((i) => i.id);
                    const sale = await sellHarvestItems(ids);
                    balance += sale.net || 0;
                    const walletEl = document.getElementById("coinWallet"); if (walletEl) walletEl.textContent = balance;
                    harvestItems = await getHarvestItems();
                    harvestSel = new Map();
                    refreshHarvestBadge();
                    panelEl.style.display = "none";
                    controller?.flyCargoPlane({ owned: planeOwned });
                    toast(`🛩️ Sold! Sale ${coinIcon()} ${sale.gross}${sale.rent ? `, plane rent ${coinIcon()} ${sale.rent}` : ""} — you got ${coinIcon()} ${sale.net}.`, 4600);
                } catch (err) {
                    toast(err.message || "The sale did not go through — your harvest is still in the tray.");
                    e.target.disabled = false;
                } finally { selling = false; }
            });
            panelEl.querySelectorAll("[data-catch-id]").forEach((row) => row.addEventListener("click", () => {
                const id = row.dataset.catchId;
                if (catchSel.has(id)) catchSel.delete(id); else catchSel.add(id);
                draw();
            }));
            panelEl.querySelector("#catchSellBtn")?.addEventListener("click", async (e) => {
                if (selling) return;
                selling = true; e.target.disabled = true;
                try {
                    const ids = catchSelItems.map((i) => i.id);
                    const sale = await sellCatchItems(ids);
                    setBalance(balance + (sale.net || 0));
                    catchItems = await getCatchItems();
                    catchSel = new Set(); catchSelInit = false;
                    refreshFishBadge();
                    panelEl.style.display = "none";
                    controller?.flyCargoPlane({ owned: planeOwned });
                    toast(`🛩️ Sold your catch! Sale ${coinIcon()} ${sale.gross}${sale.rent ? `, plane rent ${coinIcon()} ${sale.rent}` : ""} — you got ${coinIcon()} ${sale.net}.`, 4600);
                } catch (err) {
                    toast(err.message || "The sale did not go through — your catch is still in the tray.");
                    e.target.disabled = false;
                } finally { selling = false; }
            });
        };
        draw();
        panelEl.style.display = "block";
    }
    if (!readOnly) document.getElementById("harvestBtn")?.addEventListener("click", openHarvestPanel);

    // ── Garden daily timer: counts only while this page is open and
    // visible, accrued server-side by garden_heartbeat (same mechanism
    // as fishing). At zero, an overlay sends the learner home.
    if (!readOnly && Number.isFinite(gardenLimitSeconds)) {
        let gardenTimer = null;
        let gardenTicks = 0;
        const paintGardenCountdown = () => {
            const el = document.getElementById("gardenTimeLeft");
            if (el) el.textContent = formatFishingTime(gardenSecondsLeft, gardenLimitSeconds);
        };
        const stopGardenTimer = (bank = true) => {
            if (!gardenTimer) return;
            clearInterval(gardenTimer);
            gardenTimer = null;
            if (bank) gardenHeartbeat(false).then((left) => { gardenSecondsLeft = left; }).catch(() => {});
        };
        const expireGardenTime = () => {
            gardenSecondsLeft = 0;
            stopGardenTimer();
            if (document.getElementById("gardenTimeUpOverlay")) return;
            const overlay = document.createElement("div");
            overlay.id = "gardenTimeUpOverlay";
            overlay.setAttribute("role", "dialog");
            overlay.setAttribute("aria-label", "Garden time is up");
            overlay.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(20,30,40,0.72);display:flex;align-items:center;justify-content:center;padding:1rem";
            overlay.innerHTML = `
                <div class="tl-status-card" style="max-width:420px;text-align:center">
                    <div class="tl-status-icon">🌙 🌷</div>
                    <h2>Garden time is up for today</h2>
                    <p class="tl-status-sub">You used all ${gardenLimitMinutes} minutes in the garden today. It opens again tomorrow — after your missions.</p>
                    <a href="#/learner/home" class="btn btn-primary tl-action-btn">← Back Home</a>
                </div>`;
            document.body.appendChild(overlay);
        };
        gardenHeartbeat(true).then((left) => { gardenSecondsLeft = left; paintGardenCountdown(); }).catch(() => {});
        gardenTimer = setInterval(() => {
            if (document.visibilityState !== "visible") return;
            if (gardenSecondsLeft > 0) gardenSecondsLeft -= 1;
            paintGardenCountdown();
            gardenTicks += 1;
            if (gardenTicks % 5 === 0) {
                gardenHeartbeat(true)
                    .then((left) => { gardenSecondsLeft = left; paintGardenCountdown(); if (left <= 0) expireGardenTime(); })
                    .catch(() => {});
            }
            if (gardenSecondsLeft <= 0) expireGardenTime();
        }, 1000);
        window.addEventListener("hashchange", () => {
            stopGardenTimer();
            document.getElementById("gardenTimeUpOverlay")?.remove();
        }, { once: true });
    }

    // ── Fishing: cast a net on the ocean, sort the catch, sell from tray ──
    const fishPanel = () => document.getElementById("fishPanel");
    const oceanCells = () => items.filter((i) => i.item_code === "ocean" && i.col != null)
        .map((i) => ({ col: i.col, row: i.grid_row }));
    function refreshFishBadge() {
        const badge = document.getElementById("fishBadge");
        if (!badge) return;
        badge.style.display = catchItems.length ? "" : "none";
        badge.textContent = String(catchItems.length);
        badge.title = `${catchItems.length} animal(s) in your catch tray`;
    }
    refreshFishBadge();
    function setBalance(next) {
        balance = next;
        const walletEl = document.getElementById("coinWallet");
        if (walletEl) walletEl.textContent = balance;
    }

    let netPlaced = false;
    let pendingSort = null; // an unsorted cast survives closing the panel

    // ── Fishing gate: all missions done + 5 minutes per day ─────────────
    // Fishing is a reward (like Tiny Lander): it unlocks only once every
    // daily mission is complete, and the learner gets
    // FISHING_DAILY_SECONDS of fishing per day. Time counts only while
    // this panel is open and is accrued server-side by the
    // fishing_heartbeat RPC (fishing_cast also refuses once the day is
    // used up, so the limit does not rest on this page alone).
    let fishSecondsLeft = FISHING_DAILY_SECONDS;
    let fishLimitSeconds = FISHING_DAILY_SECONDS;
    let fishLimitMinutes = FISHING_DAILY_MINUTES;
    let fishTimer = null; // 1s interval while the panel is open
    let fishHeartbeatTicks = 0;
    async function refreshFishGate() {
        const [settings, time] = await Promise.all([getLearnerSettings(), getFishingTime()]);
        const daily = await getDailyProgress(null, settings);
        const missions = buildMissions(daily, settings);
        fishLimitSeconds = dailyLimitSeconds(settings.fishingDailyMinutes);
        fishLimitMinutes = settings.fishingDailyMinutes;
        fishSecondsLeft = time.secondsLeft;
        return {
            allDone: allMissionsDone(missions),
            remaining: missions.filter((m) => !m.done),
        };
    }
    function paintFishCountdown() {
        const el = document.getElementById("fishTimeLeft");
        if (el) el.textContent = Number.isFinite(fishSecondsLeft) ? formatFishingTime(fishSecondsLeft, fishLimitSeconds) : "∞";
    }
    function stopFishTimer() {
        if (!fishTimer) return;
        clearInterval(fishTimer);
        fishTimer = null;
        // Final heartbeat with playing=false: banks the last seconds and
        // clears the accrual anchor, so closed-panel time never counts.
        fishingHeartbeat(false).then((left) => { if (Number.isFinite(fishLimitSeconds)) fishSecondsLeft = left; }).catch(() => {});
    }
    function expireFishTime() {
        fishSecondsLeft = 0;
        stopFishTimer();
        if (pendingSort) {
            // A cast already paid for can always be sorted — but no new
            // casts until tomorrow.
            toast(`⏱️ Your ${fishLimitMinutes} minutes of fishing are up for today — finish sorting this catch, and fishing opens again tomorrow after your missions.`, 4600);
            paintFishCountdown();
            return;
        }
        const panelEl = fishPanel();
        if (panelEl && panelEl.style.display !== "none") drawFishTimeUp(panelEl);
    }
    function startFishTimer() {
        stopFishTimer();
        fishHeartbeatTicks = 0;
        // Anchor the server timer right away, then heartbeat every ~5s;
        // the visible countdown ticks locally each second and re-syncs
        // to the server value on every heartbeat.
        fishingHeartbeat(true).then((left) => { if (Number.isFinite(fishLimitSeconds)) fishSecondsLeft = left; paintFishCountdown(); }).catch(() => {});
        fishTimer = setInterval(() => {
            if (fishSecondsLeft > 0) fishSecondsLeft -= 1;
            paintFishCountdown();
            fishHeartbeatTicks += 1;
            if (fishHeartbeatTicks % 5 === 0) {
                fishingHeartbeat(true)
                    .then((left) => { if (Number.isFinite(fishLimitSeconds)) { fishSecondsLeft = left; paintFishCountdown(); if (left <= 0) expireFishTime(); } })
                    .catch(() => {});
            }
            if (fishSecondsLeft <= 0) expireFishTime();
        }, 1000);
    }
    function closeFishPanel() {
        stopFishTimer();
        const panelEl = fishPanel();
        if (panelEl) panelEl.style.display = "none";
    }
    function drawFishTimeUp(panelEl) {
        panelEl.innerHTML = `
            <div class="farm-pop">
                <div class="farm-pop-head"><span class="farm-pop-icon">🎣</span><strong>Fishing</strong>
                    <button class="modal-close" id="fishClose" aria-label="Close">✕</button></div>
                <p class="farm-pop-line">⏱️ Your <b>${fishLimitMinutes} minutes</b> of fishing for today are used up. Fishing opens again tomorrow — after you finish all your missions.</p>
                <p class="farm-pop-line">Your kept catch is still in the Harvest tray whenever you want to sell it.</p>
            </div>`;
        panelEl.querySelector("#fishClose").addEventListener("click", closeFishPanel);
    }
    async function openFishPanel() {
        const panelEl = fishPanel();
        panelEl.style.display = "block";
        panelEl.innerHTML = `
            <div class="farm-pop">
                <div class="farm-pop-head"><span class="farm-pop-icon">🎣</span><strong>Fishing</strong>
                    <button class="modal-close" id="fishClose" aria-label="Close">✕</button></div>
                <p class="farm-pop-line">Checking today's missions…</p>
            </div>`;
        panelEl.querySelector("#fishClose").addEventListener("click", closeFishPanel);
        let gate;
        try {
            gate = await refreshFishGate();
        } catch (err) {
            panelEl.innerHTML = `
                <div class="farm-pop">
                    <div class="farm-pop-head"><span class="farm-pop-icon">🎣</span><strong>Fishing</strong>
                        <button class="modal-close" id="fishClose" aria-label="Close">✕</button></div>
                    <p class="farm-pop-line">Fishing could not be checked just now — please try again in a moment.</p>
                </div>`;
            panelEl.querySelector("#fishClose").addEventListener("click", closeFishPanel);
            return;
        }
        if (!gate.allDone) {
            stopFishTimer();
            const rows = gate.remaining.map((m) => `
                <div class="farm-row"><span class="farm-row-name"><b>${m.icon} ${esc(m.title)}</b>
                <br><small>${m.locked ? `Add ${m.unlockTarget} words first` : `${m.current} / ${m.target}`}</small></span></div>`).join("");
            panelEl.innerHTML = `
                <div class="farm-pop">
                    <div class="farm-pop-head"><span class="farm-pop-icon">🔒</span><strong>Fishing is locked</strong>
                        <button class="modal-close" id="fishClose" aria-label="Close">✕</button></div>
                    <p class="farm-pop-line">Fishing is a reward: finish <b>all of today's missions</b> first, then you get <b>${fishLimitMinutes === 0 ? "unlimited fishing" : `${fishLimitMinutes} minutes of fishing`}</b> today.</p>
                    ${rows}
                    <div class="farm-actions">
                        <a class="btn btn-primary" href="#/learner/home">← Back to Missions</a>
                    </div>
                </div>`;
            panelEl.querySelector("#fishClose").addEventListener("click", closeFishPanel);
            return;
        }
        if (fishSecondsLeft <= 0 && !pendingSort) {
            drawFishTimeUp(panelEl);
            return;
        }
        const oceans = oceanCells();
        const drawStart = () => {
            panelEl.innerHTML = `
                <div class="farm-pop">
                    <div class="farm-pop-head"><span class="farm-pop-icon">🎣</span><strong>Fishing</strong>
                        <button class="modal-close" id="fishClose" aria-label="Close">✕</button></div>
                    ${oceans.length ? `
                    <p class="farm-pop-line">Put your net on an ocean block, then haul it up to see what you caught. Each cast costs ${coinIcon()} <b>${CAST_COST}</b> and brings up 1–5 sea animals from around Victoria.</p>
                    <p class="farm-pop-line">🦀 Crabs under ${UNDERSIZED_CRAB_MM} mm must go back — keeping one costs a ${coinIcon()} ${FINE_PER_UNDERSIZED_CRAB} fine!</p>
                    <p class="farm-pop-line">You have ${coinIcon()} <b>${balance}</b> · ocean blocks: <b>${oceans.length}</b></p>
                    ${Number.isFinite(fishLimitSeconds) ? `<p class="farm-pop-line">⏱️ Fishing time left today: <b id="fishTimeLeft">${formatFishingTime(fishSecondsLeft, fishLimitSeconds)}</b> of ${formatFishingTime(fishLimitSeconds, fishLimitSeconds)}</p>` : `<p class="farm-pop-line">⏱️ No daily fishing limit today — enjoy!</p>`}
                    <div class="farm-actions">
                        ${netPlaced
                            ? `<button class="btn btn-primary" id="fishHaulBtn">⬆️ Haul up the net · ${coinIcon()} ${CAST_COST}</button>`
                            : `<button class="btn btn-primary" id="fishPlaceBtn">🕸️ Put the net in the ocean</button>`}
                    </div>`
                    : `<p class="farm-pop-line">You need ocean blocks to fish. Add some <b>Ocean</b> tiles from the Shop (Waterfront) first, then come back and cast your net.</p>`}
                </div>`;
            panelEl.querySelector("#fishClose").addEventListener("click", closeFishPanel);
            panelEl.querySelector("#fishPlaceBtn")?.addEventListener("click", () => { netPlaced = true; drawStart(); });
            panelEl.querySelector("#fishHaulBtn")?.addEventListener("click", async (e) => {
                e.target.disabled = true;
                try {
                    // The net goes on the ocean block nearest the garden centre.
                    const midC = oceans.reduce((s, o) => s + o.col, 0) / oceans.length;
                    const midR = oceans.reduce((s, o) => s + o.row, 0) / oceans.length;
                    const cell = oceans.reduce((best, o) =>
                        (Math.abs(o.col - midC) + Math.abs(o.row - midR)) < (Math.abs(best.col - midC) + Math.abs(best.row - midR)) ? o : best, oceans[0]);
                    const res = await castFishingNet(cell.col, cell.row);
                    netPlaced = false;
                    pendingSort = res;
                    setBalance(balance - CAST_COST);
                    drawSort(res);
                } catch (err) {
                    toast(err.message || "The net did not come up — try again.");
                    e.target.disabled = false;
                }
            });
        };
        const drawSort = (res) => {
            const caught = res?.items || [];
            const thrown = new Set();
            let selectedId = null;
            const draw = () => {
                const kept = caught.filter((it) => !thrown.has(it.id));
                const fine = fineForKept(kept);
                const rows = caught.map((it) => {
                    const gone = thrown.has(it.id);
                    const under = isUndersizedCrab(it);
                    return `<div class="farm-row fish-row${gone ? " fish-thrown" : ""}${selectedId === it.id ? " fish-selected" : ""}" data-fish-id="${it.id}">
                        <span class="fish-pic">${catchPictureSvg(it, 44)}</span>
                        <span class="farm-row-name"><b>${esc(catchLabel(it))}</b>
                        ${under ? `<span class="farm-chip fish-warn">too small — must throw back!</span>` : ""}
                        <br><small>${gone ? "back in the ocean 🌊" : `sells for ${coinIcon()} ${it.sell_price}`}</small></span>
                    </div>`;
                }).join("");
                panelEl.innerHTML = `
                    <div class="farm-pop">
                        <div class="farm-pop-head"><span class="farm-pop-icon">🕸️</span><strong>Your net came up!</strong>
                            <button class="modal-close" id="fishClose" aria-label="Close">✕</button></div>
                        <p class="farm-pop-line">You caught <b>${caught.length}</b> animal${caught.length === 1 ? "" : "s"}. Tap one, then throw it back if you don't want it — you can throw anything. Crabs under ${UNDERSIZED_CRAB_MM} mm <b>must</b> go back.</p>
                        ${Number.isFinite(fishLimitSeconds) ? `<p class="farm-pop-line">⏱️ Fishing time left today: <b id="fishTimeLeft">${formatFishingTime(fishSecondsLeft, fishLimitSeconds)}</b></p>` : ""}
                        ${rows}
                        ${fine ? `<p class="farm-quote">⚠️ You are keeping <b>${fine / FINE_PER_UNDERSIZED_CRAB}</b> undersized crab(s). The fine is ${coinIcon()} <b>${fine}</b> when they go in the tray.</p>` : ""}
                        <div class="farm-actions">
                            <button class="btn btn-secondary" id="fishThrowBtn" ${selectedId && !thrown.has(selectedId) ? "" : "disabled"}>🌊 Throw back</button>
                            <button class="btn btn-primary" id="fishKeepBtn">🧺 Go in the tray (${kept.length})</button>
                        </div>
                    </div>`;
                panelEl.querySelector("#fishClose").addEventListener("click", closeFishPanel);
                panelEl.querySelectorAll(".fish-row").forEach((row) => row.addEventListener("click", () => { selectedId = row.dataset.fishId; draw(); }));
                panelEl.querySelector("#fishThrowBtn")?.addEventListener("click", () => { if (selectedId) thrown.add(selectedId); selectedId = null; draw(); });
                panelEl.querySelector("#fishKeepBtn")?.addEventListener("click", async (e) => {
                    e.target.disabled = true;
                    try {
                        const keepIds = kept.map((it) => it.id);
                        const out = await keepCatch(res.cast_id, keepIds);
                        pendingSort = null;
                        if (out?.fine) setBalance(balance - out.fine);
                        catchItems = await getCatchItems();
                        refreshFishBadge();
                        closeFishPanel();
                        toast(out?.fine
                            ? `🧺 In the tray! But the undersized crab fine was ${coinIcon()} ${out.fine}. Next time throw the little ones back!`
                            : `🧺 ${keepIds.length} animal(s) in your tray — sell them from the Harvest tray with the cargo plane.`, 4600);
                    } catch (err) {
                        toast(err.message || "Could not sort that catch — try again.");
                        e.target.disabled = false;
                    }
                });
            };
            draw();
        };
        if (fishSecondsLeft > 0) startFishTimer();
        if (pendingSort) drawSort(pendingSort);
        else drawStart();
        panelEl.style.display = "block";
    }
    if (!readOnly) document.getElementById("fishBtn")?.addEventListener("click", openFishPanel);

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
        document.removeEventListener("keydown", onRotateKey);
        document.removeEventListener("keydown", onPlaceKey);
        document.removeEventListener("keydown", onHistoryKey);
        document.querySelector(".celebrate-action-card")?.remove();
        cleanupClimateControls();
        stopFireworks();
        if (window.__gardenSky) delete window.__gardenSky;
        globalThis.removeEventListener("hashchange", cleanupGarden);
    };
    globalThis.addEventListener("hashchange", cleanupGarden);

    // ── Top-bar buttons: help + sound controls popover ─────────────────────────
    document.getElementById("helpBtn")?.addEventListener("click", () =>
        showContextHelp("garden", { onEarnHelp: () => showEarnHelp({ sun: sunData.sun, rank }) }));
    document.getElementById("gtStatsBtn")?.addEventListener("click", (e) => {
        const open = e.currentTarget.classList.toggle("open");
        e.currentTarget.setAttribute("aria-expanded", open ? "true" : "false");
    });
    const cleanupAudioControls = mountAudioControls(document.getElementById("musicBtn"));
    const cleanupClimateControls = readOnly
        ? () => {}
        : mountClimateControls(document.getElementById("climateBtn"));
    // Sky tracks the clock: refresh every minute and when the tab returns.
    const skyTimer = setInterval(() => applySky(false), 60_000);
    const onSkyVisibility = () => {
        if (!document.hidden) applySky(false);
        syncFireworks();
    };
    document.addEventListener("visibilitychange", onSkyVisibility);
    // Test hook (headless screenshots): force an hour / climate.
    window.__gardenSky = {
        setHour: (h) => { forcedHour = h; applySky(false); },
        setClimate: (c) => { climate = { ...climate, ...c }; applySky(false); },
        state: () => ({ climate, sky: skyState }),
        fireworksBurst: () => launchFireworks(3),
    };

    // ── Plant popup ───────────────────────────────────────────────────────────
    const popup = document.getElementById("plantPopup");
    document.getElementById("plantPopupClose")?.addEventListener("click", (e) => {
        e.stopPropagation();
        popup.style.display = "none";
    });

    function refreshTopbar() {
        document.querySelector(".gt-counts").innerHTML = countsHtml();
        const slot = document.getElementById("waterSlot");
        if (slot) slot.innerHTML = waterCtaHtml();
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
            fs.dataset.candy = st.candy ? "1" : "0";
            fs.dataset.catsdogs = st.catsdogs ? "1" : "0";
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
        buildPrecip(target.weather, activeHoliday, target.candy, target.catsdogs);
        syncFireworks();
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

    // Precipitation layers: weather (rain/snow, or spring petals on clear)
    // plus the independent candy and cats-&-dogs layers can all fall at the
    // same time. Counts are trimmed as layers combine so iPad particle load
    // stays bounded (worst case snow+candy+catsdogs = 32+20+16 = 68 pieces).
    function buildPrecip(weather, holiday = null, candy = false, catsdogs = false) {
        const key = weather + "|" + (holiday || "") + "|" + (candy ? "candy" : "")
            + "|" + (catsdogs ? "catsdogs" : "");
        if (key === precipWeather) return;
        precipWeather = key;
        const box = document.getElementById("skyPrecip");
        if (!box) return;
        box.innerHTML = "";
        const petals = holiday === "spring" && weather === "clear";
        if (weather !== "rain" && weather !== "snow" && !petals && !candy && !catsdogs) return;
        const funLayers = (candy ? 1 : 0) + (catsdogs ? 1 : 0);
        // Deterministic pseudo-random spread; modest counts for iPad.
        let seed = 42;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
        const add = (el) => box.appendChild(el);
        if (weather === "rain") {
            const n = funLayers === 2 ? 40 : funLayers === 1 ? 52 : 70;
            for (let i = 0; i < n; i++) {
                const el = document.createElement("span");
                el.className = "sky-drop";
                el.style.left = `${rnd() * 104 - 2}%`;
                el.style.animationDuration = `${0.55 + rnd() * 0.35}s`;
                el.style.animationDelay = `${-rnd() * 0.9}s`;
                el.style.opacity = String(0.45 + rnd() * 0.5);
                add(el);
            }
        } else if (weather === "snow") {
            const n = funLayers === 2 ? 32 : funLayers === 1 ? 42 : 55;
            for (let i = 0; i < n; i++) {
                const el = document.createElement("span");
                el.className = "sky-flake";
                el.textContent = "❄";
                el.style.left = `${rnd() * 100}%`;
                el.style.fontSize = `${10 + rnd() * 14}px`;
                el.style.animationDuration = `${5 + rnd() * 5}s`;
                el.style.animationDelay = `${-rnd() * 9}s`;
                el.style.opacity = String(0.6 + rnd() * 0.4);
                add(el);
            }
        } else if (petals) {
            const n = funLayers === 2 ? 16 : funLayers === 1 ? 22 : 30;
            for (let i = 0; i < n; i++) {
                const el = document.createElement("span");
                el.className = "sky-petal";
                el.style.left = `${rnd() * 100}%`;
                el.style.animationDuration = `${7 + rnd() * 6}s`;
                el.style.animationDelay = `${-rnd() * 12}s`;
                el.style.setProperty("--candy-sway", `${(rnd() * 8 - 4).toFixed(1)}vw`);
                el.style.setProperty("--candy-spin", `${Math.round(rnd() * 360 - 180)}deg`);
                el.style.opacity = String(0.65 + rnd() * 0.35);
                add(el);
            }
        }
        if (candy) {
            const combined = weather === "rain" || weather === "snow" || petals;
            const n = combined ? (catsdogs ? 20 : 30) : catsdogs ? 28 : 42;
            const palettes = [["#ff8fb8","#ffd3e4"],["#7fd4c1","#d8f6ee"],["#ffc46b","#ffe9c4"],["#a8c8ff","#e2eeff"],["#ff9d8a","#ffe0d6"],["#c3a6ff","#eee6ff"]];
            for (let i = 0; i < n; i++) {
                const el = document.createElement("span");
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
                add(el);
            }
        }
        if (catsdogs) {
            // Literally raining cats and dogs: round SVG pets drifting down
            // gently (small tilt, no tumbling), some under parachutes, a few
            // with tiny meow/woof bubbles. 28 alone, trimmed when stacked.
            const combined = weather === "rain" || weather === "snow" || petals;
            const n = combined && candy ? 16 : combined || candy ? 22 : 28;
            for (let i = 0; i < n; i++) {
                const el = document.createElement("span");
                el.className = "sky-pet";
                el.innerHTML = petSvg(i);
                el.style.left = `${rnd() * 96}%`;
                el.style.width = `${34 + rnd() * 26}px`;
                el.style.animationDuration = `${9 + rnd() * 6}s`;
                el.style.animationDelay = `${-rnd() * 14}s`;
                el.style.setProperty("--pet-sway", `${(rnd() * 7 - 3.5).toFixed(1)}vw`);
                el.style.setProperty("--pet-tilt", `${Math.round(rnd() * 36 - 18)}deg`);
                el.style.opacity = String(0.92 + rnd() * 0.08);
                add(el);
            }
        }
    }

    // ── Holiday fireworks (sky background canvas) ─────────────────────────
    // Occasional shells burst in the sky behind the garden, shapes/colours
    // per holiday. One 2D canvas, pointer-events none, particle-capped,
    // stronger at dusk/night, subtle by day, off with reduced motion or
    // Holiday Off. No sound (avoid noise). Toggle in climate popover.
    const FW_STYLE = {
        christmas: { colors: ["#ff5a5a", "#3ddc84", "#ffd94a", "#ffffff"], shapes: ["star", "snow", "dot"] },
        lunar: { colors: ["#ff4d4d", "#ffb84d", "#ffd94a", "#fff3b0"], shapes: ["peony", "willow", "dot"] },
        halloween: { colors: ["#ff9f43", "#b388ff", "#7bed9f"], shapes: ["pumpkin", "ghost", "dot"] },
        valentine: { colors: ["#ff6b9d", "#ff8fb8", "#ffffff"], shapes: ["heart", "dot"] },
        canada: { colors: ["#ff4757", "#ffffff", "#ff6b81"], shapes: ["maple", "dot"] },
        spring: { colors: ["#ffb7d5", "#a8e6cf", "#ffe29a", "#c3a6ff"], shapes: ["flower", "dot"] },
    };
    function fwEnabled() {
        return climate.fireworks !== false && !!activeHoliday && !fwReduced() && !document.hidden;
    }
    function fwCanvas() {
        const c = document.getElementById("skyFireworks");
        if (!c) return null;
        const r = c.getBoundingClientRect();
        const dpr = Math.min(1.25, window.devicePixelRatio || 1);
        const w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        return c;
    }
    function launchFireworks(n = 2) {
        if (!fwEnabled()) return;
        const c = fwCanvas(); if (!c) return;
        for (let i = 0; i < n; i++) {
            if (fwShells.length >= 3) break;
            const st = FW_STYLE[activeHoliday] || FW_STYLE.christmas;
            fwShells.push({
                x: c.width * (0.12 + Math.random() * 0.76),
                y: c.height * 0.62,
                vy: -(c.height * (0.006 + Math.random() * 0.002)),
                targetY: c.height * (0.12 + Math.random() * 0.28),
                color: st.colors[Math.floor(Math.random() * st.colors.length)],
                delay: i * 16, // frames stagger
            });
        }
        if (!fwRunning) fwLoop();
    }
    function fwExplode(sh) {
        const st = FW_STYLE[activeHoliday] || FW_STYLE.christmas;
        const shape = st.shapes[Math.floor(Math.random() * st.shapes.length)];
        const night = skyState?.nightFactor ?? 1;
        const scale = (0.55 + 0.45 * night) * Math.min(1.4, Math.max(0.7, (document.getElementById("skyFireworks")?.width || 800) / 900));
        const add = (x, y, vx, vy, color, size, glyph, ttl = 90) => {
            if (fwParts.length >= 420) return;
            fwParts.push({ x, y, vx, vy, color, size, glyph, life: ttl, ttl, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.08 });
        };
        if (shape === "heart") {
            for (let i = 0; i < 42; i++) {
                const t = (i / 42) * Math.PI * 2;
                const hx = 16 * Math.pow(Math.sin(t), 3);
                const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
                add(sh.x, sh.y, hx * 0.16 * scale, hy * 0.16 * scale, st.colors[i % st.colors.length], 5 * scale, "heart", 105);
            }
        } else if (shape === "maple" || shape === "flower" || shape === "snow") {
            const arms = shape === "maple" ? 11 : shape === "flower" ? 8 : 6;
            for (let a = 0; a < arms; a++) for (let k = 1; k <= 5; k++) {
                const ang = (a / arms) * Math.PI * 2 + (shape === "maple" ? (k % 2) * 0.12 : 0);
                const sp = k * 0.85 * scale;
                add(sh.x, sh.y, Math.cos(ang) * sp, Math.sin(ang) * sp, st.colors[(a + k) % st.colors.length], (shape === "flower" ? 6 : 4.5) * scale, shape, 100);
            }
        } else {
            const n = shape === "willow" ? 46 : 58;
            for (let i = 0; i < n; i++) {
                const ang = Math.random() * Math.PI * 2;
                const sp = (1.2 + Math.random() * 3.4) * scale * (shape === "willow" ? 0.75 : 1);
                const glyph = shape === "pumpkin" || shape === "ghost" ? (i % 5 === 0 ? shape : "dot") : shape === "peony" || shape === "star" ? (i % 4 === 0 ? "star" : "dot") : "dot";
                add(sh.x, sh.y, Math.cos(ang) * sp, Math.sin(ang) * sp, st.colors[i % st.colors.length], (glyph === "dot" ? 3 : 7) * scale, glyph, shape === "willow" ? 150 : 95);
            }
        }
    }
    function fwDrawGlyph(ctx, p, alpha) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = alpha; ctx.fillStyle = p.color; ctx.strokeStyle = p.color;
        const s = p.size;
        if (p.glyph === "heart") {
            ctx.beginPath(); ctx.moveTo(0, s * 0.8);
            ctx.bezierCurveTo(-s * 1.2, -s * 0.2, -s * 0.5, -s * 1.1, 0, -s * 0.35);
            ctx.bezierCurveTo(s * 0.5, -s * 1.1, s * 1.2, -s * 0.2, 0, s * 0.8); ctx.fill();
        } else if (p.glyph === "star" || p.glyph === "maple") {
            ctx.beginPath();
            for (let i = 0; i < 10; i++) { const r = i % 2 ? s * 0.45 : s; const a = i * Math.PI / 5 - Math.PI / 2; ctx[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r); }
            ctx.closePath(); ctx.fill();
        } else if (p.glyph === "snow") {
            ctx.lineWidth = 1.6; ctx.beginPath();
            for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s); }
            ctx.stroke();
        } else if (p.glyph === "pumpkin") {
            ctx.beginPath(); ctx.ellipse(0, 0, s * 0.85, s * 0.7, 0, 0, 6.29); ctx.fill();
            ctx.fillStyle = "#3ddc84"; ctx.fillRect(-1.5, -s * 1.05, 3, s * 0.45);
        } else if (p.glyph === "ghost") {
            ctx.fillStyle = "rgba(255,255,255,0.95)"; ctx.beginPath();
            ctx.arc(0, -s * 0.2, s * 0.7, Math.PI, 0); ctx.lineTo(s * 0.7, s * 0.8); ctx.lineTo(s * 0.35, s * 0.45); ctx.lineTo(0, s * 0.8); ctx.lineTo(-s * 0.35, s * 0.45); ctx.lineTo(-s * 0.7, s * 0.8); ctx.closePath(); ctx.fill();
        } else if (p.glyph === "flower") {
            for (let i = 0; i < 5; i++) { const a = i * 6.283 / 5; ctx.beginPath(); ctx.ellipse(Math.cos(a) * s * 0.55, Math.sin(a) * s * 0.55, s * 0.5, s * 0.32, a, 0, 6.29); ctx.fill(); }
        } else { ctx.beginPath(); ctx.arc(0, 0, Math.max(1.2, s * 0.55), 0, 6.29); ctx.fill(); }
        ctx.restore();
    }
    function fwLoop() {
        if (!fwEnabled() && !fwParts.length && !fwShells.length) { fwRunning = false; return; }
        fwRunning = true;
        const c = fwCanvas(); if (!c) { fwRunning = false; return; }
        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        const night = skyState?.nightFactor ?? 1;
        const baseAlpha = 0.28 + 0.72 * night; // subtle by day, strong at night
        ctx.globalCompositeOperation = "lighter";
        fwShells = fwShells.filter((sh) => {
            if (sh.delay-- > 0) return true;
            sh.y += sh.vy;
            ctx.globalAlpha = baseAlpha; ctx.fillStyle = sh.color;
            ctx.beginPath(); ctx.arc(sh.x, sh.y, 3, 0, 6.29); ctx.fill();
            ctx.fillRect(sh.x - 1, sh.y, 2, 16);
            if (sh.y <= sh.targetY) { fwExplode(sh); return false; }
            return true;
        });
        fwParts = fwParts.filter((p) => {
            p.life--; p.x += p.vx; p.y += p.vy; p.vy += 0.035; p.vx *= 0.985; p.vy *= 0.99; p.rot += p.vr;
            if (p.life <= 0) return false;
            fwDrawGlyph(ctx, p, baseAlpha * Math.min(1, p.life / 35));
            return true;
        });
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
        fwRaf = requestAnimationFrame(fwLoop);
    }
    function syncFireworks() {
        clearTimeout(fwTimer);
        if (!fwEnabled()) { stopFireworks(); return; }
        const schedule = () => {
            fwTimer = setTimeout(() => {
                launchFireworks(2 + Math.floor(Math.random() * 2)); // 2-3 shells
                schedule();
            }, 6000 + Math.random() * 6000); // every 6-12s
        };
        // First burst soon after entering / enabling, then occasional.
        fwTimer = setTimeout(() => { launchFireworks(2); schedule(); }, 1200);
    }
    function stopFireworks() {
        clearTimeout(fwTimer); cancelAnimationFrame(fwRaf);
        fwShells = []; fwParts = []; fwRunning = false;
        const c = document.getElementById("skyFireworks");
        c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    }

    function setClimate(partial) {
        const next = { ...climate, ...partial };
        // Manual Night anytime is the Night Theme shop item; Auto night
        // (real local time) is free for everyone.
        if (next.sky === "night" && !owned.has("night")) return;
        climate = next;
        if (!readOnly) saveClimate(climate);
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
                <div class="climate-label">Fun layers (free)</div>
                <div class="climate-row">
                    <button type="button" class="climate-choice climate-candy-toggle${climate.candy ? " active" : ""}" data-candy-toggle aria-pressed="${climate.candy ? "true" : "false"}">🍬 Candy rain ${climate.candy ? "· On" : "· Off"}</button>
                    <button type="button" class="climate-choice climate-pets-toggle${climate.catsdogs ? " active" : ""}" data-catsdogs-toggle aria-pressed="${climate.catsdogs ? "true" : "false"}">🐱🐶 Cats &amp; dogs ${climate.catsdogs ? "· On" : "· Off"}</button>
                </div>
                <div class="climate-label">Holiday decor ${activeHoliday ? `· ${HOLIDAY_INFO[activeHoliday].icon} ${HOLIDAY_INFO[activeHoliday].label}` : ""}</div>
                <select class="climate-select" data-holiday aria-label="Holiday decorations">
                    <option value="auto" ${climate.holiday === "auto" ? "selected" : ""}>🎉 Auto (by date)</option>
                    <option value="off" ${climate.holiday === "off" ? "selected" : ""}>Off</option>
                    ${Object.entries(HOLIDAY_INFO).map(([v, h]) => `<option value="${v}" ${climate.holiday === v ? "selected" : ""}>${h.icon} ${h.label} (preview)</option>`).join("")}
                </select>
                <div class="climate-row" style="margin-top:6px">
                    <button type="button" class="climate-choice climate-fireworks-toggle${climate.fireworks !== false ? " active" : ""}" data-fireworks-toggle aria-pressed="${climate.fireworks !== false ? "true" : "false"}">🎆 Fireworks ${climate.fireworks !== false ? "· On" : "· Off"}</button>
                </div>
                ${(() => { const t = holidayTier(words.length, sunData.sun);
                    const icon = activeHoliday ? HOLIDAY_INFO[activeHoliday].icon : "🎉";
                    return `<div class="climate-hint">${icon} Holiday decor Lv ${t.level} — grows with your garden${
                        t.next ? `. Next level at ${t.next.plants.toLocaleString()} plants or ${t.next.sun.toLocaleString()} ☀️.` : " — max level! 🏆"}</div>`; })()}
                <div class="climate-hint">Auto follows your local time — dawn, midday, dusk and night. 🍬 Candy rain and 🐱🐶 cats &amp; dogs are free layers over any weather — they stack, try snow + candy + cats &amp; dogs. Holiday decor appears automatically in its season${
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
            const b = e.target.closest("[data-sky], [data-weather], [data-candy-toggle], [data-catsdogs-toggle], [data-fireworks-toggle]");
            if (!b || b.disabled) return;
            if (b.dataset.sky) setClimate({ sky: b.dataset.sky });
            else if (b.hasAttribute("data-candy-toggle")) setClimate({ candy: !climate.candy });
            else if (b.hasAttribute("data-catsdogs-toggle")) setClimate({ catsdogs: !climate.catsdogs });
            else if (b.hasAttribute("data-fireworks-toggle")) setClimate({ fireworks: climate.fireworks === false });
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
        document.getElementById("popupPron").innerHTML = pronButtonsHtml(word);
        bindPronButtons(popup);
        document.getElementById("popupLevel").textContent = srsLabel(level);
        defEl.textContent = primaryDef;
        chiEl.textContent = word.chinese_definition ? "🇨🇳 " + word.chinese_definition : "";

        if (readOnly) {
            defEl.style.display = chiEl.style.display = "block";
            actions.innerHTML =
                `<span style="color:#64748b;font-size:0.85rem">👀 ${esc(ownerName)}'s plant · read-only visit</span>`;
            popup.style.display = "block";
            return;
        }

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
        if (readOnly) return;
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
        const walletEl = document.getElementById("coinWallet"); if (walletEl) walletEl.textContent = balance;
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
    let selectedItemId = null;
    // Place now (#3a): one bought tray item armed for tap-to-place, plus
    // the rest of a bulk purchase to chain through (remaining stay in tray).
    let pendingPlace = null; // { id, code, paint, chainIds }
    // Desktop: R rotates the selected building/structure in Arrange mode.
    const onRotateKey = (e) => {
        if (!arrangeOn || !selectedItemId || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key !== "r" && e.key !== "R") return;
        if (e.target.closest?.("input, select, textarea")) return;
        e.preventDefault();
        controller?.rotateItem(selectedItemId);
    };
    document.addEventListener("keydown", onRotateKey);
    const onPlaceKey = (e) => {
        if (e.key === "Escape" && autoPreview) { cancelAutoArrangePreview(); return; }
        if (e.key !== "Escape" || !arrangeOn || !pendingPlace) return;
        disarmPlace();
        renderTray();
    };
    document.addEventListener("keydown", onPlaceKey);

    const arrangeBtn = document.getElementById("arrangeBtn");
    arrangeBtn?.addEventListener("click", () => setArrange(!arrangeOn));
    // Auto-arrange preview: nothing is saved until Keep is tapped.
    document.getElementById("autoArrangeBtn")?.addEventListener("click", startAutoArrangePreview);
    document.getElementById("undoBtn")?.addEventListener("click", () => applyHistory("undo"));
    document.getElementById("redoBtn")?.addEventListener("click", () => applyHistory("redo"));
    document.getElementById("arrangeHelpBtn")?.addEventListener("click", () => showContextHelp("arrange"));
    // Ctrl/⌘+Z undo, Ctrl/⌘+Shift+Z or Ctrl+Y redo — Arrange mode only,
    // never while typing (street-label input keeps its own text undo).
    const onHistoryKey = (e) => {
        if (readOnly || !arrangeOn || !(e.metaKey || e.ctrlKey) || e.altKey) return;
        if (e.target.closest?.("input, select, textarea")) return;
        const key = e.key.toLowerCase();
        if (key === "z" && !e.shiftKey) { e.preventDefault(); applyHistory("undo"); }
        else if ((key === "z" && e.shiftKey) || key === "y") { e.preventDefault(); applyHistory("redo"); }
    };
    document.addEventListener("keydown", onHistoryKey);

    function syncHistoryButtons() {
        const undoBtn = document.getElementById("undoBtn");
        const redoBtn = document.getElementById("redoBtn");
        if (undoBtn) {
            undoBtn.disabled = readOnly || historyBusy || !!autoPreview || !undoStack.length;
            undoBtn.title = undoStack.length
                ? `Undo last arrange step (${undoStack.length} available, Ctrl/⌘+Z)`
                : "Nothing to undo";
        }
        if (redoBtn) {
            redoBtn.disabled = readOnly || historyBusy || !!autoPreview || !redoStack.length;
            redoBtn.title = redoStack.length
                ? `Redo (${redoStack.length} available, Ctrl/⌘+Shift+Z)`
                : "Nothing to redo";
        }
    }
    // Called from every layout callback; coalesced so the several
    // callbacks one edit can fire (move + animal re-home + crosswalk
    // reconcile during refresh) become a single history step, snapshotted
    // after the edit fully settles.
    function captureHistory() {
        if (readOnly || suppressHistory || !controller || !historyBaseline) return;
        clearTimeout(historyTimer);
        historyTimer = setTimeout(flushHistoryCapture, 0);
    }
    function flushHistoryCapture() {
        clearTimeout(historyTimer);
        historyTimer = 0;
        if (readOnly || suppressHistory || !controller || !historyBaseline) return;
        const current = controller.getLayoutSnapshot();
        if (JSON.stringify(current) === JSON.stringify(historyBaseline)) return;
        undoStack.push(historyBaseline);
        if (undoStack.length > HISTORY_CAP) undoStack.shift();
        redoStack = [];
        historyBaseline = current;
        syncHistoryButtons();
    }
    const cloneSnapshot = (snap) => JSON.parse(JSON.stringify(snap));
    function remapHistoryId(oldId, newId) {
        const fix = (snap) => snap?.items.forEach((it) => { if (it.id === oldId) it.id = newId; });
        undoStack.forEach(fix); redoStack.forEach(fix); fix(historyBaseline);
    }
    function syncWallet() {
        const walletEl = document.getElementById("coinWallet");
        if (walletEl) walletEl.textContent = balance;
    }
    // Apply one undo/redo step: diff target vs current snapshot, persist
    // the difference, then rebuild the scene from the target. Direction
    // disambiguates absence: undoing a place sends the item back to the
    // tray; redoing a remove deletes it again (refund). Undoing a remove
    // re-buys the item (new row id, remapped through history) and places
    // it back — coins are derived, so delete/refund and re-buy/charge
    // stay exact.
    async function applyHistory(direction) {
        if (readOnly || historyBusy || !controller || autoPreview) return;
        flushHistoryCapture();
        const from = direction === "undo" ? undoStack : redoStack;
        const to = direction === "undo" ? redoStack : undoStack;
        if (!from.length) return;
        const target = cloneSnapshot(from[from.length - 1]);
        const current = cloneSnapshot(historyBaseline);
        historyBusy = true;
        suppressHistory = true;
        syncHistoryButtons();
        try {
            await Promise.allSettled([...pendingDbOps]);
            disarmPlace();
            const targetById = new Map(target.items.map((it) => [it.id, it]));
            const currentById = new Map(current.items.map((it) => [it.id, it]));
            // Items appearing in the target: place from tray, or re-buy
            // one that was removed (undo of 🗑 Remove).
            for (const it of target.items) {
                if (currentById.has(it.id)) continue;
                let stored = items.find((i) => i.id === it.id);
                if (!stored) {
                    const res = await buyGardenItems(it.code, 1, it.paint ? { paint: it.paint } : {});
                    const newId = res.ids[0];
                    balance = res.balance;
                    itemCounts.set(it.code, (itemCounts.get(it.code) || 0) + 1);
                    stored = { id: newId, item_code: it.code, col: null, grid_row: null, rotation: 0, paint: it.paint || null };
                    items.push(stored);
                    remapHistoryId(it.id, newId);
                    it.id = newId;
                }
                await placeGardenItem(it.id, it.col, it.row, it.rotation || 0, {
                    paint: it.paint || null, airline: it.airline || null,
                    coating: it.coating || null, custom_label: it.custom_label || null,
                });
                Object.assign(stored, { col: it.col, grid_row: it.row, rotation: it.rotation || 0,
                    paint: it.paint || null, airline: it.airline || null,
                    coating: it.coating || null, custom_label: it.custom_label || null });
                unplaced = unplaced.filter((u) => u.id !== it.id);
            }
            // Items vanishing from the target: tray (undo place) or
            // delete + refund (redo remove).
            for (const it of current.items) {
                if (targetById.has(it.id)) continue;
                const stored = items.find((i) => i.id === it.id);
                if (direction === "undo" && isPlaceable(it.code)) {
                    await placeGardenItem(it.id, null, null, it.rotation || 0, {
                        paint: it.paint || null, airline: it.airline || null,
                        coating: it.coating || null, custom_label: it.custom_label || null,
                    });
                    if (stored) { stored.col = null; stored.grid_row = null; }
                    if (!unplaced.some((u) => u.id === it.id))
                        unplaced.push({ id: it.id, code: it.code, paint: it.paint || null });
                } else {
                    await removeGardenItem(it.id);
                    items = items.filter((i) => i.id !== it.id);
                    itemCounts.set(it.code, Math.max(0, (itemCounts.get(it.code) || 1) - 1));
                    balance += SHOP[it.code]?.cost || 0;
                    unplaced = unplaced.filter((u) => u.id !== it.id);
                }
            }
            // Items in both but changed: move / rotate / restyle back.
            for (const it of target.items) {
                const cur = currentById.get(it.id) || current.items.find((c) => c.id === it.id);
                if (!cur || JSON.stringify(cur) === JSON.stringify(it)) continue;
                await placeGardenItem(it.id, it.col, it.row, it.rotation || 0, {
                    paint: it.paint || null, airline: it.airline || null,
                    coating: it.coating || null, custom_label: it.custom_label || null,
                });
                const stored = items.find((i) => i.id === it.id);
                if (stored) Object.assign(stored, { col: it.col, grid_row: it.row, rotation: it.rotation || 0,
                    paint: it.paint || null, airline: it.airline || null,
                    coating: it.coating || null, custom_label: it.custom_label || null });
            }
            // Plants that moved.
            const currentPlants = new Map(current.plants.map((pl) => [pl.wordId, pl]));
            const movedPlants = target.plants.filter((pl) => {
                const cur = currentPlants.get(pl.wordId);
                return cur && (cur.col !== pl.col || cur.row !== pl.row);
            });
            if (movedPlants.length) await setPlantPositions(movedPlants);
            controller.applyLayoutSnapshot(target);
            from.pop();
            to.push(current);
            if (to.length > HISTORY_CAP) to.shift();
            historyBaseline = target;
            selectedItemId = null;
            panel.style.display = "none";
            if (arrangeOn) renderTray();
            syncWallet();
            toast(direction === "undo" ? "↩ Undone" : "↪ Redone");
        } catch {
            toast(direction === "undo" ? "Could not undo that." : "Could not redo that.");
        } finally {
            historyBusy = false;
            suppressHistory = readOnly;
            syncHistoryButtons();
        }
    }

    const KIND_LABEL = {
        tulip: "🌷 Tulips", sunflower: "🌻 Sunflowers", rose: "🌹 Roses",
        cherry: "🌸 Cherry", pine: "🌲 Pines", mushroom: "🍄 Mushrooms",
    };
    function startAutoArrangePreview() {
        if (readOnly || !controller || !arrangeOn || autoPreview || historyBusy) return;
        flushHistoryCapture();
        disarmPlace();
        const plan = controller.planAutoArrangePlants();
        if (!plan.total) { toast("No word plants to arrange yet."); return; }
        if (!plan.movedCount) { toast("🌱 Plants are already grouped by kind and level."); return; }
        autoPreview = { original: cloneSnapshot(historyBaseline), plan, busy: false };
        controller.setLayoutLocked(true);
        controller.applyPlantPositions(plan.positions);
        selectedItemId = null;
        panel.style.display = "none";
        tray.style.display = "none";
        const kinds = plan.groups
            .map((g) => `${KIND_LABEL[g.kind] || g.kind} ×${g.count}`)
            .join(" · ");
        const expansion = plan.expandedCells
            ? ` ${plan.expandedCells.toLocaleString()} extra cell${plan.expandedCells === 1 ? "" : "s"} beside the current plant area ` +
              `${plan.expandedCells === 1 ? "was" : "were"} needed (plants sharing a cell or sitting on a path/building).`
            : "";
        const el = document.getElementById("autoArrangePanel");
        el.innerHTML = `
            <div class="auto-arrange-text">
                <b>🌱 Auto-arrange preview</b>
                <span>${plan.movedCount.toLocaleString()} of ${plan.total.toLocaleString()} plants move,
                grouped by kind, low level → high level, staying in the area plants already occupy.
                Buildings, paths and items stay put.${esc(expansion)} Drag to look around.</span>
                <span class="auto-arrange-kinds">${esc(kinds)}</span>
            </div>
            <button type="button" id="autoArrangeCancel" class="btn btn-secondary btn-sm">Cancel</button>
            <button type="button" id="autoArrangeConfirm" class="btn btn-primary btn-sm">✓ Keep this layout</button>`;
        el.style.display = "flex";
        document.getElementById("autoArrangeCancel")?.addEventListener("click", cancelAutoArrangePreview);
        document.getElementById("autoArrangeConfirm")?.addEventListener("click", confirmAutoArrangePreview);
        syncHistoryButtons();
    }
    function endAutoArrangePreview() {
        autoPreview = null;
        controller?.setLayoutLocked(false);
        const el = document.getElementById("autoArrangePanel");
        if (el) el.style.display = "none";
        if (arrangeOn) { tray.style.display = "flex"; renderTray(); }
        syncHistoryButtons();
    }
    function cancelAutoArrangePreview() {
        if (!autoPreview || autoPreview.busy) return;
        controller.applyPlantPositions(autoPreview.original.plants);
        endAutoArrangePreview();
        toast("Auto-arrange cancelled — plants back where they were.");
    }
    async function confirmAutoArrangePreview() {
        if (!autoPreview || autoPreview.busy) return;
        autoPreview.busy = true;
        const { original, plan } = autoPreview;
        const confirmBtn = document.getElementById("autoArrangeConfirm");
        const cancelBtn = document.getElementById("autoArrangeCancel");
        if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = "Saving…"; }
        if (cancelBtn) cancelBtn.disabled = true;
        try {
            await Promise.allSettled([...pendingDbOps]);
            await setPlantPositions(plan.changed); // one batch upsert
            // One undo step for the whole rearrangement.
            undoStack.push(original);
            if (undoStack.length > HISTORY_CAP) undoStack.shift();
            redoStack = [];
            historyBaseline = controller.getLayoutSnapshot();
            endAutoArrangePreview();
            toast(`🌱 ${plan.movedCount.toLocaleString()} plants grouped by kind and level. Undo takes it all back.`);
        } catch {
            controller.applyPlantPositions(original.plants);
            endAutoArrangePreview();
            toast("Could not save the new layout — plants restored.");
        }
    }

    function setArrange(on) {
        if (readOnly) return;
        if (!on && autoPreview) cancelAutoArrangePreview();
        if (!on) disarmPlace();
        arrangeOn = on && !!controller;
        controller?.setArrangeMode(arrangeOn);
        arrangeBtn.textContent = arrangeOn ? "✓ Done" : "✋ Arrange";
        arrangeBtn.classList.toggle("btn-primary", arrangeOn);
        for (const id of ["undoBtn", "redoBtn", "autoArrangeBtn", "arrangeHelpBtn"]) {
            const btn = document.getElementById(id);
            if (btn) btn.style.display = arrangeOn ? "" : "none";
        }
        syncHistoryButtons();
        tray.style.display = arrangeOn ? "flex" : "none";
        panel.style.display = "none";
        popup.style.display = "none";
        if (arrangeOn) renderTray();
    }

    function armPlace(item, chainIds = []) {
        if (!controller || !item) return false;
        pendingPlace = { id: item.id, code: item.code, paint: item.paint || null, chainIds };
        controller.armPlaceFromTray(item.code, item.id, item.paint || null);
        renderTray();
        return true;
    }
    function disarmPlace() {
        if (!pendingPlace) return;
        pendingPlace = null;
        controller?.cancelPendingPlace();
    }
    // A tray item just landed (Place-now tap or drag drop): chain to the
    // next bulk item if one is queued, refresh the tray, and prompt
    // squishy customisation (bun panel / tap-to-squish for the rest).
    function handleItemPlaced(id, code) {
        if (pendingPlace?.id === id) {
            const nextId = pendingPlace.chainIds.find((cid) => unplaced.some((u) => u.id === cid));
            const rest = pendingPlace.chainIds.filter((cid) => cid !== nextId);
            pendingPlace = null;
            if (nextId) armPlace(unplaced.find((u) => u.id === nextId), rest);
        }
        if (arrangeOn) renderTray();
        if (!SHOP[code]?.squishy) return;
        if (code === "squish_bun") {
            controller?.selectItem(id); // opens the colour/lid/face panel
            toast("🎨 Customise your Glitter Bun — pick its colour, lid and face below!", 4200);
        } else {
            panel.style.display = "none";
            actionToast({
                icon: SHOP[code].icon,
                title: `${SHOP[code].name} placed!`,
                sub: "Tap it in your garden to squish it 💗",
                actions: [
                    { label: "✓ Done — tap to squish", primary: true, onClick: () => setArrange(false) },
                    { label: "Keep arranging" },
                ],
            });
        }
    }

    function renderTray() {
        // group unplaced placeable items by code, show one draggable chip each
        const byCode = new Map();
        unplaced.forEach((u) => {
            const key = `${u.code}|${u.paint || ""}`;
            const entry = byCode.get(key) || { code: u.code, paint: u.paint || null, n: 0 };
            entry.n += 1;
            byCode.set(key, entry);
        });
        const isArmed = (code, paint) =>
            !!pendingPlace && pendingPlace.code === code && (pendingPlace.paint || null) === (paint || null);
        const chips = [...byCode.values()]
            .map(
                ({ code, paint, n }) =>
                    `<button class="tray-chip${isArmed(code, paint) ? " tray-chip-selected" : ""}" data-code="${code}" data-paint="${esc(paint || "")}"${isArmed(code, paint) ? ' aria-pressed="true"' : ""}>
                <span class="tray-ic">${SHOP[code].icon}</span>
                <span class="tray-name">${esc(SHOP[code].name)}${code === "squish_bun" ? ` · ${esc(bunVariantLabel(paint))}` : ""}</span>
                <span class="tray-n">×${n}</span>
             </button>`,
            )
            .join("");
        const armedCount = pendingPlace
            ? unplaced.filter((u) => u.code === pendingPlace.code && (u.paint || null) === (pendingPlace.paint || null)).length
            : 0;
        tray.innerHTML = `
            <div class="tray-hint">${
                pendingPlace
                    ? `<span class="tray-hint-place">👆 ${SHOP[pendingPlace.code].farmSeed ? "Tap an empty grass square to plant" : "Tap a square to place"} ${SHOP[pendingPlace.code].icon} ${esc(SHOP[pendingPlace.code].name)}${SHOP[pendingPlace.code].farmSeed ? " — its whole grown-up space must be empty grass, and it can't be moved after planting" : ""}</span>${armedCount > 1 ? ` · ×${armedCount} in tray` : ""}<button type="button" class="tray-cancel" id="trayCancelPlace">✕ Cancel</button>`
                    : unplaced.length
                      ? "Drag onto a block. Tap a building to rotate (↻ or R) or remove it."
                      : "Buy roads, animals, a pond, vehicles or squishies in the 🛒 Shop, then drag them here."
            }</div>
            <div class="tray-row">${chips}</div>`;
        tray.querySelector("#trayCancelPlace")?.addEventListener("click", () => {
            disarmPlace();
            renderTray();
        });
        tray.querySelectorAll(".tray-chip").forEach((chip) =>
            chip.addEventListener("pointerdown", (e) => {
                e.preventDefault();
                if (pendingPlace) {
                    // Dragging a chip takes manual control: disarm tap-to-place
                    // (hint/chip highlight cleared in place — rebuilding the
                    // tray mid-pointerdown would drop the chip being dragged).
                    disarmPlace();
                    tray.querySelectorAll(".tray-chip-selected").forEach((c) => c.classList.remove("tray-chip-selected"));
                    const hint = tray.querySelector(".tray-hint");
                    if (hint) hint.textContent = "Drag onto a block. Tap a building to rotate (↻ or R) or remove it.";
                }
                const code = chip.dataset.code;
                const paint = chip.dataset.paint || null;
                const next = unplaced.find((u) => u.code === code && (u.paint || null) === paint);
                if (next) controller?.beginPlaceFromTray(code, next.id, e, next.paint || null);
            }),
        );
    }

    function showItemPanel(id) {
        selectedItemId = id || null;
        if (!id) {
            panel.style.display = "none";
            return;
        }
        const item = items.find((i) => i.id === id);
        // Every building/structure (and attraction/decor/squishy) can change
        // orientation; square footprints turn visually, non-square ones swap
        // footprint with collision checks. R key does the same on desktop.
        const canRotate = !!item && isRotatableCode(item.item_code);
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
        const bun =
            item?.item_code === "squish_bun"
                ? (() => {
                      const v = parseBunVariant(item.paint);
                      const swatches = BUN_COLORS.map(
                          (c) => `<button class="bun-swatch${v.color === c.id ? " active" : ""}" data-bun-color="${c.id}" title="${c.label}" aria-label="${c.label}" style="background:${c.css}"></button>`,
                      ).join("");
                      const lids = BUN_LIDS.map(
                          (l) => `<button class="btn btn-secondary btn-sm bun-opt${v.lid === l.id ? " active" : ""}" data-bun-lid="${l.id}">${l.label.replace("Lid ", "")}</button>`,
                      ).join("");
                      const faces = BUN_FACES.map(
                          (fc) => `<button class="btn btn-secondary btn-sm bun-opt${v.face === fc.id ? " active" : ""}" data-bun-face="${fc.id}">${fc.label}</button>`,
                      ).join("");
                      return `<span class="bun-panel"><span class="bun-row"><span class="car-paint-label">🥟 Colour</span>${swatches}</span><span class="bun-row"><span class="car-paint-label">Lid</span>${lids}</span><span class="bun-row"><span class="car-paint-label">Face</span>${faces}</span></span>`;
                  })()
                : "";
        const streetLabel =
            item?.item_code === "streetlabel"
                ? `<label>Street name <input id="streetLabel" type="text" maxlength="24" value="${esc(item.custom_label || "YOUR STREET")}"></label>`
                : "";
        panel.innerHTML = `${paint}${bun}${airplane}${streetLabel}${canRotate ? '<button id="rotateItem" class="btn btn-secondary btn-sm" title="Rotate 90° (R)">↻ Rotate</button>' : ""}<button id="delItem" class="btn btn-danger btn-sm">🗑 Remove</button>`;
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
        panel.querySelectorAll("[data-bun-color], [data-bun-lid], [data-bun-face]").forEach((button) =>
            button.addEventListener("click", () => {
                const stored = items.find((i) => i.id === id);
                if (!stored) return;
                const v = parseBunVariant(stored.paint);
                if (button.dataset.bunColor) v.color = button.dataset.bunColor;
                if (button.dataset.bunLid) v.lid = button.dataset.bunLid;
                if (button.dataset.bunFace) v.face = button.dataset.bunFace;
                stored.paint = formatBunVariant(v);
                controller?.setBunVariant(id, stored.paint);
                showItemPanel(id); // refresh active states
            }),
        );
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
        captureHistory();
        try {
            await trackDb(removeGardenItem(id));
            // Drop the row locally too: undo of this remove must re-buy it
            // (new id) rather than "placing" a deleted row.
            items = items.filter((i) => i.id !== id);
            if (row) {
                itemCounts.set(row.item_code, Math.max(0, (itemCounts.get(row.item_code) || 1) - 1));
                balance += SHOP[row.item_code]?.cost || 0; // derived balance refunds on delete
                const walletEl = document.getElementById("coinWallet"); if (walletEl) walletEl.textContent = balance;
            }
            unplaced = unplaced.filter((u) => u.id !== id);
            toast("Removed — coins refunded.");
        } catch {
            toast("Could not remove that.");
        }
    }

    // ── Shop drawer ─────────────────────────────────────────────────────────
    const drawer = document.getElementById("shopDrawer");
    const closeShop = () => { drawer.style.display = "none"; controller?.setShopOpen?.(false); };
    // Click/tap in the garden or on toolbar/nav controls hides the shop;
    // clicks inside the sheet (and the Shop button itself) do not. A drag
    // orbit starting outside also closes it on pointerdown — the sheet
    // would cover the garden being orbited anyway.
    document.addEventListener("pointerdown", function shopOutside(e) {
        if (!drawer.isConnected) { document.removeEventListener("pointerdown", shopOutside, true); return; }
        if (drawer.style.display === "none") return;
        if (e.target.closest("#shopDrawer, #shopBtn, .celebrate-action-card, .help-overlay")) return;
        closeShop();
    }, true);
    document.getElementById("shopBtn")?.addEventListener("click", () => {
        if (autoPreview) { toast("Finish the auto-arrange preview first — Keep or Cancel."); return; }
        drawer.style.display = drawer.style.display === "none" ? "block" : "none";
        controller?.setShopOpen?.(drawer.style.display === "block");
        if (drawer.style.display === "block") {
            controller?.cancelSetCenterMode();
            renderShop();
        }
    });

    // Shop renders as a grid of card "blocks", grouped by category (scales better
    // than rows as the catalog grows).
    const CATS = [
        ["farm", "🌱 Farm Seeds & Cargo"],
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
    let shopCat = "all";
    // Glitter bun: bought in the default variant; colour/lid/face are
    // customised after placing, in Arrange (keeps the shop card simple).
    const BUN_DEFAULT = { color: "iridescent", lid: "ajar", face: "happy" };
    let shopQuery = "";
    const shopQty = new Map(); // code -> stepper quantity (bulkBuy tiles/furniture only)
    let shopThumbObserver = null;
    function shopCard(it) {
        const qty = itemCounts.get(it.code) || 0;
        const oneOff = !!it.oneOff || it.type === "theme" || it.type === "booster";
        const fp = it.footprint ? `<span class="shop-badge">${it.footprint[0]}×${it.footprint[1]}</span>` : "";
        const ownedBadge = qty > 0 ? `<span class="shop-badge shop-badge-owned">Owned ×${qty}</span>` : "";
        const short = balance < it.cost ? it.cost - balance : 0;
        let btn;
        if (oneOff && qty > 0) {
            btn =
                it.type === "theme"
                    ? (it.code === "night" ? climate.sky === "night" : climate.sky === "auto")
                        ? `<span class="shop-owned">Active ✓</span>`
                        : `<button class="btn btn-secondary btn-sm shop-theme" data-code="${it.code}">Use</button>`
                    : `<span class="shop-owned">Owned ✓</span>`;
        } else if (short > 0) {
            btn = `<button class="btn btn-secondary btn-sm shop-buy shop-buy-short" data-code="${it.code}" disabled title="Need ${short} more coins">Need ${short} more</button>`;
        } else if (it.bulkBuy) {
            // Stepper only on bulkBuy goods (connecting tiles, lamps,
            // trees, street labels — see coins.js isBulkBuy): everything
            // else buys one per tap. No number input, so no iOS keyboard
            // pops over the sheet.
            const n = Math.min(shopQty.get(it.code) || 1, Math.max(1, Math.floor(balance / it.cost)));
            shopQty.set(it.code, n);
            // One compact row: small stepper pill + Buy with the total
            // price inside it (no separate price row — thumbnail gets
            // the space instead).
            btn = `<div class="shop-buy-row"><div class="shop-stepper">
                <button class="shop-step" data-code="${it.code}" data-d="-1" aria-label="Fewer">−</button>
                <span class="shop-qty" data-code="${it.code}">${n}</span>
                <button class="shop-step" data-code="${it.code}" data-d="1" aria-label="More">+</button></div>
                <button class="btn btn-primary btn-sm shop-buy" data-code="${it.code}" aria-label="Buy ${esc(it.name)}${n > 1 ? ` ×${n}` : ""} for ${n * it.cost} coins"><span class="shop-buy-word">Buy</span>${n > 1 ? ` ×${n}` : ""} · ${coinIcon()} ${n * it.cost}</button>
            </div>`;
        } else {
            btn = `<button class="btn btn-primary btn-sm shop-buy" data-code="${it.code}" aria-label="Buy ${esc(it.name)} for ${it.cost} coins"><span class="shop-buy-word">Buy</span> · ${coinIcon()} ${it.cost}</button>`;
        }
        const tag =
            it.type === "theme"
                ? ' <span class="shop-tag">theme</span>'
                : it.type === "booster"
                  ? ' <span class="shop-tag">booster</span>'
                  : "";
        const bunPicker = it.code === "squish_bun" ? ` <span class="shop-tag" title="Customise colour & style after placing">🎨 after placing</span>` : "";
        return `
            <div class="shop-item ${qty > 0 ? "owned" : ""}${it.code === "squish_bun" ? " shop-item-bun" : ""}">
                <div class="shop-thumb shop-ic-${it.type === "theme" ? "theme" : it.type === "booster" ? "booster" : it.cat || "decor"}" data-code="${it.code}"${it.code === "squish_bun" ? ` data-variant="${formatBunVariant(BUN_DEFAULT)}"` : ""}>
                    <span class="shop-thumb-emoji">${it.icon}</span>
                    <span class="shop-badges">${fp}${ownedBadge}</span>
                    <span class="shop-price-pill">${coinIcon()} ${it.cost}</span>
                </div>
                <div class="shop-name" title="${esc(it.name)}${it.desc ? ` — ${esc(it.desc)}` : ""}">${esc(it.name)}${tag}${bunPicker}</div>
                ${it.farmSeed && FARM_CROP_BY_CODE[it.cropCode] ? `<div class="shop-farm-line">${esc(FARM_CROP_BY_CODE[it.cropCode].size)} · grows to ${it.footprint[0]}×${it.footprint[1]} · ${FARM_CROP_BY_CODE[it.cropCode].growDays} days · grows ${FARM_CROP_BY_CODE[it.cropCode].yieldMin}–${FARM_CROP_BY_CODE[it.cropCode].yieldMax} · sells ${FARM_CROP_BY_CODE[it.cropCode].sellMin}–${FARM_CROP_BY_CODE[it.cropCode].sellMax} each</div>` : ""}
                ${btn}
            </div>`;
    }
    function renderShop() {
        const q = shopQuery.trim().toLowerCase();
        const all = shopList().filter((it) =>
            (shopCat === "all" || (it.cat || "decor") === shopCat) &&
            (!q || it.name.toLowerCase().includes(q) || (it.desc || "").toLowerCase().includes(q)));
        const sections = (shopCat === "all" && !q ? CATS : [[shopCat, ""]]).map(([cat, label]) => {
            const cards = all
                .filter((it) => shopCat !== "all" || q || (it.cat || "decor") === cat)
                .map(shopCard)
                .join("");
            return cards
                ? `<div class="shop-section">${label ? `<h4 class="shop-cat">${label}</h4>` : ""}<div class="shop-grid">${cards}</div></div>`
                : "";
        }).join("");
        const chips = [["all", "✨ All"], ...CATS].map(([cat, label]) =>
            `<button class="shop-chip${shopCat === cat ? " active" : ""}" data-cat="${cat}">${label}</button>`).join("");
        const searchWasFocused = document.activeElement?.id === "shopSearch";
        drawer.innerHTML = `
            <div class="shop-head">
                <div class="shop-head-row">
                    <strong>🛒 Garden Shop</strong>
                    <span class="coin-chip">${coinIcon()} ${balance}</span>
                    <button id="shopHelpBtn" class="help-btn shop-help-btn" title="Shop help" aria-label="Shop help">?</button>
                    <button id="shopClose" class="modal-close" style="margin-left:auto" aria-label="Close shop">✕</button>
                </div>
                <input id="shopSearch" type="search" placeholder="Search shop…" value="${esc(shopQuery)}" aria-label="Search shop">
                <div class="shop-chips">${chips}</div>
            </div>
            ${sections || '<div class="empty-state"><span class="empty-icon">🔍</span><h3>Nothing matches</h3><p>Try another search or category.</p></div>'}`;
        if (searchWasFocused) {
            const inp = drawer.querySelector("#shopSearch");
            inp.focus();
            inp.setSelectionRange(inp.value.length, inp.value.length);
        }
        drawer.querySelector("#shopHelpBtn")?.addEventListener("click", () => showContextHelp("shop"));
        drawer.querySelector("#shopClose").addEventListener("click", closeShop);
        drawer.querySelector("#shopSearch").addEventListener("input", (e) => {
            shopQuery = e.target.value;
            renderShop();
        });
        drawer.querySelectorAll(".shop-chip").forEach((c) =>
            c.addEventListener("click", () => { shopCat = c.dataset.cat; renderShop(); }));
        drawer.querySelectorAll(".shop-step").forEach((b) =>
            b.addEventListener("click", () => {
                const code = b.dataset.code;
                const max = Math.max(1, Math.floor(balance / SHOP[code].cost));
                shopQty.set(code, Math.max(1, Math.min(max, (shopQty.get(code) || 1) + Number(b.dataset.d))));
                renderShop();
            }));
        drawer.querySelectorAll(".shop-buy").forEach((b) =>
            b.addEventListener("click", () => buy(b.dataset.code, shopQty.get(b.dataset.code) || 1)));
        drawer.querySelectorAll(".shop-theme").forEach((b) =>
            b.addEventListener("click", () => {
                setClimate({ sky: b.dataset.code === "night" ? "night" : "auto" });
                renderShop();
            }));
        // Real 3D thumbnails, rendered lazily as cards scroll into view with
        // the garden's existing WebGL renderer (no second context); emoji
        // stays for tiles/themes/hints which have no standalone model.
        shopThumbObserver?.disconnect();
        shopThumbObserver = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (!e.isIntersecting) continue;
                shopThumbObserver.unobserve(e.target);
                const code = e.target.dataset.code;
                const url = controller?.shopThumbnail?.(code, e.target.dataset.variant || null);
                if (url) e.target.innerHTML =
                    `<img class="shop-thumb-img" src="${url}" alt="">` +
                    e.target.querySelector(".shop-badges").outerHTML +
                    (e.target.querySelector(".shop-price-pill")?.outerHTML || "");
            }
        }, { root: drawer, rootMargin: "200px" });
        drawer.querySelectorAll(".shop-thumb").forEach((t) => shopThumbObserver.observe(t));
    }

    async function buy(code, requestedQuantity = 1) {
        if (readOnly) return;
        flushHistoryCapture();
        suppressHistory = true;
        try {
            const info = SHOP[code];
            const oneOff = !!info.oneOff || info.type === "theme" || info.type === "booster";
            const quantity = info.bulkBuy ? Math.max(1, Math.min(999, Number.parseInt(requestedQuantity, 10) || 1)) : 1;
            const paint = code === "squish_bun" ? formatBunVariant(BUN_DEFAULT) : null;
            const res = await buyGardenItems(code, quantity, paint ? { paint } : {});
            balance = res.balance;
            owned.add(code);
            itemCounts.set(code, (itemCounts.get(code) || 0) + res.ids.length);
            res.ids.forEach((id) => items.push({ id, item_code: code, col: null, grid_row: null, rotation: 0, paint }));
            const walletEl = document.getElementById("coinWallet"); if (walletEl) walletEl.textContent = balance;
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
                // up, or hit Place now to jump straight into Arrange with the
                // bought item preselected (tap a square to place it; a bulk
                // buy chains through the rest, remaining count in the tray).
                res.ids.forEach((id) => unplaced.push({ id, code, paint }));
                if (arrangeOn) renderTray();
                renderShop();
                const label = `${SHOP[code].name}${code === "squish_bun" ? ` (${bunVariantLabel(paint)})` : ""}`;
                if (!controller) {
                    toast(`${SHOP[code].icon} ${label} ×${quantity} added to your tray — open ✋ Arrange to place them.`);
                    return;
                }
                actionToast({
                    icon: SHOP[code].icon,
                    title: "Added to tray",
                    sub: info.farmSeed
                        ? `${label} — plant on empty grass. The full grown-up space is saved for it, and a planted crop can't be moved or removed.`
                        : quantity > 1
                          ? `${label} ×${quantity} — place the first one now, the rest stay in your tray.`
                          : `${label} ×1 — ready to place in your garden.`,
                    actions: [
                        {
                            label: info.farmSeed ? "🌱 Plant now →" : "Place now →",
                            primary: true,
                            onClick: () => {
                                closeShop();
                                setArrange(true);
                                const at = res.ids.findIndex((id) => unplaced.some((u) => u.id === id));
                                if (at >= 0) armPlace(unplaced.find((u) => u.id === res.ids[at]), res.ids.slice(at + 1));
                            },
                        },
                        { label: "Keep shopping" },
                    ],
                });
                return;
            }
            res.ids.forEach(() => controller?.addDecoration(code));
            toast(`${SHOP[code].icon} ${SHOP[code].name} ×${quantity} added to your garden!`);
            renderShop();
        } catch (err) {
            toast(
                err.message === "Not enough coins"
                    ? "Not enough coins yet — keep learning!"
                    : err.message === "Already owned"
                      ? "Already in your garden."
                      : "Could not buy that.",
            );
        } finally {
            if (controller) historyBaseline = controller.getLayoutSnapshot();
            suppressHistory = readOnly;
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

// ── Raining cats & dogs (free fun layer, stacks with candy + weather) ──────
// Round pastel SVG pets in a 64×64 box; petSvg() adds a parachute to every
// third piece and a tiny meow/woof bubble to a few, so the fall reads gentle
// and silly rather than scary.
const catSvg = (c, belly, stripe, eye = "#4a3428") => `
  <path d="M47 50 Q60 46 56 32" stroke="${c}" stroke-width="7" fill="none" stroke-linecap="round"/>
  <ellipse cx="32" cy="45" rx="17" ry="14" fill="${c}"/>
  <ellipse cx="32" cy="49" rx="10" ry="9" fill="${belly}"/>
  <ellipse cx="21" cy="58" rx="6" ry="3.5" fill="${c}"/><ellipse cx="43" cy="58" rx="6" ry="3.5" fill="${c}"/>
  <polygon points="19,16 22,3 31,11" fill="${c}"/><polygon points="45,16 42,3 33,11" fill="${c}"/>
  <polygon points="21.5,13 23,7 28,11" fill="#ffb3c6"/><polygon points="42.5,13 41,7 36,11" fill="#ffb3c6"/>
  <circle cx="32" cy="25" r="15" fill="${c}"/>
  ${stripe ? `<path d="M26 12 v5 M32 11 v6 M38 12 v5" stroke="${stripe}" stroke-width="3" stroke-linecap="round"/><path d="M17 42 h6 M17 48 h6 M41 42 h6 M41 48 h6" stroke="${stripe}" stroke-width="3" stroke-linecap="round"/>` : ""}
  <circle cx="26" cy="24" r="2.4" fill="${eye}"/><circle cx="38" cy="24" r="2.4" fill="${eye}"/>
  <path d="M30 29 h4 l-2 2.6Z" fill="#ff8fab"/>
  <path d="M32 31.6 Q29 34.5 26.5 32.5 M32 31.6 Q35 34.5 37.5 32.5" stroke="#8a5a44" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <path d="M14 27 h8 M15 31 l7-1.5 M50 27 h-8 M49 31 l-7-1.5" stroke="#cbb" stroke-width="1.6" stroke-linecap="round" opacity=".8"/>
  <circle cx="21" cy="30" r="3.4" fill="#ff9db8" opacity=".65"/><circle cx="43" cy="30" r="3.4" fill="#ff9db8" opacity=".65"/>`;
const dogSvg = (c, belly, ear, floppy, patch) => `
  <path d="M47 48 Q59 42 57 30" stroke="${c}" stroke-width="7" fill="none" stroke-linecap="round"/>
  <ellipse cx="32" cy="45" rx="17" ry="14" fill="${c}"/>
  ${patch ? `<ellipse cx="42" cy="42" rx="7" ry="6" fill="${patch}"/>` : ""}
  <ellipse cx="32" cy="49" rx="10" ry="9" fill="${belly}"/>
  <ellipse cx="21" cy="58" rx="6.5" ry="3.5" fill="${c}"/><ellipse cx="43" cy="58" rx="6.5" ry="3.5" fill="${c}"/>
  ${floppy
    ? `<ellipse cx="17" cy="24" rx="6" ry="12" fill="${ear}" transform="rotate(14 17 24)"/><ellipse cx="47" cy="24" rx="6" ry="12" fill="${ear}" transform="rotate(-14 47 24)"/>`
    : `<polygon points="18,17 20,2 31,10" fill="${c}"/><polygon points="46,17 44,2 33,10" fill="${c}"/><polygon points="21,13 22.5,6.5 28,10.5" fill="#ffb3c6"/><polygon points="43,13 41.5,6.5 36,10.5" fill="#ffb3c6"/>`}
  <circle cx="32" cy="25" r="15" fill="${c}"/>
  ${patch ? `<ellipse cx="41" cy="20" rx="7" ry="6.5" fill="${patch}"/>` : ""}
  <ellipse cx="32" cy="31" rx="8.5" ry="6.5" fill="${belly}"/>
  <circle cx="25.5" cy="23" r="2.4" fill="#4a3428"/><circle cx="38.5" cy="23" r="2.4" fill="#4a3428"/>
  <ellipse cx="32" cy="28.5" rx="3.6" ry="2.8" fill="#5a4038"/>
  <path d="M32 31.3 v2 M32 33.3 Q28.5 35.5 26 33.8 M32 33.3 Q35.5 35.5 38 33.8" stroke="#8a5a44" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <path d="M29.5 35.5 h5 v3.5 a2.5 2.5 0 0 1 -5 0Z" fill="#ff9db8"/>
  <circle cx="20" cy="30" r="3.4" fill="#ff9db8" opacity=".55"/><circle cx="44" cy="30" r="3.4" fill="#ff9db8" opacity=".55"/>`;
const pawSvg = (c, pad) => `
  <ellipse cx="32" cy="42" rx="15" ry="12" fill="${c}"/>
  <ellipse cx="13" cy="30" rx="6" ry="8" fill="${c}" transform="rotate(-22 13 30)"/>
  <ellipse cx="24" cy="20" rx="6.5" ry="8.5" fill="${c}" transform="rotate(-8 24 20)"/>
  <ellipse cx="40" cy="20" rx="6.5" ry="8.5" fill="${c}" transform="rotate(8 40 20)"/>
  <ellipse cx="51" cy="30" rx="6" ry="8" fill="${c}" transform="rotate(22 51 30)"/>
  <ellipse cx="32" cy="44" rx="8.5" ry="6.5" fill="${pad}"/>`;
const PET_PIECES = [
    { kind: "cat", body: catSvg("#f5a65b", "#ffe3c2", "#d97b2f") },          // tabby
    { kind: "dog", body: dogSvg("#e8975a", "#fff3e2", "#e8975a", false) },   // corgi-ish
    { kind: "cat", body: catSvg("#4a4a5e", "#6d6d82", null, "#ffc46b") },    // black cat
    { kind: "dog", body: dogSvg("#b07a4f", "#f3e2cc", "#7d5230", true) },    // floppy-ear
    { kind: "paw", body: pawSvg("#f6c6d4", "#ef8fab") },                     // pink paw
    { kind: "cat", body: catSvg("#f7ead9", "#ffffff", null) },               // cream cat
    { kind: "dog", body: dogSvg("#fdfbf7", "#ffffff", "#5a5a66", true, "#5a5a66") }, // spotted
    { kind: "cat", body: catSvg("#aebfd0", "#e8f1f8", "#7e97ad") },          // grey tabby
    { kind: "dog", body: dogSvg("#f2c063", "#fff0d2", "#d99a3d", true) },    // golden
    { kind: "paw", body: pawSvg("#e3b98d", "#c98d64") },                     // tan paw
];
const PARACHUTE_COLOURS = [["#ff8fb8", "#ffd3e4"], ["#7fd4c1", "#d8f6ee"], ["#ffc46b", "#ffe9c4"]];
function petSvg(i) {
    const piece = PET_PIECES[i % PET_PIECES.length];
    if (i % 3 === 1) {
        const [c1, c2] = PARACHUTE_COLOURS[Math.floor(i / 3) % PARACHUTE_COLOURS.length];
        return `<svg viewBox="0 0 64 92" aria-hidden="true">
          <path d="M4 30 A28 24 0 0 1 60 30 L51 23 L42 30 L32 23 L22 30 L13 23Z" fill="${c1}"/>
          <path d="M22 30 L32 23 L42 30 L37 12 A28 24 0 0 0 27 12Z" fill="${c2}"/>
          <path d="M8 28 L21 56 M56 28 L43 56 M32 24 L32 50" stroke="#b8a89a" stroke-width="1.6"/>
          <g transform="translate(0 28) scale(0.94) translate(2 0)">${piece.body}</g></svg>`;
    }
    const bubble = i % 7 === 3 && piece.kind !== "paw"
        ? `<g><ellipse cx="47" cy="9" rx="15" ry="8.5" fill="#ffffff" opacity=".94"/>
           <polygon points="38,15 34,21 43,16" fill="#ffffff" opacity=".94"/>
           <text x="47" y="12.5" text-anchor="middle" font-size="9" font-weight="700" fill="#8a7a72" font-family="inherit">${piece.kind === "cat" ? "meow" : "woof"}</text></g>`
        : "";
    return `<svg viewBox="0 0 64 64" aria-hidden="true">${piece.body}${bubble}</svg>`;
}
