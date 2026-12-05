import { NextResponse } from "next/server";
import { buildClearAuthCookieHeader } from "@/lib/api/sessionAuth";

export const dynamic = "force-dynamic";

export async function POST() {
  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.headers.set("Set-Cookie", buildClearAuthCookieHeader());
  return response;
}
