export const RECRUIT_EXPIRE_GRACE_MS = 30 * 60 * 1000; // 출발 예정 + 30분 유예
export const DEPOSIT_TIMEOUT_MS = 30 * 60 * 1000; // 모집 마감 후 예치 타임아웃 30분
export const HOST_UNRESPONSIVE_GRACE_MS = 15 * 60 * 1000; // 출발 + 15분 후 방장 무응답 탈출
export const VIRTUAL_CARD_TTL_MS = 30 * 60 * 1000; // 1회용 가상카드 유효시간 30분
export const SETTLEMENT_DEADLINE_MS = 24 * 60 * 60 * 1000; // 영수증 제출 최종 보호기한 24시간
export const LEGACY_ROOM_TTL_MS = 24 * 60 * 60 * 1000; // 만료시각 미지정 일반 방 최대 수명 24시간
export const ARCHIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 완료·해산 방 7일 보관 후 MongoDB TTL 자동 정리
export const PAST_DEPARTURE_GRACE_MS = 5 * 60 * 1000; // 5분 이상 과거 출발 시각 방 생성 차단

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * HH:MM 형식의 출발 시각을 KST 기준 정확한 Date(UTC 타임스탬프)로 변환합니다.
 * 예: 밤 23:50에 00:10 출발 방을 만들면 자동으로 '내일 00:10 KST'로 계산합니다.
 */
export function resolveScheduledDepartureAt(
  departureTime: string,
  referenceDate = new Date()
): Date {
  const [rawH, rawM] = departureTime.split(":");
  const hour = Number(rawH);
  const minute = Number(rawM);

  const kstNow = new Date(referenceDate.getTime() + KST_OFFSET_MS);
  const year = kstNow.getUTCFullYear();
  const month = kstNow.getUTCMonth();
  const day = kstNow.getUTCDate();

  const candidateMs =
    Date.UTC(year, month, day, hour, minute, 0, 0) - KST_OFFSET_MS;

  // 현재 시각보다 12시간 초과 과거인 경우 자정을 넘긴 익일 새벽/오전 출발로 해석
  if (candidateMs < referenceDate.getTime() - HALF_DAY_MS) {
    return new Date(candidateMs + ONE_DAY_MS);
  }

  return new Date(candidateMs);
}

/**
 * 모집/미예치 상태 자동 만료 시각: max(출발 예정 시각, 방 생성 시각) + 30분
 */
export function computeRecruitExpiresAt(
  scheduledDepartureAt: Date,
  createdAt = new Date()
): Date {
  const baseMs = Math.max(scheduledDepartureAt.getTime(), createdAt.getTime());
  return new Date(baseMs + RECRUIT_EXPIRE_GRACE_MS);
}

function getKstDateKey(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 선택한 출발 시각이 이미 5분 이상 지난 과거인지 검사합니다.
 * (자정 넘김으로 해석된 익일 새벽 시각은 미래로 판별됩니다.)
 */
export function isDepartureTooFarInPast(
  scheduledDepartureAt: Date,
  referenceDate = new Date()
): boolean {
  return (
    scheduledDepartureAt.getTime() <
    referenceDate.getTime() - PAST_DEPARTURE_GRACE_MS
  );
}

/**
 * 해당 출발 시각이 현재 KST 날짜 기준 '내일(또는 그 이후)'인지 판별합니다.
 */
export function isTomorrowInKst(
  scheduledIsoOrDate: string | Date | null | undefined,
  referenceDate = new Date()
): boolean {
  if (!scheduledIsoOrDate) return false;
  const target =
    typeof scheduledIsoOrDate === "string"
      ? new Date(scheduledIsoOrDate)
      : scheduledIsoOrDate;
  if (Number.isNaN(target.getTime())) return false;

  return getKstDateKey(target) > getKstDateKey(referenceDate);
}
