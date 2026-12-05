import { jsonError, jsonSuccess } from "@/lib/api/response";
import { assertAdminActor } from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    assertAdminActor(request);
    const repo = getRoomRepository();
    const overview = await repo.adminListOverview();

    return jsonSuccess({
      ok: true,
      mode: repo.mode,
      ...overview,
    });
  } catch (error) {
    return jsonError(error);
  }
}
