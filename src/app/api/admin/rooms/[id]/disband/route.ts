import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAdminActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import {
  adminDisbandRoomSchema,
  roomIdSchema,
} from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    id: string;
  };
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    enforceRateLimit(request, {
      bucket: "admin-disband",
      limit: 30,
      windowMs: 60_000,
    });
    assertAdminActor(request);

    const roomId = roomIdSchema.parse(params.id);
    const body = await parseJsonBody(request).catch(() => ({}));
    const input = adminDisbandRoomSchema.parse(body);

    const repo = getRoomRepository();
    const room = await repo.adminForceDisbandRoom(roomId, input.reason);

    return jsonSuccess({
      ok: true,
      room,
    });
  } catch (error) {
    return jsonError(error);
  }
}
