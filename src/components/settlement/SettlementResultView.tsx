"use client";

import {
  ArrowDownLeft,
  BellRing,
  CheckCircle2,
  Crown,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { RoomDTO } from "@/lib/rooms/types";
import type { RoomSettlementDTO } from "@/lib/settlement";
import { getKstClock } from "@/lib/shuttle";
import { cn } from "@/lib/cn";

interface SettlementResultViewProps {
  room: RoomDTO;
  settlement: RoomSettlementDTO;
  currentUserId: string;
  resetting: boolean;
  onResetDemo: () => Promise<void>;
}

export function SettlementResultView({
  room,
  settlement,
  currentUserId,
  resetting,
  onResetDemo,
}: SettlementResultViewProps) {
  const isOverflow = settlement.extraChargePerPerson > 0;
  const actualFare = settlement.actualFare ?? room.estimatedFare;
  const actualPerPerson =
    settlement.actualPerPerson ??
    Math.round(actualFare / Math.max(1, room.members.length));
  const settledTime = settlement.settledAt
    ? getKstClock(new Date(settlement.settledAt)).formattedTime
    : getKstClock().formattedTime;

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
              <h4 className="mt-1.5 text-lg font-bold tracking-ko-tight text-ink-900">
                {isOverflow ? (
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
                기존 120% 선결제({settlement.preDepositPerPerson.toLocaleString("ko-KR")}원)
                자동 취소 후 실요금 1/N({actualPerPerson.toLocaleString("ko-KR")}원)으로
                재결제가 완료되었습니다.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={resetting}
            onClick={() => void onResetDemo()}
            className="inline-flex items-center gap-1 rounded-xl border border-sand-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-ink-700 shadow-xs transition hover:bg-sand-50 active:scale-[0.98] disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            <span>시연 초기화</span>
          </button>
        </div>

        {/* 3열 정산 수치 비교 */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-2xl bg-white/90 px-4 py-3">
            <span className="text-[11px] text-ink-400">
              STEP 1 · 최초 120% 선결제
            </span>
            <p className="tnum mt-1 text-sm font-semibold text-ink-500 line-through">
              {settlement.preDepositPerPerson.toLocaleString("ko-KR")}원
            </p>
            <span className="text-[10px] font-medium text-ink-400">
              매출 자동 취소 완료
            </span>
          </div>

          <div className="rounded-2xl bg-white/90 px-4 py-3">
            <span className="text-[11px] text-ink-400">
              STEP 4 · 실측 미터기 1/N ({room.members.length}인)
            </span>
            <p className="tnum mt-1 text-base font-bold text-ink-900">
              {actualPerPerson.toLocaleString("ko-KR")}원
            </p>
            <span className="tnum text-[10px] font-medium text-ink-500">
              총 실결제액 {actualFare.toLocaleString("ko-KR")}원 · 수수료 0원
            </span>
          </div>

          <div className="rounded-2xl bg-white/90 px-4 py-3">
            <span className="text-[11px] text-ink-400">
              STEP 5 · 최종 차액 정산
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
              방장 사비 부담 0원 · 1회용 카드 소멸
            </span>
          </div>
        </div>
      </div>

      {/* 토스 스타일 가상 계좌/카드 실시간 정산 내역 + 참여자별 정산표 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 모의 계좌 알림 피드 */}
        <div className="rounded-2xl border border-sand-200/90 bg-sand-50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h5 className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
              <BellRing className="h-3.5 w-3.5 text-accent-blue" />
              <span>모의 가상계좌 · 카드 정산 알림</span>
            </h5>
            <span className="tnum text-[10px] text-ink-400">
              KST {settledTime}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between rounded-xl bg-white px-3.5 py-2.5 border border-sand-200/70">
              <div>
                <p className="font-semibold text-ink-900">
                  1회용 가상카드(···{settlement.virtualCardLast4 ?? "0000"}) 결제
                </p>
                <p className="text-[10px] text-ink-400">
                  카카오 T 실결제 승인 · 사용 즉시 카드 자동 파기
                </p>
              </div>
              <span className="tnum font-semibold text-ink-700">
                {actualFare.toLocaleString("ko-KR")}원
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-white px-3.5 py-2.5 border border-sand-200/70">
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

            <div className="flex items-center justify-between rounded-xl bg-white px-3.5 py-2.5 border border-emerald-200/80">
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
              미입금·먹튀 0건
            </span>
          </div>

          <div className="space-y-2">
            {room.members.map((member) => {
              const isMe = member.userId === currentUserId;
              return (
                <div
                  key={member.userId}
                  className="flex items-center justify-between rounded-xl border border-sand-200/70 bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold",
                        member.role === "HOST"
                          ? "bg-ink-900 text-white"
                          : "bg-sand-200 text-ink-700"
                      )}
                    >
                      {member.role === "HOST" ? (
                        <Crown className="h-3 w-3" />
                      ) : (
                        member.nickname.slice(0, 1)
                      )}
                    </span>
                    <span className="font-semibold text-ink-900">
                      {member.nickname}
                    </span>
                    {isMe && (
                      <span className="rounded bg-ink-900 px-1 py-0.5 text-[9px] font-semibold text-white">
                        나
                      </span>
                    )}
                  </div>

                  <div className="tnum text-right">
                    <span className="font-bold text-ink-900">
                      {actualPerPerson.toLocaleString("ko-KR")}원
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
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
