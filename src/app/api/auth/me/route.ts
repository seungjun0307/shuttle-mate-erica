import { jsonError, jsonSuccess } from "@/lib/api/response";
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
      return jsonSuccess({ ok: true, user: null });
    }
    const verified = verifySessionToken(cookieToken);
    if (!verified) {
      return jsonSuccess({ ok: true, user: null });
    }

    if (verified.role === "ADMIN" && verified.userId === "erica_admin") {
      return jsonSuccess({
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
    if (!user || user.status === "SUSPENDED") {
      return jsonSuccess({ ok: true, user: null });
    }

    return jsonSuccess({ ok: true, user, token: cookieToken });
  } catch (error) {
    return jsonError(error);
  }
}
