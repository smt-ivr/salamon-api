// schema.js
// יצירת הטבלאות של מערכות הצ'אט, המעקב ונעילות השמות.
// רץ פעם אחת לכל מופע של ה-Worker, כך שאין צורך להריץ מיגרציות ידנית.

const STATEMENTS = [
    `CREATE TABLE IF NOT EXISTS user_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT,
        action TEXT NOT NULL,
        details TEXT,
        ip TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_user_activity_phone ON user_activity (phone, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_user_activity_created ON user_activity (created_at)`,

    `CREATE TABLE IF NOT EXISTS user_presence (
        phone TEXT PRIMARY KEY,
        last_seen_at TEXT,
        last_ip TEXT,
        last_user_agent TEXT,
        last_login_at TEXT,
        last_login_method TEXT
    )`,

    `CREATE TABLE IF NOT EXISTS chat_threads (
        user_phone TEXT PRIMARY KEY,
        user_typing_at TEXT,
        admin_typing_at TEXT,
        pinned INTEGER DEFAULT 0,
        archived INTEGER DEFAULT 0,
        note TEXT DEFAULT '',
        admin_notified_at TEXT,
        user_notified_at TEXT,
        user_seen_at TEXT,
        updated_at TEXT
    )`,

    // העלאות בחלקים שעוד לא הסתיימו
    `CREATE TABLE IF NOT EXISTS chat_uploads (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        phone TEXT NOT NULL,
        file_key TEXT NOT NULL,
        upload_id TEXT NOT NULL,
        file_name TEXT,
        file_type TEXT,
        file_size INTEGER,
        created_at TEXT
    )`,

    `CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT
    )`,

    `CREATE TABLE IF NOT EXISTS name_locks (
        phone TEXT PRIMARY KEY,
        locked_name TEXT,
        mode TEXT NOT NULL DEFAULT 'staff',
        starts_at TEXT,
        expires_at TEXT,
        reason TEXT DEFAULT '',
        created_at TEXT,
        updated_at TEXT,
        last_enforced_at TEXT,
        enforce_count INTEGER DEFAULT 0
    )`,

    `CREATE INDEX IF NOT EXISTS idx_chat_messages_phone_id ON chat_messages (user_phone, id)`,

    `CREATE TABLE IF NOT EXISTS admin_sessions (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        subject TEXT NOT NULL,
        remember INTEGER DEFAULT 0,
        created_at TEXT,
        last_used_at TEXT,
        expires_at TEXT,
        ip TEXT,
        user_agent TEXT
    )`,

    // צ'אט קבוצתי
    `CREATE TABLE IF NOT EXISTS chat_groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        color TEXT DEFAULT '',
        settings TEXT DEFAULT '{}',
        archived INTEGER DEFAULT 0,
        last_message_id INTEGER DEFAULT 0,
        created_at TEXT,
        updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS group_members (
        group_id INTEGER NOT NULL,
        member_key TEXT NOT NULL,
        role TEXT DEFAULT 'member',
        status TEXT DEFAULT 'active',
        display_name TEXT,
        muted_until TEXT,
        banned_until TEXT,
        ban_reason TEXT,
        joined_at TEXT,
        added_by TEXT,
        last_read_id INTEGER DEFAULT 0,
        last_seen_at TEXT,
        typing_at TEXT,
        last_post_at TEXT,
        PRIMARY KEY (group_id, member_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_group_members_key ON group_members (member_key)`,
    `CREATE TABLE IF NOT EXISTS group_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL,
        sender_key TEXT,
        sender_name TEXT,
        sender_role TEXT,
        text TEXT DEFAULT '',
        reply_to INTEGER,
        file_key TEXT, file_name TEXT, file_type TEXT, file_size INTEGER, file_thumb_key TEXT, file_meta TEXT,
        pinned INTEGER DEFAULT 0,
        is_deleted INTEGER DEFAULT 0,
        deleted_by TEXT,
        edited_at TEXT,
        kind TEXT DEFAULT 'msg',
        created_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages (group_id, id)`,
    `CREATE TABLE IF NOT EXISTS group_guests (
        id TEXT PRIMARY KEY,
        name TEXT,
        phone TEXT,
        token_hash TEXT,
        created_at TEXT,
        last_seen_at TEXT,
        blocked INTEGER DEFAULT 0
    )`,
    `CREATE INDEX IF NOT EXISTS idx_group_guests_token ON group_guests (token_hash)`,
    `CREATE TABLE IF NOT EXISTS group_invites (
        id TEXT PRIMARY KEY,
        group_id INTEGER,
        code TEXT UNIQUE,
        created_by TEXT,
        created_at TEXT,
        expires_at TEXT,
        max_uses INTEGER,
        uses INTEGER DEFAULT 0,
        role TEXT DEFAULT 'member',
        approval INTEGER DEFAULT 0,
        allow_guests INTEGER DEFAULT 1,
        allow_users INTEGER DEFAULT 1,
        revoked INTEGER DEFAULT 0,
        note TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS group_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER,
        actor TEXT,
        actor_name TEXT,
        action TEXT,
        target TEXT,
        details TEXT,
        created_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_group_log_group ON group_log (group_id, id)`,

    // צ'אט קבוצתי (גרסה 2): חשבונות משלו, חיבורים, קבוצות, חברים, הודעות, היסטוריית עריכות, תגובות, הזמנות ויומן
    `CREATE TABLE IF NOT EXISTS gc_accounts (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE,
        email TEXT UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT,
        color TEXT,
        bio TEXT,
        linked_phone TEXT UNIQUE,
        phone TEXT,
        status TEXT DEFAULT 'active',
        created_at TEXT,
        created_by TEXT,
        last_login_at TEXT,
        last_seen_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS gc_sessions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        remember INTEGER DEFAULT 0,
        created_at TEXT, last_used_at TEXT, expires_at TEXT,
        ip TEXT, user_agent TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_gc_sessions_account ON gc_sessions (account_id)`,
    `CREATE TABLE IF NOT EXISTS gc_login_attempts (ip TEXT, login TEXT, created_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS idx_gc_login_attempts ON gc_login_attempts (created_at)`,
    `CREATE TABLE IF NOT EXISTS gc_resets (account_id TEXT PRIMARY KEY, code_hash TEXT, expires_at TEXT, attempts INTEGER DEFAULT 0, created_at TEXT)`,
    `CREATE TABLE IF NOT EXISTS gc_groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        color TEXT DEFAULT '',
        settings TEXT DEFAULT '{}',
        archived INTEGER DEFAULT 0,
        last_message_id INTEGER DEFAULT 0,
        created_by TEXT,
        created_at TEXT,
        updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS gc_members (
        group_id INTEGER NOT NULL,
        member_key TEXT NOT NULL,
        role TEXT DEFAULT 'member',
        status TEXT DEFAULT 'active',
        display_name TEXT,
        name_locked INTEGER DEFAULT 0,
        muted_until TEXT, banned_until TEXT, ban_reason TEXT,
        muted_notify INTEGER DEFAULT 0,
        joined_at TEXT, added_by TEXT,
        last_read_id INTEGER DEFAULT 0,
        last_seen_at TEXT, typing_at TEXT, last_post_at TEXT,
        PRIMARY KEY (group_id, member_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_gc_members_key ON gc_members (member_key)`,
    `CREATE TABLE IF NOT EXISTS gc_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL,
        sender_key TEXT, sender_name TEXT, sender_role TEXT,
        text TEXT DEFAULT '',
        reply_to INTEGER,
        file_key TEXT, file_name TEXT, file_type TEXT, file_size INTEGER, file_thumb_key TEXT, file_meta TEXT,
        pinned INTEGER DEFAULT 0,
        is_deleted INTEGER DEFAULT 0, deleted_by TEXT, deleted_at TEXT, deleted_text TEXT,
        edited_at TEXT, edit_count INTEGER DEFAULT 0,
        kind TEXT DEFAULT 'msg',
        created_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_gc_messages_group ON gc_messages (group_id, id)`,
    `CREATE TABLE IF NOT EXISTS gc_edits (id INTEGER PRIMARY KEY AUTOINCREMENT, message_id INTEGER NOT NULL, text TEXT, edited_at TEXT, edited_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS idx_gc_edits_msg ON gc_edits (message_id)`,
    `CREATE TABLE IF NOT EXISTS gc_reactions (message_id INTEGER NOT NULL, member_key TEXT NOT NULL, emoji TEXT NOT NULL, created_at TEXT, PRIMARY KEY (message_id, member_key, emoji))`,
    `CREATE TABLE IF NOT EXISTS gc_hidden (message_id INTEGER NOT NULL, member_key TEXT NOT NULL, created_at TEXT, PRIMARY KEY (message_id, member_key))`,
    `CREATE TABLE IF NOT EXISTS gc_invites (
        id TEXT PRIMARY KEY, group_id INTEGER, code TEXT UNIQUE, created_by TEXT, created_at TEXT, expires_at TEXT,
        max_uses INTEGER, uses INTEGER DEFAULT 0, role TEXT DEFAULT 'member', approval INTEGER DEFAULT 0, revoked INTEGER DEFAULT 0, note TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS gc_log (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER, actor TEXT, actor_name TEXT, action TEXT, target TEXT, details TEXT, created_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS idx_gc_log_group ON gc_log (group_id, id)`,

    // יומן התחברויות ופעולות מאסטר (נפרד מהיומן של הלקוח, ורק המנהל הראשי רואה אותו)
    `CREATE TABLE IF NOT EXISTS master_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT,
        action TEXT NOT NULL,
        details TEXT,
        ip TEXT,
        user_agent TEXT,
        session TEXT,
        created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_master_log_phone ON master_log (phone, id)`,

    `CREATE TABLE IF NOT EXISTS admin_login_attempts (
        ip TEXT,
        created_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_admin_login_attempts_ip ON admin_login_attempts (ip, created_at)`,

    // קישורים חד-פעמיים במיילים ללקוח (נשמר רק hash של הטוקן) + תיעוד פתיחה
    `CREATE TABLE IF NOT EXISTS chat_email_links (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        message_id INTEGER,
        email TEXT,
        created_at TEXT,
        expires_at TEXT,
        sent_ok INTEGER DEFAULT 0,
        used_at TEXT,
        used_ip TEXT,
        used_user_agent TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chat_email_links_phone ON chat_email_links (phone, message_id)`,

    // מערכת הדיוור: דיוורים, נמען-נמען (עם מעקב פתיחה/הקלקה) והקלקות לפי קישור
    `CREATE TABLE IF NOT EXISTS mail_campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject TEXT NOT NULL,
        preheader TEXT,
        design TEXT,
        audience TEXT,
        links TEXT,
        status TEXT DEFAULT 'draft',
        scheduled_at TEXT,
        started_at TEXT,
        sent_at TEXT,
        total INTEGER DEFAULT 0,
        sent_ok INTEGER DEFAULT 0,
        sent_fail INTEGER DEFAULT 0,
        created_at TEXT,
        updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS mail_sends (
        id TEXT PRIMARY KEY,
        campaign_id INTEGER NOT NULL,
        phone TEXT,
        email TEXT NOT NULL,
        name TEXT,
        status TEXT DEFAULT 'pending',
        error TEXT,
        created_at TEXT,
        sent_at TEXT,
        opened_at TEXT,
        open_count INTEGER DEFAULT 0,
        clicked_at TEXT,
        click_count INTEGER DEFAULT 0,
        last_ip TEXT,
        last_device TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_mail_sends_campaign ON mail_sends (campaign_id, status)`,
    `CREATE TABLE IF NOT EXISTS mail_clicks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        send_id TEXT,
        campaign_id INTEGER,
        link_index INTEGER,
        clicked_at TEXT,
        ip TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_mail_clicks_campaign ON mail_clicks (campaign_id)`,

    // קמפיינים: הקלקות וסגירות, וערכות עיצוב שמורות
    `CREATE TABLE IF NOT EXISTS system_message_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id INTEGER NOT NULL,
        phone TEXT,
        event TEXT NOT NULL,
        created_at TEXT NOT NULL,
        ip TEXT,
        device TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sm_events_msg ON system_message_events (message_id, event)`,
    `CREATE INDEX IF NOT EXISTS idx_sm_logs_msg ON system_message_logs (message_id, phone)`,
    `CREATE TABLE IF NOT EXISTS ad_designs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        bg_color TEXT,
        text_color TEXT,
        design TEXT,
        created_at TEXT,
        updated_at TEXT
    )`,

    // העדפות אישיות של הגרסה החדשה (מסונכרנות בין מכשירים)
    `CREATE TABLE IF NOT EXISTS user_prefs (
        phone TEXT PRIMARY KEY,
        prefs TEXT,
        updated_at TEXT,
        last_v2_at TEXT,
        v2_opens INTEGER DEFAULT 0
    )`,

    // הודעות קוליות: מי ראה את ההודעה ברשימה באתר
    `CREATE TABLE IF NOT EXISTS message_views (
        file_id TEXT NOT NULL,
        phone TEXT NOT NULL,
        first_seen_at TEXT,
        last_seen_at TEXT,
        view_count INTEGER DEFAULT 1,
        PRIMARY KEY (file_id, phone)
    )`,

    // אפליקציית האנדרואיד: מכשירים שמקבלים התראות (Firebase), גם כשהאפליקציה סגורה
    `CREATE TABLE IF NOT EXISTS push_devices (
        token TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        platform TEXT DEFAULT 'android',
        app_version TEXT,
        created_at TEXT,
        last_seen_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_push_devices_phone ON push_devices (phone)`,
];

// עמודות שנוספות לטבלאות קיימות. SQLite לא תומך ב-IF NOT EXISTS על עמודות, לכן כל אחת נבדקת בנפרד.
const COLUMNS = [
    ['chat_messages', 'reply_to', 'INTEGER'],
    // החרגה ללקוח: גודל קובץ מרבי (MB). ריק = ברירת המחדל מההגדרות
    ['chat_threads', 'max_file_mb', 'INTEGER'],
    ['chat_messages', 'edited_at', 'TEXT'],
    // מצב הלשונית של הלקוח: active / hidden / offline
    ['user_presence', 'page_state', 'TEXT'],
    ['user_presence', 'page_state_at', 'TEXT'],
    // מחיקה רכה בצ'אט: עותק שרק המנהל רואה, לשחזור
    ['chat_messages', 'deleted_text', 'TEXT'],
    ['chat_messages', 'deleted_at', 'TEXT'],
    // קבצים מצורפים בצ'אט (נשמרים ב-R2, הטוקן משמש לקישור ההורדה)
    ['chat_messages', 'file_key', 'TEXT'],
    ['chat_messages', 'file_name', 'TEXT'],
    ['chat_messages', 'file_type', 'TEXT'],
    ['chat_messages', 'file_size', 'INTEGER'],
    ['chat_messages', 'file_token', 'TEXT'],
    // מגבלות שהמנהל קבע לקובץ ששלח: מספר צפיות, תוקף, ומעקב צפיות
    ['chat_messages', 'file_max_views', 'INTEGER'],
    ['chat_messages', 'file_views', 'INTEGER DEFAULT 0'],
    ['chat_messages', 'file_expires_at', 'TEXT'],
    ['chat_messages', 'file_last_viewed_at', 'TEXT'],
    // תמונה מקדימה לקובץ (פריים מסרטון, עמוד ראשון של PDF) ופרטים: מידות, אורך, מספר עמודים
    ['chat_messages', 'file_thumb_key', 'TEXT'],
    ['chat_messages', 'file_meta', 'TEXT'],
    // האזנות באתר: כמה פעמים ומתי לאחרונה (השורה נוצרת בהאזנה הראשונה)
    ['message_listens', 'listen_count', 'INTEGER DEFAULT 1'],
    ['message_listens', 'last_listened_at', 'TEXT'],
    // קמפיינים מתקדמים
    ['system_messages', 'placement', 'TEXT'],
    ['system_messages', 'starts_at', 'TEXT'],
    ['system_messages', 'is_paused', 'INTEGER DEFAULT 0'],
    ['system_messages', 'audience', 'TEXT'],
    ['system_messages', 'cta_label', 'TEXT'],
    ['system_messages', 'cta_url', 'TEXT'],
    ['system_messages', 'design', 'TEXT'],
    ['system_message_logs', 'device', 'TEXT'],
    // האפליקציה הייעודית: פרטי מכשיר והגדרות התראות לכל מכשיר
    ['push_devices', 'kind', "TEXT DEFAULT 'web'"],
    ['push_devices', 'device_id', 'TEXT'],
    ['push_devices', 'device_model', 'TEXT'],
    ['push_devices', 'os_version', 'TEXT'],
    ['push_devices', 'notify_feed', 'INTEGER DEFAULT 1'],
    ['push_devices', 'notify_chat', 'INTEGER DEFAULT 1'],
    ['push_devices', 'notify_groups', 'INTEGER DEFAULT 1'],
];

let ready = null;

export function ensureSchema(env) {
    if (!ready) {
        ready = (async () => {
            await env.DB.batch(STATEMENTS.map(sql => env.DB.prepare(sql)));
            for (const [table, column, type] of COLUMNS) {
                const info = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
                const cols = info.results || [];
                if (cols.length && !cols.some(c => c.name === column)) {
                    await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`).run();
                }
            }
        })().catch(err => {
            ready = null; // ניסיון חוזר בבקשה הבאה
            throw err;
        });
    }
    return ready;
}

// ---------- הגדרות מערכת (key/value) ----------

export const SETTING_DEFAULTS = {
    notify_admin_enabled: '1',
    notify_admin_email: '',
    notify_idle_minutes: '5',
    notify_cooldown_minutes: '30',
    customer_email_mode: 'auto',
    customer_offline_minutes: '3',
    admin_last_active_at: '',
    // פרטיות מול הלקוחות
    admin_show_presence: '1',
    admin_show_typing: '1',
    admin_show_read_receipts: '1',
    // מצב הנוכחות שהמרכז השליטה מדווח (online / away / offline)
    admin_presence_state: '',
    admin_presence_at: '',
    // חשבון האתר היחיד שמורשה להיכנס למרכז השליטה כמנהל-על
    super_admin_phone: '',
    // גישה לקבצים בצ'אט: '1' לפי חיבור (עוגייה, קישור קבוע), '0' לפי טוקן (קישור חתום ומוגבל בזמן)
    file_access_cookie: '1',
    // גודל קובץ מרבי שלקוח יכול לשלוח בצ'אט (MB). אפשר להחריג לקוח מסוים מתוך השיחה
    chat_user_max_mb: '50',
};

// הגדרות שהמנהל יכול לערוך ממסך ההגדרות
export const EDITABLE_SETTINGS = ['notify_admin_enabled', 'notify_idle_minutes', 'notify_cooldown_minutes',
    'admin_show_presence', 'admin_show_typing', 'admin_show_read_receipts', 'file_access_cookie', 'chat_user_max_mb'];

export async function getSettings(env) {
    const { results } = await env.DB.prepare("SELECT key, value FROM app_settings").all();
    const out = { ...SETTING_DEFAULTS };
    for (const row of results || []) out[row.key] = row.value ?? '';
    return out;
}

export async function setSettings(env, values, now) {
    const entries = Object.entries(values);
    if (!entries.length) return;
    await env.DB.batch(entries.map(([key, value]) =>
        env.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
            .bind(key, String(value ?? ''), now)
    ));
}
