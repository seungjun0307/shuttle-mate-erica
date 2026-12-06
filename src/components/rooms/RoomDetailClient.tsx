"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CarTaxiFront,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Crown,
  ExternalLink,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Navigation,
  Radio,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  Vote,
  XCircle,
} from "lucide-react";
import {
  DEMO_PERSONAS,
  useUserSession,
} from "@/components/auth/UserSessionProvider";
import { MemberReportButtons } from "@/components/rooms/MemberReportButtons";
import { SettlementFlowCard } from "@/components/settlement/SettlementFlowCard";
import { BentoCard } from "@/components/ui/BentoCard";
import { MobileLiquidNav } from "@/components/ui/MobileLiquidNav";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState } from "@/components/ui/StateDisplay";
import { useToast } from "@/components/ui/ToastProvider";
import { useRoomDetailPolling } from "@/hooks/useRoomsPolling";
import {
  buildKakaoMapDestinationUrl,
  copyTextToClipboard,
  isMobileDevice,
  KAKAO_T_URL_SCHEME,
  resolveLandmark,
} from "@/lib/mobility";
import type { RoomDTO } from "@/lib/rooms/types";
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import { getKstClock } from "@/lib/shuttle";
import { cn } from "@/lib/cn";
import { isTomorrowInKst } from "@/lib/rooms/time";

interface RoomDetailClientProps {
  roomId: string;
}

const QUICK_MEMO_PRESETS = [
  "2번 출구 앞 도착했어요",
  "택시 승강장 줄 서있어요",
  "검은색 패딩 입고 있어요",
  "2분 뒤 도착합니다!",
] as const;

const DEMO_FILL_CANDIDATES = [
  ...DEMO_PERSONAS,
  {
    userId: "erica_geonyoung",
    nickname: "건영(기획)",
    email: "geonyoung@hanyang.ac.kr",
    trustScore: 41,
  },
  {
    userId: "erica_sero",
    nickname: "세로(디자인)",
    email: "sero@hanyang.ac.kr",
    trustScore: 43,
  },
] as const;

const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

export function RoomDetailClient({ roomId }: RoomDetailClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const { user } = useUserSession();
  const { room, setRoom, loading, error, notFound, refresh } =
    useRoomDetailPolling(roomId);

  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [fillingDemoSeats, setFillingDemoSeats] = useState(false);
  const [copiedDestination, setCopiedDestination] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [plateInput, setPlateInput] = useState("");
  const [savingPlate, setSavingPlate] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState<string | null>(null);
  const [noticeInput, setNoticeInput] = useState("");
  const [savingNotice, setSavingNotice] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [room?.messages.length]);

  useEffect(() => {
    if (room?.taxiPlate) {
      setPlateInput(room.taxiPlate);
    }
  }, [room?.taxiPlate]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-9 w-28 rounded-xl" />
          <Skeleton className="h-8 w-36 rounded-full" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <BentoCard padding="lg" className="lg:col-span-2">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="mt-3 h-9 w-72" />
            <Skeleton className="mt-4 h-16 w-full rounded-2xl" />
            <Skeleton className="mt-5 h-11 w-full rounded-2xl" />
          </BentoCard>
          <BentoCard padding="lg">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="mt-3 h-12 w-full rounded-2xl" />
            <Skeleton className="mt-2.5 h-11 w-full rounded-2xl" />
          </BentoCard>
        </div>
      </div>
    );
  }

  if (notFound || error || !room) {
    return (
      <BentoCard padding="lg" className="my-6">
        <ErrorState
          title={
            notFound
              ? "택시팟을 찾을 수 없어요"
              : "대기실 정보를 불러오지 못했어요"
          }
          description={
            error ??
            "방이 삭제되었거나 잘못된 경로입니다. 메인 화면에서 다른 동승 팟을 확인해 보세요."
          }
          actionLabel={notFound ? "메인으로 돌아가기" : "다시 시도하기"}
          onAction={() => (notFound ? router.push("/") : void refresh())}
        />
      </BentoCard>
    );
  }

  const isMember = room.members.some((m) => m.userId === user.userId);
  const isHost = room.hostId === user.userId;
  const remainingSeats = Math.max(0, room.maxCapacity - room.currentCount);
  const isMatched = room.status === "MATCHED";
  const isCompleted = room.status === "COMPLETED";
  const isCancelled = room.status === "CANCELLED";
  const settlementStage = room.settlement?.stage ?? "IDLE";
  const isLeaveLocked =
    isCompleted ||
    settlementStage === "HOST_ESCROW_READY" ||
    settlementStage === "VIRTUAL_CARD_ISSUED" ||
    settlementStage === "SETTLED";
  const majorityNeeded = Math.floor(room.members.length / 2) + 1;
  const cancelVotesCount = room.cancelVotes.length;
  const hasVotedCancel = room.cancelVotes.includes(user.userId);
  const tomorrowDeparture = isTomorrowInKst(room.scheduledDepartureAt);

  const scrollToSettlement = () => {
    document
      .getElementById("settlement-section")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const seatPercent = Math.min(
    100,
    Math.round((room.currentCount / room.maxCapacity) * 100)
  );
  const perPersonFare = Math.round(room.estimatedFare / room.maxCapacity);
  const preDepositPerPerson = Math.round(
    (room.estimatedFare * 1.2) / room.maxCapacity
  );
  const destLandmark = resolveLandmark(room.destination);
  const kakaoMapUrl = buildKakaoMapDestinationUrl(room.destination);

  const handleJoin = async () => {
    if (user.userId.startsWith("anon_") || /^erica_(\d+|guest)$/.test(user.userId)) {
      showToast("한양대 ERICA 학교 이메일 로그인 후 동승팟에 참여할 수 있습니다.", "warning");
      router.push("/login");
      return;
    }
    if (joining) return;
    setJoining(true);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/join`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            userId: user.userId,
            nickname: user.nickname,
            trustScore: user.trustScore,
          }),
        }
      );

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        matched?: boolean;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(payload?.message ?? "참여 신청에 실패했습니다.", "warning");
        void refresh();
        return;
      }

      setRoom(payload.room);
      showToast(
        payload.matched
          ? "정원이 모두 채워져 매칭이 완료되었습니다!"
          : "택시팟에 성공적으로 참여했습니다!",
        "success"
      );
    } catch {
      showToast("네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setJoining(false);
    }
  };

  const handleDemoFillSeats = async () => {
    if (fillingDemoSeats || !isHost || room.status !== "RECRUITING") return;
    const needed = Math.max(0, room.maxCapacity - room.currentCount);
    if (needed <= 0) return;

    const existingIds = new Set(room.members.map((m) => m.userId));
    const candidates = DEMO_FILL_CANDIDATES.filter(
      (p) => !existingIds.has(p.userId)
    ).slice(0, needed);

    if (candidates.length === 0) return;

    setFillingDemoSeats(true);
    const countBefore = room.currentCount;

    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/demo-fill`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            userId: user.userId,
            candidates: candidates.map((c) => ({
              userId: c.userId,
              nickname: c.nickname,
              trustScore: c.trustScore,
            })),
          }),
        }
      );

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(
          payload?.message ?? "시연용 동승자 합류 중 오류가 발생했습니다.",
          "warning"
        );
        void refresh();
        return;
      }

      const latestRoom = payload.room;
      const joinedCount = Math.max(0, latestRoom.currentCount - countBefore);
      setRoom(latestRoom);

      if (joinedCount > 0) {
        showToast(
          latestRoom.status === "MATCHED"
            ? `시연용 학우 ${joinedCount}명이 합류해 정원이 채워졌습니다! 이제 120% 선결제를 진행해 보세요.`
            : `시연용 학우 ${joinedCount}명이 합류했습니다.`,
          "success"
        );
      }
    } catch {
      showToast("시연용 동승자 채우기 중 네트워크 오류가 발생했습니다.", "warning");
      void refresh();
    } finally {
      setFillingDemoSeats(false);
    }
  };

  const handleLeave = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/leave`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ userId: user.userId }),
        }
      );

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        promotedHostId?: string | null;
        cancelled?: boolean;
        refundedCount?: number;
        refundedAmount?: number;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(payload?.message ?? "퇴장 처리에 실패했습니다.", "warning");
        return;
      }

      setRoom(payload.room);
      const refundSuffix =
        payload.refundedCount && payload.refundedCount > 0
          ? ` (기존 예치금 ${payload.refundedCount}건 · ${(payload.refundedAmount ?? 0).toLocaleString("ko-KR")}원 100% 자동 환불)`
          : "";
      if (payload.cancelled) {
        showToast(
          `마지막 인원이 퇴장하여 택시팟이 자동 종료되었습니다.${refundSuffix}`
        );
        router.push("/");
        return;
      }
      if (payload.promotedHostId) {
        showToast(
          `퇴장 완료 · 다음 입장자에게 방장 권한이 자동 위임되었습니다.${refundSuffix}`
        );
      } else {
        showToast(`택시팟에서 퇴장했습니다.${refundSuffix}`);
      }
    } catch {
      showToast("네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setLeaving(false);
    }
  };

  const handleLifecycleAction = async (
    action: "disband_room" | "toggle_cancel_vote"
  ) => {
    if (lifecycleBusy) return;
    setLifecycleBusy(action);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/settlement`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ action, userId: user.userId }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(payload?.message ?? "요청 처리에 실패했습니다.", "warning");
        return;
      }

      setRoom(payload.room);
      if (action === "disband_room") {
        showToast(
          payload.room.cancelledReason ?? "택시팟이 해산되었습니다.",
          "success"
        );
        router.push("/");
      } else if (payload.room.status === "CANCELLED") {
        showToast(
          payload.room.cancelledReason ??
            "합의 취소로 택시팟이 해산되고 100% 자동 환불되었습니다.",
          "success"
        );
      } else {
        const voted = payload.room.cancelVotes.includes(user.userId);
        const nextNeed = Math.floor(payload.room.members.length / 2) + 1;
        showToast(
          voted
            ? `합의 취소를 요청했습니다. (${payload.room.cancelVotes.length}/${nextNeed}명)`
            : "합의 취소 요청을 철회했습니다."
        );
      }
    } catch {
      showToast("네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setLifecycleBusy(null);
    }
  };

  const handleCopyAndLaunchKakaoT = async () => {
    const copied = await copyTextToClipboard(destLandmark.address);
    setCopiedDestination(true);
    setTimeout(() => setCopiedDestination(false), 2600);

    if (isMobileDevice()) {
      showToast(
        copied
          ? "목적지가 복사되었습니다! 카카오 T 앱을 실행합니다."
          : "카카오 T 앱을 실행합니다.",
        "success"
      );
      window.location.href = KAKAO_T_URL_SCHEME;
      window.setTimeout(() => {
        if (document.visibilityState === "visible") {
          showToast(
            "카카오 T 앱이 열리지 않았다면 아래 [카카오맵 길찾기] 또는 복사된 목적지를 이용해 주세요.",
            "warning"
          );
        }
      }, 1500);
      return;
    }

    showToast(
      copied
        ? `목적지 복사 완료(${destLandmark.name}) · 모바일 기기에서는 카카오 T 앱이 즉시 실행됩니다.`
        : "목적지 복사에 실패했습니다. 직접 주소를 확인해 주세요.",
      copied ? "success" : "warning"
    );
  };

  const handleShareInviteLink = async () => {
    const copied = await copyTextToClipboard(window.location.href);
    showToast(
      copied
        ? "대기실 초대 링크가 복사되었습니다! 다른 탭이나 학우에게 공유해 보세요."
        : "링크 복사에 실패했습니다.",
      copied ? "success" : "warning"
    );
  };

  const submitChatMessage = async (contentText: string) => {
    const trimmed = contentText.trim();
    if (!trimmed || sendingChat) return;
    setSendingChat(true);

    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/messages`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            userId: user.userId,
            nickname: user.nickname,
            content: trimmed,
          }),
        }
      );

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(payload?.message ?? "메모 전송에 실패했습니다.", "warning");
        return;
      }

      setRoom(payload.room);
      setChatInput("");
    } catch {
      showToast("메모 전송 중 네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setSendingChat(false);
    }
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitChatMessage(chatInput);
  };

  const handleSavePlate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = plateInput.trim();
    if (!trimmed || savingPlate) return;
    setSavingPlate(true);

    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            userId: user.userId,
            taxiPlate: trimmed,
          }),
        }
      );

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        trustBonusApplied?: boolean;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(payload?.message ?? "차량번호 등록에 실패했습니다.", "warning");
        return;
      }

      setRoom(payload.room);
      showToast(
        payload.trustBonusApplied
          ? "택시 번호판 등록 완료! 방장 신뢰점수 +1점이 반영되었습니다."
          : "택시 번호판 정보를 업데이트했습니다.",
        "success"
      );
    } catch {
      showToast("차량번호 저장 중 오류가 발생했습니다.", "warning");
    } finally {
      setSavingPlate(false);
    }
  };

  const handleSaveNotice = async (e: FormEvent) => {
    e.preventDefault();
    if (savingNotice) return;
    setSavingNotice(true);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            userId: user.userId,
            pinnedNotice: noticeInput.trim(),
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        message?: string;
      } | null;
      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(payload?.message ?? "공지 저장에 실패했습니다.", "warning");
        return;
      }
      setRoom(payload.room);
      setNoticeInput("");
      showToast(
        payload.room.pinnedNotice
          ? "고정 공지를 등록했습니다."
          : "고정 공지를 해제했습니다.",
        "success"
      );
    } catch {
      showToast("공지 저장 중 네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setSavingNotice(false);
    }
  };

  return (
    <div className="flex-1 space-y-4 pb-24 sm:space-y-5 md:pb-0">
      {/* 상단 내비게이션 & 동기화 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-xl border border-sand-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-bento transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>대시보드로 돌아가기</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
            <Radio className="h-3 w-3" />
            3초 실시간 동기화
          </span>
          <button
            type="button"
            onClick={handleShareInviteLink}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sand-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 shadow-bento transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98]"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>초대 링크 복사</span>
          </button>
        </div>
      </div>

      {/* 상단 2분할: 노선·정원 히어로 카드 + 카카오 T/카카오맵 호출 카드 */}
      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-3">
        {/* Hero Route & Join Card */}
        <BentoCard padding="lg" className="flex flex-col justify-between lg:col-span-2">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11px] font-semibold",
                    isCancelled
                      ? "bg-sand-200 text-ink-600"
                      : isCompleted
                        ? "bg-emerald-600 text-white"
                        : isMatched
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-800"
                  )}
                >
                  {isCancelled
                    ? "종료된 팟"
                    : isCompleted
                      ? "운행 · 정산 완료"
                      : isMatched
                        ? "매칭 완료"
                        : `모집 중 · ${remainingSeats}자리 남음`}
                </span>
                <span className="tnum inline-flex items-center gap-1 rounded-full bg-sand-100 px-2.5 py-1 text-[11px] font-semibold text-ink-700">
                  <Clock className="h-3 w-3 text-ink-400" />
                  {tomorrowDeparture ? `내일 ${room.departureTime}` : room.departureTime} 출발
                </span>
                {room.boardingConfirmedAt && !isCancelled && !isCompleted && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    탑승 확인됨
                  </span>
                )}
              </div>

              <span className="tnum text-xs font-bold text-ink-900">
                {room.currentCount} / {room.maxCapacity} 명
              </span>
            </div>

            <h2 className="mt-4 flex flex-wrap items-center gap-2 text-xl font-bold tracking-ko-tight text-ink-900 sm:text-2xl">
              <span>{room.origin}</span>
              <ArrowRight className="h-5 w-5 text-ink-400" />
              <span>{room.destination}</span>
            </h2>

            <p className="mt-2 rounded-2xl border border-sand-200/80 bg-sand-50 px-4 py-3 text-xs leading-relaxed text-ink-700">
              <strong className="font-semibold text-ink-900">합류 메모:</strong>{" "}
              {room.memo}
            </p>

            {/* 정원 진행률 바 */}
            <div className="mt-4">
              <div className="h-2 w-full overflow-hidden rounded-full bg-sand-200/80">
                <div
                  className={cn(
                    "h-full rounded-full transition-all duration-500",
                    isMatched ? "bg-emerald-500" : "bg-ink-900"
                  )}
                  style={{ width: `${seatPercent}%` }}
                />
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-xl bg-sand-50 px-3 py-2">
                  <span className="text-[11px] text-ink-400">예상 총 운임</span>
                  <p className="tnum font-semibold text-ink-900">
                    {room.estimatedFare.toLocaleString("ko-KR")}원
                  </p>
                </div>
                <div className="rounded-xl bg-sand-50 px-3 py-2">
                  <span className="text-[11px] text-ink-400">
                    1인 1/N 예상액
                  </span>
                  <p className="tnum font-bold text-ink-900">
                    {perPersonFare.toLocaleString("ko-KR")}원
                  </p>
                </div>
                <div className="col-span-2 rounded-xl bg-sand-50 px-3 py-2 sm:col-span-1">
                  <span className="text-[11px] text-ink-400">
                    120% 안심 예치
                  </span>
                  <p className="tnum font-semibold text-accent-blue">
                    {preDepositPerPerson.toLocaleString("ko-KR")}원
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 참여 / 퇴장 / 5턴 결제 연결 액션 */}
          <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-sand-100 pt-4">
            {!isMember && !isCancelled && (
              <button
                type="button"
                disabled={joining || isMatched}
                onClick={handleJoin}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3.5 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-sand-300 disabled:text-ink-500"
              >
                {joining ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserPlus className="h-4 w-4" />
                )}
                <span>
                  {isMatched
                    ? "정원이 마감된 택시팟입니다"
                    : joining
                      ? "원자적 좌석 배정 중..."
                      : `지금 이 팟 참여하기 (${remainingSeats}자리 남음)`}
                </span>
              </button>
            )}

            {isMember && !isCancelled && (
              <>
                <button
                  type="button"
                  onClick={scrollToSettlement}
                  className={cn(
                    "inline-flex flex-1 items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-xs font-semibold shadow-sm transition active:scale-[0.98]",
                    isMatched || isCompleted || settlementStage !== "IDLE"
                      ? "bg-emerald-600 text-white hover:bg-emerald-700"
                      : "bg-ink-900 text-white hover:bg-ink-700"
                  )}
                >
                  <CreditCard className="h-4 w-4" />
                  <span>
                    {room.status === "RECRUITING"
                      ? isHost && room.members.length >= 2
                        ? `현재 ${room.members.length}명으로 모집 마감 · 정산 시작`
                        : "모집 마감 후 120% 안심 정산 시작"
                      : settlementStage === "SETTLED"
                        ? "정산 영수증 · 동승자 매너 평가하기"
                        : settlementStage === "HOST_ESCROW_READY"
                          ? "본인카드 결제 · 영수증 OCR 정산하기"
                          : settlementStage === "VIRTUAL_CARD_ISSUED"
                            ? "1회용 가상카드 · 영수증 OCR 정산하기"
                            : "안심 120% 에스크로 정산 진행"}
                  </span>
                </button>

                {!isCompleted &&
                  (isLeaveLocked ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {isHost ? (
                        <button
                          type="button"
                          disabled={Boolean(lifecycleBusy)}
                          onClick={() => void handleLifecycleAction("disband_room")}
                          className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-accent-amber/50 bg-accent-amber/5 px-4 py-3.5 text-xs font-semibold text-accent-amber transition hover:bg-accent-amber/10 active:scale-[0.98] disabled:opacity-50"
                        >
                          {lifecycleBusy === "disband_room" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          <span>운행 취소 · 방 해산</span>
                        </button>
                      ) : !room.boardingConfirmedAt ? (
                        <button
                          type="button"
                          disabled={Boolean(lifecycleBusy)}
                          onClick={() =>
                            void handleLifecycleAction("toggle_cancel_vote")
                          }
                          className={cn(
                            "inline-flex items-center justify-center gap-1.5 rounded-2xl border px-4 py-3.5 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50",
                            hasVotedCancel
                              ? "border-accent-amber bg-accent-amber/10 text-accent-amber"
                              : "border-sand-300 bg-white text-ink-700 hover:border-accent-amber/50 hover:text-accent-amber"
                          )}
                        >
                          {lifecycleBusy === "toggle_cancel_vote" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Vote className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {hasVotedCancel
                              ? `취소 동의 중 (${cancelVotesCount}/${majorityNeeded})`
                              : `합의 취소 (${cancelVotesCount}/${majorityNeeded})`}
                          </span>
                        </button>
                      ) : (
                        <span
                          title="방장이 택시 탑승 확인을 완료해 정산 대기 중입니다. 정산 기한 내 미제출 시 100% 자동 환불됩니다."
                          className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-sand-200 bg-sand-50 px-4 py-3.5 text-xs font-semibold text-ink-500"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          <span>탑승 완료 · 정산 대기</span>
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {!room.boardingConfirmedAt && isMatched && (
                        <button
                          type="button"
                          disabled={Boolean(lifecycleBusy)}
                          onClick={() =>
                            void handleLifecycleAction("toggle_cancel_vote")
                          }
                          className={cn(
                            "inline-flex items-center justify-center gap-1.5 rounded-2xl border px-3.5 py-3.5 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50",
                            hasVotedCancel
                              ? "border-accent-amber bg-accent-amber/10 text-accent-amber"
                              : "border-sand-300 bg-white text-ink-700 hover:border-accent-amber/50 hover:text-accent-amber"
                          )}
                        >
                          {lifecycleBusy === "toggle_cancel_vote" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Vote className="h-3.5 w-3.5" />
                          )}
                          <span>
                            합의 취소 ({cancelVotesCount}/{majorityNeeded})
                          </span>
                        </button>
                      )}
                      {isHost && (
                        <button
                          type="button"
                          disabled={Boolean(lifecycleBusy)}
                          onClick={() => void handleLifecycleAction("disband_room")}
                          className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-accent-amber/40 bg-white px-3.5 py-3.5 text-xs font-semibold text-accent-amber transition hover:bg-accent-amber/5 active:scale-[0.98] disabled:opacity-50"
                        >
                          {lifecycleBusy === "disband_room" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          <span>방 해산</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={leaving}
                        onClick={handleLeave}
                        className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-sand-300 bg-white px-4 py-3.5 text-xs font-semibold text-ink-700 transition hover:border-accent-amber/50 hover:bg-accent-amber/5 hover:text-accent-amber active:scale-[0.98] disabled:opacity-50"
                      >
                        {leaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <LogOut className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {isHost ? "방장 퇴장(권한 위임)" : "팟 나가기"}
                        </span>
                      </button>
                    </div>
                  ))}
              </>
            )}

            {isCancelled && (
              <div className="flex w-full flex-col gap-3 rounded-2xl border border-sand-300 bg-sand-50 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-bold text-ink-900">
                      종료 · 해산된 택시팟입니다
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-600">
                      {room.cancelledReason ??
                        "운행이 취소되었으며 보관 중이던 예치금은 100% 환불되었습니다."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push("/")}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-ink-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-ink-700"
                  >
                    <span>새 택시팟 찾으러 가기</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {isMember &&
                  room.members.filter((m) => m.userId !== user.userId).length >
                    0 && (
                    <div className="border-t border-sand-200/80 pt-3">
                      <p className="mb-2 text-[11px] font-semibold text-ink-600">
                        미탑승·연락 두절 등 이용 문제가 있었다면 동승자를 신고할 수 있습니다
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {room.members
                          .filter((m) => m.userId !== user.userId)
                          .map((companion) => (
                            <div
                              key={companion.userId}
                              className="rounded-xl border border-sand-200 bg-white px-3 py-2"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-ink-900">
                                  {companion.nickname}
                                  {companion.role === "HOST" ? " (방장)" : ""}
                                </span>
                                <span className="tnum text-[11px] text-ink-500">
                                  신뢰 {companion.trustScore}점
                                </span>
                              </div>
                              <MemberReportButtons
                                roomId={room.id}
                                currentUserId={user.userId}
                                targetUserId={companion.userId}
                                targetNickname={companion.nickname}
                                reports={room.reports ?? []}
                                onRoomUpdated={setRoom}
                                compact
                              />
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
              </div>
            )}
          </div>
        </BentoCard>

        {/* 카카오 T / 카카오맵 실행 & 차량번호판 카드 */}
        <BentoCard padding="lg" className="flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sand-100 text-ink-900">
                <Navigation className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold tracking-ko-tight text-ink-900">
                  택시 바로 호출
                </h3>
                <p className="text-[11px] text-ink-500">
                  불필요한 경유 없이 원클릭 실행
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-sand-200/80 bg-sand-50 p-3 text-xs">
              <div className="flex items-center gap-1 text-[11px] font-medium text-ink-400">
                <MapPin className="h-3 w-3 text-accent-amber" />
                <span>자동 복사 목적지</span>
              </div>
              <p className="mt-1 font-semibold text-ink-900">
                {destLandmark.name}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-ink-500">
                {destLandmark.address}
              </p>
            </div>

            <div className="mt-3.5 space-y-2">
              <button
                type="button"
                onClick={handleCopyAndLaunchKakaoT}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 px-4 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98]"
              >
                {copiedDestination ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                <span>
                  {copiedDestination
                    ? "목적지 복사 완료 · 카카오 T 실행"
                    : "목적지 자동 복사 + 카카오 T 실행"}
                </span>
              </button>

              <a
                href={kakaoMapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-sand-300 bg-white px-4 py-2.5 text-xs font-semibold text-ink-700 transition hover:bg-sand-50 active:scale-[0.98]"
              >
                <span>카카오맵 길찾기 바로 열기</span>
                <ExternalLink className="h-3.5 w-3.5 text-ink-400" />
              </a>
            </div>
          </div>

          {/* 선택적 택시 번호판 공유 (방장 등록 시 신뢰점수 +1) */}
          <div className="mt-4 border-t border-sand-100 pt-4">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-ink-700">
                <CarTaxiFront className="h-3.5 w-3.5 text-ink-400" />
                탑승 택시 번호판
              </span>
              <span className="text-ink-400">선택 · 신뢰 +1점</span>
            </div>

            {room.taxiPlate ? (
              <div className="mt-2 flex items-center justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-xs">
                <span className="font-bold tracking-wide text-emerald-900">
                  {room.taxiPlate}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                  <ShieldCheck className="h-3 w-3" />
                  안심 공유됨
                </span>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-ink-400">
                배차 완료 후 방장이 번호판을 등록하면 동승자 화면에 안전하게 표시됩니다.
              </p>
            )}

            {isHost && !isCancelled && (
              <form onSubmit={handleSavePlate} className="mt-2.5 flex gap-1.5">
                <input
                  type="text"
                  maxLength={16}
                  value={plateInput}
                  onChange={(e) => setPlateInput(e.target.value)}
                  placeholder="예: 경기 31바 1234"
                  className="min-w-0 flex-1 rounded-xl border border-sand-300 bg-sand-50/80 px-3 py-1.5 text-xs text-ink-900 outline-none focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
                />
                <button
                  type="submit"
                  disabled={savingPlate || plateInput.trim().length < 4}
                  className="shrink-0 rounded-xl bg-ink-900 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-ink-700 disabled:opacity-40"
                >
                  {savingPlate ? "저장 중" : room.taxiPlate ? "수정" : "등록"}
                </button>
              </form>
            )}
          </div>
        </BentoCard>
      </div>

      {/* 5단계 안심 120% 선결제 · 1회용 가상카드 · 영수증 OCR 자동 환급 섹션 */}
      {!isCancelled && (
        <SettlementFlowCard
          room={room}
          currentUserId={user.userId}
          isMember={isMember}
          isHost={isHost}
          onRoomUpdated={setRoom}
        />
      )}

      {/* 하단 2분할: 참여자 목록(아이디/신뢰점수) + 실시간 메모 채팅 */}
      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-3">
        {/* Members List */}
        <BentoCard padding="lg" className="lg:col-span-1">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-bold tracking-ko-tight text-ink-900">
              <Users className="h-4 w-4 text-ink-500" />
              <span>동승 참여자</span>
            </h3>
            <span className="tnum text-xs font-semibold text-ink-500">
              {room.currentCount} / {room.maxCapacity}명
            </span>
          </div>

          <div className="space-y-2.5">
            {room.members.map((member) => {
              const isMe = member.userId === user.userId;
              const isMemberHost = member.role === "HOST";

              return (
                <div
                  key={member.userId}
                  className={cn(
                    "flex items-center justify-between rounded-2xl border px-3.5 py-3 transition",
                    isMe
                      ? "border-ink-900/20 bg-sand-50"
                      : "border-sand-200/80 bg-white"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                        isMemberHost
                          ? "bg-ink-900 text-white"
                          : "bg-sand-200 text-ink-700"
                      )}
                    >
                      {isMemberHost ? (
                        <Crown className="h-3.5 w-3.5" />
                      ) : (
                        member.nickname.slice(0, 1)
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-xs font-semibold text-ink-900">
                          {member.nickname}
                        </span>
                        {isMe && (
                          <span className="rounded bg-ink-900 px-1 py-0.5 text-[9px] font-semibold text-white">
                            나
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-400">
                        <BadgeCheck className="h-3 w-3 text-accent-blue" />
                        <span>{isMemberHost ? "방장" : "동승자"}</span>
                        <span>·</span>
                        <span className="tnum">
                          {getKstClock(new Date(member.joinedAt)).formattedTime}{" "}
                          입장
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <span className="tnum inline-flex items-center rounded-lg bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                      신뢰 {member.trustScore}점
                    </span>
                  </div>
                </div>
              );
            })}

            {Array.from({ length: remainingSeats }).map((_, idx) => (
              <div
                key={`empty-seat-${idx}`}
                className="flex items-center justify-between rounded-2xl border border-dashed border-sand-300 bg-sand-50/50 px-3.5 py-3 text-xs text-ink-400"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-dashed border-sand-400 bg-white text-xs font-bold">
                    +
                  </span>
                  <span>동승 학우 대기 중</span>
                </div>
                <span className="text-[11px]">빈 자리</span>
              </div>
            ))}

            {IS_DEMO_MODE &&
              isHost &&
              room.status === "RECRUITING" &&
              remainingSeats > 0 && (
                <button
                  type="button"
                  disabled={fillingDemoSeats}
                  onClick={handleDemoFillSeats}
                  className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-accent-blue/30 bg-accent-blue/5 px-3.5 py-2.5 text-xs font-semibold text-accent-blue transition hover:bg-accent-blue/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {fillingDemoSeats ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {fillingDemoSeats
                      ? "시연용 동승자 합류 중..."
                      : `시연 도우미 · 빈 자리 ${remainingSeats}명 자동 채우기`}
                  </span>
                </button>
              )}
          </div>
        </BentoCard>

        {/* Live Memo Chat */}
        <BentoCard
          padding="lg"
          className="flex flex-col justify-between lg:col-span-2"
        >
          <div>
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-bold tracking-ko-tight text-ink-900">
                  <MessageSquare className="h-4 w-4 text-ink-500" />
                  <span>간단 메모 · 인상착의 공유</span>
                </h3>
                <p className="mt-0.5 text-[11px] text-ink-500">
                  휴대전화·계좌번호 패턴은 자동 마스킹되며 위치·인상착의만 공유합니다.
                </p>
              </div>
              <span className="tnum text-[11px] text-ink-400">
                {room.messages.length}건
              </span>
            </div>

            {/* 방장 고정 공지 배너 */}
            {room.pinnedNotice && (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-accent-blue/30 bg-accent-blue/5 px-3.5 py-2.5 text-xs text-ink-900">
                <div className="min-w-0">
                  <span className="mr-1.5 rounded-md bg-accent-blue px-1.5 py-0.5 text-[10px] font-bold text-white">
                    방장 공지
                  </span>
                  <span className="font-medium">{room.pinnedNotice}</span>
                </div>
              </div>
            )}

            {isHost && !isCancelled && !isCompleted && (
              <form onSubmit={handleSaveNotice} className="mb-3 flex gap-1.5">
                <input
                  type="text"
                  maxLength={80}
                  value={noticeInput}
                  onChange={(e) => setNoticeInput(e.target.value)}
                  placeholder="상단 고정 공지 입력 (예: 2번 출구 앞 올리브영으로 집합!)"
                  className="min-w-0 flex-1 rounded-xl border border-sand-200 bg-sand-50/80 px-3 py-1.5 text-[11px] text-ink-900 outline-none focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
                />
                <button
                  type="submit"
                  disabled={savingNotice}
                  className="shrink-0 rounded-xl border border-sand-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink-700 transition hover:bg-sand-100 disabled:opacity-50"
                >
                  {savingNotice
                    ? "저장"
                    : noticeInput.trim()
                      ? "공지 고정"
                      : room.pinnedNotice
                        ? "공지 해제"
                        : "공지 고정"}
                </button>
              </form>
            )}

            {/* 메시지 리스트 */}
            <div className="h-64 space-y-2.5 overflow-y-auto rounded-2xl border border-sand-200/80 bg-sand-50/70 p-4">
              {room.messages.length === 0 ? (
                <EmptyState
                  className="h-full border-none bg-transparent py-6"
                  title="아직 올라온 메모가 없어요"
                  description={
                    isMember
                      ? "아래 빠른 문구를 눌러 현재 위치나 옷차림을 공유해 보세요."
                      : "택시팟에 참여하면 동승자들과 간단 메모를 주고받을 수 있어요."
                  }
                />
              ) : (
                room.messages.map((msg) => {
                  if (msg.userId === "system") {
                    return (
                      <div key={msg.id} className="flex justify-center py-0.5">
                        <span className="rounded-full border border-sand-200 bg-white/90 px-3 py-1 text-center text-[11px] font-medium text-ink-600 shadow-xs dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200">
                          {msg.content}
                        </span>
                      </div>
                    );
                  }
                  const isMine = msg.userId === user.userId;
                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        "flex flex-col",
                        isMine ? "items-end" : "items-start"
                      )}
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[10px] text-ink-400">
                        <span className="font-semibold text-ink-600">
                          {msg.nickname}
                        </span>
                        <span className="tnum">
                          {getKstClock(new Date(msg.createdAt)).formattedTime}
                        </span>
                      </div>
                      <div
                        className={cn(
                          "max-w-[82%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-xs",
                          isMine
                            ? "rounded-tr-sm bg-stone-900 text-white dark:bg-stone-700 dark:text-stone-50"
                            : "rounded-tl-sm border border-sand-200 bg-white text-ink-900"
                        )}
                      >
                        {msg.content}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* 빠른 메모 칩 + 입력 폼 */}
          <div className="mt-3 space-y-2.5">
            {isMember && !isCancelled && (
              <div className="flex flex-wrap gap-1.5">
                {QUICK_MEMO_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={sendingChat}
                    onClick={() => void submitChatMessage(preset)}
                    className="rounded-full border border-sand-200 bg-sand-50 px-2.5 py-1 text-[11px] font-medium text-ink-700 transition hover:border-sand-300 hover:bg-white active:scale-[0.98] disabled:opacity-50"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleChatSubmit} className="flex gap-2">
              <input
                type="text"
                maxLength={120}
                disabled={!isMember || isCancelled || sendingChat}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={
                  isMember
                    ? "현재 위치나 옷차림을 입력하세요 (최대 120자)"
                    : "먼저 상단의 [참여하기]를 눌러야 메모를 작성할 수 있습니다"
                }
                className="min-w-0 flex-1 rounded-2xl border border-sand-300 bg-sand-50/80 px-4 py-2.5 text-xs text-ink-900 outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={
                  !isMember ||
                  isCancelled ||
                  sendingChat ||
                  chatInput.trim().length === 0
                }
                aria-label="메모 전송"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl bg-ink-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-ink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {sendingChat ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>전송</span>
              </button>
            </form>
          </div>
        </BentoCard>
      </div>

      <MobileLiquidNav
        activeTab="myroom"
        hasActiveMyRoom={isMember && !isCancelled && !isCompleted}
        onSelectTab={(tab) => {
          if (tab === "home") router.push("/");
          else if (tab === "pods") router.push("/?tab=pods");
          else if (tab === "history") router.push("/?tab=history");
          else if (typeof window !== "undefined") {
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        }}
      />
    </div>
  );
}
