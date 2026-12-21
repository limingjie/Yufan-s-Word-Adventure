import { supabase } from '../js/supabase.js';
import { getCurrentUser, getCurrentProfile, setPassword, patchCurrentProfile } from '../js/auth.js';
import { showOnboarding } from '../js/lib/onboarding.js';
import { getLearnerSettings } from '../js/db.js';
import { getPronAccent, setPronAccent } from '../js/lib/prefs.js';
import { playPronunciation } from '../js/lib/lookup.js';
import { sayItEnabled, setSayItEnabled, recognitionSupported } from '../js/lib/sayit.js';
import { getAudioSettings, updateAudioSettings } from '../js/lib/audio.js';
import { loadClimate, saveClimate } from '../js/lib/sky.js';
import { showEarnHelp } from '../js/lib/help.js';
import { avatarPickerHtml, bindAvatarPicker } from '../js/lib/avatar-picker.js';

const EYE_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l16 16"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-2.7 3.1M6.6 8A16.9 16.9 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.3 3.3-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`;

export async function render(container) {
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div>`;

    const [user, profile] = await Promise.all([getCurrentUser(), getCurrentProfile()]);

    container.innerHTML = `
        <div style="max-width:480px;margin:0 auto">
            <h2 style="margin-bottom:1.5rem">Settings</h2>

            <div class="card" id="profileCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 1rem">👤 Profile</h3>
                <div style="font-size:0.85rem;color:#666;margin-bottom:1rem">${esc(user?.email || '')}</div>

                ${avatarPickerHtml({
                    initial: (profile?.display_name || '?')[0].toUpperCase(),
                    emoji: profile?.avatar_emoji || '',
                    color: profile?.avatar_color || '#007BFF',
                })}

                <div class="form-group" style="margin-top:1rem">
                    <label for="displayName">Display name</label>
                    <input type="text" id="displayName" value="${esc(profile?.display_name || '')}" maxlength="30">
                </div>

                <button id="saveProfileBtn" class="btn btn-primary">Save Profile</button>
                <div id="profileMsg" style="margin-top:0.75rem;font-size:0.9rem;display:none"></div>
            </div>

            <div class="card" id="passwordCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">🔑 Account · Password</h3>
                <div id="passwordPrompt" style="display:none;background:#e8f6ec;border:1px solid #9fd8ae;border-radius:10px;padding:0.7rem 0.9rem;margin-bottom:1rem;font-size:0.92rem">
                    👋 Welcome! Set a password so you can log in with your email next time.
                </div>
                <p style="font-size:0.88rem;color:#666;margin:0 0 1rem">
                    Set or change your password for <strong>${esc(user?.email || '')}</strong>.
                    Use at least 8 characters.
                </p>
                <form id="passwordForm" novalidate>
                    <div class="form-group">
                        <label for="newPassword">New password</label>
                        <div class="password-field">
                            <input type="password" id="newPassword" autocomplete="new-password"
                                   minlength="8" required placeholder="At least 8 characters">
                            <button type="button" class="password-toggle" data-toggle="newPassword"
                                    aria-label="Show password" aria-pressed="false">${EYE_SVG}</button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="confirmPassword">Confirm new password</label>
                        <div class="password-field">
                            <input type="password" id="confirmPassword" autocomplete="new-password"
                                   minlength="8" required placeholder="Type it again">
                            <button type="button" class="password-toggle" data-toggle="confirmPassword"
                                    aria-label="Show password" aria-pressed="false">${EYE_SVG}</button>
                        </div>
                    </div>
                    <button id="savePasswordBtn" type="submit" class="btn btn-primary">Set Password</button>
                    <div id="passwordMsg" role="status" aria-live="polite"
                         style="margin-top:0.75rem;font-size:0.9rem;display:none"></div>
                </form>
            </div>

            <div class="card" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">❓ Help</h3>
                <p style="font-size:0.88rem;color:#666;margin:0 0 1rem">See the welcome cards again — daily goal, topics, garden and squishies.</p>
                <button id="replayTourBtn" class="btn btn-secondary">👋 Replay welcome tour</button>
                <button id="gardenHelpBtn" class="btn btn-secondary" style="margin-left:0.5rem">🌈 How your garden grows</button>
            </div>

            <div class="card" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">Credits</h3>
                <p style="font-size:0.88rem;color:#666;margin:0;line-height:1.6">
                    🔊 Real-voice US/UK recordings come from
                    <a href="https://en.wiktionary.org/" target="_blank" rel="noopener noreferrer">Wiktionary</a> /
                    <a href="https://commons.wikimedia.org/" target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>
                    contributors under Creative Commons licenses (each recording's author &amp; license are
                    shown by its pronunciation chips and on its Commons file page), via the
                    <a href="https://api.opendictionary.dev/" target="_blank" rel="noopener noreferrer">Open Dictionary API</a>.
                    If no recording exists, Google Dictionary audio or your device voice is used.
                    Word data also from Wiktionary (CC BY-SA). Longman (LDOCE) is linked for reference only —
                    its audio is not embedded.
                </p>
            </div>


            <div class="card" id="pronCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">🔊 Pronunciation</h3>
                <p style="font-size:0.88rem;color:#666;margin:0 0 0.75rem">Preferred accent — shown first everywhere, and used by single 🔊 buttons.</p>
                <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
                    <button type="button" class="btn accent-choice" data-accent="US">🇺🇸 US English</button>
                    <button type="button" class="btn accent-choice" data-accent="UK">🇬🇧 UK English</button>
                    <button type="button" id="pronTestBtn" class="btn btn-secondary">▶ Test “schedule”</button>
                </div>
                <label class="setting-row setting-row-divided" style="margin-top:0.75rem">
                    <input type="checkbox" role="switch" class="setting-switch" id="sayItToggle" aria-label="Say-it microphone trial">
                    <span class="setting-row-text">
                        <span class="setting-row-title">🎤 Say-it trial (microphone)</span>
                        <span class="setting-row-desc">Optional pronunciation practice in Review/Quiz. Bonus only, never fails a mission, always skippable.
                        Speech recognition may send audio to your browser's speech service to transcribe it; this app stores no recording.
                        ${'${recognitionSupported() ? "Supported in this browser." : "Not supported in this browser — record/playback self-check is used instead."}'}</span>
                    </span>
                </label>
            </div>

            <div class="card" id="soundCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">🎵 Sound</h3>
                <p style="font-size:0.88rem;color:#666;margin:0 0 0.75rem">Garden music &amp; sounds on this device — same controls as in the garden.</p>
                ${[['musicOn','🎼 Music','musicVol'],['sfxOn','🔔 Sounds','sfxVol'],['ambienceOn','🐦 Ambience',null]].map(([k,label,vol]) => `
                <div class="setting-row setting-row-center">
                    <label class="setting-row-main">
                        <input type="checkbox" role="switch" class="setting-switch audio-toggle" data-key="${k}" aria-label="${label}">
                        <span class="setting-row-title">${label}</span>
                    </label>
                    ${vol ? `<input type="range" class="audio-vol" data-key="${vol}" min="0" max="100" aria-label="${label} volume">` : ''}
                </div>`).join('')}
            </div>

            <div class="card" id="appearanceCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">🌤️ Appearance · Garden climate</h3>
                <p style="font-size:0.88rem;color:#666;margin:0 0 0.75rem">Sky &amp; weather on this device — same choices as the garden climate button, applied next time you open your garden.</p>
                <div class="form-group"><label for="climateSky">Sky</label>
                    <select id="climateSky"><option value="auto">Auto (local time)</option><option value="day">Day</option><option value="night">Night</option></select></div>
                <div class="form-group"><label for="climateWeather">Weather</label>
                    <select id="climateWeather"><option value="clear">Clear</option><option value="cloudy">Cloudy</option><option value="rain">Rain</option><option value="snow">Snow</option></select></div>
                ${[['candy','🍬 Candy layer'],['catsdogs','🐱🐶 Cats &amp; dogs'],['fireworks','🎆 Holiday fireworks']].map(([k,label]) => `
                <label class="setting-row setting-row-center">
                    <input type="checkbox" role="switch" class="setting-switch climate-toggle" data-key="${k}" aria-label="${label}">
                    <span class="setting-row-title">${label}</span></label>`).join('')}
            </div>

            ${profile?.role === 'learner' ? `
            <div class="card" id="goalsCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">🎯 Daily goals</h3>
                <p id="goalsLine" style="font-size:0.95rem;margin:0">Loading…</p>
                <p style="font-size:0.82rem;color:#666;margin:0.4rem 0 0">Set by parent — ask them to change these.</p>
            </div>` : ''}

            <div class="card" id="privacyCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">🔒 Privacy</h3>
                <label class="setting-row">
                    <input type="checkbox" role="switch" class="setting-switch" id="isPublic" ${profile?.is_public ? 'checked' : ''}
                           aria-label="Show my profile on the leaderboard">
                    <span class="setting-row-text">
                        <span class="setting-row-title">Show my profile on the leaderboard</span>
                        <span class="setting-row-desc">
                            Other learners can see your name and score when this is on.
                        </span>
                    </span>
                </label>
                ${profile?.role === 'learner' ? `
                <label class="setting-row setting-row-divided">
                    <input type="checkbox" role="switch" class="setting-switch" id="gardenPublic" ${profile?.garden_public ? 'checked' : ''}
                           aria-label="Let other learners visit my garden">
                    <span class="setting-row-text">
                        <span class="setting-row-title">🏡 Let other learners visit my garden</span>
                        <span class="setting-row-desc">
                            Off by default — your garden is private. When on, other learners can
                            open it read-only from the leaderboard (so leaderboard visibility above
                            must also be on for them to find it): they can look around, tap
                            squishies, and tap plants to see the word and hear pronunciation.
                            They cannot change, buy, or review anything. Parent can always view it.
                        </span>
                    </span>
                </label>` : ''}
                <button id="savePrivacyBtn" class="btn btn-secondary" style="margin-top:1rem">Save Privacy</button>
                <div id="privacyMsg" style="margin-top:0.75rem;font-size:0.9rem;display:none"></div>
            </div>
        </div>`;


    // Pronunciation accent preference (device-local, prefs.js)
    const paintAccent = () => document.querySelectorAll('.accent-choice').forEach((b) => {
        const on = b.dataset.accent === getPronAccent();
        b.classList.toggle('btn-primary', on); b.classList.toggle('btn-secondary', !on);
        b.setAttribute('aria-pressed', String(on));
    });
    paintAccent();
    document.querySelectorAll('.accent-choice').forEach((b) =>
        b.addEventListener('click', () => { setPronAccent(b.dataset.accent); paintAccent(); }));
    const sayItToggle = document.getElementById('sayItToggle'); sayItToggle.checked = sayItEnabled(); sayItToggle.addEventListener('change', () => setSayItEnabled(sayItToggle.checked));
    document.getElementById('pronTestBtn').addEventListener('click', (e) =>
        playPronunciation('schedule', getPronAccent() === 'UK' ? 'en-GB' : 'en-US', null, e.currentTarget));

    // Sound: same storage/controls as garden (audio.js)
    const audio = getAudioSettings();
    document.querySelectorAll('.audio-toggle').forEach((el) => {
        el.checked = !!audio[el.dataset.key];
        el.addEventListener('change', () => updateAudioSettings({ [el.dataset.key]: el.checked }));
    });
    document.querySelectorAll('.audio-vol').forEach((el) => {
        el.value = Math.round((audio[el.dataset.key] ?? 0.5) * 100);
        el.addEventListener('input', () => updateAudioSettings({ [el.dataset.key]: el.value / 100 }));
    });

    // Appearance/climate: same storage as garden climate button (sky.js)
    const climate = loadClimate();
    const skySel = document.getElementById('climateSky');
    const wxSel = document.getElementById('climateWeather');
    skySel.value = climate.sky; wxSel.value = climate.weather;
    const saveClimateFromForm = () => {
        const c = { ...loadClimate(), sky: skySel.value, weather: wxSel.value };
        document.querySelectorAll('.climate-toggle').forEach((el) => { c[el.dataset.key] = el.checked; });
        saveClimate(c);
    };
    skySel.addEventListener('change', saveClimateFromForm);
    wxSel.addEventListener('change', saveClimateFromForm);
    document.querySelectorAll('.climate-toggle').forEach((el) => {
        el.checked = !!climate[el.dataset.key];
        el.addEventListener('change', saveClimateFromForm);
    });

    // Daily goals (read-only for learner)
    if (profile?.role === 'learner') {
        getLearnerSettings().then((g) => {
            const el = document.getElementById('goalsLine');
            if (el && g) el.textContent = `${g.dailyNewWords}+ new · ${g.dailyOlderWords} older · pass ${g.missionPassPct}%`;
        }).catch(() => {});
    }
    document.getElementById('gardenHelpBtn')?.addEventListener('click', () => showEarnHelp({}));

    // Avatar-menu deep link: scroll to requested section once.
    try {
        const section = sessionStorage.getItem('settingsSection');
        if (section) {
            sessionStorage.removeItem('settingsSection');
            document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    } catch {}

    document.getElementById('replayTourBtn').addEventListener('click', async () => {
        const settings = await getLearnerSettings().catch(() => null);
        showOnboarding({ userId: user?.id, name: profile?.display_name, settings });
    });

    const avatarPicker = bindAvatarPicker(document.getElementById('profileCard'), {
        initial: (profile?.display_name || '?')[0].toUpperCase(),
        emoji: profile?.avatar_emoji || '',
        color: profile?.avatar_color || '#007BFF',
    });

    document.getElementById('saveProfileBtn').addEventListener('click', async () => {
        const btn  = document.getElementById('saveProfileBtn');
        const msg  = document.getElementById('profileMsg');
        const name = document.getElementById('displayName').value.trim();
        const { emoji, color } = avatarPicker.getSelection();

        if (!name) { showMsg(msg, 'Name cannot be empty.', 'danger'); return; }

        btn.disabled = true;
        const { error } = await supabase
            .from('profiles')
            .update({ display_name: name, avatar_emoji: emoji || null, avatar_color: color, updated_at: new Date().toISOString() })
            .eq('id', user.id);

        btn.disabled = false;
        if (!error) {
            patchCurrentProfile({ display_name: name, avatar_emoji: emoji || null, avatar_color: color });
            globalThis.dispatchEvent(new Event('profile-updated'));
        }
        showMsg(msg, error ? `Error: ${error.message}` : 'Profile saved!', error ? 'danger' : 'success');
    });

    // Recovery/invite landing: banner + focus the password section.
    let promptType = null;
    try { promptType = sessionStorage.getItem('setPasswordPrompt'); } catch {}
    if (promptType) {
        document.getElementById('passwordPrompt').style.display = 'block';
        document.getElementById('passwordCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
        setTimeout(() => document.getElementById('newPassword')?.focus(), 350);
    }

    document.querySelectorAll('[data-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.toggle);
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.innerHTML = show ? EYE_OFF_SVG : EYE_SVG;
            btn.setAttribute('aria-pressed', String(show));
            btn.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} password`);
            input.focus();
        });
    });

    document.getElementById('passwordForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('savePasswordBtn');
        const msg = document.getElementById('passwordMsg');
        const pw = document.getElementById('newPassword').value;
        const confirm = document.getElementById('confirmPassword').value;
        if (pw.length < 8) { showMsg(msg, 'Password must be at least 8 characters.', 'danger', true); return; }
        if (pw !== confirm) { showMsg(msg, 'The two passwords do not match. Please type them again.', 'danger', true); return; }
        btn.disabled = true;
        btn.textContent = 'Setting…';
        const result = await setPassword(pw);
        btn.disabled = false;
        btn.textContent = 'Set Password';
        if (result.success) {
            document.getElementById('newPassword').value = '';
            document.getElementById('confirmPassword').value = '';
            document.getElementById('passwordPrompt').style.display = 'none';
            try { sessionStorage.removeItem('setPasswordPrompt'); } catch {}
            showMsg(msg, '✅ Password set! You can now log in with your email and this password.', 'success', true);
        } else {
            showMsg(msg, result.error, 'danger', true);
        }
    });

    document.getElementById('savePrivacyBtn').addEventListener('click', async () => {
        const btn  = document.getElementById('savePrivacyBtn');
        const msg  = document.getElementById('privacyMsg');
        const pub  = document.getElementById('isPublic').checked;
        const gardenEl = document.getElementById('gardenPublic');
        const gardenPub = gardenEl ? gardenEl.checked : undefined;

        btn.disabled = true;
        const now = new Date().toISOString();
        let { error } = await supabase
            .from('profiles')
            .update(gardenPub === undefined
                ? { is_public: pub, updated_at: now }
                : { is_public: pub, garden_public: gardenPub, updated_at: now })
            .eq('id', user.id);

        let gardenUnavailable = false;
        if (error && gardenPub !== undefined && (error.code === '42703' || error.code === 'PGRST204')) {
            // garden_public column not installed yet (tmp SQL not run):
            // save leaderboard privacy, keep the garden private, say so.
            gardenUnavailable = true;
            ({ error } = await supabase
                .from('profiles')
                .update({ is_public: pub, updated_at: now })
                .eq('id', user.id));
            if (!error && gardenEl) gardenEl.checked = false;
        }

        btn.disabled = false;
        if (!error) {
            patchCurrentProfile(gardenUnavailable || gardenPub === undefined
                ? { is_public: pub }
                : { is_public: pub, garden_public: gardenPub });
        }
        showMsg(msg, error
            ? `Error: ${error.message}`
            : gardenUnavailable
                ? 'Privacy saved. Garden visiting is not available yet — your garden stays private until the update is applied.'
                : 'Privacy setting saved!',
            error ? 'danger' : 'success');
    });
}

function showMsg(el, text, type, keep = false) {
    el.textContent = text;
    el.style.color = type === 'success' ? '#155724' : '#721c24';
    el.style.display = 'block';
    if (!keep) setTimeout(() => { el.style.display = 'none'; }, 3000);
}

function esc(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
