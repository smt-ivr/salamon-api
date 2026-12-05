// gcRealtime.js
// עדכונים בזמן אמת לצ'אט הקבוצתי (Durable Objects): לכל קבוצה "חדר" אחד שכל המחוברים אליה מחזיקים מולו
// חיבור פתוח (WebSocket). כשמשהו משתנה בקבוצה, השרת מודיע לחדר והחדר מעביר מיד לכל המחוברים.
// החדר "נרדם" כשאין פעילות (בלי עלות), והחיבורים נשארים פתוחים. אם החיבור נחסם (למשל בסינון),
// האתר חוזר לבדוק כל כמה שניות, כך שהצ'אט עובד גם בלי זה.

import { DurableObject } from 'cloudflare:workers';
import { sign } from './gcCore.js';

const TICKET_SECONDS = 60;

export class GroupHub extends DurableObject {
    async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/notify') {
            const msg = await request.text();
            for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch (e) {} }
            return new Response('ok');
        }
        if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server, [url.searchParams.get('k') || '']);
        return new Response(null, { status: 101, webSocket: client });
    }
    async webSocketMessage(ws, message) {
        if (message === 'ping') ws.send('pong');
    }
    async webSocketClose(ws, code, reason) {
        try { ws.close(code, reason); } catch (e) {}
    }
}

// הודעה לכל המחוברים לקבוצה. אם השירות לא זמין, לא קורה כלום (האתר ממשיך לבדוק בעצמו)
export async function notifyGroup(env, groupId, event) {
    if (!env.GROUP_HUB) return;
    try {
        const stub = env.GROUP_HUB.get(env.GROUP_HUB.idFromName('g:' + groupId));
        await stub.fetch('https://hub/notify', { method: 'POST', body: JSON.stringify(event) });
    } catch (e) { console.error('gc notify', e); }
}

// כרטיס חיבור קצר-מועד (נוצר אחרי בדיקת ההרשאה), כדי שהטוקן עצמו לא יופיע בכתובת
export async function socketTicket(env, request, groupId, key) {
    const exp = Math.floor(Date.now() / 1000) + TICKET_SECONDS;
    const u = new URL(request.url);
    const base = u.origin + u.pathname.slice(0, u.pathname.indexOf('/api/')) + '/api/gc/ws';
    const q = new URLSearchParams({ g: String(groupId), k: key, e: String(exp), s: await sign(env, `ws.${groupId}.${key}.${exp}`) });
    return (base.startsWith('https') ? base.replace('https', 'wss') : base.replace('http', 'ws')) + '?' + q;
}

// GET /api/gc/ws?g&k&e&s - חיבור לחדר של הקבוצה
export async function handleGcSocket(request, env) {
    if (!env.GROUP_HUB) return new Response('Realtime unavailable', { status: 503 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const q = new URL(request.url).searchParams;
    const g = q.get('g'), k = q.get('k'), e = Number(q.get('e'));
    if (!g || !k || !e || e < Date.now() / 1000 || q.get('s') !== await sign(env, `ws.${g}.${k}.${e}`)) return new Response('Forbidden', { status: 403 });
    const stub = env.GROUP_HUB.get(env.GROUP_HUB.idFromName('g:' + g));
    return stub.fetch(`https://hub/connect?k=${encodeURIComponent(k)}`, request);
}
