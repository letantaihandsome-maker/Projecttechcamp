import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePayosSignature,
  decryptSensitiveField,
  encryptSensitiveField,
  hashPasswordArgon2id,
  hmacSha256Hex,
  sanitizeUserHtml,
  sha256Hex,
  timingSafeEqualHex,
  validatePasswordPolicy,
  verifyPasswordArgon2id,
} from './common/security/crypto.util';

describe('Security controls (Mục 4.5 & 7.3)', () => {
  it('SEC-13: Argon2id hashes identical passwords with unique salts', async () => {
    const h1 = await hashPasswordArgon2id('StrongPass!2026');
    const h2 = await hashPasswordArgon2id('StrongPass!2026');
    assert.ok(h1.startsWith('$argon2id$'));
    assert.notEqual(h1, h2);
    assert.equal(await verifyPasswordArgon2id(h1, 'StrongPass!2026'), true);
    assert.equal(await verifyPasswordArgon2id(h1, 'WrongPass!2026'), false);
  });

  it('rejects weak or email-containing passwords', () => {
    assert.throws(() => validatePasswordPolicy('short', 'a@b.com'));
    assert.throws(() => validatePasswordPolicy('nguyenan123456', 'nguyenan@gmail.com'));
    assert.doesNotThrow(() => validatePasswordPolicy('D@Lat2026!Camera', 'khach@techcamp.vn'));
  });

  it('SEC-07: Verifies PayOS HMAC-SHA256 webhook signature strictly', () => {
    const data = { orderCode: 2026060001, amount: 1500000, reference: 'SBX-1' };
    const key = 'test-checksum-key';
    const sig = computePayosSignature(data, key);
    assert.equal(timingSafeEqualHex(sig, computePayosSignature(data, key)), true);
    const tampered = computePayosSignature({ ...data, amount: 1000 }, key);
    assert.equal(timingSafeEqualHex(sig, tampered), false);
  });

  it('SEC-11: Encrypts and decrypts CCCD numbers with AES-256-GCM', () => {
    const enc = encryptSensitiveField('079098001234');
    assert.ok(!enc.includes('079098001234'));
    assert.equal(decryptSensitiveField(enc), '079098001234');
  });

  it('SEC-02: Strips XSS payloads from user reviews', () => {
    const dirty = 'Máy rất tốt <script>alert(1)</script><img src=x onerror=alert(2)>!';
    const clean = sanitizeUserHtml(dirty);
    assert.equal(clean.includes('<script'), false);
    assert.equal(clean.includes('onerror'), false);
    assert.ok(clean.includes('Máy rất tốt'));
  });

  it('OTP HMAC binds strictly to order + PDF hash', () => {
    const pdfHash = sha256Hex('contract-bytes');
    const otp1 = hmacSha256Hex('secret', `101:${pdfHash}:123456`);
    const otp2 = hmacSha256Hex('secret', `102:${pdfHash}:123456`);
    assert.notEqual(otp1, otp2);
  });
});
