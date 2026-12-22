import { getCurrentProfile, isAuthenticated, getUserRole, onAuthStateChanged, logout } from './auth.js';
import { AUTH_LINK_TYPE } from './supabase.js';
import { showEarnHelp } from './lib/help.js';
import { showLoading } from './lib/loading.js';

let currentRoute = null;

const LEARNER_ROUTES = new Set([
    '/learner/home', '/learner/add-word', '/learner/words',
    '/learner/review', '/learner/quiz', '/learner/curve-drill', '/learner/garden', '/learner/library',
    '/learner/tiny-lander', '/learner/achievements', '/learner/leaderboard', '/learner/settings',
]);

const PARENT_ROUTES = new Set(['/parent/dashboard', '/parent/words', '/parent/activity', '/parent/leaderboard', '/parent/settings']);

// Thunks so bundler-free dynamic import with static strings works in all browsers
const ROUTES = {
    '/login':                () => import('../pages/login.js'),
    '/learner/home':         () => import('../pages/learner-home.js'),
    '/learner/add-word':     () => import('../pages/word-list.js'),
    '/learner/words':        () => import('../pages/word-list.js'),
    '/learner/review':       () => import('../pages/review.js'),
    '/learner/quiz':         () => import('../pages/quiz.js'),
    '/learner/curve-drill':  () => import('../pages/curve-drill.js?v=drill1'), // cache-bust: stray runReview() removed
    '/learner/garden':       () => import('../pages/garden.js'),
    '/learner/library':      () => import('../pages/library.js'),
    '/learner/tiny-lander':  () => import('../pages/tiny-lander.js'),
    '/learner/achievements': () => import('../pages/achievements.js'),
    '/learner/leaderboard':  () => import('../pages/leaderboard.js'),
    '/learner/settings':     () => import('../pages/settings.js'),
    '/parent/dashboard':     () => import('../pages/parent-dashboard.js'),
    '/parent/words':         () => import('../pages/parent-words.js'),
    '/parent/activity':      () => import('../pages/parent-activity.js'),
    '/parent/leaderboard': () => import('../pages/leaderboard.js'),
    '/parent/settings':      () => import('../pages/settings.js'),
};

// ============================================================================
// Routing helpers
// ============================================================================

function routeFromHash() {
    const h = globalThis.location.hash;
    // Supabase auth links land tokens in the hash fragment
    // (#access_token=…&type=recovery) — that is not a route.
    if (!h || h === '#' || h.includes('access_token=') || h.includes('type=recovery') || h.includes('type=invite'))
        return null;
    return h.slice(1);
}

async function settingsRoute() {
    const role = await getUserRole();
    return role === 'parent' ? '/parent/settings' : '/learner/settings';
}

function go(path) {
    globalThis.location.hash = '#' + path;
}

async function defaultRoute() {
    const role = await getUserRole();
    return role === 'parent' ? '/parent/dashboard' : '/learner/home';
}

// Returns a redirect path if the route is forbidden, null if allowed
async function authGuard(route) {
    const authenticated = await isAuthenticated();

    if (route === '/login') {
        return authenticated ? await defaultRoute() : null;
    }

    if (!authenticated) return '/login';

    const role = await getUserRole();
    if (LEARNER_ROUTES.has(route) && role !== 'learner') return await defaultRoute();
    if (PARENT_ROUTES.has(route) && role !== 'parent')   return await defaultRoute();
    // Dynamic read-only Visit Garden: /learner/garden/visit/:id (learners),
    // /parent/garden/visit/:id (parent can view every learner's garden).
    if (route.startsWith('/learner/garden/visit/') && role !== 'learner') return await defaultRoute();
    if (route.startsWith('/parent/garden/visit/') && role !== 'parent')   return await defaultRoute();

    return null;
}

// ============================================================================
// Page renderer
// ============================================================================

async function renderPage(route) {
    const content = document.getElementById('content');
    const navbar  = document.getElementById('navbar');

    if (!route) route = await defaultRoute();

    const redirect = await authGuard(route);
    if (redirect) { go(redirect); return; }

    currentRoute = route;
    document.body.classList.toggle('login-page', route === '/login');
    document.body.classList.toggle('garden-page',
        route === '/learner/garden' || route.includes('/garden/visit/'));
    document.body.classList.toggle('tiny-lander-page', route === '/learner/tiny-lander');

    try {
        if (route === '/login') {
            navbar.innerHTML = '';
        } else {
            renderNavbar(await getCurrentProfile());
        }

        // Dynamic segment: read-only Visit Garden (visibility enforced in
        // the page + RLS; gardens are private unless garden_public is on).
        const visitMatch = route.match(/^\/(?:learner|parent)\/garden\/visit\/(.+)$/);
        if (visitMatch) {
            const { render } = await import('../pages/garden.js');
            await render(content, decodeURIComponent(visitMatch[1]));
            return;
        }

        // Dynamic segment: /learner/compare/:id
        if (route.startsWith('/learner/compare/')) {
            const otherId = route.split('/')[3];
            const { render } = await import('../pages/compare.js');
            await render(content, otherId);
            return;
        }

        const MAIN_LOADING = {
            '/learner/home': 'Loading your missions…', '/learner/words': 'Loading your words…',
            '/learner/add-word': 'Loading your words…', '/learner/library': 'Loading the library…',
            '/learner/leaderboard': 'Loading everyone’s progress…', '/parent/leaderboard': 'Loading everyone’s progress…',
            '/learner/garden': 'Growing your garden…', '/parent/dashboard': 'Loading dashboard…',
        };
        if (MAIN_LOADING[route]) {
            showLoading(content, { label: MAIN_LOADING[route],
                variant: route === '/learner/garden' ? 'garden' : 'cards',
                onRetry: () => renderPage(route) });
        }
        const loader = ROUTES[route];
        if (loader) {
            const { render } = await loader();
            await render(content);
        } else {
            go(await defaultRoute());
        }
    } catch (err) {
        console.error('Page error:', err);
        content.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">⚠️</div>
                <h3>Something went wrong</h3>
                <p>${err.message}</p>
                <a href="#/learner/home" class="btn btn-primary" style="margin-top:1rem">Go Home</a>
            </div>`;
    }
}

// ============================================================================
// Navbar
// ============================================================================

function renderNavbar(profile) {
    const navbar = document.getElementById('navbar');
    if (!profile) return;

    // Review and Awards have no nav tab on purpose: reviews are reached from the
    // Home missions / Garden, and Awards from the Home medal chip / avatar menu.
    // Library earned a tab (2026-12-20, Mingjie): 57 packs crowded Home.
    const links = profile.role === 'parent'
        ? [{ href: '/parent/dashboard', label: 'Dashboard' }, { href: '/parent/words', label: 'Word Lists' }, { href: '/parent/activity', label: 'Activity' }, { href: '/parent/leaderboard', label: 'Leaderboard' }]
        : [
            { href: '/learner/home',        label: 'Home' },
            { href: '/learner/words',       label: 'My Words' },
            { href: '/learner/library',     label: '📚 Library' },
            { href: '/learner/garden',      label: 'Garden' },
            { href: '/learner/leaderboard', label: 'Leaderboard' },
          ];

    const settingsHref = profile.role === 'parent' ? '/parent/settings' : '/learner/settings';
    const navLinks = links.map(l =>
        `<a href="#${l.href}" class="nav-link${currentRoute === l.href ? ' active' : ''}">${l.label}</a>`
    ).join('');

    const initial = (profile.display_name || '?')[0].toUpperCase();
    const avatarFace = profile.avatar_emoji || initial;
    const color   = profile.avatar_color || '#007BFF';
    const home    = profile.role === 'parent' ? '/parent/dashboard' : '/learner/home';

    const roleLabel = profile.role === 'parent' ? 'Parent' : 'Learner';
    navbar.innerHTML = `
        <div class="navbar-container">
            <div class="navbar-brand">
                <a href="#${home}" class="brand-logo" aria-label="Word Adventure home">
                    <img src="assets/logo-word-adventure.svg" alt="Word Adventure" />
                </a>
            </div>
            <button class="nav-toggle" id="navToggle" aria-label="Toggle menu">☰</button>
            <nav class="navbar-menu" id="navMenu">${navLinks}</nav>
            <div class="navbar-user">
                <div class="avatar-menu-wrap">
                    <button class="navbar-profile avatar-menu-btn" id="avatarMenuBtn" aria-haspopup="menu" aria-expanded="false" aria-label="Profile menu for ${profile.display_name}">
                        <span class="avatar${profile.avatar_emoji ? ' avatar-emoji' : ''}" style="background:${color};width:34px;height:34px;font-size:0.9rem">${avatarFace}</span>
                        <span class="username">${profile.display_name}</span>
                        <span class="avatar-caret" aria-hidden="true">▾</span>
                    </button>
                    <div class="avatar-menu" id="avatarMenu" role="menu" hidden>
                        <div class="avatar-menu-head">
                            <span class="avatar${profile.avatar_emoji ? ' avatar-emoji' : ''}" style="background:${color};width:40px;height:40px;font-size:1rem">${avatarFace}</span>
                            <span><strong>${profile.display_name}</strong><small>${roleLabel}</small></span>
                        </div>
                        <a role="menuitem" href="#${settingsHref}" data-section="profileCard">👤 Profile</a>
                        ${profile.role === 'learner' ? '<a role="menuitem" href="#/learner/achievements">🏅 Awards</a>' : ''}
                        <a role="menuitem" href="#${settingsHref}" data-section="">⚙️ Settings</a>
                        <a role="menuitem" href="#${settingsHref}" data-section="privacyCard">🔒 Privacy</a>
                        <a role="menuitem" href="#${settingsHref}" data-section="pronCard">🔊 Pronunciation</a>
                        <a role="menuitem" href="#${settingsHref}" data-section="soundCard">🎵 Sound</a>
                        <button role="menuitem" type="button" id="menuHelpBtn">❓ Help</button>
                        <button role="menuitem" type="button" id="logoutBtn" class="avatar-menu-logout">Logout</button>
                    </div>
                </div>
            </div>
        </div>`;

    const menu = document.getElementById('avatarMenu');
    const menuBtn = document.getElementById('avatarMenuBtn');
    const closeMenu = () => { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); };
    menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = menu.hidden;
        menu.hidden = !open;
        menuBtn.setAttribute('aria-expanded', String(open));
    });
    menu.addEventListener('click', (e) => {
        const link = e.target.closest('a[data-section]');
        if (link?.dataset.section) {
            try { sessionStorage.setItem('settingsSection', link.dataset.section); } catch {}
        }
        if (e.target.closest('a,button') && !e.target.closest('#logoutBtn')) closeMenu();
    });
    if (!document.body.dataset.avatarMenuBound) {
        document.body.dataset.avatarMenuBound = '1';
        document.addEventListener('click', (e) => {
            const m = document.getElementById('avatarMenu');
            if (m && !m.hidden && !e.target.closest('.avatar-menu-wrap')) {
                m.hidden = true;
                document.getElementById('avatarMenuBtn')?.setAttribute('aria-expanded', 'false');
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const m = document.getElementById('avatarMenu');
            if (m) m.hidden = true;
        });
    }
    document.getElementById('menuHelpBtn').addEventListener('click', () => showEarnHelp({}));
    // Quiet two-step logout: first tap arms, second confirms (shared iPad).
    const logoutBtn = document.getElementById('logoutBtn');
    logoutBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!logoutBtn.dataset.armed) {
            logoutBtn.dataset.armed = '1';
            logoutBtn.textContent = 'Tap again to log out';
            menu.hidden = false;
            setTimeout(() => { delete logoutBtn.dataset.armed; logoutBtn.textContent = 'Logout'; }, 3000);
            return;
        }
        await logout();
        go('/login');
    });

    document.getElementById('navToggle').addEventListener('click', () => {
        document.getElementById('navMenu').classList.toggle('open');
    });
}

// ============================================================================
// Boot
// ============================================================================

document.addEventListener('DOMContentLoaded', async () => {
    onAuthStateChanged(async (event) => {
        if (event === 'SIGNED_OUT') go('/login');
        // Recovery link session established: land on set-password.
        if (event === 'PASSWORD_RECOVERY') go(await settingsRoute());
    });

    // Recovery/invite link landing: session is being established from the
    // hash tokens; go straight to Settings set-password section (the
    // PASSWORD_RECOVERY handler above also covers late session arrival).
    if (AUTH_LINK_TYPE === 'recovery' || AUTH_LINK_TYPE === 'invite') {
        await renderPage(await settingsRoute());
    } else {
        await renderPage(routeFromHash());
    }

    globalThis.addEventListener('hashchange', () => {
        document.getElementById('navMenu')?.classList.remove('open');
        renderPage(routeFromHash());
    });

    // Re-render the navbar when the profile changes (e.g. avatar edited on Home)
    // so the navbar avatar updates immediately without a page reload.
    globalThis.addEventListener('profile-updated', async () => {
        if (currentRoute !== '/login') renderNavbar(await getCurrentProfile());
    });
});
