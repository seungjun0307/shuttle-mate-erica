import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, parseJsonBody } from "@/lib/api/response";
import {
  buildAuthCookieHeader,
  issueSessionToken,
} from "@/lib/api/sessionAuth";
import { getRoomRepository } from "@/lib/rooms/repository";
import { loginAccountSchema } from "@/lib/rooms/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "auth-login",
      limit: 20,
      windowMs: 60_000,
    });
    const body = await parseJsonBody(request);
    const input = loginAccountSchema.parse(body);

    const repo = getRoomRepository();
    const user = await repo.loginWithPassword(input.email, input.password);
    const token = issueSessionToken(user.userId, { role: user.role });

    const response = NextResponse.json(
      { ok: true, user, token },
      { status: 200 }
    );
    response.headers.set("Set-Cookie", buildAuthCookieHeader(token));
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
