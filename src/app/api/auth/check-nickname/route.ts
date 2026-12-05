import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { nicknameSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-check-nickname",
      limit: 40,
      windowMs: 60_000,
    });
    const url = new URL(request.url);
    const parsed = nicknameSchema.safeParse(
      url.searchParams.get("nickname") ?? ""
    );
    if (!parsed.success) {
      return jsonSuccess({
        ok: true,
        available: false,
        reason: parsed.error.issues[0]?.message ?? "사용할 수 없는 닉네임입니다.",
      });
    }
    const repo = getRoomRepository();
    const available = await repo.isNicknameAvailable(parsed.data);
    return jsonSuccess({
      ok: true,
      available,
      reason: available ? null : "이미 사용 중이거나 사용할 수 없는 닉네임입니다.",
    });
  } catch (error) {
    return jsonError(error);
  }
}
