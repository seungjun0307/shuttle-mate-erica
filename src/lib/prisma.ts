import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  __shuttleMatePrisma?: PrismaClient;
};

/**
 * DATABASE_URL이 설정되어 있을 때만 MongoDB Atlas용 PrismaClient 싱글톤을 반환합니다.
 * Next.js 개발 환경 핫 리로드 시 커넥션 풀 누수를 방지합니다.
 */
export function isMongoConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && (url.startsWith("mongodb://") || url.startsWith("mongodb+srv://")));
}

export function getPrismaClient(): PrismaClient {
  if (!isMongoConfigured()) {
    throw new Error("DATABASE_URL(MongoDB)이 설정되어 있지 않습니다.");
  }

  if (!globalForPrisma.__shuttleMatePrisma) {
    globalForPrisma.__shuttleMatePrisma = new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
  }

  return globalForPrisma.__shuttleMatePrisma;
}
