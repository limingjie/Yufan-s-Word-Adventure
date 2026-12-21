// First-run onboarding for new learners (wife: daily communication,
// 8/day, iPhone; son's friend: primary school, garden + squishies).
// Shown once per user (localStorage), skippable, replayable in Settings.

const KEY = (userId) => `onboardingSeen:${userId || "anon"}`;

export function onboardingSeen(userId) {
    try { return localStorage.getItem(KEY(userId)) === "1"; } catch { return true; }
}
export function markOnboardingSeen(userId) {
    try { localStorage.setItem(KEY(userId), "1"); } catch {}
}
export function resetOnboarding(userId) {
    try { localStorage.removeItem(KEY(userId)); } catch {}
}

export function showOnboarding({ userId, name, settings, onDone } = {}) {
    const target = settings?.dailyNewWords ?? 8;
    const older = settings?.dailyOlderWords ?? 16;
    const cards = [
        { icon: "👋", title: `Welcome${name ? ", " + name : ""}!`,
          body: "Learn a few English words every day, grow a garden, and earn coins for cute things — including squishies!" },
        { icon: "🎯", title: "Your daily goal",
          body: `${target} new words + ${older} older words a day. Extra “bonus words” are always welcome and earn extra coins ⭐` },
        { icon: "🛒", title: "Daily-life topics",
          body: "Open the 📚 Library tab and tap a topic — shopping, food, school, doctor — and today's words are added for you, with Chinese meanings." },
        { icon: "🎧", title: "Listen, speak, play",
          body: "Questions include listening, spelling and say-it practice. Finish missions to water your plants and unlock Tiny Lander 🚀" },
        { icon: "🌱", title: "Your garden grows with you",
          body: "Every word is a plant. Earn coins, buy squishies and buildings in the Garden Shop, and decorate your land." },
    ];
    let i = 0;
    const overlay = document.createElement("div");
    overlay.className = "modal onboarding-modal";
    overlay.innerHTML = `
        <div class="modal-content onboarding-card" role="dialog" aria-modal="true" aria-label="Welcome tour">
            <button class="modal-close onboarding-skip" aria-label="Skip tour">Skip ✕</button>
            <div class="onboarding-icon"></div>
            <h2 class="onboarding-title"></h2>
            <p class="onboarding-body"></p>
            <div class="onboarding-dots">${cards.map(() => "<span></span>").join("")}</div>
            <div class="onboarding-actions">
                <button class="btn btn-secondary onboarding-back">Back</button>
                <button class="btn btn-primary onboarding-next">Next</button>
            </div>
        </div>`;
    document.body.appendChild(overlay);
    const $ = (s) => overlay.querySelector(s);
    function draw() {
        $(".onboarding-icon").textContent = cards[i].icon;
        $(".onboarding-title").textContent = cards[i].title;
        $(".onboarding-body").textContent = cards[i].body;
        overlay.querySelectorAll(".onboarding-dots span").forEach((d, j) =>
            d.classList.toggle("active", j === i));
        $(".onboarding-back").style.visibility = i === 0 ? "hidden" : "visible";
        $(".onboarding-next").textContent = i === cards.length - 1 ? "Start learning 🌱" : "Next";
    }
    function close() {
        markOnboardingSeen(userId);
        overlay.remove();
        onDone?.();
    }
    $(".onboarding-skip").addEventListener("click", close);
    $(".onboarding-back").addEventListener("click", () => { if (i > 0) { i--; draw(); } });
    $(".onboarding-next").addEventListener("click", () => {
        if (i < cards.length - 1) { i++; draw(); } else close();
    });
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    draw();
    $(".onboarding-next").focus();
    return overlay;
}
