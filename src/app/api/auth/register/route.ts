import { buildAuthSuccessResponse } from "@/lib/api/accountSession";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { registerAccountSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-register",
      limit: 15,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const input = registerAccountSchema.parse(body);

    const repo = getRoomRepository();
    const user = await repo.registerWithOtp(input);
    return buildAuthSuccessResponse(user, input.remember, 201);
  } catch (error) {
    return jsonError(error);
  }
}
