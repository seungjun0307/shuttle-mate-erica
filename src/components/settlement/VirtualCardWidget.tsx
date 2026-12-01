"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { copyTextToClipboard } from "@/lib/mobility";
import { generateMockVirtualCard } from "@/lib/settlement";

interface VirtualCardWidgetProps {
  roomId: string;
  limitAmount: number;
  collectedEscrowAmount: number;
  isHost: boolean;
  cancelling: boolean;
  onOpenReceiptOcr: () => void;
  onCancelSettlement: () => Promise<void>;
}

export function VirtualCardWidget({
  roomId,
  limitAmount,
  collectedEscrowAmount,
  isHost,
  cancelling,
  onOpenReceiptOcr,
  onCancelSettlement,
}: VirtualCardWidgetProps) {
  const { showToast } = useToast();
  const [revealCvc, setRevealCvc] = useState(false);
  const [copiedCard, setCopiedCard] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(30 * 60);

  const card = generateMockVirtualCard(roomId, limitAmount);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  const handleCopyCardNumber = async () => {
    const rawDigits = card.cardNumberFormatted.replace(/\s+/g, "");
    const ok = await copyTextToClipboard(rawDigits);
    setCopiedCard(true);
    setTimeout(() => setCopiedCard(false), 2200);
    showToast(
      ok
        ? "시연용 1회용 가상카드 번호가 복사되었습니다. (실결제 불가 테스트 번호)"
        : "카드번호 복사에 실패했습니다.",
      ok ? "success" : "warning"
    );
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      {/* 토스·애플 감도의 1회용 가상 법인 체크카드 */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1B1C1F] via-[#26282E] to-[#111214] p-5 text-white shadow-floating sm:p-6 lg:col-span-3">
        {/* 은은한 상단 빛 반사 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-white/[0.08] blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -left-10 h-44 w-44 rounded-full bg-accent-amber/20 blur-3xl"
        />

        <div className="relative flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tracking-wide text-sand-100">
                SHUTTLE MATE
              </span>
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-sand-200">
                1회용 가상카드
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-white/50">
              DEMO VIRTUAL CORPORATE DEBIT · 택시 결제 전용
            </p>
          </div>

          {/* 자체 제작 기하학 EMV 칩 SVG (외부 상표/로고 미사용) */}
          <svg
            aria-hidden="true"
            viewBox="0 0 40 30"
            className="h-7 w-9 text-amber-200/80"
            fill="none"
          >
            <rect
              x="1"
              y="1"
              width="38"
              height="28"
              rx="6"
              stroke="currentColor"
              strokeWidth="1.5"
              fill="currentColor"
              fillOpacity="0.14"
            />
            <path
              d="M1 11H14M26 11H39M1 19H14M26 19H39M14 1V29M26 1V29"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeOpacity="0.6"
            />
          </svg>
        </div>

        {/* 카드 번호 영역 (방장만 전체 노출 / 동승자는 마스킹 보안 뷰) */}
        <div className="relative mt-7">
          <div className="flex items-center justify-between gap-2">
            <p className="tnum font-mono text-base font-semibold tracking-[0.14em] text-white sm:text-lg">
              {isHost
                ? card.cardNumberFormatted
                : `4000 •••• •••• ${card.last4}`}
            </p>
            {isHost && (
              <button
                type="button"
                onClick={handleCopyCardNumber}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-white/12 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-white/20 active:scale-[0.97]"
              >
                {copiedCard ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedCard ? "복사됨" : "번호 복사"}</span>
              </button>
            )}
          </div>
        </div>

        {/* 하단 메타 (유효기간 · CVC · 한도 · 만료 타이머) */}
        <div className="relative mt-6 flex flex-wrap items-end justify-between gap-3 border-t border-white/10 pt-4">
          <div className="flex items-center gap-5">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-white/45">
                VALID THRU
              </span>
              <span className="tnum text-xs font-semibold text-white">
                {card.expiry}
              </span>
            </div>

            <div>
              <span className="block text-[10px] uppercase tracking-wider text-white/45">
                CVC
              </span>
              {isHost ? (
                <button
                  type="button"
                  onClick={() => setRevealCvc((prev) => !prev)}
                  className="tnum inline-flex items-center gap-1 text-xs font-semibold text-white transition hover:text-sand-200"
                >
                  <span>{revealCvc ? card.cvc : "•••"}</span>
                  {revealCvc ? (
                    <EyeOff className="h-3 w-3 text-white/60" />
                  ) : (
                    <Eye className="h-3 w-3 text-white/60" />
                  )}
                </button>
              ) : (
                <span className="tnum text-xs font-semibold text-white/60">
                  •••
                </span>
              )}
            </div>
          </div>

          <div className="text-right">
            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
              <Clock className="h-3 w-3" />
              <span className="tnum">
                {mm}:{ss} 후 자동 소멸
              </span>
            </span>
            <p className="tnum mt-0.5 text-sm font-bold text-white">
              한도 {limitAmount.toLocaleString("ko-KR")}원{" "}
              <span className="text-[10px] font-normal text-white/60">
                (실예치 {collectedEscrowAmount.toLocaleString("ko-KR")}원)
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* 우측 가이드 & 다음 단계 CTA */}
      <div className="flex flex-col justify-between rounded-3xl border border-sand-200/90 bg-sand-50 p-5 lg:col-span-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>
              {isHost
                ? "방장님 전용 결제 카드가 준비됐어요"
                : "방장님께 1회용 가상카드가 발급됐어요"}
            </span>
          </div>

          <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-600">
            <li className="flex items-start gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-900" />
              <span>
                우버·타다 등 카드번호 입력 가능 택시앱에서{" "}
                <strong>전용 1회용 가상카드</strong>로 결제해 방장 사비 부담과
                먹튀 위험이 0원입니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-900" />
              <span>
                하차 후 카카오 T 결제 영수증을 스캔하면{" "}
                <strong>AI OCR이 실결제액을 자동 인식</strong>해 차액을 즉시
                환급합니다.
              </span>
            </li>
          </ul>
        </div>

        <div className="mt-4 space-y-2 border-t border-sand-200/80 pt-3">
          {isHost ? (
            <>
              <button
                type="button"
                onClick={onOpenReceiptOcr}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 px-4 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98]"
              >
                <ScanLine className="h-4 w-4" />
                <span>하차 완료 · 영수증 OCR 정산하기</span>
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void onCancelSettlement()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-sand-300 bg-white px-4 py-2 text-[11px] font-semibold text-ink-600 transition hover:border-accent-amber/50 hover:bg-accent-amber/5 hover:text-accent-amber disabled:opacity-50"
              >
                {cancelling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                <span>탑승 전 운행 취소 · 카드 폐기 및 전원 환불</span>
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2 rounded-2xl border border-sand-200 bg-white px-3.5 py-3 text-[11px] font-medium text-ink-600">
              <Sparkles className="h-4 w-4 shrink-0 text-accent-amber" />
              <span>
                전원 예치가 완료되어 임의 퇴장이 제한됩니다. 방장이 하차 후
                영수증을 스캔하면 환급 영수증이 자동 반영됩니다.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
