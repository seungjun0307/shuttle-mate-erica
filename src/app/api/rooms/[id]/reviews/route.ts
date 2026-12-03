import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { createReviewSchema, roomIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    id: string;
  };
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    enforceRateLimit(request, {
      bucket: "rooms-reviews",
      limit: 40,
      windowMs: 60_000,
    });
    const roomId = roomIdSchema.parse(params.id);
    const body = await parseJsonBody(request);
    const input = createReviewSchema.parse(body);
    assertAuthorizedActor(request, input.reviewerId);

    const repo = getRoomRepository();
    const result = await repo.addReviewAtomic(roomId, input);

    return jsonSuccess(
      {
        ok: true,
        mode: repo.mode,
        room: result.room,
        review: result.review,
        targetTrustBonus: result.targetTrustBonus,
      },
      201
    );
  } catch (error) {
    return jsonError(error);
  }
}
