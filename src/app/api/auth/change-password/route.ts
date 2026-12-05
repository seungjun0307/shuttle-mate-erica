import {
  buildAuthSuccessResponse,
  requireAccountFromCookie,
} from "@/lib/api/accountSession";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { changePasswordSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-change-password",
      limit: 10,
      windowMs: 60_000,
    });
    const account = await requireAccountFromCookie(request);
    const body = await parseJsonBody(request);
    const input = changePasswordSchema.parse(body);

    const repo = getRoomRepository();
    const updated = await repo.changePassword(
      account.userId,
      input.currentPassword,
      input.newPassword
    );
    // 현재 기기는 새 tokenVersion으로 재발급(로그인 유지), 다른 기기 세션은 즉시 무효화
    return buildAuthSuccessResponse(updated, true, 200);
  } catch (error) {
    return jsonError(error);
  }
}
