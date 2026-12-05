import { enforceRateLimit } from "@/lib/api/rateLimit";
import { jsonError, jsonSuccess } from "@/lib/api/response";
import { RoomDomainError } from "@/lib/rooms/types";

export const dynamic = "force-dynamic";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, {
      bucket: "ocr-receipt",
      limit: 20,
      windowMs: 60_000,
    });

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "영수증 이미지 파일을 첨부해 주세요.",
        400
      );
    }
    if (!ALLOWED_MIME.has(file.type)) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "JPG, PNG, WEBP 형식의 이미지만 인식할 수 있습니다.",
        400
      );
    }
    if (file.size > MAX_BYTES) {
      throw new RoomDomainError(
        "PAYLOAD_TOO_LARGE",
        "영수증 이미지는 최대 5MB까지 업로드할 수 있습니다.",
        413
      );
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return jsonSuccess({
        ok: true,
        mode: "demo",
        actualFare: null,
        summary: "GEMINI_API_KEY 미설정 — 아래 금액을 직접 확인·입력해 주세요.",
      });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const base64Data = bytes.toString("base64");

    const models = [
      process.env.GEMINI_MODEL?.trim() || "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-2.5-flash",
    ];

    let data: {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    } | null = null;

    for (const model of models) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `한국 택시 영수증 또는 카카오 T 결제 내역 이미지입니다.
총 결제 금액(원 단위 정수)과 짧은 인식 요약(예: "카카오 T 결제 6,400원")을 JSON으로 반환하세요.
금액을 찾을 수 없으면 actualFare를 null로 반환하세요.
스키마: {"actualFare": number | null, "summary": string}`,
                  },
                  {
                    inlineData: {
                      mimeType: file.type,
                      data: base64Data,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0,
            },
          }),
        }
      );
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        } | null;
        if (json?.candidates?.[0]) {
          data = json;
          break;
        }
      }
    }

    if (!data?.candidates?.[0]) {
      return jsonSuccess({
        ok: true,
        mode: "fallback",
        actualFare: null,
        summary: "영수증 자동 인식에 실패했습니다. 아래에서 금액을 직접 입력해 주세요.",
      });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
    let parsed: { actualFare?: unknown; summary?: unknown } = {};
    try {
      parsed = JSON.parse(rawText) as { actualFare?: unknown; summary?: unknown };
    } catch {
      parsed = {};
    }

    const fare =
      typeof parsed.actualFare === "number" &&
      Number.isFinite(parsed.actualFare) &&
      parsed.actualFare >= 0 &&
      parsed.actualFare <= 100000
        ? Math.round(parsed.actualFare)
        : null;
    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim().length > 0
        ? parsed.summary.trim().slice(0, 60)
        : fare !== null
          ? `Gemini OCR 인식: ${fare.toLocaleString("ko-KR")}원`
          : "금액을 찾지 못했습니다. 아래에서 직접 입력해 주세요.";

    return jsonSuccess({
      ok: true,
      mode: "gemini",
      actualFare: fare,
      summary,
    });
  } catch (error) {
    return jsonError(error);
  }
}
