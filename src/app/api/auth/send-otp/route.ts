import { sendVerificationOtpEmail } from "@/lib/api/emailSender";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { sendOtpSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-send-otp",
      limit: 10,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const { email, purpose } = sendOtpSchema.parse(body);

    const repo = getRoomRepository();
    const otp = await repo.issueEmailOtp(email, purpose);
    const delivery = await sendVerificationOtpEmail(email, otp.code);

    return jsonSuccess({
      ok: true,
      maskedEmail: otp.maskedEmail,
      expiresAt: otp.expiresAt,
      delivered: delivery.delivered,
      ...(delivery.demoCode ? { demoCode: delivery.demoCode } : {}),
    });
  } catch (error) {
    return jsonError(error);
  }
}
