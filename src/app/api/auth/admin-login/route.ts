import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import {
  buildAuthCookieHeader,
  issueSessionToken,
} from "@/lib/api/sessionAuth";
import { RoomDomainError } from "@/lib/rooms/types";
import { adminLoginSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

function resolveAdminPasskey(): string | null {
  const configured = process.env.DEMO_ADMIN_KEY?.trim();
  if (configured) return configured;
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== "false") {
    return "erica-admin-2026";
  }
  return null;
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-admin-login",
      limit: 10,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const { passkey } = adminLoginSchema.parse(body);

    const expected = resolveAdminPasskey();
    if (!expected) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "관리자 인증 키가 서버에 설정되지 않았습니다.",
        403
      );
    }

    const a = Buffer.from(passkey, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "관리자 인증 키가 올바르지 않습니다.",
        401
      );
    }

    const token = issueSessionToken("erica_admin", { role: "ADMIN" });
    const response = NextResponse.json(
      {
        ok: true,
        user: {
          userId: "erica_admin",
          nickname: "셔틀메이트 관리자",
          maskedEmail: "ad***@hanyang.ac.kr",
          role: "ADMIN",
          status: "ACTIVE",
          verified: true,
          bonus: 0,
          baseTrustScore: 100,
          trustScore: 100,
          verifiedAt: new Date().toISOString(),
        },
        token,
      },
      { status: 200 }
    );
    response.headers.set("Set-Cookie", buildAuthCookieHeader(token));
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
