import { buildAuthSuccessResponse } from "@/lib/api/accountSession";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { loginAccountSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-login",
      limit: 20,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const input = loginAccountSchema.parse(body);

    const repo = getRoomRepository();
    const user = await repo.loginWithPassword(input.email, input.password);
    return buildAuthSuccessResponse(user, input.remember, 200);
  } catch (error) {
    return jsonError(error);
  }
}
