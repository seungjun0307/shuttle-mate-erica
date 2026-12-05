import crypto from "node:crypto";

/**
 * Zero-PII 계정 보안 유틸리티:
 * - 원문 이메일은 DB에 저장하지 않고 HMAC-SHA256 단방향 해시(emailHash)로만 식별합니다.
 * - 비밀번호는 유저별 16바이트 랜덤 솔트와 scrypt(N=16384)로 단방향 해싱해 관리자도 원문을 복호화할 수 없습니다.
 */

function getEmailHashSecret(): string {
  const raw =
    process.env.EMAIL_HASH_SECRET ??
    process.env.SESSION_SECRET ??
    process.env.DATABASE_URL ??
    "shuttle-mate-erica-email-hmac-2026";
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashEmail(email: string): string {
  return crypto
    .createHmac("sha256", getEmailHashSecret())
    .update(normalizeEmail(email))
    .digest("hex");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, storedHex] = parts;
  if (!salt || !storedHex) return false;
  try {
    const expected = Buffer.from(storedHex, "hex");
    const actual = crypto.scryptSync(password, salt, expected.length);
    return (
      actual.length === expected.length &&
      crypto.timingSafeEqual(actual, expected)
    );
  } catch {
    return false;
  }
}

export function generateOtpCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function hashOtpCode(emailHash: string, code: string): string {
  return crypto
    .createHmac("sha256", getEmailHashSecret())
    .update(`${emailHash}:${code.trim()}`)
    .digest("hex");
}

export function verifyOtpCode(
  emailHash: string,
  code: string,
  storedHash: string
): boolean {
  const actualHex = hashOtpCode(emailHash, code);
  const a = Buffer.from(actualHex, "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
