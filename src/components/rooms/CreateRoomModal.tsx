"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Clock,
  Loader2,
  MapPin,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useUserSession } from "@/components/auth/UserSessionProvider";
import {
  roundUpToStep,
  TimeWheelPicker,
} from "@/components/ui/TimeWheelPicker";
import { useToast } from "@/components/ui/ToastProvider";
import { ERICA_LANDMARKS } from "@/lib/mobility";
import type { RoomDTO, RoomDirection } from "@/lib/rooms/types";
import { getKstClock } from "@/lib/shuttle";
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import { cn } from "@/lib/cn";
import {
  isDepartureTooFarInPast,
  isTomorrowInKst,
  resolveScheduledDepartureAt,
} from "@/lib/rooms/time";

interface CreateRoomModalProps {
  open: boolean;
  initialDirection: RoomDirection;
  onClose: () => void;
  onCreated: (room: RoomDTO) => void;
}

const CAPACITY_OPTIONS = [2, 3, 4] as const;

function getNowKst(): string {
  return getKstClock(new Date()).formattedTime;
}

function getDefaultDepartureTimeKst(): string {
  const tenMinutesLater = new Date(Date.now() + 10 * 60 * 1000);
  return roundUpToStep(getKstClock(tenMinutesLater).formattedTime);
}

export function CreateRoomModal({
  open,
  initialDirection,
  onClose,
  onCreated,
}: CreateRoomModalProps) {
  const { user } = useUserSession();
  const { showToast } = useToast();

  const [direction, setDirection] = useState<RoomDirection>(initialDirection);
  const [origin, setOrigin] = useState("한대앞역 2번 출구");
  const [destination, setDestination] = useState("셔틀콕");
  const [departureTime, setDepartureTime] = useState("08:50");
  const [maxCapacity, setMaxCapacity] = useState<(typeof CAPACITY_OPTIONS)[number]>(4);
  const [estimatedFare, setEstimatedFare] = useState(6000);
  const [settlementMode, setSettlementMode] = useState<
    "HOST_CARD_ESCROW" | "VIRTUAL_CARD"
  >("HOST_CARD_ESCROW");
  const [memo, setMemo] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [nowKst, setNowKst] = useState(() => getNowKst());

  useEffect(() => {
    if (!open) return;
    setNowKst(getNowKst());
    const id = window.setInterval(() => setNowKst(getNowKst()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setDirection(initialDirection);
    if (initialDirection === "toCampus") {
      setOrigin("한대앞역 2번 출구");
      setDestination("셔틀콕");
    } else {
      setOrigin("셔틀콕");
      setDestination("한대앞역 2번 출구");
    }
    setDepartureTime(getDefaultDepartureTimeKst());
    setMaxCapacity(4);
    setEstimatedFare(6000);
    setSettlementMode("HOST_CARD_ESCROW");
    setMemo("");
    setFormError(null);
  }, [open, initialDirection]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const handleDirectionSwitch = (next: RoomDirection) => {
    setDirection(next);
    if (next === "toCampus") {
      setOrigin("한대앞역 2번 출구");
      setDestination("셔틀콕");
    } else {
      setOrigin("셔틀콕");
      setDestination("한대앞역 2번 출구");
    }
  };

  const stationLandmarks = ERICA_LANDMARKS.filter(
    (l) => l.category === "station"
  );
  const campusLandmarks = ERICA_LANDMARKS.filter(
    (l) => l.category === "campus"
  );
  const originPresets =
    direction === "toCampus" ? stationLandmarks : campusLandmarks;
  const destinationPresets =
    direction === "toCampus" ? campusLandmarks : stationLandmarks;

  const perPersonFare = Math.round(estimatedFare / maxCapacity);
  const preDepositPerPerson = Math.round((estimatedFare * 1.2) / maxCapacity);
  const scheduledDate = resolveScheduledDepartureAt(departureTime);
  const isPastDeparture = isDepartureTooFarInPast(scheduledDate);
  const isTomorrowDeparture = !isPastDeparture && isTomorrowInKst(scheduledDate);
  const isSameOriginDest =
    origin.trim().length > 0 &&
    origin.trim().toLowerCase() === destination.trim().toLowerCase();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (isSameOriginDest) {
      setFormError("출발지와 도착지는 서로 다르게 입력해 주세요.");
      return;
    }
    if (isPastDeparture) {
      setFormError(
        "이미 지난 출발 시각으로는 방을 만들 수 없습니다. 현재 시각 이후로 선택해 주세요."
      );
      return;
    }
    setFormError(null);
    setSubmitting(true);

    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers,
        body: JSON.stringify({
          direction,
          origin,
          destination,
          departureTime,
          maxCapacity,
          estimatedFare,
          settlementMode,
          memo: memo.trim() || "택시 승강장에서 바로 탑승해요",
          host: {
            userId: user.userId,
            nickname: user.nickname,
            trustScore: user.trustScore,
          },
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        setFormError(
          payload?.message ?? "방 생성 중 오류가 발생했습니다. 입력값을 확인해 주세요."
        );
        return;
      }

      showToast("새 택시팟이 생성되었습니다! 대기실로 이동합니다.", "success");
      onCreated(payload.room);
      onClose();
    } catch {
      setFormError("네트워크 연결을 확인한 뒤 다시 시도해 주세요.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-room-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-sand-200 bg-white shadow-2xl animate-fade-up sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-sand-200/80 px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent-amber" />
              <h2
                id="create-room-title"
                className="text-base font-bold tracking-ko-tight text-ink-900"
              >
                새 택시팟 만들기
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              방장({user.nickname})으로 방을 개설하고 동승자를 모집합니다.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="방 만들기 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-500 transition hover:bg-sand-100 hover:text-ink-900 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6"
        >
          {/* 이동 방향 */}
          <div>
            <span className="block text-xs font-semibold text-ink-700">
              이동 방향
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-2 rounded-2xl bg-sand-100 p-1">
              <button
                type="button"
                onClick={() => handleDirectionSwitch("toCampus")}
                className={cn(
                  "inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition",
                  direction === "toCampus"
                    ? "bg-white font-semibold text-ink-900 shadow-sm"
                    : "text-ink-500 hover:text-ink-900"
                )}
              >
                <span>역</span>
                <ArrowRight className="h-3 w-3 opacity-60" />
                <span>에리카 캠퍼스</span>
              </button>
              <button
                type="button"
                onClick={() => handleDirectionSwitch("toStation")}
                className={cn(
                  "inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition",
                  direction === "toStation"
                    ? "bg-white font-semibold text-ink-900 shadow-sm"
                    : "text-ink-500 hover:text-ink-900"
                )}
              >
                <span>에리카 캠퍼스</span>
                <ArrowRight className="h-3 w-3 opacity-60" />
                <span>역</span>
              </button>
            </div>
          </div>

          {/* 출발지 & 도착지 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="room-origin"
                className="flex items-center gap-1 text-xs font-semibold text-ink-700"
              >
                <MapPin className="h-3.5 w-3.5 text-ink-400" />
                <span>출발지</span>
              </label>
              <input
                id="room-origin"
                type="text"
                required
                maxLength={40}
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3 py-2 text-xs font-medium text-ink-900 outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {originPresets.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => setOrigin(item.name)}
                    className={cn(
                      "rounded-lg px-2 py-0.5 text-[10px] font-medium transition",
                      origin === item.name
                        ? "bg-ink-900 text-white"
                        : "bg-sand-100 text-ink-600 hover:bg-sand-200"
                    )}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="room-destination"
                className="flex items-center gap-1 text-xs font-semibold text-ink-700"
              >
                <MapPin className="h-3.5 w-3.5 text-accent-amber" />
                <span>도착지</span>
              </label>
              <input
                id="room-destination"
                type="text"
                required
                maxLength={40}
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3 py-2 text-xs font-medium text-ink-900 outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {destinationPresets.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => setDestination(item.name)}
                    className={cn(
                      "rounded-lg px-2 py-0.5 text-[10px] font-medium transition",
                      destination === item.name
                        ? "bg-ink-900 text-white"
                        : "bg-sand-100 text-ink-600 hover:bg-sand-200"
                    )}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 출발 시각 (휠 다이얼 피커) */}
          <div>
            <span className="flex items-center gap-1 text-xs font-semibold text-ink-700">
              <Clock className="h-3.5 w-3.5 text-ink-400" />
              <span>출발 예정 시각</span>
              <span className="font-normal text-ink-400">
                · 휠을 돌리거나 빠른 선택을 눌러주세요
              </span>
            </span>
            <TimeWheelPicker
              value={departureTime}
              onChange={setDepartureTime}
              nowHHMM={nowKst}
            />
            {isPastDeparture && (
              <p className="mt-1.5 text-[11px] font-medium text-accent-amber">
                선택하신 시각은 이미 지났습니다. 현재 시각({nowKst}) 이후로 맞춰
                주세요.
              </p>
            )}
            {isTomorrowDeparture && (
              <p className="mt-1.5 text-[11px] font-medium text-accent-blue">
                자정 이후 시각이므로 내일(익일) 출발로 자동 예약됩니다.
              </p>
            )}
          </div>

          {/* 모집 정원 (2~4인) */}
          <div>
            <div>
              <span className="flex items-center gap-1 text-xs font-semibold text-ink-700">
                <Users className="h-3.5 w-3.5 text-ink-400" />
                <span>모집 정원 (방장 포함)</span>
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                {CAPACITY_OPTIONS.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => setMaxCapacity(cap)}
                    className={cn(
                      "whitespace-nowrap rounded-xl border py-2 text-xs font-semibold transition active:scale-[0.98]",
                      maxCapacity === cap
                        ? "border-ink-900 bg-ink-900 text-white shadow-sm"
                        : "border-sand-200 bg-sand-50 text-ink-700 hover:border-sand-300 hover:bg-white"
                    )}
                  >
                    {cap}인
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-ink-400">
                최대 인원이에요. 2명 이상 모이면 방장이 언제든 현재 인원으로
                모집을 마감하고 출발할 수 있어요.
              </p>
            </div>
          </div>

          {/* 예상 요금 실시간 미리보기 */}
          <div className="rounded-2xl border border-sand-200/80 bg-sand-50 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-500">예상 총 택시비</span>
              <div className="flex items-center gap-1.5">
                {[5000, 6000, 7500, 9000].map((fare) => (
                  <button
                    key={fare}
                    type="button"
                    onClick={() => setEstimatedFare(fare)}
                    className={cn(
                      "tnum whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-medium transition",
                      estimatedFare === fare
                        ? "bg-ink-900 text-white"
                        : "bg-white text-ink-600 hover:bg-sand-200/70"
                    )}
                  >
                    {(fare / 1000).toFixed(fare % 1000 === 0 ? 0 : 1)}천
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-sand-200/70 pt-2.5 text-xs">
              <span className="text-ink-600">
                1인 예상 분담금 ({maxCapacity}인 1/N)
              </span>
              <span className="tnum text-sm font-bold text-ink-900">
                {perPersonFare.toLocaleString("ko-KR")}원
              </span>
            </div>
            <p className="mt-1 text-[11px] text-ink-400">
              안심 선결제 예치금(120%): 1인{" "}
              <span className="tnum font-medium text-ink-600">
                {preDepositPerPerson.toLocaleString("ko-KR")}원
              </span>{" "}
              · 하차 후 차액 자동 환급
            </p>
          </div>

          {/* 정산 방식 사전 선택 */}
          <div>
            <label className="block text-xs font-semibold text-ink-700">
              정산 방식 (방장 사전 선택)
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSettlementMode("HOST_CARD_ESCROW")}
                className={cn(
                  "rounded-2xl border p-3 text-left transition",
                  settlementMode === "HOST_CARD_ESCROW"
                    ? "border-ink-900 bg-ink-900 text-white"
                    : "border-sand-300 bg-sand-50/70 text-ink-700 hover:bg-white"
                )}
              >
                <div className="text-xs font-bold">방장 본인카드 정산</div>
                <div
                  className={cn(
                    "mt-0.5 text-[10px]",
                    settlementMode === "HOST_CARD_ESCROW"
                      ? "text-sand-300"
                      : "text-ink-400"
                  )}
                >
                  방장 선결제 0원 · 계좌 자동정산
                </div>
              </button>
              <button
                type="button"
                onClick={() => setSettlementMode("VIRTUAL_CARD")}
                className={cn(
                  "rounded-2xl border p-3 text-left transition",
                  settlementMode === "VIRTUAL_CARD"
                    ? "border-ink-900 bg-ink-900 text-white"
                    : "border-sand-300 bg-sand-50/70 text-ink-700 hover:bg-white"
                )}
              >
                <div className="text-xs font-bold">1회용 가상카드 발급</div>
                <div
                  className={cn(
                    "mt-0.5 text-[10px]",
                    settlementMode === "VIRTUAL_CARD"
                      ? "text-sand-300"
                      : "text-ink-400"
                  )}
                >
                  전원 120% 예치 후 공용 카드 발급
                </div>
              </button>
            </div>
          </div>

          {/* 인상착의 / 합류 메모 */}
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="room-memo"
                className="text-xs font-semibold text-ink-700"
              >
                합류 위치 · 인상착의 메모
              </label>
              <span className="tnum text-[11px] text-ink-400">
                {memo.length} / 80
              </span>
            </div>
            <input
              id="room-memo"
              type="text"
              maxLength={80}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="예: 검은색 숏패딩 입고 2번 출구 에스컬레이터 앞입니다"
              className="mt-1.5 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs text-ink-900 outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
            />
          </div>

          {formError && (
            <p
              role="alert"
              className="rounded-xl bg-accent-amber/10 px-3.5 py-2.5 text-xs font-medium text-accent-amber"
            >
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 py-3.5 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {submitting ? "택시팟 개설 중..." : "택시팟 개설하고 대기실 입장"}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
