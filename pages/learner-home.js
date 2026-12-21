import { getCurrentProfile, getCurrentUser, patchCurrentProfile } from "../js/auth.js";
import {
    getUserSunlight,
    getUserCoins,
    getUserStreak,
    getDailyProgress,
    getLearnerSettings,
    getTinyLanderProgress,
    updateAvatar,
    getBadgeCount,
    getFirstAttemptRetention,
    getContributionCalendar,
} from "../js/db.js";
import { getRankInfo, getRankProgress } from "../js/lib/growth.js";
import { buildMissions, allMissionsDone, dynamicTargets } from "../js/lib/missions.js";
import { totalStarsEarned, formatRemainingTime } from "../js/lib/tiny-lander.js";
import { showEarnHelp } from "../js/lib/help.js";
import { renderLibraryPrompt } from "../js/lib/library-ui.js";
import { onboardingSeen, showOnboarding } from "../js/lib/onboarding.js";

// Kid-friendly animal & plant quick-picks (18 — the picker also accepts any
// typed emoji or up to 2 letters). 5 per row → 4 tidy rows with the input +
// initial cells, no scrolling.
const AVATAR_EMOJIS = [
    "🦊",
    "🐰",
    "🐱",
    "🐶",
    "🐼",
    "🐨",
    "🦁",
    "🐯",
    "🐸",
    "🐵",
    "🦉",
    "🦄",
    "🌸",
    "🌻",
    "🌷",
    "🌵",
    "🍀",
    "🌳",
];

// Background palette (the picker also accepts any custom color). 9 → 2 rows of 5
// with the custom-color cell.
const AVATAR_COLORS = [
    "#007BFF",
    "#FF6B6B",
    "#FFA94D",
    "#FFD43B",
    "#51CF66",
    "#20C997",
    "#22B8CF",
    "#845EF7",
    "#F783AC",
];

// GitHub-contribution green scale, keyed by learning activity that
// day (words added + tests done — see shadeIndex).
const CAL_SHADES = ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"];

export async function render(container) {
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div>`;

    const [profile, user, sunData, coins, streak, settings, badgeCount, landerProgress] = await Promise.all([
        getCurrentProfile(),
        getCurrentUser(),
        getUserSunlight(),
        getUserCoins(),
        getUserStreak(),
        getLearnerSettings(),
        getBadgeCount(),
        getTinyLanderProgress(),
    ]);
    const daily = await getDailyProgress(user?.id, settings);
    const retention = await getFirstAttemptRetention(user?.id).catch(() => null);

    const { sun } = sunData;
    const rankInfo = getRankInfo(sun);
    const progress = getRankProgress(sun);
    const initial = (profile?.display_name || "?")[0].toUpperCase();
    const color = profile?.avatar_color || "#007BFF";
    const avatarFace = profile?.avatar_emoji || initial;

    const missions = buildMissions(daily, settings);
    const allDone = allMissionsDone(missions);
    const priorityCardHtml = buildPriorityCard({ missions, allDone, daily, settings, sunData, coins, retention, landerProgress });

    const sunChip = rankInfo.next ? `☀️ ${sun} / ${rankInfo.next.minSun}` : `☀️ ${sun} · Max!`;

    container.innerHTML = `
        <div style="max-width:600px;margin:0 auto">

            <!-- Compact header -->
            <div class="home-header">
                <button id="avatarBtn" class="avatar avatar-btn${profile?.avatar_emoji ? " avatar-emoji" : ""}"
                        style="background:${color}" title="Change avatar">${avatarFace}</button>
                <div class="home-id">
                    <div class="home-name">Hello, ${esc(profile?.display_name)}! 👋</div>
                    <div class="home-meta">
                        <span class="level-badge" style="font-size:0.78rem">${rankInfo.emoji} ${rankInfo.name}</span>
                        <span class="xp-chip">${sunChip}</span>
                        <span class="coin-chip" title="Coins to spend in the Garden">🪙 ${coins.balance}</span>
                        <a href="#/learner/achievements" class="medal-chip" title="See your medals & badges">🏅 ${badgeCount}</a>
                    </div>
                    <div class="xp-mini-wrap"><div class="xp-mini-fill" style="width:${progress}%"></div></div>
                </div>
                <div class="home-actions">
                    ${streak >= 2 ? `<span class="streak-chip">🔥 ${streak}</span>` : ""}
                    <button id="earnHelpBtn" class="help-btn" title="How are Sunlight & Coins earned?">?</button>
                </div>
            </div>

            <!-- Activity calendar (GitHub contribution graph) -->
            <div class="cal-card">
                <div class="ghcal">
                    <div class="ghcal-scroll">
                        <div class="ghcal-inner">
                            <div id="calMonths" class="ghcal-months"></div>
                            <div class="ghcal-body">
                                <div class="ghcal-week-labels">
                                    <span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span>
                                </div>
                                <div id="calGrid" class="ghcal-grid"></div>
                            </div>
                        </div>
                    </div>
                    <div class="cal-legend">
                        <span style="margin-right:auto">Learning activity · words added + tests per day</span>
                        <span>Less</span>
                        ${CAL_SHADES.map((c) => `<span class="cal-swatch" style="background:${c}"></span>`).join("")}
                        <span>More</span>
                    </div>
                </div>
            </div>

            <!-- One prioritized task card: next action + compact mission checklist -->
            ${priorityCardHtml}
        </div>`;

    // ---- Mission actions (locked cards are non-interactive divs and skipped) ----
    const MISSION_ACTIONS = {
        add: () => openAddChooser(),
        addLibrary: () => { location.hash = "#/learner/library"; },
        addManual: () => {
            sessionStorage.setItem("openAddDrawer", "true");
            location.hash = "#/learner/words";
        },
        todayWords: () => {
            sessionStorage.setItem("wordScope", "today");
            location.hash = "#/learner/words";
        },
        garden: () => { location.hash = "#/learner/garden"; },
        tinyLander: () => { location.hash = "#/learner/tiny-lander"; },
        reviewNew: () => {
            sessionStorage.setItem("reviewScope", "new");
            location.hash = "#/learner/review";
        },
        meaning: () => {
            sessionStorage.setItem("quizMode", "meaning");
            location.hash = "#/learner/quiz";
        },
        spelling: () => {
            sessionStorage.setItem("quizMode", "spelling");
            location.hash = "#/learner/quiz";
        },
        bonusRound: () => {
            sessionStorage.setItem("quizMode", "bonus");
            location.hash = "#/learner/quiz";
        },
        reviewCurve: () => {
            location.hash = "#/learner/curve-drill";
        },
    };
    container.querySelectorAll("[data-priority-action]").forEach((el) => {
        el.addEventListener("click", () => MISSION_ACTIONS[el.dataset.priorityAction]?.());
    });

    // Add mission offers both routes: Library packs or a manual word.
    let libraryRec = null;
    // Recommendation only (no separate Library card): it names the pack in
    // the priority card's primary CTA / add chooser when it arrives.
    renderLibraryPrompt(document.createElement("div"), { user, settings, daily, prominent: true })
        .then((rec) => {
            libraryRec = rec;
            const sub = container.querySelector("#priorityLibrarySub");
            if (rec && sub) {
                sub.textContent = `Continue ${rec.pack.name} · ${rec.done}/${rec.pack.words.length} done · ${daily.wordsAdded}/${settings.dailyNewWords} today`;
            }
        }).catch(() => {});

    function openAddChooser() {
        document.querySelector(".add-chooser-overlay")?.remove();
        const left = Math.max(0, settings.dailyNewWords - daily.wordsAdded);
        const overlay = document.createElement("div");
        overlay.className = "pack-browser-overlay add-chooser-overlay";
        overlay.innerHTML = `<div class="pack-browser add-chooser" role="dialog" aria-label="Add new words">
            <div class="pack-browser-head">
                <div><strong>➕ Add new words</strong>
                <div class="topic-source">${left > 0 ? `${left} more to reach today's ${settings.dailyNewWords} goal` : "Goal met — bonus words earn extra ⭐"}</div></div>
                <button class="btn pack-browser-close" aria-label="Close">✕</button>
            </div>
            <a href="#/learner/library" class="library-prompt">
                <span class="library-prompt-icon">${libraryRec?.pack.icon || "📚"}</span>
                <span class="library-prompt-info"><strong>📚 Pick from Word Library</strong>
                <span class="library-prompt-sub">${libraryRec ? `⭐ Recommended: ${libraryRec.pack.name} · ${libraryRec.done}/${libraryRec.pack.words.length} done` : "Ready-made packs with Chinese meanings"}</span></span>
                <span class="library-prompt-cta">Open →</span></a>
            <button class="btn add-chooser-manual">✏️ Add my own word</button>
        </div>`;
        document.body.appendChild(overlay);
        const close = () => overlay.remove();
        overlay.querySelector(".pack-browser-close").addEventListener("click", close);
        overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
        overlay.querySelector(".add-chooser-manual").addEventListener("click", () => {
            close();
            sessionStorage.setItem("openAddDrawer", "true");
            location.hash = "#/learner/words";
        });
    }

    // ---- Earn help ----
    document.getElementById("earnHelpBtn").addEventListener("click", showEarnHelp);

    // ---- Avatar picker (emoji + background color) ----
    document.getElementById("avatarBtn").addEventListener("click", () => openAvatarPicker());

    function openAvatarPicker() {
        let selEmoji = profile?.avatar_emoji || ""; // '' = use initial
        let selColor = profile?.avatar_color || color;
        // The custom-emoji input only holds a value the quick-picks don't cover.
        const customStart = selEmoji && !AVATAR_EMOJIS.includes(selEmoji) ? selEmoji : "";

        const overlay = document.createElement("div");
        overlay.className = "modal";
        overlay.innerHTML = `
            <div class="modal-content avatar-modal" style="max-width:360px">
                <div class="modal-header">
                    <h2 style="font-size:1.2rem">Choose your avatar</h2>
                    <button class="modal-close" id="avatarClose">✕</button>
                </div>

                <!-- Preview + confirm -->
                <div class="avatar-preview-row">
                    <div id="avatarPreview" class="avatar avatar-preview"></div>
                    <button class="btn btn-primary" id="avatarSave">Confirm</button>
                </div>

                <!-- Avatar grid: custom input + initial + animal/plant quick-picks -->
                <div class="avatar-section-label">Avatar</div>
                <div class="avatar-grid">
                    <input type="text" id="avatarInput" class="cell-box avatar-input" maxlength="2"
                           inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off"
                           spellcheck="false" value="${esc(customStart)}">
                    <button class="cell-box emoji-option emoji-initial" data-emoji="">${initial}</button>
                    ${AVATAR_EMOJIS.map((e) => `<button class="cell-box emoji-option" data-emoji="${e}">${e}</button>`).join("")}
                </div>

                <!-- Background grid: custom color + palette -->
                <div class="avatar-section-label">Background color</div>
                <div class="color-grid">
                    <label class="cell-box color-input-cell">
                        <input type="color" id="avatarColor" value="${selColor}">
                    </label>
                    ${AVATAR_COLORS.map((c) => `<button class="cell-box color-swatch" data-color="${c}" style="background:${c}"></button>`).join("")}
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const preview = overlay.querySelector("#avatarPreview");
        const colorInput = overlay.querySelector("#avatarColor");
        const emojiInput = overlay.querySelector("#avatarInput");

        function syncPreview() {
            preview.textContent = selEmoji || initial;
            preview.style.background = selColor;
            preview.classList.toggle("avatar-emoji", !!selEmoji);

            const isCustom = !!selEmoji && !AVATAR_EMOJIS.includes(selEmoji);
            emojiInput.classList.toggle("selected", isCustom);
            overlay
                .querySelectorAll(".emoji-option")
                .forEach((b) => b.classList.toggle("selected", b.dataset.emoji === selEmoji && !isCustom));
            overlay
                .querySelectorAll(".color-swatch")
                .forEach((b) =>
                    b.classList.toggle("selected", b.dataset.color.toLowerCase() === selColor.toLowerCase()),
                );
        }
        syncPreview();

        const close = () => overlay.remove();
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) close();
        });
        overlay.querySelector("#avatarClose").addEventListener("click", close);

        colorInput.addEventListener("input", () => {
            selColor = colorInput.value;
            syncPreview();
        });
        emojiInput.addEventListener("input", () => {
            selEmoji = emojiInput.value.trim();
            syncPreview();
        });
        overlay.querySelectorAll(".emoji-option").forEach((b) =>
            b.addEventListener("click", () => {
                selEmoji = b.dataset.emoji;
                emojiInput.value = "";
                syncPreview();
            }),
        );
        overlay.querySelectorAll(".color-swatch").forEach((b) =>
            b.addEventListener("click", () => {
                selColor = b.dataset.color;
                colorInput.value = selColor;
                syncPreview();
            }),
        );

        overlay.querySelector("#avatarSave").addEventListener("click", async () => {
            const emoji = selEmoji || null;
            const btn = document.getElementById("avatarBtn");
            btn.textContent = emoji || initial;
            btn.style.background = selColor;
            btn.classList.toggle("avatar-emoji", !!emoji);
            close();
            try {
                await updateAvatar(emoji, selColor);
                patchCurrentProfile({ avatar_emoji: emoji, avatar_color: selColor });
                if (profile) {
                    profile.avatar_emoji = emoji;
                    profile.avatar_color = selColor;
                }
                globalThis.dispatchEvent(new Event("profile-updated"));
            } catch (err) {
                console.error("Failed to save avatar:", err);
            }
        });
    }

    // ---- First-run onboarding (new learners; son at 15/day skips auto-show) ----
    if (!onboardingSeen(user?.id) && settings.dailyNewWords <= 10) {
        showOnboarding({ userId: user?.id, name: profile?.display_name, settings });
    }

    // ---- Calendar (GitHub contribution graph: weeks = columns, days = rows) ----
    let calAdded = {};
    let calReviewed = {};

    document.getElementById("calGrid").addEventListener("click", (e) => {
        const cell = e.target.closest("[data-date]");
        if (cell && (calAdded[cell.dataset.date] || calReviewed[cell.dataset.date])) {
            sessionStorage.setItem("wordDateFilter", cell.dataset.date);
            location.hash = "#/learner/words";
        }
    });

    // Squares stay a fixed size; instead we show only as many weeks as fit the
    // current width and re-render on resize. lastWeeks guards against redundant
    // rebuilds (and ResizeObserver feedback loops from our own height changes).
    let lastWeeks = -1;

    function weeksThatFit() {
        const ghcal = container.querySelector(".ghcal");
        if (!ghcal || ghcal.nodeType !== 1) return null;
        const cs = getComputedStyle(ghcal);
        const cell = Number.parseFloat(cs.getPropertyValue("--ghc")) || 14;
        const gap = Number.parseFloat(cs.getPropertyValue("--ghg")) || 3;
        const labelW = Number.parseFloat(cs.getPropertyValue("--ghw")) || 22;
        const labels = container.querySelector(".ghcal-week-labels");
        const labelsShown = labels && labels.offsetParent !== null;

        const avail = ghcal.clientWidth - (labelsShown ? labelW + gap : 0);
        const n = Math.floor((avail + gap) / (cell + gap));
        return Math.max(6, Math.min(53, n)); // 6 weeks min, ~1 year max
    }

    async function renderCalendar() {
        const numWeeks = weeksThatFit();
        if (numWeeks == null) return;
        if (numWeeks === lastWeeks) return; // width unchanged → nothing to rebuild
        lastWeeks = numWeeks;

        const now = new Date();
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate()); // today, local midnight
        const start = new Date(end);
        start.setDate(start.getDate() - end.getDay()); // Sunday of the current week
        start.setDate(start.getDate() - (numWeeks - 1) * 7); // …then back numWeeks-1 weeks

        // Paginated in db.js: an unpaginated select caps at 1000 rows
        // and, via the created_at DESC index, returned only the newest
        // ~1000 words — earlier months rendered grey for big learners.
        try {
            ({ added: calAdded, reviewed: calReviewed } =
                await getContributionCalendar(user.id, start.toISOString()));
        } catch (err) {
            console.error("Failed to load activity calendar:", err);
            calAdded = {};
            calReviewed = {};
        }

        const todayYMD = localYMD(end);
        const cells = [];
        const months = [];
        let lastMonth = -1;

        const cur = new Date(start);
        while (cur <= end) {
            if (cur.getDay() === 0) {
                // new column starts on Sunday → emit a month label slot
                const m = cur.getMonth();
                months.push(m === lastMonth ? "" : cur.toLocaleDateString("en-US", { month: "short" }));
                lastMonth = m;
            }
            const ds = localYMD(cur);
            cells.push(buildCell(ds, ds === todayYMD, calAdded[ds] || 0, calReviewed[ds] || 0));
            cur.setDate(cur.getDate() + 1);
        }

        document.getElementById("calGrid").innerHTML = cells.join("");
        document.getElementById("calMonths").innerHTML = months
            .map((m) => `<div class="ghcal-month">${m}</div>`)
            .join("");
    }

    // Re-fit on resize. The observer targets this render's .ghcal node, so it
    // stops mattering once the node is replaced on navigation.
    const calendar = container.querySelector(".ghcal");
    if (calendar instanceof Element) new ResizeObserver(() => renderCalendar()).observe(calendar);
}

// Shade = total learning activity that day (words added + tests).
// Counting words alone hid review-only days entirely. Thresholds fit
// the daily missions: a full day is roughly target words + 2-4x tests.
function shadeIndex(nActivity) {
    if (nActivity <= 0) return 0;
    if (nActivity <= 9) return 1;
    if (nActivity <= 29) return 2;
    if (nActivity <= 59) return 3;
    return 4;
}

function buildCell(ds, isToday, nAdded, nTests) {
    const bg = CAL_SHADES[shadeIndex(nAdded + nTests)];
    const hasData = nAdded > 0 || nTests > 0;
    const cursor = hasData ? "pointer" : "default";

    const dateLabel = new Date(ds + "T00:00:00").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
    const wordPart = `${nAdded} word${nAdded === 1 ? "" : "s"} added`;
    const testPart = `${nTests} test${nTests === 1 ? "" : "s"}`;
    const tip = hasData ? `${wordPart} · ${testPart} on ${dateLabel}` : `No activity on ${dateLabel}`;

    return `<div class="ghcal-cell${isToday ? " today" : ""}" data-date="${ds}" title="${tip}" style="background:${bg};cursor:${cursor}"></div>`;
}

function localYMD(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function buildPriorityCard({ missions, allDone, daily, settings, sunData, coins, retention, landerProgress }) {
    const dyn = dynamicTargets(daily.wordsAdded, settings);
    const doneCount = missions.filter((m) => m.done).length;
    const remainingCount = missions.length - doneCount;
    const secondsLeft = Math.max(0, Number(landerProgress?.secondsLeft ?? 600));
    const stars = totalStarsEarned(landerProgress?.stars_by_level);
    const currentLevel = landerProgress?.current_level || 1;

    // Next best action, in priority order. Adding stays first until the
    // full daily target is reached (mission pass threshold may unlock
    // practice earlier, but topping up to target is still the best step).
    let primary;
    if (daily.wordsAdded < settings.dailyNewWords) {
        const left = settings.dailyNewWords - daily.wordsAdded;
        primary = {
            action: "addLibrary", icon: "📚",
            eyebrow: "Next up · Step 1",
            title: `Add ${left} more new word${left === 1 ? "" : "s"}`,
            sub: `Continue in the Library · ${daily.wordsAdded}/${settings.dailyNewWords} today`,
            subId: "priorityLibrarySub", cta: "Open Library →",
        };
    } else {
        const next = missions.find((m) => m.key !== "add" && !m.done && !m.locked && !m.disabled);
        if (next) {
            const step = next.key === "reviewNew" ? 2 : next.key === "reviewCurve" ? 4 : 3;
            primary = {
                action: next.key, icon: next.icon,
                eyebrow: `Next up · Step ${step}`,
                title: next.title + (next.subtitleSuffix ? ` ${next.subtitleSuffix}` : ""),
                sub: `${next.current}/${next.target} done${next.accuracy != null ? ` · 🎯 ${next.accuracy}%` : ""}`,
                cta: `${next.cta} →`,
            };
        } else if (allDone && secondsLeft > 0) {
            primary = {
                action: "tinyLander", icon: "🚀", eyebrow: "All missions complete 🎉",
                title: "Play Tiny Lander",
                sub: `⏱️ ${formatRemainingTime(secondsLeft)} left · Level ${currentLevel} · ⭐ ${stars}`,
                cta: "Play →",
            };
        } else {
            primary = {
                action: "garden", icon: "🌻", eyebrow: "All missions complete 🎉",
                title: "Visit your Garden",
                sub: `🪙 ${coins.balance} to spend · squishies start at 15 coins`,
                cta: "Open Garden →",
            };
        }
    }

    const todayLink = daily.wordsAdded > 0
        ? `<button type="button" class="priority-link" data-priority-action="todayWords">📅 Today's Words (${daily.wordsAdded})</button>` : "";
    let secondary = "";
    if (primary.action === "addLibrary") {
        secondary = `<button type="button" class="priority-link" data-priority-action="addManual">✏️ Add manually</button>${todayLink}${allDone ? `<button type="button" class="priority-link" data-priority-action="tinyLander">🚀 Tiny Lander unlocked</button>` : ""}`;
    } else if (allDone) {
        secondary = `${primary.action === "tinyLander" ? `<button type="button" class="priority-link" data-priority-action="garden">🌻 Garden · 🪙 ${coins.balance}</button>` : `<button type="button" class="priority-link" data-priority-action="tinyLander">🚀 Tiny Lander</button>`}
            <button type="button" class="priority-link" data-priority-action="addLibrary">⭐ Bonus words</button>${todayLink}`;
    } else {
        secondary = `${todayLink}<button type="button" class="priority-link" data-priority-action="addLibrary">⭐ Bonus words</button>
            <button type="button" class="priority-link" data-priority-action="garden">🌻 Garden</button>`;
    }

    const rows = missions.map((m) => priorityCheckRow(m, primary)).join("");
    const goalLine = `Goal: ${settings.dailyNewWords}+ new · ${dyn.effectiveOlderTarget} older today · pass at ${settings.missionPassPct}%`
        + (dyn.bonusWords
            ? ` · +${dyn.bonusWords} bonus 🎉 (+${sunData.bonus?.today?.extraCoins || 0} bonus 🪙/☀️ today)`
            : " · bonus words earn extra ⭐");
    const landerNote = !allDone
        ? `🚀 Tiny Lander unlocks after ${remainingCount} more mission${remainingCount === 1 ? "" : "s"}`
        : secondsLeft <= 0 ? "🌙 Tiny Lander's 10 minutes are used up today" : "";

    return `<section class="priority-card${allDone ? " priority-card-done" : ""}" aria-label="Today's missions">
        <div class="priority-head">
            <div>
                <div class="priority-title">Today's Missions ${allDone ? "🎉" : ""}</div>
                <div class="priority-goal">${goalLine}</div>
            </div>
            <div class="priority-count">${doneCount}/${missions.length}</div>
        </div>
        <div class="priority-next">
            <div class="priority-next-icon">${primary.icon}</div>
            <div class="priority-next-info">
                <div class="priority-eyebrow">${primary.eyebrow}</div>
                <div class="priority-next-title">${esc(primary.title)}</div>
                <div class="priority-next-sub"${primary.subId ? ` id="${primary.subId}"` : ""}>${esc(primary.sub)}</div>
            </div>
            <button type="button" class="btn btn-primary priority-cta" data-priority-action="${primary.action}">${primary.cta}</button>
        </div>
        <div class="priority-checklist">${rows}</div>
        <div class="priority-links">${secondary}</div>
        ${retention?.pct != null && retention.total >= 5 ? `<div class="priority-foot">🧠 Remembering older words: <strong>${retention.pct}%</strong> first-try (words from 7+ days ago)</div>` : ""}
        ${landerNote ? `<div class="priority-foot">${landerNote}</div>` : ""}
    </section>`;
}

function priorityCheckRow(m, primary) {
    const isNext = !m.done && (m.key === primary.action || (m.key === "add" && primary.action === "addLibrary"));
    const state = m.done ? "complete" : m.locked ? "locked" : isNext ? "active" : "available";
    const status = m.done ? "✅" : m.locked ? "🔒" : isNext ? "▶" : "○";
    const pct = m.target > 0 ? Math.min(100, Math.round((m.current / m.target) * 100)) : m.done ? 100 : 0;
    let progress;
    if (m.disabled) progress = m.emptyLabel;
    else if (m.locked) progress = `Add ${m.unlockTarget} words first`;
    else if (m.target === 0) progress = m.emptyLabel || "All caught up ✨";
    else progress = `${m.current} / ${m.target}${m.done ? " ✨" : ""}`;
    if (!m.locked && m.accuracy != null) {
        progress += ` · 🎯 ${m.accuracy}%${m.attempts ? ` · ${m.attempts} ${m.attempts === 1 ? "try" : "tries"}` : ""}`;
    }
    const title = m.title + (m.subtitleSuffix ? ` <span class="mission-suffix">${m.subtitleSuffix}</span>` : "");
    const inner = `<span class="priority-check-status">${status}</span>
        <span class="priority-check-icon">${m.icon}</span>
        <span class="priority-check-info">
            <span class="priority-check-title">${title}</span>
            <span class="priority-check-sub">${progress}${m.note && !m.locked ? ` · ${m.note}` : ""}</span>
            <span class="mission-bar-wrap priority-check-bar"><span class="mission-bar-fill" style="width:${pct}%"></span></span>
        </span>
        ${!m.locked && !m.disabled ? `<span class="priority-check-go">${m.done ? "Practice more" : m.cta} →</span>` : ""}`;
    if (m.locked || m.disabled) {
        return `<div class="priority-check-row mission-${state}" data-key="${m.key}">${inner}</div>`;
    }
    return `<button type="button" class="priority-check-row mission-${state}" data-key="${m.key}" data-priority-action="${m.key}">${inner}</button>`;
}

function esc(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}
