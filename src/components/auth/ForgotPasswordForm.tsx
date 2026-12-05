"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { EmailOtpStep } from "@/components/auth/EmailOtpStep";
import { PasswordField } from "@/components/auth/PasswordField";
import { useToast } from "@/components/ui/ToastProvider";

export function ForgotPasswordForm() {
  const router = useRouter();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!/^\d{6}$/.test(otpCode)) {
      setError("이메일로 받은 6자리 인증번호를 입력해 주세요.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("새 비밀번호와 비밀번호 확인이 일치하지 않습니다.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otpCode, newPassword, confirmPassword }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.message ?? "비밀번호 재설정에 실패했습니다.");
        return;
      }
      showToast(
        "비밀번호가 재설정되었습니다. 새 비밀번호로 로그인해 주세요.",
        "success"
      );
      router.replace("/login");
    } catch {
      setError("네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="비밀번호 재설정"
      subtitle="가입한 학교 이메일로 인증번호를 받아 새 비밀번호를 설정합니다. 재설정하면 다른 기기의 로그인은 모두 해제됩니다."
      footer={
        <Link href="/login" className="font-semibold text-ink-900 underline">
          로그인으로 돌아가기
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <EmailOtpStep
          purpose="RESET"
          email={email}
          onEmailChange={setEmail}
          otpCode={otpCode}
          onOtpChange={setOtpCode}
          onError={setError}
        />

        <PasswordField
          id="reset-password"
          label="새 비밀번호"
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          placeholder="영문+숫자 8자 이상"
          showStrength
        />
        <PasswordField
          id="reset-password-confirm"
          label="새 비밀번호 확인"
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          placeholder="새 비밀번호를 한 번 더 입력"
          matchWith={newPassword}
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
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{busy ? "처리 중..." : "비밀번호 재설정"}</span>
        </button>
      </form>
    </AuthShell>
  );
}
