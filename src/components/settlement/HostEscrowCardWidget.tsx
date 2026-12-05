"use client";

import {
  CheckCircle2,
  Clock,
  Landmark,
  Loader2,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Vote,
  XCircle,
} from "lucide-react";

interface HostEscrowCardWidgetProps {
  heldPayerCount: number;
  collectedEscrowAmount: number;
  preDepositPerPerson: number;
  hostPayoutAccountMasked: string;
  isHost: boolean;
  isMember: boolean;
  boardingConfirmedAt: string | null;
  cancelVotesCount: number;
  majorityNeeded: number;
  hasVotedCancel: boolean;
  busyAction: string | null;
  onOpenReceiptOcr: () => void;
  onConfirmBoarding: () => Promise<void>;
  onCancelSettlement: () => Promise<void>;
  onDisbandRoom: () => Promise<void>;
  onToggleCancelVote: () => Promise<void>;
}

export function HostEscrowCardWidget({
  heldPayerCount,
  collectedEscrowAmount,
  preDepositPerPerson,
  hostPayoutAccountMasked,
  isHost,
  isMember,
  boardingConfirmedAt,
  cancelVotesCount,
  majorityNeeded,
  hasVotedCancel,
  busyAction,
  onOpenReceiptOcr,
  onConfirmBoarding,
  onCancelSettlement,
  onDisbandRoom,
  onToggleCancelVote,
}: HostEscrowCardWidgetProps) {
  const cancelling = busyAction === "cancel_settlement";
  const disbanding = busyAction === "disband_room";
  const confirmingBoarding = busyAction === "confirm_boarding";
  const votingCancel = busyAction === "toggle_cancel_vote";
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      {/* 좌측: 원장 기반 에스크로 보관 확인 & 방장 정산 계좌 카드 */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F2622] via-[#173832] to-[#11191D] p-5 text-white shadow-floating sm:p-6 lg:col-span-3">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-emerald-400/15 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -left-10 h-44 w-44 rounded-full bg-accent-blue/20 blur-3xl"
        />

        <div className="relative flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold tracking-wide text-emerald-100">
                SHUTTLE MATE ESCROW
              </span>
              <span className="rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                카카오 T · 본인카드 최적화
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-white/55">
              개별 원장 확인 완료 · 임의 퇴장 잠금 · 미정산 위험 0% 보장
            </p>
          </div>

          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-emerald-300">
            <Landmark className="h-4 w-4" />
          </div>
        </div>

        {/* 실제 원장(HELD) 기준 보관 총액 */}
        <div className="relative mt-6">
          <span className="text-[11px] font-medium text-white/60">
            동승자 {heldPayerCount}명 실제 예치 보관금 (1인{" "}
            {preDepositPerPerson.toLocaleString("ko-KR")}원)
          </span>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="tnum text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {collectedEscrowAmount.toLocaleString("ko-KR")}
            </span>
            <span className="text-sm font-semibold text-emerald-200">원</span>
          </div>
        </div>

        {/* 방장 자동 입금 계좌 & 24시간 보호 정책 */}
        <div className="relative mt-5 grid grid-cols-1 gap-2.5 border-t border-white/10 pt-4 sm:grid-cols-2">
          <div className="rounded-2xl bg-white/10 px-3.5 py-2.5 backdrop-blur-sm">
            <span className="block text-[10px] text-white/55">
              방장 정산 입금 계좌 (시연용 마스킹)
            </span>
            <p className="tnum mt-0.5 text-xs font-semibold text-white">
              {hostPayoutAccountMasked}
            </p>
          </div>
          <div className="rounded-2xl bg-white/10 px-3.5 py-2.5 backdrop-blur-sm">
            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
              <Clock className="h-3 w-3" />
              양방향 자동 보호
            </span>
            <p className="mt-0.5 text-[11px] font-medium text-white/90">
              24시간 미제출 시 동승자 100% 자동 환불
            </p>
          </div>
        </div>
      </div>

      {/* 우측: 결제 진행 안내 & 영수증 OCR CTA + 탑승 전 운행 취소 */}
      <div className="flex flex-col justify-between rounded-3xl border border-sand-200/90 bg-sand-50 p-5 lg:col-span-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>
              {isHost
                ? "지금 본인 카드로 택시를 결제해 주세요"
                : "동승자 전원 예치가 완료됐어요"}
            </span>
          </div>

          <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-600">
            <li className="flex items-start gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
              <span>
                방장님은 별도 카드 등록 없이{" "}
                <strong>카카오 T에 등록된 본인 카드</strong>로 평소처럼
                결제합니다. (방장 선결제 0원)
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
              <span>
                하차 후 영수증을 스캔하면{" "}
                <strong>동승자 몫은 방장 계좌로 즉시 입금</strong>되고,{" "}
                <strong>남은 차액은 동승자에게 자동 환급</strong>됩니다.
              </span>
            </li>
          </ul>
        </div>

        <div className="mt-4 space-y-2 border-t border-sand-200/80 pt-3">
          {isHost ? (
            <>
              {boardingConfirmedAt ? (
                <div className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-100/80 px-3 py-2 text-[11px] font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>택시 탑승 확인 완료 · 합의 취소 잠금됨</span>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void onConfirmBoarding()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-emerald-600/35 bg-emerald-50 px-4 py-2 text-[11px] font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                >
                  {confirmingBoarding ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>택시 탑승 완료 (결제 진행 · 취소 잠금)</span>
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={onOpenReceiptOcr}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 px-4 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:opacity-50"
              >
                <ScanLine className="h-4 w-4" />
                <span>하차 완료 · 영수증 OCR 정산하기</span>
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void onCancelSettlement()}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-sand-300 bg-white px-2.5 py-2 text-[11px] font-semibold text-ink-600 transition hover:border-sand-400 hover:bg-sand-100 disabled:opacity-50"
                >
                  {cancelling ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3 w-3" />
                  )}
                  <span>예치만 초기화</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void onDisbandRoom()}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-accent-amber/40 bg-white px-2.5 py-2 text-[11px] font-semibold text-accent-amber transition hover:bg-accent-amber/10 disabled:opacity-50"
                >
                  {disbanding ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <XCircle className="h-3 w-3" />
                  )}
                  <span>방 해산 · 환불</span>
                </button>
              </div>
            </>
          ) : isMember ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2 rounded-2xl border border-sand-200 bg-white px-3.5 py-3 text-[11px] font-medium text-ink-600">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent-amber" />
                <span>
                  {boardingConfirmedAt
                    ? "택시 탑승이 확인되어 결제 진행 중입니다. 정산 기한(24시간) 내 미제출 시 100% 자동 환불됩니다."
                    : "탑승 전 합의 취소나 방장 응답 지연 시 동승자 합의 취소 투표를 누르면 100% 환불 후 방에서 나갈 수 있습니다."}
                </span>
              </div>
              {!boardingConfirmedAt && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void onToggleCancelVote()}
                  className={`inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border px-4 py-2.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                    hasVotedCancel
                      ? "border-accent-amber bg-accent-amber/10 text-accent-amber"
                      : "border-sand-300 bg-white text-ink-700 hover:border-accent-amber/50 hover:text-accent-amber"
                  }`}
                >
                  {votingCancel ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Vote className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {hasVotedCancel
                      ? `합의 취소 동의 중 · 철회 (${cancelVotesCount}/${majorityNeeded}명)`
                      : `합의 취소 / 방장 미응답 해산 (${cancelVotesCount}/${majorityNeeded}명)`}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-sand-200 bg-white px-3.5 py-3 text-[11px] font-medium text-ink-500">
              동승자 전원 예치 완료 · 방장 결제 대기 상태입니다.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
