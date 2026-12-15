// Who is this request from, without building better-auth (D-257).
//
// Building a better-auth instance costs about 8-10ms of CPU warm and about
// 200ms in a cold isolate, against the free plan's 10ms per request, so the
// routes that only need "which user is this" failed with Cloudflare error
// 1102. This reads the same signed cookie better-auth writes and looks the
// token up in its own `session` table: one HMAC check and one D1 query.
//
// It mirrors better-auth 1.7's getSession for this site's config (no cookie
// cache, no secondary storage). It never refreshes or writes a session:
// better-auth's own /api/auth/get-session still does that (see shouldRefresh).
// tests/session.test.js pins the cookie format against better-call's signer.

// useSecureCookies + cookiePrefix 'sportstrata' (functions/api/auth/_instance.js).
export const SESSION_COOKIE = '__Secure-sportstrata.session_token';
const DONT_REMEMBER_COOKIE = '__Secure-sportstrata.dont_remember';
// Mirrors session.expiresIn / updateAge in _instance.js.
export const SESSION_EXPIRES_IN_S = 60 * 60 * 24 * 30;
export const SESSION_UPDATE_AGE_S = 60 * 60 * 24 * 7;

export function readCookie(header, name) {
	if (!header) return null;
	for (const part of header.split(';')) {
		const i = part.indexOf('=');
		if (i < 0) continue;
		if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
	}
	return null;
}

const keyCache = new Map();
function hmacKey(secret) {
	let key = keyCache.get(secret);
	if (!key) {
		key = crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
			{ name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
		keyCache.set(secret, key);
		key.catch(() => keyCache.delete(secret));
	}
	return key;
}

// better-call's verifySignedValue: `token.base64(HMAC-SHA256(secret, token))`,
// URL-encoded, signature always 44 characters ending in '='.
export async function verifySignedToken(raw, secret) {
	if (!raw || !secret) return null;
	let signed;
	try { signed = decodeURIComponent(raw); } catch { return null; }
	const dot = signed.lastIndexOf('.');
	if (dot < 1) return null;
	const token = signed.slice(0, dot);
	const sig = signed.slice(dot + 1);
	if (sig.length !== 44 || !sig.endsWith('=')) return null;
	let sigBytes;
	try { sigBytes = Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)); } catch { return null; }
	const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes, new TextEncoder().encode(token));
	return ok ? token : null;
}

// SQLite stores better-auth dates as ISO strings; accept epoch numbers too.
export function toMs(v) {
	if (v == null) return NaN;
	if (typeof v === 'number') return v;
	return /^\d+$/.test(String(v)) ? Number(v) : Date.parse(v);
}

// The row is due for better-auth's rolling refresh (it extends expiresAt
// once the session is updateAge old). Only /api/auth/get-session acts on this.
export function shouldRefresh(session, now = Date.now()) {
	const expires = toMs(session.expiresAt);
	return expires - SESSION_EXPIRES_IN_S * 1000 + SESSION_UPDATE_AGE_S * 1000 <= now;
}

// Same shape as better-auth's getSession: { session, user } or null.
export async function getSession(context, now = Date.now()) {
	const db = context.env.USER_DB;
	const secret = context.env.AUTH_SECRET;
	if (!db || !secret) return null;
	const cookies = context.request.headers.get('cookie');
	const token = await verifySignedToken(readCookie(cookies, SESSION_COOKIE), secret);
	if (!token) return null;
	const row = await db.prepare(
		`SELECT s.id AS sid, s.token, s.expiresAt, s.createdAt AS sCreatedAt, s.updatedAt AS sUpdatedAt,
		        s.ipAddress, s.userAgent, s.userId,
		        u.id AS uid, u.name, u.email, u.emailVerified, u.image, u.createdAt AS uCreatedAt, u.updatedAt AS uUpdatedAt
		   FROM session s JOIN user u ON u.id = s.userId
		  WHERE s.token = ?`,
	).bind(token).first();
	if (!row) return null;
	const expires = toMs(row.expiresAt);
	if (!Number.isFinite(expires) || expires <= now) return null;
	return {
		session: {
			id: row.sid, token: row.token, userId: row.userId, expiresAt: row.expiresAt,
			createdAt: row.sCreatedAt, updatedAt: row.sUpdatedAt,
			ipAddress: row.ipAddress, userAgent: row.userAgent,
		},
		user: {
			id: row.uid, name: row.name, email: row.email, emailVerified: !!row.emailVerified,
			image: row.image, createdAt: row.uCreatedAt, updatedAt: row.uUpdatedAt,
		},
		// Cookie states this reader does not handle; the caller falls back to better-auth.
		dontRemember: !!readCookie(cookies, DONT_REMEMBER_COOKIE),
	};
}

// --- The signed-in hint: a readable, non-secret cookie set beside the session
// so the client only asks /api/auth/get-session when a session might exist.
// Forging it only costs that one request; it grants nothing.
export const HINT_COOKIE = 'ss_signed_in';
export const HINT_SET = `${HINT_COOKIE}=1; Path=/; Max-Age=${SESSION_EXPIRES_IN_S}; Secure; SameSite=Lax`;
export const HINT_CLEAR = `${HINT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;

// From an auth response's Set-Cookie headers: did it start or end a session?
export function sessionCookieChange(setCookies) {
	let change = null;
	for (const c of setCookies || []) {
		const m = /^\s*([^=;]+)=([^;]*)/.exec(c);
		if (!m || m[1].trim() !== SESSION_COOKIE) continue;
		const cleared = m[2] === '' || /;\s*max-age=0\b/i.test(c) || /;\s*expires=thu, 01 jan 1970/i.test(c);
		change = cleared ? 'cleared' : 'set';
	}
	return change;
}

function json(body, hint) {
	const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
	if (hint) headers.append('Set-Cookie', hint);
	return new Response(JSON.stringify(body), { status: 200, headers });
}

// /api/auth/get-session without better-auth: null means "ask better-auth".
export async function fastGetSession(context) {
	const cookies = context.request.headers.get('cookie');
	const hinted = !!readCookie(cookies, HINT_COOKIE);
	if (!readCookie(cookies, SESSION_COOKIE)) return json(null, hinted ? HINT_CLEAR : null);
	const found = await getSession(context);
	if (!found || found.dontRemember || shouldRefresh(found.session)) return null;
	return json({ session: found.session, user: found.user }, hinted ? null : HINT_SET);
}

function setCookiesOf(res) {
	if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
	const one = res.headers.get('set-cookie');
	return one ? [one] : [];
}

// Adds the hint cookie to a better-auth response when it started or ended a session.
export async function withHint(res, isGetSession) {
	let hint = null;
	const change = sessionCookieChange(setCookiesOf(res));
	if (change === 'set') hint = HINT_SET;
	else if (change === 'cleared') hint = HINT_CLEAR;
	else if (isGetSession && res.ok) {
		const body = await res.clone().json().catch(() => undefined);
		if (body !== undefined) hint = body && body.user ? HINT_SET : HINT_CLEAR;
	}
	if (!hint) return res;
	const out = new Response(res.body, res);
	out.headers.append('Set-Cookie', hint);
	return out;
}
