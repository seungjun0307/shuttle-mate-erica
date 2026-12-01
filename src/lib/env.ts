import { z } from "zod";

/**
 * 서버 전용 환경변수 스키마 (Zod 검증)
 * - 클라이언트 번들에 비밀키나 DB 접속 문자열이 절대 노출되지 않도록 서버 모듈에서만 호출합니다.
 * - 1턴(레이아웃 뼈대) 단계에서는 DATABASE_URL이 선택(optional)이며,
 *   3턴(MongoDB Atlas + Prisma 연동)에서 필수값으로 활성화됩니다.
 */
const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z
    .string()
    .url("DATABASE_URL은 유효한 연결 문자열이어야 합니다.")
    .optional(),
  NEXT_PUBLIC_APP_URL: z
    .string()
    .url()
    .default("http://localhost:3000"),
  NEXT_PUBLIC_DEMO_MODE: z
    .enum(["true", "false"])
    .default("true")
    .transform((val) => val === "true"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL || undefined,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
    NEXT_PUBLIC_DEMO_MODE: process.env.NEXT_PUBLIC_DEMO_MODE || undefined,
  });

  if (!parsed.success) {
    const formatted = parsed.error.flatten().fieldErrors;
    throw new Error(
      `환경변수 검증에 실패했습니다: ${JSON.stringify(formatted)}`
    );
  }

  return parsed.data;
}
