"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { PasswordField } from "@/components/auth/PasswordField";
import { useUserSession } from "@/components/auth/UserSessionProvider";
import { useToast } from "@/components/ui/ToastProvider";
import type { AuthUserDTO } from "@/lib/rooms/types";

export function LoginForm() {
  const router = useRouter();
  const { applyAuthenticatedUser } = useUserSession();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, remember }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.user) {
        setError(payload?.message ?? "로그인에 실패했습니다.");
        return;
      }
      applyAuthenticatedUser(payload.user, payload.token);
      showToast(`${payload.user.nickname}님, 환영합니다!`, "success");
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
      title="로그인"
      subtitle="한양대 ERICA 학교 이메일 계정으로 로그인하세요."
      footer={
        <>
          아직 계정이 없으신가요?{" "}
          <Link href="/signup" className="font-semibold text-ink-900 underline">
            회원가입
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label
            htmlFor="login-email"
            className="block text-xs font-semibold text-ink-700"
          >
            학교 이메일
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="student@hanyang.ac.kr"
            className="mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
          />
        </div>

        <PasswordField
          id="login-password"
          label="비밀번호"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          placeholder="비밀번호"
        />

        <div className="flex items-center justify-between text-xs">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink-700">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-sand-300"
            />
            <span>로그인 상태 유지 (7일)</span>
          </label>
          <Link
            href="/forgot-password"
            className="font-medium text-ink-500 underline hover:text-ink-900"
          >
            비밀번호를 잊으셨나요?
          </Link>
        </div>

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
          <span>{busy ? "로그인 중..." : "로그인"}</span>
        </button>
      </form>
    </AuthShell>
  );
}
