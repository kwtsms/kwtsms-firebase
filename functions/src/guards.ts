/*
 * FILE:      functions/src/guards.ts
 * CREATED:   2026-12-10 15:32 +03
 * TASK:      #2272
 * AUTHOR:    integration agent
 * WHAT:      Pure abuse guards shared by the callable and queue handlers: App Check switch,
 *            recipient and length caps, and the queue-document response sanitizer.
 * WHY:       Security review #2272 findings ported from the function kit. Kept free of Firebase
 *            imports so the logic is unit-testable without the emulator.
 * USAGE:     import { resolveEnforceAppCheck, checkSendCaps, sanitizeQueueResponse } from '../guards';
 * DEPENDS:   nothing
 */

// 2026-12-10 15:32 +03: caps are constants, not extension params (YAGNI; change here and redeploy), #2272
export const MAX_RECIPIENTS_PER_CALL = 20;
export const MAX_MESSAGE_LENGTH = 1000;

// 2026-12-10 15:32 +03: runWith reads enforceAppCheck once at module load. ENFORCE_APP_CHECK is an optional
// extension param (default true); an unset or empty value means true, only an explicit 'false' turns it
// off, so a missing value never fails open, #2272
export function resolveEnforceAppCheck(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.ENFORCE_APP_CHECK;
  return raw === undefined || raw === '' ? true : raw.toLowerCase() !== 'false';
}

export interface SendCapInput {
  to: unknown;
  message?: unknown;
  templateData?: Record<string, unknown> | null;
}

/** Returns an error text when the call exceeds the recipient or length caps, otherwise null. */
export function checkSendCaps(data: SendCapInput): string | null {
  if (typeof data.to !== 'string' || !data.to) return 'Field "to" is required.';

  const recipients = data.to.split(',').map((n) => n.trim()).filter(Boolean).length;
  if (recipients > MAX_RECIPIENTS_PER_CALL) {
    return `Too many recipients (max ${MAX_RECIPIENTS_PER_CALL}).`;
  }

  // Template data counts too: it is substituted into the message text
  const templateChars = Object.values(data.templateData ?? {}).reduce(
    (sum: number, v) => sum + (typeof v === 'string' ? v.length : 0),
    0
  );
  const messageChars = typeof data.message === 'string' ? data.message.length : 0;
  if (messageChars > MAX_MESSAGE_LENGTH || templateChars > MAX_MESSAGE_LENGTH) {
    return `Message too long (max ${MAX_MESSAGE_LENGTH} characters).`;
  }
  return null;
}

export const QUEUE_ERROR_GENERIC = 'Processing failed. See the function logs.';

export interface QueueOutcome {
  response: Record<string, unknown> | null;
  /** Gateway error code (e.g. ERR010), or null */
  code: string | null;
  /** Text for the client-readable doc: the code, a generic fallback, or null when no error */
  error: string | null;
}

// 2026-12-10 15:32 +03: the app user who wrote the queue doc may read it, so it gets the gateway error CODE
// only, and the reply without description, action and balance-after (account state); full text stays in
// the server log. Same as kit d1780f0, #2272
export function sanitizeQueueResponse(rawResponse: unknown, error: string | null | undefined): QueueOutcome {
  const raw = (rawResponse || null) as Record<string, unknown> | null;
  const code = raw && typeof raw.code === 'string' ? raw.code : null;
  let response: Record<string, unknown> | null = null;
  if (raw) {
    response = { ...raw };
    delete response.description;
    delete response.action;
    delete response['balance-after'];
  }
  return { response, code, error: error ? code || 'SEND_FAILED' : null };
}
