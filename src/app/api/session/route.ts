import { z } from "zod";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { issueSessionToken } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { RoomDomainError } from "@/lib/rooms/types";
import { userIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

const sessionRequestSchema = z
  .object({
    userId: userIdSchema,
  })
  .strict();

const DEMO_PERSONA_IDS = new Set([
  "erica_seungjun",
  "erica_jiwoo",
  "erica_juno",
  "erica_seongtae",
]);

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, { bucket: "session-issue", limit: 60, windowMs: 60_000 });
    const body = await parseJsonBody(request);
    const { userId } = sessionRequestSchema.parse(body);

    const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";
    if (!isDemoMode && DEMO_PERSONA_IDS.has(userId)) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "프로덕션 모드에서는 시연용 공용 계정의 세션을 발급할 수 없습니다.",
        403
      );
    }

    // 정식 계정(u_*) · 관리자 ID는 비밀번호 로그인 없이 이 게스트용 API로 세션을 받을 수 없음 (계정 사칭 차단)
    const repo = getRoomRepository();
    if (
      userId.startsWith("u_") ||
      userId === "erica_admin" ||
      (await repo.getAuthUserById(userId))
    ) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "정식 계정은 로그인을 통해서만 인증할 수 있습니다.",
        403
      );
    }

    const token = issueSessionToken(userId);
    return jsonSuccess({
      ok: true,
      userId,
      token,
    });
  } catch (error) {
    return jsonError(error);
  }
}
