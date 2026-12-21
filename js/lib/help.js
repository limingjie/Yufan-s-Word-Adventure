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
