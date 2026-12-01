import { RoomDomainError } from "../rooms/types";

interface RateLimitRecord {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  bucket: string;
  limit?: number;
  windowMs?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

const MAX_STORE_ENTRIES = 2000;

const globalForRateLimit = globalThis as unknown as {
  __shuttleMateRateLimits?: Map<string, RateLimitRecord>;
};

function getRateLimitStore(): Map<string, RateLimitRecord> {
  if (!globalForRateLimit.__shuttleMateRateLimits) {
    globalForRateLimit.__shuttleMateRateLimits = new Map<
      string,
      RateLimitRecord
    >();
  }
  return globalForRateLimit.__shuttleMateRateLimits;
}

export function extractClientIdentifier(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(",")[0]?.trim();
    if (firstIp) return firstIp;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local-client";
}

/**
 * 슬라이딩 윈도우 기반 API Rate Limiting 검사기
 * 무차별 대입/연타/DoS 과다 요청 시 429 Too Many Requests로 차단합니다.
 */
export function evaluateRateLimit(
  key: string,
  limit = 60,
  windowMs = 60_000,
  now = Date.now()
): RateLimitResult {
  const store = getRateLimitStore();

  // 메모리 고갈 공격 방어를 위한 만료 엔트리 정리 및 상한 유지
  if (store.size >= MAX_STORE_ENTRIES) {
    store.forEach((record, k) => {
      if (record.resetAt <= now) {
        store.delete(k);
      }
    });
    if (store.size >= MAX_STORE_ENTRIES) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
      }
    }
  }

  const existing = store.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    store.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetAt,
    };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetAt: existing.resetAt,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
  };
}

export function enforceRateLimit(
  request: Request,
  options: RateLimitOptions
): RateLimitResult {
  const clientId = extractClientIdentifier(request);
  const limit = options.limit ?? 60;
  const windowMs = options.windowMs ?? 60_000;
  const key = `${options.bucket}:${clientId}`;

  const result = evaluateRateLimit(key, limit, windowMs);
  if (!result.allowed) {
    throw new RoomDomainError(
      "RATE_LIMITED",
      "요청이 너무 빠르게 반복되고 있습니다. 잠시 후 다시 시도해 주세요.",
      429
    );
  }
  return result;
}

export function resetRateLimitStoreForTesting(): void {
  getRateLimitStore().clear();
}
