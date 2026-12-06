"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  Loader2,
  LogOut,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { PasswordField } from "@/components/auth/PasswordField";
import {
  DEMO_PERSONAS,
  useUserSession,
} from "@/components/auth/UserSessionProvider";
import { useToast } from "@/components/ui/ToastProvider";
import { saveClientSessionToken } from "@/lib/sessionClient";
import type { AuthUserDTO } from "@/lib/rooms/types";
import { computeEffectiveTrust, fetchUserTrustBonus } from "@/lib/trust";
import { cn } from "@/lib/cn";

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
}

type AccountPanel = "none" | "password" | "delete";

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

  const isAuthed = Boolean(user.isAuthenticated);
  const isAdmin = user.role === "ADMIN";
  const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

  const [nickname, setNickname] = useState(user.nickname);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [personaBonuses, setPersonaBonuses] = useState<Record<string, number>>(
    {}
  );

  const [panel, setPanel] = useState<AccountPanel>("none");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [deletePw, setDeletePw] = useState("");
  const [panelBusy, setPanelBusy] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNickname(user.nickname);
      setEmail("");
      setFormError(null);
      setPanel("none");
      setPanelError(null);
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
      setDeletePw("");
    }
  }, [open, user.nickname]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void refreshTrust();

    if (!isAuthed && isDemoMode) {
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
    }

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
      showToast("프로필이 저장되었습니다.", "success");
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (panelBusy) return;
    setPanelError(null);
    if (newPw !== confirmPw) {
      setPanelError("새 비밀번호와 비밀번호 확인이 일치하지 않습니다.");
      return;
    }
    setPanelBusy(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: currentPw,
          newPassword: newPw,
          confirmPassword: confirmPw,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;
      if (!res.ok || !payload?.ok || !payload.user) {
        setPanelError(payload?.message ?? "비밀번호 변경에 실패했습니다.");
        return;
      }
      if (payload.token) saveClientSessionToken(payload.user.userId, payload.token);
      applyAuthenticatedUser(payload.user, payload.token);
      showToast(
        "비밀번호가 변경되었습니다. 다른 기기의 로그인은 모두 해제됩니다.",
        "success"
      );
      setPanel("none");
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
    } catch {
      setPanelError("네트워크 오류가 발생했습니다.");
    } finally {
      setPanelBusy(false);
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (panelBusy) return;
    if (!window.confirm("정말 탈퇴하시겠습니까? 계정과 신뢰점수가 영구 삭제됩니다.")) {
      return;
    }
    setPanelError(null);
    setPanelBusy(true);
    try {
      const res = await fetch("/api/auth/delete-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: deletePw }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        setPanelError(payload?.message ?? "회원 탈퇴에 실패했습니다.");
        return;
      }
      await logoutAccount();
      showToast("회원 탈퇴가 완료되었습니다.");
      onClose();
      router.replace("/");
    } catch {
      setPanelError("네트워크 오류가 발생했습니다.");
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLogout = async () => {
    await logoutAccount();
    showToast("로그아웃되었습니다.");
    onClose();
    router.replace("/");
    router.refresh();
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
                {isAuthed ? "내 계정" : "게스트 프로필"}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              원문 이메일·비밀번호는 복호화할 수 없는 형태로만 저장됩니다.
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

        <div className="space-y-4 px-5 py-5 sm:px-6">
          <div className="flex items-center justify-between rounded-2xl border border-sand-200/80 bg-sand-50 px-4 py-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-900">
                <BadgeCheck className="h-4 w-4 text-accent-blue" />
                <span>{user.nickname}</span>
                {isAuthed && (
                  <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    {isAdmin ? "관리자" : "한양대 인증"}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {isAuthed ? `인증 메일: ${user.maskedEmail}` : "비로그인 체험 세션"}
              </p>
            </div>
            <div className="text-right">
              <span className="text-[11px] text-ink-400">신뢰점수</span>
              <p className="tnum text-sm font-bold text-emerald-700">
                {user.trustScore}점
              </p>
            </div>
          </div>

          {/* ===== 비로그인(게스트) ===== */}
          {!isAuthed && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href="/login"
                  onClick={onClose}
                  className="rounded-2xl bg-ink-900 py-3 text-center text-xs font-semibold text-white transition hover:bg-ink-700"
                >
                  로그인
                </Link>
                <Link
                  href="/signup"
                  onClick={onClose}
                  className="rounded-2xl border border-sand-300 bg-white py-3 text-center text-xs font-semibold text-ink-800 transition hover:bg-sand-50"
                >
                  회원가입
                </Link>
              </div>
              <p className="text-[11px] leading-relaxed text-ink-500">
                로그인하면 신뢰점수와 이용 내역이 계정에 영구 보관됩니다.
              </p>
            </>
          )}

          {!isAuthed && (
            <form onSubmit={handleProfileSubmit} className="space-y-3">
              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="profile-nickname"
                    className="block text-xs font-semibold text-ink-700"
                  >
                    표시 닉네임 (2~16자)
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
                      ? "bg-sand-50/70 text-ink-900 focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
                      : "cursor-not-allowed bg-sand-100 text-ink-400"
                  )}
                />
              </div>
              {formError && (
                <p
                  role="alert"
                  className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
                >
                  {formError}
                </p>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-sand-300 bg-white py-2.5 text-xs font-semibold text-ink-800 transition hover:bg-sand-50 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>닉네임 저장</span>
              </button>
            </form>
          )}

          {!isAuthed && isDemoMode && (
            <div className="border-t border-sand-200/80 pt-4">
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="font-semibold text-ink-700">
                  시연용 빠른 학우 전환
                </span>
                <span className="text-ink-400">시연 모드 전용</span>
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
                          "tnum text-[10px]",
                          user.userId === persona.userId
                            ? "text-sand-300"
                            : "text-ink-400"
                        )}
                      >
                        신뢰 {effectiveTrust}점
                        {bonus !== 0 && (bonus > 0 ? ` (+${bonus})` : ` (${bonus})`)}
                      </div>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={async () => {
                  await logoutAccount();
                  showToast("비회원(게스트) 상태로 전환했습니다.");
                  onClose();
                }}
                className="mt-2 w-full rounded-xl border border-sand-200 bg-sand-50 px-3 py-2 text-[11px] font-medium text-ink-600 transition hover:bg-sand-100 hover:text-ink-900"
              >
                비회원(게스트)으로 전환
              </button>
            </div>
          )}

          {/* ===== 로그인 상태 (일반 학우) ===== */}
          {isAuthed && !isAdmin && (
            <>
              <form onSubmit={handleProfileSubmit} className="space-y-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="account-nickname"
                      className="block text-xs font-semibold text-ink-700"
                    >
                      닉네임 (2~16자)
                    </label>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                        canChangeNickname
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-sand-100 text-ink-500"
                      )}
                    >
                      {canChangeNickname ? "변경 가능" : "30일 내 변경 완료"}
                    </span>
                  </div>
                  <input
                    id="account-nickname"
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    maxLength={16}
                    required
                    disabled={!canChangeNickname}
                    className={cn(
                      "mt-1.5 w-full rounded-xl border border-sand-300 px-3.5 py-2.5 text-xs font-medium outline-none transition",
                      canChangeNickname
                        ? "bg-sand-50/70 text-ink-900 focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
                        : "cursor-not-allowed bg-sand-100 text-ink-400"
                    )}
                  />
                  <p className="mt-1 text-[11px] text-ink-400">
                    닉네임은 30일에 1회만 변경할 수 있으며, 동승 중에는 변경할 수 없습니다.
                  </p>
                </div>
                {formError && (
                  <p
                    role="alert"
                    className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
                  >
                    {formError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={saving || !canChangeNickname}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-2.5 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>닉네임 저장</span>
                </button>
              </form>

              <div className="space-y-2 border-t border-sand-200/80 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setPanel(panel === "password" ? "none" : "password");
                    setPanelError(null);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-sand-200 bg-sand-50 px-3.5 py-2.5 text-xs font-semibold text-ink-800 transition hover:bg-white"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-accent-sage" />
                    비밀번호 변경
                  </span>
                  <span className="text-ink-400">{panel === "password" ? "닫기" : "열기"}</span>
                </button>

                {panel === "password" && (
                  <form onSubmit={handleChangePassword} className="space-y-3 rounded-xl border border-sand-200 p-3.5">
                    <PasswordField
                      id="cp-current"
                      label="현재 비밀번호"
                      value={currentPw}
                      onChange={setCurrentPw}
                      autoComplete="current-password"
                    />
                    <PasswordField
                      id="cp-new"
                      label="새 비밀번호"
                      value={newPw}
                      onChange={setNewPw}
                      autoComplete="new-password"
                      showStrength
                    />
                    <PasswordField
                      id="cp-confirm"
                      label="새 비밀번호 확인"
                      value={confirmPw}
                      onChange={setConfirmPw}
                      autoComplete="new-password"
                      matchWith={newPw}
                    />
                    {panelError && (
                      <p role="alert" className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber">
                        {panelError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={panelBusy}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink-900 py-2.5 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
                    >
                      {panelBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>비밀번호 변경하기</span>
                    </button>
                  </form>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setPanel(panel === "delete" ? "none" : "delete");
                    setPanelError(null);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-sand-200 bg-sand-50 px-3.5 py-2.5 text-xs font-semibold text-ink-800 transition hover:bg-white"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Trash2 className="h-3.5 w-3.5 text-accent-amber" />
                    회원 탈퇴
                  </span>
                  <span className="text-ink-400">{panel === "delete" ? "닫기" : "열기"}</span>
                </button>

                {panel === "delete" && (
                  <form onSubmit={handleDeleteAccount} className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
                    <p className="text-[11px] leading-relaxed text-ink-600">
                      탈퇴하면 계정과 신뢰점수가 영구 삭제됩니다. 진행 중인 택시팟이 있으면 먼저 퇴장하거나 정산을 마쳐야 합니다.
                    </p>
                    <PasswordField
                      id="del-password"
                      label="비밀번호 재확인"
                      value={deletePw}
                      onChange={setDeletePw}
                      autoComplete="current-password"
                    />
                    {panelError && (
                      <p role="alert" className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber">
                        {panelError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={panelBusy}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-600 py-2.5 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
                    >
                      {panelBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>회원 탈퇴</span>
                    </button>
                  </form>
                )}
              </div>
            </>
          )}

          {isAuthed && isAdmin && (
            <Link
              href="/admin"
              onClick={onClose}
              className="block rounded-2xl border border-amber-300 bg-amber-50 py-3 text-center text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
            >
              관리자 콘솔로 이동
            </Link>
          )}

          {isAuthed && (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-sand-300 bg-white py-3 text-xs font-semibold text-ink-800 transition hover:bg-sand-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>로그아웃</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
