"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { EmailOtpStep } from "@/components/auth/EmailOtpStep";
import { PasswordField } from "@/components/auth/PasswordField";
import { useUserSession } from "@/components/auth/UserSessionProvider";
import { useToast } from "@/components/ui/ToastProvider";
import type { AuthUserDTO } from "@/lib/rooms/types";
import { cn } from "@/lib/cn";

type NickState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok" }
  | { status: "taken"; reason: string };

export function SignupForm() {
  const router = useRouter();
  const { applyAuthenticatedUser } = useUserSession();
  const { showToast } = useToast();

  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [remember, setRemember] = useState(true);
  const [nick, setNick] = useState<NickState>({ status: "idle" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 닉네임 실시간 중복 확인 (입력 멈춘 뒤 400ms)
  useEffect(() => {
    const trimmed = nickname.trim();
    if (trimmed.length < 2) {
      setNick({ status: "idle" });
      return;
    }
    setNick({ status: "checking" });
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/auth/check-nickname?nickname=${encodeURIComponent(trimmed)}`,
          { cache: "no-store", signal: controller.signal }
        );
        const payload = (await res.json().catch(() => null)) as {
          available?: boolean;
          reason?: string | null;
        } | null;
        if (controller.signal.aborted) return;
        setNick(
          payload?.available
            ? { status: "ok" }
            : {
                status: "taken",
                reason: payload?.reason ?? "사용할 수 없는 닉네임입니다.",
              }
        );
      } catch {
        if (!controller.signal.aborted) setNick({ status: "idle" });
      }
    }, 400);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [nickname]);

  const goNext = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(otpCode)) {
      setError("이메일로 받은 6자리 인증번호를 입력해 주세요.");
      return;
    }
    setStep(2);
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password !== confirmPassword) {
      setError("비밀번호와 비밀번호 확인이 일치하지 않습니다.");
      return;
    }
    if (nick.status === "taken") {
      setError(nick.reason);
      return;
    }
    if (!agreed) {
      setError("개인정보 처리 안내에 동의해 주세요.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          otpCode,
          password,
          confirmPassword,
          nickname,
          remember,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.user) {
        const msg = payload?.message ?? "회원가입에 실패했습니다.";
        setError(msg);
        if (msg.includes("인증번호")) {
          setStep(1);
        }
        return;
      }
      applyAuthenticatedUser(payload.user, payload.token);
      showToast(
        `${payload.user.nickname}님, 한양대 ERICA 인증 가입이 완료되었습니다!`,
        "success"
      );
      router.replace("/");
      router.refresh();
    } catch {
      setError("네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="회원가입"
      subtitle="학교 이메일 인증 후 계정을 만들면 신뢰점수·이용 내역이 영구 보관됩니다."
      footer={
        <>
          이미 계정이 있으신가요?{" "}
          <Link href="/login" className="font-semibold text-ink-900 underline">
            로그인
          </Link>
        </>
      }
    >
      <ol className="mb-5 flex items-center gap-2 text-[11px] font-semibold">
        {[
          { n: 1, label: "학교 인증" },
          { n: 2, label: "계정 설정" },
        ].map((s) => (
          <li
            key={s.n}
            className={cn(
              "flex flex-1 items-center gap-1.5 rounded-xl px-2.5 py-1.5",
              step === s.n
                ? "bg-ink-900 text-white"
                : step > s.n
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-sand-100 text-ink-500"
            )}
          >
            <span className="tnum">{s.n}</span>
            <span>{s.label}</span>
          </li>
        ))}
      </ol>

      {step === 1 ? (
        <form onSubmit={goNext} className="space-y-4">
          <EmailOtpStep
            purpose="REGISTER"
            email={email}
            onEmailChange={setEmail}
            otpCode={otpCode}
            onOtpChange={setOtpCode}
            onError={setError}
          />
          {error && (
            <p
              role="alert"
              className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
            >
              {error}
            </p>
          )}
          <button
            type="submit"
            className="w-full rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white transition hover:bg-ink-700"
          >
            다음 단계
          </button>
        </form>
      ) : (
        <form onSubmit={handleRegister} className="space-y-3.5">
          <div>
            <label
              htmlFor="signup-nick"
              className="block text-xs font-semibold text-ink-700"
            >
              닉네임 (2~16자)
            </label>
            <input
              id="signup-nick"
              type="text"
              required
              maxLength={16}
              autoComplete="nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="예: 에리카컴공26"
              className="mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
            />
            <p
              className={cn(
                "mt-1 text-[11px] font-medium",
                nick.status === "ok"
                  ? "text-emerald-700"
                  : nick.status === "taken"
                    ? "text-accent-amber"
                    : "text-ink-400"
              )}
            >
              {nick.status === "checking" && "닉네임 확인 중..."}
              {nick.status === "ok" && "사용 가능한 닉네임입니다."}
              {nick.status === "taken" && nick.reason}
              {nick.status === "idle" &&
                "닉네임은 30일에 1회만 변경할 수 있습니다."}
            </p>
          </div>

          <PasswordField
            id="signup-password"
            label="비밀번호"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="영문+숫자 8자 이상"
            showStrength
          />
          <PasswordField
            id="signup-password-confirm"
            label="비밀번호 확인"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
            placeholder="비밀번호를 한 번 더 입력"
            matchWith={password}
          />

          <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-sand-50 px-3 py-2.5 text-[11px] leading-relaxed text-ink-600">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded border-sand-300"
            />
            <span>
              <strong className="text-ink-800">(필수)</strong> 인증 후 이메일
              원문은 저장하지 않으며, 단방향 해시와 마스킹 정보만 보관하고
              비밀번호는 복호화할 수 없는 형태로 암호화됨을 확인했습니다.
            </span>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-700">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-sand-300"
            />
            <span>가입 후 로그인 상태 유지 (7일)</span>
          </label>

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
            >
              {error}
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep(1);
              }}
              className="rounded-2xl border border-sand-300 bg-white px-4 py-3 text-xs font-semibold text-ink-700 transition hover:bg-sand-50"
            >
              이전
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{busy ? "가입 처리 중..." : "가입 완료"}</span>
            </button>
          </div>
        </form>
      )}
    </AuthShell>
  );
}
