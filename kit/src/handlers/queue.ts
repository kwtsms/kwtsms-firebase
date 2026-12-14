/**
 * FILE:      kit/src/handlers/queue.ts
 * WHAT:      2nd gen Firestore onCreate queue trigger of the kwtSMS function kit.
 * WHY:       Ported from functions/src/handlers/queue.ts of the Firebase Extension (Extensions shut down
 *            2027-03-31); behaviour is kept, changes are marked with dated comments.
 * USAGE:     imported by src/index.ts
 * DEPENDS:   see imports
 */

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

import { onDocumentCreated } from 'firebase-functions/firestore';
// firebase-admin 14 dropped the admin.firestore namespace, modular import
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getSettings, getSyncData } from '../config';
import { expr } from 'firebase-functions/params';
import { region, SECRETS, smsCollection } from '../params';
import { buildSendPipeline } from '../services/sms';
import { debug, error as logError } from '../services/logger';

// error text written to the queue doc when processing throws
const QUEUE_ERROR_GENERIC = 'Processing failed. See the function logs.';

// 2nd gen onDocumentCreated; the collection is the SMS_COLLECTION param used as a
// trigger-path placeholder via the expr tag (a plain template literal would freeze the text 'params.SMS_COLLECTION'), region comes from LOCATION, secrets bound explicitly (migration guide
// steps 3 and 4)
export const processQueue = onDocumentCreated(
  { document: expr`${smsCollection}/{docId}`, region, secrets: SECRETS },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const context = { params: event.params };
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

      // the app user who wrote the queue doc may read it, so it gets the gateway error CODE
      // only, and the reply without description and balance-after (account state); full text stays in the server
      // log
      const raw = (result.response || null) as Record<string, unknown> | null;
      const code = raw && typeof raw.code === 'string' ? raw.code : null;
      let response: Record<string, unknown> | null = null;
      if (raw) {
        response = { ...raw };
        delete response.description;
        delete response.action; // the library's hint repeats the account state

        delete response['balance-after'];
      }
      if (result.error) logError('processQueue send failed', { code, error: result.error });
      await docRef.update({
        status: result.status,
        response,
        error: result.error ? (code || 'SEND_FAILED') : null,
        test: settings.test_mode,
        processedAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      logError('processQueue error', { error: (err as Error).message });
      await docRef.update({
        status: 'failed',
        // generic text in the client-readable doc; the detail stays in the server log above
        error: QUEUE_ERROR_GENERIC,
        processedAt: FieldValue.serverTimestamp(),
      });
    }
    }
);
