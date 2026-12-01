import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import {
  createRoomSchema,
  listRoomsQuerySchema,
} from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsedQuery = listRoomsQuerySchema.parse({
      direction: url.searchParams.get("direction") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
    });

    const repo = getRoomRepository();
    const rooms = await repo.listRooms({
      direction: parsedQuery.direction,
      status: parsedQuery.status,
    });

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      count: rooms.length,
      rooms,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, { bucket: "rooms-create", limit: 30, windowMs: 60_000 });
    const body = await parseJsonBody(request);
    const input = createRoomSchema.parse(body);

    const repo = getRoomRepository();
    const room = await repo.createRoom(input);

    return jsonSuccess(
      {
        ok: true,
        mode: repo.mode,
        room,
      },
      201
    );
  } catch (error) {
    return jsonError(error);
  }
}
