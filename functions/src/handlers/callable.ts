/**
 * Callable Handler
 *
 * HTTPS callable function for on-demand SMS sending from client apps.
 * Logs the send to sms_logs via the pipeline (no separate queue write).
 *
 * Requires Firebase Auth (caller must be authenticated).
 * Rate limited to 10 sends per minute per user.
 *
 * Related files:
 *   - services/sms.ts: buildSendPipeline()
 *   - services/rate-limit.ts: per-user send throttle
 *   - config.ts: getSettings(), getSyncData()
 *   - services/logger.ts: logging
 */

// 2026-12-06 10:54 +03: import from firebase-functions/v1 (v6+ default entrypoint is v2; this extension uses v1 triggers), #1663
import * as functions from 'firebase-functions/v1';
import { getSettings, getSyncData } from '../config';
import { buildSendPipeline } from '../services/sms';
import { checkSendRateLimit } from '../services/rate-limit';
import { info, error as logError } from '../services/logger';
// 2026-12-10 15:32 +03: App Check switch and caps, #2272
import { checkSendCaps, resolveEnforceAppCheck } from '../guards';

interface SendSmsRequest {
  action: 'send';
  to: string;
  message?: string;
  template?: string;
  templateData?: Record<string, string>;
  language?: string;
  sender?: string;
}

// 2026-12-10 15:32 +03: App Check enforced (1st gen runWith, ENFORCE_APP_CHECK param, default true), #2272
export const sendSms = functions
  .runWith({ enforceAppCheck: resolveEnforceAppCheck() })
  .https.onCall(async (data: SendSmsRequest, context) => {
  // Require authentication
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required.');
  }

  if (!data.to || typeof data.to !== 'string') {
    throw new functions.https.HttpsError('invalid-argument', 'Field "to" is required.');
  }

  // 2026-12-10 15:32 +03: cap recipients (20) and message length (1000) per call, #2272
  const capError = checkSendCaps(data);
  if (capError) {
    throw new functions.https.HttpsError('invalid-argument', capError);
  }

  if (!data.message && !data.template) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Either "message" or "template" is required.'
    );
  }

  // Rate limit: 10 sends per minute per user
  const rateLimited = await checkSendRateLimit(context.auth.uid);
  if (rateLimited) {
    throw new functions.https.HttpsError(
      'resource-exhausted',
      'Too many requests. Please wait before sending again.'
    );
  }

  try {
    const settings = await getSettings();
    const syncData = await getSyncData();

    const result = await buildSendPipeline({
      to: data.to,
      message: data.message,
      template: data.template,
      templateData: data.templateData,
      language: data.language,
      sender: data.sender,
      settings,
      syncData,
      trigger: 'callable',
      metadata: { callerUid: context.auth.uid },
    });

    if (result.status === 'failed') {
      throw new functions.https.HttpsError('internal', 'Failed to send SMS');
    }

    info('Callable sendSms', { status: result.status, callerUid: context.auth.uid });

    return {
      success: true,
      msgId: (result.response as Record<string, unknown>)?.['msg-id'] || null,
    };
  } catch (err) {
    if (err instanceof functions.https.HttpsError) throw err;
    logError('Callable sendSms error', { error: (err as Error).message });
    throw new functions.https.HttpsError('internal', 'Failed to send SMS');
  }
});
