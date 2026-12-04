import crypto from 'node:crypto';
import argon2 from 'argon2';
import DOMPurify from 'isomorphic-dompurify';

const COMMON_PASSWORDS = new Set([
  '1234567890',
  'password123',
  'qwerty12345',
  '123456789012',
  'admin123456',
  'letmein1234',
  'matkhau123',
]);

// Pre-computed dummy Argon2id hash to equalize login timing when email does not exist (Mục 4.5.1)
export const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRmb3JkdW1teQ$6Z7t3sF6D0F9U4m7f2W4iP7m8L6K5n3Q2v1R9z0X8yA';

export function validatePasswordPolicy(password: string, email: string): void {
  if (!password || password.length < 10) {
    throw new Error('Mật khẩu phải có ít nhất 10 ký tự');
  }
  const emailLocal = email.split('@')[0]?.toLowerCase() ?? '';
  if (emailLocal && password.toLowerCase().includes(emailLocal)) {
    throw new Error('Mật khẩu không được chứa tên tài khoản email');
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    throw new Error('Mật khẩu quá phổ biến, vui lòng chọn mật khẩu mạnh hơn');
  }
}

export async function hashPasswordArgon2id(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MiB (RFC 9106)
    timeCost: 3,
    parallelism: 4,
    hashLength: 32,
  });
}

export async function verifyPasswordArgon2id(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function randomTokenBase64Url(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateNumericOtp(digits = 6): string {
  const max = 10 ** digits;
  const num = crypto.randomInt(0, max);
  return String(num).padStart(digits, '0');
}

export function hmacSha256Hex(secret: string, message: string): string {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * PayOS canonical signature string: keys sorted alphabetically as k=v joined by '&' (Mục 4.6.4).
 */
export function computePayosSignature(
  data: Record<string, string | number | boolean | null | undefined>,
  checksumKey: string,
): string {
  const sortedKeys = Object.keys(data).sort();
  const message = sortedKeys
    .map((k) => `${k}=${data[k] === undefined || data[k] === null ? '' : String(data[k])}`)
    .join('&');
  return hmacSha256Hex(checksumKey, message);
}

function getAesKey(): Buffer {
  const hex = process.env.KYC_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  return Buffer.from(hex.slice(0, 64), 'hex');
}

/**
 * AES-256-GCM field-level encryption for sensitive PII such as CCCD numbers (Mục 4.4.4).
 */
export function encryptSensitiveField(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveField(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getAesKey(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Sanitizes user-supplied text (e.g., reviews, notes) against XSS (SEC-02).
 */
export function sanitizeUserHtml(dirty: string): string {
  return DOMPurify.sanitize(dirty, {
    ALLOWED_TAGS: [],
    ALLOWED_ATTR: [],
  }).trim();
}

export function generatePublicOrderCode(prefix = 'TC'): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
}
