/**
 * Queue Handler
 *
 * Firestore onCreate trigger on the sms_queue collection. When a document
 * is created, it runs the SMS send pipeline and updates the document
 * with the result.
 *
 * Input document fields: to, message, template, templateData, language, sender
 * Output fields added: status, response, error, processedAt, createdAt
 *
 * Skips documents with source='callable' to prevent trigger loops.
 * Validates required fields before processing.
 * Idempotency guard: skips documents already in processing/sent state (retry safety).
 *
 * Related files:
 *   - services/sms.ts: buildSendPipeline()
 *   - config.ts: getSettings(), getSyncData()
 *   - services/logger.ts: debug logging
 */

// 2026-12-06 10:54 +03: import from firebase-functions/v1 (v6+ default entrypoint is v2; this extension uses v1 triggers), #1663
import * as functions from 'firebase-functions/v1';
// 2026-12-06 10:55 +03: firebase-admin 14 removed the namespaced API; use modular imports, #1663
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
// 2026-12-10 15:33 +03: response sanitizer and generic error text, #2272
import { QUEUE_ERROR_GENERIC, sanitizeQueueResponse } from '../guards';
import { getSettings, getSyncData } from '../config';
import { buildSendPipeline } from '../services/sms';
import { debug, error as logError } from '../services/logger';

const smsCollection = process.env.SMS_COLLECTION || 'sms_queue';

export const processQueue = functions.firestore
  .document(`${smsCollection}/{docId}`)
  .onCreate(async (snap, context) => {
    const data = snap.data();
    const docRef = snap.ref;

    await debug('processQueue triggered', { docId: context.params.docId });

    // Skip documents created by callable handler (audit trail only)
    if (data.source === 'callable') {
      await debug('Skipping callable audit document', { docId: context.params.docId });
      return;
    }

    // Idempotency guard: skip if already processed (retry safety)
    if (data.status === 'processing' || data.status === 'sent') {
      await debug('Skipping already processed document', { docId: context.params.docId, status: data.status });
      return;
    }

    // Validate required fields
    if (!data.to || typeof data.to !== 'string') {
      await docRef.update({
        status: 'failed',
        error: 'Missing or invalid required field: "to"',
        processedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    if (!data.message && !data.template) {
      await docRef.update({
        status: 'failed',
        error: 'Either "message" or "template" is required',
        processedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    // 2026-12-10 15:33 +03: claim the document in a transaction (read status, set 'processing', skip if
    // another delivery of the same event already claimed it); the plain check above races, #2272
    const claimed = await getFirestore().runTransaction(async (tx) => {
      const fresh = await tx.get(docRef);
      const status = fresh.data()?.status;
      if (status === 'processing' || status === 'sent') return false;
      tx.update(docRef, { status: 'processing', createdAt: FieldValue.serverTimestamp() });
      return true;
    });
    if (!claimed) {
      await debug('Skipping already claimed document', { docId: context.params.docId });
      return;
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
        trigger: 'queue',
      });

      // 2026-12-10 15:33 +03: the doc is client-readable: gateway error CODE only, no description, action
      // or balance-after; full text stays in the server log. Kit d1780f0, #2272
      const outcome = sanitizeQueueResponse(result.response, result.error);
      if (result.error) logError('processQueue send failed', { code: outcome.code, error: result.error });
      await docRef.update({
        status: result.status,
        response: outcome.response,
        error: outcome.error,
        test: settings.test_mode,
        processedAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      logError('processQueue error', { error: (err as Error).message });
      await docRef.update({
        status: 'failed',
        // 2026-12-10 15:33 +03: generic text in the client-readable doc; detail stays in the server log above, #2272
        error: QUEUE_ERROR_GENERIC,
        processedAt: FieldValue.serverTimestamp(),
      });
    }
  });
