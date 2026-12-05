import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { resetPasswordSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-reset-password",
      limit: 10,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const input = resetPasswordSchema.parse(body);

    const repo = getRoomRepository();
    await repo.resetPasswordWithOtp(input.email, input.otpCode, input.newPassword);

    return jsonSuccess({
      ok: true,
      message: "비밀번호가 재설정되었습니다. 새 비밀번호로 로그인해 주세요.",
    });
  } catch (error) {
    return jsonError(error);
  }
}
