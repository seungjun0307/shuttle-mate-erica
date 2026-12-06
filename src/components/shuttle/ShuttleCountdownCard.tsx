"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bus,
  CalendarDays,
  ChevronDown,
  Clock,
  Flame,
  Moon,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { BentoCard } from "@/components/ui/BentoCard";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/StateDisplay";
import { useToast } from "@/components/ui/ToastProvider";
import { TimetableModal } from "@/components/shuttle/TimetableModal";
import {
  SIMULATION_PRESETS,
  type SimulationPresetId,
} from "@/hooks/useShuttleCountdown";
import {
  getBusTypeLabel,
  type DayType,
  type RouteDirection,
  type ServicePhase,
  type ShuttleCountdownSnapshot,
} from "@/lib/shuttle";
import { cn } from "@/lib/cn";

interface ShuttleCountdownCardProps {
  direction: RouteDirection;
  onDirectionChange: (direction: RouteDirection) => void;
  presetId: SimulationPresetId;
  onPresetChange: (presetId: SimulationPresetId) => void;
  dayTypeOverride: DayType | "auto";
  onDayTypeOverrideChange: (override: DayType | "auto") => void;
  mounted: boolean;
  snapshot: ShuttleCountdownSnapshot | null;
  error: string | null;
  onRetry: () => void;
  onJumpToPods: () => void;
}

function getPhaseStyle(phase: ServicePhase) {
  switch (phase) {
    case "peak":
      return {
        badge: "border-amber-200/80 bg-amber-50 text-amber-800",
        dot: "bg-accent-amber",
        bar: "bg-accent-amber",
        eyebrow: "text-accent-amber",
        glow: "bg-amber-200/35",
      };
    case "last_bus_soon":
      return {
        badge: "border-orange-200/80 bg-orange-50 text-orange-800",
        dot: "bg-orange-500",
        bar: "bg-orange-500",
        eyebrow: "text-orange-600",
        glow: "bg-orange-200/35",
      };
    case "ended":
    case "before_first":
      return {
        badge: "border-sand-300 bg-sand-100 text-ink-700",
        dot: "bg-ink-500",
        bar: "bg-ink-400",
        eyebrow: "text-ink-500",
        glow: "bg-sand-300/45",
      };
    default:
      return {
        badge: "border-emerald-200/70 bg-emerald-50 text-emerald-700",
        dot: "bg-emerald-500",
        bar: "bg-ink-900",
        eyebrow: "text-accent-sage",
        glow: "bg-sand-200/65",
      };
  }
}

export function ShuttleCountdownCard({
  direction,
  onDirectionChange,
  presetId,
  onPresetChange,
  dayTypeOverride,
  onDayTypeOverrideChange,
  mounted,
  snapshot,
  error,
  onRetry,
  onJumpToPods,
}: ShuttleCountdownCardProps) {
  const { showToast } = useToast();
  const [showSimulator, setShowSimulator] = useState(false);
  const [timetableOpen, setTimetableOpen] = useState(false);

  // Hydration 전 로딩 스켈레톤
  if (!mounted || (!snapshot && !error)) {
    return (
      <BentoCard padding="lg" className="flex flex-col justify-between md:col-span-2">
        <div>
          <div className="mb-5 flex items-center justify-between gap-2">
            <Skeleton className="h-9 w-56 rounded-xl" />
            <Skeleton className="h-7 w-24 rounded-xl" />
          </div>
          <Skeleton className="h-4 w-32 rounded-md" />
          <Skeleton className="mt-2.5 h-14 w-44 rounded-2xl" />
          <Skeleton className="mt-4 h-1.5 w-full rounded-full" />
          <Skeleton className="mt-4 h-12 w-full rounded-2xl" />
        </div>
        <div className="mt-6 flex items-center justify-between border-t border-sand-100 pt-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-24" />
          <p className="mt-3 text-[11px] text-ink-400">
            * 실제 도착 시간은 교통 및 운행 상황에 따라 달라질 수 있습니다.
          </p>
        </div>
      </BentoCard>
    );
  }

  // 시간표 로드/검증 에러 상태
  if (error || !snapshot) {
    return (
      <BentoCard padding="lg" className="md:col-span-2">
        <ErrorState
          title="셔틀 시간표를 불러오지 못했어요"
          description={error ?? "잠시 후 다시 시도해 주세요."}
          onAction={onRetry}
        />
      </BentoCard>
    );
  }

  const style = getPhaseStyle(snapshot.phase);
  const isNightClosed =
    snapshot.phase === "ended" || snapshot.phase === "before_first";

  const handleToggleDayType = () => {
    const next: DayType = snapshot.dayType === "weekday" ? "weekend" : "weekday";
    onDayTypeOverrideChange(next);
    showToast(
      next === "weekday"
        ? "평일 학기 중 시간표로 전환했습니다."
        : "주말·공휴일 순환 시간표로 전환했습니다."
    );
  };

  const handleSelectPreset = (nextPresetId: SimulationPresetId) => {
    onPresetChange(nextPresetId);
    onDayTypeOverrideChange("auto");
    const preset = SIMULATION_PRESETS.find((p) => p.id === nextPresetId);
    if (preset?.recommendedDirection) {
      onDirectionChange(preset.recommendedDirection);
    }
    showToast(
      nextPresetId === "live"
        ? "현재 실시간(KST) 기준으로 복귀했습니다."
        : `${preset?.label ?? ""} 시뮬레이션 모드를 적용했습니다.`
    );
  };

  return (
    <>
      <BentoCard
        padding="lg"
        className="flex flex-col justify-between md:col-span-2"
      >
        {/* 상태에 따라 은은하게 반응하는 앰비언트 글로우 */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -bottom-14 -right-14 h-48 w-48 rounded-full blur-3xl transition-colors duration-500",
            style.glow
          )}
        />

        <div className="relative">
          {/* 상단: 방향 전환 세그먼트 컨트롤 + 요일/시간표 버튼 */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="셔틀 운행 방향 선택"
              className="inline-flex items-center gap-1 rounded-xl bg-sand-100 p-1 text-xs font-medium text-ink-500"
            >
              <button
                type="button"
                role="tab"
                aria-selected={direction === "toCampus"}
                onClick={() => onDirectionChange("toCampus")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-3 py-1.5 transition-all duration-200",
                  direction === "toCampus"
                    ? "bg-white font-semibold text-ink-900 shadow-sm"
                    : "hover:text-ink-900"
                )}
              >
                <span>한대앞역</span>
                <ArrowRight className="h-3 w-3 opacity-60" />
                <span>셔틀콕</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={direction === "toStation"}
                onClick={() => onDirectionChange("toStation")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-3 py-1.5 transition-all duration-200",
                  direction === "toStation"
                    ? "bg-white font-semibold text-ink-900 shadow-sm"
                    : "hover:text-ink-900"
                )}
              >
                <span>셔틀콕</span>
                <ArrowRight className="h-3 w-3 opacity-60" />
                <span>한대앞역</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleDayType}
                title="클릭하여 평일/주말 시간표 전환"
                className="inline-flex items-center gap-1 rounded-xl border border-sand-200/90 bg-sand-50 px-2.5 py-1.5 text-[11px] font-medium text-ink-700 transition hover:border-sand-300 hover:bg-white active:scale-[0.98]"
              >
                <CalendarDays className="h-3 w-3 text-ink-400" />
                <span>{snapshot.scheduleLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => setTimetableOpen(true)}
                className="inline-flex items-center gap-1 rounded-xl border border-sand-200/90 bg-white px-2.5 py-1.5 text-[11px] font-medium text-ink-700 transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98]"
              >
                <Clock className="h-3 w-3 text-ink-400" />
                <span>시간표</span>
              </button>
            </div>
          </div>

          {/* 상태 배지 & KST 기준 시각 */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                style.badge
              )}
            >
              {snapshot.phase === "peak" && <Flame className="h-3 w-3" />}
              {snapshot.phase === "last_bus_soon" && (
                <AlertTriangle className="h-3 w-3" />
              )}
              {isNightClosed && <Moon className="h-3 w-3" />}
              {snapshot.phase === "operating" && (
                <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} />
              )}
              <span>{snapshot.statusBadge}</span>
            </span>

            {snapshot.nextDeparture && !isNightClosed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2.5 py-0.5 text-[11px] font-medium text-ink-700">
                <Bus className="h-3 w-3 text-ink-400" />
                {getBusTypeLabel(snapshot.nextDeparture.busType)}
              </span>
            )}

            <span className="tnum ml-auto text-[11px] font-medium text-ink-400">
              {presetId === "live" ? "KST" : "시뮬레이션"} {snapshot.nowFormatted}
              {dayTypeOverride !== "auto" && " · 수동"}
            </span>
          </div>

          {/* 메인 카운트다운 타이포그래피 */}
          <div className="mt-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span
                className={cn(
                  "tnum font-bold tracking-tight text-ink-900",
                  snapshot.phase === "ended"
                    ? "text-3xl sm:text-4xl"
                    : snapshot.countdownDisplay.length > 5
                      ? "text-4xl sm:text-[46px]"
                      : "text-5xl sm:text-[54px]"
                )}
              >
                {snapshot.countdownDisplay}
              </span>
              <span className="text-sm font-medium text-ink-500">
                {snapshot.countdownUnitLabel}
              </span>
            </div>

            {/* 미세 배차 진행률 바 (운행 중일 때만 표시) */}
            {!isNightClosed && (
              <div className="mt-3.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-sand-200/80">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-700 ease-out",
                      style.bar
                    )}
                    style={{ width: `${snapshot.progressPercent}%` }}
                  />
                </div>
              </div>
            )}

            {/* 상황별 안내 콜아웃 (피크·막차·야간 종료 시 택시 동승 추천 강조) */}
            <div
              className={cn(
                "mt-4 rounded-2xl border p-3.5 text-xs leading-relaxed transition-colors",
                snapshot.taxiRecommended
                  ? "border-accent-amber/25 bg-accent-amber/[0.06] text-ink-700"
                  : "border-sand-200/70 bg-sand-50 text-ink-500"
              )}
            >
              <p>{snapshot.guidanceMessage}</p>
              {snapshot.taxiRecommended && (
                <button
                  type="button"
                  onClick={onJumpToPods}
                  className="mt-2 inline-flex items-center gap-1 font-semibold text-ink-900 transition hover:text-accent-blue"
                >
                  <Sparkles className="h-3.5 w-3.5 text-accent-amber" />
                  <span>지금 모집 중인 택시팟 바로 보기</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 하단: 다음 배차 미리보기 + 시연/테스트용 시각 시뮬레이터 토글 */}
        <div className="relative mt-5 border-t border-sand-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {snapshot.upcomingDepartures.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[11px] font-medium text-ink-400">
                  {snapshot.phase === "before_first" ? "첫차 예정" : "다음 배차"}
                </span>
                {snapshot.upcomingDepartures.map((item, idx) => (
                  <span
                    key={`${item.time}-${item.busType}`}
                    className={cn(
                      "tnum inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold",
                      idx === 0
                        ? "bg-ink-900 text-white"
                        : "bg-sand-100 text-ink-700"
                    )}
                  >
                    <span>{item.time}</span>
                    <span
                      className={cn(
                        "text-[10px] font-medium",
                        idx === 0 ? "text-sand-300" : "text-ink-400"
                      )}
                    >
                      {item.busType === "DH"
                        ? "직행"
                        : item.busType === "DJ"
                          ? "중앙"
                          : "순환"}
                    </span>
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-xs font-medium text-ink-500">
                첫차 {snapshot.firstDeparture.time} · 막차{" "}
                {snapshot.lastDeparture.time}
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowSimulator((prev) => !prev)}
              aria-expanded={showSimulator}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition",
                showSimulator || presetId !== "live"
                  ? "bg-sand-200/80 text-ink-900"
                  : "text-ink-400 hover:bg-sand-100 hover:text-ink-700"
              )}
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>
                {presetId === "live" ? "시간대 체험" : "시뮬레이션 중"}
              </span>
              <ChevronDown
                className={cn(
                  "h-3 w-3 transition-transform duration-200",
                  showSimulator && "rotate-180"
                )}
              />
            </button>
          </div>

          {/* 발표 시연 및 야간 테스트용 시간대 시뮬레이터 */}
          {showSimulator && (
            <div className="mt-3 rounded-2xl border border-sand-200/80 bg-sand-50/90 p-3 animate-fade-up">
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="font-semibold text-ink-700">
                  시간대별 셔틀 상태 시뮬레이션
                </span>
                <span className="text-ink-400">발표·테스트용</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SIMULATION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-[11px] font-medium transition active:scale-[0.98]",
                      presetId === preset.id
                        ? "bg-ink-900 font-semibold text-white shadow-sm"
                        : "border border-sand-200 bg-white text-ink-700 hover:border-sand-300 hover:bg-sand-100"
                    )}
                  >
                    {preset.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="mt-3 text-[11px] text-ink-400">
            * 실제 도착 시간은 교통 및 운행 상황에 따라 달라질 수 있습니다.
          </p>
        </div>
      </BentoCard>

      <TimetableModal
        open={timetableOpen}
        onClose={() => setTimetableOpen(false)}
        initialDayType={snapshot.dayType}
        initialDirection={direction}
        nextDepartureTime={snapshot.nextDeparture?.time ?? null}
      />
    </>
  );
}
