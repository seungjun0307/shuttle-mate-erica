import crypto from "node:crypto";
import { RoomDomainError, type UserRole } from "../rooms/types";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const SHUTTLE_AUTH_COOKIE = "shuttle_auth_session";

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
  role?: UserRole;
  tv?: number;
  iat: number;
  exp: number;
}

export const REMEMBER_ME_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function issueSessionToken(
  userId: string,
  options?: {
    role?: UserRole;
    nowMs?: number;
    tokenVersion?: number;
    ttlMs?: number;
  }
): string {
  const nowMs = options?.nowMs ?? Date.now();
  const role: UserRole = options?.role === "ADMIN" ? "ADMIN" : "USER";

  const payload: SessionTokenPayload = {
    sub: userId,
    role,
    tv: options?.tokenVersion ?? 0,
    iat: nowMs,
    exp: nowMs + (options?.ttlMs ?? SESSION_TTL_MS),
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
): { userId: string; role: UserRole; tokenVersion: number } | null {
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
    return {
      userId: decoded.sub,
      role: decoded.role === "ADMIN" ? "ADMIN" : "USER",
      tokenVersion: typeof decoded.tv === "number" ? decoded.tv : 0,
    };
  } catch {
    return null;
  }
}

export function readAuthCookieFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = pair.slice(0, eqIndex).trim();
    if (name === SHUTTLE_AUTH_COOKIE) {
      return decodeURIComponent(pair.slice(eqIndex + 1).trim());
    }
  }
  return null;
}

/**
 * maxAgeSeconds 미지정 시 Max-Age 없는 "세션 쿠키"(브라우저 종료 시 만료)를 발급합니다.
 */
export function buildAuthCookieHeader(
  token: string,
  maxAgeSeconds?: number
): string {
  const isProd = process.env.NODE_ENV === "production";
  const attrs = [
    `${SHUTTLE_AUTH_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (maxAgeSeconds !== undefined) {
    attrs.push(`Max-Age=${maxAgeSeconds}`);
  }
  if (isProd) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
}

export function buildClearAuthCookieHeader(): string {
  return buildAuthCookieHeader("", 0);
}

/**
 * 요청에서 세션 토큰을 추출·검증합니다.
 * 멀티탭 시연 호환성을 위해 x-shuttle-token 헤더를 우선 확인하고,
 * 정식 로그인 유저는 HttpOnly 쿠키로 자동 인증됩니다.
 */
export function extractVerifiedSession(
  request: Request
): { userId: string; role: UserRole } | null {
  const headerToken = request.headers.get("x-shuttle-token")?.trim();
  if (headerToken) {
    return verifySessionToken(headerToken);
  }
  const cookieToken = readAuthCookieFromRequest(request);
  if (cookieToken) {
    return verifySessionToken(cookieToken);
  }
  return null;
}

/**
 * 모든 변경(POST/PATCH) API에서 요청 본문의 userId가 서명된 세션 토큰의 주체와 일치하는지 검증합니다.
 */
export function assertAuthorizedActor(
  request: Request,
  claimedUserId: string
): { userId: string; role: UserRole } {
  const headerToken = request.headers.get("x-shuttle-token")?.trim();
  const cookieToken = readAuthCookieFromRequest(request);

  if (!headerToken && !cookieToken) {
    throw new RoomDomainError(
      "FORBIDDEN",
      "인증된 세션 서명이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.",
      403
    );
  }

  if (headerToken) {
    const verifiedHeader = verifySessionToken(headerToken);
    if (verifiedHeader && verifiedHeader.userId === claimedUserId) {
      return verifiedHeader;
    }
  }

  if (cookieToken) {
    const verifiedCookie = verifySessionToken(cookieToken);
    if (verifiedCookie && verifiedCookie.userId === claimedUserId) {
      return verifiedCookie;
    }
  }

  throw new RoomDomainError(
    "FORBIDDEN",
    "세션 서명이 유효하지 않거나 요청 사용자와 일치하지 않습니다.",
    403
  );
}

/**
 * 관리자 전용 API(방 강제 해산, 유저 강제 퇴장, 계정 정지)에서 서버 측 ADMIN 권한을 엄격히 검증합니다.
 */
export function assertAdminActor(request: Request): {
  userId: string;
  role: "ADMIN";
} {
  const cookieToken = readAuthCookieFromRequest(request);
  const headerToken = request.headers.get("x-shuttle-token")?.trim();

  for (const candidate of [cookieToken, headerToken]) {
    if (!candidate) continue;
    const verified = verifySessionToken(candidate);
    if (verified && verified.role === "ADMIN") {
      return { userId: verified.userId, role: "ADMIN" };
    }
  }

  throw new RoomDomainError(
    "FORBIDDEN",
    "관리자 권한이 필요한 작업입니다. 관리자 모드로 먼저 로그인해 주세요.",
    403
  );
}
