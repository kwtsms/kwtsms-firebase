/**
 * OTP Handler
 *
 * HTTPS callable function for OTP generation and verification.
 * Two actions: sendOtp and verifyOtp.
 *
 * sendOtp: generates code, stores in Firestore (hashed), sends via kwtSMS.
 * verifyOtp: checks code (timing-safe), enforces max attempts and expiry.
 *
 * Uses generic error messages to prevent phone number enumeration.
 * Requires Firebase Auth (caller must be authenticated).
 * Rate limited: 60-second cooldown between OTP sends to the same phone.
 *
 * Related files:
 *   - services/otp.ts: generateCode(), storeOtp(), verifyOtp(), checkCooldown()
 *   - services/sms.ts: buildSendPipeline()
 *   - services/logger.ts: logging
 */

// import from firebase-functions/v1 (v6+ default entrypoint is v2; this extension uses v1 triggers)
import * as functions from 'firebase-functions/v1';
import { normalizePhone } from 'kwtsms';
import { getSettings, getSyncData } from '../config';
// transactional store, quotas, App Check switch
import * as crypto from 'crypto';
import { generateCode, storeOtpIfCooledDown, verifyOtp as verifyOtpCode } from '../services/otp';
import { checkSendRateLimit } from '../services/rate-limit';
import { resolveEnforceAppCheck } from '../guards';
import { buildSendPipeline, prependCountryCode } from '../services/sms';
import { writeLog, info, error as logError } from '../services/logger';

interface OtpRequest {
  action: 'sendOtp' | 'verifyOtp';
  phone: string;
  code?: string;
}

// App Check enforced (1st gen runWith, ENFORCE_APP_CHECK param, default true)
export const handleOtp = functions
  .runWith({ enforceAppCheck: resolveEnforceAppCheck() })
  .https.onCall(async (data: OtpRequest, context) => {
  // Require authentication
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required.');
  }

  if (!data.phone) {
    throw new functions.https.HttpsError('invalid-argument', 'Field "phone" is required.');
  }

  if (!data.action || !['sendOtp', 'verifyOtp'].includes(data.action)) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Field "action" must be "sendOtp" or "verifyOtp".'
    );
  }

  const { default_country_code: defaultCode } = await getSettings();
  const coverage = (await getSyncData())?.coverage || [];

  // Normalize phone with error handling for malformed input
  let phone: string;
  try {
    phone = prependCountryCode(normalizePhone(data.phone), defaultCode, coverage);
  } catch {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid phone number format.');
  }

  if (!phone) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid phone number format.');
  }

  if (data.action === 'sendOtp') {
    return handleSendOtp(phone, context.auth.uid, context.rawRequest?.ip);
  }

  // data.action === 'verifyOtp' (guaranteed by validation above)
  if (!data.code) {
    throw new functions.https.HttpsError('invalid-argument', 'Field "code" is required.');
  }
  return handleVerifyOtp(phone, data.code, context.auth.uid);
});

// per-caller OTP quotas (the per-phone cooldown alone lets one account spray
// unlimited numbers): 5 sends per 10 minutes per uid, 20 per 10 minutes per IP. Ported from the kit
export const OTP_UID_LIMIT = 5;
export const OTP_IP_LIMIT = 20;
export const OTP_QUOTA_WINDOW_MS = 10 * 60_000;

async function handleSendOtp(phone: string, callerUid: string, ip?: string) {
  try {
    const uidLimited = await checkSendRateLimit(`otp_uid_${callerUid}`, OTP_UID_LIMIT, OTP_QUOTA_WINDOW_MS);
    const ipLimited = ip
      ? await checkSendRateLimit(
          `otp_ip_${crypto.createHash('sha256').update(ip).digest('hex')}`,
          OTP_IP_LIMIT,
          OTP_QUOTA_WINDOW_MS
        )
      : false;
    if (uidLimited || ipLimited) {
      throw new functions.https.HttpsError(
        'resource-exhausted',
        'Too many requests. Try again later.'
      );
    }

    const settings = await getSettings();
    const syncData = await getSyncData();
    const code = generateCode();

    // cooldown check and store are one transaction
    const stored = await storeOtpIfCooledDown(phone, code);
    if (!stored) {
      throw new functions.https.HttpsError('internal', 'Failed to send verification code');
    }

    const result = await buildSendPipeline({
      to: phone,
      template: 'otp',
      templateData: {
        code,
        app_name: settings.app_name,
        expiry_minutes: '5',
      },
      language: 'en',
      settings,
      syncData,
      trigger: 'otp',
      metadata: { callerUid },
    });

    await writeLog({
      type: 'otp',
      trigger: 'otp',
      to: phone,
      status: result.status,
      test: settings.test_mode,
      sender_id: settings.selected_sender_id,
      error: result.error,
      metadata: { action: 'sendOtp', callerUid },
    });

    if (result.status === 'failed') {
      throw new functions.https.HttpsError('internal', 'Failed to send verification code');
    }

    info('OTP sent', { phone: phone.substring(0, 6) + '****' });

    return { success: true, expiresIn: 300 };
  } catch (err) {
    if (err instanceof functions.https.HttpsError) throw err;
    logError('sendOtp error', { error: (err as Error).message });
    throw new functions.https.HttpsError('internal', 'Failed to send verification code');
  }
}

async function handleVerifyOtp(phone: string, code: string, callerUid: string) {
  try {
    const settings = await getSettings();
    const result = await verifyOtpCode(phone, code);

    await writeLog({
      type: 'otp',
      trigger: 'otp',
      to: phone,
      status: result.success ? 'verified' : 'failed',
      test: settings.test_mode,
      sender_id: settings.selected_sender_id,
      error: result.error || null,
      metadata: { action: 'verifyOtp', callerUid },
    });

    info('OTP verify', { success: result.success });

    // Return generic error to prevent phone enumeration
    if (!result.success) {
      return { success: false, error: 'Verification failed' };
    }
    return { success: true };
  } catch (err) {
    logError('verifyOtp error', { error: (err as Error).message });
    throw new functions.https.HttpsError('internal', 'Verification failed');
  }
}
