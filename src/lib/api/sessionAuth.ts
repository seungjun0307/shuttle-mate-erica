import crypto from "node:crypto";
import { RoomDomainError } from "../rooms/types";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function getSigningSecret(): string {
  const raw =
    process.env.SESSION_SECRET ??
    process.env.DATABASE_URL ??
    "shuttle-mate-erica-hmac-fallback-2026";
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function toBase64Url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

interface SessionTokenPayload {
  sub: string;
  iat: number;
  exp: number;
}

export function issueSessionToken(
  userId: string,
  nowMs = Date.now()
): string {
  const payload: SessionTokenPayload = {
    sub: userId,
    iat: nowMs,
    exp: nowMs + SESSION_TTL_MS,
  };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

export function verifySessionToken(
  token: string,
  nowMs = Date.now()
): { userId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encodedPayload)
    .digest("base64url");

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      fromBase64Url(encodedPayload)
    ) as Partial<SessionTokenPayload>;
    if (
      typeof decoded.sub !== "string" ||
      typeof decoded.exp !== "number" ||
      nowMs > decoded.exp
    ) {
      return null;
    }
    return { userId: decoded.sub };
  } catch {
    return null;
  }
}

/**
 * 모든 변경(POST/PATCH) API에서 요청 본문의 userId가 서명된 세션 토큰의 주체와 일치하는지 검증합니다.
 */
export function assertAuthorizedActor(
  request: Request,
  claimedUserId: string
): void {
  const token = request.headers.get("x-shuttle-token")?.trim();
  if (!token) {
    throw new RoomDomainError(
      "FORBIDDEN",
      "인증된 세션 서명이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.",
      403
    );
  }
  const verified = verifySessionToken(token);
  if (!verified || verified.userId !== claimedUserId) {
    throw new RoomDomainError(
      "FORBIDDEN",
      "세션 서명이 유효하지 않거나 요청 사용자와 일치하지 않습니다.",
      403
    );
  }
}
