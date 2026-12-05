/**
 * 클라이언트 전용: 탭별 독립 서명 세션 토큰(x-shuttle-token) 발급 및 자동 헤더 첨부 유틸
 */

const TOKEN_STORAGE_KEY = "shuttle_mate_erica_token_v1";

interface CachedTokenEntry {
  userId: string;
  token: string;
}

let inMemoryToken: CachedTokenEntry | null = null;
const inflightRequests = new Map<string, Promise<string | null>>();

function readStoredToken(userId: string): string | null {
  if (inMemoryToken && inMemoryToken.userId === userId) {
    return inMemoryToken.token;
  }
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedTokenEntry>;
    if (parsed.userId === userId && typeof parsed.token === "string") {
      inMemoryToken = { userId, token: parsed.token };
      return parsed.token;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveClientSessionToken(userId: string, token: string): void {
  inMemoryToken = { userId, token };
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      TOKEN_STORAGE_KEY,
      JSON.stringify({ userId, token })
    );
  } catch {
    // sessionStorage 차단 시 메모리 캐시만 유지
  }
}

export function clearClientSessionToken(): void {
  inMemoryToken = null;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // 무시
  }
}

function saveStoredToken(userId: string, token: string): void {
  saveClientSessionToken(userId, token);
}

export async function ensureSessionToken(
  userId: string,
  forceRefresh = false
): Promise<string | null> {
  if (!forceRefresh) {
    const cached = readStoredToken(userId);
    if (cached) return cached;
  }

  const inflightKey = `${userId}:${forceRefresh ? "refresh" : "get"}`;
  const existingPromise = inflightRequests.get(inflightKey);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        token?: string;
        userId?: string;
      } | null;
      if (!response.ok || !payload?.ok || typeof payload.token !== "string") {
        return null;
      }
      saveStoredToken(payload.userId ?? userId, payload.token);
      return payload.token;
    } catch {
      return null;
    } finally {
      inflightRequests.delete(inflightKey);
    }
  })();

  inflightRequests.set(inflightKey, task);
  return task;
}

export async function buildAuthJsonHeaders(
  userId: string
): Promise<Record<string, string>> {
  const token = await ensureSessionToken(userId);
  return token
    ? {
        "Content-Type": "application/json",
        "x-shuttle-token": token,
      }
    : {
        "Content-Type": "application/json",
      };
}
