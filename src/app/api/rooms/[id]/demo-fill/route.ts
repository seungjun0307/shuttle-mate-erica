import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import {
  demoFillCandidatesSchema,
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
      bucket: "rooms-demo-fill",
      limit: 20,
      windowMs: 60_000,
    });
    const roomId = roomIdSchema.parse(params.id);
    const body = await parseJsonBody(request);
    const input = demoFillCandidatesSchema.parse(body);
    assertAuthorizedActor(request, input.userId);

    const repo = getRoomRepository();
    const room = await repo.fillDemoSeatsAtomic(roomId, input);

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      room,
    });
  } catch (error) {
    return jsonError(error);
  }
}
