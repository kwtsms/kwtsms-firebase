import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { normalizePhone } from 'kwtsms';
import { prependCountryCode } from '../src/services/sms';
// placeholders replace a real-looking sample mobile
// prependCountryCode works on string prefixes only, so X placeholders keep every case running.

const FULL = '96550000000';
const LOCAL = '50000000';

describe('SMS Service', () => {
  describe('prependCountryCode', () => {
    it('prepends default country code to short number', () => {
      // local part starts with 98 (Iran code) to keep the false-match regression
      const result = prependCountryCode('98000000', '965', []);
      assert.strictEqual(result, '96598000000');
    });

    it('does not prepend if number already has a known prefix', () => {
      const coverage = [{ prefix: '965' }, { prefix: '966' }];
      const result = prependCountryCode(FULL, '965', coverage);
      assert.strictEqual(result, FULL);
    });

    it('prepends when number has unknown prefix', () => {
      const coverage = [{ prefix: '965' }];
      const result = prependCountryCode(LOCAL, '965', coverage);
      assert.strictEqual(result, FULL);
    });

    it('prepends default for KSA local number after zero strip', () => {
      const result = prependCountryCode('587469874', '966', []);
      assert.strictEqual(result, '966587469874');
    });

    it('does not prepend if findCountryCode finds a match (empty coverage)', () => {
      const result = prependCountryCode(FULL, '965', []);
      assert.strictEqual(result, FULL);
    });

    it('prepends for UAE local number', () => {
      const result = prependCountryCode('501234567', '971', []);
      assert.strictEqual(result, '971501234567');
    });

    it('treats up to 9 digits as local, even when it starts like a country code', () => {
      for (const local of ['96512345', '96501234', '50001234', '98000000', '90012345', '66000000']) {
        const arabic = local.replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d)));
        assert.strictEqual(prependCountryCode(normalizePhone(local), '965', []), `965${local}`);
        assert.strictEqual(prependCountryCode(normalizePhone(arabic), '', []), `965${local}`);
      }
      for (const full of ['+965 50000000', '0096550000000', '96550000000']) {
        assert.strictEqual(prependCountryCode(normalizePhone(full), '965', []), '96550000000');
      }
      assert.strictEqual(prependCountryCode(normalizePhone('0551234567'), '966', []), '966551234567');
      assert.strictEqual(prependCountryCode(normalizePhone('+44 7700900123'), '965', [{ prefix: '44' }]), '447700900123');
      assert.strictEqual(prependCountryCode(normalizePhone(''), '965', []), '');
    });

    it('keeps the country code of a number written with + or 00', () => {
      for (const full of ['+29800000', '0029800000', ' (+298) 00000', '\u0660\u0660\u0662\u0669\u0668\u0660\u0660\u0660\u0660\u0660']) {
        assert.strictEqual(prependCountryCode(full, '965', []), '29800000');
      }
    });

    it('adds the code to a longer number only when no covered prefix matches', () => {
      const coverage = [{ prefix: '965' }, { prefix: '20' }];
      assert.strictEqual(prependCountryCode('1000000000', '20', coverage), '201000000000');
      assert.strictEqual(prependCountryCode('1000000000', '20', []), '201000000000');
      assert.strictEqual(prependCountryCode('201000000000', '20', []), '201000000000');
      assert.strictEqual(prependCountryCode('96550000000', '965', []), '96550000000');
      assert.strictEqual(prependCountryCode('447700900123', '965', [{ prefix: '44' }]), '447700900123');
    });
  });
});
