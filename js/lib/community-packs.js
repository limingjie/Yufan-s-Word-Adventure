// Community word lists — custom packs stored in Supabase
// (custom_word_packs) and shared with every learner by default.
// Local packs from the old localStorage-only My Packs are migrated up
// once (see migrateLocalPacks); after that the database is the source
// of truth and localStorage is only an offline read cache.
import { supabase } from "../supabase.js";
import { normalizeEntries, loadCustomPacks, clearCustomPacks } from "./custom-packs.js";

export const MAX_DB_PACK_WORDS = 2000;
const cacheKey = (userId) => `wordAdventure.communityPacks.cache.v1:${userId || "anonymous"}`;
const migratedKey = (userId) => `wordAdventure.customPacks.migrated.v1:${userId || "anonymous"}`;
const clean = (s, max = 300) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export function rowToPack(row, currentUserId) {
    const { words } = normalizeEntries(row?.words || [], MAX_DB_PACK_WORDS);
    if (!row?.id || !words.length) return null;
    const ownerName = clean(row.owner_name, 60) || "A learner";
    const mine = row.owner_id === currentUserId;
    return {
        id: `db-${row.id}`,
        dbId: row.id,
        icon: clean(row.icon, 8) || "⭐",
        name: clean(row.name, 80) || `${ownerName}'s list`,
        zh: clean(row.subtitle, 40) || "共享词单",
        group: "community",
        level: clean(row.level, 40) || "Custom",
        source: mine
            ? `Your list · ${row.is_shared ? "shared with everyone" : "private"}`
            : `${ownerName}'s list · shared`,
        custom: true,
        community: true,
        mine,
        ownerId: row.owner_id,
        ownerName,
        isShared: row.is_shared !== false,
        words,
    };
}

function packToRow(user, ownerName, fields) {
    return {
        owner_id: user.id,
        owner_name: clean(ownerName, 60) || "A learner",
        name: clean(fields.name, 80) || "My list",
        icon: clean(fields.icon, 8) || "⭐",
        subtitle: clean(fields.zh, 40) || "共享词单",
        level: clean(fields.level, 40) || "Custom",
        words: normalizeEntries(fields.words, MAX_DB_PACK_WORDS).words,
        is_shared: fields.isShared !== false,
        updated_at: new Date().toISOString(),
    };
}

export function cacheCommunityPacks(userId, packs) {
    try { localStorage.setItem(cacheKey(userId), JSON.stringify(packs)); } catch { /* cache only */ }
}
export function loadCachedCommunityPacks(userId) {
    try {
        const list = JSON.parse(localStorage.getItem(cacheKey(userId)) || "[]");
        return Array.isArray(list) ? list.filter((p) => p?.id && p?.words?.length) : [];
    } catch { return []; }
}

/** Fetch shared + own lists. Throws if table missing/offline (caller falls back to cache). */
export async function fetchCommunityPacks(user) {
    const { data, error } = await supabase
        .from("custom_word_packs")
        .select("id,owner_id,owner_name,name,icon,subtitle,level,words,is_shared,created_at,updated_at")
        .order("updated_at", { ascending: false })
        .limit(200);
    if (error) throw error;
    const packs = (data || []).map((r) => rowToPack(r, user?.id)).filter(Boolean);
    // Own lists first, then by owner so "<username>'s list" groups together.
    packs.sort((a, b) => (b.mine - a.mine)
        || a.ownerName.localeCompare(b.ownerName)
        || a.name.localeCompare(b.name));
    cacheCommunityPacks(user?.id, packs);
    return packs;
}

export async function saveCommunityPack(user, ownerName, fields, dbId = null) {
    const row = packToRow(user, ownerName, fields);
    if (!row.words.length) throw new Error("Add at least one English word.");
    const query = dbId
        ? supabase.from("custom_word_packs").update(row).eq("id", dbId)
        : supabase.from("custom_word_packs").insert(row);
    const { data, error } = await query
        .select("id,owner_id,owner_name,name,icon,subtitle,level,words,is_shared,created_at,updated_at")
        .single();
    if (error) throw error;
    return rowToPack(data, user.id);
}

export async function deleteCommunityPack(dbId) {
    const { error } = await supabase.from("custom_word_packs").delete().eq("id", dbId);
    if (error) throw error;
}

export async function setPackShared(dbId, isShared) {
    const { error } = await supabase.from("custom_word_packs")
        .update({ is_shared: !!isShared, updated_at: new Date().toISOString() })
        .eq("id", dbId);
    if (error) throw error;
}

/** Persist lookup-enriched entries back into an owned DB list. */
export async function enrichCommunityPack(pack, enriched) {
    if (!pack?.dbId || !pack.mine) return;
    const byWord = new Map(enriched.map(([w, zh, ex]) => [w.toLowerCase(), [zh, ex]]));
    const words = normalizeEntries(pack.words.map(([w, zh, ex]) => {
        const hit = byWord.get(w.toLowerCase());
        return hit ? [w, zh || hit[0] || "", ex || hit[1] || ""] : [w, zh, ex];
    }), MAX_DB_PACK_WORDS).words;
    const { error } = await supabase.from("custom_word_packs")
        .update({ words, updated_at: new Date().toISOString() }).eq("id", pack.dbId);
    if (error) throw error;
}

export function localPacksPendingMigration(userId) {
    try {
        if (localStorage.getItem(migratedKey(userId))) return [];
    } catch { return []; }
    return loadCustomPacks(userId);
}

/** Upload every local pack to the DB as a shared list, then clear local copies. */
export async function migrateLocalPacks(user, ownerName) {
    const local = localPacksPendingMigration(user?.id);
    const uploaded = [];
    for (const pack of local) {
        uploaded.push(await saveCommunityPack(user, ownerName, {
            name: pack.name, icon: pack.icon, zh: pack.zh, level: pack.level,
            words: pack.words, isShared: true,
        }));
    }
    try { localStorage.setItem(migratedKey(user?.id), new Date().toISOString()); } catch { /* ignore */ }
    clearCustomPacks(user?.id);
    return uploaded;
}

export function dismissMigration(userId) {
    try { localStorage.setItem(migratedKey(userId), "dismissed"); } catch { /* ignore */ }
}

/* ---- Silent background auto-migration (Mingjie 2026-12-20) ----
 * On login/Home/Library load, without blocking UI:
 *  1. upload localStorage packs to the DB as shared lists;
 *  2. if this account bulk-added words (e.g. a parent added 1,000),
 *     create a shared "<username>'s list" from those account words.
 * Idempotent: dedupe by owner + name + word-list hash against lists
 * already in the DB, plus a local done-marker. Any failure leaves
 * everything untouched and retries on the next refresh. */
const autoKey = (userId) => `wordAdventure.communityPacks.auto.v1:${userId || "anonymous"}`;
let autoInFlight = null;

export function wordListHash(words) {
    const key = words.map(([w]) => String(w).toLowerCase()).sort().join("\n");
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return `${words.length}:${h.toString(16)}`;
}

async function fetchAllWordRows(userId) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("words")
            .select("word,chinese_definition,example_sentence,category,created_at")
            .eq("user_id", userId).is("deleted_at", null)
            .order("created_at", { ascending: true }).order("id", { ascending: true })
            .range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    return rows;
}

/** Detect bulk/custom-category words worth turning into a shared list. */
export function detectBulkWords(rows, builtinCategoryIds = new Set()) {
    const byCategory = new Map();
    const byDay = new Map();
    for (const r of rows) {
        const cat = r.category || "general";
        if (!byCategory.has(cat)) byCategory.set(cat, []);
        byCategory.get(cat).push(r);
        const day = String(r.created_at || "").slice(0, 10);
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push(r);
    }
    // Custom-pack category (custom-…/db-…) with a real list in it.
    for (const [cat, list] of byCategory) {
        if (/^(custom-|db-)/.test(cat) && list.length >= 20) return list;
    }
    // A bulk add: 50+ words on one day outside built-in pack categories
    // (daily learning is ~15/day; a parent importing 1,000 stands out).
    const bulk = [];
    for (const list of byDay.values()) {
        const outside = list.filter((r) => !builtinCategoryIds.has(r.category));
        if (outside.length >= 50) bulk.push(...outside);
    }
    if (bulk.length >= 50) return bulk;
    // Large non-built-in category accumulated over time.
    for (const [cat, list] of byCategory) {
        if (!builtinCategoryIds.has(cat) && cat !== "general" && list.length >= 100) return list;
    }
    return [];
}

export function autoMigrateInBackground(user, ownerName, builtinCategoryIds = new Set(), onDone = null) {
    if (!user?.id) return Promise.resolve(false);
    if (autoInFlight) return autoInFlight;
    autoInFlight = (async () => {
        let changed = false;
        try {
            const existing = await fetchCommunityPacks(user);
            const seen = new Set(existing.filter((p) => p.mine)
                .map((p) => `${p.name.toLowerCase()}|${wordListHash(p.words)}`));
            // 1. Local packs up.
            const local = loadCustomPacks(user.id);
            for (const pack of local) {
                const key = `${pack.name.toLowerCase()}|${wordListHash(pack.words)}`;
                if (!seen.has(key)) {
                    await saveCommunityPack(user, ownerName, {
                        name: pack.name, icon: pack.icon, zh: pack.zh,
                        level: pack.level, words: pack.words, isShared: true,
                    });
                    seen.add(key); changed = true;
                }
            }
            if (local.length) {
                try { localStorage.setItem(migratedKey(user.id), new Date().toISOString()); } catch { /* ignore */ }
                clearCustomPacks(user.id);
            }
            // 2. Bulk account words -> shared "<username>'s list".
            let done = {};
            try { done = JSON.parse(localStorage.getItem(autoKey(user.id)) || "{}"); } catch { done = {}; }
            const rows = await fetchAllWordRows(user.id);
            const bulk = detectBulkWords(rows, builtinCategoryIds);
            if (bulk.length) {
                const words = normalizeEntries(
                    bulk.map((r) => [r.word, r.chinese_definition || "", r.example_sentence || ""]),
                    MAX_DB_PACK_WORDS).words;
                const name = `${ownerName}'s list`;
                const hash = wordListHash(words);
                const key = `${name.toLowerCase()}|${hash}`;
                if (done.bulkHash !== hash && !seen.has(key)) {
                    await saveCommunityPack(user, ownerName, {
                        name, icon: "📝", zh: "共享词单", level: "Custom",
                        words, isShared: true,
                    });
                    changed = true;
                }
                if (done.bulkHash !== hash) {
                    done.bulkHash = hash;
                    try { localStorage.setItem(autoKey(user.id), JSON.stringify(done)); } catch { /* ignore */ }
                }
            }
            if (changed && onDone) { try { onDone(); } catch { /* toast only */ } }
            return changed;
        } catch {
            return false; // silent: retry next refresh
        } finally {
            autoInFlight = null;
        }
    })();
    return autoInFlight;
}
