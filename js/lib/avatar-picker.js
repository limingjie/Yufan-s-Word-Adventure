/**
 * Shared avatar picker (emoji + background color), embedded inline in
 * Settings → Profile. Storage: profiles.avatar_emoji / avatar_color
 * (see updateAvatar in js/db.js); '' emoji = display-name initial.
 */

// Kid-friendly animal & plant quick-picks (18 — the picker also accepts any
// typed emoji or up to 2 letters). 5 per row → 4 tidy rows with the input +
// initial cells, no scrolling.
export const AVATAR_EMOJIS = [
    "🦊", "🐰", "🐱", "🐶", "🐼", "🐨", "🦁", "🐯", "🐸",
    "🐵", "🦉", "🦄", "🌸", "🌻", "🌷", "🌵", "🍀", "🌳",
];

// Background palette (the picker also accepts any custom color). 9 → 2 rows
// of 5 with the custom-color cell.
export const AVATAR_COLORS = [
    "#007BFF", "#FF6B6B", "#FFA94D", "#FFD43B", "#51CF66",
    "#20C997", "#22B8CF", "#845EF7", "#F783AC",
];

function esc(str) {
    return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Inline picker markup: preview, emoji grid, background-color grid. */
export function avatarPickerHtml({ initial = "?", emoji = "", color = "#007BFF" } = {}) {
    const customStart = emoji && !AVATAR_EMOJIS.includes(emoji) ? emoji : "";
    return `
        <div class="avatar-picker" data-avatar-picker>
            <div class="avatar-preview-row">
                <div class="avatar avatar-preview" data-avatar-preview
                     style="background:${esc(color)}">${esc(emoji || initial)}</div>
                <div class="avatar-picker-hint">Pick an emoji and a background color,
                    or type your own emoji in the dashed box.</div>
            </div>
            <div class="avatar-section-label">Avatar</div>
            <div class="avatar-grid">
                <input type="text" class="cell-box avatar-input" data-avatar-input maxlength="2"
                       inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off"
                       spellcheck="false" value="${esc(customStart)}" aria-label="Type your own emoji">
                <button type="button" class="cell-box emoji-option emoji-initial" data-emoji="">${esc(initial)}</button>
                ${AVATAR_EMOJIS.map((e) => `<button type="button" class="cell-box emoji-option" data-emoji="${e}">${e}</button>`).join("")}
            </div>
            <div class="avatar-section-label">Background color</div>
            <div class="color-grid">
                <label class="cell-box color-input-cell" title="Custom color">
                    <input type="color" data-avatar-color value="${esc(color)}">
                </label>
                ${AVATAR_COLORS.map((c) => `<button type="button" class="cell-box color-swatch" data-color="${c}" style="background:${c}" aria-label="Background ${c}"></button>`).join("")}
            </div>
        </div>`;
}

/**
 * Wire a rendered picker. Returns { getSelection } → { emoji, color }
 * with emoji '' meaning "use the initial". onChange fires on every pick.
 */
export function bindAvatarPicker(root, { initial = "?", emoji = "", color = "#007BFF", onChange } = {}) {
    let selEmoji = emoji || "";
    let selColor = color || "#007BFF";
    const preview = root.querySelector("[data-avatar-preview]");
    const colorInput = root.querySelector("[data-avatar-color]");
    const emojiInput = root.querySelector("[data-avatar-input]");

    function syncPreview() {
        preview.textContent = selEmoji || initial;
        preview.style.background = selColor;
        preview.classList.toggle("avatar-emoji", !!selEmoji);
        const isCustom = !!selEmoji && !AVATAR_EMOJIS.includes(selEmoji);
        emojiInput.classList.toggle("selected", isCustom);
        root.querySelectorAll(".emoji-option")
            .forEach((b) => b.classList.toggle("selected", b.dataset.emoji === selEmoji && !isCustom));
        root.querySelectorAll(".color-swatch")
            .forEach((b) => b.classList.toggle("selected",
                b.dataset.color.toLowerCase() === selColor.toLowerCase()));
        onChange?.({ emoji: selEmoji, color: selColor });
    }
    syncPreview();

    colorInput.addEventListener("input", () => { selColor = colorInput.value; syncPreview(); });
    emojiInput.addEventListener("input", () => { selEmoji = emojiInput.value.trim(); syncPreview(); });
    root.querySelectorAll(".emoji-option").forEach((b) =>
        b.addEventListener("click", () => { selEmoji = b.dataset.emoji; emojiInput.value = ""; syncPreview(); }));
    root.querySelectorAll(".color-swatch").forEach((b) =>
        b.addEventListener("click", () => { selColor = b.dataset.color; colorInput.value = selColor; syncPreview(); }));

    return { getSelection: () => ({ emoji: selEmoji, color: selColor }) };
}
