/**
 * FILE:      kit/tests/hardening.test.ts
 * WHAT:      Unit tests of the abuse guards: no OTP text in logs, OTP quotas, callable
 *            caps and claim gate, transactional OTP cooldown and attempts, masked phones, generic
 *            queue errors, queue double-claim.
 * WHY:       Each guard needs a regression test.
 * USAGE:     npm test
 * DEPENDS:   firebase-functions-test, tests/helpers/fake-env.ts (serialised fake transactions)
 */

import assert from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { FAKE_MOBILE, installFakes, type Fakes } from './helpers/fake-env';
import firebaseFunctionsTest from 'firebase-functions-test';

const t = firebaseFunctionsTest();
let fakes: Fakes;
let kit: typeof import('../src/index');
let config: typeof import('../src/config');
let otpSvc: typeof import('../src/services/otp');
let logger: typeof import('../src/services/logger');

before(async () => {
  fakes = installFakes();
  kit = await import('../src/index');
  config = await import('../src/config');
  otpSvc = await import('../src/services/otp');
  logger = await import('../src/services/logger');
});
after(() => {
  fakes.restore();
  t.cleanup();
});
beforeEach(() => {
  config.clearConfigCache();
  fakes.docs.clear();
  fakes.docs.set('sms_config/sync', { balance: 10, sender_ids: ['KWT-SMS'], coverage: [{ prefix: '965' }, { prefix: '1' }] });
  fakes.docs.set('sms_templates/otp', {
    body_en: 'Your {{app_name}} verification code is: {{code}}. Valid for {{expiry_minutes}} minutes.',
  });
  fakes.added.length = 0;
  fakes.apiCalls.length = 0;
  delete process.env.REQUIRED_CLAIM;
});

const call = (fn: unknown, data: unknown, auth?: { uid: string; token?: Record<string, unknown> }, ip?: string) =>
  (t.wrap as (f: unknown) => (req: unknown) => Promise<unknown>)(fn)({
    data,
    auth: auth ? { uid: auth.uid, token: auth.token ?? {} } : undefined,
    rawRequest: ip ? { ip } : undefined,
  });

const sends = () => fakes.apiCalls.filter((c) => c.path === '/API/send/');
const phone = (n: number) => `1555555${String(n).padStart(4, '0')}`;

describe('no OTP text in any log or doc', () => {
  it('handleOtp sendOtp keeps the code out of sms_logs and every Firestore doc except the hash', async () => {
    await call(kit.handleOtp, { action: 'sendOtp', phone: FAKE_MOBILE }, { uid: 'u1' });
    const sent = String(sends()[0].payload.message);
    const code = /code is: (\d{6})/.exec(sent)?.[1];
    assert.ok(code, 'the SMS itself carries the code');
    const logs = fakes.added.filter((a) => a.collection === 'sms_logs');
    assert.ok(logs.length >= 1);
    for (const l of logs) {
      assert.ok(l.data.message_preview === undefined || l.data.message_preview === '[otp]');
    }
    const everything = JSON.stringify([...fakes.added, ...[...fakes.docs].filter(([k]) => !k.startsWith('otp_codes/'))]);
    assert.ok(!everything.includes(code), 'code not in logs or other docs');
  });
  it('sendSms with the otp template also stores no text', async () => {
    await call(
      kit.sendSms,
      { to: FAKE_MOBILE, template: 'otp', templateData: { code: '482916', app_name: 'X', expiry_minutes: '5' } },
      { uid: 'u1' }
    );
    const logs = fakes.added.filter((a) => a.collection === 'sms_logs');
    assert.ok(logs.length >= 1);
    assert.ok(!JSON.stringify(logs).includes('482916'));
  });
});

describe('OTP quotas', () => {
  it('limits one uid to 5 OTP sends per window across different phones', async () => {
    for (let i = 1; i <= 5; i++) {
      await call(kit.handleOtp, { action: 'sendOtp', phone: phone(i) }, { uid: 'spray' });
    }
    await assert.rejects(call(kit.handleOtp, { action: 'sendOtp', phone: phone(6) }, { uid: 'spray' }), {
      code: 'resource-exhausted',
    });
    assert.strictEqual(sends().length, 5);
  });
  it('limits one IP to 20 OTP sends per window across uids', async () => {
    for (let i = 1; i <= 20; i++) {
      await call(kit.handleOtp, { action: 'sendOtp', phone: phone(i) }, { uid: `ipuser${i}` }, '203.0.113.9');
    }
    await assert.rejects(
      call(kit.handleOtp, { action: 'sendOtp', phone: phone(21) }, { uid: 'ipuser21' }, '203.0.113.9'),
      { code: 'resource-exhausted' }
    );
    // another IP is unaffected
    await call(kit.handleOtp, { action: 'sendOtp', phone: phone(22) }, { uid: 'ipuser22' }, '203.0.113.10');
  });
  it('App Check is enforced unless ENFORCE_APP_CHECK is explicitly false (fail closed)', async () => {
    const { resolveEnforceAppCheck, enforceAppCheckOption } = await import('../src/params');
    assert.strictEqual(resolveEnforceAppCheck({}), true);
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: '' }), true);
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: 'true' }), true);
    assert.strictEqual(resolveEnforceAppCheck({ ENFORCE_APP_CHECK: 'false' }), false);
    assert.strictEqual(enforceAppCheckOption, true, 'the test env leaves it unset, so the callables enforce');
  });
});

describe('sendSms caps and claim gate', () => {
  it('rejects more than 20 recipients', async () => {
    const to = Array.from({ length: 21 }, (_, i) => phone(i + 1)).join(',');
    await assert.rejects(call(kit.sendSms, { to, message: 'hi' }, { uid: 'u1' }), { code: 'invalid-argument' });
    assert.strictEqual(sends().length, 0);
  });
  it('accepts exactly 20 recipients', async () => {
    const to = Array.from({ length: 20 }, (_, i) => phone(i + 1)).join(',');
    await call(kit.sendSms, { to, message: 'hi' }, { uid: 'u1' });
    assert.strictEqual(sends().length, 1);
  });
  it('rejects a message over 1000 characters', async () => {
    await assert.rejects(call(kit.sendSms, { to: FAKE_MOBILE, message: 'a'.repeat(1001) }, { uid: 'u1' }), {
      code: 'invalid-argument',
    });
    assert.strictEqual(sends().length, 0);
  });
  it('requires the custom claim only when REQUIRED_CLAIM is set', async () => {
    await call(kit.sendSms, { to: FAKE_MOBILE, message: 'hi' }, { uid: 'u1' });
    process.env.REQUIRED_CLAIM = 'smsSender';
    await assert.rejects(call(kit.sendSms, { to: FAKE_MOBILE, message: 'hi' }, { uid: 'u1' }), { code: 'permission-denied' });
    await call(kit.sendSms, { to: FAKE_MOBILE, message: 'hi' }, { uid: 'u1', token: { smsSender: true } });
  });
});

describe('transactional OTP cooldown and attempts', () => {
  it('parallel storeOtpIfCooledDown for one phone reserves exactly once', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => otpSvc.storeOtpIfCooledDown(FAKE_MOBILE, '123456')));
    assert.strictEqual(results.filter(Boolean).length, 1);
  });
  it('parallel sendOtp for one phone sends exactly one SMS', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) => call(kit.handleOtp, { action: 'sendOtp', phone: FAKE_MOBILE }, { uid: `p${i}` }))
    );
    assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.strictEqual(sends().length, 1);
  });
  it('parallel wrong guesses never exceed 3 attempts, then even the right code is refused', async () => {
    assert.ok(await otpSvc.storeOtpIfCooledDown(FAKE_MOBILE, '123456'));
    const results = await Promise.all(Array.from({ length: 8 }, () => otpSvc.verifyOtp(FAKE_MOBILE, '000000')));
    assert.strictEqual(results.filter((r) => r.error === 'Invalid code').length, 3);
    const stored = [...fakes.docs].find(([k]) => k.startsWith('otp_codes/'))?.[1];
    assert.strictEqual(stored?.attempts, 3);
    assert.deepStrictEqual(await otpSvc.verifyOtp(FAKE_MOBILE, '123456'), { success: false, error: 'Too many attempts' });
  });
  it('the right code succeeds once and the doc is deleted', async () => {
    await otpSvc.storeOtpIfCooledDown(FAKE_MOBILE, '123456');
    assert.deepStrictEqual(await otpSvc.verifyOtp(FAKE_MOBILE, '123456'), { success: true });
    assert.ok(![...fakes.docs.keys()].some((k) => k.startsWith('otp_codes/')));
  });
});

describe('masked phones and uid in sms_logs', () => {
  it('maskPhone keeps country code and last 3 digits', () => {
    assert.strictEqual(logger.maskPhone('96512345678'), '965*****678');
    assert.strictEqual(logger.maskPhone('96512345678,15555550100'), '965*****678,155*****100');
    assert.strictEqual(logger.maskPhone('12345'), '*****');
  });
  it('a send writes a masked number and a shortened callerUid', async () => {
    await call(kit.sendSms, { to: FAKE_MOBILE, message: 'Hello' }, { uid: 'abcdef123456' });
    const log = fakes.added.find((a) => a.collection === 'sms_logs')!.data;
    assert.strictEqual(log.to, '155*****100');
    assert.strictEqual((log.metadata as { callerUid: string }).callerUid, 'abcdef***');
    assert.ok(!JSON.stringify(fakes.added).includes(FAKE_MOBILE));
    assert.ok(!JSON.stringify(fakes.added).includes('abcdef123456'));
  });
});

describe('queue claim and generic error', () => {
  const run = (ev: unknown) => (kit.processQueue as unknown as { run: (e: unknown) => Promise<unknown> }).run(ev);
  const event = (data: Record<string, unknown>, getState?: () => Record<string, unknown>) => {
    const updates: Array<Record<string, unknown>> = [];
    let state = { ...data };
    return {
      updates,
      ev: {
        data: {
          data: () => data,
          ref: {
            get: async () => ({ exists: true, data: () => (getState ? getState() : state) }),
            update: async (u: Record<string, unknown>) => {
              state = { ...state, ...u };
              updates.push(u);
            },
          },
        },
        params: { docId: 'doc1' },
      },
    };
  };

  it('does not send twice when the doc was claimed after the event snapshot was taken', async () => {
    // the snapshot carried in the event still says "no status", the stored doc already says processing
    const { ev, updates } = event({ to: FAKE_MOBILE, message: 'Hello' }, () => ({ status: 'processing' }));
    await run(ev);
    assert.strictEqual(updates.length, 0);
    assert.strictEqual(sends().length, 0);
  });
  it('a second delivery after a failed send does not send again (the outcome may be unknown)', async () => {
    const { ev, updates } = event({ to: FAKE_MOBILE, message: 'Hello' }, () => ({ status: 'failed' }));
    await run(ev);
    assert.strictEqual(updates.length, 0);
    assert.strictEqual(sends().length, 0);
  });
  it('two parallel deliveries of one event send exactly one SMS', async () => {
    const shared = event({ to: FAKE_MOBILE, message: 'Hello' });
    await Promise.all([run(shared.ev), run(shared.ev)]);
    assert.strictEqual(sends().length, 1);
  });
  it('writes a generic error to the queue doc, not the raw exception text', async () => {
    fakes.docs.set(
      'sms_config/sync',
      new Proxy({}, { get: () => { throw new Error('secret internal detail 10.0.0.5'); } }) as Record<string, unknown>
    );
    const { ev, updates } = event({ to: FAKE_MOBILE, message: 'Hello' });
    await run(ev);
    const failed = updates.find((u) => u.status === 'failed');
    assert.ok(failed);
    assert.ok(!JSON.stringify(failed).includes('secret internal detail'));
    assert.strictEqual(failed.error, 'Processing failed. See the function logs.');
  });
  // gateway error: code only, no description or balance on the doc
  it('writes only the gateway error code to the queue doc', async () => {
    fakes.apiReply = { result: 'ERROR', code: 'ERR010', description: 'Account balance is zero' };
    const { ev, updates } = event({ to: FAKE_MOBILE, message: 'Hello' });
    await run(ev);
    const failed = updates.find((u) => u.status === 'failed');
    assert.ok(failed);
    assert.strictEqual(failed.error, 'ERR010');
    assert.ok(!JSON.stringify(failed).includes('balance is zero'));
  });
  it('notes a refused login until kwtSMS accepts it again', async () => {
    const refused = () => fakes.docs.get('sms_config/sync')?.login_refused;
    const send = async (id: string) => {
      const { ev } = event({ to: FAKE_MOBILE, message: `Hello ${id}` });
      await run(ev);
      config.clearConfigCache();
    };
    fakes.apiReply = { result: 'ERROR', code: 'ERR003', description: 'Authentication error' };
    await send('1');
    assert.strictEqual(refused(), true);
    fakes.apiReply = { result: 'ERROR', code: 'ERR010', description: 'Account balance is zero' };
    await send('2');
    assert.strictEqual(refused(), true);
    fakes.apiReply = { result: 'OK', 'msg-id': 'fake-1', numbers: 1, 'points-charged': 1, 'balance-after': 10 };
    await send('3');
    assert.strictEqual(refused(), false);
  });
  it('drops balance-after from the queue doc reply', async () => {
    fakes.apiReply = { result: 'OK', 'msg-id': 'fake-1', numbers: 1, 'points-charged': 1, 'balance-after': 10 };
    const { ev, updates } = event({ to: FAKE_MOBILE, message: 'Hello' });
    await run(ev);
    const done = updates.find((u) => u.status === 'sent');
    assert.ok(done);
    assert.ok(!JSON.stringify(done).includes('balance-after'));
  });
});
