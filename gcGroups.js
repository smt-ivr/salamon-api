// gcGroups.js
// הצ'אט הקבוצתי: קבוצות, חברים, הודעות, קבצים, תגובות, עריכה עם היסטוריה, מחיקה, הצמדה, חיפוש,
// אישורי קריאה, הזמנות ופיקוח. כל ההגדרות נקבעות לכל קבוצה בנפרד.
// משתתפים: חשבונות הצ'אט (a:<מזהה>) והמנהל הראשי ממרכז השליטה (admin).

import { isMainAdmin } from './adminAuth.js';
import { authenticateUser } from './auth.js';
import { readUpload, storeFile, storeThumb, removeFiles, typeOf } from './chatFiles.js';
import {
    json, err, body, randomId, sign, apiBase, actorOf, gcSettings, publicAccount, ADMIN_NAME, COLORS,
    getIsraelTimeForDB, getFutureIsraelTimeForDB, isPastIsraelTime,
} from './gcCore.js';
import { notifyGroup, socketTicket } from './gcRealtime.js';

const PAGE = 60;
const TYPING_SECONDS = 7;
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '✅'];

// ---------- הגדרות קבוצה ----------

export const GROUP_DEFAULTS = {
    visibility: 'private',          // private: רק מי שצורף/הוזמן | request: כולם רואים ומבקשים | public: כולם רואים ומצטרפים
    joinApproval: false,            // מי שמצטרף (ציבורי או בהזמנה) צריך אישור
    membersCanInvite: false,        // גם חברים רגילים יוצרים קישורי הזמנה
    whoCanPost: 'all',              // all | moderators (ערוץ הודעות)
    allowFiles: true,
    maxFileMb: 20,
    slowModeSeconds: 0,
    maxMessageLength: 2000,
    allowReplies: true,
    allowReactions: true,
    allowEditOwn: true,
    editWindowMinutes: 0,           // 0 = בלי הגבלת זמן
    editHistory: 'all',             // מי רואה מה שונה בהודעה: all | moderators | none
    allowDeleteOwn: true,
    deleteWindowMinutes: 0,
    deletedPlaceholder: true,       // להשאיר "ההודעה נמחקה" במקום ההודעה
    moderatorsSeeDeleted: true,     // מפקחים רואים את התוכן שנמחק ויכולים לשחזר
    showMembers: 'all',             // all | moderators
    readReceipts: true,             // "נקרא ע״י"
    showOnline: true,
    hours: { enabled: false, mode: 'readonly', exemptModerators: true, days: [0, 1, 2, 3, 4, 5, 6].map(d => ({ on: d !== 6, from: '08:00', to: '22:00' })) },
    moderatorPerms: { approve: true, add: true, remove: true, ban: true, mute: true, deleteMessages: true, pin: true, invites: true, editSettings: false, viewLog: true },
    welcome: '',
};

const bool = (v, d) => v === undefined ? d : !!v;
const pick = (v, list, d) => list.includes(v) ? v : d;
const num = (v, min, max, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const hhmm = (v, d) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? v : d;

export function cleanSettings(input = {}, base = GROUP_DEFAULTS) {
    const s = { ...GROUP_DEFAULTS, ...base }, i = input || {};
    const out = {
        visibility: pick(i.visibility ?? s.visibility, ['private', 'request', 'public'], 'private'),
        joinApproval: bool(i.joinApproval, s.joinApproval),
        membersCanInvite: bool(i.membersCanInvite, s.membersCanInvite),
        whoCanPost: pick(i.whoCanPost ?? s.whoCanPost, ['all', 'moderators'], 'all'),
        allowFiles: bool(i.allowFiles, s.allowFiles),
        maxFileMb: num(i.maxFileMb ?? s.maxFileMb, 1, 20, 20),
        slowModeSeconds: num(i.slowModeSeconds ?? s.slowModeSeconds, 0, 3600, 0),
        maxMessageLength: num(i.maxMessageLength ?? s.maxMessageLength, 50, 4000, 2000),
        allowReplies: bool(i.allowReplies, s.allowReplies),
        allowReactions: bool(i.allowReactions, s.allowReactions),
        allowEditOwn: bool(i.allowEditOwn, s.allowEditOwn),
        editWindowMinutes: num(i.editWindowMinutes ?? s.editWindowMinutes, 0, 10080, 0),
        editHistory: pick(i.editHistory ?? s.editHistory, ['all', 'moderators', 'none'], 'all'),
        allowDeleteOwn: bool(i.allowDeleteOwn, s.allowDeleteOwn),
        deleteWindowMinutes: num(i.deleteWindowMinutes ?? s.deleteWindowMinutes, 0, 10080, 0),
        deletedPlaceholder: bool(i.deletedPlaceholder, s.deletedPlaceholder),
        moderatorsSeeDeleted: bool(i.moderatorsSeeDeleted, s.moderatorsSeeDeleted),
        showMembers: pick(i.showMembers ?? s.showMembers, ['all', 'moderators'], 'all'),
        readReceipts: bool(i.readReceipts, s.readReceipts),
        showOnline: bool(i.showOnline, s.showOnline),
        welcome: String(i.welcome ?? s.welcome ?? '').slice(0, 1000),
    };
    const h = i.hours || {}, bh = s.hours || GROUP_DEFAULTS.hours;
    out.hours = {
        enabled: bool(h.enabled, bh.enabled),
        mode: pick(h.mode ?? bh.mode, ['readonly', 'closed'], 'readonly'),
        exemptModerators: bool(h.exemptModerators, bh.exemptModerators),
        days: [0, 1, 2, 3, 4, 5, 6].map(d => {
            const x = (h.days || [])[d] || {}, b = (bh.days || [])[d] || GROUP_DEFAULTS.hours.days[d];
            return { on: bool(x.on, b.on), from: hhmm(x.from ?? b.from, '08:00'), to: hhmm(x.to ?? b.to, '22:00') };
        }),
    };
    const mp = i.moderatorPerms || {}, bmp = s.moderatorPerms || GROUP_DEFAULTS.moderatorPerms;
    out.moderatorPerms = {};
    for (const k of Object.keys(GROUP_DEFAULTS.moderatorPerms)) out.moderatorPerms[k] = bool(mp[k], bmp[k] ?? GROUP_DEFAULTS.moderatorPerms[k]);
    return out;
}
function parseSettings(raw) { try { return cleanSettings(JSON.parse(raw || '{}')); } catch (e) { return cleanSettings({}); } }

// שעות פעילות לפי שעון ישראל
export function hoursState(settings) {
    const h = settings.hours;
    if (!h || !h.enabled) return { open: true };
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    const now = `${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
    const d = h.days[day] || {};
    const open = !!d.on && (d.from <= d.to ? now >= d.from && now < d.to : now >= d.from || now < d.to);
    let next = '';
    if (!open) for (let k = 0; k < 8; k++) {
        const dd = h.days[(day + k) % 7];
        if (!dd || !dd.on || (k === 0 && now >= dd.from)) continue;
        next = `${k === 0 ? 'היום' : k === 1 ? 'מחר' : `ביום ${DAYS[(day + k) % 7]}`} ב-${dd.from}`;
        break;
    }
    return { open, mode: h.mode, next, today: d.on ? `${d.from}–${d.to}` : 'סגור היום' };
}

// ---------- הרשאות ----------

const isBanned = m => m && (m.status === 'banned' && (!m.banned_until || !isPastIsraelTime(m.banned_until)));
const isMuted = m => m && m.muted_until && !isPastIsraelTime(m.muted_until);

async function loadGroup(env, id) {
    const g = await env.DB.prepare("SELECT * FROM gc_groups WHERE id = ?").bind(Number(id) || 0).first();
    if (g) g.settings = parseSettings(g.settings);
    return g;
}
const loadMember = (env, gid, key) => env.DB.prepare("SELECT * FROM gc_members WHERE group_id = ? AND member_key = ?").bind(gid, key).first();

// כל מה שהמשתתף רשאי לעשות בקבוצה
export function permsFor(actor, member, group) {
    const s = group.settings, mp = s.moderatorPerms;
    const hours = hoursState(s);
    const full = role => {
        const p = { read: true, post: true, files: s.allowFiles, reply: s.allowReplies, react: s.allowReactions, editOwn: true, deleteOwn: true, invite: true, moderator: true, manage: true, role, hours, seeMembers: true, seeHistory: true, seeDeleted: true };
        for (const k of Object.keys(mp)) p[k] = true;
        return p;
    };
    if (actor.type === 'admin') return full('admin');
    if (!member || group.archived) return { read: false, status: group.archived ? 'archived' : 'none' };
    // חסימה זמנית שפג תוקפה: החבר חוזר להיות פעיל
    if (member.status === 'banned' && !isBanned(member)) member.status = 'active';
    if (member.status !== 'active') return { read: false, status: member.status };
    if (member.role === 'owner') return full('owner');
    const mod = member.role === 'moderator';
    const closed = !hours.open && !(mod && s.hours.exemptModerators);
    if (closed && s.hours.mode === 'closed') return { read: false, status: 'closed', hours };
    const post = !closed && !isMuted(member) && (s.whoCanPost === 'all' || mod);
    const p = {
        read: true, post, files: post && s.allowFiles, reply: s.allowReplies, react: s.allowReactions && !closed && !isMuted(member),
        editOwn: s.allowEditOwn, deleteOwn: s.allowDeleteOwn, moderator: mod, manage: false, role: member.role, hours,
        muted: isMuted(member) ? member.muted_until : null,
        seeMembers: s.showMembers === 'all' || mod, seeHistory: s.editHistory === 'all' || (s.editHistory === 'moderators' && mod),
        seeDeleted: mod && s.moderatorsSeeDeleted,
        invite: (mod && mp.invites) || s.membersCanInvite,
    };
    for (const k of Object.keys(mp)) p[k] = mod && !!mp[k];
    return p;
}

let migrated = false;
async function access(env, b, groupId) {
    // העברה חד-פעמית של הקבוצות מהגרסה הקודמת
    if (!migrated) { migrated = true; await migrateOldGroups(env).catch(e => console.error('gc migrate', e)); }
    const s = await gcSettings(env);
    if (s.groups_enabled === '0' && !(b.adminToken && await isMainAdmin(env, b.adminToken))) return { error: err('הצ\'אט הקבוצתי כבוי כרגע', 503) };
    const actor = await actorOf(env, b);
    if (!actor) return { error: err('החיבור פג תוקף, יש להתחבר מחדש', 401) };
    if (groupId === undefined) return { actor, settings: s };
    const group = await loadGroup(env, groupId);
    if (!group) return { error: err('הקבוצה לא נמצאה', 404) };
    const member = actor.type === 'admin' ? null : await loadMember(env, group.id, actor.key);
    return { actor, group, member, perms: permsFor(actor, member, group), settings: s };
}

function denyText(perms) {
    return { banned: 'נחסמת בקבוצה הזו', pending: 'הבקשה שלך להצטרף ממתינה לאישור', closed: `הקבוצה סגורה עכשיו${perms.hours && perms.hours.next ? ` · תיפתח ${perms.hours.next}` : ''}`, archived: 'הקבוצה הועברה לארכיון' }[perms.status] || 'אין לך גישה לקבוצה הזו';
}

async function log(env, gid, actor, action, target = '', details = '') {
    await env.DB.prepare("INSERT INTO gc_log (group_id, actor, actor_name, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(gid, actor.key, actor.type === 'admin' ? ADMIN_NAME : actor.name || '', action, target, String(details || '').slice(0, 500), getIsraelTimeForDB()).run().catch(() => {});
}

async function systemMessage(env, gid, text) {
    const now = getIsraelTimeForDB();
    const r = await env.DB.prepare("INSERT INTO gc_messages (group_id, sender_key, sender_name, text, kind, created_at) VALUES (?, 'system', '', ?, 'system', ?)").bind(gid, text, now).run();
    await env.DB.prepare("UPDATE gc_groups SET last_message_id = ?, updated_at = ? WHERE id = ?").bind(r.meta.last_row_id, now, gid).run();
}

// ---------- קבצים: קישור חתום ומוגבל בזמן ----------

async function fileLinks(env, request, row) {
    const exp = Math.ceil((Date.now() / 1000 + 6 * 3600) / 3600) * 3600;
    const base = apiBase(request);
    const out = { url: `${base}/gc/f/${row.id}/f/${exp}/${await sign(env, `${row.id}.f.${exp}`)}` };
    if (row.file_thumb_key) out.thumbUrl = `${base}/gc/f/${row.id}/t/${exp}/${await sign(env, `${row.id}.t.${exp}`)}`;
    return out;
}

export async function handleGcFileGet(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/\/api\/gc\/f\/(\d+)\/(f|t)\/(\d+)\/([A-Za-z0-9_-]{20,40})$/);
    if (!m) return new Response('Not Found', { status: 404 });
    const [, idStr, kind, expStr, s] = m;
    const exp = Number(expStr);
    if (exp < Date.now() / 1000) return new Response("הקישור פג תוקף. יש לפתוח את הקובץ מחדש מתוך הצ'אט.", { status: 410, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (s !== await sign(env, `${idStr}.${kind}.${exp}`)) return new Response('Forbidden', { status: 403 });
    const row = await env.DB.prepare("SELECT * FROM gc_messages WHERE id = ?").bind(Number(idStr)).first();
    if (!row || !row.file_key || row.is_deleted === 1) return new Response('Gone', { status: 410 });
    const key = kind === 't' ? row.file_thumb_key : row.file_key;
    if (!key) return new Response('Not Found', { status: 404 });
    const obj = await env.FILES.get(key, { range: request.headers });
    if (!obj) return new Response('Not Found', { status: 404 });
    const type = kind === 't' ? ((obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg') : typeOf(row.file_type, row.file_name);
    const inline = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|application\/pdf|audio\/|video\/|text\/plain)/.test(type) && url.searchParams.get('dl') !== '1';
    const headers = new Headers({
        'Content-Type': inline ? type : 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(kind === 't' ? 'preview.jpg' : (row.file_name || 'file'))}`,
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': `private, max-age=${Math.max(0, exp - Math.floor(Date.now() / 1000))}`, 'Accept-Ranges': 'bytes',
    });
    const b = request.method === 'HEAD' ? null : obj.body;
    if (obj.range && request.headers.get('range')) {
        const r = obj.range;
        const offset = 'suffix' in r ? Math.max(0, obj.size - r.suffix) : (r.offset || 0);
        const length = 'suffix' in r ? obj.size - offset : (r.length ?? obj.size - offset);
        headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
        headers.set('Content-Length', String(length));
        return new Response(b, { status: 206, headers });
    }
    headers.set('Content-Length', String(obj.size));
    return new Response(b, { headers });
}

function preview(row) {
    if (!row) return '';
    if (row.is_deleted === 1) return 'ההודעה נמחקה';
    const file = row.file_name ? `📎 ${row.file_name}` : '';
    return (row.text ? (file ? `${file} · ${row.text}` : row.text) : file).slice(0, 140);
}
const minutesSince = t => (Date.parse(getIsraelTimeForDB().replace(' ', 'T') + 'Z') - Date.parse(String(t).replace(' ', 'T') + 'Z')) / 60000;

// ---------- רשימות ----------

// POST /api/gc/groups - הקבוצות שלי וקבוצות שאפשר להצטרף אליהן
export async function handleGcGroups(request, env) {
    const b = await body(request);
    const { error, actor, settings } = await access(env, b);
    if (error) return error;
    const mine = actor.type === 'admin'
        ? (await env.DB.prepare("SELECT g.*, 'admin' AS role, 'active' AS status, 0 AS last_read_id, 0 AS muted_notify FROM gc_groups g WHERE g.archived = 0 ORDER BY g.last_message_id DESC").all()).results || []
        : (await env.DB.prepare(`SELECT g.*, m.role, m.status, m.last_read_id, m.banned_until, m.muted_notify FROM gc_members m JOIN gc_groups g ON g.id = m.group_id
            WHERE m.member_key = ? AND g.archived = 0 AND m.status IN ('active', 'pending', 'banned') ORDER BY g.last_message_id DESC`).bind(actor.key).all()).results || [];
    const ids = mine.map(g => g.last_message_id).filter(Boolean);
    const last = {};
    for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90);
        const { results } = await env.DB.prepare(`SELECT id, sender_name, text, file_name, is_deleted, kind, created_at FROM gc_messages WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all();
        for (const r of results || []) last[r.id] = r;
    }
    const groups = [];
    for (const g of mine) {
        const s = parseSettings(g.settings);
        const banned = isBanned(g);
        const active = g.status === 'active' || (g.status === 'banned' && !banned);
        let unread = 0, mention = false;
        if (active && actor.type !== 'admin') {
            const r = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(text LIKE ?) AS m FROM gc_messages WHERE group_id = ? AND id > ? AND is_deleted = 0 AND kind = 'msg' AND sender_key != ?")
                .bind(`%@${actor.name}%`, g.id, g.last_read_id || 0, actor.key).first();
            unread = r ? r.n || 0 : 0; mention = !!(r && r.m);
        }
        const l = last[g.last_message_id];
        groups.push({
            id: g.id, name: g.name, description: g.description, color: g.color, role: g.role, status: banned ? 'banned' : active ? 'active' : g.status,
            unread, mention, muted: !!g.muted_notify, announce: s.whoCanPost === 'moderators', hours: hoursState(s),
            last: l && active ? { sender: l.kind === 'system' ? '' : l.sender_name, text: preview(l), at: l.created_at } : null,
        });
    }
    let discover = [];
    if (actor.type === 'account') {
        const joined = new Set(mine.map(g => g.id));
        const { results } = await env.DB.prepare("SELECT g.id, g.name, g.description, g.color, g.settings, (SELECT COUNT(*) FROM gc_members m WHERE m.group_id = g.id AND m.status = 'active') AS members FROM gc_groups g WHERE g.archived = 0").all();
        discover = (results || []).filter(g => !joined.has(g.id)).map(g => ({ ...g, s: parseSettings(g.settings) })).filter(g => g.s.visibility !== 'private')
            .map(g => ({ id: g.id, name: g.name, description: g.description, color: g.color, members: g.members, join: g.s.visibility === 'request' || g.s.joinApproval ? 'request' : 'open' }));
    }
    return json({ success: true, groups, discover, canCreate: actor.type === 'admin' || settings.gc_group_creation === 'all' });
}

// POST /api/gc/group/create { name, description, color } - כשההגדרה מאפשרת לכל חשבון ליצור קבוצות (היוצר הוא הבעלים)
export async function handleGcCreate(request, env) {
    const b = await body(request);
    const { error, actor, settings } = await access(env, b);
    if (error) return error;
    if (actor.type !== 'admin' && settings.gc_group_creation !== 'all') return err('רק ההנהלה יוצרת קבוצות', 403);
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) return err('חסר שם לקבוצה');
    const now = getIsraelTimeForDB();
    const r = await env.DB.prepare("INSERT INTO gc_groups (name, description, color, settings, archived, last_message_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)")
        .bind(name, String(b.description || '').slice(0, 300), COLORS.includes(b.color) ? b.color : COLORS[0], JSON.stringify(cleanSettings(b.settings || {})), actor.key, now, now).run();
    const id = r.meta.last_row_id;
    if (actor.type === 'account') await env.DB.prepare("INSERT INTO gc_members (group_id, member_key, role, status, display_name, joined_at, added_by, last_read_id) VALUES (?, ?, 'owner', 'active', ?, ?, 'self', 0)").bind(id, actor.key, actor.name, now).run();
    await systemMessage(env, id, `הקבוצה "${name}" נוצרה`);
    await log(env, id, actor, 'CREATE', '', name);
    return json({ success: true, id });
}

// POST /api/gc/group/open { groupId }
export async function handleGcOpen(request, env) {
    const b = await body(request);
    const { error, actor, group, member, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.read) return err(denyText(perms), 403, { code: perms.status || 'none' });
    const s = group.settings;
    let members = [];
    if (perms.seeMembers) {
        const since = getFutureIsraelTimeForDB(-1.5);
        const { results } = await env.DB.prepare(`SELECT m.member_key, m.role, m.display_name, m.muted_until, m.last_seen_at, a.color, a.username FROM gc_members m LEFT JOIN gc_accounts a ON 'a:' || a.id = m.member_key
            WHERE m.group_id = ? AND m.status = 'active' ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, m.display_name`).bind(group.id).all();
        members = (results || []).map(m => ({ key: m.member_key, name: m.display_name, role: m.role, color: m.color || '', username: m.username || '', online: s.showOnline && !!m.last_seen_at && m.last_seen_at > since, muted: isMuted(m) ? m.muted_until : null }));
    }
    const pinned = (await env.DB.prepare("SELECT id, sender_name, text, file_name, created_at FROM gc_messages WHERE group_id = ? AND pinned = 1 AND is_deleted = 0 ORDER BY id DESC LIMIT 30").bind(group.id).all()).results || [];
    const counts = await env.DB.prepare("SELECT SUM(status = 'active') AS active, SUM(status = 'pending') AS pending FROM gc_members WHERE group_id = ?").bind(group.id).first();
    return json({
        success: true,
        group: { id: group.id, name: group.name, description: group.description, color: group.color, welcome: s.welcome, announce: s.whoCanPost === 'moderators', maxMessageLength: s.maxMessageLength, maxFileMb: s.maxFileMb, slowModeSeconds: s.slowModeSeconds, editWindowMinutes: s.editWindowMinutes, deleteWindowMinutes: s.deleteWindowMinutes, readReceipts: s.readReceipts, reactions: s.allowReactions ? REACTIONS : [] },
        settings: perms.manage || perms.editSettings ? s : undefined,
        me: { key: actor.key, name: actor.type === 'admin' ? ADMIN_NAME : (member.display_name || actor.name), role: perms.role, perms, notifyMuted: !!(member && member.muted_notify), lastRead: member ? member.last_read_id || 0 : 0 },
        members, memberCount: counts ? counts.active || 0 : 0, pendingCount: perms.approve ? (counts ? counts.pending || 0 : 0) : 0,
        pinned: pinned.map(p => ({ id: p.id, sender: p.sender_name, text: preview({ ...p, is_deleted: 0 }), at: p.created_at })),
    });
}

// POST /api/gc/messages { groupId, beforeId? }
export async function handleGcMessages(request, env) {
    const b = await body(request);
    const { error, actor, group, member, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.read) return err(denyText(perms), 403, { code: perms.status || 'none' });
    const s = group.settings;
    const q = b.beforeId
        ? env.DB.prepare(`SELECT * FROM gc_messages WHERE group_id = ? AND id < ? ORDER BY id DESC LIMIT ${PAGE + 1}`).bind(group.id, Number(b.beforeId))
        : env.DB.prepare(`SELECT * FROM gc_messages WHERE group_id = ? ORDER BY id DESC LIMIT ${PAGE + 1}`).bind(group.id);
    const rows = (await q.all()).results || [];
    const hasMore = rows.length > PAGE;
    const list = rows.slice(0, PAGE).reverse();
    const ids = list.map(r => r.id);
    const marks = ids.map(() => '?').join(',');
    const [replyRows, reactionRows, hiddenRows, reads] = ids.length ? await Promise.all([
        (async () => { const r = [...new Set(list.map(x => x.reply_to).filter(Boolean))]; return r.length ? (await env.DB.prepare(`SELECT id, sender_name, text, file_name, is_deleted FROM gc_messages WHERE id IN (${r.map(() => '?').join(',')})`).bind(...r).all()).results || [] : []; })(),
        s.allowReactions ? env.DB.prepare(`SELECT message_id, emoji, member_key FROM gc_reactions WHERE message_id IN (${marks})`).bind(...ids).all().then(r => r.results || []) : [],
        member ? env.DB.prepare(`SELECT message_id FROM gc_hidden WHERE member_key = ? AND message_id IN (${marks})`).bind(actor.key, ...ids).all().then(r => r.results || []) : [],
        s.readReceipts ? env.DB.prepare("SELECT member_key, last_read_id FROM gc_members WHERE group_id = ? AND status = 'active'").bind(group.id).all().then(r => r.results || []) : [],
    ]) : [[], [], [], []];
    const replies = Object.fromEntries(replyRows.map(r => [r.id, { id: r.id, sender: r.sender_name, text: preview(r) }]));
    const hidden = new Set(hiddenRows.map(r => r.message_id));
    const reacts = {};
    for (const r of reactionRows) { const x = (reacts[r.message_id] = reacts[r.message_id] || {}); (x[r.emoji] = x[r.emoji] || []).push(r.member_key); }
    const messages = [];
    for (const r of list) {
        if (hidden.has(r.id)) continue;
        const mine = r.sender_key === actor.key;
        const deleted = r.is_deleted === 1;
        if (deleted && !s.deletedPlaceholder && !perms.seeDeleted) continue;
        const m = {
            id: r.id, kind: r.kind, sender: r.sender_name, senderKey: r.kind === 'system' ? '' : r.sender_key, senderRole: r.sender_role || '', mine, at: r.created_at,
            text: deleted ? '' : r.text, deleted, deletedBy: deleted ? (r.deleted_by === r.sender_key ? 'self' : 'mod') : undefined,
            deletedText: deleted && perms.seeDeleted ? r.deleted_text || '' : undefined, deletedFile: deleted && perms.seeDeleted ? r.file_name || '' : undefined,
            edited: !deleted && r.edit_count > 0, editCount: r.edit_count || 0, editedAt: r.edited_at, canSeeHistory: !deleted && r.edit_count > 0 && (perms.seeHistory || mine && s.editHistory !== 'none'),
            pinned: r.pinned === 1, replyTo: r.reply_to ? (replies[r.reply_to] || null) : null,
            canEdit: !deleted && r.kind === 'msg' && !!r.text && mine && perms.editOwn && (!s.editWindowMinutes || minutesSince(r.created_at) <= s.editWindowMinutes),
            canDelete: !deleted && r.kind === 'msg' && ((mine && perms.deleteOwn && (!s.deleteWindowMinutes || minutesSince(r.created_at) <= s.deleteWindowMinutes)) || !!perms.deleteMessages),
            canRestore: deleted && !!perms.seeDeleted && !!perms.deleteMessages,
            reactions: reacts[r.id] ? Object.entries(reacts[r.id]).map(([emoji, keys]) => ({ emoji, count: keys.length, mine: keys.includes(actor.key) })) : [],
        };
        if (mine && s.readReceipts && r.kind === 'msg') m.readBy = reads.filter(x => x.member_key !== actor.key && (x.last_read_id || 0) >= r.id).length;
        if (r.file_key && !deleted) {
            let meta; try { meta = r.file_meta ? JSON.parse(r.file_meta) : undefined; } catch (e) {}
            m.file = { name: r.file_name, type: typeOf(r.file_type, r.file_name), size: r.file_size, thumb: !!r.file_thumb_key, meta, available: true, ...(await fileLinks(env, request, r)) };
        }
        messages.push(m);
    }
    const typing = ((await env.DB.prepare("SELECT display_name FROM gc_members WHERE group_id = ? AND member_key != ? AND typing_at > ?").bind(group.id, actor.key, getFutureIsraelTimeForDB(-TYPING_SECONDS / 60)).all()).results || []).map(r => r.display_name);
    if (member) await env.DB.prepare("UPDATE gc_members SET last_seen_at = ? WHERE group_id = ? AND member_key = ?").bind(getIsraelTimeForDB(), group.id, actor.key).run();
    return json({ success: true, messages, hasMore, typing, perms: { post: perms.post, files: perms.files, react: perms.react, muted: perms.muted || null, hours: perms.hours } });
}

// ---------- כתיבה ----------

async function canSendNow(group, member, perms) {
    if (!perms.post) {
        if (perms.muted) return 'הושתקת בקבוצה הזו';
        if (perms.hours && !perms.hours.open) return `הכתיבה בקבוצה סגורה עכשיו (שעות היום: ${perms.hours.today})${perms.hours.next ? ` · תיפתח ${perms.hours.next}` : ''}`;
        if (group.settings.whoCanPost === 'moderators') return 'רק המפקחים כותבים בקבוצה הזו';
        return 'אין לך הרשאה לכתוב בקבוצה הזו';
    }
    const slow = group.settings.slowModeSeconds;
    if (slow && member && !perms.moderator && !perms.manage && member.last_post_at) {
        const wait = Math.ceil(slow - minutesSince(member.last_post_at) * 60);
        if (wait > 0) return `אפשר לשלוח הודעה נוספת בעוד ${wait} שניות`;
    }
    return null;
}

async function insertMessage(env, group, actor, member, f) {
    const now = getIsraelTimeForDB();
    const name = actor.type === 'admin' ? ADMIN_NAME : (member && member.display_name) || actor.name;
    const role = actor.type === 'admin' ? 'admin' : member ? member.role : '';
    const r = await env.DB.prepare(`INSERT INTO gc_messages (group_id, sender_key, sender_name, sender_role, text, reply_to, file_key, file_name, file_type, file_size, file_thumb_key, file_meta, kind, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'msg', ?)`)
        .bind(group.id, actor.key, name, role, f.text || '', f.replyTo || null, f.file_key || null, f.file_name || null, f.file_type || null, f.file_size || null, f.file_thumb_key || null, f.file_meta || null, now).run();
    const id = r.meta.last_row_id;
    await env.DB.batch([
        env.DB.prepare("UPDATE gc_groups SET last_message_id = ?, updated_at = ? WHERE id = ?").bind(id, now, group.id),
        ...(member ? [env.DB.prepare("UPDATE gc_members SET last_post_at = ?, typing_at = NULL, last_read_id = MAX(COALESCE(last_read_id, 0), ?) WHERE group_id = ? AND member_key = ?").bind(now, id, group.id, actor.key)] : []),
    ]);
    await notifyGroup(env, group.id, { t: 'msg', id });
    return { id, at: now };
}

async function validReply(env, gid, id) {
    if (!id) return null;
    const r = await env.DB.prepare("SELECT id FROM gc_messages WHERE id = ? AND group_id = ?").bind(Number(id), gid).first();
    return r ? r.id : null;
}

export async function handleGcSend(request, env) {
    const b = await body(request);
    const { error, actor, group, member, perms } = await access(env, b, b.groupId);
    if (error) return error;
    const why = await canSendNow(group, member, perms);
    if (why) return err(why, 403);
    const text = String(b.text || '').replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
    if (!text) return err('לא ניתן לשלוח הודעה ריקה');
    if (text.length > group.settings.maxMessageLength) return err(`ההודעה ארוכה מדי (עד ${group.settings.maxMessageLength} תווים)`);
    const replyTo = perms.reply ? await validReply(env, group.id, b.replyTo) : null;
    return json({ success: true, ...(await insertMessage(env, group, actor, member, { text, replyTo })) });
}

export async function handleGcSendFile(request, env) {
    const { form, file, error: bad } = await readUpload(request, env);
    if (bad) return bad;
    const { error, actor, group, member, perms } = await access(env, { adminToken: form.get('adminToken'), token: form.get('token') }, form.get('groupId'));
    if (error) return error;
    const why = await canSendNow(group, member, perms);
    if (why) return err(why, 403);
    if (!perms.files) return err('אין הרשאה לשלוח קבצים בקבוצה הזו', 403);
    if (file.size > group.settings.maxFileMb * 1024 * 1024) return err(`הקובץ גדול מדי (עד ${group.settings.maxFileMb}MB בקבוצה הזו)`, 413);
    const text = String(form.get('text') || '').trim().slice(0, group.settings.maxMessageLength);
    const f = await storeFile(env, `gc-${group.id}`, file);
    const th = await storeThumb(env, f.file_key, form).catch(() => ({ file_thumb_key: null, file_meta: null }));
    const replyTo = perms.reply ? await validReply(env, group.id, form.get('replyTo')) : null;
    return json({ success: true, ...(await insertMessage(env, group, actor, member, { text, replyTo, ...f, ...th })) });
}

export async function handleGcFileThumb(request, env) {
    let form;
    try { form = await request.formData(); } catch (e) { return err('בקשה לא תקינה'); }
    const row = await env.DB.prepare("SELECT * FROM gc_messages WHERE id = ?").bind(Number(form.get('messageId')) || 0).first();
    if (!row || !row.file_key) return err('הקובץ לא נמצא', 404);
    const { error, perms } = await access(env, { adminToken: form.get('adminToken'), token: form.get('token') }, row.group_id);
    if (error) return error;
    if (!perms.read) return err('אין גישה', 403);
    if (row.file_thumb_key) return json({ success: true, existed: true });
    const t = await storeThumb(env, row.file_key, form);
    await env.DB.prepare("UPDATE gc_messages SET file_thumb_key = COALESCE(file_thumb_key, ?), file_meta = COALESCE(file_meta, ?) WHERE id = ?").bind(t.file_thumb_key, t.file_meta, row.id).run();
    return json({ success: true });
}

async function messageAccess(env, b) {
    const row = await env.DB.prepare("SELECT * FROM gc_messages WHERE id = ?").bind(Number(b.messageId) || 0).first();
    if (!row) return { error: err('ההודעה לא נמצאה', 404) };
    const a = await access(env, b, row.group_id);
    if (!a.error && !a.perms.read) return { error: err(denyText(a.perms), 403) };
    return { ...a, row };
}

// לאתר עכשיו סלומון: האם להציג קישור ל"קבוצות", וכמה הודעות לא נקראו (לפי החשבון שמחובר לטלפון)
export async function handleGcSiteBadge(request, env) {
    const b = await body(request);
    const s = await gcSettings(env);
    if (s.groups_enabled === '0') return json({ success: true, show: false });
    const u = await authenticateUser(env.DB, b.userToken);
    if (!u || u.is_master) return json({ success: true, show: false });
    const a = await env.DB.prepare("SELECT * FROM gc_accounts WHERE linked_phone = ? AND status = 'active'").bind(u.phone).first();
    if (!a) return json({ success: true, show: s.gc_salamon_login !== '0' && s.gc_registration !== 'closed' && !!(await env.DB.prepare("SELECT id FROM gc_groups WHERE archived = 0 AND (settings LIKE '%\"visibility\":\"public\"%' OR settings LIKE '%\"visibility\":\"request\"%') LIMIT 1").first()), unread: 0 });
    const key = 'a:' + a.id;
    const { results } = await env.DB.prepare("SELECT m.group_id, m.last_read_id, m.muted_notify FROM gc_members m JOIN gc_groups g ON g.id = m.group_id WHERE m.member_key = ? AND m.status = 'active' AND g.archived = 0").bind(key).all();
    let unread = 0;
    for (const m of results || []) {
        if (m.muted_notify) continue;
        const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM gc_messages WHERE group_id = ? AND id > ? AND is_deleted = 0 AND kind = 'msg' AND sender_key != ?").bind(m.group_id, m.last_read_id || 0, key).first();
        unread += r ? r.n || 0 : 0;
    }
    return json({ success: true, show: true, unread });
}

// קישור חדש לקובץ (כשהקישור שהגיע עם ההודעה עומד לפוג)
export async function handleGcFileLink(request, env) {
    const b = await body(request);
    const { error, row } = await messageAccess(env, b);
    if (error) return error;
    if (!row.file_key || row.is_deleted === 1) return err('הקובץ לא נמצא', 404);
    return json({ success: true, ...(await fileLinks(env, request, row)) });
}

// עריכה: הנוסח הקודם נשמר בהיסטוריה
export async function handleGcEdit(request, env) {
    const b = await body(request);
    const { error, actor, group, perms, row } = await messageAccess(env, b);
    if (error) return error;
    const s = group.settings;
    if (row.sender_key !== actor.key || !perms.editOwn || row.is_deleted === 1 || row.kind !== 'msg') return err('אי אפשר לערוך את ההודעה הזו', 403);
    if (s.editWindowMinutes && minutesSince(row.created_at) > s.editWindowMinutes) return err(`אפשר לערוך הודעה רק ${s.editWindowMinutes} דקות אחרי השליחה`, 403);
    const text = String(b.text || '').replace(/\r\n/g, '\n').trim();
    if (!text || text.length > s.maxMessageLength) return err('טקסט לא תקין');
    if (text === row.text) return json({ success: true, unchanged: true });
    const now = getIsraelTimeForDB();
    await env.DB.batch([
        env.DB.prepare("INSERT INTO gc_edits (message_id, text, edited_at, edited_by) VALUES (?, ?, ?, ?)").bind(row.id, row.text, now, actor.key),
        env.DB.prepare("UPDATE gc_messages SET text = ?, edited_at = ?, edit_count = COALESCE(edit_count, 0) + 1 WHERE id = ?").bind(text, now, row.id),
    ]);
    await notifyGroup(env, group.id, { t: 'edit', id: row.id });
    return json({ success: true });
}

// POST /api/gc/history { messageId } - כל הנוסחים של ההודעה, מהראשון ועד הנוכחי
export async function handleGcHistory(request, env) {
    const b = await body(request);
    const { error, actor, group, perms, row } = await messageAccess(env, b);
    if (error) return error;
    const mine = row.sender_key === actor.key;
    if (!(perms.seeHistory || (mine && group.settings.editHistory !== 'none'))) return err('היסטוריית העריכות מוסתרת בקבוצה הזו', 403);
    const { results } = await env.DB.prepare("SELECT text, edited_at FROM gc_edits WHERE message_id = ? ORDER BY id").bind(row.id).all();
    const versions = [];
    let at = row.created_at;
    for (const e of results || []) { versions.push({ text: e.text, at }); at = e.edited_at; }
    versions.push({ text: row.is_deleted === 1 ? (perms.seeDeleted ? row.deleted_text : '') : row.text, at, current: true });
    return json({ success: true, versions });
}

// מחיקה: scope "all" - לכולם (נשמר עותק למפקחים), "me" - רק אצלי
export async function handleGcDelete(request, env) {
    const b = await body(request);
    const { error, actor, group, member, perms, row } = await messageAccess(env, b);
    if (error) return error;
    if (b.scope === 'me') {
        if (!member) return err('רק חברי הקבוצה מסתירים הודעות', 400);
        await env.DB.prepare("INSERT OR IGNORE INTO gc_hidden (message_id, member_key, created_at) VALUES (?, ?, ?)").bind(row.id, actor.key, getIsraelTimeForDB()).run();
        return json({ success: true });
    }
    const s = group.settings, own = row.sender_key === actor.key;
    const ownOk = own && perms.deleteOwn && (!s.deleteWindowMinutes || minutesSince(row.created_at) <= s.deleteWindowMinutes);
    if (row.is_deleted === 1 || row.kind !== 'msg' || !(ownOk || perms.deleteMessages)) return err('אי אפשר למחוק את ההודעה הזו', 403);
    await env.DB.prepare("UPDATE gc_messages SET is_deleted = 1, deleted_by = ?, deleted_at = ?, deleted_text = text, text = '', pinned = 0 WHERE id = ?").bind(actor.key, getIsraelTimeForDB(), row.id).run();
    // הקובץ נמחק מהשרת רק כשאין למפקחים אפשרות לשחזר
    if (row.file_key && !s.moderatorsSeeDeleted) await removeFiles(env, [row.file_key]);
    if (!own) await log(env, group.id, actor, 'DELETE_MESSAGE', row.sender_key, `${row.sender_name}: ${preview(row)}`);
    await notifyGroup(env, group.id, { t: 'delete', id: row.id });
    return json({ success: true });
}

export async function handleGcRestore(request, env) {
    const b = await body(request);
    const { error, actor, group, perms, row } = await messageAccess(env, b);
    if (error) return error;
    if (row.is_deleted !== 1 || !perms.seeDeleted || !perms.deleteMessages) return err('אי אפשר לשחזר את ההודעה הזו', 403);
    await env.DB.prepare("UPDATE gc_messages SET is_deleted = 0, text = COALESCE(deleted_text, ''), deleted_text = NULL, deleted_by = NULL, deleted_at = NULL WHERE id = ?").bind(row.id).run();
    await log(env, group.id, actor, 'RESTORE_MESSAGE', row.sender_key, `${row.sender_name}: ${String(row.deleted_text || row.file_name || '').slice(0, 120)}`);
    await notifyGroup(env, group.id, { t: 'edit', id: row.id });
    return json({ success: true });
}

export async function handleGcReact(request, env) {
    const b = await body(request);
    const { error, actor, group, member, perms, row } = await messageAccess(env, b);
    if (error) return error;
    if (!perms.react || !REACTIONS.includes(b.emoji) || row.is_deleted === 1 || row.kind !== 'msg') return err('אי אפשר להגיב להודעה הזו', 403);
    const exists = await env.DB.prepare("SELECT 1 FROM gc_reactions WHERE message_id = ? AND member_key = ? AND emoji = ?").bind(row.id, actor.key, b.emoji).first();
    if (exists) await env.DB.prepare("DELETE FROM gc_reactions WHERE message_id = ? AND member_key = ? AND emoji = ?").bind(row.id, actor.key, b.emoji).run();
    else await env.DB.prepare("INSERT INTO gc_reactions (message_id, member_key, emoji, created_at) VALUES (?, ?, ?, ?)").bind(row.id, actor.key, b.emoji, getIsraelTimeForDB()).run();
    await notifyGroup(env, group.id, { t: 'react', id: row.id });
    return json({ success: true, on: !exists });
}

export async function handleGcPin(request, env) {
    const b = await body(request);
    const { error, actor, group, perms, row } = await messageAccess(env, b);
    if (error) return error;
    if (!perms.pin || row.is_deleted === 1) return err('אין הרשאה להצמיד', 403);
    await env.DB.prepare("UPDATE gc_messages SET pinned = ? WHERE id = ?").bind(b.pinned ? 1 : 0, row.id).run();
    await log(env, group.id, actor, b.pinned ? 'PIN' : 'UNPIN', '', preview(row));
    await notifyGroup(env, group.id, { t: 'pin', id: row.id });
    return json({ success: true });
}

// מי קרא את ההודעה (לשולח ולמפקחים)
export async function handleGcSeen(request, env) {
    const b = await body(request);
    const { error, actor, group, perms, row } = await messageAccess(env, b);
    if (error) return error;
    if (!group.settings.readReceipts || !(row.sender_key === actor.key || perms.moderator || perms.manage)) return err('אישורי קריאה אינם זמינים', 403);
    const { results } = await env.DB.prepare("SELECT member_key, display_name, last_read_id, last_seen_at FROM gc_members WHERE group_id = ? AND status = 'active' AND member_key != ?").bind(group.id, row.sender_key).all();
    const all = results || [];
    return json({ success: true, read: all.filter(m => (m.last_read_id || 0) >= row.id).map(m => ({ name: m.display_name })), unread: all.filter(m => (m.last_read_id || 0) < row.id).map(m => ({ name: m.display_name })) });
}

export async function handleGcRead(request, env) {
    const b = await body(request);
    const { error, actor, group, member } = await access(env, b, b.groupId);
    if (error) return error;
    if (member) {
        await env.DB.prepare("UPDATE gc_members SET last_read_id = MAX(COALESCE(last_read_id, 0), ?) WHERE group_id = ? AND member_key = ?").bind(Number(b.lastId) || 0, group.id, actor.key).run();
        if (group.settings.readReceipts) await notifyGroup(env, group.id, { t: 'read' });
    }
    return json({ success: true });
}

export async function handleGcTyping(request, env) {
    const b = await body(request);
    const { error, actor, group, member, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (member && perms.post) {
        await env.DB.prepare("UPDATE gc_members SET typing_at = ? WHERE group_id = ? AND member_key = ?").bind(b.typing === false ? null : getIsraelTimeForDB(), group.id, actor.key).run();
        await notifyGroup(env, group.id, { t: 'typing', name: member.display_name, on: b.typing !== false, key: actor.key });
    }
    return json({ success: true });
}

export async function handleGcSearch(request, env) {
    const b = await body(request);
    const { error, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.read) return err(denyText(perms), 403);
    const q = String(b.q || '').trim();
    if (q.length < 2) return json({ success: true, results: [] });
    const like = `%${q.replace(/[\\%_]/g, c => '\\' + c)}%`;
    const { results } = await env.DB.prepare("SELECT id, sender_name, text, file_name, created_at FROM gc_messages WHERE group_id = ? AND is_deleted = 0 AND kind = 'msg' AND (text LIKE ? ESCAPE '\\' OR file_name LIKE ? ESCAPE '\\') ORDER BY id DESC LIMIT 50").bind(group.id, like, like).all();
    return json({ success: true, results: (results || []).map(r => ({ id: r.id, sender: r.sender_name, text: preview({ ...r, is_deleted: 0 }), at: r.created_at })) });
}

// כרטיס לחיבור בזמן אמת לחדר של הקבוצה
export async function handleGcTicket(request, env) {
    const b = await body(request);
    const { error, actor, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.read) return err(denyText(perms), 403);
    return json({ success: true, url: await socketTicket(env, request, Number(b.groupId), actor.key) });
}

// השתקת התראות של קבוצה (בשבילי בלבד)
export async function handleGcNotify(request, env) {
    const b = await body(request);
    const { error, actor, group, member } = await access(env, b, b.groupId);
    if (error) return error;
    if (!member) return err('רק חברי הקבוצה', 400);
    await env.DB.prepare("UPDATE gc_members SET muted_notify = ? WHERE group_id = ? AND member_key = ?").bind(b.muted ? 1 : 0, group.id, actor.key).run();
    return json({ success: true });
}

// ---------- הצטרפות ויציאה ----------

async function addMember(env, group, key, name, { role = 'member', status = 'active', addedBy = '' } = {}) {
    const now = getIsraelTimeForDB();
    const existing = await loadMember(env, group.id, key);
    if (existing && isBanned(existing)) return { banned: true };
    if (existing && existing.status === 'active') return { already: true };
    await env.DB.prepare(`INSERT INTO gc_members (group_id, member_key, role, status, display_name, joined_at, added_by, last_read_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(group_id, member_key) DO UPDATE SET role = excluded.role, status = excluded.status, display_name = excluded.display_name, joined_at = excluded.joined_at, added_by = excluded.added_by, banned_until = NULL, ban_reason = NULL`)
        .bind(group.id, key, role, status, name, now, addedBy, group.last_message_id || 0).run();
    if (status === 'active') { await systemMessage(env, group.id, `${name} הצטרף/ה לקבוצה`); await notifyGroup(env, group.id, { t: 'members' }); }
    return { ok: true, status };
}

export async function handleGcJoin(request, env) {
    const b = await body(request);
    const { error, actor, group } = await access(env, b, b.groupId);
    if (error) return error;
    if (actor.type !== 'account') return err('המנהל רואה את כל הקבוצות ממילא', 400);
    const s = group.settings;
    if (group.archived || s.visibility === 'private') return err('אפשר להצטרף לקבוצה הזו רק בהזמנה', 403);
    const status = s.visibility === 'request' || s.joinApproval ? 'pending' : 'active';
    const r = await addMember(env, group, actor.key, actor.name, { status, addedBy: 'self' });
    if (r.banned) return err('נחסמת בקבוצה הזו', 403);
    await log(env, group.id, actor, status === 'pending' ? 'JOIN_REQUEST' : 'JOIN', actor.key);
    if (status === 'pending') await notifyGroup(env, group.id, { t: 'members' });
    return json({ success: true, status: r.already ? 'active' : status });
}

export async function handleGcLeave(request, env) {
    const b = await body(request);
    const { error, actor, group, member } = await access(env, b, b.groupId);
    if (error) return error;
    if (!member) return err('את/ה לא חבר/ה בקבוצה', 400);
    if (isBanned(member)) return err('לא ניתן לעזוב קבוצה שנחסמת בה', 403);
    if (member.role === 'owner') {
        const other = await env.DB.prepare("SELECT 1 FROM gc_members WHERE group_id = ? AND role = 'owner' AND member_key != ? AND status = 'active'").bind(group.id, actor.key).first();
        if (!other) return err('את/ה הבעלים היחיד/ה של הקבוצה. מנו בעלים נוסף לפני היציאה.', 400);
    }
    await env.DB.prepare("UPDATE gc_members SET status = 'left' WHERE group_id = ? AND member_key = ?").bind(group.id, actor.key).run();
    if (member.status === 'active') await systemMessage(env, group.id, `${member.display_name} עזב/ה את הקבוצה`);
    await log(env, group.id, actor, 'LEAVE', actor.key);
    await notifyGroup(env, group.id, { t: 'members' });
    return json({ success: true });
}

// ---------- הזמנות ----------

async function inviteByCode(env, code) {
    const inv = await env.DB.prepare("SELECT * FROM gc_invites WHERE code = ?").bind(String(code || '')).first();
    if (!inv || inv.revoked) return { error: 'קישור ההזמנה אינו תקין או שבוטל' };
    if (inv.expires_at && isPastIsraelTime(inv.expires_at)) return { error: 'תוקף קישור ההזמנה פג' };
    if (inv.max_uses && inv.uses >= inv.max_uses) return { error: 'קישור ההזמנה נוצל במלואו' };
    const group = await loadGroup(env, inv.group_id);
    if (!group || group.archived) return { error: 'הקבוצה אינה זמינה' };
    return { inv, group };
}

export async function handleGcInviteInfo(request, env) {
    const b = await body(request);
    const { error, inv, group } = await inviteByCode(env, b.code);
    if (error) return err(error, 404);
    const s = await gcSettings(env);
    if (s.groups_enabled === '0') return err('הצ\'אט הקבוצתי כבוי כרגע', 503);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM gc_members WHERE group_id = ? AND status = 'active'").bind(group.id).first();
    return json({ success: true, group: { name: group.name, description: group.description, color: group.color, members: count ? count.n : 0 }, approval: !!inv.approval || group.settings.joinApproval, registration: s.gc_registration, salamonLogin: s.gc_salamon_login !== '0' });
}

export async function handleGcInviteAccept(request, env) {
    const b = await body(request);
    const { error, inv, group } = await inviteByCode(env, b.code);
    if (error) return err(error, 404);
    const actor = await actorOf(env, b);
    if (!actor) return err('יש להתחבר או להירשם כדי להצטרף', 401);
    if (actor.type !== 'account') return err('המנהל רואה את כל הקבוצות ממילא', 400);
    const approval = !!inv.approval || group.settings.joinApproval;
    const r = await addMember(env, group, actor.key, actor.name, { role: inv.role === 'moderator' ? 'moderator' : 'member', status: approval ? 'pending' : 'active', addedBy: 'invite:' + inv.id });
    if (r.banned) return err('נחסמת בקבוצה הזו', 403);
    if (!r.already) await env.DB.prepare("UPDATE gc_invites SET uses = uses + 1 WHERE id = ?").bind(inv.id).run();
    await log(env, group.id, actor, approval ? 'JOIN_REQUEST' : 'JOIN', actor.key, `דרך הזמנה${inv.note ? ` (${inv.note})` : ''}`);
    if (approval) await notifyGroup(env, group.id, { t: 'members' });
    return json({ success: true, groupId: group.id, status: r.already ? 'active' : (approval ? 'pending' : 'active') });
}

// ---------- פיקוח ----------

export async function handleGcModMembers(request, env) {
    const b = await body(request);
    const { error, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.moderator && !perms.manage) return err('למפקחים בלבד', 403);
    const { results } = await env.DB.prepare(`SELECT m.*, a.username, a.email, a.color, a.linked_phone FROM gc_members m LEFT JOIN gc_accounts a ON 'a:' || a.id = m.member_key
        WHERE m.group_id = ? AND m.status != 'left' ORDER BY m.status = 'pending' DESC, CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, m.display_name`).bind(group.id).all();
    return json({ success: true, members: (results || []).map(m => ({
        key: m.member_key, name: m.display_name, role: m.role, username: m.username || '', color: m.color || '',
        status: isBanned(m) ? 'banned' : (m.status === 'banned' ? 'active' : m.status), bannedUntil: m.banned_until, banReason: m.ban_reason, mutedUntil: isMuted(m) ? m.muted_until : null,
        joinedAt: m.joined_at, lastSeenAt: m.last_seen_at, addedBy: m.added_by,
        contact: perms.manage ? [m.email, m.linked_phone].filter(Boolean).join(' · ') : undefined,
    })) });
}

const MOD_NEED = { approve: 'approve', reject: 'approve', remove: 'remove', ban: 'ban', unban: 'ban', mute: 'mute', unmute: 'mute', promote: 'manage', demote: 'manage', owner: 'manage', rename: 'manage' };

export async function handleGcModAction(request, env) {
    const b = await body(request);
    const { error, actor, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    const need = MOD_NEED[b.action];
    if (!need) return err('פעולה לא מוכרת');
    if (!perms[need]) return err('אין לך הרשאה לפעולה הזו', 403);
    const t = await loadMember(env, group.id, String(b.memberKey || ''));
    if (!t) return err('החבר לא נמצא', 404);
    if (t.member_key === actor.key) return err('לא ניתן לבצע פעולה על עצמך', 400);
    if ((t.role === 'moderator' || t.role === 'owner') && !perms.manage && b.action !== 'approve') return err('רק הבעלים או המנהל מטפלים במפקחים', 403);
    if (t.role === 'owner' && actor.type !== 'admin' && ['remove', 'ban', 'demote'].includes(b.action)) return err('רק המנהל הראשי יכול להסיר בעלים', 403);
    const minutes = Math.min(525600, Math.max(0, Number(b.minutes) || 0));
    const until = minutes ? getFutureIsraelTimeForDB(minutes) : null;
    const reason = String(b.reason || '').slice(0, 200);
    const where = [group.id, t.member_key], name = t.display_name;
    const run = (sql, ...v) => env.DB.prepare(sql).bind(...v, ...where).run();
    switch (b.action) {
        case 'approve': await run("UPDATE gc_members SET status = 'active', joined_at = ?, last_read_id = ? WHERE group_id = ? AND member_key = ?", getIsraelTimeForDB(), group.last_message_id || 0); await systemMessage(env, group.id, `${name} הצטרף/ה לקבוצה`); break;
        case 'reject': await env.DB.prepare("DELETE FROM gc_members WHERE group_id = ? AND member_key = ? AND status = 'pending'").bind(...where).run(); break;
        case 'remove': await run("UPDATE gc_members SET status = 'left' WHERE group_id = ? AND member_key = ?"); await systemMessage(env, group.id, `${name} הוסר/ה מהקבוצה`); break;
        case 'ban': await run("UPDATE gc_members SET status = 'banned', banned_until = ?, ban_reason = ? WHERE group_id = ? AND member_key = ?", until, reason); await systemMessage(env, group.id, `${name} נחסם/ה בקבוצה`); break;
        case 'unban': await run("UPDATE gc_members SET status = 'active', banned_until = NULL, ban_reason = NULL WHERE group_id = ? AND member_key = ?"); break;
        case 'mute': await run("UPDATE gc_members SET muted_until = ? WHERE group_id = ? AND member_key = ?", until || getFutureIsraelTimeForDB(525600)); break;
        case 'unmute': await run("UPDATE gc_members SET muted_until = NULL WHERE group_id = ? AND member_key = ?"); break;
        case 'promote': await run("UPDATE gc_members SET role = 'moderator' WHERE group_id = ? AND member_key = ?"); break;
        case 'demote': await run("UPDATE gc_members SET role = 'member' WHERE group_id = ? AND member_key = ?"); break;
        case 'owner': await run("UPDATE gc_members SET role = 'owner' WHERE group_id = ? AND member_key = ?"); break;
        case 'rename': {
            const n = String(b.name || '').trim().slice(0, 40);
            if (n.length < 2) return err('שם קצר מדי');
            await run("UPDATE gc_members SET display_name = ?, name_locked = 1 WHERE group_id = ? AND member_key = ?", n); break;
        }
    }
    await log(env, group.id, actor, b.action.toUpperCase(), t.member_key, `${name}${minutes ? ` · ${minutes} דק'` : ''}${reason ? ` · ${reason}` : ''}`);
    await notifyGroup(env, group.id, { t: 'members' });
    return json({ success: true });
}

// הוספת חשבונות קיימים לקבוצה (לפי שם משתמש / מייל / מזהה)
export async function handleGcModAdd(request, env) {
    const b = await body(request);
    const { error, actor, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.add) return err('אין לך הרשאה להוסיף חברים', 403);
    const items = (Array.isArray(b.accounts) ? b.accounts : String(b.accounts || '').split(/[\s,;]+/)).map(x => String(x).trim().toLowerCase().replace(/^@/, '')).filter(Boolean).slice(0, 200);
    const role = b.role === 'moderator' && perms.manage ? 'moderator' : 'member';
    let added = 0;
    const missing = [];
    for (const it of items) {
        const a = await env.DB.prepare("SELECT * FROM gc_accounts WHERE (id = ? OR username = ? OR lower(email) = ? OR linked_phone = ?) AND status = 'active' LIMIT 1").bind(it, it, it, it).first();
        if (!a) { missing.push(it); continue; }
        const r = await addMember(env, group, 'a:' + a.id, a.display_name, { role, addedBy: actor.key });
        if (r.ok) added++;
        else if (r.already && role === 'moderator') await env.DB.prepare("UPDATE gc_members SET role = 'moderator' WHERE group_id = ? AND member_key = ? AND role = 'member'").bind(group.id, 'a:' + a.id).run();
    }
    if (added) await log(env, group.id, actor, 'ADD_MEMBERS', '', `${added} נוספו${role === 'moderator' ? ' כמפקחים' : ''}`);
    return json({ success: true, added, missing });
}

// חיפוש חשבונות להוספה (שם תצוגה / שם משתמש) - למי שרשאי להוסיף חברים
export async function handleGcAccountSearch(request, env) {
    const b = await body(request);
    const { error, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.add) return err('אין הרשאה', 403);
    const q = String(b.q || '').trim().toLowerCase();
    if (q.length < 2) return json({ success: true, results: [] });
    const like = `${q.replace(/[\\%_]/g, c => '\\' + c)}%`;
    const { results } = await env.DB.prepare("SELECT a.*, (SELECT status FROM gc_members m WHERE m.group_id = ? AND m.member_key = 'a:' || a.id) AS member_status FROM gc_accounts a WHERE a.status = 'active' AND (a.username LIKE ? ESCAPE '\\' OR lower(a.display_name) LIKE ? ESCAPE '\\' OR lower(a.display_name) LIKE ? ESCAPE '\\') LIMIT 20")
        .bind(Number(b.groupId) || 0, like, like, `% ${like}`).all();
    return json({ success: true, results: (results || []).map(a => ({ ...publicAccount(a), memberStatus: a.member_status || null })) });
}

export async function handleGcModInvites(request, env) {
    const b = await body(request);
    const { error, actor, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.invite) return err('אין לך הרשאה לנהל הזמנות', 403);
    const canManageAll = perms.invites || perms.manage;
    if (b.create) {
        const c = b.create;
        const hours = Math.min(24 * 365, Math.max(0, Number(c.hours) || 0));
        await env.DB.prepare(`INSERT INTO gc_invites (id, group_id, code, created_by, created_at, expires_at, max_uses, uses, role, approval, revoked, note) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)`)
            .bind(randomId(8), group.id, randomId(12), actor.key, getIsraelTimeForDB(), hours ? getFutureIsraelTimeForDB(hours * 60) : null, Math.max(0, Number(c.maxUses) || 0) || null,
                c.role === 'moderator' && perms.manage ? 'moderator' : 'member', c.approval ? 1 : 0, String(c.note || '').slice(0, 80)).run();
        await log(env, group.id, actor, 'INVITE_CREATE', '', `${c.note || ''}${hours ? ` · ${hours} שעות` : ''}${c.maxUses ? ` · ${c.maxUses} שימושים` : ''}`);
    }
    if (b.revoke) {
        const r = await env.DB.prepare(`UPDATE gc_invites SET revoked = 1 WHERE id = ? AND group_id = ?${canManageAll ? '' : ' AND created_by = ?'}`).bind(String(b.revoke), group.id, ...(canManageAll ? [] : [actor.key])).run();
        if (r.meta && r.meta.changes) await log(env, group.id, actor, 'INVITE_REVOKE', '', String(b.revoke));
    }
    const { results } = await env.DB.prepare(`SELECT * FROM gc_invites WHERE group_id = ?${canManageAll ? '' : ' AND created_by = ?'} ORDER BY created_at DESC LIMIT 100`).bind(group.id, ...(canManageAll ? [] : [actor.key])).all();
    return json({ success: true, invites: (results || []).map(i => ({
        id: i.id, code: i.code, createdAt: i.created_at, expiresAt: i.expires_at, maxUses: i.max_uses, uses: i.uses, role: i.role, approval: !!i.approval, note: i.note,
        active: !i.revoked && (!i.expires_at || !isPastIsraelTime(i.expires_at)) && (!i.max_uses || i.uses < i.max_uses), revoked: !!i.revoked,
    })) });
}

export async function handleGcModSettings(request, env) {
    const b = await body(request);
    const { error, actor, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.manage && !perms.editSettings) return err('אין לך הרשאה לשנות הגדרות', 403);
    if (b.settings || b.name !== undefined) {
        const s = cleanSettings(b.settings || {}, group.settings);
        if (!perms.manage) s.moderatorPerms = group.settings.moderatorPerms;
        const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) : group.name;
        if (!name) return err('חסר שם לקבוצה');
        await env.DB.prepare("UPDATE gc_groups SET name = ?, description = ?, color = ?, settings = ?, updated_at = ? WHERE id = ?")
            .bind(name, b.description !== undefined ? String(b.description).slice(0, 300) : group.description, b.color !== undefined ? String(b.color).slice(0, 20) : group.color, JSON.stringify(s), getIsraelTimeForDB(), group.id).run();
        await log(env, group.id, actor, 'SETTINGS', '', describeChanges(group.settings, s, group, { name, description: b.description, color: b.color }));
        await notifyGroup(env, group.id, { t: 'meta' });
    }
    const g = await loadGroup(env, group.id);
    return json({ success: true, group: { id: g.id, name: g.name, description: g.description, color: g.color }, settings: g.settings });
}

// תיאור קצר של מה שהשתנה בהגדרות (ליומן)
const LABELS = { visibility: 'מי נכנס', joinApproval: 'אישור מצטרפים', membersCanInvite: 'חברים מזמינים', whoCanPost: 'מי כותב', allowFiles: 'קבצים', maxFileMb: 'גודל קובץ', slowModeSeconds: 'השהיה', maxMessageLength: 'אורך הודעה', allowReplies: 'ציטוטים', allowReactions: 'תגובות', allowEditOwn: 'עריכה', editWindowMinutes: 'זמן לעריכה', editHistory: 'היסטוריית עריכות', allowDeleteOwn: 'מחיקה', deleteWindowMinutes: 'זמן למחיקה', deletedPlaceholder: 'סימון הודעות שנמחקו', moderatorsSeeDeleted: 'מפקחים רואים מחוקות', showMembers: 'רשימת חברים', readReceipts: 'אישורי קריאה', showOnline: 'מחוברים עכשיו', welcome: 'הודעת פתיחה' };
function describeChanges(a, b, group, meta) {
    const out = [];
    if (meta.name !== group.name) out.push('שם');
    if (meta.description !== undefined && meta.description !== group.description) out.push('תיאור');
    if (meta.color !== undefined && meta.color !== group.color) out.push('צבע');
    for (const k of Object.keys(LABELS)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(LABELS[k]);
    if (JSON.stringify(a.hours) !== JSON.stringify(b.hours)) out.push('שעות פעילות');
    if (JSON.stringify(a.moderatorPerms) !== JSON.stringify(b.moderatorPerms)) out.push('הרשאות מפקחים');
    return out.length ? 'שונו: ' + out.join(', ') : 'נשמר בלי שינוי';
}

export async function handleGcModLog(request, env) {
    const b = await body(request);
    const { error, group, perms } = await access(env, b, b.groupId);
    if (error) return error;
    if (!perms.viewLog && !perms.manage) return err('אין לך הרשאה לצפות ביומן', 403);
    const { results } = await env.DB.prepare("SELECT * FROM gc_log WHERE group_id = ? ORDER BY id DESC LIMIT 300").bind(group.id).all();
    return json({ success: true, log: (results || []).map(l => ({ id: l.id, actor: l.actor_name, action: l.action, target: l.target, details: l.details, at: l.created_at })) });
}

// ---------- מרכז השליטה ----------

async function adminOnly(env, b) { return (await isMainAdmin(env, b.adminToken)) ? null : err('למנהל הראשי בלבד', 401); }

export async function handleAdminGcGroups(request, env) {
    const b = await body(request);
    const denied = await adminOnly(env, b);
    if (denied) return denied;
    const week = getFutureIsraelTimeForDB(-7 * 24 * 60);
    const { results } = await env.DB.prepare(`SELECT g.*,
        (SELECT COUNT(*) FROM gc_members m WHERE m.group_id = g.id AND m.status = 'active') AS members,
        (SELECT COUNT(*) FROM gc_members m WHERE m.group_id = g.id AND m.status = 'pending') AS pending,
        (SELECT COUNT(*) FROM gc_members m WHERE m.group_id = g.id AND m.status = 'active' AND m.role IN ('moderator', 'owner')) AS moderators,
        (SELECT COUNT(*) FROM gc_messages x WHERE x.group_id = g.id AND x.kind = 'msg' AND x.created_at > ?) AS week
        FROM gc_groups g ORDER BY g.archived, g.last_message_id DESC`).bind(week).all();
    const accounts = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(created_at > ?) AS week FROM gc_accounts").bind(week).first();
    return json({ success: true, settings: await gcSettings(env), defaults: GROUP_DEFAULTS, accounts: { total: accounts ? accounts.n || 0 : 0, week: accounts ? accounts.week || 0 : 0 },
        groups: (results || []).map(g => { const s = parseSettings(g.settings); return { id: g.id, name: g.name, description: g.description, color: g.color, archived: !!g.archived, members: g.members, pending: g.pending, moderators: g.moderators, week: g.week, createdAt: g.created_at, settings: s, hours: hoursState(s) }; }) });
}

export async function handleAdminGcGroupSave(request, env) {
    const b = await body(request);
    const denied = await adminOnly(env, b);
    if (denied) return denied;
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) return err('חסר שם לקבוצה');
    const admin = { type: 'admin', key: 'admin' };
    const now = getIsraelTimeForDB();
    if (b.id) {
        const g = await loadGroup(env, b.id);
        if (!g) return err('הקבוצה לא נמצאה', 404);
        const s = cleanSettings(b.settings || {}, g.settings);
        await env.DB.prepare("UPDATE gc_groups SET name = ?, description = ?, color = ?, settings = ?, archived = ?, updated_at = ? WHERE id = ?")
            .bind(name, String(b.description || '').slice(0, 300), String(b.color || '').slice(0, 20), JSON.stringify(s), b.archived ? 1 : 0, now, g.id).run();
        await log(env, g.id, admin, b.archived && !g.archived ? 'ARCHIVE' : !b.archived && g.archived ? 'UNARCHIVE' : 'SETTINGS', '', describeChanges(g.settings, s, g, { name, description: b.description, color: b.color }));
        await notifyGroup(env, g.id, { t: 'meta' });
        return json({ success: true, id: g.id });
    }
    const r = await env.DB.prepare("INSERT INTO gc_groups (name, description, color, settings, archived, last_message_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, 'admin', ?, ?)")
        .bind(name, String(b.description || '').slice(0, 300), String(b.color || '#0b8043').slice(0, 20), JSON.stringify(cleanSettings(b.settings || {})), now, now).run();
    const id = r.meta.last_row_id;
    await systemMessage(env, id, `הקבוצה "${name}" נוצרה`);
    await log(env, id, admin, 'CREATE', '', name);
    return json({ success: true, id });
}

export async function handleAdminGcGroupDelete(request, env) {
    const b = await body(request);
    const denied = await adminOnly(env, b);
    if (denied) return denied;
    const id = Number(b.id) || 0;
    const { results } = await env.DB.prepare("SELECT file_key FROM gc_messages WHERE group_id = ? AND file_key IS NOT NULL").bind(id).all();
    await env.DB.batch([
        env.DB.prepare("DELETE FROM gc_reactions WHERE message_id IN (SELECT id FROM gc_messages WHERE group_id = ?)").bind(id),
        env.DB.prepare("DELETE FROM gc_edits WHERE message_id IN (SELECT id FROM gc_messages WHERE group_id = ?)").bind(id),
        env.DB.prepare("DELETE FROM gc_hidden WHERE message_id IN (SELECT id FROM gc_messages WHERE group_id = ?)").bind(id),
        env.DB.prepare("DELETE FROM gc_messages WHERE group_id = ?").bind(id),
        env.DB.prepare("DELETE FROM gc_members WHERE group_id = ?").bind(id),
        env.DB.prepare("DELETE FROM gc_invites WHERE group_id = ?").bind(id),
        env.DB.prepare("DELETE FROM gc_log WHERE group_id = ?").bind(id),
        env.DB.prepare("DELETE FROM gc_groups WHERE id = ?").bind(id),
    ]);
    await removeFiles(env, (results || []).map(r => r.file_key));
    return json({ success: true });
}

// ---------- העברת הנתונים מהגרסה הקודמת (פעם אחת) ----------
// קבוצות, חברים, הודעות והזמנות עוברים לטבלאות החדשות. משתמשי עכשיו סלומון הופכים לחשבונות שמחוברים לסלומון,
// ואורחים לחשבונות בלי סיסמה (נכנסים מחדש בהרשמה, או שהמנהל קובע להם שם משתמש וסיסמה).
export async function migrateOldGroups(env) {
    const done = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'gc_migrated'").first().catch(() => null);
    if (done) return;
    await env.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('gc_migrated', '1', ?) ON CONFLICT(key) DO NOTHING").bind(getIsraelTimeForDB()).run();
    const hasOld = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_groups'").first();
    if (!hasOld) return;
    const groups = (await env.DB.prepare("SELECT * FROM chat_groups").all()).results || [];
    if (!groups.length) return;
    const keyMap = {};
    const accountFor = async (oldKey, name) => {
        if (keyMap[oldKey]) return keyMap[oldKey];
        let a = null;
        if (oldKey.startsWith('u:')) a = await env.DB.prepare("SELECT id FROM gc_accounts WHERE linked_phone = ?").bind(oldKey.slice(2)).first();
        if (!a) {
            const id = randomId(8);
            const guest = oldKey.startsWith('g:') ? await env.DB.prepare("SELECT name, phone FROM group_guests WHERE id = ?").bind(oldKey.slice(2)).first().catch(() => null) : null;
            await env.DB.prepare("INSERT INTO gc_accounts (id, display_name, color, linked_phone, phone, status, created_at, created_by) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)")
                .bind(id, String(name || (guest && guest.name) || 'משתתף').slice(0, 40), COLORS[Object.keys(keyMap).length % COLORS.length], oldKey.startsWith('u:') ? oldKey.slice(2) : null, guest ? guest.phone : null, getIsraelTimeForDB(), oldKey.startsWith('u:') ? 'migrated' : 'migrated-guest').run();
            a = { id };
        }
        return (keyMap[oldKey] = 'a:' + a.id);
    };
    for (const g of groups) {
        let old = {};
        try { old = JSON.parse(g.settings || '{}'); } catch (e) {}
        const s = cleanSettings({ ...old, joinApproval: old.userApproval || old.guestApproval, allowEditOwn: old.allowEditOwn, readReceipts: old.showReadCount });
        await env.DB.prepare("INSERT OR IGNORE INTO gc_groups (id, name, description, color, settings, archived, last_message_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?)")
            .bind(g.id, g.name, g.description || '', g.color || '', JSON.stringify(s), g.archived || 0, g.last_message_id || 0, g.created_at, g.updated_at).run();
        const members = (await env.DB.prepare("SELECT * FROM group_members WHERE group_id = ?").bind(g.id).all()).results || [];
        for (const m of members) {
            const key = await accountFor(m.member_key, m.display_name);
            await env.DB.prepare(`INSERT OR IGNORE INTO gc_members (group_id, member_key, role, status, display_name, muted_until, banned_until, ban_reason, joined_at, added_by, last_read_id, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                .bind(g.id, key, m.role === 'moderator' ? 'moderator' : 'member', m.status, m.display_name, m.muted_until, m.banned_until, m.ban_reason, m.joined_at, m.added_by, m.last_read_id || 0, m.last_seen_at).run();
        }
        const msgs = (await env.DB.prepare("SELECT * FROM group_messages WHERE group_id = ? ORDER BY id").bind(g.id).all()).results || [];
        const stmts = [];
        for (const x of msgs) {
            const key = x.kind === 'system' ? 'system' : await accountFor(x.sender_key, x.sender_name);
            stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO gc_messages (id, group_id, sender_key, sender_name, sender_role, text, reply_to, file_key, file_name, file_type, file_size, file_thumb_key, file_meta, pinned, is_deleted, deleted_by, edited_at, edit_count, kind, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                .bind(x.id, g.id, key, x.sender_name, x.sender_role === 'moderator' ? 'moderator' : x.sender_role === 'admin' ? 'admin' : 'member', x.text || '', x.reply_to, x.file_key, x.file_name, x.file_type, x.file_size, x.file_thumb_key, x.file_meta, x.pinned || 0, x.is_deleted || 0, x.deleted_by ? (keyMap[x.deleted_by] || x.deleted_by) : null, x.edited_at, x.edited_at ? 1 : 0, x.kind || 'msg', x.created_at));
            if (stmts.length >= 50) await env.DB.batch(stmts.splice(0));
        }
        if (stmts.length) await env.DB.batch(stmts);
        const invites = (await env.DB.prepare("SELECT * FROM group_invites WHERE group_id = ?").bind(g.id).all()).results || [];
        for (const i of invites) await env.DB.prepare("INSERT OR IGNORE INTO gc_invites (id, group_id, code, created_by, created_at, expires_at, max_uses, uses, role, approval, revoked, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(i.id, g.id, i.code, keyMap[i.created_by] || i.created_by, i.created_at, i.expires_at, i.max_uses, i.uses || 0, i.role, i.approval || 0, i.revoked || 0, i.note).run();
        await env.DB.prepare("INSERT INTO gc_log (group_id, actor, actor_name, action, target, details, created_at) SELECT group_id, actor, actor_name, action, target, details, created_at FROM group_log WHERE group_id = ?").bind(g.id).run().catch(() => {});
    }
}
