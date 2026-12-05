// gcCore.js
// בסיס משותף לצ'אט הקבוצתי: הצפנה, חשבונות וחיבורים, הגדרות כלליות ועזרי תשובה.
// הצ'אט הקבוצתי עומד בפני עצמו: יש לו חשבונות משלו (שם משתמש / מייל + סיסמה),
// ואפשר לחבר אליו חשבון של עכשיו סלומון, אבל הוא לא תלוי בו.

import { getIsraelTimeForDB, getFutureIsraelTimeForDB, isPastIsraelTime } from './timeUtils.js';
import { isMainAdmin } from './adminAuth.js';
import { getSettings } from './schema.js';

export const ADMIN_NAME = 'צוות עכשיו סלומון';
export const COLORS = ['#1a73e8', '#0b8043', '#c5221f', '#e37400', '#8430ce', '#129eaf', '#d01884', '#5f6368', '#188038', '#a142f4'];

export function json(data, status = 200) { return Response.json(data, { status }); }
export function err(msg, status = 400, extra = {}) { return Response.json({ error: msg, ...extra }, { status }); }
export async function body(request) { return request.json().catch(() => ({})); }

export async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function randomId(bytes = 16) { return [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join(''); }
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// ---------- סיסמאות (PBKDF2-SHA256, עם מלח לכל חשבון) ----------
const PBKDF2_ITER = 60000;
async function derive(password, salt, iter) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
export async function hashPassword(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(await derive(password, salt, PBKDF2_ITER))}`;
}
export async function verifyPassword(password, stored) {
    const [kind, iter, salt, hash] = String(stored || '').split('$');
    if (kind !== 'pbkdf2' || !hash) return false;
    const got = await derive(String(password || ''), unb64(salt), Number(iter));
    const want = unb64(hash);
    if (got.length !== want.length) return false;
    let diff = 0;
    for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
    return diff === 0;
}
export function passwordProblem(p) {
    const s = String(p || '');
    if (s.length < 8) return 'הסיסמה צריכה להכיל לפחות 8 תווים';
    if (s.length > 200) return 'הסיסמה ארוכה מדי';
    if (!/[A-Za-z֐-׿]/.test(s) || !/\d/.test(s)) return 'הסיסמה צריכה לכלול גם אותיות וגם ספרות';
    return null;
}

// ---------- חתימות (קישורי קבצים, כרטיסי חיבור בזמן אמת) ----------
let signKey = null;
async function signingKey(env) {
    if (signKey) return signKey;
    let row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'file_link_secret'").first();
    if (!row || !row.value) {
        await env.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('file_link_secret', ?, ?) ON CONFLICT(key) DO NOTHING").bind(randomId(32), getIsraelTimeForDB()).run();
        row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'file_link_secret'").first();
    }
    signKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(row.value), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return signKey;
}
export async function sign(env, text) {
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env), new TextEncoder().encode('gc.' + text)));
    return b64(mac.subarray(0, 18)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function apiBase(request) {
    const u = new URL(request.url);
    const i = u.pathname.indexOf('/api/');
    return u.origin + (i >= 0 ? u.pathname.slice(0, i) : '') + '/api';
}
export function clientInfo(request) {
    return { ip: request.headers.get('cf-connecting-ip') || '', ua: (request.headers.get('user-agent') || '').slice(0, 400) };
}

// ---------- הגדרות כלליות ----------
export const GC_DEFAULTS = {
    groups_enabled: '1',
    gc_registration: 'open',        // open: כל אחד נרשם | invite: רק עם קישור הזמנה | closed: רק המנהל יוצר חשבונות
    gc_salamon_login: '1',          // כניסה עם חשבון עכשיו סלומון
    gc_group_creation: 'admin',     // admin: רק המנהל יוצר קבוצות | all: כל חשבון
};
export async function gcSettings(env) {
    const s = await getSettings(env);
    const out = {};
    for (const [k, v] of Object.entries(GC_DEFAULTS)) out[k] = s[k] === undefined || s[k] === '' ? v : s[k];
    return out;
}

// ---------- חשבונות וחיבורים ----------
const SESSION_DAYS = { remember: 60, temp: 1 };

export function publicAccount(a, { self = false, admin = false } = {}) {
    if (!a) return null;
    const out = { id: a.id, name: a.display_name, username: a.username || '', color: a.color || COLORS[0], bio: a.bio || '' };
    if (self || admin) Object.assign(out, { email: a.email || '', linkedSalamon: !!a.linked_phone, hasPassword: !!a.password_hash, createdAt: a.created_at });
    if (admin) Object.assign(out, { phone: a.linked_phone || a.phone || '', status: a.status, lastLoginAt: a.last_login_at, lastSeenAt: a.last_seen_at, createdBy: a.created_by });
    return out;
}

export async function createSession(env, request, accountId, remember) {
    const token = 'gcs_' + randomId(24);
    const now = getIsraelTimeForDB();
    const { ip, ua } = clientInfo(request);
    await env.DB.prepare("INSERT INTO gc_sessions (id, account_id, remember, created_at, last_used_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(await sha256(token), accountId, remember ? 1 : 0, now, now, getFutureIsraelTimeForDB((remember ? SESSION_DAYS.remember : SESSION_DAYS.temp) * 1440), ip, ua).run();
    await env.DB.prepare("UPDATE gc_accounts SET last_login_at = ? WHERE id = ?").bind(now, accountId).run();
    return token;
}

const touchCache = new Map();
// החשבון של בעל הטוקן, או null. התוקף מתחדש עם השימוש (פעם בכמה דקות)
export async function accountFromToken(env, token) {
    if (!token || typeof token !== 'string' || !token.startsWith('gcs_')) return null;
    const id = await sha256(token);
    const s = await env.DB.prepare("SELECT * FROM gc_sessions WHERE id = ?").bind(id).first();
    if (!s) return null;
    if (isPastIsraelTime(s.expires_at)) { await env.DB.prepare("DELETE FROM gc_sessions WHERE id = ?").bind(id).run(); return null; }
    const a = await env.DB.prepare("SELECT * FROM gc_accounts WHERE id = ?").bind(s.account_id).first();
    if (!a || a.status !== 'active') return null;
    if (Date.now() - (touchCache.get(id) || 0) > 5 * 60000) {
        touchCache.set(id, Date.now());
        if (touchCache.size > 2000) touchCache.clear();
        const now = getIsraelTimeForDB();
        await env.DB.batch([
            env.DB.prepare("UPDATE gc_sessions SET last_used_at = ?, expires_at = ? WHERE id = ?").bind(now, getFutureIsraelTimeForDB((s.remember ? SESSION_DAYS.remember : SESSION_DAYS.temp) * 1440), id),
            env.DB.prepare("UPDATE gc_accounts SET last_seen_at = ? WHERE id = ?").bind(now, a.id),
        ]);
    }
    a.sessionId = id;
    return a;
}

// מי מבקש: המנהל הראשי (ממרכז השליטה) או חשבון בצ'אט
export async function actorOf(env, b) {
    if (b.adminToken && await isMainAdmin(env, b.adminToken)) return { type: 'admin', key: 'admin', name: ADMIN_NAME };
    const a = await accountFromToken(env, b.token);
    if (a) return { type: 'account', key: 'a:' + a.id, id: a.id, name: a.display_name, account: a };
    return null;
}

export { getIsraelTimeForDB, getFutureIsraelTimeForDB, isPastIsraelTime };
