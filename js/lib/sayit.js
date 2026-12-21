// sayit.js — Say-it trial: optional mic pronunciation evaluation.
// Bonus practice only: never fails a mission, always skippable.
// Web Speech Recognition where available; otherwise record/playback self-check.
// Privacy: recognition may send audio to the browser vendor's speech service;
// nothing is stored by this app. Learner/parent can disable in Settings.
import { getPronAccent } from "./prefs.js";

const ENABLED_KEY = "sayItTrial";
export function sayItEnabled() {
    try { return localStorage.getItem(ENABLED_KEY) !== "off"; } catch { return true; }
}
export function setSayItEnabled(on) {
    try { localStorage.setItem(ENABLED_KEY, on ? "on" : "off"); } catch {}
    return !!on;
}

export function normalizeSpeech(s) {
    return String(s || "").toLowerCase()
        .replace(/[’']/g, "")
        .replace(/[^a-z0-9\s-]/g, " ")
        .replace(/\s+/g, " ").trim();
}

function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
                prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = cur;
    }
    return prev[n];
}

const HOMOPHONES = {
    there: ["their", "theyre"], their: ["there"], to: ["too", "two"], too: ["to", "two"],
    right: ["write"], write: ["right"], hear: ["here"], here: ["hear"],
    see: ["sea"], sea: ["see"], by: ["buy", "bye"], new: ["knew"], know: ["no"],
    no: ["know"], for: ["four"], four: ["for"], one: ["won"], won: ["one"],
    week: ["weak"], weak: ["week"], plain: ["plane"], plane: ["plain"],
    weather: ["whether"], whether: ["weather"], than: ["then"], then: ["than"],
    affect: ["effect"], effect: ["affect"], accept: ["except"], except: ["accept"],
    analyse: ["analyze"], analyze: ["analyse"], colour: ["color"], color: ["colour"],
    favourite: ["favorite"], favorite: ["favourite"], centre: ["center"], center: ["centre"],
};

function wordSim(a, b) {
    if (a === b) return 1;
    if ((HOMOPHONES[a] || []).includes(b)) return 0.95;
    const d = lev(a, b);
    return Math.max(0, 1 - d / Math.max(a.length, b.length));
}

/** Score transcript alternatives against target. Returns {score 0-100, heard, tier, message}. */
export function scoreSayIt(target, alternatives) {
    const t = normalizeSpeech(target);
    const tWords = t.split(" ").filter(Boolean);
    let best = { score: 0, heard: "" };
    for (const alt of [].concat(alternatives || [])) {
        const h = normalizeSpeech(alt);
        if (!h) continue;
        const hWords = h.split(" ").filter(Boolean);
        let score;
        if (tWords.length === 1) {
            // Best matching heard word (recognition may add filler words).
            score = Math.max(...hWords.map(w => wordSim(tWords[0], w)), 0);
            if (h === t) score = 1;
        } else {
            // Word alignment: each target word vs best heard word, order-aware bonus.
            const per = tWords.map((tw, i) =>
                Math.max(wordSim(tw, hWords[i] || ""), ...hWords.map(hw => wordSim(tw, hw) * 0.92)));
            score = per.reduce((a, b) => a + b, 0) / per.length;
            const lenRatio = Math.min(hWords.length, tWords.length) / Math.max(hWords.length, tWords.length);
            score *= 0.75 + 0.25 * lenRatio;
        }
        if (score > best.score) best = { score, heard: String(alt).trim() };
    }
    const pct = Math.round(best.score * 100);
    const tier = pct >= 90 ? "great" : pct >= 70 ? "good" : pct >= 45 ? "close" : "try";
    const message = {
        great: "🌟 Great pronunciation!",
        good: "👍 Good — very clear!",
        close: "💪 Close! Listen once more and try again.",
        try: "🌱 Keep practising — slow it down and shadow the voice.",
    }[tier];
    return { score: pct, heard: best.heard, tier, message };
}

export function recognitionSupported() {
    return typeof window !== "undefined" &&
        !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** One recognition attempt. Resolves {transcripts, confidence} or rejects {code}. */
export function recognizeOnce({ timeoutMs = 9000 } = {}) {
    return new Promise((resolve, reject) => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) { reject({ code: "unsupported" }); return; }
        const rec = new SR();
        rec.lang = getPronAccent() === "UK" ? "en-GB" : "en-US";
        rec.interimResults = false;
        rec.maxAlternatives = 5;
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; try { rec.stop(); } catch {} reject({ code: "timeout" }); } }, timeoutMs);
        rec.onresult = (e) => {
            if (done) return; done = true; clearTimeout(timer);
            const alts = [...e.results[0]].map(a => a.transcript);
            resolve({ transcripts: alts, confidence: e.results[0][0]?.confidence ?? null });
        };
        rec.onerror = (e) => {
            if (done) return; done = true; clearTimeout(timer);
            reject({ code: e.error || "error" });
        };
        rec.onend = () => {
            if (!done) { done = true; clearTimeout(timer); reject({ code: "no-speech" }); }
        };
        try { rec.start(); } catch (err) { clearTimeout(timer); reject({ code: "start-failed" }); }
    });
}

/** Record/playback self-check fallback (no recognition, e.g. some iPad Safari). */
export async function recordSelfCheck({ maxMs = 6000 } = {}) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw { code: "unsupported" };
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return new Promise((resolve, reject) => {
        const chunks = [];
        const mr = new MediaRecorder(stream);
        mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        mr.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            resolve(URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || "audio/mp4" })));
        };
        mr.onerror = () => { stream.getTracks().forEach(t => t.stop()); reject({ code: "record-failed" }); };
        mr.start();
        setTimeout(() => { if (mr.state !== "inactive") mr.stop(); }, maxMs);
        recordSelfCheck.stop = () => { if (mr.state !== "inactive") mr.stop(); };
    });
}

const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Mount the trial widget into el. getTarget() returns current target text.
 * onResult(result) optional. Always skippable; renders nothing if disabled.
 */
export function mountSayIt(el, getTarget, { onResult } = {}) {
    if (!el || !sayItEnabled()) { if (el) el.innerHTML = ""; return; }
    const supported = recognitionSupported();
    el.innerHTML = `
        <div class="sayit-trial" style="margin:0.75rem auto;max-width:420px;padding:0.75rem;border:1px dashed #b7d8c9;border-radius:14px;background:#f4fbf7">
            <div style="font-weight:700">🎤 Say-it trial <span style="font-weight:400;color:#666;font-size:0.82rem">optional · bonus only · never fails</span></div>
            <div style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap;margin-top:0.5rem">
                <button type="button" class="btn btn-primary sayit-mic">${supported ? "🎤 Tap & say it" : "🎙️ Record & compare"}</button>
                <button type="button" class="btn btn-secondary sayit-skip">Skip</button>
            </div>
            <div class="sayit-out" role="status" style="min-height:1.4rem;margin-top:0.5rem;font-weight:600"></div>
            <div class="sayit-privacy" style="font-size:0.75rem;color:#888">
                ${supported
                    ? "Audio is processed by your browser's speech service to transcribe it; this app stores no recording. Turn off in Settings → Pronunciation."
                    : "Speech recognition isn't available in this browser, so record yourself and compare. Recording stays on this device and is not stored."}
            </div>
        </div>`;
    const out = el.querySelector(".sayit-out");
    const mic = el.querySelector(".sayit-mic");
    el.querySelector(".sayit-skip").addEventListener("click", () => {
        el.innerHTML = `<p style="color:#888;font-size:0.85rem">🎤 Say-it skipped — no penalty.</p>`;
    });
    let busy = false, recording = false;
    mic.addEventListener("click", async () => {
        if (recording) { recordSelfCheck.stop?.(); return; }
        if (busy) return;
        busy = true;
        const target = getTarget();
        try {
            if (supported) {
                mic.disabled = true; mic.textContent = "🎤 Listening… say it now";
                out.textContent = "";
                const { transcripts } = await recognizeOnce();
                const r = scoreSayIt(target, transcripts);
                out.innerHTML = `${esc(r.message)} <span style="color:#0b7a6e">${r.score}%</span>` +
                    (r.heard ? `<div style="font-weight:400;color:#555;font-size:0.9rem">Heard: “${esc(r.heard)}” · Target: “${esc(target)}”</div>` : "");
                mic.textContent = "🎤 Try again";
                onResult?.(r);
            } else {
                recording = true;
                mic.textContent = "⏹ Stop recording";
                out.textContent = "Recording… say it, then tap Stop.";
                const url = await recordSelfCheck();
                recording = false;
                out.innerHTML = `▶ Hear yourself, then compare with 🔊 Hear it.
                    <div style="margin-top:0.4rem"><audio controls src="${url}" style="max-width:100%"></audio></div>`;
                mic.textContent = "🎙️ Record again";
                onResult?.({ score: null, heard: "", tier: "self-check" });
            }
        } catch (err) {
            recording = false;
            const msg = {
                "not-allowed": "Microphone permission was denied — that's OK, skip or allow it in browser settings.",
                "no-speech": "Didn't hear anything — try again a little louder.",
                timeout: "Listening timed out — try again.",
                unsupported: "Microphone isn't available here — say it out loud and self-check.",
            }[err?.code] || "Microphone didn't work this time — no penalty, try again or skip.";
            out.textContent = msg;
            mic.textContent = supported ? "🎤 Tap & say it" : "🎙️ Record & compare";
        } finally {
            busy = false; mic.disabled = false;
        }
    });
}
