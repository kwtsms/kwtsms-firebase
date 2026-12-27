/**
 * FILE:      kit/src/services/sms.ts
 * WHAT:      SMS send pipeline of the kwtSMS function kit.
 * WHY:       Ported from functions/src/services/sms.ts of the Firebase Extension (Extensions shut down
 *            2027-03-31); behaviour is kept, changes are marked with dated comments.
 * USAGE:     imported by src/index.ts
 * DEPENDS:   see imports
 */

/**
 * SMS Service
 *
 * The main SMS send pipeline. Reads config, prepends country code, delegates
 * to kwtsms-js for normalization/validation/cleaning/sending, and logs results.
 *
 * kwtsms-js handles: phone normalization, validation, message cleaning,
 * deduplication, batching (>200), ERR013 retry, and balance caching.
 *
 * This service adds: gateway_enabled check, test_mode passthrough, country
 * code prepend, coverage filtering, template resolution, and Firestore logging.
 *
 * Related files:
 *   - kwtsms-client.ts: creates KwtSMS instances
 *   - config.ts: provides settings and sync data
 *   - services/templates.ts: resolves message from templates
 *   - services/logger.ts: writes logs
 */

// firebase-admin 14 dropped the admin.firestore namespace, modular import
import { getFirestore } from 'firebase-admin/firestore';
import { normalizePhone } from 'kwtsms';
import type { SendResult, BulkSendResult } from 'kwtsms';
import { createClient } from '../kwtsms-client';
import { getSettings, getSyncData, noteLogin } from '../config';
import type { Settings, SyncData } from '../config';
import { resolveMessage } from './templates';
import { writeLog, debug, info, error as logError, maskPhone } from './logger';
import type { LogTrigger } from './logger';

export interface SendPipelineInput {
  to: string;
  message?: string;
  template?: string;
  templateData?: Record<string, string>;
  language?: string;
  sender?: string;
  settings?: Settings;
  syncData?: SyncData | null;
  trigger?: LogTrigger;
  metadata?: Record<string, unknown>;
}

export interface SendPipelineResult {
  status: 'sent' | 'failed' | 'skipped';
  response?: SendResult | BulkSendResult | null;
  error?: string | null;
  message?: string;
}

/**
 * Prepend the default country code (965 when unset) to a local number, and to a
 * longer number that starts with no covered prefix. A number written with + or 00
 * already has its country code. Returns digits only.
 */
export function prependCountryCode(
  raw: string,
  defaultCode: string,
  coverage: Array<{ prefix: string; [key: string]: unknown }>
): string {
  const code = defaultCode || '965';
  const normalized = normalizePhone(raw);
  if (/^[^0-9\u0660-\u0669\u06F0-\u06F9]*(\+|[0\u0660\u06F0]{2})/.test(raw)) {
    return normalized;
  }
  // A local number can start like a country code, so decide by length.
  if (normalized && normalized.length <= 9) {
    return code + normalized;
  }
  // Some countries have local numbers of 10 digits or more.
  if (!normalized || normalized.startsWith(code) || coverage.some((c) => normalized.startsWith(c.prefix))) {
    return normalized;
  }
  return code + normalized;
}

/**
 * Filter numbers whose country prefix is not in the account's coverage list.
 * Returns [valid, skipped] arrays.
 */
function filterByCoverage(
  numbers: string[],
  coverage: Array<{ prefix: string; [key: string]: unknown }>
): [string[], string[]] {
  if (coverage.length === 0) {
    return [numbers, []];
  }

  const valid: string[] = [];
  const skipped: string[] = [];

  for (const num of numbers) {
    const inCoverage = coverage.some((c) => num.startsWith(c.prefix));
    if (inCoverage) {
      valid.push(num);
    } else {
      skipped.push(num);
    }
  }

  return [valid, skipped];
}

/**
 * Run the full send pipeline: config check, message resolution, phone
 * normalization with country code prepend, coverage filter, and send.
 */
export async function buildSendPipeline(input: SendPipelineInput): Promise<SendPipelineResult> {
  const settings = input.settings || await getSettings();
  const syncData = input.syncData === undefined ? await getSyncData() : input.syncData;
  const trigger = input.trigger || 'callable';

  // 1. Check gateway enabled
  if (!settings.gateway_enabled) {
    return { status: 'skipped', error: 'Gateway is disabled' };
  }

  // 2. Resolve message text
  let messageText: string;
  try {
    messageText = await resolveMessage({
      message: input.message,
      template: input.template,
      templateData: input.templateData,
      language: input.language,
    });
  } catch (err) {
    return { status: 'failed', error: (err as Error).message };
  }

  // 3. Process phone numbers: split, normalize, prepend country code
  const rawNumbers = input.to.split(',').map((n) => n.trim()).filter(Boolean);
  const defaultCode = settings.default_country_code;
  const coverage = syncData?.coverage || [];

  const processedNumbers = rawNumbers.map((raw) => {
    return prependCountryCode(raw, defaultCode, coverage);
  });

  // 4. Filter by coverage
  const [validNumbers, skippedNumbers] = filterByCoverage(processedNumbers, coverage);

  if (skippedNumbers.length > 0) {
    // mask skipped numbers in the debug log
    await debug('Numbers skipped (no coverage)', { skipped: skippedNumbers.map(maskPhone) });
  }

  if (validNumbers.length === 0) {
    return { status: 'failed', error: 'No valid numbers after filtering' };
  }

  // 5. Warn on low cached balance (but don't block, cache may be stale)
  if (syncData && syncData.balance <= 0) {
    await debug('Cached balance is zero or negative (may be stale), proceeding', {
      balance: syncData.balance,
    });
  }

  // 6. Send via kwtsms-js (handles dedup, cleaning, batching, retry)
  const startTime = Date.now();
  let result: SendPipelineResult;

  try {
    const client = await createClient(settings);
    const sender = input.sender || settings.selected_sender_id;
    const response = await client.send(validNumbers, messageText, sender);
    const duration = Date.now() - startTime;
    await noteLogin(response as Parameters<typeof noteLogin>[0], syncData);

    const isOk = response.result === 'OK' || response.result === 'PARTIAL';

    result = {
      status: isOk ? 'sent' : 'failed',
      response,
      error: isOk ? null : (response as SendResult).description || 'Send failed',
      message: messageText,
    };

    // Update cached balance from response
    const balanceAfter = (response as SendResult)['balance-after'];
    if (balanceAfter !== undefined && balanceAfter !== null) {
      const db = getFirestore();
      await db.doc('sms_config/sync').set(
        { balance: balanceAfter },
        { merge: true }
      );
    }

    info('SMS sent', { status: result.status, duration_ms: duration });

    await writeLog({
      type: 'send',
      trigger,
      to: validNumbers.join(','),
      message_preview: messageText,
      template: input.template || null,
      status: result.status,
      test: settings.test_mode,
      sender_id: sender,
      response: response as unknown as Record<string, unknown>,
      error: result.error,
      duration_ms: duration,
      metadata: input.metadata,
    });
  } catch (err) {
    const duration = Date.now() - startTime;
    result = {
      status: 'failed',
      error: (err as Error).message,
      message: messageText,
    };

    logError('SMS send error', { error: (err as Error).message });

    await writeLog({
      type: 'send',
      trigger,
      to: validNumbers.join(','),
      message_preview: messageText,
      template: input.template || null,
      status: 'failed',
      test: settings.test_mode,
      sender_id: input.sender || settings.selected_sender_id,
      response: null,
      error: (err as Error).message,
      duration_ms: duration,
      metadata: input.metadata,
    });
  }

  return result;
}
