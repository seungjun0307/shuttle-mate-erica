"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Landmark,
  Loader2,
  Lock,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type { SettlementMode } from "@/lib/settlement";

interface MockPgPaymentModalProps {
  open: boolean;
  onClose: () => void;
  mode: SettlementMode;
  routeLabel: string;
  memberCount: number;
  estimatedFare: number;
  preDepositPerPerson: number;
  preDepositTotal: number;
  onConfirmMyDeposit: () => Promise<void>;
  onConfirmDemoAllDeposits: () => Promise<void>;
}

type MockMethodId = "paymoney" | "card" | "account";

const MOCK_PAYMENT_METHODS: ReadonlyArray<{
  id: MockMethodId;
  title: string;
  subtitle: string;
  icon: typeof Wallet;
}> = [
  {
    id: "paymoney",
    title: "에리카 페이머니 (시연용)",
    subtitle: "모의 잔액 50,000원 · 즉시 에스크로 예치",
    icon: Wallet,
  },
  {
    id: "card",
    title: "모의 체크카드 (···· 1234)",
    subtitle: "테스트 전용 결제수단 · 차액 자동 취소/재결제",
    icon: CreditCard,
  },
  {
    id: "account",
    title: "모의 간편 계좌 (에리카뱅크)",
    subtitle: "실제 계좌 미연동 · 100% 로컬 시뮬레이션",
    icon: Landmark,
  },
];

export function MockPgPaymentModal({
  open,
  onClose,
  mode,
  routeLabel,
  memberCount,
  estimatedFare,
  preDepositPerPerson,
  preDepositTotal,
  onConfirmMyDeposit,
  onConfirmDemoAllDeposits,
}: MockPgPaymentModalProps) {
  const isHostEscrow = mode === "HOST_CARD_ESCROW";
  const passengerCount = Math.max(1, memberCount - 1);
  const [method, setMethod] = useState<MockMethodId>("paymoney");
  const [processingMode, setProcessingMode] = useState<
    null | "single" | "all"
  >(null);
  const [doneStep, setDoneStep] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProcessingMode(null);
    setDoneStep(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !processingMode) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, processingMode, onClose]);

  if (!open) return null;

  const basePerPerson = Math.round(estimatedFare / Math.max(1, memberCount));
  const bufferPerPerson = Math.max(0, preDepositPerPerson - basePerPerson);

  const runPayment = async (mode: "single" | "all") => {
    if (processingMode) return;
    setProcessingMode(mode);

    // 실제 PG 승인 체감을 주는 짧은 시뮬레이션 딜레이
    await new Promise((resolve) => setTimeout(resolve, 850));

    try {
      if (mode === "single") {
        await onConfirmMyDeposit();
      } else {
        await onConfirmDemoAllDeposits();
      }
      setDoneStep(true);
      setTimeout(() => {
        setProcessingMode(null);
        onClose();
      }, 650);
    } catch {
      setProcessingMode(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mock-pg-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => !processingMode && onClose()}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-t-3xl border border-sand-200 bg-white shadow-2xl animate-fade-up sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-sand-200/80 px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-blue/10 px-2.5 py-0.5 text-[10px] font-bold text-accent-blue">
                <Lock className="h-3 w-3" />
                시연용 모의 PG
              </span>
              <span className="text-[11px] font-medium text-ink-400">
                실결제 없음
              </span>
            </div>
            <h2
              id="mock-pg-title"
              className="mt-1.5 text-base font-bold tracking-ko-tight text-ink-900"
            >
              120% 안심 사전 예치 결제
            </h2>
            <p className="mt-0.5 text-xs text-ink-500">{routeLabel}</p>
          </div>
          <button
            type="button"
            disabled={Boolean(processingMode)}
            onClick={onClose}
            aria-label="모의 결제창 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-500 transition hover:bg-sand-100 hover:text-ink-900 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5 sm:px-6">
          {doneStep ? (
            <div className="flex flex-col items-center justify-center py-10 text-center animate-fade-up">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <h3 className="mt-3.5 text-base font-bold text-ink-900">
                안심 에스크로 예치 완료!
              </h3>
              <p className="mt-1 text-xs text-ink-500">
                {isHostEscrow
                  ? "에스크로 보관 완료! 방장님이 본인 카드로 결제 후 영수증을 스캔하면 자동 정산됩니다."
                  : "모인 예치금으로 방장용 1회용 가상카드를 준비합니다."}
              </p>
            </div>
          ) : (
            <>
              {/* 결제 금액 명세 */}
              <div className="rounded-2xl border border-sand-200/80 bg-sand-50 p-4">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-ink-500">
                    1인 사전 예치 금액
                  </span>
                  <div className="flex items-baseline gap-0.5">
                    <span className="tnum text-2xl font-bold tracking-tight text-ink-900">
                      {preDepositPerPerson.toLocaleString("ko-KR")}
                    </span>
                    <span className="text-xs font-semibold text-ink-600">원</span>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5 border-t border-sand-200/80 pt-3 text-[11px] text-ink-500">
                  <div className="flex justify-between">
                    <span>
                      예상 미터기 운임 ({estimatedFare.toLocaleString("ko-KR")}원
                      ÷ {memberCount}인)
                    </span>
                    <span className="tnum font-medium text-ink-700">
                      {basePerPerson.toLocaleString("ko-KR")}원
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>교통 정체 대비 여유분 (+20%)</span>
                    <span className="tnum font-medium text-accent-blue">
                      +{bufferPerPerson.toLocaleString("ko-KR")}원
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>플랫폼 중개 수수료 (비영리 1/N)</span>
                    <span className="tnum font-semibold text-emerald-700">
                      0원
                    </span>
                  </div>
                </div>
              </div>

              {/* 모의 결제 수단 선택 */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-ink-700">
                  모의 결제수단 선택
                </span>
                {MOCK_PAYMENT_METHODS.map((item) => {
                  const Icon = item.icon;
                  const active = method === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={Boolean(processingMode)}
                      onClick={() => setMethod(item.id)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.99]",
                        active
                          ? "border-ink-900 bg-sand-50 shadow-xs"
                          : "border-sand-200 bg-white hover:border-sand-300"
                      )}
                    >
                      <div
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                          active
                            ? "bg-ink-900 text-white"
                            : "bg-sand-100 text-ink-600"
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-ink-900">
                          {item.title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-ink-500">
                          {item.subtitle}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "h-4 w-4 shrink-0 rounded-full border-2 transition",
                          active
                            ? "border-ink-900 bg-ink-900 shadow-[inset_0_0_0_3px_white]"
                            : "border-sand-300 bg-white"
                        )}
                      />
                    </button>
                  );
                })}
              </div>

              {/* 안전 안내 */}
              <p className="flex items-start gap-1.5 rounded-xl bg-emerald-50/70 px-3 py-2.5 text-[11px] leading-relaxed text-emerald-800">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  {isHostEscrow ? (
                    <>
                      방장 개인 계좌로 바로 송금되지 않고{" "}
                      <strong>플랫폼 에스크로에 안전 보관</strong>됩니다. 하차
                      후 영수증 확인 시 실요금 1/N만 방장 계좌로 정산되며,{" "}
                      <strong>24시간 미제출 시 100% 자동 환불</strong>됩니다.
                    </>
                  ) : (
                    <>
                      방장 개인 계좌로 송금되지 않고{" "}
                      <strong>
                        총 {preDepositTotal.toLocaleString("ko-KR")}원 한도
                        1회용 가상카드
                      </strong>
                      로 예치되며, 하차 후 실결제 차액은 자동 환급됩니다.
                    </>
                  )}
                </span>
              </p>

              {/* 결제 액션 */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(processingMode)}
                  onClick={() => void runPayment("single")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 py-3.5 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:opacity-60"
                >
                  {processingMode === "single" && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  <span>
                    {processingMode === "single"
                      ? "안심 에스크로 승인 중..."
                      : `${preDepositPerPerson.toLocaleString("ko-KR")}원 모의 선결제하기`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(processingMode)}
                  onClick={() => void runPayment("all")}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-sand-300 bg-sand-50 py-2.5 text-[11px] font-semibold text-ink-700 transition hover:bg-sand-100 active:scale-[0.98] disabled:opacity-60"
                >
                  {processingMode === "all" && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>
                    {processingMode === "all"
                      ? "전원 예치 시뮬레이션 중..."
                      : isHostEscrow
                        ? `발표 시연용 · 동승자 ${passengerCount}명 전원 예치 일괄 완료`
                        : `발표 시연용 · 참여자 ${memberCount}명 전원 일괄 선결제 완료`}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
