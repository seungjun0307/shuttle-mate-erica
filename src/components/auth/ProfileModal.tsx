"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BadgeCheck, Loader2, ShieldCheck, UserRound, X } from "lucide-react";
import {
  DEMO_PERSONAS,
  useUserSession,
} from "@/components/auth/UserSessionProvider";
import { useToast } from "@/components/ui/ToastProvider";
import { computeEffectiveTrust, fetchUserTrustBonus } from "@/lib/trust";
import { cn } from "@/lib/cn";

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
}

export function ProfileModal({ open, onClose }: ProfileModalProps) {
  const {
    user,
    canChangeNickname,
    updateProfile,
    switchDemoPersona,
    refreshTrust,
  } = useUserSession();
  const { showToast } = useToast();

  const [nickname, setNickname] = useState(user.nickname);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [personaBonuses, setPersonaBonuses] = useState<Record<string, number>>(
    {}
  );

  useEffect(() => {
    if (open) {
      setNickname(user.nickname);
      setEmail("");
      setFormError(null);
    }
  }, [open, user.nickname]);

  // 모달이 열릴 때마다 시연 학우 4명의 누적 신뢰점수(매너 평가 반영분)를 서버에서 최신화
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
    // refreshTrust는 user 변경 시 재생성되므로 모달 오픈 시점에만 실행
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

  const handleSubmit = async (e: FormEvent) => {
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-t-3xl border border-sand-200 bg-white shadow-2xl animate-fade-up sm:rounded-3xl"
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
                에리카 학우 프로필
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              원문 이메일·전화번호는 저장하지 않고 마스킹 정보만 사용합니다.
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

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-5 sm:px-6">
          <div className="flex items-center justify-between rounded-2xl border border-sand-200/80 bg-sand-50 px-4 py-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-900">
                <BadgeCheck className="h-4 w-4 text-accent-blue" />
                <span>{user.nickname}</span>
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

          <div>
            <label
              htmlFor="profile-email"
              className="block text-xs font-semibold text-ink-700"
            >
              한양대 이메일 인증 (선택 · 자동 마스킹)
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
              입력 시 앞 2글자만 유지(ex***@hanyang.ac.kr)되며 원문은 폐기됩니다.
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

          {/* 다중 사용자 테스트 및 발표 시연용 빠른 계정 전환 */}
          <div className="border-t border-sand-200/80 pt-4">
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

          <button
            type="submit"
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{saving ? "서버 확인 및 저장 중..." : "프로필 저장하기"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
