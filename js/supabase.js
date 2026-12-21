/**
 * Supabase Client Initialization
 * Initializes and exports the Supabase client instance
 */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

// Capture recovery/invite/magic-link landings BEFORE createClient parses
// (and clears) the auth tokens from the URL hash — the hash is also our
// router, so app.js needs to know this was an auth link, not a route.
export const AUTH_LINK_TYPE = (() => {
    try {
        const params = new URLSearchParams(globalThis.location.hash.slice(1));
        const type = params.get("type");
        if (type === "recovery" || type === "invite") {
            sessionStorage.setItem("setPasswordPrompt", type);
            return type;
        }
        return type; // e.g. "magiclink" / "signup" — normal login flow
    } catch {
        return null;
    }
})();

// Initialize Supabase client
const { createClient } = window.supabase;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/**
 * Verify connection to Supabase
 */
export async function verifyConnection() {
    try {
        const { data, error } = await supabase.from("profiles").select("count", { count: "exact" }).limit(1);

        if (error) throw error;
        console.log("✅ Connected to Supabase");
        return true;
    } catch (err) {
        console.error("❌ Supabase connection failed:", err.message);
        return false;
    }
}
