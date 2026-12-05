"use client";

import { useState } from "react";
import {
  AlertCircle,
  Check,
  CreditCard,
  Landmark,
  Loader2,
  Lock,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Unlock,
  Users,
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
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import {
  calculatePreDeposit,
  generateMockHostPayoutAccount,
  sumActiveEscrowDeposits,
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

const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

const HOST_ESCROW_STEPS = [
  { id: 1, label: "인원 확정" },
  { id: 2, label: "동승자 예치" },
  { id: 3, label: "방장 카드결제" },
  { id: 4, label: "영수증 OCR" },
  { id: 5, label: "입금·환급" },
] as const;

const VIRTUAL_CARD_STEPS = [
  { id: 1, label: "인원 확정" },
  { id: 2, label: "전원 예치" },
  { id: 3, label: "가상카드 결제" },
  { id: 4, label: "영수증 OCR" },
  { id: 5, label: "차액 환급" },
] as const;

function getActiveStepNumber(
  roomStatus: RoomDTO["status"],
  stage: SettlementStage
): number {
  if (roomStatus === "RECRUITING") return 1;
  switch (stage) {
    case "IDLE":
    case "DEPOSIT_COLLECTING":
      return 2;
    case "HOST_ESCROW_READY":
    case "VIRTUAL_CARD_ISSUED":
      return 3;
    case "PENDING_ACK":
      return 4;
    case "SETTLED":
      return 5;
    default:
      return 2;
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
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [disputeReasonInput, setDisputeReasonInput] = useState("");

  const mode: SettlementMode = room.settlement?.mode ?? "HOST_CARD_ESCROW";
  const isHostEscrow = mode === "HOST_CARD_ESCROW";
  const stage: SettlementStage = room.settlement?.stage ?? "IDLE";
  const isRecruiting = room.status === "RECRUITING";
  const activeStep = getActiveStepNumber(room.status, stage);
  const pipelineSteps = isHostEscrow ? HOST_ESCROW_STEPS : VIRTUAL_CARD_STEPS;

  const deposits = room.settlement?.deposits ?? [];
  const heldDeposits = deposits.filter((d) => d.status === "HELD");
  const heldUserIds = new Set(heldDeposits.map((d) => d.userId));
  const collectedEscrowAmount =
    room.settlement?.collectedEscrowAmount ?? sumActiveEscrowDeposits(deposits);

  const lockedMemberCount =
    room.settlement?.lockedMemberCount && room.settlement.lockedMemberCount >= 2
      ? room.settlement.lockedMemberCount
      : Math.max(1, room.members.length);

  const computedPre = calculatePreDeposit(
    room.estimatedFare,
    lockedMemberCount
  );
  const preDepositTotal =
    room.settlement?.preDepositTotal && room.settlement.preDepositTotal > 0
      ? room.settlement.preDepositTotal
      : computedPre.preDepositTotal;
  const preDepositPerPerson =
    room.settlement?.preDepositPerPerson &&
    room.settlement.preDepositPerPerson > 0
      ? room.settlement.preDepositPerPerson
      : computedPre.preDepositPerPerson;

  const requiredPayerIds =
    room.settlement?.requiredPayerIds &&
    room.settlement.requiredPayerIds.length > 0
      ? room.settlement.requiredPayerIds
      : isHostEscrow
        ? room.members
            .filter((m) => m.userId !== room.hostId)
            .map((m) => m.userId)
        : room.members.map((m) => m.userId);

  const unpaidMembers = room.members.filter(
    (m) => requiredPayerIds.includes(m.userId) && !heldUserIds.has(m.userId)
  );
  const paidRequiredCount = requiredPayerIds.filter((id) =>
    heldUserIds.has(id)
  ).length;
  const isMyPaymentRequired = requiredPayerIds.includes(currentUserId);
  const hasMyHeldDeposit = heldUserIds.has(currentUserId);
  const canSwitchMode =
    isHost &&
    stage === "IDLE" &&
    heldDeposits.length === 0 &&
    !busyAction;

  const routeLabel = `${room.origin} → ${room.destination}`;
  const hostPayoutAccountMasked =
    room.settlement?.hostPayoutAccountMasked ??
    generateMockHostPayoutAccount(room.id);

  const callSettlementApi = async (
    actionKey: string,
    body: Record<string, unknown>
  ) => {
    setBusyAction(actionKey);
    try {
      const actorUserId =
        typeof body.userId === "string" ? body.userId : currentUserId;
      const headers = await buildAuthJsonHeaders(actorUserId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/settlement`,
        {
          method: "POST",
          headers,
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
    } finally {
      setBusyAction(null);
    }
  };

  const handleLockRoom = async () => {
    if (busyAction) return;
    try {
      const updated = await callSettlementApi("lock_room", {
        action: "lock_room",
        userId: currentUserId,
      });
      showToast(
        `현재 ${updated.currentCount}명으로 모집이 마감되었습니다! 이제 120% 안심 예치를 진행할 수 있습니다.`,
        "success"
      );
    } catch {
      // toast handled
    }
  };

  const handleReopenRoom = async () => {
    if (busyAction) return;
    try {
      await callSettlementApi("reopen_room", {
        action: "reopen_room",
        userId: currentUserId,
        nextMaxCapacity: 4,
      });
      showToast("추가 탑승자를 받을 수 있도록 모집을 다시 열었습니다.", "success");
    } catch {
      // toast handled
    }
  };

  const handleSelectMode = async (nextMode: SettlementMode) => {
    if (!canSwitchMode || nextMode === mode) return;
    try {
      await callSettlementApi("select_mode", {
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
      // toast handled
    }
  };

  const handlePayMyDeposit = async () => {
    const updated = await callSettlementApi("pay_deposit", {
      action: "pay_deposit",
      userId: currentUserId,
    });
    const nextStage = updated.settlement?.stage;
    showToast(
      nextStage === "HOST_ESCROW_READY"
        ? "동승자 전원 120% 안심 예치 완료! 이제 방장님 본인 카드로 결제해 주세요."
        : nextStage === "VIRTUAL_CARD_ISSUED"
          ? "전원 120% 예치 완료! 방장용 1회용 가상카드가 즉시 발급되었습니다."
          : "내 120% 안심 예치금이 에스크로 원장에 안전 보관되었습니다.",
      "success"
    );
  };

  const handleCancelSettlement = async (reopenRecruiting = false) => {
    if (busyAction) return;
    try {
      await callSettlementApi("cancel_settlement", {
        action: "cancel_settlement",
        userId: currentUserId,
        reopenRecruiting,
      });
      showToast(
        reopenRecruiting
          ? "기존 예치금이 100% 자동 환불되었고 추가 모집이 다시 열렸습니다."
          : "예치·운행이 취소되어 기존 예치금 전액이 100% 자동 환불되었습니다.",
        "success"
      );
    } catch {
      // toast handled
    }
  };

  const handleDemoCompleteAllDeposits = async () => {
    if (busyAction) return;
    try {
      const updated = await callSettlementApi("demo_complete_all_deposits", {
        action: "demo_complete_all_deposits",
        userId: currentUserId,
      });
      showToast(
        updated.settlement?.mode === "HOST_CARD_ESCROW"
          ? "[시연] 동승자 전원 120% 예치 완료! 방장 본인카드 결제 단계로 전환됐습니다."
          : "[시연] 전원 120% 예치 완료! 1회용 가상카드가 발급되었습니다.",
        "success"
      );
    } catch {
      // toast handled
    }
  };

  const handleSubmitOcrReceipt = async (params: {
    actualFare: number;
    ocrScenarioLabel: string;
    fareAdjustmentReason?: string;
  }) => {
    const updated = await callSettlementApi("submit_ocr_receipt", {
      action: "submit_ocr_receipt",
      userId: currentUserId,
      actualFare: params.actualFare,
      ocrScenarioLabel: params.ocrScenarioLabel,
      ...(params.fareAdjustmentReason
        ? { fareAdjustmentReason: params.fareAdjustmentReason }
        : {}),
    });
    if (updated.settlement?.stage === "PENDING_ACK") {
      showToast(
        "일반 범위를 벗어난 요금이라 동승자 확인(15분 이의제기 대기) 단계로 전환되었습니다.",
        "warning"
      );
      return;
    }
    showToast(
      isHostEscrow
        ? "영수증 OCR 검증 완료! 방장 계좌 자동 입금 및 동승자 차액 환급이 완료되었습니다."
        : "영수증 OCR 검증 완료! 실요금 1/N 정산 및 차액 환급이 완료되었습니다.",
      "success"
    );
  };

  const handleConfirmSettlementAck = async () => {
    if (busyAction) return;
    try {
      const updated = await callSettlementApi("confirm_settlement_ack", {
        action: "confirm_settlement_ack",
        userId: currentUserId,
      });
      showToast(
        updated.settlement?.stage === "SETTLED"
          ? "영수증 금액이 확인되어 정산이 최종 확정되었습니다!"
          : "금액 확인에 동의했습니다. 다른 동승자 확인 시 정산이 확정됩니다.",
        "success"
      );
    } catch {
      // toast handled
    }
  };

  const handleRaiseDispute = async () => {
    const reason = disputeReasonInput.trim();
    if (busyAction || reason.length < 2) {
      showToast("이의 제기 사유를 2자 이상 입력해 주세요.", "warning");
      return;
    }
    try {
      await callSettlementApi("raise_settlement_dispute", {
        action: "raise_settlement_dispute",
        userId: currentUserId,
        reason,
      });
      setDisputeReasonInput("");
      showToast(
        "영수증 금액에 이의를 제기해 정산이 보류되었습니다. 방장에게 재확인을 요청하세요.",
        "warning"
      );
    } catch {
      // toast handled
    }
  };

  const handleResetDemo = async () => {
    if (busyAction) return;
    try {
      await callSettlementApi("reset_demo", {
        action: "reset_demo",
        userId: currentUserId,
      });
      showToast("결제·정산 및 매너 평가 시연 상태를 처음으로 초기화했습니다.");
    } catch {
      // toast handled
    }
  };

  const handleConfirmBoarding = async () => {
    if (busyAction) return;
    try {
      await callSettlementApi("confirm_boarding", {
        action: "confirm_boarding",
        userId: currentUserId,
      });
      showToast("택시 탑승 확인 완료! 결제 보호 잠금이 적용되었습니다.", "success");
    } catch {
      // toast handled
    }
  };

  const handleDisbandRoom = async () => {
    if (busyAction) return;
    try {
      await callSettlementApi("disband_room", {
        action: "disband_room",
        userId: currentUserId,
      });
      showToast("택시팟이 해산되었고 보관 중이던 예치금은 100% 자동 환불되었습니다.", "success");
    } catch {
      // toast handled
    }
  };

  const handleToggleCancelVote = async () => {
    if (busyAction) return;
    try {
      const updated = await callSettlementApi("toggle_cancel_vote", {
        action: "toggle_cancel_vote",
        userId: currentUserId,
      });
      if (updated.status === "CANCELLED") {
        showToast(
          updated.cancelledReason ?? "합의 취소로 택시팟이 해산되고 전액 환불되었습니다.",
          "success"
        );
      } else {
        const voted = updated.cancelVotes.includes(currentUserId);
        showToast(
          voted
            ? `합의 취소를 요청했습니다. (${updated.cancelVotes.length}/${majorityNeeded}명)`
            : "합의 취소 요청을 철회했습니다."
        );
      }
    } catch {
      // toast handled
    }
  };

  const majorityNeeded = Math.floor(room.members.length / 2) + 1;
  const cancelVotesCount = room.cancelVotes.length;
  const hasVotedCancel = room.cancelVotes.includes(currentUserId);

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
                원장 기반 무오차 정산 · 시연용 모의 금융
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-500">
              인원 확정 후 1/N 예치 단가를 고정하고, 이탈 시 100% 자동 환불로
              돈 꼬임을 원천 차단합니다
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

        {/* 최근 정산/환불 이벤트 배너 */}
        {room.settlement?.lastEventNotice && stage !== "SETTLED" && (
          <div className="mb-4 flex items-start gap-2 rounded-2xl border border-accent-blue/20 bg-accent-blue/5 px-4 py-3 text-xs text-ink-850">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent-blue" />
            <span>{room.settlement.lastEventNotice}</span>
          </div>
        )}

        {/* STAGE 0: 모집 중(RECRUITING) — Lock-Before-Pay 인원 확정 게이트 */}
        {isRecruiting && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="flex flex-col justify-between rounded-2xl border border-sand-200/90 bg-sand-50 p-5 lg:col-span-2">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-900">
                      <Users className="h-4 w-4 text-accent-blue" />
                      STEP 1. 출발 인원 확정 (모집 마감 후 예치 시작)
                    </span>
                    <span className="tnum rounded-full border border-sand-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-700">
                      현재 {room.currentCount} / 최대 {room.maxCapacity}명
                    </span>
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed text-ink-600">
                    정확한 1/N 금액 계산과 결제 꼬임 방지를 위해{" "}
                    <strong className="text-ink-900">
                      인원이 확정된 뒤에만 120% 안심 예치
                    </strong>
                    가 열립니다. 최대 {room.maxCapacity}명 방이더라도{" "}
                    <strong className="text-ink-900">
                      2명 이상 모이면 언제든 지금 인원으로 조기 마감
                    </strong>
                    하고 바로 출발할 수 있어요!
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2.5">
                  {isHost ? (
                    <button
                      type="button"
                      disabled={
                        room.members.length < 2 || busyAction === "lock_room"
                      }
                      onClick={() => void handleLockRoom()}
                      className="inline-flex items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-sand-300 disabled:text-ink-500"
                    >
                      {busyAction === "lock_room" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Lock className="h-4 w-4" />
                      )}
                      <span>
                        {room.members.length < 2
                          ? "최소 2명 이상 모여야 모집 마감 가능"
                          : `현재 ${room.members.length}명으로 모집 마감 & 정산 시작`}
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-xl border border-sand-200 bg-white px-4 py-2.5 text-xs font-medium text-ink-600">
                      <Lock className="h-3.5 w-3.5 text-ink-400" />
                      만석이 되거나 방장이 모집을 마감하면 120% 예치 버튼이
                      자동으로 활성화됩니다.
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-sand-200/80 bg-white p-5">
                <p className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  왜 인원 마감 후 결제하나요?
                </p>
                <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-500">
                  <li>
                    <strong className="text-ink-850">
                      미결제자 끼어들기 차단:
                    </strong>{" "}
                    마감 후에는 추가 입장이 잠겨 예치금이 꼬이지 않습니다
                  </li>
                  <li>
                    <strong className="text-ink-850">
                      2~3명 유연한 출발:
                    </strong>{" "}
                    4인 방이어도 3명이 합의하면 즉시 마감 후 출발 가능
                  </li>
                  <li>
                    <strong className="text-ink-850">
                      이탈 시 100% 환불:
                    </strong>{" "}
                    예치 중 누가 나가도 기예치금 전액 자동 환불 후 초기화
                  </li>
                </ul>
              </div>

              {/* 모집 중 단계에서도 방장이 정산 방식을 미리 선택·변경 가능 */}
              <div className="rounded-2xl border border-sand-200/80 bg-sand-50/80 p-3.5">
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-ink-700">
                    정산 방식 사전 설정
                  </span>
                  <span className="text-ink-400">
                    {isHost ? "인원 확정 전 자유 변경" : "방장이 선택한 방식"}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!canSwitchMode}
                    onClick={() => void handleSelectMode("HOST_CARD_ESCROW")}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left text-[11px] font-semibold transition",
                      isHostEscrow
                        ? "border-ink-900 bg-ink-900 text-white"
                        : "border-sand-200 bg-white text-ink-600 hover:border-sand-300",
                      !canSwitchMode && !isHostEscrow && "cursor-not-allowed opacity-55"
                    )}
                  >
                    방장 본인카드
                  </button>
                  <button
                    type="button"
                    disabled={!canSwitchMode}
                    onClick={() => void handleSelectMode("VIRTUAL_CARD")}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left text-[11px] font-semibold transition",
                      !isHostEscrow
                        ? "border-ink-900 bg-ink-900 text-white"
                        : "border-sand-200 bg-white text-ink-600 hover:border-sand-300",
                      !canSwitchMode && isHostEscrow && "cursor-not-allowed opacity-55"
                    )}
                  >
                    1회용 가상카드
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STAGE 1: 인원 확정 완료(MATCHED) & IDLE / DEPOSIT_COLLECTING */}
        {!isRecruiting &&
          (stage === "IDLE" || stage === "DEPOSIT_COLLECTING") && (
            <div className="space-y-4">
              {/* 방장 선택형 에스크로 투트랙 세그먼트 전환 탭 */}
              <div className="rounded-2xl border border-sand-200/80 bg-sand-50/80 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-bold text-ink-700">
                    정산 트랙 선택{" "}
                    <span className="font-medium text-ink-400">
                      {canSwitchMode
                        ? "(방장 선택 · 첫 예치 전 자유 전환)"
                        : heldDeposits.length > 0
                          ? "(예치 진행 중 트랙 잠금)"
                          : "(방장이 선택한 정산 방식)"}
                    </span>
                  </span>
                  {busyAction === "select_mode" && (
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
                      !canSwitchMode &&
                        !isHostEscrow &&
                        "cursor-not-allowed opacity-55"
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
                        동승자만 120% 예치(방장 선결제 0원) → 영수증 확인 시
                        방장 계좌 즉시 입금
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
                      !canSwitchMode &&
                        isHostEscrow &&
                        "cursor-not-allowed opacity-55"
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
                        방장 포함 전원 120% 예치 → 1회용 가상카드 번호 복사 결제
                        → 차액 자동 환급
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
                          ? `STEP 2. 동승자 120% 안심 예치 (${lockedMemberCount}인 확정 · 방장 선결제 0원)`
                          : `STEP 2. 전원 120% 사전 예치 (${lockedMemberCount}인 확정)`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="tnum rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                          실보관 {collectedEscrowAmount.toLocaleString("ko-KR")}
                          원
                        </span>
                        <span className="tnum rounded-full border border-sand-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-700">
                          {paidRequiredCount} / {requiredPayerIds.length}명 완료
                        </span>
                      </div>
                    </div>

                    <p className="mt-2 text-xs leading-relaxed text-ink-600">
                      {isHostEscrow ? (
                        <>
                          확정 인원{" "}
                          <strong className="text-ink-900">
                            {lockedMemberCount}명
                          </strong>{" "}
                          기준 동승자 1인 예치금은{" "}
                          <strong className="tnum text-accent-blue">
                            {preDepositPerPerson.toLocaleString("ko-KR")}원
                          </strong>
                          입니다.{" "}
                          {unpaidMembers.length > 0 ? (
                            <>
                              미예치 인원(
                              <strong className="text-ink-900">
                                {unpaidMembers
                                  .map((m) => m.nickname)
                                  .join(", ")}
                              </strong>
                              )까지 모두 예치하면 방장님 본인카드 결제 단계로
                              넘어갑니다.
                            </>
                          ) : null}
                        </>
                      ) : (
                        <>
                          확정 인원{" "}
                          <strong className="text-ink-900">
                            {lockedMemberCount}명
                          </strong>{" "}
                          전원이{" "}
                          <strong className="tnum text-accent-blue">
                            1인 {preDepositPerPerson.toLocaleString("ko-KR")}원
                          </strong>
                          (총 {preDepositTotal.toLocaleString("ko-KR")}원)을
                          예치하면 방장 화면에 1회용 가상카드가 발급됩니다.
                        </>
                      )}
                    </p>

                    {/* 멤버별 실제 원장(HELD) 기준 예치 현황 칩 */}
                    <div className="mt-3.5 flex flex-wrap gap-1.5">
                      {room.members.map((member) => {
                        const isHostSkip =
                          isHostEscrow && member.userId === room.hostId;
                        const paid = heldUserIds.has(member.userId);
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
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                            )}
                            <span>{member.nickname}</span>
                            <span className="tnum text-[10px]">
                              {isHostSkip
                                ? "방장(선결제 0원)"
                                : paid
                                  ? `${preDepositPerPerson.toLocaleString("ko-KR")}원 보관`
                                  : "미예치"}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* 실사용 메인 액션 영역 (시연 단축 버튼과 100% 분리!) */}
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    {!isMember ? (
                      <span className="rounded-xl border border-sand-200 bg-white px-3.5 py-2.5 text-xs font-medium text-ink-500">
                        모집이 마감된 택시팟의 정산 현황입니다.
                      </span>
                    ) : isHostEscrow && isHost ? (
                      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent-blue/25 bg-white px-4 py-3">
                        <div className="text-xs">
                          <p className="font-bold text-ink-900">
                            방장님은 아직 결제하지 마세요! (선결제 0원)
                          </p>
                          <p className="mt-0.5 text-[11px] text-ink-500">
                            {unpaidMembers.length > 0
                              ? `${unpaidMembers.map((m) => m.nickname).join(", ")}님의 120% 예치가 완료되면 결제 안내가 뜹니다.`
                              : "동승자 예치 확인 중입니다."}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {stage === "IDLE" &&
                            heldDeposits.length === 0 &&
                            room.members.length < 4 && (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() => void handleReopenRoom()}
                                className="inline-flex items-center gap-1 rounded-xl border border-sand-300 bg-sand-50 px-3 py-1.5 text-[11px] font-semibold text-ink-700 transition hover:bg-sand-100 disabled:opacity-50"
                              >
                                <Unlock className="h-3 w-3" />
                                <span>모집 다시 열기</span>
                              </button>
                            )}
                          {heldDeposits.length > 0 && (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => void handleCancelSettlement(false)}
                              className="inline-flex items-center gap-1 rounded-xl border border-accent-amber/40 bg-accent-amber/5 px-3 py-1.5 text-[11px] font-semibold text-accent-amber transition hover:bg-accent-amber/10 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>예치 취소 · 전원 100% 환불</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : isMyPaymentRequired && !hasMyHeldDeposit ? (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => setPgOpen(true)}
                        className="inline-flex items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:opacity-50"
                      >
                        <CreditCard className="h-4 w-4" />
                        <span>
                          내 예치금{" "}
                          {preDepositPerPerson.toLocaleString("ko-KR")}원 안심
                          결제하기
                        </span>
                      </button>
                    ) : (
                      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Check className="h-4 w-4 text-emerald-600" />내
                          예치금 {preDepositPerPerson.toLocaleString("ko-KR")}원
                          에스크로 보관 중 · 나머지 인원 대기 중
                        </span>
                        <span className="text-[11px] text-emerald-700">
                          지금 방을 나가면 100% 자동 환불됩니다
                        </span>
                      </div>
                    )}

                    {/* 트랙 2에서 방장용 보조 제어(모집 재개 / 예치 취소) */}
                    {!isHostEscrow && isHost && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {stage === "IDLE" &&
                          heldDeposits.length === 0 &&
                          room.members.length < 4 && (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => void handleReopenRoom()}
                              className="inline-flex items-center gap-1 rounded-xl border border-sand-300 bg-white px-3 py-2 text-[11px] font-semibold text-ink-700 transition hover:bg-sand-50 disabled:opacity-50"
                            >
                              <Unlock className="h-3 w-3" />
                              <span>모집 다시 열기</span>
                            </button>
                          )}
                        {heldDeposits.length > 0 && (
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            onClick={() => void handleCancelSettlement(false)}
                            className="inline-flex items-center gap-1 rounded-xl border border-accent-amber/40 bg-white px-3 py-2 text-[11px] font-semibold text-accent-amber transition hover:bg-accent-amber/5 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>예치 취소 · 전원 100% 환불</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* 우측 리스크 헷징 & 이탈 환불 규칙 요약 */}
                <div className="rounded-2xl border border-sand-200/80 bg-white p-5">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
                    <Sparkles className="h-3.5 w-3.5 text-accent-amber" />
                    돈 꼬임 방지 안전 규칙
                  </p>
                  <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-500">
                    <li>
                      <strong className="text-ink-850">
                        예치 중 이탈 시 자동 환불:
                      </strong>{" "}
                      누구든 나가면 기존 예치금 100% 환불 후 안전 초기화
                    </li>
                    <li>
                      <strong className="text-ink-850">
                        전원 완료 후 임의 이탈 잠금:
                      </strong>{" "}
                      탑승 시작 후 임의 이탈 불가 (합의 취소 시 전원 환불)
                    </li>
                    <li>
                      <strong className="text-ink-850">
                        양방향 24시간 보호:
                      </strong>{" "}
                      영수증 미제출 시 동승자 예치금 100% 자동 취소·환불
                    </li>
                  </ul>
                </div>
              </div>

              {/* 발표·단독 테스트용 도우미 (실사용 CTA와 완전 분리!) */}
              {IS_DEMO_MODE && isMember && unpaidMembers.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-sand-300 bg-sand-50/70 px-4 py-3 text-xs">
                  <div className="flex items-center gap-2 text-ink-500">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-blue" />
                    <span className="text-[11px]">
                      <strong className="text-ink-700">
                        발표 · 단독 테스트 도우미
                      </strong>{" "}
                      — 여러 기기 없이 혼자 시연할 때만 미예치 인원(
                      {unpaidMembers.map((m) => m.nickname).join(", ")})의 예치를
                      일괄 완료합니다.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleDemoCompleteAllDeposits()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-accent-blue/35 bg-white px-3 py-1.5 text-[11px] font-semibold text-accent-blue transition hover:bg-accent-blue/5 disabled:opacity-50"
                  >
                    {busyAction === "demo_complete_all_deposits" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>
                      [시연 단축] 미예치자 {unpaidMembers.length}명 일괄 예치
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

        {/* STAGE 2 / 3 (트랙 1): 동승자 에스크로 보관 완료 → 방장 본인카드 결제 */}
        {stage === "HOST_ESCROW_READY" && room.settlement && (
          <HostEscrowCardWidget
            heldPayerCount={heldDeposits.length}
            collectedEscrowAmount={collectedEscrowAmount}
            preDepositPerPerson={preDepositPerPerson}
            hostPayoutAccountMasked={hostPayoutAccountMasked}
            isHost={isHost}
            isMember={isMember}
            boardingConfirmedAt={room.boardingConfirmedAt}
            cancelVotesCount={cancelVotesCount}
            majorityNeeded={majorityNeeded}
            hasVotedCancel={hasVotedCancel}
            busyAction={busyAction}
            onOpenReceiptOcr={() => setOcrOpen(true)}
            onConfirmBoarding={handleConfirmBoarding}
            onCancelSettlement={() => handleCancelSettlement(false)}
            onDisbandRoom={handleDisbandRoom}
            onToggleCancelVote={handleToggleCancelVote}
          />
        )}

        {/* STAGE 2 / 3 (트랙 2): 1회용 가상카드 발급 완료 */}
        {stage === "VIRTUAL_CARD_ISSUED" && room.settlement && (
          <VirtualCardWidget
            roomId={room.id}
            limitAmount={room.settlement.virtualCardLimit}
            collectedEscrowAmount={collectedEscrowAmount}
            virtualCardExpiresAt={room.settlement.virtualCardExpiresAt}
            isHost={isHost}
            isMember={isMember}
            boardingConfirmedAt={room.boardingConfirmedAt}
            cancelVotesCount={cancelVotesCount}
            majorityNeeded={majorityNeeded}
            hasVotedCancel={hasVotedCancel}
            busyAction={busyAction}
            onOpenReceiptOcr={() => setOcrOpen(true)}
            onConfirmBoarding={handleConfirmBoarding}
            onCancelSettlement={() => handleCancelSettlement(false)}
            onDisbandRoom={handleDisbandRoom}
            onToggleCancelVote={handleToggleCancelVote}
          />
        )}

        {/* STAGE 3.5: 이상 요금(쿠폰 할인/할증) 동승자 확인 · 이의제기 대기 */}
        {stage === "PENDING_ACK" && room.settlement && (
          <div className="space-y-4 rounded-3xl border border-amber-200 bg-amber-50/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="flex items-center gap-1.5 text-sm font-bold text-amber-900">
                  <AlertCircle className="h-4 w-4 text-accent-amber" />
                  <span>이상 요금 확인 대기 (이의 제기 윈도우 15분)</span>
                </h4>
                <p className="mt-1 text-xs text-amber-800">
                  제출 요금{" "}
                  <strong className="tnum">
                    {(room.settlement.actualFare ?? 0).toLocaleString("ko-KR")}
                    원
                  </strong>{" "}
                  (1인{" "}
                  <strong className="tnum">
                    {(room.settlement.actualPerPerson ?? 0).toLocaleString(
                      "ko-KR"
                    )}
                    원
                  </strong>
                  ) · 사유:{" "}
                  <strong>
                    {room.settlement.fareAdjustmentReason ?? "할인/할증 조정"}
                  </strong>
                </p>
              </div>
              <span className="tnum rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 shadow-xs">
                확인 {(room.settlement.ackUserIds ?? []).length}명
              </span>
            </div>

            {isMember && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={
                    Boolean(busyAction) ||
                    (room.settlement.ackUserIds ?? []).includes(currentUserId)
                  }
                  onClick={() => void handleConfirmSettlementAck()}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-ink-900 px-4 py-3 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>
                    {(room.settlement.ackUserIds ?? []).includes(currentUserId)
                      ? "내 확인 완료 · 타 동승자 대기 중"
                      : "금액 확인 · 정산 확정 동의"}
                  </span>
                </button>

                {!isHost && (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      maxLength={80}
                      value={disputeReasonInput}
                      onChange={(e) => setDisputeReasonInput(e.target.value)}
                      placeholder="이의 사유 (예: 미터기 금액과 다름)"
                      className="min-w-0 flex-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs text-ink-900 outline-none focus:border-ink-900"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleRaiseDispute()}
                      className="shrink-0 rounded-xl border border-accent-amber bg-white px-3 py-2 text-xs font-semibold text-accent-amber transition hover:bg-accent-amber hover:text-white disabled:opacity-50"
                    >
                      이의 제기
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* STAGE 4 / 5: 영수증 OCR 정산 완료 + 동승자 매너 평가 */}
        {stage === "SETTLED" && room.settlement && (
          <SettlementResultView
            room={room}
            settlement={room.settlement}
            currentUserId={currentUserId}
            isMember={isMember}
            isHost={isHost}
            resetting={busyAction === "reset_demo"}
            onResetDemo={handleResetDemo}
            onRoomUpdated={onRoomUpdated}
          />
        )}

        {/* 투명한 개별 예치·환불 원장 이력 (환불/보관 건이 1건 이상일 때 표시) */}
        {deposits.length > 0 && stage !== "SETTLED" && (
          <div className="mt-4 rounded-2xl border border-sand-200/80 bg-white px-4 py-3">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-bold text-ink-700">
                <ReceiptText className="h-3.5 w-3.5 text-ink-400" />
                에스크로 입출금 원장 기록 ({deposits.length}건)
              </span>
              <span className="tnum font-semibold text-ink-500">
                현재 실보관 {collectedEscrowAmount.toLocaleString("ko-KR")}원
              </span>
            </div>
            <div className="space-y-1.5">
              {deposits
                .slice(-6)
                .reverse()
                .map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sand-50 px-3 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                          entry.status === "HELD"
                            ? "bg-emerald-100 text-emerald-800"
                            : entry.status === "REFUNDED"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-accent-blue/15 text-accent-blue"
                        )}
                      >
                        {entry.status === "HELD"
                          ? "보관중"
                          : entry.status === "REFUNDED"
                            ? "전액환불"
                            : "정산완료"}
                      </span>
                      <span className="font-semibold text-ink-850">
                        {entry.nickname}
                      </span>
                      <span className="text-ink-500">{entry.note}</span>
                    </div>
                    <span className="tnum font-bold text-ink-900">
                      {entry.status === "REFUNDED" ? "-" : "+"}
                      {entry.amount.toLocaleString("ko-KR")}원
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </BentoCard>

      {/* 모의 PG 선결제 모달 (본인 결제 전용) */}
      <MockPgPaymentModal
        open={pgOpen}
        onClose={() => setPgOpen(false)}
        mode={mode}
        routeLabel={routeLabel}
        memberCount={lockedMemberCount}
        estimatedFare={room.estimatedFare}
        preDepositPerPerson={preDepositPerPerson}
        preDepositTotal={preDepositTotal}
        onConfirmMyDeposit={handlePayMyDeposit}
      />

      {/* 영수증 이미지 업로드 모의 OCR 모달 */}
      <ReceiptOcrModal
        open={ocrOpen}
        onClose={() => setOcrOpen(false)}
        mode={mode}
        routeLabel={routeLabel}
        estimatedFare={room.estimatedFare}
        memberCount={lockedMemberCount}
        onSubmitSettlement={handleSubmitOcrReceipt}
      />
    </>
  );
}
