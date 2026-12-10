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

// 2026-12-06 10:55 +03: firebase-admin 14 removed the namespaced API; use modular imports, #1663
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
// 2026-12-06 10:54 +03: import from firebase-functions/v1 (v6+ default entrypoint is v2; this extension uses v1 triggers), #1663
import * as functions from 'firebase-functions/v1';
import { getCollectionNames, getSettings } from '../config';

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

// 2026-12-10 15:31 +03: mask a phone for logs, keep the first 3 digits (country code) and the last 3,
// e.g. 965*****123; short values are fully masked. Accepts a comma separated list. Ported from the kit, #2272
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

// 2026-12-10 15:31 +03: the caller uid is kept only as a short prefix in sms_logs, #2272
export function maskUid(uid: unknown): string {
  const s = String(uid);
  return s.slice(0, 6) + '***';
}

export const OTP_PREVIEW = '[otp]';

// 2026-12-10 15:31 +03: pure shaping of a log entry before it reaches Firestore (testable without the
// emulator): OTP entries never keep any message text (it carries the code), phones are masked and callerUid
// is shortened, #2272
export function sanitizeLogEntry(entry: LogEntry): LogEntry {
  const isOtp = entry.type === 'otp' || entry.trigger === 'otp' || entry.template === 'otp';
  const metadata =
    entry.metadata && 'callerUid' in entry.metadata
      ? { ...entry.metadata, callerUid: maskUid(entry.metadata.callerUid) }
      : entry.metadata;
  return {
    ...entry,
    to: entry.to ? maskPhone(entry.to) : entry.to,
    metadata,
    message_preview: isOtp
      ? entry.message_preview
        ? OTP_PREVIEW
        : undefined
      : entry.message_preview
        ? entry.message_preview.substring(0, 50)
        : undefined,
  };
}

export async function writeLog(entry: LogEntry): Promise<void> {
  const collections = getCollectionNames();
  const db = getFirestore();

  const logEntry = {
    ...sanitizeLogEntry(entry),
    createdAt: FieldValue.serverTimestamp(),
  };

  // Strip undefined fields
  const cleanEntry = Object.fromEntries(
    Object.entries(logEntry).filter(([, v]) => v !== undefined)
  );

  await db.collection(collections.smsLogs).add(cleanEntry);
}

export async function debug(message: string, data?: Record<string, unknown>): Promise<void> {
  const settings = await getSettings();
  if (settings.debug_logging) {
    functions.logger.debug(message, data);
  }
}

export function info(message: string, data?: Record<string, unknown>): void {
  functions.logger.info(message, data);
}

export function error(message: string, data?: Record<string, unknown>): void {
  functions.logger.error(message, data);
}
