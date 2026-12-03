import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { quickMatchSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, { bucket: "rooms-quick-match", limit: 40, windowMs: 60_000 });
    const body = await parseJsonBody(request);
    const input = quickMatchSchema.parse(body);
    assertAuthorizedActor(request, input.userId);

    const repo = getRoomRepository();
    const result = await repo.quickMatchAtomic(input);

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      room: result.room,
      matched: result.matched,
    });
  } catch (error) {
    return jsonError(error);
  }
}
