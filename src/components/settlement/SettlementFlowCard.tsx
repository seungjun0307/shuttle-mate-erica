"use client";

import { useState } from "react";
import {
  Check,
  CreditCard,
  Landmark,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { BentoCard } from "@/components/ui/BentoCard";
import { useToast } from "@/components/ui/ToastProvider";
import { HostEscrowCardWidget } from "@/components/settlement/HostEscrowCardWidget";
import { MockPgPaymentModal } from "@/components/settlement/MockPgPaymentModal";
import { ReceiptOcrModal } from "@/components/settlement/ReceiptOcrModal";
import { SettlementResultView } from "@/components/settlement/SettlementResultView";
import { VirtualCardWidget } from "@/components/settlement/VirtualCardWidget";
import type { RoomDTO } from "@/lib/rooms/types";
import {
  calculatePreDeposit,
  generateMockHostPayoutAccount,
  type SettlementMode,
  type SettlementStage,
} from "@/lib/settlement";
import { cn } from "@/lib/cn";

interface SettlementFlowCardProps {
  room: RoomDTO;
  currentUserId: string;
  isMember: boolean;
  isHost: boolean;
  onRoomUpdated: (room: RoomDTO) => void;
}

const HOST_ESCROW_STEPS = [
  { id: 1, label: "동승자 120% 예치" },
  { id: 2, label: "에스크로 보관" },
  { id: 3, label: "방장 카드 결제" },
  { id: 4, label: "영수증 OCR" },
  { id: 5, label: "계좌입금·환급" },
] as const;

const VIRTUAL_CARD_STEPS = [
  { id: 1, label: "전원 120% 선결제" },
  { id: 2, label: "가상카드 발급" },
  { id: 3, label: "택시 결제" },
  { id: 4, label: "영수증 OCR" },
  { id: 5, label: "차액 환급" },
] as const;

function getActiveStepNumber(stage: SettlementStage): number {
  switch (stage) {
    case "DEPOSIT_COLLECTING":
      return 1;
    case "HOST_ESCROW_READY":
    case "VIRTUAL_CARD_ISSUED":
      return 3;
    case "SETTLED":
      return 5;
    default:
      return 1;
  }
}

export function SettlementFlowCard({
  room,
  currentUserId,
  isMember,
  isHost,
  onRoomUpdated,
}: SettlementFlowCardProps) {
  const { showToast } = useToast();
  const [pgOpen, setPgOpen] = useState(false);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [demoCompleting, setDemoCompleting] = useState(false);
  const [resetting, setResetting] = useState(false);

  const mode: SettlementMode = room.settlement?.mode ?? "HOST_CARD_ESCROW";
  const isHostEscrow = mode === "HOST_CARD_ESCROW";
  const stage: SettlementStage = room.settlement?.stage ?? "IDLE";
  const activeStep = getActiveStepNumber(stage);
  const pipelineSteps = isHostEscrow ? HOST_ESCROW_STEPS : VIRTUAL_CARD_STEPS;

  const memberCount = Math.max(1, room.members.length);
  const passengers = room.members.filter((m) => m.userId !== room.hostId);
  const passengerCount = passengers.length;
  const { preDepositTotal, preDepositPerPerson } = calculatePreDeposit(
    room.estimatedFare,
    memberCount
  );

  const paidUserIds = room.settlement?.paidUserIds ?? [];
  const requiredPayerCount = isHostEscrow ? passengerCount : room.members.length;
  const paidRequiredCount = isHostEscrow
    ? passengers.filter((p) => paidUserIds.includes(p.userId)).length
    : paidUserIds.length;
  const hasMyDeposit = paidUserIds.includes(currentUserId);
  const canSwitchMode =
    isHost && stage === "IDLE" && paidUserIds.length === 0 && !switchingMode;
  const routeLabel = `${room.origin} → ${room.destination}`;
  const hostPayoutAccountMasked =
    room.settlement?.hostPayoutAccountMasked ??
    generateMockHostPayoutAccount(room.id);

  const callSettlementApi = async (body: Record<string, unknown>) => {
    const response = await fetch(
      `/api/rooms/${encodeURIComponent(room.id)}/settlement`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );

    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      room?: RoomDTO;
      message?: string;
    } | null;

    if (!response.ok || !payload?.ok || !payload.room) {
      const msg = payload?.message ?? "정산 단계 처리 중 오류가 발생했습니다.";
      showToast(msg, "warning");
      throw new Error(msg);
    }

    onRoomUpdated(payload.room);
    return payload.room;
  };

  const handleSelectMode = async (nextMode: SettlementMode) => {
    if (!canSwitchMode || nextMode === mode) return;
    setSwitchingMode(true);
    try {
      await callSettlementApi({
        action: "select_mode",
        userId: currentUserId,
        mode: nextMode,
      });
      showToast(
        nextMode === "HOST_CARD_ESCROW"
          ? "트랙 1(방장 본인카드 · 계좌 자동정산) 모드로 전환했습니다."
          : "트랙 2(1회용 가상카드 발급) 모드로 전환했습니다.",
        "success"
      );
    } catch {
      // callSettlementApi가 이미 경고 토스트를 노출합니다.
    } finally {
      setSwitchingMode(false);
    }
  };

  const handlePayMyDeposit = async () => {
    const updated = await callSettlementApi({
      action: "pay_deposit",
      userId: currentUserId,
    });
    const nextStage = updated.settlement?.stage;
    showToast(
      nextStage === "HOST_ESCROW_READY"
        ? "동승자 전원 120% 안심 예치 완료! 이제 방장님 본인 카드로 결제해 주세요."
        : nextStage === "VIRTUAL_CARD_ISSUED"
          ? "전원 120% 예치 완료! 방장용 1회용 가상카드가 즉시 발급되었습니다."
          : "내 120% 안심 예치금이 에스크로에 보관되었습니다.",
      "success"
    );
  };

  const handleDemoCompleteAllDeposits = async () => {
    if (demoCompleting) return;
    setDemoCompleting(true);
    try {
      const updated = await callSettlementApi({
        action: "demo_complete_all_deposits",
        userId: currentUserId,
      });
      showToast(
        updated.settlement?.mode === "HOST_CARD_ESCROW"
          ? `동승자 ${passengerCount}명 120% 안심 예치 완료! 방장 본인카드 결제 단계로 전환됐습니다.`
          : "전원 120% 예치 완료! 1회용 가상카드가 즉시 발급되었습니다.",
        "success"
      );
    } catch {
      // 오류 토스트는 callSettlementApi에서 표시
    } finally {
      setDemoCompleting(false);
    }
  };

  const handleSubmitOcrReceipt = async (params: {
    actualFare: number;
    ocrScenarioLabel: string;
  }) => {
    await callSettlementApi({
      action: "submit_ocr_receipt",
      userId: currentUserId,
      actualFare: params.actualFare,
      ocrScenarioLabel: params.ocrScenarioLabel,
    });
    showToast(
      isHostEscrow
        ? "영수증 OCR 검증 완료! 방장 계좌 자동 입금 및 동승자 차액 환급이 완료되었습니다."
        : "영수증 OCR 검증 완료! 기존 결제 취소 및 실요금 1/N 차액 환급이 완료되었습니다.",
      "success"
    );
  };

  const handleResetDemo = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await callSettlementApi({
        action: "reset_demo",
        userId: currentUserId,
      });
      showToast("결제·정산 및 매너 평가 시연 상태를 처음으로 초기화했습니다.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <BentoCard padding="lg" id="settlement-section">
        {/* 섹션 헤더 + 5단계 파이프라인 스테퍼 */}
        <div className="mb-5 flex flex-col justify-between gap-4 border-b border-sand-100 pb-5 md:flex-row md:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="flex items-center gap-1.5 text-base font-bold tracking-ko-tight text-ink-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>안심 120% 에스크로 투트랙 정산</span>
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2.5 py-0.5 text-[10px] font-semibold text-ink-500">
                <Lock className="h-2.5 w-2.5" />
                시연용 모의 금융 · 개인정보 미저장
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-500">
              카카오 T 본인카드 자동정산 · 1회용 가상카드 중 택시앱에 맞게
              선택하는 무먹튀 정산 파이프라인
            </p>
          </div>

          {/* 5-Step Mini Stepper */}
          <ol className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {pipelineSteps.map((step) => {
              const completed = stage === "SETTLED" || step.id < activeStep;
              const current = stage !== "SETTLED" && step.id === activeStep;

              return (
                <li
                  key={step.id}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition",
                    completed
                      ? "bg-emerald-100/90 text-emerald-800"
                      : current
                        ? "bg-ink-900 text-white shadow-xs"
                        : "bg-sand-100 text-ink-400"
                  )}
                >
                  {completed ? (
                    <Check className="h-3 w-3" strokeWidth={2.6} />
                  ) : (
                    <span className="tnum">{step.id}</span>
                  )}
                  <span className="whitespace-nowrap">{step.label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        {/* STAGE 0 / 1: IDLE 또는 120% 예치 진행 중 */}
        {(stage === "IDLE" || stage === "DEPOSIT_COLLECTING") && (
          <div className="space-y-4">
            {/* 방장 선택형 에스크로 투트랙 세그먼트 전환 탭 */}
            <div className="rounded-2xl border border-sand-200/80 bg-sand-50/80 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                <span className="text-[11px] font-bold text-ink-700">
                  정산 트랙 선택{" "}
                  <span className="font-medium text-ink-400">
                    {canSwitchMode
                      ? "(방장 선택 · 예치 시작 전 자유 전환)"
                      : stage === "DEPOSIT_COLLECTING"
                        ? "(예치 진행 중 전환 잠금)"
                        : "(방장이 선택한 정산 방식)"}
                  </span>
                </span>
                {switchingMode && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-ink-500">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    전환 중...
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={!canSwitchMode}
                  onClick={() => void handleSelectMode("HOST_CARD_ESCROW")}
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border p-3.5 text-left transition",
                    isHostEscrow
                      ? "border-ink-900 bg-white shadow-bento"
                      : "border-transparent bg-white/60 text-ink-500 hover:border-sand-300 hover:bg-white",
                    !canSwitchMode && !isHostEscrow && "cursor-not-allowed opacity-55"
                  )}
                >
                  <div
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                      isHostEscrow
                        ? "bg-emerald-600 text-white"
                        : "bg-sand-100 text-ink-500"
                    )}
                  >
                    <Landmark className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-ink-900">
                        방장 본인카드 · 계좌 자동정산
                      </span>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        추천 · 카카오 T
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-ink-500">
                      동승자만 120% 예치(방장 선결제 0원) → 영수증 확인 시 방장
                      계좌 즉시 입금
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!canSwitchMode}
                  onClick={() => void handleSelectMode("VIRTUAL_CARD")}
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border p-3.5 text-left transition",
                    !isHostEscrow
                      ? "border-ink-900 bg-white shadow-bento"
                      : "border-transparent bg-white/60 text-ink-500 hover:border-sand-300 hover:bg-white",
                    !canSwitchMode && isHostEscrow && "cursor-not-allowed opacity-55"
                  )}
                >
                  <div
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                      !isHostEscrow
                        ? "bg-ink-900 text-white"
                        : "bg-sand-100 text-ink-500"
                    )}
                  >
                    <CreditCard className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-ink-900">
                        1회용 가상카드 발급
                      </span>
                      <span className="rounded-full bg-sand-200/80 px-2 py-0.5 text-[10px] font-semibold text-ink-700">
                        우버·타다 등
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-ink-500">
                      방장 포함 전원 120% 예치 → 1회용 가상카드 번호 복사 결제 →
                      차액 자동 환급
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="flex flex-col justify-between rounded-2xl border border-sand-200/90 bg-sand-50 p-5 lg:col-span-2">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-900">
                      <Wallet className="h-4 w-4 text-accent-blue" />
                      {isHostEscrow
                        ? "STEP 1. 동승자 120% 안심 예치 (방장 선결제 0원)"
                        : "STEP 1. 전원 120% 사전 예치"}
                    </span>
                    <span className="tnum rounded-full border border-sand-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-700">
                      {isHostEscrow ? "동승자 예치 " : "예치 완료 "}
                      {paidRequiredCount} / {requiredPayerCount}명
                    </span>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-ink-600">
                    {isHostEscrow ? (
                      <>
                        예상 택시비{" "}
                        <strong className="tnum text-ink-900">
                          {room.estimatedFare.toLocaleString("ko-KR")}원
                        </strong>{" "}
                        기준, 동승자 각자 120%(
                        <strong className="tnum text-accent-blue">
                          1인 {preDepositPerPerson.toLocaleString("ko-KR")}원
                        </strong>
                        )만 안심 에스크로에 예치합니다. 방장은 이중 결제 없이{" "}
                        <strong className="text-ink-900">
                          본인 카드로 결제
                        </strong>
                        한 뒤 영수증을 스캔하면 동승자 몫이 계좌(
                        <span className="tnum font-medium text-ink-850">
                          {hostPayoutAccountMasked}
                        </span>
                        )로 자동 입금됩니다.
                      </>
                    ) : (
                      <>
                        예상 택시비{" "}
                        <strong className="tnum text-ink-900">
                          {room.estimatedFare.toLocaleString("ko-KR")}원
                        </strong>
                        에 20% 여유분을 더한{" "}
                        <strong className="tnum text-ink-900">
                          총 {preDepositTotal.toLocaleString("ko-KR")}원
                        </strong>
                        을 전원 균등 예치(1인{" "}
                        <strong className="tnum text-accent-blue">
                          {preDepositPerPerson.toLocaleString("ko-KR")}원
                        </strong>
                        )하면 방장 화면에 1회용 가상카드가 즉시 발급됩니다.
                      </>
                    )}
                  </p>

                  {/* 멤버별 예치 현황 칩 */}
                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    {room.members.map((member) => {
                      const isHostSkip =
                        isHostEscrow && member.userId === room.hostId;
                      const paid = paidUserIds.includes(member.userId);
                      return (
                        <span
                          key={member.userId}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium",
                            isHostSkip
                              ? "border-accent-blue/30 bg-accent-blue/5 text-accent-blue"
                              : paid
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-sand-200 bg-white text-ink-500"
                          )}
                        >
                          {isHostSkip ? (
                            <Landmark className="h-3 w-3" />
                          ) : paid ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-sand-400" />
                          )}
                          <span>{member.nickname}</span>
                          <span className="text-[10px]">
                            {isHostSkip
                              ? "본인카드(선결제 0원)"
                              : paid
                                ? "예치완료"
                                : "대기중"}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {!isMember ? (
                    <span className="rounded-xl border border-sand-200 bg-white px-3.5 py-2.5 text-xs font-medium text-ink-500">
                      상단에서 먼저 택시팟에 참여하면 120% 안심 정산을 체험할 수
                      있어요.
                    </span>
                  ) : isHostEscrow && isHost ? (
                    <>
                      <button
                        type="button"
                        disabled={demoCompleting || passengerCount === 0}
                        onClick={() => void handleDemoCompleteAllDeposits()}
                        className="inline-flex items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-sand-300 disabled:text-ink-500"
                      >
                        {demoCompleting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        <span>
                          {passengerCount === 0
                            ? "동승자 합류 후 예치 시연 가능 (하단 자동 채우기)"
                            : demoCompleting
                              ? "동승자 안심 예치 처리 중..."
                              : `발표 시연용 · 동승자 ${passengerCount}명 120% 예치 일괄 완료`}
                        </span>
                      </button>
                      <span className="text-[11px] text-ink-500">
                        방장 선결제 0원 · 동승자 예치 완료 시 본인카드 결제 단계로
                        전환
                      </span>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPgOpen(true)}
                      className="inline-flex items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98]"
                    >
                      <CreditCard className="h-4 w-4" />
                      <span>
                        {hasMyDeposit
                          ? "모의 PG 열기 (전원 일괄 시연 가능)"
                          : `120% 모의 선결제 (${preDepositPerPerson.toLocaleString("ko-KR")}원)`}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* 우측 리스크 헷징 요약 */}
              <div className="rounded-2xl border border-sand-200/80 bg-white p-5">
                <p className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
                  <Sparkles className="h-3.5 w-3.5 text-accent-amber" />
                  {isHostEscrow
                    ? "카카오 T · 웹앱에 완벽한 이유"
                    : "왜 120% 가상카드 방식인가요?"}
                </p>
                <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-500">
                  {isHostEscrow ? (
                    <>
                      <li>
                        <strong className="text-ink-850">
                          본인 명의 제약 해결:
                        </strong>{" "}
                        카카오 T에 이미 등록된 방장 본인 카드로 그대로 결제
                      </li>
                      <li>
                        <strong className="text-ink-850">
                          이중 결제·먹튀 ZERO:
                        </strong>{" "}
                        방장 선결제 0원, 동승자는 120% 에스크로로 먹튀 원천 차단
                      </li>
                      <li>
                        <strong className="text-ink-850">
                          양방향 24시간 보호:
                        </strong>{" "}
                        영수증 미제출 시 동승자 예치금 100% 자동 취소·환불
                      </li>
                    </>
                  ) : (
                    <>
                      <li>
                        <strong className="text-ink-850">
                          노쇼·먹튀 원천 차단:
                        </strong>{" "}
                        탑승 전 사전 예치로 하차 후 잠수 불가
                      </li>
                      <li>
                        <strong className="text-ink-850">
                          방장 사비 부담 0원:
                        </strong>{" "}
                        우버·타다 등 카드번호 입력 가능 앱에서 1회용 카드로 결제
                      </li>
                      <li>
                        <strong className="text-ink-850">
                          금액 조작 불가:
                        </strong>{" "}
                        AI 영수증 OCR로 실결제액 자동 정산 및 차액 환급
                      </li>
                    </>
                  )}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* STAGE 2 / 3 (트랙 1): 동승자 에스크로 보관 완료 → 방장 본인카드 결제 */}
        {stage === "HOST_ESCROW_READY" && room.settlement && (
          <HostEscrowCardWidget
            passengerCount={passengerCount}
            preDepositPerPerson={room.settlement.preDepositPerPerson}
            hostPayoutAccountMasked={hostPayoutAccountMasked}
            isHost={isHost}
            onOpenReceiptOcr={() => setOcrOpen(true)}
          />
        )}

        {/* STAGE 2 / 3 (트랙 2): 1회용 가상카드 발급 완료 */}
        {stage === "VIRTUAL_CARD_ISSUED" && room.settlement && (
          <VirtualCardWidget
            roomId={room.id}
            limitAmount={room.settlement.virtualCardLimit}
            isHost={isHost}
            onOpenReceiptOcr={() => setOcrOpen(true)}
          />
        )}

        {/* STAGE 4 / 5: 영수증 OCR 정산 완료 + 동승자 매너 평가 */}
        {stage === "SETTLED" && room.settlement && (
          <SettlementResultView
            room={room}
            settlement={room.settlement}
            currentUserId={currentUserId}
            isMember={isMember}
            resetting={resetting}
            onResetDemo={handleResetDemo}
            onRoomUpdated={onRoomUpdated}
          />
        )}
      </BentoCard>

      {/* 모의 PG 선결제 모달 */}
      <MockPgPaymentModal
        open={pgOpen}
        onClose={() => setPgOpen(false)}
        mode={mode}
        routeLabel={routeLabel}
        memberCount={memberCount}
        estimatedFare={room.estimatedFare}
        preDepositPerPerson={preDepositPerPerson}
        preDepositTotal={preDepositTotal}
        onConfirmMyDeposit={handlePayMyDeposit}
        onConfirmDemoAllDeposits={handleDemoCompleteAllDeposits}
      />

      {/* 영수증 이미지 업로드 모의 OCR 모달 */}
      <ReceiptOcrModal
        open={ocrOpen}
        onClose={() => setOcrOpen(false)}
        mode={mode}
        routeLabel={routeLabel}
        estimatedFare={room.estimatedFare}
        memberCount={memberCount}
        onSubmitSettlement={handleSubmitOcrReceipt}
      />
    </>
  );
}
