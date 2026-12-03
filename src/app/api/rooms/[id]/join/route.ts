import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { joinRoomSchema, roomIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    id: string;
  };
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    enforceRateLimit(request, { bucket: "rooms-join", limit: 60, windowMs: 60_000 });
    const roomId = roomIdSchema.parse(params.id);
    const body = await parseJsonBody(request);
    const input = joinRoomSchema.parse(body);
    assertAuthorizedActor(request, input.userId);

    const repo = getRoomRepository();
    const result = await repo.joinRoomAtomic(roomId, input);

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
