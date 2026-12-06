"use client";

import { useState } from "react";
import { Loader2, MailCheck } from "lucide-react";
import { formatMmSs, useCountdownSeconds } from "@/hooks/useCountdown";

interface EmailOtpStepProps {
  purpose: "REGISTER" | "RESET";
  email: string;
  onEmailChange: (v: string) => void;
  otpCode: string;
  onOtpChange: (v: string) => void;
  onError: (message: string | null) => void;
}

const RESEND_COOLDOWN_SEC = 60;

export function EmailOtpStep({
  purpose,
  email,
  onEmailChange,
  otpCode,
  onOtpChange,
  onError,
}: EmailOtpStepProps) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [resendAtMs, setResendAtMs] = useState<number | null>(null);
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [delivered, setDelivered] = useState(false);

  const expireLeft = useCountdownSeconds(expiresAtMs);
  const resendLeft = useCountdownSeconds(resendAtMs);

  const sendOtp = async () => {
    if (busy || resendLeft > 0) return;
    onError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, purpose }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        delivered?: boolean;
        demoCode?: string;
        expiresAt?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        onError(payload?.message ?? "인증번호 발송에 실패했습니다.");
        return;
      }
      setSent(true);
      setDelivered(Boolean(payload.delivered));
      setDemoCode(payload.demoCode ?? null);
      setExpiresAtMs(
        payload.expiresAt ? Date.parse(payload.expiresAt) : Date.now() + 300_000
      );
      setResendAtMs(Date.now() + RESEND_COOLDOWN_SEC * 1000);
    } catch {
      onError("네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label
          htmlFor="otp-email"
          className="block text-xs font-semibold text-ink-700"
        >
          한양대 ERICA 이메일 (@hanyang.ac.kr)
        </label>
        <div className="mt-1 flex gap-1.5">
          <input
            id="otp-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="student@hanyang.ac.kr"
            className="min-w-0 flex-1 rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
          />
          <button
            type="button"
            onClick={() => void sendOtp()}
            disabled={busy || resendLeft > 0 || !email.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-ink-900 px-3 py-2 text-[11px] font-semibold text-white transition hover:bg-ink-700 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>
              {resendLeft > 0
                ? `재발송 ${resendLeft}초`
                : sent
                  ? "인증번호 재발송"
                  : "인증번호 받기"}
            </span>
          </button>
        </div>
      </div>

      {sent && (
        <>
          <p className="flex items-center gap-1.5 text-[11px] text-ink-500">
            <MailCheck className="h-3.5 w-3.5 text-emerald-600" />
            {delivered
              ? "학교 메일로 인증번호를 보냈습니다."
              : "시연 모드: 메일 서버가 연결되지 않아 아래에 인증번호를 표시합니다."}
          </p>

          {demoCode && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
              <span className="font-medium">시연용 인증번호</span>
              <span className="tnum font-bold tracking-widest">{demoCode}</span>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="otp-code"
                className="block text-xs font-semibold text-ink-700"
              >
                6자리 인증번호
              </label>
              <span className="tnum text-[11px] font-semibold text-accent-amber">
                {expireLeft > 0
                  ? `남은 시간 ${formatMmSs(expireLeft)}`
                  : "인증번호가 만료되었습니다. 재발송해 주세요."}
              </span>
            </div>
            <input
              id="otp-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={otpCode}
              onChange={(e) => onOtpChange(e.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              className="tnum mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs tracking-widest outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
            />
          </div>
        </>
      )}
    </div>
  );
}
