// chatFiles.js
// קבצים מצורפים בצ'אט: הלקוח שולח למנהל והמנהל ללקוח. הקבצים נשמרים בשרת הקבצים של קלאודפלייר (R2, ה-binding FILES).
// הקובץ נטען ישירות מקישור (גם בסינון כמו נטפרי), בשתי שיטות שנבחרות בהגדרות:
// • לפי חיבור (ברירת מחדל, כמו גוגל): קישור קבוע לכל קובץ, וכל פתיחה נבדקת מול עוגיית חיבור מאובטחת (HttpOnly),
//   כך שהקישור לא עובד אצל מי שאינו מחובר כבעל השיחה או כמנהל.
// • לפי טוקן: קישור חתום ומוגבל בזמן, שלא עובד אחרי שפג או אם שונה בו משהו.
// המנהל יכול להגביל קובץ ששלח: צפייה חד-פעמית, מספר צפיות, או תוקף.

import { getIsraelTimeForDB, getFutureIsraelTimeForDB, isPastIsraelTime } from './timeUtils.js';
import { authenticateUser } from './auth.js';
import { isMainAdmin } from './adminAuth.js';
import { logMaster } from './master.js';

// שליחה רגילה (בבקשה אחת) מוגבלת בקלאודפלייר לכ-100MB. קבצים גדולים יותר עולים בחלקים (ראו startMultipart)
export const MAX_FILE_BYTES = 95 * 1024 * 1024;
const MB = 1024 * 1024;
// התקרה הכללית לקובץ אחד בצ'אט (גם למנהל), וגודל חלק בהעלאה בחלקים
export const HARD_MAX_MB = 5120;
export const PART_SIZE = 20 * MB;
export const DEFAULT_USER_MAX_MB = 50;
export const MAX_EMAIL_ATTACHMENT = 10 * 1024 * 1024;
const KEY_PREFIX = 'salamon/chat/';
const MAX_NAME = 120;

// סוגים שמוצגים בדפדפן. כל השאר יורדים כקובץ, כדי שקובץ HTML/SVG לא ירוץ תחת הדומיין של האתר
const INLINE_TYPES = /^(image\/(png|jpe?g|gif|webp|avif|bmp|heic|heif)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+|text\/plain)$/;

// כשהדפדפן לא שלח סוג קובץ (נפוץ בטלפונים), הסוג נקבע לפי הסיומת
const EXT_TYPES = {
    pdf: 'application/pdf', txt: 'text/plain', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
    mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', amr: 'audio/amr',
};
const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', '3gp', 'mkv', 'avi']);
export function typeOf(type, name) {
    const t = String(type || '').toLowerCase();
    const ext = String(name || '').toLowerCase().split('.').pop();
    // יש טלפונים (למשל שיאומי) שמסמנים סרטון mp4 כ-audio/mp4, ואז הוא היה מוצג כקובץ שמע
    if (t.startsWith('audio/') && VIDEO_EXT.has(ext)) return EXT_TYPES[ext];
    if (t && t !== 'application/octet-stream') return t;
    return EXT_TYPES[ext] || 'application/octet-stream';
}
const BLOCKED_EXT = /\.(exe|msi|bat|cmd|com|scr|pif|vbs|vbe|js|jse|wsf|wsh|ps1|psm1|jar|reg|lnk|hta|cpl|dll|apk|app|dmg|sh)$/i;

export function hasFileStorage(env) {
    return !!(env.FILES && env.FILES.put);
}

function cleanName(name) {
    const n = String(name || 'file').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim();
    if (n.length <= MAX_NAME) return n || 'file';
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 && n.length - dot <= 10 ? n.slice(dot) : '';
    return n.slice(0, MAX_NAME - ext.length) + ext;
}

function cleanType(type) {
    const t = String(type || '').toLowerCase().split(';')[0].trim();
    return /^[\w.+-]+\/[\w.+-]+$/.test(t) ? t : 'application/octet-stream';
}

// קריאת הטופס ובדיקת הקובץ. מחזיר { form, file } או { error }
export async function readUpload(request, env) {
    if (!hasFileStorage(env)) return { error: Response.json({ error: "שרת הקבצים לא מחובר" }, { status: 503 }) };
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_FILE_BYTES + 64 * 1024) return { error: tooBig() };
    let form;
    try { form = await request.formData(); } catch (e) { return { error: Response.json({ error: "בקשת העלאה לא תקינה" }, { status: 400 }) }; }
    const file = form.get('file');
    if (!file || typeof file === 'string') return { error: Response.json({ error: "לא נבחר קובץ" }, { status: 400 }) };
    if (!file.size) return { error: Response.json({ error: "הקובץ ריק" }, { status: 400 }) };
    if (file.size > MAX_FILE_BYTES) return { error: tooBig() };
    if (BLOCKED_EXT.test(file.name || '')) return { error: Response.json({ error: "לא ניתן לשלוח קבצי הרצה מסוג זה" }, { status: 400 }) };
    return { form, file };
}

function tooBig() {
    return Response.json({ error: `הקובץ גדול מדי (עד ${MAX_FILE_BYTES / 1024 / 1024}MB)` }, { status: 413 });
}

export function sizeText(bytes) {
    return bytes >= 1024 * MB ? `${Math.round(bytes / 1024 / MB * 10) / 10}GB` : `${Math.round(bytes / MB)}MB`;
}
export function tooBigFor(max) {
    return Response.json({ error: `הקובץ גדול מדי (עד ${sizeText(max)})`, maxFileBytes: max }, { status: 413 });
}

// הגודל המרבי לקובץ מלקוח: ברירת המחדל מההגדרות, או החרגה שהמנהל קבע ללקוח הזה
export function userMaxFromSettings(settings, thread) {
    const own = thread && Number(thread.max_file_mb);
    const def = Number(settings && settings.chat_user_max_mb) || DEFAULT_USER_MAX_MB;
    return Math.min(HARD_MAX_MB, own > 0 ? own : def) * MB;
}
export async function userMaxBytes(env, phone) {
    const [s, t] = await Promise.all([
        env.DB.prepare("SELECT value FROM app_settings WHERE key = 'chat_user_max_mb'").first().catch(() => null),
        env.DB.prepare('SELECT max_file_mb FROM chat_threads WHERE user_phone = ?').bind(phone).first().catch(() => null),
    ]);
    return userMaxFromSettings({ chat_user_max_mb: s && s.value }, t);
}
export const ADMIN_MAX_BYTES = HARD_MAX_MB * MB;

export function blockedName(name) {
    return BLOCKED_EXT.test(String(name || ''));
}

// העלאה בחלקים (R2 multipart): לקבצים גדולים מהמגבלה של בקשה אחת
export async function startMultipart(env, phone, rawName, rawType) {
    const name = cleanName(rawName);
    const type = typeOf(cleanType(rawType), name);
    const key = `${KEY_PREFIX}${String(phone).replace(/[^\d+]/g, '') || 'unknown'}/${Date.now()}-${crypto.randomUUID()}`;
    const up = await env.FILES.createMultipartUpload(key, {
        httpMetadata: { contentType: type },
        customMetadata: { phone: String(phone), name: encodeURIComponent(name) },
    });
    return { key, uploadId: up.uploadId, name, type };
}

// שמירת הקובץ ב-R2. מחזיר את השדות לשמירה בשורת ההודעה
export async function storeFile(env, phone, file) {
    const name = cleanName(file.name);
    const type = typeOf(cleanType(file.type), name);
    const key = `${KEY_PREFIX}${String(phone).replace(/[^\d+]/g, '') || 'unknown'}/${Date.now()}-${crypto.randomUUID()}`;
    await env.FILES.put(key, file.stream ? file.stream() : file, {
        httpMetadata: { contentType: type },
        customMetadata: { phone: String(phone), name: encodeURIComponent(name) },
    });
    return { file_key: key, file_name: name, file_type: type, file_size: file.size };
}

export async function removeFiles(env, keys) {
    const list = [...new Set((keys || []).filter(Boolean).flatMap(k => [k, k + '.thumb']))];
    if (!list.length || !hasFileStorage(env)) return;
    for (let i = 0; i < list.length; i += 900) await env.FILES.delete(list.slice(i, i + 900)).catch(e => console.error('r2 delete', e));
}

// תמונה מקדימה שהדפדפן של השולח מכין (פריים מסרטון / עמוד ראשון של PDF / תמונה מוקטנת), ופרטי הקובץ
const MAX_THUMB = 400 * 1024;
function cleanMeta(raw) {
    let m = {};
    try { m = JSON.parse(String(raw || '{}')) || {}; } catch (e) { return null; }
    const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n * 10) / 10) : undefined; };
    const out = { w: num(m.w, 20000), h: num(m.h, 20000), duration: num(m.duration, 86400), pages: num(m.pages, 100000) };
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return Object.keys(out).length ? JSON.stringify(out) : null;
}

export async function storeThumb(env, fileKey, form) {
    const thumb = form.get('thumb');
    const meta = cleanMeta(form.get('meta'));
    if (!thumb || typeof thumb === 'string' || !thumb.size || thumb.size > MAX_THUMB || !/^image\/(jpeg|webp|png)$/.test(thumb.type)) return { file_thumb_key: null, file_meta: meta };
    const key = fileKey + '.thumb';
    await env.FILES.put(key, thumb.stream ? thumb.stream() : thumb, { httpMetadata: { contentType: thumb.type } });
    return { file_thumb_key: key, file_meta: meta };
}

// מגבלות שהמנהל קבע לקובץ: מספר צפיות (null = ללא הגבלה) ותוקף בדקות מעכשיו (null = ללא)
export function parseLimits(maxViews, expiresMinutes) {
    const views = maxViews === null || maxViews === undefined || maxViews === '' ? NaN : Math.round(Number(maxViews));
    const mins = expiresMinutes === null || expiresMinutes === undefined || expiresMinutes === '' ? NaN : Math.round(Number(expiresMinutes));
    return {
        file_max_views: Number.isFinite(views) ? Math.min(1000, Math.max(0, views)) : null,
        file_expires_at: Number.isFinite(mins) && mins > 0 ? getFutureIsraelTimeForDB(Math.min(mins, 366 * 24 * 60)) : null,
    };
}

// האם הלקוח עדיין רשאי לפתוח את הקובץ. קבצים שהלקוח עצמו שלח - תמיד
function blockReason(row) {
    if (row.sender !== 'admin') return null;
    if (row.file_max_views === 0) return 'revoked';
    if (row.file_expires_at && isPastIsraelTime(row.file_expires_at)) return 'expired';
    if (row.file_max_views !== null && row.file_max_views !== undefined && (row.file_views || 0) >= row.file_max_views) return 'used';
    return null;
}

export function isLimited(row) {
    return !!row && ((row.file_max_views !== null && row.file_max_views !== undefined) || !!row.file_expires_at);
}

// פרטי הקובץ כפי שהם נשלחים לדפדפן. אין בהם קישור: הקובץ נפתח רק דרך בקשה מאומתת ל-/api/chat/file
export function fileInfo(row, viewer = 'user') {
    if (!row || !row.file_key || row.is_deleted === 1) return null;
    const reason = blockReason(row);
    const info = {
        name: row.file_name || 'file', type: typeOf(row.file_type, row.file_name), size: row.file_size || 0,
        limited: isLimited(row), maxViews: row.file_max_views ?? null, views: row.file_views || 0, expiresAt: row.file_expires_at || null,
        available: viewer === 'admin' || !reason, blocked: reason,
        // ללקוח לא מוצגת תמונה מקדימה של קובץ מוגבל, כדי שלא יראה את התוכן בלי לפתוח
        thumb: !!row.file_thumb_key && (viewer !== 'user' || row.sender !== 'admin' || !isLimited(row)),
    };
    try { if (row.file_meta) info.meta = JSON.parse(row.file_meta); } catch (e) {}
    if (viewer === 'admin') info.lastViewedAt = row.file_last_viewed_at || null;
    if (viewer === 'master') { info.available = true; info.master = true; }
    return info;
}

// תיאור קצר להודעה שיש בה רק קובץ (רשימת השיחות, התראות ומיילים)
export function fileLabel(row) {
    if (!row || !row.file_key) return '';
    const t = String(row.file_type || '');
    const icon = t.startsWith('image/') ? '🖼️' : t.startsWith('audio/') ? '🎧' : t.startsWith('video/') ? '🎬' : '📎';
    return `${icon} ${row.file_name || 'קובץ'}`;
}

export function messagePreview(row) {
    const text = String((row && row.message_text) || '');
    const label = fileLabel(row);
    return label ? (text ? `${label} · ${text}` : label) : text;
}

// הגבלת קצב לקבצים מצד הלקוח: עד 20 קבצים בשעה
export async function userFileQuotaExceeded(env, phone) {
    const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE user_phone = ? AND sender = 'user' AND file_key IS NOT NULL AND created_at >= ?")
        .bind(phone, getFutureIsraelTimeForDB(-60)).first();
    return !!r && r.n >= 20;
}

const BLOCKED_TEXT = { expired: "תוקף הקובץ פג", used: "הקובץ כבר נצפה במספר הפעמים המותר", revoked: "הגישה לקובץ בוטלה" };

const FILE_COLUMNS = "id, user_phone, sender, is_deleted, file_key, file_name, file_type, file_size, file_max_views, file_views, file_expires_at, file_thumb_key, file_meta";

// מי מבקש את הקובץ: 'admin' / 'master' / 'user' (או null), ושורת ההודעה אם מותר לו לראות את השיחה
async function resolveViewer(env, body, id) {
    let viewer = null, phone = null;
    if (body.adminToken && await isMainAdmin(env, body.adminToken)) viewer = 'admin';
    else if (body.userToken) {
        const user = await authenticateUser(env.DB, body.userToken);
        // מאסטר רואה את הקבצים של הלקוח בלי הגבלה ובלי שהצפייה תיספר
        if (user) { viewer = user.is_master ? 'master' : 'user'; phone = user.phone; }
    }
    if (!viewer) return { error: Response.json({ error: "יש להתחבר כדי לפתוח את הקובץ" }, { status: 401 }) };
    const row = await env.DB.prepare(`SELECT ${FILE_COLUMNS} FROM chat_messages WHERE id = ?`).bind(id).first();
    if (!row || !row.file_key || (viewer !== 'admin' && row.user_phone !== phone)) return { error: Response.json({ error: "הקובץ לא נמצא" }, { status: 404 }) };
    if (row.is_deleted === 1) return { error: Response.json({ error: "הקובץ נמחק" }, { status: 410 }) };
    return { viewer, phone, row };
}

// POST /api/chat/file-thumb (multipart: userToken | adminToken, messageId, thumb, meta)
// קבצים ישנים שאין להם תמונה מקדימה: מי שפתח את הקובץ מכין אותה בדפדפן ושולח, פעם אחת
export async function handleChatFileThumb(request, env) {
    if (!hasFileStorage(env)) return Response.json({ error: "שרת הקבצים לא מחובר" }, { status: 503 });
    let form;
    try { form = await request.formData(); } catch (e) { return Response.json({ error: "בקשה לא תקינה" }, { status: 400 }); }
    const id = Number(form.get('messageId'));
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "חסר מזהה קובץ" }, { status: 400 });
    const { error, viewer, row } = await resolveViewer(env, { adminToken: form.get('adminToken'), userToken: form.get('userToken') }, id);
    if (error) return error;
    if (row.file_thumb_key) return Response.json({ success: true, existed: true });
    if (viewer === 'user' && row.sender === 'admin' && isLimited(row)) return Response.json({ error: "לא זמין לקובץ מוגבל" }, { status: 403 });
    const t = await storeThumb(env, row.file_key, form);
    if (!t.file_thumb_key && !t.file_meta) return Response.json({ error: "תמונה מקדימה לא תקינה" }, { status: 400 });
    await env.DB.prepare("UPDATE chat_messages SET file_thumb_key = COALESCE(file_thumb_key, ?), file_meta = COALESCE(file_meta, ?) WHERE id = ?").bind(t.file_thumb_key, t.file_meta, id).run();
    return Response.json({ success: true });
}

// ---------- קישורים חתומים ----------
// הקישור: /api/chat/f/<id>/<f|t>/<תפוגה>/<חתימה>. החתימה (HMAC) מבוססת על סוד שנשמר במסד ולא יוצא ממנו.
const LIST_LINK_SECONDS = 6 * 3600;   // קישורים שמגיעים עם רשימת ההודעות
const LINK_BUCKET_SECONDS = 3600;     // מעגלים את התפוגה לשעה, כדי שהקישור לא ישתנה בכל רענון של הצ'אט
const OPEN_LINK_SECONDS = 15 * 60;    // קישור לקובץ מוגבל, שנוצר ברגע הפתיחה
let signKey = null;

async function signingKey(env) {
    if (signKey) return signKey;
    let row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'file_link_secret'").first();
    if (!row || !row.value) {
        const secret = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
        await env.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('file_link_secret', ?, ?) ON CONFLICT(key) DO NOTHING").bind(secret, getIsraelTimeForDB()).run();
        row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'file_link_secret'").first();
    }
    signKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(row.value), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return signKey;
}

async function signature(env, id, kind, exp) {
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env), new TextEncoder().encode(`${id}.${kind}.${exp}`)));
    return btoa(String.fromCharCode(...mac.subarray(0, 18))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function fileLink(env, base, id, kind, seconds, bucket = true) {
    const now = Math.floor(Date.now() / 1000);
    const exp = bucket ? Math.ceil((now + seconds) / LINK_BUCKET_SECONDS) * LINK_BUCKET_SECONDS : now + seconds;
    return `${base}/chat/f/${id}/${kind}/${exp}/${await signature(env, id, kind, exp)}`;
}

// ---------- גישה לפי חיבור (עוגייה) ----------
export const USER_COOKIE = 'sal_s';
export const ADMIN_COOKIE = 'sal_a';
let modeCache = { at: 0, cookie: true };

export async function cookieMode(env) {
    if (Date.now() - modeCache.at < 30000) return modeCache.cookie;
    const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'file_access_cookie'").first().catch(() => null);
    modeCache = { at: Date.now(), cookie: !(r && r.value === '0') };
    return modeCache.cookie;
}
export function resetFileModeCache() { modeCache.at = 0; }

function cookiePath(request) {
    const p = new URL(request.url).pathname;
    const i = p.indexOf('/api/');
    return (i >= 0 ? p.slice(0, i) : '') + '/api';
}
// עוגיית חיבור לקבצים: נגישה רק לשרת (HttpOnly), רק ב-HTTPS ורק לנתיבי ה-API. נמחקת עם סגירת הדפדפן,
// ומתחדשת בכל טעינה של הצ'אט כל עוד החיבור באתר בתוקף
export function sessionCookie(request, name, token) {
    return `${name}=${encodeURIComponent(token)}; Path=${cookiePath(request)}; HttpOnly; Secure; SameSite=Lax`;
}
export function clearCookie(request, name) {
    return `${name}=; Path=${cookiePath(request)}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
function readCookie(request, name) {
    for (const part of (request.headers.get('cookie') || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
    }
    return null;
}
export function withCookies(response, cookies) {
    const r = new Response(response.body, response);
    for (const c of cookies) if (c) r.headers.append('Set-Cookie', c);
    return r;
}

// כתובת ה-API כפי שהדפדפן פנה אליה (למשל https://smti.uk/salamon/api)
function apiBaseOf(request) {
    const url = new URL(request.url);
    const i = url.pathname.indexOf('/api/');
    return url.origin + (i >= 0 ? url.pathname.slice(0, i) : '') + '/api';
}

// פרטי הקובץ + קישורים חתומים. לקובץ מוגבל של הלקוח אין קישור מראש: הוא נוצר רק כשהלקוח פותח (ואז נספרת צפייה)
export async function fileInfoWithLinks(env, request, row, viewer = 'user') {
    const info = fileInfo(row, viewer);
    if (!info || !info.available) return info;
    if (viewer === 'user' && row.sender === 'admin' && isLimited(row)) return info;
    const base = apiBaseOf(request);
    if (await cookieMode(env)) {
        // קישור קבוע; המנהל מסומן ב-a=1 כדי שהבדיקה תיעשה מול חיבור המנהל ולא מול חיבור לקוח באותו דפדפן
        const as = viewer === 'admin' ? '?a=1' : '';
        info.url = `${base}/chat/file/${row.id}${as}`;
        if (info.thumb) info.thumbUrl = `${base}/chat/file/${row.id}/thumb${as}`;
        return info;
    }
    info.url = await fileLink(env, base, row.id, 'f', LIST_LINK_SECONDS);
    if (info.thumb) info.thumbUrl = await fileLink(env, base, row.id, 't', LIST_LINK_SECONDS);
    return info;
}

// POST /api/chat/file-link  { userToken | adminToken, messageId }  - פתיחת קובץ: בדיקת הרשאה, ספירת צפייה וקישור קצר-מועד
export async function handleChatFileLink(request, env) {
    if (!hasFileStorage(env)) return Response.json({ error: "שרת הקבצים לא מחובר" }, { status: 503 });
    const body = await request.json().catch(() => ({}));
    const id = Number(body.messageId);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "חסר מזהה קובץ" }, { status: 400 });
    const { error, viewer, phone, row } = await resolveViewer(env, body, id);
    if (error) return error;

    if (viewer === 'master') await logMaster(env, { phone, action: 'FILE_OPEN', details: row.file_name || '', ip: request.headers.get('cf-connecting-ip') || '', userAgent: request.headers.get('user-agent') || '', tokenId: body.userToken }).catch(() => {});
    if (viewer === 'user' && row.sender === 'admin') {
        const reason = blockReason(row);
        if (reason) return Response.json({ error: BLOCKED_TEXT[reason], code: reason }, { status: 410 });
        // ספירה אטומית, כדי ששתי פתיחות במקביל לא יעברו את המגבלה
        const upd = await env.DB.prepare(`UPDATE chat_messages SET file_views = COALESCE(file_views, 0) + 1, file_last_viewed_at = ?
            WHERE id = ? AND is_deleted = 0 AND (file_max_views IS NULL OR COALESCE(file_views, 0) < file_max_views)`).bind(getIsraelTimeForDB(), id).run();
        if (!upd.meta || !upd.meta.changes) return Response.json({ error: BLOCKED_TEXT.used, code: 'used' }, { status: 410 });
    }
    const base = apiBaseOf(request);
    const limited = viewer === 'user' && row.sender === 'admin' && isLimited(row);
    if (await cookieMode(env)) {
        // קובץ מוגבל: הקישור הקבוע + אישור פתיחה ל-15 דקות (שעובד רק יחד עם חיבור הלקוח)
        const as = viewer === 'admin' ? '?a=1' : '';
        if (!limited) return Response.json({ success: true, url: `${base}/chat/file/${id}${as}`, thumbUrl: row.file_thumb_key ? `${base}/chat/file/${id}/thumb${as}` : undefined });
        const exp = Math.floor(Date.now() / 1000) + OPEN_LINK_SECONDS;
        return Response.json({ success: true, url: `${base}/chat/file/${id}?e=${exp}&g=${await signature(env, id, 'g', exp)}` });
    }
    return Response.json({
        success: true,
        url: limited ? await fileLink(env, base, id, 'f', OPEN_LINK_SECONDS, false) : await fileLink(env, base, id, 'f', LIST_LINK_SECONDS),
        thumbUrl: row.file_thumb_key && !limited ? await fileLink(env, base, id, 't', LIST_LINK_SECONDS) : undefined,
    });
}

// GET /api/chat/f/<id>/<f|t>/<exp>/<sig>  (?dl=1 להורדה)
export async function handleChatFileGet(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/\/api\/chat\/f\/(\d+)\/(f|t)\/(\d+)\/([A-Za-z0-9_-]{20,40})$/);
    if (!m || !hasFileStorage(env)) return new Response('Not Found', { status: 404 });
    // במצב "לפי חיבור" הקישורים החתומים לא פעילים, כדי שקישור שהועבר הלאה לא יעבוד
    if (await cookieMode(env)) return new Response("יש לפתוח את הקובץ מתוך הצ'אט באתר.", { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    const [, idStr, kind, expStr, sig] = m;
    const exp = Number(expStr);
    if (exp < Math.floor(Date.now() / 1000)) return new Response("הקישור פג תוקף. יש לפתוח את הקובץ מחדש מתוך הצ'אט.", { status: 410, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (sig !== await signature(env, Number(idStr), kind, exp)) return new Response('Forbidden', { status: 403 });

    const row = await env.DB.prepare(`SELECT ${FILE_COLUMNS} FROM chat_messages WHERE id = ?`).bind(Number(idStr)).first();
    if (!row || !row.file_key) return new Response('Not Found', { status: 404 });
    // מחיקה, ביטול גישה או פקיעת תוקף חוסמים גם קישור שכבר ניתן
    if (row.is_deleted === 1) return new Response('Gone', { status: 410 });
    if (row.sender === 'admin' && (row.file_max_views === 0 || (row.file_expires_at && isPastIsraelTime(row.file_expires_at)))) return new Response('Gone', { status: 410 });

    return serveObject(request, env, row, kind, `private, max-age=${Math.max(0, exp - Math.floor(Date.now() / 1000))}`);
}

// GET /api/chat/file/<id>[/thumb]  (?a=1 מהמרכז השליטה, ?e=&g= לקובץ מוגבל, ?dl=1 להורדה) - נבדק מול עוגיית החיבור
export async function handleChatFileCookie(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/\/api\/chat\/file\/(\d+)(\/thumb)?$/);
    if (!m || !hasFileStorage(env)) return new Response('Not Found', { status: 404 });
    const text = (msg, status) => new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (!(await cookieMode(env))) return text("יש לפתוח את הקובץ מתוך הצ'אט באתר.", 403);
    const id = Number(m[1]), thumb = !!m[2];
    const asAdmin = url.searchParams.get('a') === '1';
    const creds = asAdmin ? { adminToken: readCookie(request, ADMIN_COOKIE) } : { userToken: readCookie(request, USER_COOKIE) };
    if (!creds.adminToken && !creds.userToken) return text('יש להתחבר לאתר כדי לפתוח את הקובץ.', 401);
    const { error, viewer, row } = await resolveViewer(env, creds, id);
    if (error) return text(error.status === 401 ? 'יש להתחבר לאתר כדי לפתוח את הקובץ.' : 'הקובץ לא נמצא או שאין לך גישה אליו.', error.status);

    if (viewer === 'user' && row.sender === 'admin' && isLimited(row)) {
        // קובץ מוגבל נפתח רק דרך הצ'אט (שם נספרת הצפייה), עם אישור פתיחה בתוקף
        if (thumb) return text('לא זמין', 403);
        const e = Number(url.searchParams.get('e'));
        if (!e || e < Math.floor(Date.now() / 1000) || url.searchParams.get('g') !== await signature(env, id, 'g', e)) return text("יש לפתוח את הקובץ מתוך הצ'אט באתר.", 403);
        if (row.file_max_views === 0 || (row.file_expires_at && isPastIsraelTime(row.file_expires_at))) return text('הגישה לקובץ הסתיימה.', 410);
    }
    return serveObject(request, env, row, thumb ? 't' : 'f', 'private, no-cache');
}

async function serveObject(request, env, row, kind, cacheControl) {
    const url = new URL(request.url);
    const key = kind === 't' ? row.file_thumb_key : row.file_key;
    if (!key) return new Response('Not Found', { status: 404 });
    const obj = await env.FILES.get(key, { range: request.headers });
    if (!obj) return new Response('Not Found', { status: 404 });

    const type = kind === 't' ? ((obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg') : typeOf(row.file_type, row.file_name);
    const inline = INLINE_TYPES.test(type) && url.searchParams.get('dl') !== '1';
    const headers = new Headers();
    headers.set('Content-Type', inline ? type : 'application/octet-stream');
    headers.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(kind === 't' ? 'preview.jpg' : (row.file_name || 'file'))}`);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    headers.set('Cache-Control', cacheControl);
    headers.set('Vary', 'Cookie');
    headers.set('Accept-Ranges', 'bytes');
    if (obj.httpEtag) headers.set('ETag', obj.httpEtag);
    const body = request.method === 'HEAD' ? null : obj.body;
    if (obj.range && request.headers.get('range')) {
        const r = obj.range;
        const offset = 'suffix' in r ? Math.max(0, obj.size - r.suffix) : (r.offset || 0);
        const length = 'suffix' in r ? obj.size - offset : (r.length ?? obj.size - offset);
        headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
        headers.set('Content-Length', String(length));
        return new Response(body, { status: 206, headers });
    }
    headers.set('Content-Length', String(obj.size));
    return new Response(body, { headers });
}

// POST /api/chat/file  { userToken | adminToken, messageId, download }  (גרסה קודמת של האתר: מחזיר את הקובץ עצמו)
// הקובץ נמסר רק למי שמחובר: הלקוח - רק משיחה שלו, המנהל - מכל שיחה.
// פתיחה של הלקוח לקובץ שהמנהל שלח נספרת, ונחסמת כשנגמרו הצפיות או פג התוקף.
export async function handleChatFile(request, env) {
    if (!hasFileStorage(env)) return Response.json({ error: "שרת הקבצים לא מחובר" }, { status: 503 });
    const body = await request.json().catch(() => ({}));
    const id = Number(body.messageId);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "חסר מזהה קובץ" }, { status: 400 });

    const { error, viewer, phone, row } = await resolveViewer(env, body, id);
    if (error) return error;

    // תמונה מקדימה: לא נספרת כצפייה, ולא ניתנת ללקוח על קובץ מוגבל
    if (body.thumb) {
        if (!row.file_thumb_key) return Response.json({ error: "אין תמונה מקדימה" }, { status: 404 });
        if (viewer === 'user' && row.sender === 'admin' && isLimited(row)) return Response.json({ error: "לא זמין לקובץ מוגבל" }, { status: 403 });
        const t = await env.FILES.get(row.file_thumb_key);
        if (!t) return Response.json({ error: "אין תמונה מקדימה" }, { status: 404 });
        return new Response(t.body, { headers: { 'Content-Type': (t.httpMetadata && t.httpMetadata.contentType) || 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }

    if (viewer === 'master') await logMaster(env, { phone, action: 'FILE_OPEN', details: row.file_name || '', ip: request.headers.get('cf-connecting-ip') || '', userAgent: request.headers.get('user-agent') || '', tokenId: body.userToken }).catch(() => {});
    if (viewer === 'user' && row.sender === 'admin') {
        const reason = blockReason(row);
        if (reason) return Response.json({ error: BLOCKED_TEXT[reason], code: reason }, { status: 410 });
        // ספירה אטומית, כדי ששתי פתיחות במקביל לא יעברו את המגבלה
        const upd = await env.DB.prepare(`UPDATE chat_messages SET file_views = COALESCE(file_views, 0) + 1, file_last_viewed_at = ?
            WHERE id = ? AND is_deleted = 0 AND (file_max_views IS NULL OR COALESCE(file_views, 0) < file_max_views)`).bind(getIsraelTimeForDB(), id).run();
        if (!upd.meta || !upd.meta.changes) return Response.json({ error: "הקובץ כבר נצפה במספר הפעמים המותר", code: 'used' }, { status: 410 });
    }

    const obj = await env.FILES.get(row.file_key);
    if (!obj) return Response.json({ error: "הקובץ לא נמצא בשרת הקבצים" }, { status: 404 });

    const type = typeOf(row.file_type, row.file_name);
    const inline = INLINE_TYPES.test(type) && !body.download;
    const headers = new Headers();
    headers.set('Content-Type', inline ? type : 'application/octet-stream');
    headers.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.file_name || 'file')}`);
    headers.set('Content-Length', String(obj.size));
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    headers.set('Cache-Control', 'no-store');
    return new Response(obj.body, { headers });
}

// הקובץ כצרופה למייל (Resend). רק לקובץ בלי מגבלות, ועד 10MB
export async function emailAttachment(env, row) {
    if (!row || !row.file_key || !hasFileStorage(env) || isLimited(row) || (row.file_size || 0) > MAX_EMAIL_ATTACHMENT) return null;
    const obj = await env.FILES.get(row.file_key);
    if (!obj) return null;
    const bytes = new Uint8Array(await obj.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { filename: row.file_name || 'file', content: btoa(bin) };
}
