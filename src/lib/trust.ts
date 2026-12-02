/**
 * 클라이언트 전용: 서버 신뢰점수 가산점(bonus) 조회 헬퍼
 * 실패(네트워크/서버 오류) 시 null을 반환해 기존 표시 점수를 유지합니다.
 */
export async function fetchUserTrustBonus(
  userId: string,
  signal?: AbortSignal
): Promise<number | null> {
  try {
    const response = await fetch(
      `/api/users/${encodeURIComponent(userId)}/trust`,
      { cache: "no-store", signal }
    );
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      bonus?: number;
    } | null;
    if (!payload?.ok || typeof payload.bonus !== "number") return null;
    return Math.max(0, Math.floor(payload.bonus));
  } catch {
    return null;
  }
}

export function computeEffectiveTrust(base: number, bonus: number): number {
  return Math.min(100, Math.max(0, base + bonus));
}
