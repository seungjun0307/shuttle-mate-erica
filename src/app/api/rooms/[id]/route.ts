import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { RoomDomainError } from "@/lib/rooms/types";
import {
  roomIdSchema,
  updateRoomPatchSchema,
} from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    id: string;
  };
}

export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const roomId = roomIdSchema.parse(params.id);
    const repo = getRoomRepository();
    const room = await repo.getRoomById(roomId);

    if (!room) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      room,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    enforceRateLimit(request, { bucket: "rooms-patch", limit: 40, windowMs: 60_000 });
    const roomId = roomIdSchema.parse(params.id);
    const body = await parseJsonBody(request);
    const input = updateRoomPatchSchema.parse(body);
    assertAuthorizedActor(request, input.userId);

    const repo = getRoomRepository();
    const result = await repo.updateRoomPatchAtomic(roomId, input);

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      room: result.room,
      trustBonusApplied: result.trustBonusApplied,
    });
  } catch (error) {
    return jsonError(error);
  }
}
