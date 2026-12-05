import { NextResponse } from "next/server";
import {
  REMEMBER_ME_TTL_MS,
  buildAuthCookieHeader,
  buildClearAuthCookieHeader,
  issueSessionToken,
  readAuthCookieFromRequest,
  verifySessionToken,
} from "./sessionAuth";
import { getRoomRepository } from "../rooms/repository";
import { RoomDomainError, type AuthUserDTO } from "../rooms/types";

/**
 * 로그인/가입/비밀번호 변경 성공 시 HttpOnly 쿠키 + 응답 본문 토큰을 함께 발급합니다.
 * remember=true → 7일 영속 쿠키, false → 브라우저 종료 시 만료되는 세션 쿠키
 */
export function buildAuthSuccessResponse(
  user: AuthUserDTO,
  remember: boolean,
  status = 200
): NextResponse {
  const ttlMs = remember ? REMEMBER_ME_TTL_MS : undefined;
  const token = issueSessionToken(user.userId, {
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
    ttlMs,
  });
  const response = NextResponse.json({ ok: true, user, token }, { status });
  response.headers.set(
    "Set-Cookie",
    buildAuthCookieHeader(
      token,
      remember ? Math.floor(REMEMBER_ME_TTL_MS / 1000) : undefined
    )
  );
  return response;
}

/**
 * 쿠키 세션을 검증하고 DB의 계정 상태(존재·정지·tokenVersion)까지 확인합니다.
 * 비밀번호 변경/재설정으로 tokenVersion이 올라가면 이전 기기의 쿠키는 즉시 무효가 됩니다.
 */
export async function requireAccountFromCookie(
  request: Request
): Promise<AuthUserDTO> {
  const token = readAuthCookieFromRequest(request);
  const verified = token ? verifySessionToken(token) : null;
  if (!verified || verified.role === "ADMIN") {
    throw new RoomDomainError(
      "UNAUTHORIZED",
      "로그인이 필요합니다. 다시 로그인해 주세요.",
      401
    );
  }
  const repo = getRoomRepository();
  const user = await repo.getAuthUserById(verified.userId);
  if (
    !user ||
    user.status === "SUSPENDED" ||
    (user.tokenVersion ?? 0) !== verified.tokenVersion
  ) {
    throw new RoomDomainError(
      "UNAUTHORIZED",
      "세션이 만료되었거나 다른 기기에서 비밀번호가 변경되었습니다. 다시 로그인해 주세요.",
      401
    );
  }
  return user;
}

export function withClearedAuthCookie(response: NextResponse): NextResponse {
  response.headers.set("Set-Cookie", buildClearAuthCookieHeader());
  return response;
}

/** 서버 컴포넌트(/login·/signup 등)에서 "이미 로그인됨" 여부를 판단할 때 사용합니다. */
export async function isCookieSessionValid(
  token: string | undefined | null
): Promise<boolean> {
  if (!token) return false;
  const verified = verifySessionToken(token);
  if (!verified) return false;
  if (verified.role === "ADMIN") return true;
  try {
    const user = await getRoomRepository().getAuthUserById(verified.userId);
    return Boolean(
      user &&
        user.status !== "SUSPENDED" &&
        (user.tokenVersion ?? 0) === verified.tokenVersion
    );
  } catch {
    return false;
  }
}
