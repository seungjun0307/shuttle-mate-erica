import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import {
  buildAuthCookieHeader,
  issueSessionToken,
} from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { registerAccountSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-register",
      limit: 15,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const input = registerAccountSchema.parse(body);

    const repo = getRoomRepository();
    const user = await repo.registerWithOtp(input);
    const token = issueSessionToken(user.userId, { role: user.role });

    const response = NextResponse.json(
      { ok: true, user, token },
      { status: 201 }
    );
    response.headers.set("Set-Cookie", buildAuthCookieHeader(token));
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
