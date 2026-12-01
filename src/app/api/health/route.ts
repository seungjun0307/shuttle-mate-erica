import { jsonSuccess } from "@/lib/api/response";
import { getPrismaClient, isMongoConfigured } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * 운영 모니터링용 헬스체크 엔드포인트 (GET /api/health)
 * 서버 및 데이터베이스(MongoDB Atlas 또는 로컬 폴백) 상태를 JSON으로 반환합니다.
 */
export async function GET() {
  const startedAt = Date.now();
  const mongoEnabled = isMongoConfigured();

  if (!mongoEnabled) {
    return jsonSuccess(
      {
        status: "ok",
        service: "shuttle-mate-erica",
        storage: "local-demo",
        db: "connected",
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      200
    );
  }

  try {
    const prisma = getPrismaClient();
    await prisma.$runCommandRaw({ ping: 1 });
    return jsonSuccess(
      {
        status: "ok",
        service: "shuttle-mate-erica",
        storage: "mongodb",
        db: "connected",
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      200
    );
  } catch {
    return jsonSuccess(
      {
        status: "degraded",
        service: "shuttle-mate-erica",
        storage: "mongodb",
        db: "disconnected",
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      503
    );
  }
}
