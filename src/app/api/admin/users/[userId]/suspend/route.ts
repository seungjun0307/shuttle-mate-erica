import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess, parseJsonBody } from "@/lib/api/response";
import { assertAdminActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { adminSuspendUserSchema, userIdSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: {
    userId: string;
  };
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    enforceRateLimit(request, {
      bucket: "admin-suspend",
      limit: 30,
      windowMs: 60_000,
    });
    assertAdminActor(request);

    const targetUserId = userIdSchema.parse(params.userId);
    const body = await parseJsonBody(request);
    const input = adminSuspendUserSchema.parse(body);

    const repo = getRoomRepository();
    const user = await repo.adminSetUserSuspended(targetUserId, input.suspended);

    return jsonSuccess({
      ok: true,
      user,
    });
  } catch (error) {
    return jsonError(error);
  }
}
