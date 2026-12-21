// Shared loading state for the main pages: spinner + shimmer skeleton
// cards while data loads, and — if it is still loading after the timeout —
// a plain-language error with a Retry button instead of a blank screen.
// The page's own render replaces this markup when its data arrives; the
// token check makes a stale timer harmless after navigation/re-render.

let serial = 0;

const BLOCKS = { cards: 3, list: 5, dashboard: 2, garden: 1 };

export function showLoading(target, { label = "Loading…", variant = "cards", onRetry = null, timeoutMs = 15000 } = {}) {
    if (!target) return;
    const token = `loading-${++serial}`;
    const blocks = Array.from({ length: BLOCKS[variant] || 3 },
        () => `<div class="skeleton-card" aria-hidden="true"><span class="skeleton-line skeleton-line-title"></span><span class="skeleton-line"></span><span class="skeleton-line skeleton-line-short"></span></div>`).join("");
    target.innerHTML = `
        <div class="loading-skeleton loading-skeleton-${variant}" data-loading-token="${token}" role="status" aria-live="polite">
            <div class="loading-skeleton-head"><span class="skeleton-spinner" aria-hidden="true"></span><p>${esc(label)}</p></div>
            ${blocks}
        </div>`;

    setTimeout(() => {
        // Still showing *this* skeleton? Then the load is stuck/slow.
        if (!target.querySelector(`[data-loading-token="${token}"]`)) return;
        target.innerHTML = `
            <div class="empty-state loading-timeout" role="alert">
                <div class="empty-icon">🐢</div>
                <h3>This is taking longer than usual</h3>
                <p>Your connection may be slow. Nothing is lost — try again.</p>
                ${onRetry ? `<button type="button" class="btn btn-primary loading-retry">Try again</button>` : ""}
            </div>`;
        target.querySelector(".loading-retry")?.addEventListener("click", () => onRetry());
    }, timeoutMs);
}

function esc(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}
