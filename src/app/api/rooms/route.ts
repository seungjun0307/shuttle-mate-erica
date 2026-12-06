import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { isGuestUserId, RoomDomainError } from "@/lib/rooms/types";
import {
  isDepartureTooFarInPast,
  resolveScheduledDepartureAt,
} from "@/lib/rooms/time";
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
      memberId: url.searchParams.get("memberId") ?? undefined,
    });

    const repo = getRoomRepository();
    const rooms = await repo.listRooms({
      direction: parsedQuery.direction,
      status: parsedQuery.status,
      memberId: parsedQuery.memberId,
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
    assertAuthorizedActor(request, input.host.userId);
    if (isGuestUserId(input.host.userId)) {
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "한양대 ERICA 학교 이메일 로그인 후 동승팟을 만들 수 있습니다.",
        401
      );
    }

    const scheduled = resolveScheduledDepartureAt(input.departureTime);
    if (isDepartureTooFarInPast(scheduled)) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "이미 지난 출발 시각으로는 택시팟을 만들 수 없습니다. 현재 시각 이후로 선택해 주세요.",
        400
      );
    }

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
