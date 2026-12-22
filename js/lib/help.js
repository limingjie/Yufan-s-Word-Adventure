// help.js — friendly visual "How your garden grows" cards (home & garden).
export const coinIcon = (cls = "") => `<span class="gold-coin ${cls}" aria-hidden="true"></span>`;

export function showEarnHelp(opts = {}) {
    const { sun = null, rank = null } = opts?.sun != null ? opts : {};
    const progress = rank?.next && sun != null
        ? Math.min(100, Math.round(((sun - rank.minSun) / (rank.next.minSun - rank.minSun)) * 100)) : null;
    const rankHtml = rank ? `
        <div class="help-rank">${rank.emoji} <b>${rank.name}</b> · ☀️ ${Number(sun).toLocaleString()}
        ${rank.next ? `<div class="help-bar"><span style="width:${progress}%"></span></div>
        <small>${(rank.next.minSun - sun).toLocaleString()} ☀️ to ${rank.next.emoji} ${rank.next.name}</small>`
        : `<div><small>🏆 Top rank — amazing!</small></div>`}</div>` : "";
    const card = (icon, title, body, cls) => `
        <section class="help-tile ${cls}"><div class="help-tile-icon">${icon}</div>
        <div><h4>${title}</h4>${body}</div></section>`;
    const el = document.createElement('div');
    el.className = 'celebrate-overlay show help-overlay';
    el.innerHTML = `
        <div class="celebrate-card help-card" role="dialog" aria-label="How your garden grows">
            <div class="help-title">🌈 How Your Garden Grows</div>
            ${card("🌱", "Grow", `<p>Add a word → a plant sprouts.<br>Review → you water it 💧<br>Droopy plant? It's thirsty — review it!</p>`, "help-green")}
            ${card("☀️", "Sunlight & Rank", `${rankHtml}<p>Add <b>+1</b> · Review <b>+2</b> · Correct <b>+3</b><br>⭐ Bonus words past your daily target: <b>+2 extra</b> each, first correct <b>+1 extra</b>!<br>Sunlight is never spent — it raises your rank!</p>`, "help-sun")}
            ${card(coinIcon("gold-coin-lg"), "Coins", `<p>Add <b>+1</b> · Answer <b>+1</b> · Correct <b>+1</b> more · Badge <b>+5</b><br>⭐ Bonus words past your daily target earn <b>+2 extra</b> coins each!<br>Spend coins in the 🛒 Garden Shop.</p>`, "help-gold")}
            ${card("🏡", "Garden Tips", `<p>✋ <b>Arrange</b>: drag &amp; ↻ rotate buildings.<br>🧸 Tap squishies — they bounce!<br>🌤️ Try candy rain &amp; cats &amp; dogs.<br>🎄 Holiday decor grows with your garden.</p>`, "help-pink")}
            ${card("🔊", "Pronunciation", `<p>Tap <b>US / UK</b> chips anywhere to hear a word.<br>Real-voice recordings from <b>Wiktionary / Wikimedia Commons</b> (CC-licensed, credit shown by the chips); device voice is the fallback.</p>`, "help-blue")}
            ${card("🎮", "Tiny Lander", `<p>Pass today's missions to unlock<br><b>10 minutes</b> of landing practice 🚀</p>`, "help-blue")}
            <button class="btn btn-primary celebrate-ok" type="button">Got it! 🌱</button>
        </div>`;
    document.body.appendChild(el);
    const close = () => el.remove();
    el.addEventListener('click', e => { if (e.target === el) close(); });
    el.querySelector('.celebrate-ok').addEventListener('click', close);
    el.querySelector('.celebrate-ok').focus();
}

// ── In-context help: short visual cards per garden surface ──────────────────
// showContextHelp("garden" | "shop" | "arrange", { onEarnHelp }) — the
// garden card can hand off to the full earn/rank help above.
const CONTEXT_HELP = {
    garden: {
        title: "🌻 Your Garden",
        cards: [
            ["🧭", "Look around", "<p>Drag to orbit · pinch or scroll to zoom.<br>The pad (bottom right) pans, zooms, recentres ⌖ and fits ⛶ the whole garden.</p>", "help-green"],
            ["🌱", "Tap a plant", "<p>See its word, meaning and 🔊 pronunciation.<br>Droopy = thirsty 💧 — tap it and water it by remembering!</p>", "help-blue"],
            ["🧸", "Tap a squishy", "<p>Squishies bounce when tapped — hold for a longer squish 💗</p>", "help-pink"],
            ["🛒", "Shop & Arrange", "<p><b>🛒 Shop</b> buys roads, buildings, animals and squishies with coins.<br><b>✋ Arrange</b> moves things around — with ↩ Undo if you change your mind.</p>", "help-gold"],
            ["🌤️", "Sky & sound", "<p>The sky button changes weather, candy rain 🍬, cats &amp; dogs 🐱🐶 and holiday decor.<br>The ♪ button controls music and sounds.</p>", "help-sun"],
        ],
    },
    shop: {
        title: "🛒 Garden Shop",
        cards: [
            ["🔍", "Find things", "<p>Search by name, or tap a category chip.<br>The pill on each picture is its price in coins.</p>", "help-blue"],
            ["🛣️", "Buy many or buy one", "<p>Roads, rails, fences and other connecting tiles have a <b>− 1 +</b> stepper — buy a whole street at once.<br>Everything else buys <b>one per tap</b>.</p>", "help-green"],
            ["👆", "Place now", "<p>After buying, tap <b>Place now →</b> and then tap a square to put it down. A bulk buy chains through the rest.<br>Or <b>Keep shopping</b> — bought things wait in your Arrange tray.</p>", "help-gold"],
            ["🎨", "Customise after placing", "<p>Squishies are styled in the garden, not the shop: place one, tap it in Arrange, pick its colour and face.</p>", "help-pink"],
            ["🪙", "Need more coins?", "<p>Add words, review and answer quizzes to earn coins. “Need N more” tells you exactly how many.</p>", "help-sun"],
        ],
    },
    arrange: {
        title: "✋ Arrange Mode",
        cards: [
            ["🧺", "Place from the tray", "<p>Drag a tray chip onto a block, or tap <b>Place now</b> in the shop and tap a square.<br>Green highlight = fits · red = try another square.</p>", "help-green"],
            ["✋", "Move things", "<p>Drag any placed item, building, animal or <b>plant</b> to a new block.<br>Drag empty grass to orbit the camera instead.</p>", "help-blue"],
            ["↻", "Rotate, restyle, remove", "<p>Tap an item for its panel: <b>↻ Rotate</b> (or press <b>R</b>), paint / colour / name options, and <b>🗑 Remove</b> (coins refunded).</p>", "help-gold"],
            ["🌱", "Auto-arrange plants", "<p><b>🌱 Auto-arrange plants</b> groups every word plant by kind (tulips with tulips, pines with pines…), low level to high level, staying in the area plants already occupy. Buildings and paths stay put. Preview first — <b>Keep</b> or <b>Cancel</b>, and one Undo takes it all back.</p>", "help-green"],
            ["↩", "Undo & redo", "<p>Moved the wrong thing? <b>↩ Undo</b> takes back your last <b>20</b> arrange steps — moves, places, removes, rotations and restyles. <b>↪ Redo</b> replays them.<br>Keyboard: <b>Ctrl/⌘+Z</b> undo · <b>Ctrl/⌘+Shift+Z</b> redo.</p>", "help-pink"],
            ["✓", "Done", "<p>Tap <b>✓ Done</b> to go back to tapping plants and squishing squishies.</p>", "help-sun"],
        ],
    },
};

export function showContextHelp(topic, opts = {}) {
    const help = CONTEXT_HELP[topic] || CONTEXT_HELP.garden;
    const card = ([icon, title, body, cls]) => `
        <section class="help-tile ${cls}"><div class="help-tile-icon">${icon}</div>
        <div><h4>${title}</h4>${body}</div></section>`;
    const el = document.createElement('div');
    el.className = 'celebrate-overlay show help-overlay';
    el.innerHTML = `
        <div class="celebrate-card help-card" role="dialog" aria-modal="true" aria-label="${help.title}">
            <div class="help-title">${help.title}</div>
            ${help.cards.map(card).join("")}
            ${opts.onEarnHelp ? '<button class="btn btn-secondary celebrate-earn" type="button">☀️ How coins &amp; sunlight work</button>' : ""}
            <button class="btn btn-primary celebrate-ok" type="button">Got it! 🌱</button>
        </div>`;
    document.body.appendChild(el);
    const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    el.addEventListener('click', e => { if (e.target === el) close(); });
    el.querySelector('.celebrate-ok').addEventListener('click', close);
    el.querySelector('.celebrate-earn')?.addEventListener('click', () => { close(); opts.onEarnHelp(); });
    el.querySelector('.celebrate-ok').focus();
}
