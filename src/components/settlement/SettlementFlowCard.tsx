"use client";

import { useState } from "react";
import {
  Check,
  CreditCard,
  Lock,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { BentoCard } from "@/components/ui/BentoCard";
import { useToast } from "@/components/ui/ToastProvider";
import { MockPgPaymentModal } from "@/components/settlement/MockPgPaymentModal";
import { ReceiptOcrModal } from "@/components/settlement/ReceiptOcrModal";
import { SettlementResultView } from "@/components/settlement/SettlementResultView";
import { VirtualCardWidget } from "@/components/settlement/VirtualCardWidget";
import type { RoomDTO } from "@/lib/rooms/types";
import { calculatePreDeposit, type SettlementStage } from "@/lib/settlement";
import { cn } from "@/lib/cn";

interface SettlementFlowCardProps {
  room: RoomDTO;
  currentUserId: string;
  isMember: boolean;
  isHost: boolean;
  onRoomUpdated: (room: RoomDTO) => void;
}

const PIPELINE_STEPS = [
  { id: 1, label: "120% 선결제" },
  { id: 2, label: "가상카드 발급" },
  { id: 3, label: "택시 결제" },
  { id: 4, label: "영수증 OCR" },
  { id: 5, label: "차액 환급" },
] as const;

function getActiveStepNumber(stage: SettlementStage): number {
  switch (stage) {
    case "DEPOSIT_COLLECTING":
      return 1;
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
  const [resetting, setResetting] = useState(false);

  const stage: SettlementStage = room.settlement?.stage ?? "IDLE";
  const activeStep = getActiveStepNumber(stage);
  const memberCount = Math.max(1, room.members.length);
  const { preDepositTotal, preDepositPerPerson } = calculatePreDeposit(
    room.estimatedFare,
    memberCount
  );

  const paidUserIds = room.settlement?.paidUserIds ?? [];
  const hasMyDeposit = paidUserIds.includes(currentUserId);
  const routeLabel = `${room.origin} → ${room.destination}`;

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

  const handlePayMyDeposit = async () => {
    const updated = await callSettlementApi({
      action: "pay_deposit",
      userId: currentUserId,
    });
    showToast(
      updated.settlement?.stage === "VIRTUAL_CARD_ISSUED"
        ? "전원 120% 예치 완료! 방장용 1회용 가상카드가 즉시 발급되었습니다."
        : "내 120% 안심 예치금이 결제되었습니다.",
      "success"
    );
  };

  const handleDemoCompleteAllDeposits = async () => {
    await callSettlementApi({
      action: "demo_complete_all_deposits",
      userId: currentUserId,
    });
    showToast(
      "전원 120% 예치 완료! 1회용 법인 가상카드가 즉시 발급되었습니다.",
      "success"
    );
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
      "영수증 OCR 검증 완료! 기존 결제 취소 및 실요금 1/N 차액 환급이 완료되었습니다.",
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
      showToast("결제·정산 시연 상태를 처음으로 초기화했습니다.");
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
                <span>안심 120% 선결제 · 가상카드 · 자동 환급</span>
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2.5 py-0.5 text-[10px] font-semibold text-ink-500">
                <Lock className="h-2.5 w-2.5" />
                시연용 모의 금융 · 개인정보 미저장
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-500">
              노쇼·먹튀·방장 독박을 막는 5단계 에스크로 정산 파이프라인
            </p>
          </div>

          {/* 5-Step Mini Stepper */}
          <ol className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {PIPELINE_STEPS.map((step) => {
              const completed =
                stage === "SETTLED" || step.id < activeStep;
              const current =
                stage !== "SETTLED" && step.id === activeStep;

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
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="flex flex-col justify-between rounded-2xl border border-sand-200/90 bg-sand-50 p-5 lg:col-span-2">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-900">
                    <Wallet className="h-4 w-4 text-accent-blue" />
                    STEP 1. 동승자 120% 사전 예치
                  </span>
                  <span className="tnum rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-700 border border-sand-200">
                    예치 완료 {paidUserIds.length} / {room.members.length}명
                  </span>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-ink-600">
                  예상 택시비{" "}
                  <strong className="tnum text-ink-900">
                    {room.estimatedFare.toLocaleString("ko-KR")}원
                  </strong>
                  에 20% 여유분을 더한{" "}
                  <strong className="tnum text-ink-900">
                    총 {preDepositTotal.toLocaleString("ko-KR")}원
                  </strong>
                  을 균등 예치(1인{" "}
                  <strong className="tnum text-accent-blue">
                    {preDepositPerPerson.toLocaleString("ko-KR")}원
                  </strong>
                  )하면 방장 화면에 1회용 가상카드가 즉시 발급됩니다.
                </p>

                {/* 멤버별 예치 현황 칩 */}
                <div className="mt-3.5 flex flex-wrap gap-1.5">
                  {room.members.map((member) => {
                    const paid = paidUserIds.includes(member.userId);
                    return (
                      <span
                        key={member.userId}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium",
                          paid
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-sand-200 bg-white text-ink-500"
                        )}
                      >
                        {paid ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <span className="h-1.5 w-1.5 rounded-full bg-sand-400" />
                        )}
                        <span>{member.nickname}</span>
                        <span className="text-[10px]">
                          {paid ? "예치완료" : "대기중"}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                {isMember ? (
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
                ) : (
                  <span className="rounded-xl bg-white px-3.5 py-2.5 text-xs font-medium text-ink-500 border border-sand-200">
                    상단에서 먼저 택시팟에 참여하면 120% 모의 선결제를 체험할 수
                    있어요.
                  </span>
                )}
              </div>
            </div>

            {/* 우측 리스크 헷징 요약 */}
            <div className="rounded-2xl border border-sand-200/80 bg-white p-5">
              <p className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
                <Sparkles className="h-3.5 w-3.5 text-accent-amber" />
                왜 120% 가상카드 방식인가요?
              </p>
              <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-500">
                <li>
                  <strong className="text-ink-850">노쇼·먹튀 원천 차단:</strong>{" "}
                  탑승 전 사전 예치로 하차 후 잠수 불가
                </li>
                <li>
                  <strong className="text-ink-850">방장 사비 부담 0원:</strong>{" "}
                  모인 예치금 한도의 1회용 법인 가상카드 발급
                </li>
                <li>
                  <strong className="text-ink-850">금액 조작 불가:</strong>{" "}
                  수기 입력 없이 AI 영수증 OCR로 실결제액 자동 정산
                </li>
              </ul>
            </div>
          </div>
        )}

        {/* STAGE 2 / 3: 1회용 가상카드 발급 완료 */}
        {stage === "VIRTUAL_CARD_ISSUED" && room.settlement && (
          <VirtualCardWidget
            roomId={room.id}
            limitAmount={room.settlement.virtualCardLimit}
            isHost={isHost}
            onOpenReceiptOcr={() => setOcrOpen(true)}
          />
        )}

        {/* STAGE 4 / 5: 영수증 OCR 정산 및 자동 환급 완료 */}
        {stage === "SETTLED" && room.settlement && (
          <SettlementResultView
            room={room}
            settlement={room.settlement}
            currentUserId={currentUserId}
            resetting={resetting}
            onResetDemo={handleResetDemo}
          />
        )}
      </BentoCard>

      {/* 모의 PG 선결제 모달 */}
      <MockPgPaymentModal
        open={pgOpen}
        onClose={() => setPgOpen(false)}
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
        routeLabel={routeLabel}
        estimatedFare={room.estimatedFare}
        memberCount={memberCount}
        onSubmitSettlement={handleSubmitOcrReceipt}
      />
    </>
  );
}
