/**
 * kwtSMS Firebase Extension - Entry Point
 *
 * Exports all Cloud Functions for the extension. Firebase Extensions
 * reads this file to discover available functions.
 *
 * Functions:
 *   processQueue     - Firestore onCreate: sends SMS from queue documents
 *   onUserCreate     - Auth onCreate: sends welcome SMS to new users
 *   sendSms          - HTTPS callable: send SMS on demand
 *   handleOtp        - HTTPS callable: OTP generation and verification
 *   scheduledSync    - Scheduled: daily balance/senderID/coverage sync
 *   onInstallHandler - Lifecycle: seeds templates and runs first sync
 *
 * Related files:
 *   - extension.yaml: defines which functions are resources
 *   - handlers/*: individual handler implementations
 *   - lifecycle/*: lifecycle event handlers
 */

// 2026-12-06 10:55 +03: firebase-admin 14 removed the namespaced API; use modular imports, #1663
import { getApps, initializeApp } from 'firebase-admin/app';

// Initialize Firebase Admin (once)
if (!getApps().length) {
  initializeApp();
}

// Export all Cloud Functions
export { processQueue } from './handlers/queue';
export { onUserCreate } from './handlers/auth';
export { sendSms } from './handlers/callable';
export { handleOtp } from './handlers/otp';
export { scheduledSync } from './handlers/scheduled';
export { onInstallHandler } from './lifecycle/on-install';
