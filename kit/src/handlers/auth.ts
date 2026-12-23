/**
 * FILE:      kit/src/handlers/auth.ts
 * WHAT:      v1 Auth onCreate welcome SMS trigger of the kwtSMS function kit.
 * WHY:       Ported from functions/src/handlers/auth.ts of the Firebase Extension (Extensions shut down
 *            2027-03-31); behaviour is kept, changes are marked with dated comments.
 * USAGE:     imported by src/index.ts
 * DEPENDS:   see imports
 */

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

import * as functions from 'firebase-functions/v1';
import { getSettings, getSyncData } from '../config';
import { region, SECRETS } from '../params';
import { buildSendPipeline } from '../services/sms';
import { checkSendRateLimit } from '../services/rate-limit';
import { debug, info, error as logError } from '../services/logger';

// stays on the v1 auth trigger: 2nd gen has no non-blocking Auth onCreate
// (only beforeUserCreated, which would delay sign-up). v1 and 2nd gen functions share one codebase
// (migration guide step 3)
export const onUserCreate = functions
  .region(region)
  .runWith({ secrets: SECRETS })
  .auth.user()
  .onCreate(async (user) => {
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
