/**
 * Rate Limit Service
 *
 * Simple Firestore-based rate limiter using a sliding window per key.
 * Each key (e.g., user UID) gets a document tracking the count and
 * window start time. Uses a transaction for atomicity.
 *
 * Related files:
 *   - handlers/callable.ts: rate limits per-user SMS sends
 *   - services/otp.ts: OTP cooldown (handled separately via OTP doc)
 */

// 2026-12-06 10:55 +03: firebase-admin 14 removed the namespaced API; use modular imports, #1663
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const RATE_LIMIT_COLLECTION = 'sms_rate_limits';
const WINDOW_MS = 60_000; // 1 minute
const MAX_SENDS_PER_WINDOW = 10;

/**
 * Check and increment the rate limit counter for a key.
 * Returns true if the request should be rejected (rate limited).
 */
// 2026-12-10 15:32 +03: optional per-call limit and window so the OTP handler can use longer windows
// per uid and per IP with the same transactional counter; defaults keep the old 10 per minute, #2272
export async function checkSendRateLimit(
  key: string,
  maxPerWindow: number = MAX_SENDS_PER_WINDOW,
  windowMs: number = WINDOW_MS
): Promise<boolean> {
  const db = getFirestore();
  const ref = db.collection(RATE_LIMIT_COLLECTION).doc(key);

  return db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const now = Date.now();

    if (!doc.exists) {
      tx.set(ref, { count: 1, window_start: now });
      return false;
    }

    const data = doc.data()!;

    // Start a new window if the old one expired
    if (now - data.window_start > windowMs) {
      tx.set(ref, { count: 1, window_start: now });
      return false;
    }

    if (data.count >= maxPerWindow) {
      return true; // rate limited
    }

    tx.update(ref, { count: FieldValue.increment(1) });
    return false;
  });
}
