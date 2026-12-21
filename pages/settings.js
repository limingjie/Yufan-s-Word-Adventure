import { supabase } from '../js/supabase.js';
import { getCurrentUser, getCurrentProfile, setPassword } from '../js/auth.js';
import { showOnboarding } from '../js/lib/onboarding.js';
import { getLearnerSettings } from '../js/db.js';

const EYE_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l16 16"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-2.7 3.1M6.6 8A16.9 16.9 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.3 3.3-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`;

export async function render(container) {
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">⏳</div><p>Loading…</p></div>`;

    const [user, profile] = await Promise.all([getCurrentUser(), getCurrentProfile()]);

    container.innerHTML = `
        <div style="max-width:480px;margin:0 auto">
            <h2 style="margin-bottom:1.5rem">Settings</h2>

            <div class="card" style="margin-bottom:1rem">
                <h3 style="margin:0 0 1rem">Profile</h3>
                <div style="display:flex;align-items:center;gap:1rem;margin-bottom:1.25rem">
                    <div class="avatar" style="background:${profile?.avatar_color || '#007BFF'};width:52px;height:52px;font-size:1.3rem">
                        ${(profile?.display_name || '?')[0].toUpperCase()}
                    </div>
                    <div>
                        <div style="font-weight:600">${esc(profile?.display_name || '')}</div>
                        <div style="font-size:0.85rem;color:#666">${esc(user?.email || '')}</div>
                    </div>
                </div>

                <div class="form-group">
                    <label for="displayName">Display name</label>
                    <input type="text" id="displayName" value="${esc(profile?.display_name || '')}" maxlength="30">
                </div>

                <div class="form-group">
                    <label for="avatarColor">Avatar color</label>
                    <input type="color" id="avatarColor" value="${profile?.avatar_color || '#007BFF'}"
                           style="width:60px;height:44px;padding:2px;cursor:pointer;border-radius:8px">
                </div>

                <button id="saveProfileBtn" class="btn btn-primary">Save Profile</button>
                <div id="profileMsg" style="margin-top:0.75rem;font-size:0.9rem;display:none"></div>
            </div>

            <div class="card" id="passwordCard" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">Password</h3>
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
                <h3 style="margin:0 0 0.75rem">Welcome tour</h3>
                <p style="font-size:0.88rem;color:#666;margin:0 0 1rem">See the welcome cards again — daily goal, topics, garden and squishies.</p>
                <button id="replayTourBtn" class="btn btn-secondary">👋 Replay welcome tour</button>
            </div>

            <div class="card" style="margin-bottom:1rem">
                <h3 style="margin:0 0 0.75rem">Pronunciation &amp; credits</h3>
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

            <div class="card">
                <h3 style="margin:0 0 0.75rem">Privacy</h3>
                <label style="display:flex;align-items:center;gap:0.75rem;cursor:pointer;font-weight:400">
                    <input type="checkbox" id="isPublic" ${profile?.is_public ? 'checked' : ''}
                           style="width:20px;height:20px;cursor:pointer;min-height:20px">
                    <div>
                        <div style="font-weight:500">Show my profile on the leaderboard</div>
                        <div style="font-size:0.8rem;color:#666;margin-top:2px">
                            Other learners can see your name and score when this is on.
                        </div>
                    </div>
                </label>
                <button id="savePrivacyBtn" class="btn btn-secondary" style="margin-top:1rem">Save Privacy</button>
                <div id="privacyMsg" style="margin-top:0.75rem;font-size:0.9rem;display:none"></div>
            </div>
        </div>`;

    document.getElementById('replayTourBtn').addEventListener('click', async () => {
        const settings = await getLearnerSettings().catch(() => null);
        showOnboarding({ userId: user?.id, name: profile?.display_name, settings });
    });

    document.getElementById('saveProfileBtn').addEventListener('click', async () => {
        const btn  = document.getElementById('saveProfileBtn');
        const msg  = document.getElementById('profileMsg');
        const name = document.getElementById('displayName').value.trim();
        const color = document.getElementById('avatarColor').value;

        if (!name) { showMsg(msg, 'Name cannot be empty.', 'danger'); return; }

        btn.disabled = true;
        const { error } = await supabase
            .from('profiles')
            .update({ display_name: name, avatar_color: color, updated_at: new Date().toISOString() })
            .eq('id', user.id);

        btn.disabled = false;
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

        btn.disabled = true;
        const { error } = await supabase
            .from('profiles')
            .update({ is_public: pub, updated_at: new Date().toISOString() })
            .eq('id', user.id);

        btn.disabled = false;
        showMsg(msg, error ? `Error: ${error.message}` : 'Privacy setting saved!', error ? 'danger' : 'success');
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
