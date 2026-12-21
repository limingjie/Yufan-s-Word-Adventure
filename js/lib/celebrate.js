// ============================================================================
// celebrate.js — instant award effects (vanilla, no dependencies)
// ============================================================================
// Pure DOM + CSS. Styling lives in css/style.css (.celebrate-* classes &
// keyframes). celebrateEvents() takes the events array from awards.js and
// renders each one; the heavy overlays (rankUp, badge) are queued so they
// never stack on top of each other. Delight helpers (actionToast,
// missionCompleteCelebration, streakMilestoneCelebration) reuse the same
// toast/confetti/overlay pieces and respect prefers-reduced-motion.

const CONFETTI_COLORS = ['#ffd54a', '#ff7eb3', '#7ee787', '#58c4ff', '#c08bff', '#ff9f43'];

// --- low-level helpers -------------------------------------------------------

function spawn(cls, html, parent = document.body) {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    parent.appendChild(el);
    return el;
}

function rect(target) {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    return el ? el.getBoundingClientRect() : null;
}

/** True when the learner asked the OS for reduced motion. */
export function prefersReducedMotion() {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

// --- public effects ----------------------------------------------------------

/** Small chip that slides in at top-center and fades out. */
export function toast(html, ms = 2600) {
    const el = spawn('celebrate-toast', html);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 400);
    }, ms);
    return el;
}

/** Burst of confetti particles, optionally originating from an element. */
export function confettiBurst(origin = null, count = 80) {
    if (prefersReducedMotion()) return; // toast/overlay text still shows
    const layer = spawn('celebrate-confetti-layer', '');
    const r = rect(origin);
    const ox = r ? r.left + r.width / 2 : window.innerWidth / 2;
    const oy = r ? r.top + r.height / 2 : window.innerHeight / 3;

    for (let i = 0; i < count; i++) {
        const p = document.createElement('i');
        const angle = Math.random() * Math.PI * 2;
        const dist  = 80 + Math.random() * 240;
        p.style.cssText = `
            left:${ox}px; top:${oy}px;
            background:${CONFETTI_COLORS[i % CONFETTI_COLORS.length]};
            --dx:${Math.cos(angle) * dist}px;
            --dy:${Math.sin(angle) * dist + 120}px;
            --rot:${Math.random() * 720 - 360}deg;
            animation-delay:${Math.random() * 0.12}s;`;
        layer.appendChild(p);
    }
    setTimeout(() => layer.remove(), 1800);
}

/** "+N 🪙" floating toward the wallet target, with a few coin sparks. */
export function coinBurst(amount, target = '.coin-chip') {
    const r = rect(target);
    const el = spawn('celebrate-coin-fly', `+${amount} 🪙`);
    if (r) {
        el.style.left = `${r.left + r.width / 2}px`;
        el.style.top  = `${r.top}px`;
    } else {
        el.style.left = '50%';
        el.style.top  = '70px';
        el.style.transform = 'translateX(-50%)';
    }
    requestAnimationFrame(() => el.classList.add('go'));
    setTimeout(() => el.remove(), 1500);
}

/** Quick centered "🔥 N in a row!" popup during a session. */
export function comboPopup(n) {
    const el = spawn('celebrate-combo', `🔥 ${n} in a row!`);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 350);
    }, 1100);
}

/**
 * Non-blocking card with choices (e.g. shop "Place now / Keep shopping").
 * One at a time: a new card replaces the old. Auto-dismisses after `ms`
 * (0 = stay until a choice / ✕). Actions: [{ label, primary?, onClick }].
 * Returns a dismiss function. Never blocks the page behind it.
 */
export function actionToast({ icon = '🎉', title = '', sub = '', actions = [], ms = 10000 } = {}) {
    document.querySelector('.celebrate-action-card')?.remove();
    const el = spawn('celebrate-action-card', `
        <span class="celebrate-action-icon" aria-hidden="true">${icon}</span>
        <span class="celebrate-action-text">
            <strong>${esc(title)}</strong>
            ${sub ? `<span class="celebrate-action-sub">${esc(sub)}</span>` : ''}
        </span>
        <span class="celebrate-action-btns">
            ${actions.map((a, i) =>
                `<button type="button" class="btn btn-sm ${a.primary ? 'btn-primary' : 'btn-secondary'}" data-action="${i}">${esc(a.label)}</button>`).join('')}
            <button type="button" class="celebrate-action-close" aria-label="Dismiss">✕</button>
        </span>`);
    el.setAttribute('role', 'status');
    requestAnimationFrame(() => el.classList.add('show'));
    let timer = 0;
    const dismiss = () => {
        clearTimeout(timer);
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    };
    if (ms > 0) timer = setTimeout(dismiss, ms);
    el.querySelectorAll('[data-action]').forEach((btn) =>
        btn.addEventListener('click', () => {
            const action = actions[Number(btn.dataset.action)];
            dismiss();
            action?.onClick?.();
        }));
    el.querySelector('.celebrate-action-close').addEventListener('click', dismiss);
    return dismiss;
}

/**
 * All of today's missions are done: confetti from the priority card, a
 * toast, and a pulse on the Tiny Lander entry. Caller gates once/day.
 */
export function missionCompleteCelebration(originEl = null, landerEl = null) {
    confettiBurst(originEl, 90);
    toast('🎉 All done today! Tiny Lander is unlocked 🚀', 3600);
    if (landerEl && !prefersReducedMotion()) {
        landerEl.classList.add('delight-pulse');
        setTimeout(() => landerEl.classList.remove('delight-pulse'), 3600);
    }
}

/** Badge-style overlay for a 7/30/100-day streak milestone. */
export function streakMilestoneCelebration(days) {
    confettiBurst(null, 90);
    return overlay(`
        <div class="celebrate-medal">🔥</div>
        <div class="celebrate-kicker">Streak milestone!</div>
        <div class="celebrate-title">${days} days in a row!</div>
        <div class="celebrate-sub">Amazing — keep the flame burning 🌱</div>`);
}

/** Full-screen overlay for a badge unlock. Resolves when dismissed. */
export function badgeUnlock(badge) {
    return overlay(`
        <div class="celebrate-medal">${badge.icon || '🏅'}</div>
        <div class="celebrate-kicker">New badge!</div>
        <div class="celebrate-title">${esc(badge.label || '')}</div>
        <div class="celebrate-sub">${esc(badge.desc || '')}</div>`);
}

/** Full-screen overlay for a rank-up. Resolves when dismissed. */
export function rankUp(rank) {
    return overlay(`
        <div class="celebrate-medal">${rank.emoji || '🌟'}</div>
        <div class="celebrate-kicker">Rank up!</div>
        <div class="celebrate-title">${esc(rank.name || '')}</div>
        <div class="celebrate-sub">You're growing strong ☀️</div>`);
}

/**
 * Render an events[] array from awards.runAfterActivity().
 * Heavy overlays are shown one after another; the coin toast fires immediately.
 */
export async function celebrateEvents(events = []) {
    const coinEvt = events.find(e => e.type === 'coins');
    if (coinEvt) coinBurst(coinEvt.payload.amount);
    const bonusEvt = events.find(e => e.type === 'bonus');
    if (bonusEvt) toast(`⭐ Bonus words: +${bonusEvt.payload.coins} bonus 🪙 · +${bonusEvt.payload.sun} ☀️`, 3200);

    // rank-up first, then each badge — sequentially, so they don't overlap.
    const rank = events.find(e => e.type === 'rankUp');
    if (rank) { confettiBurst(); await rankUp(rank.payload); }

    for (const e of events.filter(ev => ev.type === 'badge')) {
        confettiBurst();
        await badgeUnlock(e.payload);
    }
}

// --- internal: dismissible overlay -------------------------------------------

function overlay(innerHtml) {
    return new Promise(resolve => {
        const el = spawn('celebrate-overlay', `
            <div class="celebrate-card">
                ${innerHtml}
                <button class="btn btn-primary celebrate-ok" type="button">Yay! 🎉</button>
            </div>`);
        requestAnimationFrame(() => el.classList.add('show'));

        const close = () => {
            el.classList.remove('show');
            setTimeout(() => { el.remove(); resolve(); }, 300);
        };
        el.addEventListener('click', e => { if (e.target === el) close(); });
        el.querySelector('.celebrate-ok').addEventListener('click', close);
    });
}

function esc(str) {
    return String(str ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
}
