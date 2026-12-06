"use client";

import { useState } from "react";
import {
  ArrowDownLeft,
  BellRing,
  Check,
  CheckCircle2,
  Crown,
  HeartHandshake,
  Landmark,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
} from "lucide-react";
import { MemberReportButtons } from "@/components/rooms/MemberReportButtons";
import { useToast } from "@/components/ui/ToastProvider";
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import type { ReviewTag, RoomDTO } from "@/lib/rooms/types";
import type { RoomSettlementDTO } from "@/lib/settlement";
import { getKstClock } from "@/lib/shuttle";
import { cn } from "@/lib/cn";

interface SettlementResultViewProps {
  room: RoomDTO;
  settlement: RoomSettlementDTO;
  currentUserId: string;
  isMember: boolean;
  isHost: boolean;
  resetting: boolean;
  onResetDemo: () => Promise<void>;
  onRoomUpdated: (room: RoomDTO) => void;
}

const REVIEW_TAG_OPTIONS: ReadonlyArray<{
  tag: ReviewTag;
  label: string;
}> = [
  { tag: "ON_TIME", label: "시간 약속 준수" },
  { tag: "KIND_RIDE", label: "친절한 동승" },
  { tag: "FAST_SETTLEMENT", label: "빠른 정산" },
];

const REVIEW_TAG_LABEL: Record<ReviewTag, string> = {
  ON_TIME: "시간 약속 준수",
  KIND_RIDE: "친절한 동승",
  FAST_SETTLEMENT: "빠른 정산",
};

export function SettlementResultView({
  room,
  settlement,
  currentUserId,
  isMember,
  isHost,
  resetting,
  onResetDemo,
  onRoomUpdated,
}: SettlementResultViewProps) {
  const { showToast } = useToast();
  const [submittingTargetId, setSubmittingTargetId] = useState<string | null>(
    null
  );

  const isHostEscrow = settlement.mode === "HOST_CARD_ESCROW";
  const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";
  const isOverflow = settlement.extraChargePerPerson > 0;
  const lockedCount =
    settlement.lockedMemberCount >= 2
      ? settlement.lockedMemberCount
      : Math.max(1, room.members.length);
  const passengerCount = Math.max(0, lockedCount - 1);
  const actualFare = settlement.actualFare ?? room.estimatedFare;
  const actualPerPerson =
    settlement.actualPerPerson ?? Math.floor(actualFare / lockedCount);
  const hostPayoutAmount =
    settlement.hostPayoutAmount ||
    (isHostEscrow ? actualPerPerson * passengerCount : 0);
  const hostNetShare =
    settlement.hostNetShare > 0
      ? settlement.hostNetShare
      : actualFare - actualPerPerson * passengerCount;
  const settledTime = settlement.settledAt
    ? getKstClock(new Date(settlement.settledAt)).formattedTime
    : getKstClock().formattedTime;

  const companions = room.members.filter((m) => m.userId !== currentUserId);
  const myReviewsMap = new Map(
    room.reviews
      .filter((r) => r.reviewerId === currentUserId)
      .map((r) => [r.targetUserId, r])
  );

  const handleSubmitReview = async (
    targetUserId: string,
    targetNickname: string,
    tag: ReviewTag
  ) => {
    if (submittingTargetId) return;
    setSubmittingTargetId(targetUserId);

    try {
      const headers = await buildAuthJsonHeaders(currentUserId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/reviews`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            reviewerId: currentUserId,
            targetUserId,
            tag,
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
          payload?.message ?? "매너 평가 등록 중 오류가 발생했습니다.",
          "warning"
        );
        return;
      }

      onRoomUpdated(payload.room);
      showToast(
        `${targetNickname}님에게 「${REVIEW_TAG_LABEL[tag]}」 칭찬(+1 신뢰점수)을 보냈습니다!`,
        "success"
      );
    } catch {
      showToast("매너 평가 전송 중 네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setSubmittingTargetId(null);
    }
  };

  return (
    <div className="space-y-4 animate-fade-up">
      {/* 히어로 정산 완료 배너 */}
      <div
        className={cn(
          "rounded-3xl border p-5 sm:p-6",
          isOverflow
            ? "border-amber-200 bg-amber-50/70"
            : "border-emerald-200/80 bg-emerald-50/70"
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl",
                isOverflow
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-700"
              )}
            >
              {isOverflow ? (
                <Sparkles className="h-5 w-5" />
              ) : (
                <CheckCircle2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    "inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold",
                    isOverflow
                      ? "bg-amber-200/80 text-amber-900"
                      : "bg-emerald-200/70 text-emerald-900"
                  )}
                >
                  {settlement.ocrScenarioLabel ?? "영수증 OCR 자동 정산 완료"}
                </span>
                <span className="inline-block rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-ink-600">
                  {isHostEscrow
                    ? "트랙 1 · 방장 계좌 자동정산"
                    : "트랙 2 · 1회용 가상카드"}
                </span>
              </div>

              <h4 className="mt-1.5 text-lg font-bold tracking-ko-tight text-ink-900">
                {isHostEscrow ? (
                  isOverflow ? (
                    <>
                      방장 계좌{" "}
                      <span className="tnum text-accent-blue">
                        +{hostPayoutAmount.toLocaleString("ko-KR")}원
                      </span>{" "}
                      입금 · 동승자 초과분{" "}
                      <span className="tnum text-amber-800">
                        +{settlement.extraChargePerPerson.toLocaleString("ko-KR")}원
                      </span>{" "}
                      후불 승인
                    </>
                  ) : (
                    <>
                      방장 계좌{" "}
                      <span className="tnum text-accent-blue">
                        +{hostPayoutAmount.toLocaleString("ko-KR")}원
                      </span>{" "}
                      입금 · 동승자{" "}
                      <span className="tnum text-emerald-700">
                        {settlement.refundPerPerson.toLocaleString("ko-KR")}원
                      </span>{" "}
                      자동 환급!
                    </>
                  )
                ) : isOverflow ? (
                  <>
                    120% 초과분 비상 예치 방어 · 1인{" "}
                    <span className="tnum text-amber-800">
                      +{settlement.extraChargePerPerson.toLocaleString("ko-KR")}원
                    </span>{" "}
                    자동 후불 승인
                  </>
                ) : (
                  <>
                    1인당{" "}
                    <span className="tnum text-emerald-700">
                      {settlement.refundPerPerson.toLocaleString("ko-KR")}원
                    </span>{" "}
                    자동 환급 완료!
                  </>
                )}
              </h4>
              <p className="mt-1 text-xs text-ink-600">
                {isHostEscrow
                  ? `동승자 ${passengerCount}명의 실요금 몫(${actualPerPerson.toLocaleString("ko-KR")}원 × ${passengerCount}명)이 방장 계좌로 자동 입금되었고, 남은 차액은 즉시 환급되었습니다.`
                  : `기존 120% 선결제(${settlement.preDepositPerPerson.toLocaleString("ko-KR")}원) 자동 취소 후 실요금 1/N(${actualPerPerson.toLocaleString("ko-KR")}원)으로 재결제가 완료되었습니다.`}
              </p>
            </div>
          </div>

          {isDemoMode && isHost && (
            <button
              type="button"
              disabled={resetting}
              onClick={() => void onResetDemo()}
              className="inline-flex items-center gap-1 rounded-xl border border-sand-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-ink-700 shadow-xs transition hover:bg-sand-50 active:scale-[0.98] disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              <span>시연 초기화</span>
            </button>
          )}
        </div>

        {/* 3열 정산 수치 비교 */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-2xl bg-white/90 px-4 py-3 dark:bg-stone-900/90">
            <span className="text-[11px] text-ink-400">
              {isHostEscrow
                ? `방장 계좌 자동 입금 (${passengerCount}명분)`
                : "STEP 1 · 최초 120% 선결제"}
            </span>
            {isHostEscrow ? (
              <>
                <p className="tnum mt-1 text-base font-bold text-accent-blue">
                  +{hostPayoutAmount.toLocaleString("ko-KR")}원
                </p>
                <span className="tnum block truncate text-[10px] font-medium text-ink-500">
                  {settlement.hostPayoutAccountMasked ??
                    "토스뱅크 1000-**-****42"}
                </span>
              </>
            ) : (
              <>
                <p className="tnum mt-1 text-sm font-semibold text-ink-500 line-through">
                  {settlement.preDepositPerPerson.toLocaleString("ko-KR")}원
                </p>
                <span className="text-[10px] font-medium text-ink-400">
                  매출 자동 취소 완료
                </span>
              </>
            )}
          </div>

          <div className="rounded-2xl bg-white/90 px-4 py-3 dark:bg-stone-900/90">
            <span className="text-[11px] text-ink-400">
              실측 미터기 1/N ({room.members.length}인 균등)
            </span>
            <p className="tnum mt-1 text-base font-bold text-ink-900">
              {actualPerPerson.toLocaleString("ko-KR")}원
            </p>
            <span className="tnum text-[10px] font-medium text-ink-500">
              총 실결제액 {actualFare.toLocaleString("ko-KR")}원 · 수수료 0원
            </span>
          </div>

          <div className="rounded-2xl bg-white/90 px-4 py-3 dark:bg-stone-900/90">
            <span className="text-[11px] text-ink-400">
              {isHostEscrow ? "동승자 1인 차액 정산" : "STEP 5 · 최종 차액 정산"}
            </span>
            <p
              className={cn(
                "tnum mt-1 text-base font-bold",
                isOverflow ? "text-amber-700" : "text-emerald-700"
              )}
            >
              {isOverflow
                ? `+${settlement.extraChargePerPerson.toLocaleString("ko-KR")}원 추가승인`
                : `+${settlement.refundPerPerson.toLocaleString("ko-KR")}원 환급`}
            </p>
            <span className="text-[10px] font-medium text-ink-500">
              {isHostEscrow
                ? "방장 선결제 0원 · 에스크로 자동 정산"
                : "방장 사비 부담 0원 · 1회용 카드 소멸"}
            </span>
          </div>
        </div>
      </div>

      {/* 모의 정산 알림 피드 + 참여자별 1/N 정산 내역 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 모의 계좌 알림 피드 */}
        <div className="rounded-2xl border border-sand-200/90 bg-sand-50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h5 className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
              <BellRing className="h-3.5 w-3.5 text-accent-blue" />
              <span>모의 에스크로 · 정산 처리 알림</span>
            </h5>
            <span className="tnum text-[10px] text-ink-400">
              KST {settledTime}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            {isHostEscrow ? (
              <>
                <div className="flex items-center justify-between rounded-xl border border-sand-200/70 bg-white px-3.5 py-2.5">
                  <div>
                    <p className="font-semibold text-ink-900">
                      방장 본인카드 택시 실결제 영수증 확인
                    </p>
                    <p className="text-[10px] text-ink-400">
                      카카오 T 결제 영수증 AI OCR 검증 완료
                    </p>
                  </div>
                  <span className="tnum font-semibold text-ink-700">
                    {actualFare.toLocaleString("ko-KR")}원
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-accent-blue/25 bg-white px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <Landmark className="h-4 w-4 shrink-0 text-accent-blue" />
                    <div>
                      <p className="font-semibold text-ink-900">
                        방장 계좌 에스크로 자동 입금
                      </p>
                      <p className="tnum text-[10px] text-ink-400">
                        {settlement.hostPayoutAccountMasked ??
                          "토스뱅크 1000-**-****42"}{" "}
                        · 동승자 {passengerCount}명분
                      </p>
                    </div>
                  </div>
                  <span className="tnum font-bold text-accent-blue">
                    +{hostPayoutAmount.toLocaleString("ko-KR")}원
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-white px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <ArrowDownLeft
                      className={cn(
                        "h-4 w-4 shrink-0",
                        isOverflow ? "text-amber-600" : "text-emerald-600"
                      )}
                    />
                    <div>
                      <p className="font-semibold text-ink-900">
                        {isOverflow
                          ? "동승자 초과분 자동 후불 승인"
                          : "동승자 120% 예치 차액 즉시 환급"}
                      </p>
                      <p className="text-[10px] text-ink-400">
                        동승자 {passengerCount}명 전원 자동 처리 · 수수료 0원
                      </p>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "tnum font-bold",
                      isOverflow ? "text-amber-700" : "text-emerald-700"
                    )}
                  >
                    {isOverflow
                      ? `+${settlement.extraChargePerPerson.toLocaleString("ko-KR")}원`
                      : `+${settlement.refundPerPerson.toLocaleString("ko-KR")}원`}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between rounded-xl border border-sand-200/70 bg-white px-3.5 py-2.5">
                  <div>
                    <p className="font-semibold text-ink-900">
                      1회용 가상카드(···{settlement.virtualCardLast4 ?? "0000"})
                      결제
                    </p>
                    <p className="text-[10px] text-ink-400">
                      택시 실결제 승인 · 사용 즉시 카드 자동 파기
                    </p>
                  </div>
                  <span className="tnum font-semibold text-ink-700">
                    {actualFare.toLocaleString("ko-KR")}원
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-sand-200/70 bg-white px-3.5 py-2.5">
                  <div>
                    <p className="font-semibold text-ink-900">
                      기존 120% 선결제 매출 취소
                    </p>
                    <p className="text-[10px] text-ink-400">
                      동승자 {room.members.length}명 전원 자동 승인 취소
                    </p>
                  </div>
                  <span className="tnum font-semibold text-ink-500">
                    -{settlement.preDepositPerPerson.toLocaleString("ko-KR")}원
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-white px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <ArrowDownLeft
                      className={cn(
                        "h-4 w-4 shrink-0",
                        isOverflow ? "text-amber-600" : "text-emerald-600"
                      )}
                    />
                    <div>
                      <p className="font-semibold text-ink-900">
                        {isOverflow
                          ? "실요금 1/N 재결제 + 차액 후불 승인"
                          : "실요금 1/N 재결제 · 차액 즉시 환급"}
                      </p>
                      <p className="text-[10px] text-ink-400">
                        영리 목적 없는 순수 1/N 균등 정산 완료
                      </p>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "tnum font-bold",
                      isOverflow ? "text-amber-700" : "text-emerald-700"
                    )}
                  >
                    {actualPerPerson.toLocaleString("ko-KR")}원
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 동승자별 1/N 정산 현황 */}
        <div className="rounded-2xl border border-sand-200/90 bg-sand-50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h5 className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>참여자별 1/N 균등 정산 내역</span>
            </h5>
            <span className="text-[10px] font-semibold text-emerald-700">
              미입금·미정산 0건
            </span>
          </div>

          <div className="space-y-2">
            {room.members.map((member) => {
              const isMe = member.userId === currentUserId;
              const isMemberHost = member.role === "HOST";
              const myExactShare = isMemberHost ? hostNetShare : actualPerPerson;

              return (
                <div
                  key={member.userId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-sand-200/70 bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                        isMemberHost
                          ? "bg-ink-900 text-white"
                          : "bg-sand-200 text-ink-700"
                      )}
                    >
                      {isMemberHost ? (
                        <Crown className="h-3 w-3" />
                      ) : (
                        member.nickname.slice(0, 1)
                      )}
                    </span>
                    <span className="truncate font-semibold text-ink-900">
                      {member.nickname}
                    </span>
                    {isMe && (
                      <span className="shrink-0 rounded bg-ink-900 px-1 py-0.5 text-[9px] font-semibold text-white">
                        나
                      </span>
                    )}
                  </div>

                  <div className="tnum shrink-0 text-right">
                    {isHostEscrow && isMemberHost ? (
                      <>
                        <span className="font-bold text-ink-900">
                          {myExactShare.toLocaleString("ko-KR")}원
                        </span>
                        <span className="ml-1.5 text-[10px] font-semibold text-accent-blue">
                          (+{hostPayoutAmount.toLocaleString("ko-KR")}원 입금)
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="font-bold text-ink-900">
                          {myExactShare.toLocaleString("ko-KR")}원
                        </span>
                        <span
                          className={cn(
                            "ml-1.5 text-[10px] font-semibold",
                            isOverflow ? "text-amber-700" : "text-emerald-700"
                          )}
                        >
                          {isOverflow
                            ? `(+${settlement.extraChargePerPerson.toLocaleString("ko-KR")}원)`
                            : `(${settlement.refundPerPerson.toLocaleString("ko-KR")}원 환급)`}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 패키지 2: 정산 완료 후 동승자 매너 평가 (+1 신뢰점수) */}
      <div className="rounded-3xl border border-sand-200/90 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-100 pb-3.5">
          <div>
            <h5 className="flex items-center gap-1.5 text-sm font-bold tracking-ko-tight text-ink-900">
              <HeartHandshake className="h-4 w-4 text-accent-blue" />
              <span>함께 탄 학우 매너 평가</span>
            </h5>
            <p className="mt-0.5 text-[11px] text-ink-500">
              좋은 동승 경험을 남기면 해당 학우의 신뢰점수가 즉시{" "}
              <strong className="text-emerald-700">+1점</strong> 올라갑니다.
              (1인당 1회)
            </p>
          </div>
          <span className="tnum rounded-full bg-sand-100 px-2.5 py-1 text-[11px] font-semibold text-ink-600">
            평가 완료 {myReviewsMap.size} / {companions.length}명
          </span>
        </div>

        {!isMember ? (
          <p className="mt-4 rounded-2xl bg-sand-50 px-4 py-3 text-xs text-ink-500">
            이 택시팟에 참여한 학우만 매너 평가를 남길 수 있습니다.
          </p>
        ) : companions.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-sand-50 px-4 py-3 text-xs text-ink-500">
            평가할 동승자가 아직 없습니다.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {companions.map((companion) => {
              const existingReview = myReviewsMap.get(companion.userId);
              const isSubmitting = submittingTargetId === companion.userId;

              return (
                <div
                  key={companion.userId}
                  className={cn(
                    "flex flex-col justify-between gap-3 rounded-2xl border p-4 transition",
                    existingReview
                      ? "border-emerald-200/80 bg-emerald-50/40"
                      : "border-sand-200/90 bg-sand-50/60"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                          companion.role === "HOST"
                            ? "bg-ink-900 text-white"
                            : "bg-sand-200 text-ink-700"
                        )}
                      >
                        {companion.role === "HOST" ? (
                          <Crown className="h-3.5 w-3.5" />
                        ) : (
                          companion.nickname.slice(0, 1)
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-ink-900">
                          {companion.nickname}
                        </p>
                        <p className="text-[10px] text-ink-400">
                          {companion.role === "HOST" ? "방장" : "동승자"}
                        </p>
                      </div>
                    </div>

                    <span className="tnum shrink-0 rounded-lg bg-emerald-100/80 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                      신뢰 {companion.trustScore}점
                    </span>
                  </div>

                  {existingReview ? (
                    <div className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-white px-3 py-2 text-[11px] font-semibold text-emerald-800">
                      <span className="inline-flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        칭찬 완료 · {REVIEW_TAG_LABEL[existingReview.tag]}
                      </span>
                      <span className="tnum rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                        +1점 반영
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {REVIEW_TAG_OPTIONS.map((option) => (
                        <button
                          key={option.tag}
                          type="button"
                          disabled={Boolean(submittingTargetId)}
                          onClick={() =>
                            void handleSubmitReview(
                              companion.userId,
                              companion.nickname,
                              option.tag
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-sand-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink-700 transition hover:border-ink-900 hover:bg-ink-900 hover:text-white active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isSubmitting ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <ThumbsUp className="h-3 w-3" />
                          )}
                          <span>{option.label}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <MemberReportButtons
                    roomId={room.id}
                    currentUserId={currentUserId}
                    targetUserId={companion.userId}
                    targetNickname={companion.nickname}
                    reports={room.reports ?? []}
                    onRoomUpdated={onRoomUpdated}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
