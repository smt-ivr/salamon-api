// gcAccounts.js
// חשבונות הצ'אט הקבוצתי: הרשמה, כניסה, שכחתי סיסמה (קוד במייל), פרופיל, חיבורים פעילים,
// כניסה עם חשבון עכשיו סלומון וחיבור/ניתוק שלו, וניהול החשבונות במרכז השליטה.

import { authenticateUser } from './auth.js';
import { isMainAdmin } from './adminAuth.js';
import { getNameFromIni } from './yemot.js';
import { sendEmail, escapeHtml, getBaseTemplate } from './emailService.js';
import { setSettings } from './schema.js';
import {
    json, err, body, sha256, randomId, hashPassword, verifyPassword, passwordProblem, COLORS, publicAccount,
    createSession, accountFromToken, gcSettings, clientInfo, getIsraelTimeForDB, getFutureIsraelTimeForDB, isPastIsraelTime,
} from './gcCore.js';

const USERNAME = /^[a-z0-9][a-z0-9._]{2,29}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const MAX_FAILED = 8;          // ניסיונות כניסה שגויים לאותו IP או חשבון ברבע שעה
const RESET_MINUTES = 15;

function cleanName(v) { return String(v || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40); }
function pickColor(seed) { let h = 0; for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; }

async function findByLogin(env, login) {
    const l = String(login || '').trim().toLowerCase();
    if (!l) return null;
    return env.DB.prepare("SELECT * FROM gc_accounts WHERE username = ? OR lower(email) = ? LIMIT 1").bind(l, l).first();
}

async function tooManyFailures(env, ip, login) {
    const since = getFutureIsraelTimeForDB(-15);
    const r = await env.DB.prepare("SELECT SUM(ip = ?) AS byIp, SUM(login = ?) AS byLogin FROM gc_login_attempts WHERE created_at > ?").bind(ip, login, since).first();
    return (r && (r.byIp >= MAX_FAILED * 3 || r.byLogin >= MAX_FAILED));
}
async function recordFailure(env, ip, login) {
    await env.DB.prepare("INSERT INTO gc_login_attempts (ip, login, created_at) VALUES (?, ?, ?)").bind(ip, login, getIsraelTimeForDB()).run();
}

// הזמנה תקפה לקבוצה (להרשמה במצב "רק בהזמנה")
async function validInvite(env, code) {
    if (!code) return null;
    const inv = await env.DB.prepare("SELECT * FROM gc_invites WHERE code = ?").bind(String(code)).first();
    if (!inv || inv.revoked || (inv.expires_at && isPastIsraelTime(inv.expires_at)) || (inv.max_uses && inv.uses >= inv.max_uses)) return null;
    return inv;
}

// POST /api/gc/config - מה מותר במסך הכניסה
export async function handleGcConfig(request, env) {
    const s = await gcSettings(env);
    return json({ success: true, enabled: s.groups_enabled !== '0', registration: s.gc_registration, salamonLogin: s.gc_salamon_login !== '0', groupCreation: s.gc_group_creation });
}

// POST /api/gc/auth/register { username, displayName, password, email?, inviteCode?, remember }
export async function handleGcRegister(request, env) {
    const b = await body(request);
    const s = await gcSettings(env);
    if (s.groups_enabled === '0') return err('הצ\'אט הקבוצתי כבוי כרגע', 503);
    if (s.gc_registration === 'closed') return err('ההרשמה סגורה. חשבונות נפתחים על ידי ההנהלה.', 403);
    if (s.gc_registration === 'invite' && !(await validInvite(env, b.inviteCode))) return err('ההרשמה פתוחה רק דרך קישור הזמנה בתוקף', 403, { code: 'invite_required' });
    const username = String(b.username || '').trim().toLowerCase();
    const name = cleanName(b.displayName);
    const email = String(b.email || '').trim().toLowerCase();
    if (!USERNAME.test(username)) return err('שם משתמש: 3–30 תווים, אותיות באנגלית, ספרות, נקודה או קו תחתון');
    if (name.length < 2) return err('יש להזין שם תצוגה (לפחות 2 תווים)');
    if (email && !EMAIL.test(email)) return err('כתובת המייל אינה תקינה');
    const pw = passwordProblem(b.password);
    if (pw) return err(pw);
    const taken = await env.DB.prepare("SELECT username, email FROM gc_accounts WHERE username = ? OR (? != '' AND lower(email) = ?)").bind(username, email, email).first();
    if (taken) return err(taken.username === username ? 'שם המשתמש כבר תפוס' : 'המייל הזה כבר רשום. אפשר להיכנס או לאפס סיסמה.');
    const id = randomId(8);
    const now = getIsraelTimeForDB();
    await env.DB.prepare("INSERT INTO gc_accounts (id, username, email, display_name, password_hash, color, status, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 'self')")
        .bind(id, username, email || null, name, await hashPassword(b.password), pickColor(id), now).run();
    const token = await createSession(env, request, id, !!b.remember);
    return json({ success: true, token });
}

// POST /api/gc/auth/login { login, password, remember }
export async function handleGcLogin(request, env) {
    const b = await body(request);
    const { ip } = clientInfo(request);
    const login = String(b.login || '').trim().toLowerCase();
    if (!login || !b.password) return err('יש להזין שם משתמש או מייל, וסיסמה');
    if (await tooManyFailures(env, ip, login)) return err('יותר מדי ניסיונות. נסו שוב בעוד רבע שעה.', 429);
    const a = await findByLogin(env, login);
    if (!a || !a.password_hash || !(await verifyPassword(b.password, a.password_hash))) {
        await recordFailure(env, ip, login);
        return err(a && !a.password_hash ? 'לחשבון הזה אין סיסמה. אפשר להיכנס עם עכשיו סלומון, או לאפס סיסמה.' : 'שם המשתמש או הסיסמה שגויים', 401);
    }
    if (a.status !== 'active') return err('החשבון נחסם על ידי ההנהלה', 403);
    const token = await createSession(env, request, a.id, !!b.remember);
    return json({ success: true, token });
}

// POST /api/gc/auth/salamon { userToken, remember } - כניסה עם חשבון עכשיו סלומון (נוצר חשבון בפעם הראשונה)
export async function handleGcSalamonLogin(request, env) {
    const b = await body(request);
    const s = await gcSettings(env);
    if (s.groups_enabled === '0') return err('הצ\'אט הקבוצתי כבוי כרגע', 503);
    if (s.gc_salamon_login === '0') return err('הכניסה עם עכשיו סלומון כבויה', 403);
    const u = await authenticateUser(env.DB, b.userToken);
    if (!u) return err('החיבור לעכשיו סלומון פג תוקף. יש להתחבר שוב באתר.', 401);
    if (u.is_master) return err('לא ניתן להיכנס לצ\'אט הקבוצתי בהתחברות מאסטר', 403);
    let a = await env.DB.prepare("SELECT * FROM gc_accounts WHERE linked_phone = ?").bind(u.phone).first();
    if (!a) {
        if (s.gc_registration === 'closed') return err('ההרשמה לצ\'אט הקבוצתי סגורה. חשבונות נפתחים על ידי ההנהלה.', 403);
        const id = randomId(8);
        const name = cleanName(await getNameFromIni(u.phone, env.YEMOT_TOKEN).catch(() => '')) || `משתמש ${String(u.phone).slice(-4)}`;
        await env.DB.prepare("INSERT INTO gc_accounts (id, username, email, display_name, color, linked_phone, status, created_at, created_by) VALUES (?, NULL, ?, ?, ?, ?, 'active', ?, 'salamon')")
            .bind(id, u.email ? String(u.email).toLowerCase() : null, name, pickColor(id), u.phone, getIsraelTimeForDB()).run().catch(async () => {
                // המייל כבר שייך לחשבון אחר בצ'אט: יוצרים בלי מייל
                await env.DB.prepare("INSERT INTO gc_accounts (id, username, email, display_name, color, linked_phone, status, created_at, created_by) VALUES (?, NULL, NULL, ?, ?, ?, 'active', ?, 'salamon')")
                    .bind(id, name, pickColor(id), u.phone, getIsraelTimeForDB()).run();
            });
        a = await env.DB.prepare("SELECT * FROM gc_accounts WHERE id = ?").bind(id).first();
    }
    if (a.status !== 'active') return err('החשבון נחסם על ידי ההנהלה', 403);
    const token = await createSession(env, request, a.id, b.remember !== false);
    return json({ success: true, token, created: a.created_by === 'salamon' && !a.last_login_at });
}

export async function handleGcLogout(request, env) {
    const b = await body(request);
    if (b.token) await env.DB.prepare("DELETE FROM gc_sessions WHERE id = ?").bind(await sha256(String(b.token))).run();
    return json({ success: true });
}

// POST /api/gc/auth/forgot { login } - קוד איפוס למייל (התשובה זהה גם כשאין חשבון, כדי לא לחשוף מי רשום)
export async function handleGcForgot(request, env) {
    const b = await body(request);
    const { ip } = clientInfo(request);
    const login = String(b.login || '').trim().toLowerCase();
    const generic = json({ success: true, message: 'אם קיים חשבון עם מייל, נשלח אליו קוד לאיפוס הסיסמה.' });
    if (!login || await tooManyFailures(env, ip, 'forgot:' + login)) return generic;
    await recordFailure(env, ip, 'forgot:' + login);
    const a = await findByLogin(env, login);
    if (!a || !a.email || a.status !== 'active') return generic;
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
    await env.DB.prepare("INSERT INTO gc_resets (account_id, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(account_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at")
        .bind(a.id, await sha256(a.id + ':' + code), getFutureIsraelTimeForDB(RESET_MINUTES), getIsraelTimeForDB()).run();
    const content = `<p style="margin:0 0 14px;font-size:17px;">שלום <strong>${escapeHtml(a.display_name)}</strong>,</p>
        <p style="margin:0 0 18px;">ביקשת לאפס את הסיסמה לחשבון שלך בצ'אט הקבוצתי של עכשיו סלומון. זה הקוד:</p>
        <div style="text-align:center;margin:26px 0;"><div style="font-size:34px;font-weight:800;letter-spacing:8px;background:#f8fafc;border:2px dashed #94a3b8;padding:14px 30px;display:inline-block;border-radius:12px;color:#0f172a;">${code}</div></div>
        <p style="font-size:14px;color:#64748b;margin:0;">הקוד בתוקף ל-${RESET_MINUTES} דקות. אם לא ביקשת, אפשר להתעלם מהמייל.</p>`;
    await sendEmail(env, a.email, 'קוד לאיפוס סיסמה · צ\'אט קבוצתי', getBaseTemplate('איפוס סיסמה', content), `קוד לאיפוס הסיסמה: ${code} (בתוקף ${RESET_MINUTES} דקות)`).catch(() => {});
    return generic;
}

// POST /api/gc/auth/reset { login, code, password }
export async function handleGcReset(request, env) {
    const b = await body(request);
    const a = await findByLogin(env, b.login);
    const r = a ? await env.DB.prepare("SELECT * FROM gc_resets WHERE account_id = ?").bind(a.id).first() : null;
    if (!r || isPastIsraelTime(r.expires_at) || r.attempts >= 5) return err('הקוד אינו בתוקף. בקשו קוד חדש.', 400);
    if (r.code_hash !== await sha256(a.id + ':' + String(b.code || '').trim())) {
        await env.DB.prepare("UPDATE gc_resets SET attempts = attempts + 1 WHERE account_id = ?").bind(a.id).run();
        return err('הקוד שגוי', 400);
    }
    const pw = passwordProblem(b.password);
    if (pw) return err(pw);
    await env.DB.batch([
        env.DB.prepare("UPDATE gc_accounts SET password_hash = ? WHERE id = ?").bind(await hashPassword(b.password), a.id),
        env.DB.prepare("DELETE FROM gc_resets WHERE account_id = ?").bind(a.id),
        env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ?").bind(a.id),
    ]);
    const token = await createSession(env, request, a.id, false);
    return json({ success: true, token });
}

// ---------- החשבון שלי ----------

async function me(env, b) {
    const a = await accountFromToken(env, b.token);
    return a ? { a } : { error: err('החיבור פג תוקף, יש להתחבר מחדש', 401) };
}

export async function handleGcMe(request, env) {
    const b = await body(request);
    const { a, error } = await me(env, b);
    if (error) return error;
    const s = await gcSettings(env);
    return json({ success: true, account: publicAccount(a, { self: true }), canCreateGroups: s.gc_group_creation === 'all', salamonLogin: s.gc_salamon_login !== '0' });
}

// POST /api/gc/account/update { token, displayName?, username?, email?, color?, bio? }
export async function handleGcAccountUpdate(request, env) {
    const b = await body(request);
    const { a, error } = await me(env, b);
    if (error) return error;
    const fields = {};
    if (b.displayName !== undefined) { const n = cleanName(b.displayName); if (n.length < 2) return err('שם תצוגה קצר מדי'); fields.display_name = n; }
    if (b.username !== undefined) {
        const u = String(b.username || '').trim().toLowerCase();
        if (!USERNAME.test(u)) return err('שם משתמש: 3–30 תווים, אותיות באנגלית, ספרות, נקודה או קו תחתון');
        if (await env.DB.prepare("SELECT 1 FROM gc_accounts WHERE username = ? AND id != ?").bind(u, a.id).first()) return err('שם המשתמש כבר תפוס');
        fields.username = u;
    }
    if (b.email !== undefined) {
        const e = String(b.email || '').trim().toLowerCase();
        if (e && !EMAIL.test(e)) return err('כתובת המייל אינה תקינה');
        if (e && await env.DB.prepare("SELECT 1 FROM gc_accounts WHERE lower(email) = ? AND id != ?").bind(e, a.id).first()) return err('המייל כבר רשום בחשבון אחר');
        fields.email = e || null;
    }
    if (b.color !== undefined && COLORS.includes(b.color)) fields.color = b.color;
    if (b.bio !== undefined) fields.bio = String(b.bio || '').slice(0, 160);
    const keys = Object.keys(fields);
    if (keys.length) {
        await env.DB.prepare(`UPDATE gc_accounts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map(k => fields[k]), a.id).run();
        // השם מוצג גם ברשימות החברים של הקבוצות
        if (fields.display_name) await env.DB.prepare("UPDATE gc_members SET display_name = ? WHERE member_key = ? AND name_locked = 0").bind(fields.display_name, 'a:' + a.id).run();
    }
    const fresh = await env.DB.prepare("SELECT * FROM gc_accounts WHERE id = ?").bind(a.id).first();
    return json({ success: true, account: publicAccount(fresh, { self: true }) });
}

// POST /api/gc/account/password { token, current?, password } - מי שאין לו סיסמה (נכנס עם סלומון) קובע סיסמה בלי הנוכחית
export async function handleGcPasswordChange(request, env) {
    const b = await body(request);
    const { a, error } = await me(env, b);
    if (error) return error;
    if (a.password_hash && !(await verifyPassword(b.current, a.password_hash))) return err('הסיסמה הנוכחית שגויה', 401);
    if (!a.username) return err('כדי לקבוע סיסמה צריך קודם לבחור שם משתמש', 400, { code: 'username_required' });
    const pw = passwordProblem(b.password);
    if (pw) return err(pw);
    await env.DB.batch([
        env.DB.prepare("UPDATE gc_accounts SET password_hash = ? WHERE id = ?").bind(await hashPassword(b.password), a.id),
        env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ? AND id != ?").bind(a.id, a.sessionId),
    ]);
    return json({ success: true, message: 'הסיסמה עודכנה. שאר המכשירים נותקו.' });
}

// POST /api/gc/account/sessions { token, revoke?: id | 'others' }
export async function handleGcSessions(request, env) {
    const b = await body(request);
    const { a, error } = await me(env, b);
    if (error) return error;
    if (b.revoke === 'others') await env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ? AND id != ?").bind(a.id, a.sessionId).run();
    else if (b.revoke) await env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ? AND substr(id, 1, 16) = ? AND id != ?").bind(a.id, String(b.revoke), a.sessionId).run();
    const { results } = await env.DB.prepare("SELECT id, created_at, last_used_at, ip, user_agent FROM gc_sessions WHERE account_id = ? ORDER BY last_used_at DESC").bind(a.id).all();
    return json({ success: true, sessions: (results || []).map(s => ({ id: s.id.slice(0, 16), current: s.id === a.sessionId, createdAt: s.created_at, lastUsedAt: s.last_used_at, ip: s.ip, device: device(s.user_agent) })) });
}

function device(ua) {
    const u = String(ua || '');
    const os = /iPhone|iPad/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'מכשיר';
    const br = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : '';
    return br ? `${br} · ${os}` : os;
}

// POST /api/gc/account/salamon { token, userToken? , unlink? } - חיבור או ניתוק של חשבון עכשיו סלומון
export async function handleGcLinkSalamon(request, env) {
    const b = await body(request);
    const { a, error } = await me(env, b);
    if (error) return error;
    if (b.unlink) {
        if (!a.password_hash) return err('קודם קבעו שם משתמש וסיסמה, כדי שתוכלו להמשיך להיכנס אחרי הניתוק');
        await env.DB.prepare("UPDATE gc_accounts SET linked_phone = NULL WHERE id = ?").bind(a.id).run();
        return json({ success: true, linked: false });
    }
    const u = await authenticateUser(env.DB, b.userToken);
    if (!u || u.is_master) return err('יש להתחבר קודם לאתר עכשיו סלומון באותו דפדפן', 401);
    const other = await env.DB.prepare("SELECT id FROM gc_accounts WHERE linked_phone = ? AND id != ?").bind(u.phone, a.id).first();
    if (other) return err('חשבון עכשיו סלומון הזה כבר מחובר לחשבון אחר בצ\'אט', 409);
    await env.DB.prepare("UPDATE gc_accounts SET linked_phone = ? WHERE id = ?").bind(u.phone, a.id).run();
    return json({ success: true, linked: true });
}

// POST /api/gc/account/delete { token, password? } - מחיקת החשבון: יציאה מכל הקבוצות, ההודעות נשארות בשם "חשבון שנמחק"
export async function handleGcAccountDelete(request, env) {
    const b = await body(request);
    const { a, error } = await me(env, b);
    if (error) return error;
    if (a.password_hash && !(await verifyPassword(b.password, a.password_hash))) return err('הסיסמה שגויה', 401);
    await deleteAccount(env, a.id);
    return json({ success: true });
}

async function deleteAccount(env, id) {
    const key = 'a:' + id;
    await env.DB.batch([
        env.DB.prepare("UPDATE gc_members SET status = 'left', display_name = 'חשבון שנמחק' WHERE member_key = ?").bind(key),
        env.DB.prepare("UPDATE gc_messages SET sender_name = 'חשבון שנמחק' WHERE sender_key = ?").bind(key),
        env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ?").bind(id),
        env.DB.prepare("DELETE FROM gc_resets WHERE account_id = ?").bind(id),
        env.DB.prepare("DELETE FROM gc_accounts WHERE id = ?").bind(id),
    ]);
}

// ---------- מרכז השליטה ----------

async function adminOnly(env, b) { return (await isMainAdmin(env, b.adminToken)) ? null : err('למנהל הראשי בלבד', 401); }

// POST /api/admin/gc/accounts { adminToken, q?, status?, offset? }
export async function handleGcAdminAccounts(request, env) {
    const b = await body(request);
    const denied = await adminOnly(env, b);
    if (denied) return denied;
    const q = String(b.q || '').trim().toLowerCase();
    const like = `%${q.replace(/[\\%_]/g, c => '\\' + c)}%`;
    const where = [], vals = [];
    if (q) { where.push("(lower(display_name) LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' OR lower(email) LIKE ? ESCAPE '\\' OR linked_phone LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')"); vals.push(like, like, like, like, like); }
    if (b.status) { where.push('status = ?'); vals.push(b.status === 'blocked' ? 'blocked' : 'active'); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const offset = Math.max(0, Number(b.offset) || 0);
    const [{ results }, total, s] = await Promise.all([
        env.DB.prepare(`SELECT a.*, (SELECT COUNT(*) FROM gc_members m WHERE m.member_key = 'a:' || a.id AND m.status = 'active') AS groups FROM gc_accounts a ${w} ORDER BY a.created_at DESC LIMIT 100 OFFSET ${offset}`).bind(...vals).all(),
        env.DB.prepare(`SELECT COUNT(*) AS n FROM gc_accounts ${w}`).bind(...vals).first(),
        gcSettings(env),
    ]);
    return json({ success: true, total: total ? total.n : 0, settings: s, accounts: (results || []).map(a => ({ ...publicAccount(a, { admin: true }), groups: a.groups })) });
}

// POST /api/admin/gc/account { adminToken, action, id?, ... }
export async function handleGcAdminAccount(request, env) {
    const b = await body(request);
    const denied = await adminOnly(env, b);
    if (denied) return denied;
    if (b.action === 'create') {
        const username = String(b.username || '').trim().toLowerCase();
        const name = cleanName(b.displayName);
        const email = String(b.email || '').trim().toLowerCase();
        if (!USERNAME.test(username)) return err('שם משתמש: 3–30 תווים, אותיות באנגלית, ספרות, נקודה או קו תחתון');
        if (name.length < 2) return err('חסר שם תצוגה');
        if (email && !EMAIL.test(email)) return err('כתובת המייל אינה תקינה');
        if (await env.DB.prepare("SELECT 1 FROM gc_accounts WHERE username = ? OR (? != '' AND lower(email) = ?)").bind(username, email, email).first()) return err('שם המשתמש או המייל כבר רשומים');
        const temp = tempPassword();
        const id = randomId(8);
        await env.DB.prepare("INSERT INTO gc_accounts (id, username, email, display_name, password_hash, color, status, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 'admin')")
            .bind(id, username, email || null, name, await hashPassword(temp), pickColor(id), getIsraelTimeForDB()).run();
        return json({ success: true, id, tempPassword: temp });
    }
    const a = await env.DB.prepare("SELECT * FROM gc_accounts WHERE id = ?").bind(String(b.id || '')).first();
    if (!a) return err('החשבון לא נמצא', 404);
    switch (b.action) {
        case 'block':
            await env.DB.batch([env.DB.prepare("UPDATE gc_accounts SET status = 'blocked' WHERE id = ?").bind(a.id), env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ?").bind(a.id)]);
            return json({ success: true });
        case 'unblock': await env.DB.prepare("UPDATE gc_accounts SET status = 'active' WHERE id = ?").bind(a.id).run(); return json({ success: true });
        case 'logout': await env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ?").bind(a.id).run(); return json({ success: true });
        case 'reset-password': {
            if (!a.username) return err('לחשבון אין שם משתמש. קבעו לו שם משתמש קודם.');
            const temp = tempPassword();
            await env.DB.batch([env.DB.prepare("UPDATE gc_accounts SET password_hash = ? WHERE id = ?").bind(await hashPassword(temp), a.id), env.DB.prepare("DELETE FROM gc_sessions WHERE account_id = ?").bind(a.id)]);
            return json({ success: true, tempPassword: temp });
        }
        case 'update': {
            const fields = {};
            if (b.displayName !== undefined) { const n = cleanName(b.displayName); if (n.length < 2) return err('שם קצר מדי'); fields.display_name = n; }
            if (b.username !== undefined) {
                const u = String(b.username || '').trim().toLowerCase();
                if (u && !USERNAME.test(u)) return err('שם משתמש לא תקין');
                if (u && await env.DB.prepare("SELECT 1 FROM gc_accounts WHERE username = ? AND id != ?").bind(u, a.id).first()) return err('שם המשתמש תפוס');
                fields.username = u || null;
            }
            if (b.email !== undefined) {
                const e = String(b.email || '').trim().toLowerCase();
                if (e && !EMAIL.test(e)) return err('מייל לא תקין');
                if (e && await env.DB.prepare("SELECT 1 FROM gc_accounts WHERE lower(email) = ? AND id != ?").bind(e, a.id).first()) return err('המייל רשום בחשבון אחר');
                fields.email = e || null;
            }
            if (b.unlinkSalamon) fields.linked_phone = null;
            const keys = Object.keys(fields);
            if (keys.length) await env.DB.prepare(`UPDATE gc_accounts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map(k => fields[k]), a.id).run();
            if (fields.display_name) await env.DB.prepare("UPDATE gc_members SET display_name = ? WHERE member_key = ? AND name_locked = 0").bind(fields.display_name, 'a:' + a.id).run();
            return json({ success: true });
        }
        case 'delete': await deleteAccount(env, a.id); return json({ success: true });
    }
    return err('פעולה לא מוכרת');
}

function tempPassword() {
    const abc = 'abcdefghjkmnpqrstuvwxyz';
    const r = crypto.getRandomValues(new Uint8Array(10));
    return [...r.subarray(0, 6)].map(x => abc[x % abc.length]).join('') + [...r.subarray(6)].map(x => x % 10).join('');
}

// POST /api/admin/gc/settings { adminToken, settings? }
export async function handleAdminGcSettings(request, env) {
    const b = await body(request);
    const denied = await adminOnly(env, b);
    if (denied) return denied;
    const i = b.settings || {};
    const v = {};
    if (i.enabled !== undefined) v.groups_enabled = i.enabled ? '1' : '0';
    if (['open', 'invite', 'closed'].includes(i.registration)) v.gc_registration = i.registration;
    if (i.salamonLogin !== undefined) v.gc_salamon_login = i.salamonLogin ? '1' : '0';
    if (['admin', 'all'].includes(i.groupCreation)) v.gc_group_creation = i.groupCreation;
    if (Object.keys(v).length) await setSettings(env, v, getIsraelTimeForDB());
    return json({ success: true, settings: await gcSettings(env) });
}
