"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
import { useUserSession } from "@/components/auth/UserSessionProvider";
import { BentoCard } from "@/components/ui/BentoCard";
import { useToast } from "@/components/ui/ToastProvider";
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import type {
  AdminOverviewDTO,
  AuthUserDTO,
  RoomDTO,
} from "@/lib/rooms/types";
import { cn } from "@/lib/cn";

export function AdminConsoleClient() {
  const { user, applyAuthenticatedUser, logoutAccount } = useUserSession();
  const { showToast } = useToast();

  const [passkey, setPasskey] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverviewDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const isAdmin = user.role === "ADMIN";
  const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

  const fetchOverview = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const res = await fetch("/api/admin/overview", {
        cache: "no-store",
        headers,
      });
      const payload = (await res.json().catch(() => null)) as
        | ({ ok?: boolean; message?: string } & Partial<AdminOverviewDTO>)
        | null;
      if (!res.ok || !payload?.ok) {
        showToast(
          payload?.message ?? "관리자 현황을 불러오지 못했습니다.",
          "warning"
        );
        return;
      }
      setOverview({
        rooms: payload.rooms ?? [],
        users: payload.users ?? [],
      });
    } catch {
      showToast("네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showToast, user.userId]);

  useEffect(() => {
    if (isAdmin) {
      void fetchOverview();
    }
  }, [isAdmin, fetchOverview]);

  const handleAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (loggingIn) return;
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/auth/admin-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passkey }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        user?: AuthUserDTO;
        token?: string;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.user) {
        setLoginError(payload?.message ?? "관리자 인증에 실패했습니다.");
        return;
      }

      applyAuthenticatedUser(payload.user, payload.token);
      showToast("관리자 권한이 활성화되었습니다.", "success");
    } catch {
      setLoginError("네트워크 오류가 발생했습니다.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleDisbandRoom = async (room: RoomDTO) => {
    if (busyKey) return;
    setBusyKey(`disband:${room.id}`);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const res = await fetch(
        `/api/admin/rooms/${encodeURIComponent(room.id)}/disband`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            reason: "관리자 콘솔에서 직권 해산 처리되었습니다.",
          }),
        }
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        showToast(payload?.message ?? "방 해산 처리에 실패했습니다.", "warning");
        return;
      }
      showToast("택시팟이 강제 해산되고 예치금이 전액 환불되었습니다.", "success");
      await fetchOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleKickMember = async (
    roomId: string,
    targetUserId: string,
    targetNickname: string
  ) => {
    if (busyKey) return;
    setBusyKey(`kick:${roomId}:${targetUserId}`);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const res = await fetch(
        `/api/admin/rooms/${encodeURIComponent(roomId)}/kick`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            targetUserId,
            reason: "관리자 콘솔에서 퇴장 조치되었습니다.",
          }),
        }
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        refundedCount?: number;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        showToast(
          payload?.message ?? "사용자 내보내기 처리에 실패했습니다.",
          "warning"
        );
        return;
      }
      showToast(
        `${targetNickname}님을 방에서 내보냈습니다.${
          payload.refundedCount
            ? ` (예치금 ${payload.refundedCount}건 자동 환불)`
            : ""
        }`,
        "success"
      );
      await fetchOverview();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleSuspend = async (
    targetUserId: string,
    currentlySuspended: boolean
  ) => {
    if (busyKey) return;
    setBusyKey(`suspend:${targetUserId}`);
    try {
      const headers = await buildAuthJsonHeaders(user.userId);
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(targetUserId)}/suspend`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ suspended: !currentlySuspended }),
        }
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        showToast(payload?.message ?? "계정 상태 변경에 실패했습니다.", "warning");
        return;
      }
      showToast(
        !currentlySuspended
          ? "해당 계정을 이용 정지 처리했습니다."
          : "계정 이용 정지를 해제했습니다.",
        "success"
      );
      await fetchOverview();
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-sand-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-bento transition hover:bg-sand-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>대시보드로 돌아가기</span>
          </Link>
          <div>
            <h1 className="text-lg font-bold tracking-ko-tight text-ink-900">
              셔틀메이트 ERICA 관리자 콘솔
            </h1>
            <p className="text-xs text-ink-500">
              서버 측 ADMIN 서명 검증 · 임의 방 해산 · 참여자 강제 퇴장 · 계정 정지
            </p>
          </div>
        </div>

        {isAdmin && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchOverview()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full border border-sand-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-bento transition hover:bg-sand-50"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              />
              <span>새로고침</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await logoutAccount();
                setOverview(null);
                showToast("관리자 세션을 종료했습니다.");
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-ink-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-ink-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>관리자 로그아웃</span>
            </button>
          </div>
        )}
      </div>

      {!isAdmin ? (
        <BentoCard padding="lg" className="mx-auto max-w-md">
          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-accent-amber" />
              <h2 className="text-base font-bold text-ink-900">
                관리자 인증 필요
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-ink-500">
              모든 관리자 작업은 서버에서 HttpOnly ADMIN 서명 토큰을 검증합니다.
              {isDemoMode && " (시연용 키: erica-admin-2026)"}
            </p>
            <input
              type="password"
              required
              value={passkey}
              onChange={(e) => setPasskey(e.target.value)}
              placeholder="관리자 인증 키 입력"
              className="w-full rounded-xl border border-sand-300 bg-sand-50/70 px-3.5 py-2.5 text-xs outline-none focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
            />
            {loginError && (
              <p
                role="alert"
                className="rounded-xl bg-accent-amber/10 px-3 py-2 text-xs font-medium text-accent-amber"
              >
                {loginError}
              </p>
            )}
            <button
              type="submit"
              disabled={loggingIn}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink-900 py-3 text-xs font-semibold text-white transition hover:bg-ink-700 disabled:opacity-60"
            >
              {loggingIn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" />
              )}
              <span>관리자 로그인</span>
            </button>
          </form>
        </BentoCard>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <BentoCard padding="lg" className="lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-ink-900">
                <Users className="h-4 w-4 text-accent-blue" />
                <span>실시간 택시팟 제어 ({overview?.rooms.length ?? 0}건)</span>
              </h2>
            </div>

            <div className="space-y-3">
              {(overview?.rooms ?? []).map((room) => {
                const isActive =
                  room.status === "RECRUITING" || room.status === "MATCHED";
                return (
                  <div
                    key={room.id}
                    className="rounded-2xl border border-sand-200 bg-sand-50/60 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-bold",
                              room.status === "RECRUITING"
                                ? "bg-emerald-100 text-emerald-700"
                                : room.status === "MATCHED"
                                  ? "bg-blue-100 text-blue-700"
                                  : room.status === "COMPLETED"
                                    ? "bg-sand-200 text-ink-700"
                                    : "bg-amber-100 text-amber-800"
                            )}
                          >
                            {room.status}
                          </span>
                          <span className="text-xs font-bold text-ink-900">
                            {room.origin} → {room.destination}
                          </span>
                          <span className="tnum text-[11px] text-ink-500">
                            ({room.departureTime} · {room.currentCount}/
                            {room.maxCapacity}명)
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-ink-500">
                          ID: {room.id} · 예치 보관금:{" "}
                          {(room.settlement?.collectedEscrowAmount ?? 0).toLocaleString(
                            "ko-KR"
                          )}
                          원
                        </p>
                      </div>

                      {isActive && (
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleDisbandRoom(room)}
                          className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>강제 해산 · 전액 환불</span>
                        </button>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {room.members.map((member) => (
                        <div
                          key={member.userId}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-sand-200 bg-white px-2.5 py-1 text-[11px]"
                        >
                          <span className="font-semibold text-ink-800">
                            {member.nickname}
                            {member.role === "HOST" ? " (방장)" : ""}
                          </span>
                          <span className="tnum text-ink-400">
                            {member.trustScore}점
                          </span>
                          {isActive && (
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() =>
                                void handleKickMember(
                                  room.id,
                                  member.userId,
                                  member.nickname
                                )
                              }
                              title="방에서 내보내기"
                              className="inline-flex items-center gap-0.5 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-200 disabled:opacity-50"
                            >
                              <UserMinus className="h-2.5 w-2.5" />
                              <span>내보내기</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </BentoCard>

          <BentoCard padding="lg">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-ink-900">
              <Ban className="h-4 w-4 text-accent-amber" />
              <span>정식 인증 계정 ({overview?.users.length ?? 0}명)</span>
            </h2>

            {(overview?.users ?? []).length === 0 ? (
              <p className="rounded-2xl bg-sand-50 p-4 text-xs text-ink-500">
                아직 정식 한양대 이메일 인증 가입 계정이 없습니다.
              </p>
            ) : (
              <div className="space-y-2.5">
                {overview!.users.map((acc) => {
                  const isSuspended = acc.status === "SUSPENDED";
                  return (
                    <div
                      key={acc.userId}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-sand-200 bg-sand-50/70 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-ink-900">
                          {acc.nickname}
                        </p>
                        <p className="truncate text-[11px] text-ink-500">
                          {acc.maskedEmail} · 가산 {acc.bonus}점
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          void handleToggleSuspend(acc.userId, isSuspended)
                        }
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition",
                          isSuspended
                            ? "bg-emerald-600 text-white hover:bg-emerald-700"
                            : "bg-amber-100 text-amber-900 hover:bg-amber-200"
                        )}
                      >
                        {isSuspended ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            <span>정지 해제</span>
                          </>
                        ) : (
                          <>
                            <Ban className="h-3 w-3" />
                            <span>이용 정지</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </BentoCard>
        </div>
      )}
    </div>
  );
}
