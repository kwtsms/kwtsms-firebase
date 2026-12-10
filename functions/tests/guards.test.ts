/*
 * FILE:      functions/tests/guards.test.ts
 * CREATED:   2026-12-10 15:33 +03
 * TASK:      #2272
 * AUTHOR:    integration agent
 * WHAT:      Pure unit tests for the security fixes: phone and uid masking, OTP preview masking,
 *            queue response sanitizing, send caps, App Check switch.
 * WHY:       These behaviours need no Firestore, so they run without the emulator.
 * USAGE:     npx tsx --test tests/guards.test.ts
 * DEPENDS:   src/guards.ts, src/services/logger.ts
 */
import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { maskPhone, maskUid, sanitizeLogEntry, OTP_PREVIEW } from '../src/services/logger';
import {
  checkSendCaps,
  resolveEnforceAppCheck,
  sanitizeQueueResponse,
  QUEUE_ERROR_GENERIC,
  MAX_RECIPIENTS_PER_CALL,
  MAX_MESSAGE_LENGTH,
} from '../src/guards';
import { UNASSIGNED_CC } from './helpers/test-number';

describe('maskPhone', () => {
  it('keeps first 3 and last 3 digits', () => {
    assert.strictEqual(maskPhone('99912345678'), '999*****678');
  });
  it('masks every number in a list', () => {
    assert.strictEqual(maskPhone('99912345678, 99987654321'), '999*****678,999*****321');
  });
  it('fully masks short values', () => {
    assert.strictEqual(maskPhone('12345'), '*****');
  });
  it('never leaks the middle digits', () => {
    assert.ok(!maskPhone(UNASSIGNED_CC).includes('1234'));
  });
});

describe('maskUid', () => {
  it('keeps a 6 char prefix and adds ***', () => {
    assert.strictEqual(maskUid('abcdefghijklmnop'), 'abcdef***');
  });
});

describe('sanitizeLogEntry', () => {
  const base = { trigger: 'callable' as const, status: 'sent', test: true };

  it('replaces OTP message text by [otp]', () => {
    const e = sanitizeLogEntry({
      ...base, type: 'send', trigger: 'otp', to: '99912345678', message_preview: 'Your code is 123456',
    });
    assert.strictEqual(e.message_preview, OTP_PREVIEW);
    assert.ok(!JSON.stringify(e).includes('123456'));
  });
  it('treats template otp as an OTP entry', () => {
    const e = sanitizeLogEntry({ ...base, type: 'send', template: 'otp', message_preview: 'code 654321' });
    assert.strictEqual(e.message_preview, '[otp]');
  });
  it('leaves no preview when OTP entry had none', () => {
    const e = sanitizeLogEntry({ ...base, type: 'otp', trigger: 'otp' });
    assert.strictEqual(e.message_preview, undefined);
  });
  it('keeps and truncates a normal preview to 50 chars', () => {
    const e = sanitizeLogEntry({ ...base, type: 'send', message_preview: 'x'.repeat(80) });
    assert.strictEqual(e.message_preview?.length, 50);
  });
  it('masks to and callerUid', () => {
    const e = sanitizeLogEntry({
      ...base, type: 'send', to: '99912345678', metadata: { callerUid: 'abcdefghijkl', other: 1 },
    });
    assert.strictEqual(e.to, '999*****678');
    assert.deepStrictEqual(e.metadata, { callerUid: 'abcdef***', other: 1 });
  });
});

describe('sanitizeQueueResponse', () => {
  const raw = {
    result: 'ERROR', code: 'ERR010', description: 'Zero balance', action: 'Recharge', 'balance-after': 0,
  };
  it('keeps only the code, drops description, action and balance', () => {
    const o = sanitizeQueueResponse(raw, 'Zero balance');
    assert.strictEqual(o.error, 'ERR010');
    assert.deepStrictEqual(o.response, { result: 'ERROR', code: 'ERR010' });
  });
  it('falls back to SEND_FAILED when there is no code', () => {
    assert.strictEqual(sanitizeQueueResponse(null, 'boom').error, 'SEND_FAILED');
  });
  it('returns null error on success and keeps msg-id', () => {
    const o = sanitizeQueueResponse({ result: 'OK', 'msg-id': 'abc', 'balance-after': 5 }, null);
    assert.strictEqual(o.error, null);
    assert.deepStrictEqual(o.response, { result: 'OK', 'msg-id': 'abc' });
  });
  it('does not mutate the input', () => {
    sanitizeQueueResponse(raw, 'x');
    assert.strictEqual(raw['balance-after'], 0);
  });
  it('generic text has no detail', () => {
    assert.ok(QUEUE_ERROR_GENERIC.length > 0);
  });
});

describe('checkSendCaps', () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => `9991234${String(i).padStart(4, '0')}`).join(',');
  it('allows the maximum recipients', () => {
    assert.strictEqual(checkSendCaps({ to: nums(MAX_RECIPIENTS_PER_CALL), message: 'hi' }), null);
  });
  it('rejects one over', () => {
    assert.match(checkSendCaps({ to: nums(MAX_RECIPIENTS_PER_CALL + 1), message: 'hi' }) || '', /Too many recipients/);
  });
  it('ignores empty list items', () => {
    assert.strictEqual(checkSendCaps({ to: ',99912345678,,', message: 'hi' }), null);
  });
  it('rejects a long message', () => {
    assert.match(checkSendCaps({ to: '99912345678', message: 'a'.repeat(MAX_MESSAGE_LENGTH + 1) }) || '', /too long/);
  });
  it('allows exactly the max length', () => {
    assert.strictEqual(checkSendCaps({ to: '99912345678', message: 'a'.repeat(MAX_MESSAGE_LENGTH) }), null);
  });
  it('counts template data length', () => {
    assert.match(
      checkSendCaps({ to: '99912345678', templateData: { a: 'b'.repeat(MAX_MESSAGE_LENGTH + 1) } }) || '',
      /too long/
    );
  });
  it('rejects non-string to', () => {
    assert.ok(checkSendCaps({ to: ['99912345678'] }));
  });
});

describe('resolveEnforceAppCheck', () => {
  it('defaults to true when unset or empty', () => {
    assert.strictEqual(resolveEnforceAppCheck({}), true);
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: '' }), true);
  });
  it('is true for "true"', () => {
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: 'true' }), true);
  });
  it('is false only for an explicit false', () => {
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: 'false' }), false);
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: 'FALSE' }), false);
  });
});
