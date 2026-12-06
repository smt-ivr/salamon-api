// worker.js
import { handleCheckIdentifier, handleRegister, handleLogin, handleGoogleLogin, handleGetProfile, handleUpdateProfile, handleChangePassword, handleResetPasswordConfirm, handleLogout, authenticateUser, handleCheckUnsubscribeToken, handleConfirmUnsubscribe, handleUnblockEmail } from './auth.js';
import { handlePushRegister, handlePushUnregister, checkNewFeedMessages } from './push.js';
import { handleNativeConfig, handleNativeLogin, handleNativeLoginGoogle, handleNativeLoginSession, handleNativeCrash, handleAdminNativeCrashes, handleNativeLogout, handleNativeHeartbeat, handleNativeTestPush, handleNativePoll, handleAdminNativeConfig, handleAdminNativeDevices, handleAdminNativePush, handleNativeAck, handleAdminNativeCommand, handleNativeMembers } from './nativeapp.js';
import { handleAppHello, handleAppDownload, handleAppInfo, handleAdminApp, handleAdminAppBlock, appBlockGuard } from './app.js';
import { handleAdminGetUsers, handleAdminUpdateUser, handleAdminGetUserFullProfile, handleAdminDisconnectUserTokens, handleAdminCreateUser, handleAdminDeleteUser, handleAdminGetTables, handleAdminExecuteQuery, handleAdminUpdateYemotName, handleAdminGetPermissions, handleAdminGetAuditLogs, handleAdminGetYemotNamesList } from './admin.js';
import { VerificationSystem } from './verification.js';
import { handleGetMessages, handleStreamMessage } from './messages.js';
import { handleUploadMessage } from './upload.js';
import { processTzintukRequest } from './tzintuk.js';
import { handleCheckDeleteEligibility, handleDeleteMessage } from './delete.js';
import { handleGetSystemMessagesForUser, handleAdminListSystemMessages, handleAdminSaveSystemMessage, handleAdminDeleteSystemMessage, handleAdminGetAdLogs, handleSystemMessageEvent, handleAdminSystemMessageAction, handleAdminAdDesigns } from './systemMessage.js';
import { handleAdminMailAudience, handleAdminMailPreview, handleAdminMailTest, handleAdminMailSend, handleAdminMailList, handleAdminMailGet, handleAdminMailDelete, handleAdminMailCancel, handleMailOpen, handleMailClick, processScheduledMail } from './mail.js';
import { handleV2Config, handleV2Prefs, handleV2Audience, handleAdminV2Settings } from './v2.js';
import { handleAdminVoiceList, handleAdminVoicePhoneStats, handleAdminVoiceAudience } from './voice.js';
import { handleGetListenStats } from './listenStats.js';
import { handlePhoneApiStats } from './phoneApi.js';
import { handleGetSystemStats } from './stats.js';

import {
    handleUserGetChat, handleUserCheckUnread, handleUserSendMessage, handleUserMarkRead, handleUserDeleteMessage, handleUserTyping, handleUserPresence, handleUserEmailLink,
    handleAdminGetConversations, handleAdminGetChat, handleAdminSendMessage, handleAdminMarkRead, handleAdminDeleteMessage as handleAdminDeleteChatMessage, handleAdminRestoreMessage, handleAdminPurgeChat, handleAdminSendCustomEmail,
    handleAdminEditMessage, handleAdminTyping, handleAdminThreadMeta, handleAdminMarkUnread, handleAdminSearchMessages, handleAdminChatSettings, handleAdminChatTestEmail,
    handleUserSendFile, handleAdminSendFile, handleAdminFileLimits,
    handleChatUploadStart, handleChatUploadPart, handleChatUploadComplete, handleChatUploadAbort
} from './chat.js';
import { handleChatFile, handleChatFileThumb, handleChatFileLink, handleChatFileGet, handleChatFileCookie } from './chatFiles.js';
import { handleAdminMaster, handleAdminMasterSave, handleAdminMasterEnd } from './master.js';
import { handleGcConfig, handleGcRegister, handleGcLogin, handleGcSalamonLogin, handleGcLogout, handleGcForgot, handleGcReset, handleGcMe, handleGcAccountUpdate, handleGcPasswordChange, handleGcSessions, handleGcLinkSalamon, handleGcAccountDelete, handleGcAdminAccounts, handleGcAdminAccount, handleAdminGcSettings } from './gcAccounts.js';
import { handleGcGroups, handleGcCreate, handleGcOpen, handleGcMessages, handleGcSend, handleGcSendFile, handleGcFileThumb, handleGcFileLink, handleGcSiteBadge, handleGcEdit, handleGcHistory, handleGcDelete, handleGcRestore, handleGcReact, handleGcPin, handleGcSeen, handleGcRead, handleGcTyping, handleGcSearch, handleGcNotify, handleGcTicket, handleGcJoin, handleGcLeave, handleGcInviteInfo, handleGcInviteAccept, handleGcModMembers, handleGcModAction, handleGcModAdd, handleGcAccountSearch, handleGcModInvites, handleGcModSettings, handleGcModLog, handleAdminGcGroups, handleAdminGcGroupSave, handleAdminGcGroupDelete, handleGcFileGet } from './gcGroups.js';
import { handleGcSocket } from './gcRealtime.js';
export { GroupHub } from './gcRealtime.js';
import { ensureSchema } from './schema.js';
import { handleAccountSecurity } from './account.js';
import { handleAdminLogin, handleAdminLoginWithUser, handleAdminMe, handleAdminLogout, handleAdminSessions, handleAdminAccount, handleAdminPresence, isMainAdmin, sessionExpired } from './adminAuth.js';
import { beginTracking, finishTracking, handleAdminActivityOnline, handleAdminActivityFeed, handleAdminActivityUser, pruneActivity } from './activity.js';
import { handleAdminNameLocksList, handleAdminNameLocksSave, handleAdminNameLocksDelete, handleAdminNameLocksEnforce, enforceNameLocks } from './nameLocks.js';

export default {
    async fetch(request, env, ctx) {
        const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,HEAD,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-User-Token, X-Admin-Token" };
        if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

        const url = new URL(request.url);
        const pathname = url.pathname.replace(/\/$/, "");
        const userIp = request.headers.get('cf-connecting-ip') || '0.0.0.0';
        // חיבור בזמן אמת לצ'אט הקבוצתי: מוחזר כמו שהוא (תשובת WebSocket לא עוברת את העטיפה הרגילה)
        if (pathname.endsWith('/api/gc/ws')) {
            await ensureSchema(env).catch(() => {});
            return handleGcSocket(request, env);
        }

        let tracking = null;
        try {
            // אם יצירת הטבלאות נכשלת, שאר המערכת ממשיכה לעבוד כרגיל
            await ensureSchema(env).catch(e => console.error('schema', e));
            tracking = await beginTracking(request, env, pathname, userIp).catch(e => { console.error('tracking', e); return null; });

            let response;
            // חיבור מנהל שפג תוקפו: מחזירים 401 אחיד, כדי שמרכז השליטה יחזיר למסך הכניסה
            const isAdminPath = pathname.includes('/api/admin/') || pathname.includes('/api/verify/admin/');
            const publicAdminPath = /\/api\/admin\/(login|login\/user|logout|permissions)$/.test(pathname);
            if (isAdminPath && !publicAdminPath && request.method === 'POST') {
                const peek = await request.clone().json().catch(() => ({}));
                if (peek.adminToken && !(await isMainAdmin(env, peek.adminToken))) response = sessionExpired();
            }
            // משתמש שנחסם באפליקציה: בקשות מהאפליקציה עם הטוקן שלו נדחות (באתר בדפדפן הוא ממשיך כרגיל)
            if (!response && !isAdminPath) response = await appBlockGuard(request, env);
            const verifySystem = new VerificationSystem(env.DB, env.YEMOT_TOKEN);

            if (response) { /* כבר נקבעה תשובה (חיבור מנהל לא תקף) */ }
            else if (pathname.endsWith("/api/phone/stats")) response = await handlePhoneApiStats(request, env);
            
            else if (request.method === "POST" && pathname.endsWith("/api/system-message")) response = await handleGetSystemMessagesForUser(request, env, userIp);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/system-messages/list")) response = await handleAdminListSystemMessages(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/system-messages/save")) response = await handleAdminSaveSystemMessage(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/system-messages/delete")) response = await handleAdminDeleteSystemMessage(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/system-messages/logs")) response = await handleAdminGetAdLogs(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/system-messages/action")) response = await handleAdminSystemMessageAction(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/system-messages/designs")) response = await handleAdminAdDesigns(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/system-message/event")) response = await handleSystemMessageEvent(request, env, userIp);

            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/audience")) response = await handleAdminMailAudience(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/preview")) response = await handleAdminMailPreview(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/test")) response = await handleAdminMailTest(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/send")) response = await handleAdminMailSend(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/list")) response = await handleAdminMailList(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/get")) response = await handleAdminMailGet(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/delete")) response = await handleAdminMailDelete(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/mail/cancel")) response = await handleAdminMailCancel(request, env);
            else if (request.method === "GET" && /\/api\/m\/o\/ms_[a-f0-9]+\.gif$/.test(pathname)) response = await handleMailOpen(request, env, userIp);
            else if (request.method === "GET" && /\/api\/m\/c\/ms_[a-f0-9]+\/\d+$/.test(pathname)) response = await handleMailClick(request, env, userIp);

            else if (request.method === "POST" && pathname.endsWith("/api/v2/config")) response = await handleV2Config(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/v2/prefs")) response = await handleV2Prefs(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/v2/audience")) response = await handleV2Audience(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/v2/settings")) response = await handleAdminV2Settings(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/voice/list")) response = await handleAdminVoiceList(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/voice/phone-stats")) response = await handleAdminVoicePhoneStats(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/voice/audience")) response = await handleAdminVoiceAudience(request, env);
            
            else if (pathname.endsWith("/api/app/config") && (request.method === "GET" || request.method === "POST")) response = await handleNativeConfig(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/login")) response = await handleNativeLogin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/login/google")) response = await handleNativeLoginGoogle(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/login/session")) response = await handleNativeLoginSession(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/crash")) response = await handleNativeCrash(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app/crashes")) response = await handleAdminNativeCrashes(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/logout")) response = await handleNativeLogout(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/heartbeat")) response = await handleNativeHeartbeat(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/test-push")) response = await handleNativeTestPush(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/poll")) response = await handleNativePoll(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/ack")) response = await handleNativeAck(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/members")) response = await handleNativeMembers(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app/config")) response = await handleAdminNativeConfig(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app/devices")) response = await handleAdminNativeDevices(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app/push")) response = await handleAdminNativePush(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app/command")) response = await handleAdminNativeCommand(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/app/hello")) response = await handleAppHello(request, env);
            else if (request.method === "GET" && pathname.endsWith("/api/app/download")) response = await handleAppDownload(request, env, ctx);
            else if (request.method === "GET" && pathname.endsWith("/api/app/info")) response = await handleAppInfo(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app")) response = await handleAdminApp(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/app/block")) response = await handleAdminAppBlock(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/push/register")) response = await handlePushRegister(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/push/unregister")) response = await handlePushUnregister(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/messages/list")) response = await handleGetMessages(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/messages/upload")) response = await handleUploadMessage(request, env);
            else if (request.method === "GET" && pathname.endsWith("/api/messages/stream")) response = await handleStreamMessage(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/messages/tzintuk")) {
                const body = await request.json().catch(() => ({}));
                if (!body.userToken) response = Response.json({ error: "חסר אימות משתמש" }, { status: 401 });
                else {
                    const user = await authenticateUser(env.DB, body.userToken);
                    if (!user) response = Response.json({ error: "הרשאות משתמש לא חוקיות או פג תוקף" }, { status: 403 });
                    else {
                        const result = await processTzintukRequest(env, user.phone, env.YEMOT_TOKEN);
                        response = Response.json(result, { status: result.success ? 200 : 400 });
                    }
                }
            }
            else if (request.method === "POST" && pathname.endsWith("/api/messages/check-delete")) response = await handleCheckDeleteEligibility(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/messages/delete")) response = await handleDeleteMessage(request, env, userIp);
            else if (request.method === "POST" && pathname.endsWith("/api/messages/stats")) response = await handleGetListenStats(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/stats/members")) response = await handleGetSystemStats(request, env);

            else if (request.method === "POST" && pathname.endsWith("/api/verify/send")) {
                const body = await request.json().catch(() => ({}));
                if (body.intent === 'reset') {
                    const identifier = body.identifier || body.phone;
                    if (!identifier) response = Response.json({ error: "חסר מזהה משתמש" }, { status: 400 });
                    else {
                        const result = await verifySystem.requestPasswordReset(identifier, userIp, env);
                        response = Response.json({ success: result.success, message: result.message, sessionId: result.sessionId, phone: result.phone }, { status: result.success ? 200 : 400 });
                    }
                } else {
                    if (!body.phone) response = Response.json({ error: "חסר מספר טלפון" }, { status: 400 });
                    else {
                        const result = await verifySystem.requestVerification(body.phone, userIp, body.intent || 'register');
                        response = Response.json(result, { status: result.success ? 200 : 400 });
                    }
                }
            }
            else if (request.method === "POST" && pathname.endsWith("/api/verify/check")) {
                const body = await request.json().catch(() => ({}));
                if (!body.sessionId || !body.phone || !body.code) response = Response.json({ error: "חסרים פרטי אימות" }, { status: 400 });
                else {
                    const result = await verifySystem.verifyCode(body.sessionId, body.phone, userIp, body.code);
                    response = Response.json(result, { status: result.success ? 200 : 400 });
                }
            }

            // צ'אט קבוצתי
            else if (request.method === "POST" && pathname.endsWith("/api/gc/config")) response = await handleGcConfig(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/auth/register")) response = await handleGcRegister(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/auth/login")) response = await handleGcLogin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/auth/salamon")) response = await handleGcSalamonLogin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/auth/logout")) response = await handleGcLogout(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/auth/forgot")) response = await handleGcForgot(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/auth/reset")) response = await handleGcReset(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/me")) response = await handleGcMe(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/account/update")) response = await handleGcAccountUpdate(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/account/password")) response = await handleGcPasswordChange(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/account/sessions")) response = await handleGcSessions(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/account/salamon")) response = await handleGcLinkSalamon(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/account/delete")) response = await handleGcAccountDelete(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/gc/accounts")) response = await handleGcAdminAccounts(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/gc/account")) response = await handleGcAdminAccount(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/gc/settings")) response = await handleAdminGcSettings(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/groups")) response = await handleGcGroups(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/group/create")) response = await handleGcCreate(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/group/open")) response = await handleGcOpen(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/messages")) response = await handleGcMessages(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/send")) response = await handleGcSend(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/send-file")) response = await handleGcSendFile(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/file-thumb")) response = await handleGcFileThumb(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/site-badge")) response = await handleGcSiteBadge(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/file-link")) response = await handleGcFileLink(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/edit")) response = await handleGcEdit(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/history")) response = await handleGcHistory(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/delete")) response = await handleGcDelete(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/restore")) response = await handleGcRestore(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/react")) response = await handleGcReact(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/pin")) response = await handleGcPin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/seen")) response = await handleGcSeen(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/read")) response = await handleGcRead(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/typing")) response = await handleGcTyping(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/search")) response = await handleGcSearch(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/notify")) response = await handleGcNotify(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/ticket")) response = await handleGcTicket(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/join")) response = await handleGcJoin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/leave")) response = await handleGcLeave(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/invite/info")) response = await handleGcInviteInfo(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/invite/accept")) response = await handleGcInviteAccept(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/members")) response = await handleGcModMembers(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/action")) response = await handleGcModAction(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/add")) response = await handleGcModAdd(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/search")) response = await handleGcAccountSearch(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/invites")) response = await handleGcModInvites(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/settings")) response = await handleGcModSettings(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/gc/mod/log")) response = await handleGcModLog(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/gc/groups")) response = await handleAdminGcGroups(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/gc/group/save")) response = await handleAdminGcGroupSave(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/gc/group/delete")) response = await handleAdminGcGroupDelete(request, env);
            else if ((request.method === "GET" || request.method === "HEAD") && pathname.includes("/api/gc/f/")) response = await handleGcFileGet(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/list")) response = await handleUserGetChat(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/unread")) response = await handleUserCheckUnread(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/send")) response = await handleUserSendMessage(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/send-file")) response = await handleUserSendFile(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/upload/start")) response = await handleChatUploadStart(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/upload/part")) response = await handleChatUploadPart(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/upload/complete")) response = await handleChatUploadComplete(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/upload/abort")) response = await handleChatUploadAbort(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/file")) response = await handleChatFile(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/file-link")) response = await handleChatFileLink(request, env);
            else if ((request.method === "GET" || request.method === "HEAD") && pathname.includes("/api/chat/f/")) response = await handleChatFileGet(request, env);
            else if ((request.method === "GET" || request.method === "HEAD") && /\/api\/chat\/file\/\d+(\/thumb)?$/.test(pathname)) response = await handleChatFileCookie(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/file-thumb")) response = await handleChatFileThumb(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/master")) response = await handleAdminMaster(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/master/save")) response = await handleAdminMasterSave(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/master/end")) response = await handleAdminMasterEnd(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/typing")) response = await handleUserTyping(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/presence")) response = await handleUserPresence(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/link")) response = await handleUserEmailLink(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/account/security")) response = await handleAccountSecurity(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/read")) response = await handleUserMarkRead(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/chat/delete")) response = await handleUserDeleteMessage(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/conversations")) response = await handleAdminGetConversations(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/list")) response = await handleAdminGetChat(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/send")) response = await handleAdminSendMessage(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/send-file")) response = await handleAdminSendFile(request, env, ctx);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/file-limits")) response = await handleAdminFileLimits(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/edit")) response = await handleAdminEditMessage(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/typing")) response = await handleAdminTyping(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/meta")) response = await handleAdminThreadMeta(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/unread")) response = await handleAdminMarkUnread(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/search")) response = await handleAdminSearchMessages(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/settings")) response = await handleAdminChatSettings(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/test-email")) response = await handleAdminChatTestEmail(request, env);

            else if (request.method === "POST" && pathname.endsWith("/api/admin/activity/online")) response = await handleAdminActivityOnline(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/activity/feed")) response = await handleAdminActivityFeed(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/activity/user")) response = await handleAdminActivityUser(request, env);

            else if (request.method === "POST" && pathname.endsWith("/api/admin/name-locks/list")) response = await handleAdminNameLocksList(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/name-locks/save")) response = await handleAdminNameLocksSave(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/name-locks/delete")) response = await handleAdminNameLocksDelete(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/name-locks/enforce")) response = await handleAdminNameLocksEnforce(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/custom-email")) response = await handleAdminSendCustomEmail(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/read")) response = await handleAdminMarkRead(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/delete")) response = await handleAdminDeleteChatMessage(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/restore")) response = await handleAdminRestoreMessage(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/chat/purge")) response = await handleAdminPurgeChat(request, env);

            else if (pathname.includes("/api/verify/admin/")) {
                if (request.method !== "POST") response = Response.json({ error: "מתודה לא מורשית" }, { status: 405 });
                else {
                    const body = await request.json().catch(() => ({}));
                    const adminToken = body.adminToken;
                    if (!adminToken) response = Response.json({ error: "חסר אימות מנהל" }, { status: 401 });
                    else {
                        if (!(await isMainAdmin(env, adminToken))) response = sessionExpired();
                        else {
                            if (pathname.endsWith("/api/verify/admin/logs")) response = Response.json(await verifySystem.getLogs(body.limit || 100, body.offset || 0));
                            else if (pathname.endsWith("/api/verify/admin/blocks")) response = Response.json(await verifySystem.getBlocks());
                            else if (pathname.endsWith("/api/verify/admin/block")) response = Response.json(await verifySystem.blockTarget(body.type, body.value, body.reason, body.durationValue, body.durationUnit, userIp));
                            else if (pathname.endsWith("/api/verify/admin/unblock")) response = Response.json(await verifySystem.unblockTarget(body.target, userIp));
                            else if (pathname.endsWith("/api/verify/admin/clean")) response = Response.json(await verifySystem.cleanOldLogs());
                            else response = Response.json({ error: "נתיב ניהול לא נמצא" }, { status: 404 });
                        }
                    }
                }
            }

            else if (request.method === "POST" && pathname.endsWith("/api/check-identifier")) response = await handleCheckIdentifier(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/register")) response = await handleRegister(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/login")) response = await handleLogin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/login/google")) response = await handleGoogleLogin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/user")) response = await handleGetProfile(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/logout")) response = await handleLogout(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/update-profile")) response = await handleUpdateProfile(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/change-password")) response = await handleChangePassword(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/reset-password/confirm")) response = await handleResetPasswordConfirm(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/unsubscribe/check")) response = await handleCheckUnsubscribeToken(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/unsubscribe/confirm")) response = await handleConfirmUnsubscribe(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/unblock-email")) response = await handleUnblockEmail(request, env);
            
            else if (request.method === "POST" && pathname.endsWith("/api/admin/login")) response = await handleAdminLogin(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/login/user")) response = await handleAdminLoginWithUser(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/me")) response = await handleAdminMe(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/logout")) response = await handleAdminLogout(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/sessions")) response = await handleAdminSessions(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/account")) response = await handleAdminAccount(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/presence")) response = await handleAdminPresence(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/settings")) response = await handleAdminChatSettings(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/users")) response = await handleAdminGetUsers(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/yemot-names")) response = await handleAdminGetYemotNamesList(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/user-profile")) response = await handleAdminGetUserFullProfile(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/update-user")) response = await handleAdminUpdateUser(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/update-yemot-name")) response = await handleAdminUpdateYemotName(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/user-tokens/delete")) response = await handleAdminDisconnectUserTokens(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/create-user")) response = await handleAdminCreateUser(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/delete-user")) response = await handleAdminDeleteUser(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/sql/tables")) response = await handleAdminGetTables(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/sql/execute")) response = await handleAdminExecuteQuery(request, env);
            
            else if (request.method === "GET" && pathname.endsWith("/api/admin/permissions")) response = await handleAdminGetPermissions(request, env);
            else if (request.method === "POST" && pathname.endsWith("/api/admin/audit-logs")) response = await handleAdminGetAuditLogs(request, env);
            
            else response = Response.json({ error: "נתיב לא נמצא" }, { status: 404 });

            if (tracking) {
                const job = finishTracking(env, tracking, response).catch(e => console.error('tracking', e));
                if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
            }

            const isPlainText = response.headers && response.headers.get('Content-Type') === 'text/plain; charset=utf-8';
            let newResponse = isPlainText ? response : new Response(response.body, response);
            for (let [key, value] of Object.entries(corsHeaders)) newResponse.headers.set(key, value);
            return newResponse;

        } catch (error) { return Response.json({ error: error.message }, { status: 500, headers: corsHeaders }); }
    },

    // משימה מתוזמנת (ראו triggers ב-wrangler.toml): התראות לאפליקציה, אכיפת נעילות שמות וניקוי יומן ישן
    async scheduled(event, env, ctx) {
        ctx.waitUntil((async () => {
            // אם הכנת הטבלאות נכשלת, שאר המשימות ממשיכות (כמו בבקשות רגילות)
            await ensureSchema(env).catch(e => console.error('schema', e));
            // כל דקה: התראות לאפליקציה על הודעות קוליות חדשות
            await checkNewFeedMessages(env).catch(e => console.error('push feed', e));
            // שאר המשימות רצות כל 15 דקות, כמו קודם
            if (new Date().getUTCMinutes() % 15 !== 0) return;
            const result = await enforceNameLocks(env).catch(e => ({ error: e.message }));
            if (result.restored && result.restored.length) console.log('name locks restored', result.restored);
            if (result.error) console.error('name locks', result.error);
            await processScheduledMail(env).catch(e => console.error('mail', e));
            if (new Date().getUTCHours() === 3 && new Date().getUTCMinutes() < 15) await pruneActivity(env).catch(() => {});
        })());
    }
};
