import { z } from "zod";
import rawSchedule from "../data/shuttleSchedule.json";

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const departureEntrySchema = z.object({
  time: z.string().regex(TIME_PATTERN, "시간은 HH:MM 형식이어야 합니다."),
  busType: z.enum(["DH", "C", "DJ"]),
});

const peakWindowSchema = z.object({
  start: z.string().regex(TIME_PATTERN),
  end: z.string().regex(TIME_PATTERN),
  label: z.string().min(1),
});

const routeInfoSchema = z.object({
  id: z.enum(["toCampus", "toStation"]),
  origin: z.string().min(1),
  originShort: z.string().min(1),
  destination: z.string().min(1),
  destinationShort: z.string().min(1),
  estimatedMinutes: z.number().int().positive(),
  peakWindows: z.array(peakWindowSchema),
});

const dayScheduleSchema = z.object({
  label: z.string().min(1),
  toCampus: z.array(departureEntrySchema).min(1),
  toStation: z.array(departureEntrySchema).min(1),
});

export const shuttleScheduleSchema = z.object({
  meta: z.object({
    campus: z.string().min(1),
    semester: z.string().min(1),
    timezone: z.literal("Asia/Seoul"),
    notice: z.string().min(1),
  }),
  routes: z.object({
    toCampus: routeInfoSchema,
    toStation: routeInfoSchema,
  }),
  schedules: z.object({
    weekday: dayScheduleSchema,
    weekend: dayScheduleSchema,
  }),
});

export type RouteDirection = "toCampus" | "toStation";
export type DayType = "weekday" | "weekend";
export type BusType = "DH" | "C" | "DJ";
export type ServicePhase =
  | "operating"
  | "peak"
  | "last_bus_soon"
  | "ended"
  | "before_first";

export type DepartureEntry = z.infer<typeof departureEntrySchema>;
export type ShuttleScheduleData = z.infer<typeof shuttleScheduleSchema>;

export interface KstClock {
  dayOfWeek: number; // 0(일) ~ 6(토)
  dayType: DayType;
  hours: number;
  minutes: number;
  seconds: number;
  totalSeconds: number;
  formattedTime: string;
}

export interface ShuttleCountdownSnapshot {
  direction: RouteDirection;
  dayType: DayType;
  scheduleLabel: string;
  phase: ServicePhase;
  peakLabel: string | null;
  statusBadge: string;
  headline: string;
  guidanceMessage: string;
  taxiRecommended: boolean;
  nowFormatted: string;
  nextDeparture: DepartureEntry | null;
  upcomingDepartures: DepartureEntry[];
  firstDeparture: DepartureEntry;
  lastDeparture: DepartureEntry;
  remainingSeconds: number | null;
  countdownDisplay: string;
  countdownUnitLabel: string;
  intervalMinutes: number | null;
  progressPercent: number;
  routeInfo: ShuttleScheduleData["routes"][RouteDirection];
}

let cachedSchedule: ShuttleScheduleData | null = null;

/**
 * 셔틀 시간표 JSON을 Zod 스키마로 검증한 뒤 반환합니다.
 */
export function getValidatedShuttleSchedule(): ShuttleScheduleData {
  if (cachedSchedule) {
    return cachedSchedule;
  }
  const parsed = shuttleScheduleSchema.safeParse(rawSchedule);
  if (!parsed.success) {
    throw new Error(
      `셔틀 시간표 데이터 검증 실패: ${parsed.error.issues
        .map((issue) => issue.message)
        .join(", ")}`
    );
  }
  cachedSchedule = parsed.data;
  return cachedSchedule;
}

/**
 * "HH:MM" 문자열을 하루 기준 초(0 ~ 86399)로 변환합니다.
 */
export function parseTimeToSeconds(timeStr: string): number {
  const parts = timeStr.split(":");
  const hours = Number(parts[0] ?? 0);
  const minutes = Number(parts[1] ?? 0);
  return hours * 3600 + minutes * 60;
}

/**
 * 어떤 타임존의 서버/브라우저에서도 일관된 한국 표준시(KST, UTC+9) 시각을 계산합니다.
 */
export function getKstClock(date: Date = new Date()): KstClock {
  const kstMs = date.getTime() + 9 * 60 * 60 * 1000;
  const kstDate = new Date(kstMs);

  const dayOfWeek = kstDate.getUTCDay();
  const hours = kstDate.getUTCHours();
  const minutes = kstDate.getUTCMinutes();
  const seconds = kstDate.getUTCSeconds();
  const dayType: DayType = dayOfWeek === 0 || dayOfWeek === 6 ? "weekend" : "weekday";

  const pad = (n: number) => String(n).padStart(2, "0");

  return {
    dayOfWeek,
    dayType,
    hours,
    minutes,
    seconds,
    totalSeconds: hours * 3600 + minutes * 60 + seconds,
    formattedTime: `${pad(hours)}:${pad(minutes)}`,
  };
}

/**
 * 초 단위 잔여 시간을 가독성 높은 MM:SS 또는 HH:MM:SS 포맷으로 변환합니다.
 */
export function formatCountdownSeconds(totalSeconds: number): {
  display: string;
  unitLabel: string;
} {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  if (hours > 0) {
    return {
      display: `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`,
      unitLabel: "후 첫차 출발",
    };
  }

  return {
    display: `${pad(minutes)}:${pad(seconds)}`,
    unitLabel: "후 출발 예정",
  };
}

export function getBusTypeLabel(busType: BusType): string {
  if (busType === "DH") return "한대앞 직행";
  if (busType === "DJ") return "중앙역 경유";
  return "캠퍼스 순환";
}

/**
 * 특정 KST 시각 문자열("HH:MM")과 요일 타입으로 시뮬레이션용 Date 객체를 생성합니다.
 */
export function createKstSimulatedDate(
  timeStr: string,
  dayType: DayType,
  seconds = 0
): Date {
  const parts = timeStr.split(":");
  const hours = Number(parts[0] ?? 0);
  const minutes = Number(parts[1] ?? 0);
  // 2026-12-09는 수요일(평일), 2026-12-12는 토요일(주말)
  const dayOfMonth = dayType === "weekday" ? 9 : 12;
  const utcMs =
    Date.UTC(2026, 11, dayOfMonth, hours, minutes, seconds) - 9 * 60 * 60 * 1000;
  return new Date(utcMs);
}

/**
 * 현재 시각(또는 시뮬레이션 시각) 기준으로 다음 셔틀 카운트다운과 운행 상태를 계산합니다.
 */
export function getShuttleCountdown(
  direction: RouteDirection,
  now: Date = new Date(),
  overrideDayType?: DayType
): ShuttleCountdownSnapshot {
  const scheduleData = getValidatedShuttleSchedule();
  const clock = getKstClock(now);
  const dayType: DayType = overrideDayType ?? clock.dayType;
  const daySchedule = scheduleData.schedules[dayType];
  const entries = daySchedule[direction];
  const routeInfo = scheduleData.routes[direction];

  const firstDeparture = entries[0];
  const lastDeparture = entries[entries.length - 1];

  if (!firstDeparture || !lastDeparture) {
    throw new Error("셔틀 시간표가 비어 있습니다.");
  }

  const firstSec = parseTimeToSeconds(firstDeparture.time);
  const lastSec = parseTimeToSeconds(lastDeparture.time);
  const nowSec = clock.totalSeconds;

  const nextIdx = entries.findIndex(
    (entry) => parseTimeToSeconds(entry.time) > nowSec
  );

  // 1) 첫차 운행 전 (00:00 ~ 첫차 직전)
  if (nowSec < firstSec) {
    const remainingSeconds = firstSec - nowSec;
    const formatted = formatCountdownSeconds(remainingSeconds);
    return {
      direction,
      dayType,
      scheduleLabel: daySchedule.label,
      phase: "before_first",
      peakLabel: null,
      statusBadge: "야간 운행 종료",
      headline: `첫차 ${firstDeparture.time} 운행 예정`,
      guidanceMessage:
        "현재 셔틀 운행 시간이 아닙니다. 새벽·이른 등교 시 1/N 택시 동승으로 안전하게 이동해 보세요.",
      taxiRecommended: true,
      nowFormatted: clock.formattedTime,
      nextDeparture: firstDeparture,
      upcomingDepartures: entries.slice(0, 3),
      firstDeparture,
      lastDeparture,
      remainingSeconds,
      countdownDisplay: formatted.display,
      countdownUnitLabel: formatted.unitLabel,
      intervalMinutes: null,
      progressPercent: 0,
      routeInfo,
    };
  }

  // 2) 막차 종료 후 야간 시간대 (막차 이후 ~ 23:59)
  if (nextIdx === -1 || nowSec >= lastSec) {
    return {
      direction,
      dayType,
      scheduleLabel: daySchedule.label,
      phase: "ended",
      peakLabel: null,
      statusBadge: "야간 운행 종료",
      headline: `금일 셔틀 운행 마감 (${lastDeparture.time} 막차)`,
      guidanceMessage:
        "오늘 셔틀 운행이 모두 종료되었습니다. 한대앞역 ↔ 캠퍼스 야간 귀가 택시팟을 모집해 1,500원으로 안전하게 귀가하세요.",
      taxiRecommended: true,
      nowFormatted: clock.formattedTime,
      nextDeparture: null,
      upcomingDepartures: [],
      firstDeparture,
      lastDeparture,
      remainingSeconds: null,
      countdownDisplay: "운행 종료",
      countdownUnitLabel: `내일 첫차 ${firstDeparture.time}`,
      intervalMinutes: null,
      progressPercent: 100,
      routeInfo,
    };
  }

  // 3) 정상 운행 / 피크 / 막차 임박
  const nextDeparture = entries[nextIdx]!;
  const prevDeparture = nextIdx > 0 ? entries[nextIdx - 1] : null;
  const nextSec = parseTimeToSeconds(nextDeparture.time);
  const remainingSeconds = nextSec - nowSec;
  const formatted = formatCountdownSeconds(remainingSeconds);

  const prevSec = prevDeparture ? parseTimeToSeconds(prevDeparture.time) : firstSec;
  const intervalSeconds = Math.max(60, nextSec - prevSec);
  const intervalMinutes = Math.round(intervalSeconds / 60);
  const elapsedSeconds = Math.max(0, nowSec - prevSec);
  const progressPercent = Math.min(
    100,
    Math.max(4, Math.round((elapsedSeconds / intervalSeconds) * 100))
  );

  const isLastBus = nextIdx === entries.length - 1;
  const activePeak =
    dayType === "weekday"
      ? routeInfo.peakWindows.find(
          (w) =>
            nowSec >= parseTimeToSeconds(w.start) &&
            nowSec <= parseTimeToSeconds(w.end)
        ) ?? null
      : null;

  let phase: ServicePhase = "operating";
  let statusBadge = "정상 운행 중";
  let headline = `${getBusTypeLabel(nextDeparture.busType)} · ${nextDeparture.time} 출발`;
  let guidanceMessage =
    direction === "toCampus"
      ? `한대앞역 2번 출구 정류장에서 출발하며, 셔틀콕까지 약 ${routeInfo.estimatedMinutes}분 소요됩니다.`
      : `셔틀콕 정류장에서 출발하며, 한대앞역까지 약 ${routeInfo.estimatedMinutes}분 소요됩니다.`;
  let taxiRecommended = false;

  if (isLastBus) {
    phase = "last_bus_soon";
    statusBadge = "막차 임박";
    headline = `오늘 마지막 셔틀 (${nextDeparture.time})`;
    guidanceMessage =
      "오늘의 마지막 셔틀입니다. 놓칠 가능성이 있다면 미리 택시 동승 팟에 참여해 야간 귀가를 대비하세요.";
    taxiRecommended = true;
  } else if (activePeak) {
    phase = "peak";
    statusBadge = `${activePeak.label} 혼잡`;
    headline = `${activePeak.label} 집중 배차 중`;
    guidanceMessage =
      direction === "toCampus"
        ? "현재 한대앞역 대기열이 매우 긴 피크 시간대입니다. 수업 지각 위험 시 1/N 택시 동승을 추천합니다."
        : "하교 피크 시간대로 셔틀콕 대기 인원이 많습니다. 빠른 이동이 필요하면 동승 팟을 이용해 보세요.";
    taxiRecommended = true;
  }

  return {
    direction,
    dayType,
    scheduleLabel: daySchedule.label,
    phase,
    peakLabel: activePeak?.label ?? null,
    statusBadge,
    headline,
    guidanceMessage,
    taxiRecommended,
    nowFormatted: clock.formattedTime,
    nextDeparture,
    upcomingDepartures: entries.slice(nextIdx, nextIdx + 3),
    firstDeparture,
    lastDeparture,
    remainingSeconds,
    countdownDisplay: formatted.display,
    countdownUnitLabel: formatted.unitLabel,
    intervalMinutes,
    progressPercent,
    routeInfo,
  };
}

/**
 * 전체 시간표 모달 표시용으로 요일/방향별 시간표 목록을 반환합니다.
 */
export function getFullTimetable(
  dayType: DayType,
  direction: RouteDirection
): {
  label: string;
  entries: DepartureEntry[];
  meta: ShuttleScheduleData["meta"];
} {
  const scheduleData = getValidatedShuttleSchedule();
  return {
    label: scheduleData.schedules[dayType].label,
    entries: scheduleData.schedules[dayType][direction],
    meta: scheduleData.meta,
  };
}
