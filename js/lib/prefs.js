// prefs.js — device-local user preferences (no DB): pronunciation accent.
// Garden audio/climate keep their own storage in audio.js / sky.js and are
// surfaced in Settings through those modules, so garden controls stay in sync.
const ACCENT_KEY = "pronAccent";
export function getPronAccent() {
    try { return localStorage.getItem(ACCENT_KEY) === "UK" ? "UK" : "US"; } catch { return "US"; }
}
export function setPronAccent(accent) {
    const v = accent === "UK" ? "UK" : "US";
    try { localStorage.setItem(ACCENT_KEY, v); } catch {}
    globalThis.dispatchEvent?.(new CustomEvent("pron-accent-changed", { detail: v }));
    return v;
}
