/**
 * FILE:      kit/src/services/logger.ts
 * CREATED:   2026-11-16 02:05 +03
 * TASK:      int-firebase-auth
 * AUTHOR:    M Alhassoun
 * WHAT:      Dual logging service of the kwtSMS function kit.
 * WHY:       Ported from functions/src/services/logger.ts of the Firebase Extension (Extensions shut down
 *            2027-03-31); behaviour is kept, changes are marked with dated comments.
 * USAGE:     imported by src/index.ts
 * DEPENDS:   see imports
 */

/**
 * Logger Service
 *
 * Dual logging: writes structured entries to Firestore sms_logs collection
 * (always on) and to Cloud Functions logger (debug level controlled by config).
 *
 * Credentials are never logged.
 *
 * Related files:
 *   - config.ts: provides collection names and debug_logging setting
 *   - services/sms.ts: logs every send attempt
 *   - services/otp.ts: logs OTP operations
 *   - handlers/*: log trigger-level events
 */

// 2026-11-16 02:05 +03: firebase-admin 14 dropped the admin.firestore namespace, modular import, int-firebase-auth
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { getCollectionNames, getInstanceId, getSettings } from '../config';

export type LogType = 'send' | 'otp' | 'welcome' | 'sync' | 'install' | 'error';
export type LogTrigger = 'queue' | 'auth' | 'callable' | 'otp' | 'scheduled' | 'lifecycle';

export interface LogEntry {
  type: LogType;
  trigger: LogTrigger;
  to?: string;
  message_preview?: string;
  template?: string | null;
  status: string;
  test: boolean;
  sender_id?: string;
  response?: Record<string, unknown> | null;
  error?: string | null;
  duration_ms?: number;
  metadata?: Record<string, unknown>;
}

// 2026-12-10 14:57 +03: mask a phone for logs, keep the first 3 digits (country code) and the last 3,
// e.g. 965*****123; short values are fully masked. Accepts a comma separated list, #2272
export function maskPhone(value: string): string {
  return value
    .split(',')
    .map((raw) => {
      const n = raw.trim();
      if (n.length <= 6) return '*'.repeat(n.length);
      return n.slice(0, 3) + '*'.repeat(n.length - 6) + n.slice(-3);
    })
    .join(',');
}

// 2026-12-10 14:57 +03: the caller uid is kept only as a short prefix in sms_logs, #2272
function maskUid(uid: unknown): string {
  const s = String(uid);
  return s.slice(0, 6) + '***';
}

export const OTP_PREVIEW = '[otp]';

export async function writeLog(entry: LogEntry): Promise<void> {
  const collections = getCollectionNames();
  const db = getFirestore();

  // 2026-12-10 14:57 +03: an OTP SMS text carries the code, so no OTP entry may store any text;
  // phones are masked and callerUid shortened before anything reaches Firestore, #2272
  const isOtp = entry.type === 'otp' || entry.trigger === 'otp' || entry.template === 'otp';
  const metadata = entry.metadata && 'callerUid' in entry.metadata
    ? { ...entry.metadata, callerUid: maskUid(entry.metadata.callerUid) }
    : entry.metadata;

  const logEntry = {
    ...entry,
    to: entry.to ? maskPhone(entry.to) : entry.to,
    metadata,
    message_preview: isOtp
      ? (entry.message_preview ? OTP_PREVIEW : undefined)
      : entry.message_preview ? entry.message_preview.substring(0, 50) : undefined,
    createdAt: FieldValue.serverTimestamp(),
  };

  // Strip undefined fields
  const cleanEntry = Object.fromEntries(
    Object.entries(logEntry).filter(([, v]) => v !== undefined)
  );

  await db.collection(collections.smsLogs).add(cleanEntry);
}

// 2026-11-16 02:05 +03: tag Cloud Logging entries with the kit instance id (FIREBASE_KIT_INSTANCE_ID,
// replaces EXT_INSTANCE_ID); nothing is added when deployed standalone, int-firebase-auth
function withInstance(data?: Record<string, unknown>): Record<string, unknown> | undefined {
  const instance = getInstanceId();
  return instance ? { ...data, kit_instance: instance } : data;
}

export async function debug(message: string, data?: Record<string, unknown>): Promise<void> {
  const settings = await getSettings();
  if (settings.debug_logging) {
    logger.debug(message, withInstance(data));
  }
}

export function info(message: string, data?: Record<string, unknown>): void {
  logger.info(message, withInstance(data));
}

export function error(message: string, data?: Record<string, unknown>): void {
  logger.error(message, withInstance(data));
}
