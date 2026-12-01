"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createKstSimulatedDate,
  getShuttleCountdown,
  type DayType,
  type RouteDirection,
  type ShuttleCountdownSnapshot,
} from "@/lib/shuttle";

export type SimulationPresetId =
  | "live"
  | "morningPeak"
  | "afternoonNormal"
  | "eveningPeak"
  | "lastBus"
  | "nightEnded"
  | "weekend";

export interface SimulationPreset {
  id: SimulationPresetId;
  label: string;
  shortLabel: string;
  time?: string;
  dayType?: DayType;
  recommendedDirection?: RouteDirection;
}

export const SIMULATION_PRESETS: readonly SimulationPreset[] = [
  { id: "live", label: "현재 실시간 (KST)", shortLabel: "실시간" },
  {
    id: "morningPeak",
    label: "평일 등교 피크 (08:27)",
    shortLabel: "등교 피크",
    time: "08:27",
    dayType: "weekday",
    recommendedDirection: "toCampus",
  },
  {
    id: "afternoonNormal",
    label: "평일 일반 주간 (14:04)",
    shortLabel: "정상 운행",
    time: "14:04",
    dayType: "weekday",
  },
  {
    id: "eveningPeak",
    label: "평일 하교 피크 (17:34)",
    shortLabel: "하교 피크",
    time: "17:34",
    dayType: "weekday",
    recommendedDirection: "toStation",
  },
  {
    id: "lastBus",
    label: "평일 막차 임박 (22:57)",
    shortLabel: "막차 임박",
    time: "22:57",
    dayType: "weekday",
    recommendedDirection: "toStation",
  },
  {
    id: "nightEnded",
    label: "야간 운행 종료 (23:25)",
    shortLabel: "야간 종료",
    time: "23:25",
    dayType: "weekday",
  },
  {
    id: "weekend",
    label: "주말 순환 운행 (14:08)",
    shortLabel: "주말 순환",
    time: "14:08",
    dayType: "weekend",
  },
] as const;

interface UseShuttleCountdownOptions {
  direction: RouteDirection;
  presetId: SimulationPresetId;
  dayTypeOverride: DayType | "auto";
}

interface UseShuttleCountdownResult {
  mounted: boolean;
  snapshot: ShuttleCountdownSnapshot | null;
  error: string | null;
  retry: () => void;
}

export function useShuttleCountdown({
  direction,
  presetId,
  dayTypeOverride,
}: UseShuttleCountdownOptions): UseShuttleCountdownResult {
  const [mounted, setMounted] = useState(false);
  const [tick, setTick] = useState(0);
  const [presetStartedAt, setPresetStartedAt] = useState<number>(() => Date.now());
  const [retryCounter, setRetryCounter] = useState(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setPresetStartedAt(Date.now());
    setTick(0);
  }, [presetId]);

  useEffect(() => {
    if (!mounted) return;
    const intervalId = window.setInterval(() => {
      setTick((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [mounted]);

  const retry = useCallback(() => {
    setRetryCounter((prev) => prev + 1);
  }, []);

  const computed = useMemo<{
    snapshot: ShuttleCountdownSnapshot | null;
    error: string | null;
  }>(() => {
    if (!mounted) {
      return { snapshot: null, error: null };
    }

    try {
      const preset = SIMULATION_PRESETS.find((item) => item.id === presetId);
      let referenceDate = new Date();
      let effectiveDayType: DayType | undefined =
        dayTypeOverride === "auto" ? undefined : dayTypeOverride;

      if (preset && preset.id !== "live" && preset.time && preset.dayType) {
        const elapsedSec = Math.max(
          0,
          Math.floor((Date.now() - presetStartedAt) / 1000)
        );
        const baseDate = createKstSimulatedDate(preset.time, preset.dayType, 18);
        referenceDate = new Date(baseDate.getTime() + elapsedSec * 1000);
        if (dayTypeOverride === "auto") {
          effectiveDayType = preset.dayType;
        }
      }

      // tick과 retryCounter를 의존성에 포함해 매초/재시도 시 신선한 계산 보장
      void tick;
      void retryCounter;

      const snapshot = getShuttleCountdown(
        direction,
        referenceDate,
        effectiveDayType
      );
      return { snapshot, error: null };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "셔틀 시간표 계산 중 오류가 발생했습니다.";
      return { snapshot: null, error: message };
    }
  }, [mounted, direction, presetId, dayTypeOverride, presetStartedAt, tick, retryCounter]);

  return {
    mounted,
    snapshot: computed.snapshot,
    error: computed.error,
    retry,
  };
}
