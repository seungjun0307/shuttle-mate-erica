"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  KeyRound,
  Loader2,
  LogOut,
  MailCheck,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import {
  DEMO_PERSONAS,
  useUserSession,
} from "@/components/auth/UserSessionProvider";
import { useToast } from "@/components/ui/ToastProvider";
import type { AuthUserDTO } from "@/lib/rooms/types";
import { computeEffectiveTrust, fetchUserTrustBonus } from "@/lib/trust";
import { cn } from "@/lib/cn";

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
}

type ModalTab = "profile" | "auth" | "demo";
type AuthSubTab = "login" | "register";

export function ProfileModal({ open, onClose }: ProfileModalProps) {
  const router = useRouter();
  const {
    user,
    canChangeNickname,
    updateProfile,
    applyAuthenticatedUser,
    logoutAccount,
    switchDemoPersona,
    refreshTrust,
  } = useUserSession();
  const { showToast } = useToast();

  const [tab, setTab] = useState<ModalTab>("profile");
  const [authSubTab, setAuthSubTab] = useState<AuthSubTab>("login");

  // 내 프로필 상태
  const [nickname, setNickname] = useState(user.nickname);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [personaBonuses, setPersonaBonuses] = useState<Record<string, number>>(
    {}
  );

  // 정식 로그인 / 회원가입 상태
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authNickname, setAuthNickname] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [demoOtpPreview, setDemoOtpPreview] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // 관리자 진입 상태
  const [adminPasskey, setAdminPasskey] = useState("");
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);

  const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

  useEffect(() => {
    if (open) {
      setNickname(user.nickname);
      setEmail("");
      setFormError(null);
      setAuthError(null);
      setAdminError(null);
    }
  }, [open, user.nickname]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void refreshTrust();

    void Promise.all(
      DEMO_PERSONAS.map(async (persona) => {
        const bonus = await fetchUserTrustBonus(
          persona.userId,
          controller.signal
        );
        return [persona.userId, bonus] as const;
      })
    ).then((entries) => {
      if (controller.signal.aborted) return;
      const next: Record<string, number> = {};
      for (const [id, bonus] of entries) {
        if (bonus !== null) next[id] = bonus;
      }
      setPersonaBonuses(next);
    });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleProfileSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await updateProfile({ nickname, email });
      if (!res.ok) {
        setFormError(res.error ?? "프로필 저장에 실패했습니다.");
        return;
      }
      showToast("에리카 학우 프로필이 저장되었습니다.", "success");
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSendOtp = async () => {
    if (authBusy) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: authEmail }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        delivered?: boolean;
        demoCode?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        setAuthError(payload?.message ?? "인증번호 발송에 실패했습니다.");
        return;
      }

      setOtpSent(true);
      setDemoOtpPreview(payload.demoCode ?? null);
      showToast(
        payload.delivered
          ? "한양대 이메일로 6자리 인증번호가 발송되었습니다."
          : "시연 모드 인증번호가 발급되었습니다.",
        "success"
      );
    } catch {
      setAuthError("네트워크 오류가 발생했습니다.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: authEmail,
          otpCode,
          password: authPassword,
          nickname: authNickname,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.user) {
        setAuthError(payload?.message ?? "회원가입에 실패했습니다.");
        return;
      }

      applyAuthenticatedUser(payload.user, payload.token);
      showToast(
        `${payload.user.nickname}님, 한양대 ERICA 정식 인증 가입이 완료되었습니다!`,
        "success"
      );
      onClose();
    } catch {
      setAuthError("회원가입 중 네트워크 오류가 발생했습니다.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: authEmail,
          password: authPassword,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.user) {
        setAuthError(payload?.message ?? "로그인에 실패했습니다.");
        return;
      }

      applyAuthenticatedUser(payload.user, payload.token);
      showToast(`${payload.user.nickname}님으로 로그인했습니다.`, "success");
      onClose();
    } catch {
      setAuthError("로그인 중 네트워크 오류가 발생했습니다.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (adminBusy) return;
    setAdminError(null);
    setAdminBusy(true);
    try {
      const res = await fetch("/api/auth/admin-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passkey: adminPasskey }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.user) {
        setAdminError(payload?.message ?? "관리자 인증에 실패했습니다.");
        return;
      }

      applyAuthenticatedUser(payload.user, payload.token);
      showToast("관리자 모드로 로그인했습니다. 콘솔로 이동합니다.", "success");
      onClose();
      router.push("/admin");
    } catch {
      setAdminError("관리자 로그인 중 네트워크 오류가 발생했습니다.");
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-sand-200 bg-white shadow-2xl animate-fade-up sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-sand-200/80 px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <UserRound className="h-4 w-4 text-ink-700" />
              <h2
                id="profile-modal-title"
                className="text-base font-bold tracking-ko-tight text-ink-900"
              >
                에리카 계정 · 프로필
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              원문 이메일·비밀번호는 단방향 해싱 후 폐기해 관리자도 열람할 수 없습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="프로필 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-500 transition hover:bg-sand-100 hover:text-ink-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 상단 세그먼트 탭 */}
        <div className="border-b border-sand-200/70 bg-sand-50/70 px-5 py-2.5 sm:px-6">
          <div className="grid grid-cols-3 gap-1 rounded-2xl bg-sand-200/70 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTab("profile")}
              className={cn(
                "rounded-xl py-1.5 transition",
                tab === "profile"
                  ? "bg-white text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-800"
              )}
            >
              내 프로필
            </button>
            <button
              type="button"
              onClick={() => setTab("auth")}
              className={cn(
                "rounded-xl py-1.5 transition",
                tab === "auth"
                  ? "bg-white text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-800"
              )}
            >
              학교 인증·로그인
            </button>
            <button
              type="button"
              onClick={() => setTab("demo")}
              className={cn(
                "rounded-xl py-1.5 transition",
                tab === "demo"
                  ? "bg-white text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-800"
              )}
            >
              시연·관리자
            </button>
          </div>
        </div>

        {tab === "profile" && (
          <form
            onSubmit={handleProfileSubmit}
            className="space-y-4 px-5 py-5 sm:px-6"
          >
            <div className="flex items-center justify-between rounded-2xl border border-sand-200/80 bg-sand-50 px-4 py-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-900">
                  <BadgeCheck className="h-4 w-4 text-accent-blue" />
                  <span>{user.nickname}</span>
                  {user.isAuthenticated && (
                    <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                      {user.role === "ADMIN" ? "관리자" : "정식 인증"}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-ink-500">
                  인증 메일: {user.maskedEmail}
                </p>
              </div>
              <div className="text-right">
                <span className="text-[11px] text-ink-400">신뢰점수</span>
                <p className="tnum text-sm font-bold text-emerald-700">
                  {user.trustScore}점
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="profile-nickname"
                  className="block text-xs font-semibold text-ink-700"
                >
                  동승 표시 닉네임 (2~16자)
                </label>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                    canChangeNickname
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-sand-100 text-ink-500"
                  )}
                >
                  {canChangeNickname ? "변경 가능 (1회)" : "변경 완료 · 잠금"}
                </span>
              </div>
              <input
                id="profile-nickname"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={16}
                required
                disabled={!canChangeNickname}
                className={cn(
                  "mt-1.5 w-full rounded-xl border border-sand-300 px-3.5 py-2.5 text-xs font-medium outline-none transition",
                  canChangeNickname
                    ? "bg-sand-50/70 text-ink-900 focus:border-ink-900 focus:bg-white"
                    : "cursor-not-allowed bg-sand-100 text-ink-400"
                )}
                placeholder="예: 에리카컴공26"
              />
              <p className="mt-1 text-[11px] text-ink-400">
                {canChangeNickname
                  ? "신뢰도 보호를 위해 닉네임은 30일에 1회만 변경할 수 있습니다."
                  : "닉네임을 이미 변경하셨습니다. (30일 후 재변경 가능)"}
              </p>
            </div>

            {!user.isAuthenticated && (
              <div>
                <label
                  htmlFor="profile-email"
                  className="block text-xs font-semibold text-ink-700"
                >
                  한양대 이메일 표시 마스킹 (선택)
                </label>
                <input
                  id="profile-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs font-medium text-ink-900 outline-none transition focus:border-ink-900 focus:bg-white"
                  placeholder="example@hanyang.ac.kr"
                />
                <p className="mt-1 flex items-center gap-1 text-[11px] text-ink-400">
                  <ShieldCheck className="h-3 w-3 text-accent-sage" />
                  영구 계정을 만들려면 상단 「학교 인증·로그인」 탭을 이용해 주세요.
                </p>
              </div>
            )}

            {formError && (
              <p
                role="alert"
                className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
              >
                {formError}
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {saving ? "서버 확인 및 저장 중..." : "프로필 저장하기"}
                </span>
              </button>

              {user.isAuthenticated && (
                <button
                  type="button"
                  onClick={async () => {
                    await logoutAccount();
                    showToast("로그아웃되었습니다.");
                    onClose();
                  }}
                  className="inline-flex items-center justify-center gap-1 rounded-2xl border border-sand-300 bg-white px-4 py-3 text-xs font-semibold text-ink-700 transition hover:bg-sand-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>로그아웃</span>
                </button>
              )}
            </div>
          </form>
        )}

        {tab === "auth" && (
          <div className="space-y-4 px-5 py-5 sm:px-6">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-sand-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setAuthSubTab("login");
                  setAuthError(null);
                }}
                className={cn(
                  "rounded-lg py-1.5 transition",
                  authSubTab === "login"
                    ? "bg-white text-ink-900 shadow-sm"
                    : "text-ink-500"
                )}
              >
                로그인
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthSubTab("register");
                  setAuthError(null);
                }}
                className={cn(
                  "rounded-lg py-1.5 transition",
                  authSubTab === "register"
                    ? "bg-white text-ink-900 shadow-sm"
                    : "text-ink-500"
                )}
              >
                한양대 회원가입
              </button>
            </div>

            {authSubTab === "login" ? (
              <form onSubmit={handleLoginSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-xs font-semibold text-ink-700"
                  >
                    한양대 이메일
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="example@hanyang.ac.kr"
                    className="mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-ink-700"
                  >
                    비밀번호
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="8자 이상 비밀번호"
                    className="mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                  />
                </div>

                {authError && (
                  <p
                    role="alert"
                    className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
                  >
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
                >
                  {authBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>로그인하기</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="reg-email"
                    className="block text-xs font-semibold text-ink-700"
                  >
                    한양대 ERICA 이메일 (@hanyang.ac.kr 필수)
                  </label>
                  <div className="mt-1 flex gap-1.5">
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      placeholder="student@hanyang.ac.kr"
                      className="min-w-0 flex-1 rounded-xl border border-sand-300 bg-sand-50/70 px-3 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                    />
                    <button
                      type="button"
                      disabled={authBusy || !authEmail.trim()}
                      onClick={() => void handleSendOtp()}
                      className="shrink-0 rounded-xl bg-ink-900 px-3 py-2 text-[11px] font-semibold text-white transition hover:bg-ink-700 disabled:opacity-50"
                    >
                      {otpSent ? "재발송" : "인증번호 받기"}
                    </button>
                  </div>
                </div>

                {demoOtpPreview && (
                  <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <MailCheck className="h-3.5 w-3.5" />
                      시연용 발급 인증번호
                    </span>
                    <span className="tnum font-bold tracking-widest">
                      {demoOtpPreview}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="reg-otp"
                      className="block text-xs font-semibold text-ink-700"
                    >
                      6자리 인증번호
                    </label>
                    <input
                      id="reg-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="123456"
                      className="tnum mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reg-nick"
                      className="block text-xs font-semibold text-ink-700"
                    >
                      닉네임 (2~16자)
                    </label>
                    <input
                      id="reg-nick"
                      type="text"
                      maxLength={16}
                      required
                      value={authNickname}
                      onChange={(e) => setAuthNickname(e.target.value)}
                      placeholder="에리카컴공26"
                      className="mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reg-password"
                    className="block text-xs font-semibold text-ink-700"
                  >
                    비밀번호 (8자 이상 · 단방향 솔트 해싱)
                  </label>
                  <input
                    id="reg-password"
                    type="password"
                    minLength={8}
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="영문·숫자 조합 8자 이상"
                    className="mt-1 w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                  />
                </div>

                {authError && (
                  <p
                    role="alert"
                    className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
                  >
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
                >
                  {authBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>학교 인증 가입 완료</span>
                </button>
              </form>
            )}

            <p className="rounded-xl border border-sand-200/80 bg-sand-50 px-3 py-2 text-[11px] leading-relaxed text-ink-500">
              <strong className="text-ink-700">Zero-PII 보안 설계:</strong>{" "}
              인증 완료 직후 원문 이메일은 즉시 폐기되며 DB에는 단방향
              HMAC-SHA256 해시와 마스킹 문자열(예: hy***@hanyang.ac.kr)만 저장됩니다.
            </p>
          </div>
        )}

        {tab === "demo" && (
          <div className="space-y-4 px-5 py-5 sm:px-6">
            {isDemoMode && (
              <div>
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-ink-700">
                    시연용 빠른 학우 전환
                  </span>
                  <span className="text-ink-400">탭별 독립 세션</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {DEMO_PERSONAS.map((persona) => {
                    const bonus = personaBonuses[persona.userId] ?? 0;
                    const effectiveTrust = computeEffectiveTrust(
                      persona.trustScore,
                      bonus
                    );
                    return (
                      <button
                        key={persona.userId}
                        type="button"
                        onClick={() => {
                          switchDemoPersona(persona);
                          showToast(
                            `${persona.nickname} 계정으로 전환했습니다.`,
                            "success"
                          );
                          onClose();
                        }}
                        className={cn(
                          "rounded-xl border px-3 py-2 text-left text-[11px] transition active:scale-[0.98]",
                          user.userId === persona.userId
                            ? "border-ink-900 bg-ink-900 font-semibold text-white"
                            : "border-sand-200 bg-sand-50 text-ink-700 hover:border-sand-300 hover:bg-white"
                        )}
                      >
                        <div className="truncate font-semibold">
                          {persona.nickname}
                        </div>
                        <div
                          className={cn(
                            "tnum flex items-center gap-1 text-[10px]",
                            user.userId === persona.userId
                              ? "text-sand-300"
                              : "text-ink-400"
                          )}
                        >
                          <span>신뢰 {effectiveTrust}점</span>
                          {bonus !== 0 && (
                            <span
                              className={cn(
                                "rounded px-1 font-bold",
                                bonus > 0
                                  ? user.userId === persona.userId
                                    ? "bg-emerald-400/25 text-emerald-200"
                                    : "bg-emerald-100 text-emerald-700"
                                  : user.userId === persona.userId
                                    ? "bg-amber-400/25 text-amber-200"
                                    : "bg-amber-100 text-amber-800"
                              )}
                            >
                              {bonus > 0 ? `+${bonus}` : bonus}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <form
              onSubmit={handleAdminLogin}
              className="space-y-3 border-t border-sand-200/80 pt-4"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-900">
                  <ShieldAlert className="h-4 w-4 text-accent-amber" />
                  관리자 모드 (방 해산 · 강제 퇴장)
                </span>
                {isDemoMode && (
                  <span className="rounded-md bg-sand-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-500">
                    시연 키: erica-admin-2026
                  </span>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="password"
                  required
                  value={adminPasskey}
                  onChange={(e) => setAdminPasskey(e.target.value)}
                  placeholder="관리자 인증 키 입력"
                  className="min-w-0 flex-1 rounded-xl border border-sand-300 bg-sand-50/70 px-3 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={adminBusy}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-ink-900 px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
                >
                  {adminBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  <span>관리자 접속</span>
                </button>
              </div>

              {adminError && (
                <p
                  role="alert"
                  className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
                >
                  {adminError}
                </p>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
