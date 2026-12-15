// D-031 Phase 1 — accounts, sign-in, follows, preference sync. Auth is optional and
// additive per Vera's spec: every page works signed-out exactly as before; signing in
// only adds follows + synced prefs. No wall, no forced account.
//
// Calls better-auth's REST endpoints directly via fetch() rather than its client SDK —
// the SDK expects ESM/bundler usage (createAuthClient), and this codebase shares global
// scope through classic <script> tags with no build step. Endpoint paths below are
// verified against the installed better-auth 1.6.25 + @better-auth/passkey source
// (grepped for createAuthEndpoint(...) calls), not guessed from docs.
// Public site key (not a secret — safe to commit, pairs with the TURNSTILE_SECRET_KEY
// server secret). Filled in 2026-08-04 per docs/auth-setup-runbook.md step 6.
const AUTH_TURNSTILE_SITE_KEY = '0x4AAAAAAEFqnc_4a6Cujlsq';

const AuthState = {
    status: 'loading', // 'loading' | 'signed-out' | 'signed-in'
    user: null,
    // Set of "sport:entityType:entityId" keys. Local-first (see "Follows" section below) --
    // reassigned from localStorage synchronously right after this object is defined, so it's
    // never actually null by the time any card renders. Declared here just for shape/documentation.
    follows: null,
};

// D-109: resolves once initAuth() has determined the real signed-in/signed-out status.
// Any view that branches on AuthState.status during the initial page-load window (before
// DOMContentLoaded's initAuth() fetch resolves) must await this first -- status starts as
// 'loading', and treating that as "signed-out" is what caused the Dashboard/Account views
// to flash the wrong empty state and auto-open the sign-in sheet for already-signed-in
// users on a cold load straight to #dashboard or #account (ISSUES.md, 2026-08-17).
let _resolveAuthReady;
AuthState.ready = new Promise(function(resolve) { _resolveAuthReady = resolve; });

let _authTurnstileToken = '';
let _authTurnstileWidgetId = null;
let _authTurnstileErrorCode = '';
let _authTurnstileInteractive = false; // Cloudflare is showing a checkbox the visitor must tick
let _authAttempt = 0; // bumped on every sign-in click and sheet open/close, so a stale attempt stops
const AUTH_CHECK_TIMEOUT_MS = 20_000;
const AUTH_CHECK_INTERACTIVE_TIMEOUT_MS = 120_000;
const AUTH_SCRIPT_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

// D-257: only ask the server when a session might exist. The server keeps the readable
// `ss_signed_in` cookie in step with the real (httpOnly) session cookie. A browser that
// has never asked yet probes once, which also picks up sessions from before the hint.
function _authShouldAskServer() {
    if (/(?:^|;\s*)ss_signed_in=1(?:;|$)/.test(document.cookie)) return true;
    try { return !localStorage.getItem('ss_auth_probed'); } catch (_) { return true; }
}

async function _fetchSession() {
    let res = await fetch('/api/auth/get-session', { credentials: 'same-origin' });
    // One retry on a server fault, so a single overloaded request doesn't sign a reader out.
    if (res.status >= 500) res = await fetch('/api/auth/get-session', { credentials: 'same-origin' });
    if (res.ok) { try { localStorage.setItem('ss_auth_probed', '1'); } catch (_) { /* private mode */ } }
    return res;
}

async function initAuth() {
    if (!_authShouldAskServer()) {
        AuthState.status = 'signed-out';
        _renderAuthControl();
        _wireAuthControlEvents();
        if (typeof _resolveAuthReady === 'function') _resolveAuthReady();
        return;
    }
    try {
        const res = await _fetchSession();
        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data && data.user) {
                AuthState.status = 'signed-in';
                AuthState.user = data.user;
            } else {
                AuthState.status = 'signed-out';
            }
        } else {
            AuthState.status = 'signed-out';
        }
    } catch (e) {
        Logger.warn('Auth session check failed — treating as signed-out', e, 'AUTH');
        AuthState.status = 'signed-out';
    }
    _renderAuthControl();
    _wireAuthControlEvents();
    if (typeof _resolveAuthReady === 'function') _resolveAuthReady();
    if (AuthState.status === 'signed-in') {
        _syncPreferencesOnSignIn();
        _syncFollowsOnSignIn();
    }
}

// ---------------------------------------------------------------------------
// Account control (header pill / avatar)
// ---------------------------------------------------------------------------

function _renderAuthControl() {
    const btn = document.getElementById('authControl');
    if (!btn) return;
    btn.hidden = false;

    if (AuthState.status === 'signed-in') {
        const initial = _escHtml((AuthState.user.name || AuthState.user.email || '?').trim().charAt(0).toUpperCase());
        btn.className = 'auth-control auth-control--signed-in';
        btn.innerHTML = `<span class="auth-avatar" aria-hidden="true">${initial}</span>`;
        btn.setAttribute('aria-label', `Account menu — signed in as ${_escHtml(AuthState.user.name || AuthState.user.email)}`);
    } else {
        btn.className = 'auth-control auth-control--signed-out';
        btn.innerHTML = `Sign in`;
        btn.setAttribute('aria-label', 'Sign in');
    }
}

function _wireAuthControlEvents() {
    const btn = document.getElementById('authControl');
    if (!btn || btn._wired) return;
    btn._wired = true;

    btn.addEventListener('click', () => {
        if (AuthState.status === 'signed-in') {
            _toggleAuthMenu();
        } else {
            openAuthSheet();
        }
    });

    document.getElementById('authMenuDashboard')?.addEventListener('click', () => {
        _closeAuthMenu();
        navigateTo('dashboard');
    });
    document.getElementById('authMenuAccount')?.addEventListener('click', () => {
        _closeAuthMenu();
        navigateTo('account');
    });
    document.getElementById('authMenuSignOut')?.addEventListener('click', async () => {
        _closeAuthMenu();
        await signOut();
    });

    document.addEventListener('click', (e) => {
        const menu = document.getElementById('authMenu');
        if (!menu || menu.hidden) return;
        // Mobile/UX audit fix (2026-08-09), confirmed live: .auth-avatar fills 100% of
        // #authControl with zero padding gap, so every click on the avatar has e.target ===
        // the inner span, never the button itself. `e.target !== btn` was therefore true on
        // literally every real click on the avatar, so this "outside click" closer fired in
        // the SAME click that _toggleAuthMenu() had just opened the menu in -- the menu
        // opened and immediately closed within one click, on every device, for every
        // signed-in user. `!btn.contains(e.target)` correctly treats any click inside the
        // button (including its child span) as "on the button," not outside it.
        if (!menu.contains(e.target) && !btn.contains(e.target)) _closeAuthMenu();
    });

    // Signed-out follow-star taps open the sheet then auto-apply the follow on return
    // (Vera's spec: "never lose the user's intent"). Delegated once here rather than
    // per-card, since follow stars render across many card templates.
    //
    // Capture phase, not bubble — stars render INSIDE whole-card click-to-navigate
    // elements (team/player cards bind their own click listener directly on the card
    // for "click anywhere to open detail"). A bubble-phase document listener would fire
    // after the card's own listener already ran, so stopPropagation() here would be too
    // late. Capture fires top-down before the card ever sees the event.
    document.addEventListener('click', (e) => {
        const star = e.target.closest?.('.auth-follow-star');
        if (!star) return;
        e.stopPropagation();
        e.preventDefault();
        _handleFollowStarClick(star);
    }, true);
}

function _toggleAuthMenu() {
    const menu = document.getElementById('authMenu');
    const btn = document.getElementById('authControl');
    if (!menu || !btn) return;
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    btn.setAttribute('aria-expanded', String(willOpen));
}

function _closeAuthMenu() {
    const menu = document.getElementById('authMenu');
    const btn = document.getElementById('authControl');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
}

// ---------------------------------------------------------------------------
// Sign-in sheet — modal on desktop, bottom-sheet on mobile (CSS only, same DOM)
// ---------------------------------------------------------------------------

let _authSheetReturnFocus = null;
let _authSheetPendingIntent = null; // { type: 'follow', sport, entityType, entityId } — replayed after sign-in

function openAuthSheet(intent) {
    const sheet = _revealAuthSheet(intent);
    if (!sheet) return;
    _renderAuthSheetChoices();
    const firstBtn = sheet.querySelector('.auth-method-btn');
    if (firstBtn) firstBtn.focus();
}

function _revealAuthSheet(intent) {
    _authSheetPendingIntent = intent || null;
    const sheet = document.getElementById('authSheet');
    if (!sheet) return null;
    _authAttempt++;
    _authSheetReturnFocus = document.activeElement;
    sheet.hidden = false;
    document.body.classList.add('auth-sheet-open');
    _wireAuthSheetChrome();
    return sheet;
}

function closeAuthSheet() {
    const sheet = document.getElementById('authSheet');
    if (!sheet) return;
    _authAttempt++;
    sheet.hidden = true;
    document.body.classList.remove('auth-sheet-open');
    if (_authSheetReturnFocus && typeof _authSheetReturnFocus.focus === 'function') {
        _authSheetReturnFocus.focus();
    }
    _authSheetReturnFocus = null;
}

function _wireAuthSheetChrome() {
    const sheet = document.getElementById('authSheet');
    if (!sheet || sheet._chromeWired) return;
    sheet._chromeWired = true;

    document.getElementById('authSheetClose')?.addEventListener('click', closeAuthSheet);
    document.getElementById('authSheetBackdrop')?.addEventListener('click', closeAuthSheet);

    document.addEventListener('keydown', (e) => {
        if (sheet.hidden) return;
        if (e.key === 'Escape') { closeAuthSheet(); return; }
        // The Cloudflare checkbox sits in a closed shadow root the trap can't see, so
        // trapping would make it unreachable by keyboard.
        if (e.key === 'Tab' && !_authTurnstileInteractive) _trapFocus(e, sheet);
    });
}

function _trapFocus(e, container) {
    const focusable = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
    }
}

// D-061: one honest line of context in the sheet's initial choices state --
// not a nag banner, not shown in any other sheet state (signing-in/sent/error).
// Reuses .auth-sheet-note (css/auth.css) as-is, no new class. Dynamic when the
// visitor already has local follows (concrete, not hypothetical); generic
// honest fallback otherwise. AuthState.follows is populated synchronously at
// script load (_loadLocalFollows()), so this is safe to read here with no fetch.
function _authBenefitCopy() {
    const n = (AuthState.follows && AuthState.follows.size) || 0;
    if (n > 0) {
        return `Sign in to sync your ${n} follow${n === 1 ? '' : 's'} across devices — everything already works signed out.`;
    }
    return `An account only adds cross-device sync for your follows — everything here works fully signed out.`;
}

function _renderAuthSheetChoices() {
    const body = document.getElementById('authSheetBody');
    const title = document.getElementById('authSheetTitle');
    if (!body) return;
    if (title) title.textContent = 'Sign in';

    body.innerHTML = `
        <p class="auth-sheet-note">${_escHtml(_authBenefitCopy())}</p>
        <button class="auth-method-btn" id="authBtnPasskey">
            <span class="auth-method-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M6 21v-2a4 4 0 014-4h4a4 4 0 014 4v2"/></svg>
            </span>
            Use a passkey
        </button>
        <button class="auth-method-btn" id="authBtnGoogle">
            <span class="auth-method-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
            </span>
            Continue with Google
        </button>
        <div class="auth-magic-link-row">
            <input type="email" class="auth-email-input" id="authEmailInput" placeholder="you@example.com" autocomplete="email" aria-label="Email address">
            <button class="auth-method-btn auth-method-btn--secondary" id="authBtnMagicLink">Email me a link</button>
        </div>
        <p class="auth-sheet-note" id="authSheetError" role="alert" hidden></p>
    `;

    document.getElementById('authBtnPasskey')?.addEventListener('click', () => signInWithPasskey());
    document.getElementById('authBtnGoogle')?.addEventListener('click', () => signInWithGoogle());
    document.getElementById('authBtnMagicLink')?.addEventListener('click', () => {
        const email = document.getElementById('authEmailInput')?.value?.trim();
        if (email) signInWithMagicLink(email);
    });

    _renderTurnstileWidget();
}

// Turnstile tokens work once, so every render of the choices starts a fresh check. The
// container lives in index.html outside #authSheetBody: the check has to survive the
// body being replaced by "Signing in…". If the script hasn't loaded yet this no-ops and
// _takeTurnstileToken() renders the widget once it has.
function _renderTurnstileWidget() {
    const container = document.getElementById('authTurnstileContainer');
    if (!container || !AUTH_TURNSTILE_SITE_KEY || typeof window.turnstile === 'undefined') return;
    _authTurnstileToken = '';
    _authTurnstileErrorCode = '';
    _authTurnstileInteractive = false;
    if (_authTurnstileWidgetId !== null) {
        window.turnstile.reset(_authTurnstileWidgetId);
        return;
    }
    _authTurnstileWidgetId = window.turnstile.render(container, {
        sitekey: AUTH_TURNSTILE_SITE_KEY,
        appearance: 'interaction-only', // only visible if Cloudflare needs an explicit challenge
        callback: (token) => { _authTurnstileToken = token; _authTurnstileInteractive = false; },
        'expired-callback': () => { _authTurnstileToken = ''; },
        'before-interactive-callback': () => { _authTurnstileInteractive = true; },
        'after-interactive-callback': () => { _authTurnstileInteractive = false; },
        // Turnstile retries by itself, so one error isn't final; the code is kept for the
        // message shown if the check never passes.
        'error-callback': (code) => {
            _authTurnstileErrorCode = String(code || '');
            Logger.warn('Turnstile check error', _authTurnstileErrorCode, 'AUTH');
            return true;
        },
    });
}

// An error whose message is written for the visitor.
function _authError(userMessage) {
    const err = new Error(userMessage);
    err.userMessage = userMessage;
    return err;
}

function _authFailureMessage(e, fallback) {
    if (e?.userMessage) return e.userMessage;
    if (e instanceof TypeError) return "Couldn't reach SportStrata. Check your connection and try again.";
    return fallback;
}

async function _authResponseError(res, fallback) {
    if (res.status === 429) return _authError('Too many sign-in attempts. Wait a minute, then try again.');
    if (res.status >= 500) return _authError('Sign-in is having a problem on our end. Try again in a few minutes.');
    const data = await res.json().catch(() => null);
    if (data?.code === 'SESSION_NOT_FRESH') {
        return _authError('For your security, adding a passkey needs a sign-in from the last 24 hours. Sign out, sign back in, then try again.');
    }
    if (/turnstile/i.test(data?.message || '')) return _authError("The security check didn't go through. Try again.");
    return _authError(fallback);
}

// Waits for the Turnstile token and spends it. Clicking before the check finished used to
// send an empty token, which the server always rejects.
async function _takeTurnstileToken(attempt, nextText = 'Signing in…') {
    if (!AUTH_TURNSTILE_SITE_KEY) return '';
    const start = Date.now();
    let prompted = false;
    while (attempt === _authAttempt) {
        if (_authTurnstileToken) {
            const token = _authTurnstileToken;
            _authTurnstileToken = '';
            _setAuthLoadingText(nextText);
            return token;
        }
        const waited = Date.now() - start;
        if (typeof window.turnstile === 'undefined') {
            if (waited > AUTH_SCRIPT_TIMEOUT_MS) {
                throw _authError("The security check couldn't load. Turn off any ad blocker for this site, reload the page and try again.");
            }
        } else if (_authTurnstileWidgetId === null) {
            _renderTurnstileWidget();
        }
        if (_authTurnstileInteractive && !prompted) {
            prompted = true;
            _setAuthLoadingText('Complete the security check below to continue.');
        }
        if (waited > (prompted ? AUTH_CHECK_INTERACTIVE_TIMEOUT_MS : AUTH_CHECK_TIMEOUT_MS)) {
            const code = _authTurnstileErrorCode ? ` (code ${_authTurnstileErrorCode})` : '';
            throw _authError(`The security check didn't finish${code}. Reload the page and try again, or try without a VPN or ad blocker.`);
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw _authError('cancelled'); // never shown: callers drop stale attempts
}

function _setAuthLoadingText(text) {
    const el = document.querySelector('#authSheetBody .auth-sheet-loading');
    if (el) el.textContent = text;
}

function _showAuthSheetState(state, detail) {
    const body = document.getElementById('authSheetBody');
    const title = document.getElementById('authSheetTitle');
    if (!body) return;

    if (state === 'signing-in') {
        if (title) title.textContent = 'Signing in…';
        body.innerHTML = `<div class="auth-sheet-loading" role="status">Checking your browser…</div>`;
    } else if (state === 'magic-link-sent') {
        if (title) title.textContent = 'Check your email';
        body.innerHTML = `<div class="auth-sheet-note auth-sheet-note--info">We sent a sign-in link to <strong>${_escHtml(detail || '')}</strong>. It expires shortly and works once.</div>`;
    } else if (state === 'error') {
        _renderAuthSheetChoices();
        const err = document.getElementById('authSheetError');
        if (err) {
            err.hidden = false;
            err.textContent = detail || "Sign-in didn't go through. Try again, or pick another sign-in option.";
        }
    }
}

// ---------------------------------------------------------------------------
// Sign-in methods
// ---------------------------------------------------------------------------

async function signInWithGoogle() {
    const attempt = ++_authAttempt;
    _showAuthSheetState('signing-in');
    const callbackURL = window.location.origin + window.location.pathname + window.location.search + window.location.hash;
    try {
        const turnstileToken = await _takeTurnstileToken(attempt);
        // POST, not a direct GET navigation — /sign-in/social returns { url, redirect }
        // for the client to navigate to (verified against better-auth's actual route
        // handler); it doesn't redirect on its own.
        const res = await fetch('/api/auth/sign-in/social', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ provider: 'google', callbackURL, turnstileToken }),
        });
        if (!res.ok) throw await _authResponseError(res, 'Could not start Google sign-in — try again.');
        const data = await res.json();
        if (attempt !== _authAttempt) return;
        if (data?.url) {
            window.location.href = data.url;
        } else {
            throw new Error('no_redirect_url');
        }
    } catch (e) {
        if (attempt !== _authAttempt) return;
        Logger.warn('Google sign-in failed', e, 'AUTH');
        _showAuthSheetState('error', _authFailureMessage(e, 'Could not start Google sign-in — try again.'));
    }
}

async function signInWithMagicLink(email) {
    const attempt = ++_authAttempt;
    _showAuthSheetState('signing-in');
    try {
        const turnstileToken = await _takeTurnstileToken(attempt);
        const res = await fetch('/api/auth/sign-in/magic-link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
                email,
                callbackURL: window.location.origin + window.location.pathname,
                turnstileToken,
            }),
        });
        if (!res.ok) throw await _authResponseError(res, 'Could not send the link — check the email and try again.');
        if (attempt !== _authAttempt) return;
        _showAuthSheetState('magic-link-sent', email);
    } catch (e) {
        if (attempt !== _authAttempt) return;
        Logger.warn('Magic-link request failed', e, 'AUTH');
        _showAuthSheetState('error', _authFailureMessage(e, 'Could not send the link — check the email and try again.'));
    }
}

// Passkey AUTHENTICATION (returning user, existing credential). Registration (adding a
// new passkey) requires an existing session by design — WebAuthn credentials bind to an
// identity that must already exist — so it lives in the account page, not here.
//
// Base64url<->ArrayBuffer conversion and the credential JSON shape follow the widely-used
// @simplewebauthn conventions most passkey libraries (better-auth's plugin included)
// build on. Disclosed: this ceremony cannot be exercised in this environment (WebAuthn
// requires a real browser + real authenticator + a real user gesture) — confirm on the
// owner's first live pass per docs/auth-feasibility-spike.md's acceptance checklist.
async function signInWithPasskey() {
    if (!window.PublicKeyCredential) {
        _showAuthSheetState('error', 'Passkeys aren’t supported in this browser — try Google or email instead.');
        return;
    }
    const attempt = ++_authAttempt;
    _showAuthSheetState('signing-in');
    try {
        const token = await _takeTurnstileToken(attempt);
        const optQs = token ? `?turnstileToken=${encodeURIComponent(token)}` : '';
        const optRes = await fetch(`/api/auth/passkey/generate-authenticate-options${optQs}`, { credentials: 'same-origin' });
        if (!optRes.ok) throw await _authResponseError(optRes, 'Could not start passkey sign-in — try again.');
        const options = await optRes.json();
        if (attempt !== _authAttempt) return;

        const publicKey = {
            ...options,
            challenge: _b64urlToBuffer(options.challenge),
            allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: _b64urlToBuffer(c.id) })),
        };

        const credential = await navigator.credentials.get({ publicKey });
        const payload = _credentialToJSON(credential);

        const verifyRes = await fetch('/api/auth/passkey/verify-authentication', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ response: payload }),
        });
        if (!verifyRes.ok) throw await _authResponseError(verifyRes, "That passkey wasn't accepted. Try Google or email instead.");

        await _onSignedIn();
    } catch (e) {
        if (attempt !== _authAttempt) return;
        Logger.warn('Passkey sign-in failed', e, 'AUTH');
        _showAuthSheetState('error', _authFailureMessage(e, 'No passkey found for this site, or the request was cancelled.'));
    }
}

async function _onSignedIn() {
    closeAuthSheet();
    await initAuth();
    if (_authSheetPendingIntent) {
        const intent = _authSheetPendingIntent;
        _authSheetPendingIntent = null;
        if (intent.type === 'follow') await toggleFollow(intent.sport, intent.entityType, intent.entityId, /* forceOn */ true);
        // D-064: replays a just-completed Mock Draft's save once sign-in finishes.
        // _md (fantasy.js) is untouched by opening/closing the sheet -- it's a modal
        // overlay, not a navigation -- so the draft that triggered this is still there.
        else if (intent.type === 'save_draft' && typeof _mdSaveDraft === 'function') await _mdSaveDraft();
        // Generic: re-render a view that showed a signed-out gate (e.g. My Drafts),
        // now that sign-in has completed. Deliberately re-renders rather than just
        // toggling a class, since the gated view's populated state needs a fetch.
        else if (intent.type === 'reload_view' && typeof renderCurrentView === 'function') renderCurrentView(intent.view || AppState.currentView);
        // D-127: replays the game-alerts nudge's sign-in detour once auth completes.
        else if (intent.type === 'push_alert') { try { await enablePushAlerts(); } catch (_) { /* permission denied or unsupported -- silent, same as the nudge button itself */ } }
    }
}

async function signOut() {
    try {
        await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'same-origin' });
    } catch (e) {
        Logger.warn('Sign-out request failed', e, 'AUTH');
    }
    AuthState.status = 'signed-out';
    AuthState.user = null;
    _renderAuthControl();
    if (AppState.currentView === 'account') navigateTo('home');
}

// ---------------------------------------------------------------------------
// WebAuthn JSON <-> binary helpers (standard base64url convention)
// ---------------------------------------------------------------------------

function _b64urlToBuffer(b64url) {
    const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
    const b64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(b64);
    const buf = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
    return buf.buffer;
}

function _bufferToB64url(buf) {
    const bytes = new Uint8Array(buf);
    let str = '';
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function _credentialToJSON(credential) {
    const response = credential.response;
    const base = {
        id: credential.id,
        rawId: _bufferToB64url(credential.rawId),
        type: credential.type,
        clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
    };
    if (response.attestationObject) {
        // Registration response
        base.response = {
            clientDataJSON: _bufferToB64url(response.clientDataJSON),
            attestationObject: _bufferToB64url(response.attestationObject),
            transports: response.getTransports ? response.getTransports() : undefined,
        };
    } else {
        // Authentication response
        base.response = {
            clientDataJSON: _bufferToB64url(response.clientDataJSON),
            authenticatorData: _bufferToB64url(response.authenticatorData),
            signature: _bufferToB64url(response.signature),
            userHandle: response.userHandle ? _bufferToB64url(response.userHandle) : undefined,
        };
    }
    return base;
}

// ---------------------------------------------------------------------------
// Follows — star control, reusable across card templates.
//
// Local-first: following works fully signed-out (localStorage), matching the
// "free, no-login" brand promise -- an account only adds cross-device sync.
// This is also the single unified mechanism replacing three older, separate
// favorite stores (MLB team `zs_fav_teams`, MLB player `zs_mlb_favs`, NBA
// player `zs_favs`), merged 2026-08-05 per explicit direction: one star
// going forward, not three different hearts/stars meaning almost the same
// thing. `_migrateLegacyFavorites()` folds each of those in once.
// ---------------------------------------------------------------------------

const _FOLLOWS_KEY = 'zs_follows';
const _FOLLOWS_MIGRATED_KEY = 'zs_follows_migrated_v1';

function _followKey(sport, entityType, entityId) {
    return `${sport}:${entityType}:${entityId}`;
}

function _loadLocalFollows() {
    try { return new Set(JSON.parse(localStorage.getItem(_FOLLOWS_KEY) || '[]')); }
    catch (_) { return new Set(); }
}

function _persistLocalFollows() {
    try { localStorage.setItem(_FOLLOWS_KEY, JSON.stringify([...AuthState.follows])); } catch (_) {}
}

// Guarded by its own flag so it only ever runs once per browser -- otherwise a
// follow removed after migration would silently reappear on the next page load.
// Doesn't delete the old keys; they're just dead weight once nothing reads them.
function _migrateLegacyFavorites() {
    if (localStorage.getItem(_FOLLOWS_MIGRATED_KEY)) return;
    try {
        (JSON.parse(localStorage.getItem('zs_fav_teams') || '[]'))
            .forEach(abbr => AuthState.follows.add(_followKey('mlb', 'team', abbr)));
        (JSON.parse(localStorage.getItem('zs_mlb_favs') || '[]'))
            .forEach(id => AuthState.follows.add(_followKey('mlb', 'player', id)));
        (JSON.parse(localStorage.getItem('zs_favs') || '[]'))
            .forEach(id => AuthState.follows.add(_followKey('nba', 'player', id)));
        _persistLocalFollows();
    } catch (e) {
        Logger.warn('Legacy favorites migration failed', e, 'AUTH');
    } finally {
        try { localStorage.setItem(_FOLLOWS_MIGRATED_KEY, '1'); } catch (_) {}
    }
}

// Populated synchronously here (script load), not inside initAuth's async session
// check -- anonymous users get a working, correct star before any network round
// trip, because following has never required an account and still doesn't.
AuthState.follows = _loadLocalFollows();
_migrateLegacyFavorites();

function _isFollowed(sport, entityType, entityId) {
    return AuthState.follows.has(_followKey(sport, entityType, entityId));
}

// On sign-in: pull the server's list, then push up anything local-only (starred
// before signing in, or on a browser that's never synced) so nothing typed while
// anonymous gets silently dropped. AuthState.follows becomes the union and stays
// mirrored to localStorage from here on, so signing out later doesn't blank stars.
async function _syncFollowsOnSignIn() {
    try {
        const res = await fetch('/api/follows', { credentials: 'same-origin' });
        if (!res.ok) return;
        const { follows } = await res.json();
        const serverSet = new Set(
            (follows || []).map((f) => _followKey(f.sport, f.entity_type, f.entity_id))
        );

        const localOnly = [...AuthState.follows].filter((k) => !serverSet.has(k));
        await Promise.all(localOnly.map((key) => {
            // Keys are "sport:entityType:entityId" and no current entityId (MLB/NBA
            // abbrs, numeric player ids, ESPN athlete ids) contains a colon, so a
            // plain 3-way split is safe -- see _followKey.
            const [sport, entityType, entityId] = key.split(':');
            return fetch('/api/follows', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ sport, entity_type: entityType, entity_id: entityId }),
            }).catch((e) => Logger.warn('Follow merge-up failed for ' + key, e, 'AUTH'));
        }));

        AuthState.follows = new Set([...serverSet, ...localOnly]);
        _persistLocalFollows();
        _refreshFollowStarStates();
    } catch (e) {
        Logger.warn('Follows sync failed', e, 'AUTH');
    }
}

// Re-derives every follow star already on the page from AuthState.follows — needed
// because cards can render (and their stars along with them) before the follows list
// finishes loading, especially on first paint while initAuth's fetches are still in
// flight. Cheap: just a DOM class/attribute toggle, no re-render.
function _refreshFollowStarStates() {
    document.querySelectorAll('.auth-follow-star').forEach((s) => {
        const active = _isFollowed(s.dataset.followSport, s.dataset.followType, s.dataset.followId);
        s.classList.toggle('auth-follow-star--active', active);
        s.setAttribute('aria-pressed', String(active));
        s.setAttribute('aria-label', active ? 'Unfollow' : 'Follow');
        s.setAttribute('title', active ? 'Unfollow' : 'Follow');
        const svgPath = s.querySelector('path');
        if (svgPath) svgPath.setAttribute('fill', active ? 'currentColor' : 'none');
    });
}

// Call from any card/detail renderer: renderFollowStar('mlb', 'team', 'NYY')
// `opts.active` is optional — omit it and the star derives its own state from
// AuthState.follows (the common case); pass it explicitly only if a caller already
// knows the answer more cheaply than a Set lookup (none do today, but the override
// stays available rather than baking in a single source of truth).
function renderFollowStar(sport, entityType, entityId, opts) {
    const filled = opts && 'active' in opts ? !!opts.active : _isFollowed(sport, entityType, entityId);
    const cardCorner = !!(opts && opts.cardCorner);
    let cls = 'auth-follow-star';
    if (cardCorner) cls += ' auth-follow-star--card-corner';
    if (opts && opts.extraClass) cls += ' ' + opts.extraClass;
    if (filled) cls += ' auth-follow-star--active';
    const label = filled ? 'Unfollow' : 'Follow';
    const tint = filled && entityType === 'team' && typeof GameDay !== 'undefined' ? GameDay.starColor(sport, String(entityId)) : '';
    return `<button class="${cls}"${tint ? ` style="--star:${tint}"` : ''} data-follow-sport="${_escHtml(sport)}" data-follow-type="${_escHtml(entityType)}" data-follow-id="${_escHtml(String(entityId))}" aria-label="${label}" aria-pressed="${!!filled}" title="${label}">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l2.02 4.09 4.51.66-3.27 3.19.77 4.49L8 11.77l-4.03 2.16.77-4.49L1.47 6.25l4.51-.66L8 1.5z" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>
    </button>`;
}

async function _handleFollowStarClick(starEl) {
    const sport = starEl.dataset.followSport;
    const entityType = starEl.dataset.followType;
    const entityId = starEl.dataset.followId;
    const wasActive = starEl.classList.contains('auth-follow-star--active');
    await toggleFollow(sport, entityType, entityId, !wasActive);
}

// Local state is the durable source of truth -- works with no account, no network
// round trip required to follow something, same as every other no-login capability
// on the site. Signed in: also best-effort synced to the account so it's there on
// other devices; a sync failure does NOT revert the local star -- the click already
// did what the user asked, and silently undoing it would be worse than a missed sync.
async function toggleFollow(sport, entityType, entityId, forceOn) {
    const selector = `.auth-follow-star[data-follow-sport="${sport}"][data-follow-type="${entityType}"][data-follow-id="${entityId}"]`;
    const stars = document.querySelectorAll(selector);
    const turningOn = forceOn;
    const key = _followKey(sport, entityType, entityId);

    if (turningOn) AuthState.follows.add(key); else AuthState.follows.delete(key);
    _persistLocalFollows();
    stars.forEach((s) => {
        s.classList.toggle('auth-follow-star--active', turningOn);
        s.setAttribute('aria-pressed', String(turningOn));
        s.setAttribute('aria-label', turningOn ? 'Unfollow' : 'Follow');
        s.setAttribute('title', turningOn ? 'Unfollow' : 'Follow');
        const svgPath = s.querySelector('path');
        if (svgPath) svgPath.setAttribute('fill', turningOn ? 'currentColor' : 'none');
    });

    // Lets any surface whose layout depends on follow state (not just the star's own
    // visual) react without auth.js needing to know those surfaces exist -- e.g. the
    // home page pins followed teams' games to the front of the grid/ticker, which is
    // a re-sort, not a repaint, so a DOM class toggle alone isn't enough there.
    window.dispatchEvent(new CustomEvent('ss:follow-changed', {
        detail: { sport, entityType, entityId, following: turningOn },
    }));

    if (turningOn) _maybeNudgePushAlerts(sport, entityType, entityId);

    if (AuthState.status === 'signed-in') {
        try {
            const res = await fetch('/api/follows', {
                method: turningOn ? 'POST' : 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ sport, entity_type: entityType, entity_id: entityId }),
            });
            if (!res.ok) throw new Error('follow_request_failed');
        } catch (e) {
            Logger.warn('Follow server sync failed (kept local)', e, 'AUTH');
        }
    }
}

// ---------------------------------------------------------------------------
// Preferences sync — "server wins on load, client writes win going forward" (Vera spec)
// ---------------------------------------------------------------------------

async function _syncPreferencesOnSignIn() {
    try {
        const res = await fetch('/api/prefs', { credentials: 'same-origin' });
        if (!res.ok) return;
        const { preferences } = await res.json();
        if (preferences && typeof preferences === 'object') {
            if (preferences.theme) {
                try { localStorage.setItem('zs_theme', preferences.theme); } catch (_) {}
                document.documentElement.setAttribute('data-theme', preferences.theme);
            }
            // defaultSport / scoring format are read by their own modules where relevant;
            // stored here so this stays the single sync point rather than scattering
            // server-preference reads across files.
            window.__SS_SERVER_PREFS = preferences;

            // Settings-panel enrichment (2026-08-09): defaultSport is local-first for
            // signed-out visitors (localStorage zs_default_sport, set from Settings or the
            // Dashboard). On sign-in, server wins if it already has a value; otherwise fold
            // the local choice up once rather than silently dropping it -- same one-time-
            // migration shape as _migrateLegacyFavorites() uses for follows.
            if (!preferences.defaultSport) {
                let localSport = null;
                try { localSport = localStorage.getItem(_DEFAULT_SPORT_KEY); } catch (_) {}
                if (localSport) pushPreference('defaultSport', localSport);
            }
            // Same one-time fold-up for Dashboard section visibility (2026-08-17) --
            // a signed-out visitor who already hid sections shouldn't lose that choice
            // the moment they sign in just because the server has no opinion yet.
            if (!preferences.dashboardHiddenSports) {
                let localHidden = null;
                try {
                    const raw = localStorage.getItem(_DASHBOARD_HIDDEN_KEY);
                    localHidden = raw ? JSON.parse(raw) : null;
                } catch (_) { localHidden = null; }
                if (Array.isArray(localHidden) && localHidden.length) pushPreference('dashboardHiddenSports', localHidden);
            }
        }
    } catch (e) {
        Logger.warn('Preference sync failed', e, 'AUTH');
    }
}

async function pushPreference(key, value) {
    if (AuthState.status !== 'signed-in') return;
    try {
        const current = window.__SS_SERVER_PREFS || {};
        const next = { ...current, [key]: value };
        window.__SS_SERVER_PREFS = next;
        await fetch('/api/prefs', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(next),
        });
    } catch (e) {
        Logger.warn('Preference push failed', e, 'AUTH');
    }
}

// ---------------------------------------------------------------------------
// Default sport (2026-08-09) — local-first, works fully signed-out (D-034: an
// account only ever adds cross-device sync, never gates a capability). First
// consumer was the Dashboard's per-section "set as default" button; the
// Settings panel is the second, so the read/write logic is centralized here
// rather than duplicated in both call sites.
// ---------------------------------------------------------------------------

const _DEFAULT_SPORT_KEY = 'zs_default_sport';

function _getDefaultSport() {
    if (window.__SS_SERVER_PREFS && window.__SS_SERVER_PREFS.defaultSport) return window.__SS_SERVER_PREFS.defaultSport;
    try { return localStorage.getItem(_DEFAULT_SPORT_KEY) || null; } catch (_) { return null; }
}

function _setDefaultSport(sport) {
    try { localStorage.setItem(_DEFAULT_SPORT_KEY, sport); } catch (_) {}
    if (AuthState.status === 'signed-in') pushPreference('defaultSport', sport);
}

// ---------------------------------------------------------------------------
// Dashboard section visibility (2026-08-17, Kael's "soft customization" ceiling
// from the team brainstorm) -- same local-first shape as Default Sport above,
// not a new pattern. Stores which sport SECTIONS the user has hidden from their
// own Dashboard; the underlying follow itself is untouched (hiding is display-
// only, reversible any time from Settings). Default is the empty array -- every
// followed sport shows, matching today's behavior for every existing user with
// zero migration needed.
// ---------------------------------------------------------------------------

const _DASHBOARD_HIDDEN_KEY = 'zs_dashboard_hidden_sports';

function _getDashboardHiddenSports() {
    if (window.__SS_SERVER_PREFS && Array.isArray(window.__SS_SERVER_PREFS.dashboardHiddenSports)) {
        return window.__SS_SERVER_PREFS.dashboardHiddenSports;
    }
    try {
        const raw = localStorage.getItem(_DASHBOARD_HIDDEN_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
}

function _setDashboardHiddenSports(sportsArr) {
    const clean = Array.isArray(sportsArr) ? sportsArr.filter(s => typeof s === 'string') : [];
    try { localStorage.setItem(_DASHBOARD_HIDDEN_KEY, JSON.stringify(clean)); } catch (_) {}
    if (AuthState.status === 'signed-in') pushPreference('dashboardHiddenSports', clean);
}

// ---------------------------------------------------------------------------
// Push notifications (D-079, F5) — game-start alerts for followed teams.
// Signed-in required (not local-first like follows) since a subscription row
// is meaningless without a server to send to -- same reasoning as the weekly
// digest opt-in above, not a violation of D-034/D-031's additive-only rule
// (this is a brand-new capability, nothing free today is being gated).
// Feature-detected: PushManager isn't available on every browser (notably iOS
// Safari outside an installed PWA), so the toggle simply doesn't render rather
// than showing a control that would silently fail.
// ---------------------------------------------------------------------------

// D-260: the sender's cron is off, so no alert goes out. Say so beside the
// toggle and don't advertise the feature in the first-follow nudge. Flip to
// false in the same PR that turns the cron back on.
function _pushAlertsPaused() { return true; }

function _pushSupported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
}

async function _currentPushSubscription() {
    if (!_pushSupported()) return null;
    try {
        const reg = await navigator.serviceWorker.ready;
        return await reg.pushManager.getSubscription();
    } catch (_) {
        return null;
    }
}

async function enablePushAlerts() {
    if (!_pushSupported()) throw new Error('push_unsupported');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('permission_denied');

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
        sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: _b64urlToBuffer(VAPID_PUBLIC_KEY),
        });
    }

    const json = sub.toJSON();
    await fetch('/api/pushSubscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
    return sub;
}

async function disablePushAlerts() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    try {
        await fetch('/api/pushSubscribe', {
            method: 'DELETE',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint }),
        });
    } catch (_) { /* browser-side unsubscribe already succeeded; server-row cleanup is best-effort */ }
}

// D-127: game-start alerts (D-079) were real but undiscoverable -- the only entry
// point was the Account page's toggle, which nobody visits until they already know
// the feature exists. This surfaces it once, at the moment it's most relevant:
// right after a visitor's very first follow (signed in or not). One-time (localStorage
// flag) so it never nags a returning user who dismissed or ignored it.
async function _maybeNudgePushAlerts(sport, entityType, entityId) {
    if (_pushAlertsPaused() || !_pushSupported()) return;
    try {
        if (localStorage.getItem('zs_push_nudge_shown') === '1') return;
    } catch (_) { return; }
    if (AuthState.follows.size !== 1) return; // only the first-ever follow
    if (AuthState.status === 'signed-in') {
        const existing = await _currentPushSubscription();
        if (existing) return; // already on -- nothing to nudge
    }
    try { localStorage.setItem('zs_push_nudge_shown', '1'); } catch (_) {}
    _showPushNudge(sport, entityType, entityId);
}

function _showPushNudge(sport, entityType, entityId) {
    if (typeof ErrorHandler === 'undefined' || typeof ErrorHandler.toast !== 'function') return;
    ErrorHandler.toast(
        'Get a heads-up before their games start.' +
        ' <button class="md-btn md-btn--ghost" id="pushNudgeEnableBtn" style="padding:0.15rem 0.6rem;font-size:var(--text-xs);margin-left:0.4rem">Enable game alerts</button>',
        'info',
        { title: 'Following your first team', duration: 12000 },
    );
    const btn = document.getElementById('pushNudgeEnableBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
        if (AuthState.status === 'signed-in') {
            try {
                await enablePushAlerts();
                ErrorHandler.toast('Game alerts are on.', 'success', { duration: 3000 });
            } catch (e) {
                Logger.warn('Push enable from nudge failed', e, 'AUTH');
            }
        } else {
            openAuthSheet({ type: 'push_alert', sport, entityType, entityId });
        }
    }, { once: true });
}

// ---------------------------------------------------------------------------
// Account management view
// ---------------------------------------------------------------------------

async function renderAccountView() {
    // A takeover node, not <main> itself (see _mainTakeover in navigation.js).
    const main = _mainTakeover();
    if (!main) return;

    // D-109: don't judge signed-in/out from a 'loading' status -- wait for the real
    // answer first so an already-signed-in user never sees the sign-in prompt flash.
    if (AuthState.status === 'loading' && AuthState.ready) {
        main.innerHTML = `<div class="auth-account-loading" role="status">Loading account…</div>`;
        await AuthState.ready;
        if (typeof AppState !== 'undefined' && AppState.currentView !== 'account') return;
    }

    if (AuthState.status !== 'signed-in') {
        main.innerHTML = `<div class="auth-account-signedout"><p>Sign in to manage your account.</p></div>`;
        openAuthSheet();
        return;
    }

    main.innerHTML = `<div class="auth-account-loading" role="status">Loading account…</div>`;

    let data;
    try {
        const res = await fetch('/api/me', { credentials: 'same-origin' });
        data = await res.json();
    } catch (e) {
        main.innerHTML = `<div class="auth-account-error">Couldn't load account details.</div>`;
        return;
    }

    const methodLabels = { google: 'Google', passkey: 'Passkey', email: 'Email link' };
    const methods = (data.linkedMethods || [])
        .map((m) => `<li>${_escHtml(methodLabels[m.providerId] || m.providerId)}</li>`)
        .join('');

    // D-069: digest opt-in is off by default (no dark pattern) -- fetched
    // alongside /api/me rather than blocking the page render on a second
    // sequential request.
    let digestEnabled = false;
    try {
        const dRes = await fetch('/api/alertPrefs', { credentials: 'same-origin' });
        if (dRes.ok) digestEnabled = !!(await dRes.json()).digestEnabled;
    } catch (_) { /* toggle defaults off if this fails -- non-fatal to the account page */ }

    // D-079: subscription state is a client-side (PushManager) question first --
    // a server row can exist for a browser that later revoked permission, so the
    // toggle reflects THIS browser's live subscription, not just the DB.
    let pushSubscribed = false;
    const pushSupported = _pushSupported();
    if (pushSupported) {
        try { pushSubscribed = !!(await _currentPushSubscription()); } catch (_) {}
    }

    main.innerHTML = `
        <div class="auth-account-page">
            <h1 class="auth-account-title">Account</h1>
            <section class="auth-account-section">
                <p class="auth-account-label">Email</p>
                <p>${_escHtml(data.user.email)}</p>
            </section>
            <section class="auth-account-section">
                <p class="auth-account-label">Sign-in methods</p>
                <ul class="auth-account-methods">${methods || '<li>None</li>'}</ul>
                <button class="auth-method-btn" id="authAddPasskeyBtn">Add a passkey</button>
            </section>
            <section class="auth-account-section">
                <p class="auth-account-label">Weekly fantasy digest</p>
                <p class="auth-sheet-note">A once-a-week email with your linked league's record and the league's top waiver-wire adds. This toggle is the unsubscribe — turn it off any time.</p>
                <label class="md-check"><input type="checkbox" id="authDigestToggle" ${digestEnabled ? 'checked' : ''}> Send me the weekly digest</label>
            </section>
            ${pushSupported ? `
            <section class="auth-account-section">
                <p class="auth-account-label">Game-start alerts</p>
                <p class="auth-sheet-note">A browser notification a few minutes before a game starts for any team you follow. Off by default — this is the opt-in.</p>
                ${_pushAlertsPaused() ? '<p class="auth-sheet-note" id="authPushPaused"><strong>Paused for now:</strong> no game alerts are being sent while we rebuild them. Your choice here is saved and applies when they return.</p>' : ''}
                <label class="md-check"><input type="checkbox" id="authPushToggle" ${pushSubscribed ? 'checked' : ''}> Notify me before games start</label>
            </section>
            ` : ''}
            <section class="auth-account-section">
                <p class="auth-account-label">Your data</p>
                <a class="auth-method-btn" href="/api/me/export" download>Export my data</a>
            </section>
            <section class="auth-account-section auth-account-section--danger">
                <p class="auth-account-label">Delete account</p>
                <p class="auth-sheet-note">This permanently deletes your account, follows, and preferences. This can't be undone.</p>
                <input type="email" class="auth-email-input" id="authDeleteConfirmInput" placeholder="Type your email to confirm">
                <button class="auth-method-btn auth-method-btn--danger" id="authDeleteBtn">Delete account</button>
            </section>
        </div>
    `;

    document.getElementById('authAddPasskeyBtn')?.addEventListener('click', registerPasskey);
    document.getElementById('authDeleteBtn')?.addEventListener('click', () => _confirmAndDeleteAccount(data.user.email));
    document.getElementById('authDigestToggle')?.addEventListener('change', async (e) => {
        const enabled = e.target.checked;
        try {
            await fetch('/api/alertPrefs', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ digestEnabled: enabled }),
            });
            if (typeof ErrorHandler !== 'undefined') ErrorHandler.toast(enabled ? 'Weekly digest on' : 'Weekly digest off', 'success');
        } catch (_) {
            e.target.checked = !enabled; // revert the visible state if the save failed
            if (typeof ErrorHandler !== 'undefined') ErrorHandler.toast('Could not save — try again', 'error');
        }
    });

    document.getElementById('authPushToggle')?.addEventListener('change', async (e) => {
        const enabled = e.target.checked;
        try {
            if (enabled) {
                await enablePushAlerts();
                if (typeof ErrorHandler !== 'undefined') ErrorHandler.toast('Game alerts on', 'success');
            } else {
                await disablePushAlerts();
                if (typeof ErrorHandler !== 'undefined') ErrorHandler.toast('Game alerts off', 'success');
            }
        } catch (err) {
            e.target.checked = !enabled;
            const msg = (err && err.message === 'permission_denied')
                ? 'Notifications are blocked — enable them for this site in your browser settings'
                : (err && err.message === 'push_unsupported')
                    ? 'Push notifications aren\'t supported in this browser'
                    : 'Could not save — try again';
            if (typeof ErrorHandler !== 'undefined') ErrorHandler.toast(msg, 'error');
        }
    });
}

// Passkey REGISTRATION — requires an existing session (WebAuthn credentials bind to an
// identity that must already exist), so this only runs from the account page. It borrows
// the sign-in sheet because the endpoint is Turnstile-gated and the check may need to
// show a checkbox.
async function registerPasskey() {
    const sheet = document.getElementById('authSheet');
    if (!sheet) return;
    // "Try again" lands here with the sheet open and a fresh check already started.
    if (sheet.hidden) {
        _revealAuthSheet();
        _renderTurnstileWidget();
    }
    const attempt = ++_authAttempt;
    _renderPasskeyAddState('Checking your browser…');
    document.getElementById('authSheetClose')?.focus();
    try {
        if (!window.PublicKeyCredential) throw _authError("This browser doesn't support passkeys.");
        const token = await _takeTurnstileToken(attempt, 'Follow the prompt from your browser or device.');
        const optQs = token ? `?turnstileToken=${encodeURIComponent(token)}` : '';
        const optRes = await fetch(`/api/auth/passkey/generate-register-options${optQs}`, { credentials: 'same-origin' });
        if (!optRes.ok) throw await _authResponseError(optRes, 'Could not add a passkey — try again.');
        const options = await optRes.json();
        if (attempt !== _authAttempt) return;

        const publicKey = {
            ...options,
            challenge: _b64urlToBuffer(options.challenge),
            user: { ...options.user, id: _b64urlToBuffer(options.user.id) },
            excludeCredentials: (options.excludeCredentials || []).map((c) => ({ ...c, id: _b64urlToBuffer(c.id) })),
        };

        const credential = await navigator.credentials.create({ publicKey });
        const payload = _credentialToJSON(credential);

        const verifyRes = await fetch('/api/auth/passkey/verify-registration', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ response: payload }),
        });
        if (!verifyRes.ok) throw await _authResponseError(verifyRes, 'Could not save that passkey — try again.');
        if (attempt === _authAttempt) closeAuthSheet();
        if (typeof ErrorHandler !== 'undefined') ErrorHandler.toast('Passkey added', 'success');
        if (AppState.currentView === 'account') renderAccountView();
    } catch (e) {
        if (attempt !== _authAttempt) return;
        Logger.warn('Passkey registration failed', e, 'AUTH');
        const fallback = e?.name === 'InvalidStateError'
            ? 'This device already has a passkey for your account.'
            : 'No passkey was added. The request was cancelled or timed out.';
        _renderPasskeyAddState('', _authFailureMessage(e, fallback));
    }
}

function _renderPasskeyAddState(loadingText, errorText) {
    const body = document.getElementById('authSheetBody');
    const title = document.getElementById('authSheetTitle');
    if (!body) return;
    if (title) title.textContent = 'Add a passkey';
    body.innerHTML = errorText
        ? `<p class="auth-sheet-note" id="authSheetError" role="alert">${_escHtml(errorText)}</p>
           <button class="auth-method-btn" id="authRetryPasskeyBtn">Try again</button>`
        : `<div class="auth-sheet-loading" role="status">${_escHtml(loadingText)}</div>`;
    const retry = errorText && document.getElementById('authRetryPasskeyBtn');
    if (retry) {
        retry.addEventListener('click', registerPasskey);
        retry.focus();
    }
    if (errorText) _renderTurnstileWidget();
}

// ---------------------------------------------------------------------------
// Self-init — independent of app.js's own bootstrap sequence so load order
// relative to app.js doesn't matter, only that config.js/errorHandler.js/api.js/
// navigation.js have already run (script tag order in index.html guarantees this).
// ---------------------------------------------------------------------------

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAuth);
} else {
    initAuth();
}

async function _confirmAndDeleteAccount(email) {
    const input = document.getElementById('authDeleteConfirmInput');
    const typed = input?.value?.trim();
    if (!typed || typed.toLowerCase() !== email.toLowerCase()) {
        input?.focus();
        return;
    }
    // Vera's spec calls for two confirmations for an irreversible action — the typed
    // email match is the first; this is the second.
    if (!window.confirm('Delete your SportStrata account? This cannot be undone.')) return;

    try {
        const res = await fetch('/api/me', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ confirmEmail: typed }),
        });
        if (!res.ok && res.status !== 204) throw new Error('delete_failed');
        AuthState.status = 'signed-out';
        AuthState.user = null;
        _renderAuthControl();
        navigateTo('home');
    } catch (e) {
        Logger.warn('Account deletion failed', e, 'AUTH');
    }
}
