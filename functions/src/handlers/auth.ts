/**
 * Auth Handler
 *
 * Firebase Auth onCreate trigger. Sends a welcome SMS to new users
 * who have a phone number on their Auth record.
 *
 * Respects gateway_enabled and test_mode settings. Skips silently
 * if no phone number is present. Uses configurable app_name from settings.
 *
 * Related files:
 *   - services/sms.ts: buildSendPipeline()
 *   - config.ts: getSettings()
 *   - services/logger.ts: logging
 */

// import from firebase-functions/v1 (v6+ default entrypoint is v2; this extension uses v1 triggers)
import * as functions from 'firebase-functions/v1';
import { getSettings, getSyncData } from '../config';
import { buildSendPipeline } from '../services/sms';
import { checkSendRateLimit } from '../services/rate-limit';
import { debug, info, error as logError } from '../services/logger';

export const onUserCreate = functions.auth.user().onCreate(async (user) => {
  await debug('onUserCreate triggered', { uid: user.uid });

  if (!user.phoneNumber) {
    await debug('No phone number on auth record, skipping welcome SMS', { uid: user.uid });
    return;
  }

  try {
    // Firebase can deliver one event twice: one welcome SMS per user
    if (await checkSendRateLimit(`welcome_${user.uid}`, 1, 24 * 60 * 60 * 1000)) return;

    const settings = await getSettings();
    const syncData = await getSyncData();

    const result = await buildSendPipeline({
      to: user.phoneNumber, // keeps its +, so the default country code is never added
      template: 'welcome',
      templateData: {
        app_name: settings.app_name,
      },
      language: 'en',
      settings,
      syncData,
      trigger: 'auth',
    });

    info('Welcome SMS result', { uid: user.uid, status: result.status });
  } catch (err) {
    logError('onUserCreate error', { uid: user.uid, error: (err as Error).message });
  }
});
