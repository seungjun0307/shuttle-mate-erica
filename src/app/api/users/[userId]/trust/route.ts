import { jsonError, jsonSuccess } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { userIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    userId: string;
  };
}

/**
 * 학우의 누적 신뢰점수 가산점 조회 (GET /api/users/[userId]/trust)
 * 실효 신뢰점수 = 클라이언트 기본 점수 + bonus (매너 평가·택시 번호판 등록 등 누적)
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const userId = userIdSchema.parse(params.userId);
    const repo = getRoomRepository();
    const bonus = await repo.getUserTrustBonus(userId);

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      userId,
      bonus,
    });
  } catch (error) {
    return jsonError(error);
  }
}
