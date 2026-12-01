import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { RoomDomainError } from "@/lib/rooms/types";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

const MAX_JSON_BODY_BYTES = 16 * 1024; // 16KB 제한 (DoS/대용량 페이로드 방어)

export async function parseJsonBody(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_JSON_BODY_BYTES) {
    throw new RoomDomainError(
      "PAYLOAD_TOO_LARGE",
      "요청 본문 크기가 허용 한도(16KB)를 초과했습니다.",
      413
    );
  }

  if (!raw.trim()) {
    throw new RoomDomainError(
      "VALIDATION_ERROR",
      "요청 본문(JSON)이 비어 있습니다.",
      400
    );
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new RoomDomainError(
      "VALIDATION_ERROR",
      "올바른 JSON 형식의 요청 본문이 아닙니다.",
      400
    );
  }
}

export function jsonSuccess<T>(data: T, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

export function jsonError(error: unknown) {
  if (error instanceof ZodError) {
    const firstIssue = error.issues[0];
    return NextResponse.json(
      {
        ok: false,
        code: "VALIDATION_ERROR",
        message: firstIssue?.message ?? "입력값이 올바르지 않습니다.",
        issues: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (error instanceof RoomDomainError) {
    return NextResponse.json(
      {
        ok: false,
        code: error.code,
        message: error.message,
      },
      { status: error.statusCode, headers: NO_STORE_HEADERS }
    );
  }

  console.error("[API_INTERNAL_ERROR]", error);
  return NextResponse.json(
    {
      ok: false,
      code: "INTERNAL_ERROR",
      message: "서버 처리 중 일시적인 오류가 발생했습니다.",
    },
    { status: 500, headers: NO_STORE_HEADERS }
  );
}
