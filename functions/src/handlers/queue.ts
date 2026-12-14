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
 * Idempotency guard: skips documents already in processing/sent/failed state (retry safety).
 *
 * Related files:
 *   - services/sms.ts: buildSendPipeline()
 *   - config.ts: getSettings(), getSyncData()
 *   - services/logger.ts: debug logging
 */

// import from firebase-functions/v1 (v6+ default entrypoint is v2; this extension uses v1 triggers)
import * as functions from 'firebase-functions/v1';
// firebase-admin 14 removed the namespaced API; use modular imports
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
// response sanitizer and generic error text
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

    // Idempotency guard: skip if already processed (retry safety); a failed send may have
    // reached the gateway (timeout), so a second delivery of the event never resends it
    if (data.status === 'processing' || data.status === 'sent' || data.status === 'failed') {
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

    // claim the document in a transaction (read status, set 'processing', skip if
    // another delivery of the same event already claimed it); the plain check above races
    const claimed = await getFirestore().runTransaction(async (tx) => {
      const fresh = await tx.get(docRef);
      const status = fresh.data()?.status;
      if (status === 'processing' || status === 'sent' || status === 'failed') return false;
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

      // the doc is client-readable: gateway error CODE only, no description, action
      // or balance-after; full text stays in the server log.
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
        // generic text in the client-readable doc; detail stays in the server log above
        error: QUEUE_ERROR_GENERIC,
        processedAt: FieldValue.serverTimestamp(),
      });
    }
  });
