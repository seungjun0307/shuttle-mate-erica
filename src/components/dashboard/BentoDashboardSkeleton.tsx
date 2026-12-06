"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Crown,
  History,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Sparkles,
  Users,
  Zap,
} from "lucide-react";
import { useUserSession } from "@/components/auth/UserSessionProvider";
import { Header } from "@/components/layout/Header";
import { CreateRoomModal } from "@/components/rooms/CreateRoomModal";
import { ShuttleCountdownCard } from "@/components/shuttle/ShuttleCountdownCard";
import { BentoCard } from "@/components/ui/BentoCard";
import {
  MobileLiquidNav,
  type MobileNavTab,
} from "@/components/ui/MobileLiquidNav";
import { RoomCardSkeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState } from "@/components/ui/StateDisplay";
import { useToast } from "@/components/ui/ToastProvider";
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import { useRoomsPolling } from "@/hooks/useRoomsPolling";
import {
  useShuttleCountdown,
  type SimulationPresetId,
} from "@/hooks/useShuttleCountdown";
import { isGuestUserId, type RoomDTO } from "@/lib/rooms/types";
import { getKstClock, type DayType, type RouteDirection } from "@/lib/shuttle";
import { cn } from "@/lib/cn";
import { isTomorrowInKst } from "@/lib/rooms/time";

const BASE_TAXI_FARE = 6000;
const SPLIT_OPTIONS = [2, 3, 4] as const;

type RoomDirectionFilter = "all" | RouteDirection;

export function BentoDashboardSkeleton() {
  const router = useRouter();
  const { showToast } = useToast();
  const { user } = useUserSession();
  const podsSectionRef = useRef<HTMLDivElement | null>(null);

  const [direction, setDirection] = useState<RouteDirection>("toCampus");
  const [roomFilter, setRoomFilter] = useState<RoomDirectionFilter>("all");
  const [presetId, setPresetId] = useState<SimulationPresetId>("live");
  const [dayTypeOverride, setDayTypeOverride] = useState<DayType | "auto">(
    "auto"
  );
  const [splitCount, setSplitCount] =
    useState<(typeof SPLIT_OPTIONS)[number]>(4);
  const [createOpen, setCreateOpen] = useState(false);
  const [quickMatching, setQuickMatching] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRooms, setHistoryRooms] = useState<RoomDTO[]>([]);
  const [mobileTab, setMobileTab] = useState<"home" | "pods" | "history">("home");

  const { mounted, snapshot, error: shuttleError, retry: retryShuttle } =
    useShuttleCountdown({
      direction,
      presetId,
      dayTypeOverride,
    });

  const {
    rooms,
    loading: roomsLoading,
    refreshing: roomsRefreshing,
    error: roomsError,
    refresh: refreshRooms,
  } = useRoomsPolling("all");

  const currentHourKst = mounted ? getKstClock(new Date()).hours : 12;
  const isNightSurcharge = currentHourKst >= 23 || currentHourKst < 4;
  const effectiveBaseFare = isNightSurcharge
    ? Math.round(BASE_TAXI_FARE * 1.2)
    : BASE_TAXI_FARE;
  const perPersonFare = Math.ceil(effectiveBaseFare / splitCount);
  const savedPercent = Math.round(((splitCount - 1) / splitCount) * 100);
  const activeMyRoom = rooms.find(
    (r) =>
      (r.status === "RECRUITING" || r.status === "MATCHED") &&
      r.members.some((m) => m.userId === user.userId)
  );
  const recruitingRooms = rooms.filter((r) => {
    if (r.status !== "RECRUITING" || r.currentCount >= r.maxCapacity) {
      return false;
    }
    if (roomFilter !== "all" && r.direction !== roomFilter) {
      return false;
    }
    return true;
  });

  const handleOpenCreateModal = () => {
    if (isGuestUserId(user.userId)) {
      showToast("한양대 ERICA 학교 이메일 로그인 후 동승팟을 만들 수 있습니다.", "warning");
      router.push("/login");
      return;
    }
    if (activeMyRoom) {
      showToast(
        `이미 참여 중인 동승팟(${activeMyRoom.origin} → ${activeMyRoom.destination})이 있습니다. 기존 동승팟에서 탈퇴한 후 이용해 주세요.`,
        "warning"
      );
      return;
    }
    setCreateOpen(true);
  };

  const handleDirectionChange = (nextDir: RouteDirection) => {
    setDirection(nextDir);
    showToast(
      nextDir === "toCampus"
        ? "등교 노선(한대앞역 → 셔틀콕)으로 전환했습니다."
        : "하교 노선(셔틀콕 → 한대앞역)으로 전환했습니다."
    );
  };

  const handleJumpToPods = () => {
    setRoomFilter(direction);
    setMobileTab("pods");
    podsSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    showToast("현재 선택한 노선의 모집 중인 택시팟만 필터링했습니다.");
  };

  const handleQuickMatch = async () => {
    if (isGuestUserId(user.userId)) {
      showToast("한양대 ERICA 학교 이메일 로그인 후 번개 매칭을 이용할 수 있습니다.", "warning");
      router.push("/login");
      return;
    }
    if (quickMatching) return;
    setQuickMatching(true);

    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch("/api/rooms/quick-match", {
        method: "POST",
        headers,
        body: JSON.stringify({
          direction,
          userId: user.userId,
          nickname: user.nickname,
          trustScore: user.trustScore,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        matched?: boolean;
        code?: string;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        if (payload?.code === "NO_AVAILABLE_ROOM") {
          showToast(
            "현재 방향에 빈 방이 없어 새 택시팟 만들기 창을 열었습니다.",
            "warning"
          );
          setCreateOpen(true);
          return;
        }
        showToast(
          payload?.message ?? "번개 매칭 처리 중 오류가 발생했습니다.",
          "warning"
        );
        return;
      }

      showToast(
        payload.matched
          ? "정원 충족 매칭 완료! 대기실로 바로 이동합니다."
          : `${payload.room.origin} → ${payload.room.destination} 팟에 탑승 신청 완료!`,
        "success"
      );
      router.push(`/rooms/${payload.room.id}`);
    } catch {
      showToast("네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.", "warning");
    } finally {
      setQuickMatching(false);
    }
  };

  const handleManualRefresh = async () => {
    await refreshRooms();
    showToast("실시간 동승 팟 목록을 갱신했습니다.", "success");
  };

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const response = await fetch(
        `/api/rooms?status=HISTORY&memberId=${encodeURIComponent(user.userId)}`,
        { cache: "no-store" }
      );
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        rooms?: RoomDTO[];
      } | null;
      if (response.ok && payload?.ok && Array.isArray(payload.rooms)) {
        setHistoryRooms(payload.rooms);
      }
    } catch {
      showToast("최근 이용 내역을 불러오지 못했습니다.", "warning");
    } finally {
      setHistoryLoading(false);
    }
  }, [showToast, user.userId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (tabParam === "pods") {
      setMobileTab("pods");
    } else if (tabParam === "history") {
      setMobileTab("history");
      void fetchHistory();
    }
  }, [fetchHistory]);

  const handleToggleHistory = async () => {
    const nextOpen = !historyOpen;
    setHistoryOpen(nextOpen);
    if (!nextOpen) return;
    await fetchHistory();
  };

  const handleMobileTabSelect = (tab: MobileNavTab) => {
    if (tab === "myroom") {
      if (activeMyRoom) {
        router.push(`/rooms/${activeMyRoom.id}`);
        return;
      }
      setMobileTab("pods");
      showToast(
        "현재 참여 중인 동승팟이 없어요. 모집 중인 팟에 참여하거나 새로 만들어 보세요!"
      );
      return;
    }
    setMobileTab(tab);
    if (tab === "history") {
      void fetchHistory();
    }
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  return (
    <>
      <Header
        servicePhase={snapshot?.phase ?? null}
        statusLabel={snapshot?.statusBadge}
      />

      <main className="grid flex-1 grid-cols-1 gap-4 pb-28 sm:gap-5 md:grid-cols-3 md:pb-0 lg:grid-cols-4">
        <div
          className={cn(
            "flex flex-col gap-4 md:contents",
            mobileTab !== "home" && "hidden md:contents"
          )}
        >
        {/* Bento Item 1: 실시간 셔틀 카운트다운 히어로 카드 (2열 차지) */}
        <ShuttleCountdownCard
          direction={direction}
          onDirectionChange={handleDirectionChange}
          presetId={presetId}
          onPresetChange={setPresetId}
          dayTypeOverride={dayTypeOverride}
          onDayTypeOverrideChange={setDayTypeOverride}
          mounted={mounted}
          snapshot={snapshot}
          error={shuttleError}
          onRetry={retryShuttle}
          onJumpToPods={handleJumpToPods}
        />

        {/* Bento Item 2: 번개 자동 매칭 카드 */}
        <BentoCard
          interactive
          className="flex flex-col justify-between md:col-span-1"
        >
          <div>
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-sand-100 text-ink-900">
              <Zap className="h-5 w-5" strokeWidth={2} />
            </div>
            <h2 className="text-[15px] font-semibold tracking-ko-tight text-ink-900">
              번개 자동 매칭
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-500">
              선택한 방향(
              {direction === "toCampus" ? "등교" : "하교"})에서 출발 시간이 가장
              임박한 빈자리에 즉시 탑승합니다.
            </p>
          </div>

          <button
            type="button"
            disabled={quickMatching}
            onClick={handleQuickMatch}
            className="group mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 px-4 py-3 text-xs font-semibold tracking-tight text-white shadow-sm transition-all duration-200 hover:bg-ink-700 active:scale-[0.98] disabled:opacity-60"
          >
            {quickMatching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            <span>{quickMatching ? "빈 방 매칭 중..." : "즉시 빈 방 찾기"}</span>
            {!quickMatching && (
              <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
            )}
          </button>
        </BentoCard>

        {/* Bento Item 3: 1인 분담 예상 요금 위젯 (줄바꿈 방지 교정 완료) */}
        <BentoCard
          interactive
          className="flex flex-col justify-between md:col-span-1"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="whitespace-nowrap text-xs font-medium text-ink-400">
                예상 1인 택시비
              </span>
              <div
                role="group"
                aria-label="탑승 인원 선택"
                className="inline-flex shrink-0 items-center rounded-lg bg-sand-100 p-0.5 text-[11px]"
              >
                {SPLIT_OPTIONS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setSplitCount(count)}
                    className={cn(
                      "whitespace-nowrap rounded-md px-2 py-0.5 font-medium transition-all",
                      splitCount === count
                        ? "bg-white text-ink-900 shadow-sm"
                        : "text-ink-500 hover:text-ink-900"
                    )}
                  >
                    {count}인
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 flex items-baseline gap-1">
              <span className="tnum text-3xl font-bold tracking-tight text-ink-900">
                {perPersonFare.toLocaleString("ko-KR")}
              </span>
              <span className="text-xs font-medium text-ink-500">원</span>
            </div>

            <div className="mt-3.5 rounded-2xl border border-sand-200/70 bg-sand-50 p-3 text-[11px] leading-relaxed text-ink-500">
              편도 약 {effectiveBaseFare.toLocaleString("ko-KR")}원 기준
              {isNightSurcharge ? " (안산시 심야 할증 +20%)" : ""}
              <br />
              <strong className="font-semibold text-ink-900">
                {splitCount}인 분담 시 {savedPercent}% 절약
              </strong>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between text-[11px] text-ink-400">
            <span className="truncate">
              {direction === "toCampus"
                ? "한대앞역 → 정문"
                : "셔틀콕 → 한대앞역"}
            </span>
            <span className="shrink-0 font-medium text-ink-500">미터기 1/N</span>
          </div>
        </BentoCard>

        </div>

        {/* Bento Item 4: 실시간 3초 Polling 모집 중인 택시팟 목록 */}
        <div
          ref={podsSectionRef}
          className={cn(
            "md:col-span-3 lg:col-span-4",
            mobileTab !== "pods" && "hidden md:block"
          )}
        >
          <BentoCard padding="lg">
            <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold tracking-ko-tight text-ink-900">
                    지금 모집 중인 팟
                  </h2>
                  <span className="tnum inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5 text-[11px] font-semibold text-ink-700">
                    <Users className="h-3 w-3" />
                    {recruitingRooms.length}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                    <Radio className="h-3 w-3" />
                    3초 실시간 동기화
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-ink-500">
                  카드를 클릭하면 대기실로 이동해 동승자 확인·메모·카카오 T 호출을 진행합니다.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* 방향 필터 */}
                <div
                  role="group"
                  aria-label="팟 노선 필터"
                  className="inline-flex items-center rounded-xl bg-sand-100 p-1 text-[11px] font-medium text-ink-500"
                >
                  {(
                    [
                      ["all", "전체"],
                      ["toCampus", "등교"],
                      ["toStation", "하교"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setRoomFilter(key)}
                      className={cn(
                        "whitespace-nowrap rounded-lg px-2.5 py-1 transition-all",
                        roomFilter === key
                          ? "bg-white font-semibold text-ink-900 shadow-sm"
                          : "hover:text-ink-900"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void handleToggleHistory()}
                  className={cn(
                    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition active:scale-[0.98]",
                    historyOpen
                      ? "border-ink-900 bg-ink-900 text-white"
                      : "border-sand-200 bg-white text-ink-700 hover:border-sand-300 hover:bg-sand-50"
                  )}
                >
                  <History className="h-3.5 w-3.5" />
                  <span>내 최근 이용 내역</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenCreateModal}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-ink-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-ink-700 active:scale-[0.98] md:hidden"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>새 팟 만들기</span>
                </button>

                <button
                  type="button"
                  onClick={handleManualRefresh}
                  disabled={roomsRefreshing}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-sand-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98] disabled:opacity-60"
                >
                  <RefreshCw
                    className={cn(
                      "h-3.5 w-3.5",
                      roomsRefreshing && "animate-spin"
                    )}
                  />
                  <span>새로고침</span>
                </button>
              </div>
            </div>

            {historyOpen && (
              <div className="mb-5 rounded-2xl border border-sand-200 bg-sand-50/80 p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-bold text-ink-900">
                    {user.nickname}님의 최근 이용 · 종료 내역 (7일간 영수증·매너 평가 재확인)
                  </span>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(false)}
                    className="text-[11px] font-medium text-ink-500 hover:text-ink-900"
                  >
                    닫기
                  </button>
                </div>
                {historyLoading ? (
                  <p className="text-xs text-ink-500">이용 내역을 불러오는 중...</p>
                ) : historyRooms.length === 0 ? (
                  <p className="text-xs text-ink-500">
                    아직 완료되거나 해산된 동승 내역이 없습니다.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {historyRooms.map((item) => (
                      <button
                        key={`hist-${item.id}`}
                        type="button"
                        onClick={() => router.push(`/rooms/${item.id}`)}
                        className="flex items-center justify-between rounded-xl border border-sand-200 bg-white px-3.5 py-2.5 text-left text-xs transition hover:border-ink-900/30 hover:shadow-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                                item.status === "COMPLETED"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-sand-200 text-ink-600"
                              )}
                            >
                              {item.status === "COMPLETED" ? "정산완료" : "종료"}
                            </span>
                            <span className="tnum text-[11px] font-semibold text-ink-500">
                              {item.departureTime}
                            </span>
                          </div>
                          <p className="mt-1 truncate font-semibold text-ink-900">
                            {item.origin} → {item.destination}
                          </p>
                        </div>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {roomsLoading && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                <RoomCardSkeleton />
                <RoomCardSkeleton />
                <RoomCardSkeleton />
              </div>
            )}

            {!roomsLoading && roomsError && (
              <ErrorState
                title="실시간 팟 목록을 불러오지 못했어요"
                description={roomsError}
                onAction={handleManualRefresh}
              />
            )}

            {!roomsLoading && !roomsError && activeMyRoom && (
              <div className="mb-4 rounded-2xl border border-ink-900/20 bg-sand-50/90 p-4 dark:border-stone-700 dark:bg-stone-800/60">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-ink-900 px-2 py-0.5 text-[10px] font-bold text-white">
                        내 참여 중인 동승팟
                      </span>
                      <span
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[10px] font-semibold",
                          activeMyRoom.status === "MATCHED"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        )}
                      >
                        {activeMyRoom.status === "MATCHED"
                          ? "매칭 완료"
                          : "모집 중"}
                      </span>
                      <span className="tnum text-xs font-semibold text-ink-600">
                        {activeMyRoom.departureTime} 출발 ·{" "}
                        {activeMyRoom.currentCount}/{activeMyRoom.maxCapacity}명
                      </span>
                    </div>
                    <p className="mt-1.5 truncate text-sm font-bold text-ink-900">
                      {activeMyRoom.origin} → {activeMyRoom.destination}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push(`/rooms/${activeMyRoom.id}`)}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-ink-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-ink-700 active:scale-[0.98]"
                  >
                    <span>내 방 바로가기</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {!roomsLoading && !roomsError && recruitingRooms.length === 0 && (
              <EmptyState
                title="현재 입장 가능한 모집 중인 택시팟이 없어요"
                description="지금 첫 번째 택시팟을 만들어 보세요. 1/N 동승으로 6,000원 택시비를 1,500원으로 줄일 수 있어요."
                actionLabel="첫 택시팟 만들기"
                onAction={handleOpenCreateModal}
              />
            )}

            {!roomsLoading && !roomsError && recruitingRooms.length > 0 && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {recruitingRooms.map((room) => {
                  const remainingSeats = Math.max(
                    0,
                    room.maxCapacity - room.currentCount
                  );
                  const isMatched =
                    room.status === "MATCHED" || remainingSeats === 0;
                  const isUrgent = !isMatched && remainingSeats === 1;
                  const isJoined = room.members.some(
                    (m) => m.userId === user.userId
                  );
                  const splitEstimate = Math.round(
                    room.estimatedFare / room.maxCapacity
                  );

                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => router.push(`/rooms/${room.id}`)}
                      className={cn(
                        "group flex flex-col justify-between rounded-2xl border p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-sand-300 hover:bg-white hover:shadow-bento active:scale-[0.99]",
                        isJoined
                          ? "border-ink-900/25 bg-white shadow-bento"
                          : isMatched
                            ? "border-sand-200/70 bg-sand-50/60 opacity-85 hover:opacity-100"
                            : "border-sand-200/90 bg-sand-50"
                      )}
                    >
                      <div className="w-full">
                        <div className="mb-2.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold",
                                isMatched
                                  ? "bg-emerald-100/90 text-emerald-800"
                                  : isUrgent
                                    ? "bg-amber-100/90 text-amber-800"
                                    : "bg-sand-200/90 text-ink-700"
                              )}
                            >
                              {isMatched
                                ? "매칭 완료"
                                : isUrgent
                                  ? "마감 임박 (1자리)"
                                  : "모집 중"}
                            </span>
                            {isJoined && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-ink-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                참여 중
                              </span>
                            )}
                          </div>
                          <span className="tnum whitespace-nowrap text-xs font-semibold text-ink-900">
                            {isTomorrowInKst(room.scheduledDepartureAt)
                              ? `내일 ${room.departureTime}`
                              : room.departureTime}{" "}
                            출발
                          </span>
                        </div>

                        <h3 className="flex items-center gap-1.5 text-sm font-semibold tracking-ko-tight text-ink-900 transition-colors group-hover:text-accent-blue">
                          <span className="truncate">{room.origin}</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                          <span className="truncate">{room.destination}</span>
                        </h3>

                        <p className="mt-1.5 line-clamp-1 text-xs text-ink-500">
                          방장: &ldquo;{room.memo}&rdquo;
                        </p>
                      </div>

                      <div className="mt-4 flex w-full items-center justify-between border-t border-sand-200/70 pt-3">
                        <div className="flex items-center -space-x-1.5">
                          {room.members.map((member, idx) => (
                            <span
                              key={`${room.id}-${member.userId}`}
                              title={`${member.nickname} (신뢰 ${member.trustScore}점)`}
                              className={cn(
                                "flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[10px] font-semibold",
                                idx === 0
                                  ? "bg-ink-900 text-white"
                                  : "bg-sand-300 text-ink-700"
                              )}
                            >
                              {idx === 0 ? (
                                <Crown className="h-3 w-3" />
                              ) : (
                                member.nickname.slice(0, 1)
                              )}
                            </span>
                          ))}

                          {Array.from({ length: remainingSeats }).map(
                            (_, idx) => (
                              <span
                                key={`${room.id}-empty-${idx}`}
                                className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-dashed border-sand-400 bg-white text-[10px] font-bold text-ink-400"
                              >
                                +
                              </span>
                            )
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="tnum text-[11px] text-ink-400">
                            1인 약 {splitEstimate.toLocaleString("ko-KR")}원
                          </span>
                          <span className="tnum text-xs font-semibold text-ink-900">
                            {room.currentCount} / {room.maxCapacity} 명
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </BentoCard>
        </div>

        {/* 모바일 전용: 최근 이용 내역 탭 */}
        {mobileTab === "history" && (
          <div className="md:hidden">
            <BentoCard padding="lg">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold tracking-ko-tight text-ink-900">
                    내 최근 이용 내역
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-500">
                    {user.nickname}님의 최근 7일간 정산·종료 내역입니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchHistory()}
                  disabled={historyLoading}
                  className="inline-flex items-center gap-1 rounded-xl border border-sand-200 bg-white px-2.5 py-1.5 text-xs font-medium text-ink-700"
                >
                  <RefreshCw
                    className={cn("h-3.5 w-3.5", historyLoading && "animate-spin")}
                  />
                  <span>새로고침</span>
                </button>
              </div>
              {historyLoading ? (
                <p className="py-8 text-center text-xs text-ink-500">
                  이용 내역을 불러오는 중...
                </p>
              ) : historyRooms.length === 0 ? (
                <EmptyState
                  title="아직 완료되거나 해산된 내역이 없어요"
                  description="동승을 완료하거나 종료된 방이 7일간 이곳에 기록됩니다."
                  actionLabel="모집 중인 팟 보기"
                  onAction={() => setMobileTab("pods")}
                />
              ) : (
                <div className="space-y-2.5">
                  {historyRooms.map((item) => (
                    <button
                      key={`m-hist-${item.id}`}
                      type="button"
                      onClick={() => router.push(`/rooms/${item.id}`)}
                      className="flex w-full items-center justify-between rounded-2xl border border-sand-200 bg-sand-50/70 px-4 py-3 text-left text-xs transition hover:border-ink-900/30"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                              item.status === "COMPLETED"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-sand-200 text-ink-600"
                            )}
                          >
                            {item.status === "COMPLETED" ? "정산완료" : "종료"}
                          </span>
                          <span className="tnum text-[11px] font-semibold text-ink-500">
                            {item.departureTime} 출발
                          </span>
                        </div>
                        <p className="mt-1 truncate font-semibold text-ink-900">
                          {item.origin} → {item.destination}
                        </p>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-ink-400" />
                    </button>
                  ))}
                </div>
              )}
            </BentoCard>
          </div>
        )}
      </main>

      {/* Bottom Floating CTA (PC/태블릿 전용 — 모바일은 하단 리퀴드 글래스 바 사용) */}
      <div className="pointer-events-none sticky bottom-5 z-20 mt-6 hidden justify-center md:flex">
        {activeMyRoom ? (
          <button
            type="button"
            onClick={() => router.push(`/rooms/${activeMyRoom.id}`)}
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-emerald-700 px-6 py-3.5 text-xs font-semibold text-white shadow-floating transition-all duration-200 hover:-translate-y-0.5 hover:bg-emerald-800 active:scale-[0.97]"
          >
            <CheckCircle2 className="h-4 w-4" strokeWidth={2.2} />
            <span>
              참여 중인 동승팟으로 이동 ({activeMyRoom.origin} →{" "}
              {activeMyRoom.destination})
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-ink-900 px-6 py-3.5 text-xs font-semibold text-white shadow-floating transition-all duration-200 hover:-translate-y-0.5 hover:bg-ink-700 active:scale-[0.97]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.4} />
            <span>내가 직접 택시팟 만들기</span>
            <Sparkles className="h-3.5 w-3.5 text-sand-300" />
          </button>
        )}
      </div>

      <MobileLiquidNav
        activeTab={mobileTab}
        recruitingCount={recruitingRooms.length}
        hasActiveMyRoom={Boolean(activeMyRoom)}
        onSelectTab={handleMobileTabSelect}
      />

      <CreateRoomModal
        open={createOpen}
        initialDirection={direction}
        onClose={() => setCreateOpen(false)}
        onCreated={(room) => router.push(`/rooms/${room.id}`)}
      />
    </>
  );
}
