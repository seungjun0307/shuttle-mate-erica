import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { updateProfileSchema, userIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const userId = userIdSchema.parse(url.searchParams.get("userId") ?? "");

    const repo = getRoomRepository();
    const profile = await repo.getUserProfileMeta(userId);

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      profile,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "profile-update",
      limit: 20,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const input = updateProfileSchema.parse(body);
    assertAuthorizedActor(request, input.userId);

    const repo = getRoomRepository();
    const profile = await repo.updateUserProfileAtomic(input);

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      profile,
    });
  } catch (error) {
    return jsonError(error);
  }
}
