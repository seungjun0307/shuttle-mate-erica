import { NextResponse } from "next/server";
import { withClearedAuthCookie } from "@/lib/api/accountSession";
import { jsonError } from "@/lib/api/response";
import {
  readAuthCookieFromRequest,
  verifySessionToken,
} from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const cookieToken = readAuthCookieFromRequest(request);
    if (!cookieToken) {
      return NextResponse.json({ ok: true, user: null });
    }
    const verified = verifySessionToken(cookieToken);
    if (!verified) {
      return withClearedAuthCookie(NextResponse.json({ ok: true, user: null }));
    }

    if (verified.role === "ADMIN" && verified.userId === "erica_admin") {
      return NextResponse.json({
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
        token: cookieToken,
      });
    }

    const repo = getRoomRepository();
    const user = await repo.getAuthUserById(verified.userId);
    if (
      !user ||
      user.status === "SUSPENDED" ||
      (user.tokenVersion ?? 0) !== verified.tokenVersion
    ) {
      return withClearedAuthCookie(NextResponse.json({ ok: true, user: null }));
    }

    return NextResponse.json({ ok: true, user, token: cookieToken });
  } catch (error) {
    return jsonError(error);
  }
}
