import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAuthorizedActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { createReportSchema, roomIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    id: string;
  };
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    enforceRateLimit(request, {
      bucket: "rooms-reports",
      limit: 30,
      windowMs: 60_000,
    });
    const roomId = roomIdSchema.parse(params.id);
    const body = await parseJsonBody(request);
    const input = createReportSchema.parse(body);
    assertAuthorizedActor(request, input.reporterId);

    const repo = getRoomRepository();
    const result = await repo.addReportAtomic(roomId, input);

    return jsonSuccess(
      {
        ok: true,
        mode: repo.mode,
        room: result.room,
        report: result.report,
        penaltyApplied: result.penaltyApplied,
        targetTrustBonus: result.targetTrustBonus,
      },
      201
    );
  } catch (error) {
    return jsonError(error);
  }
}
