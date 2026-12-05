import { NextResponse } from "next/server";
import {
  requireAccountFromCookie,
  withClearedAuthCookie,
} from "@/lib/api/accountSession";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import { getRoomRepository } from "@/lib/rooms/repository";
import { deleteAccountSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-delete-account",
      limit: 5,
      windowMs: 60_000,
    });
    const account = await requireAccountFromCookie(request);
    const body = await parseJsonBody(request);
    const input = deleteAccountSchema.parse(body);

    const repo = getRoomRepository();
    await repo.deleteAccount(account.userId, input.password);

    return withClearedAuthCookie(NextResponse.json({ ok: true }));
  } catch (error) {
    return jsonError(error);
  }
}
