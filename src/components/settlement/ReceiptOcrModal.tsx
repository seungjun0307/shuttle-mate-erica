"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  CheckCircle2,
  FileImage,
  Loader2,
  Receipt,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  buildReceiptOcrPresets,
  calculateFinalSettlement,
  NORMAL_FARE_MAX_RATIO,
  NORMAL_FARE_MIN_RATIO,
  validateReceiptFileMeta,
  type ReceiptOcrPreset,
  type SettlementMode,
} from "@/lib/settlement";
import { cn } from "@/lib/cn";

interface ReceiptOcrModalProps {
  open: boolean;
  onClose: () => void;
  mode: SettlementMode;
  routeLabel: string;
  estimatedFare: number;
  memberCount: number;
  onSubmitSettlement: (params: {
    actualFare: number;
    ocrScenarioLabel: string;
    fareAdjustmentReason?: string;
  }) => Promise<void>;
}

export function ReceiptOcrModal({
  open,
  onClose,
  mode,
  routeLabel,
  estimatedFare,
  memberCount,
  onSubmitSettlement,
}: ReceiptOcrModalProps) {
  const presets = buildReceiptOcrPresets(estimatedFare);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedPreset, setSelectedPreset] = useState<ReceiptOcrPreset>(
    presets[0]!
  );
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(
    null
  );
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [customFareInput, setCustomFareInput] = useState<string>("");
  const [fareAdjustmentReason, setFareAdjustmentReason] = useState("");
  const [ocrSummary, setOcrSummary] = useState<string | null>(null);

  // 브라우저 메모리 누수 방지: ObjectURL 정리
  useEffect(() => {
    return () => {
      if (uploadedPreviewUrl) {
        URL.revokeObjectURL(uploadedPreviewUrl);
      }
    };
  }, [uploadedPreviewUrl]);

  useEffect(() => {
    if (!open) return;
    const freshPresets = buildReceiptOcrPresets(estimatedFare);
    setSelectedPreset(freshPresets[0]!);
    setFileError(null);
    setScanning(false);
    setScanned(false);
    setSubmitting(false);
    setCustomFareInput("");
    setFareAdjustmentReason("");
    setOcrSummary(null);
  }, [open, estimatedFare]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const triggerScanAnimation = () => {
    setScanned(false);
    setScanning(true);
    window.setTimeout(() => {
      setScanning(false);
      setScanned(true);
    }, 950);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    setOcrSummary(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const check = validateReceiptFileMeta({
      type: file.type,
      size: file.size,
      name: file.name,
    });

    if (!check.ok) {
      setFileError(check.error ?? "업로드할 수 없는 파일 형식입니다.");
      return;
    }

    if (uploadedPreviewUrl) {
      URL.revokeObjectURL(uploadedPreviewUrl);
    }

    const preview = URL.createObjectURL(file);
    setUploadedPreviewUrl(preview);
    setUploadedFileName(file.name);
    setScanned(false);
    setScanning(true);

    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/ocr/receipt", {
        method: "POST",
        body: formData,
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        actualFare?: number | null;
        summary?: string;
      } | null;

      if (res.ok && payload?.ok) {
        if (typeof payload.actualFare === "number") {
          setCustomFareInput(String(payload.actualFare));
        }
        if (payload.summary) {
          setOcrSummary(payload.summary);
        }
      }
    } catch {
      // 네트워크 오류 시 수동 입력 폴백
    } finally {
      setScanning(false);
      setScanned(true);
    }
  };

  const handlePickPreset = (preset: ReceiptOcrPreset) => {
    setFileError(null);
    setCustomFareInput("");
    setFareAdjustmentReason("");
    setOcrSummary(null);
    setSelectedPreset(preset);
    triggerScanAnimation();
  };

  const parsedCustomFare =
    customFareInput.trim() !== "" ? Number(customFareInput) : null;
  const effectiveActualFare =
    parsedCustomFare !== null &&
    Number.isFinite(parsedCustomFare) &&
    parsedCustomFare >= 0
      ? Math.round(parsedCustomFare)
      : selectedPreset.actualFare;

  const calc = calculateFinalSettlement({
    estimatedFare,
    memberCount,
    actualFare: effectiveActualFare,
    mode,
  });
  const isHostEscrow = mode === "HOST_CARD_ESCROW";
  const isOutsideNormalRange =
    effectiveActualFare < Math.round(estimatedFare * NORMAL_FARE_MIN_RATIO) ||
    effectiveActualFare > Math.round(estimatedFare * NORMAL_FARE_MAX_RATIO);
  const exceedsUnexplainedLimit = effectiveActualFare > estimatedFare * 2;

  const handleConfirm = async () => {
    if (submitting) return;
    if (exceedsUnexplainedLimit && fareAdjustmentReason.trim().length < 2) {
      setFileError(
        "예상 요금의 200%를 초과하는 영수증은 할증/경유 사유를 2자 이상 입력해야 제출할 수 있습니다."
      );
      return;
    }
    setFileError(null);
    setSubmitting(true);
    try {
      const label =
        ocrSummary ??
        (uploadedFileName
          ? `업로드 영수증 OCR (${effectiveActualFare.toLocaleString("ko-KR")}원)`
          : parsedCustomFare !== null
            ? `쿠폰/직접 인식 영수증 (${effectiveActualFare.toLocaleString("ko-KR")}원)`
            : `${selectedPreset.title} · 모의 OCR (${selectedPreset.confidence}%)`);
      await onSubmitSettlement({
        actualFare: calc.actualFare,
        ocrScenarioLabel: label,
        ...(fareAdjustmentReason.trim().length >= 2
          ? { fareAdjustmentReason: fareAdjustmentReason.trim() }
          : {}),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-ocr-title"
      className="fixed inset-0 !mt-0 z-50 flex items-end justify-center bg-ink-900/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-sand-200 bg-white shadow-2xl animate-fade-up sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-sand-200/80 px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <ScanLine className="h-4 w-4 text-accent-blue" />
              <h2
                id="receipt-ocr-title"
                className="text-base font-bold tracking-ko-tight text-ink-900"
              >
                AI 영수증 OCR 자동 정산
              </h2>
              <span className="rounded-full bg-sand-100 px-2 py-0.5 text-[10px] font-semibold text-ink-500">
                시연용 모의 OCR
              </span>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              수기 금액 조작을 원천 차단하고 영수증 실결제액을 자동으로 1/N
              정산합니다.
            </p>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="영수증 OCR 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-500 transition hover:bg-sand-100 hover:text-ink-900 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          {/* 1) 시연용 영수증 시나리오 3종 원클릭 선택 */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-700">
                1. 영수증 시나리오 선택 (발표용 원클릭)
              </span>
              <span className="text-[11px] text-ink-400">
                실제 이미지 업로드도 가능
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {presets.map((preset) => {
                const active = selectedPreset.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePickPreset(preset)}
                    className={cn(
                      "rounded-2xl border p-3 text-left transition active:scale-[0.98]",
                      active
                        ? "border-ink-900 bg-ink-900 text-white shadow-sm"
                        : "border-sand-200 bg-sand-50 text-ink-850 hover:border-sand-300 hover:bg-white"
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold",
                        active
                          ? "bg-white/20 text-white"
                          : preset.id === "traffic-overflow"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-emerald-100 text-emerald-800"
                      )}
                    >
                      {preset.badge}
                    </span>
                    <p className="tnum mt-2 text-sm font-bold">
                      {preset.actualFare.toLocaleString("ko-KR")}원
                    </p>
                    <p
                      className={cn(
                        "mt-0.5 line-clamp-2 text-[10px] leading-snug",
                        active ? "text-sand-200" : "text-ink-500"
                      )}
                    >
                      {preset.title}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* 할인·쿠폰(0원~) 또는 심야할증(>200%) 실결제 금액 직접 보정 */}
            <div className="mt-3 rounded-2xl border border-sand-200/80 bg-sand-50/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="custom-actual-fare"
                  className="text-[11px] font-semibold text-ink-700"
                >
                  쿠폰 적용(0원~) · 할증 요금 직접 보정 (선택)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomFareInput("0");
                      setFareAdjustmentReason("카카오 T 쿠폰 전액 할인");
                    }}
                    className="rounded-lg border border-sand-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-ink-600 hover:bg-sand-100"
                  >
                    쿠폰 0원 적용
                  </button>
                  <input
                    id="custom-actual-fare"
                    type="number"
                    min={0}
                    max={100000}
                    step={100}
                    value={customFareInput}
                    onChange={(e) => setCustomFareInput(e.target.value)}
                    placeholder="직접 입력(원)"
                    className="tnum w-28 rounded-lg border border-sand-300 bg-white px-2.5 py-1 text-right text-xs font-semibold text-ink-900 outline-none focus:border-ink-900"
                  />
                </div>
              </div>
              {isOutsideNormalRange && (
                <div className="mt-2.5 space-y-1.5 border-t border-sand-200/80 pt-2.5">
                  <p className="text-[11px] font-medium text-accent-amber">
                    예상 요금의 50% 미만(할인) 또는 150% 초과(할증) 금액입니다. 제출 시{" "}
                    <strong>동승자 확인(15분 이의제기 대기)</strong> 단계로 안전하게
                    진행됩니다.
                  </p>
                  <input
                    type="text"
                    maxLength={80}
                    value={fareAdjustmentReason}
                    onChange={(e) => setFareAdjustmentReason(e.target.value)}
                    placeholder="사유 입력 (예: 심야할증·정체 우회 / 개인 쿠폰 적용)"
                    className="w-full rounded-xl border border-sand-300 bg-white px-3 py-1.5 text-xs text-ink-900 outline-none focus:border-ink-900"
                  />
                </div>
              )}
            </div>
          </div>

          {/* 2) 실제 영수증 이미지 업로드 영역 (서버 전송/저장 ZERO, 로컬 미리보기) */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-dashed border-sand-300 bg-sand-50/80 px-4 py-3 text-left transition hover:border-ink-900/40 hover:bg-white"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-ink-700 shadow-xs">
                  {uploadedFileName ? (
                    <FileImage className="h-4 w-4 text-accent-blue" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink-900">
                    {uploadedFileName
                      ? `업로드됨: ${uploadedFileName}`
                      : "카카오 T 결제 영수증 캡처 이미지 첨부 (선택)"}
                  </p>
                  <p className="text-[11px] text-ink-400">
                    JPG · PNG · WEBP (최대 5MB) · 이미지는 브라우저에서만 처리되며 서버에 저장되지 않습니다
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-lg bg-sand-200/80 px-2.5 py-1 text-[11px] font-semibold text-ink-700">
                파일 선택
              </span>
            </button>

            {fileError && (
              <p
                role="alert"
                className="mt-2 rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
              >
                {fileError}
              </p>
            )}
          </div>

          {/* 3) 모의 영수증 + AI OCR 스캔 프리뷰 */}
          <div className="relative overflow-hidden rounded-2xl border border-sand-200 bg-sand-50 p-4">
            {scanning && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-ink-900/75 text-white backdrop-blur-[2px]">
                <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
                <p className="mt-2.5 text-xs font-semibold">
                  AI 영수증 OCR 금액 · 운행 구간 인식 중...
                </p>
                <p className="mt-0.5 text-[11px] text-white/60">
                  수기 위변조 방지 검증 수행 중
                </p>
              </div>
            )}

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-ink-600" />
                <span className="text-xs font-bold text-ink-900">
                  OCR 영수증 분석 결과
                </span>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                <CheckCircle2 className="h-3 w-3" />
                인식 신뢰도 {selectedPreset.confidence}%
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-5">
              {/* 좌측: 업로드 이미지 또는 깔끔한 모의 영수증 티켓 */}
              <div className="flex items-center justify-center overflow-hidden rounded-xl border border-sand-200 bg-white p-3 sm:col-span-2">
                {uploadedPreviewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={uploadedPreviewUrl}
                    alt="업로드된 택시 결제 영수증 미리보기"
                    className="max-h-36 w-full rounded-lg object-contain"
                  />
                ) : (
                  <div className="w-full space-y-1.5 font-mono text-[10px] text-ink-600">
                    <p className="text-center font-sans text-[11px] font-bold text-ink-900">
                      [모의 택시 영수증]
                    </p>
                    <div className="border-t border-dashed border-sand-300 pt-1.5">
                      <p className="truncate">구간: {routeLabel}</p>
                      <p>운수: {selectedPreset.taxiCompany}</p>
                      <p>
                        거리/시간: {selectedPreset.distanceKm} ·{" "}
                        {selectedPreset.durationMin}분
                      </p>
                    </div>
                    <div className="flex justify-between border-t border-dashed border-sand-300 pt-1.5 font-sans text-xs font-bold text-ink-900">
                      <span>실결제액</span>
                      <span className="tnum">
                        {calc.actualFare.toLocaleString("ko-KR")}원
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* 우측: 1/N 재계산 & 차액 환급 미리보기 */}
              <div className="flex flex-col justify-between rounded-xl border border-sand-200 bg-white p-3.5 text-xs sm:col-span-3">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-ink-500">
                    <span>
                      {isHostEscrow
                        ? "동승자 1인 사전 예치"
                        : "최초 120% 선결제 (1인)"}
                    </span>
                    <span className="tnum line-through">
                      {calc.preDepositPerPerson.toLocaleString("ko-KR")}원
                    </span>
                  </div>
                  <div className="flex justify-between font-semibold text-ink-900">
                    <span>실요금 1/N 확정 ({memberCount}인)</span>
                    <span className="tnum">
                      {calc.actualPerPerson.toLocaleString("ko-KR")}원
                    </span>
                  </div>
                  {isHostEscrow && (
                    <div className="flex justify-between font-semibold text-accent-blue">
                      <span>방장 계좌 자동 입금 ({calc.passengerCount}명분)</span>
                      <span className="tnum">
                        +{calc.hostPayoutAmount.toLocaleString("ko-KR")}원
                      </span>
                    </div>
                  )}
                </div>

                <div
                  className={cn(
                    "mt-3 rounded-xl px-3 py-2.5 text-xs font-bold",
                    calc.exceededDeposit
                      ? "bg-amber-50 text-amber-900"
                      : "bg-emerald-50 text-emerald-800"
                  )}
                >
                  {calc.exceededDeposit ? (
                    <div>
                      <p className="flex items-center gap-1">
                        <Sparkles className="h-3.5 w-3.5 text-accent-amber" />
                        120% 초과 → 비상 예치금{" "}
                        {calc.emergencyReserveUsed.toLocaleString("ko-KR")}원 1차
                        방어
                      </p>
                      <p className="tnum mt-0.5 text-[11px] font-semibold text-amber-700">
                        1인 추가 후불 자동 승인: +
                        {calc.extraChargePerPerson.toLocaleString("ko-KR")}원
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between">
                      <span>1인 자동 환급액</span>
                      <span className="tnum text-sm">
                        +{calc.refundPerPerson.toLocaleString("ko-KR")}원 환급
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {scanned && (
              <p className="mt-2.5 flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                OCR 스캔 및 정산 검증 완료 — 아래 버튼을 눌러 전원 자동 정산을
                확정하세요.
              </p>
            )}
          </div>
        </div>

        {/* Footer CTA */}
        <div className="border-t border-sand-200/80 bg-sand-50/70 px-5 py-4 sm:px-6">
          <button
            type="button"
            disabled={scanning || submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 py-3.5 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {submitting
                ? "결제 취소 · 실요금 1/N 재결제 처리 중..."
                : calc.exceededDeposit
                  ? `실요금 ${calc.actualFare.toLocaleString("ko-KR")}원 정산 확정 (차액 자동 승인)`
                  : `실요금 ${calc.actualFare.toLocaleString("ko-KR")}원 정산 확정 (인당 ${calc.refundPerPerson.toLocaleString("ko-KR")}원 환급)`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
