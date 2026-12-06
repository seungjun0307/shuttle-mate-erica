"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CarTaxiFront,
  Flame,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  UserRound,
} from "lucide-react";
import { ProfileModal } from "@/components/auth/ProfileModal";
import { useUserSession } from "@/components/auth/UserSessionProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import { useToast } from "@/components/ui/ToastProvider";
import type { ServicePhase } from "@/lib/shuttle";
import { cn } from "@/lib/cn";

interface HeaderProps {
  servicePhase?: ServicePhase | null;
  statusLabel?: string;
}

function getHeaderStatusConfig(
  phase?: ServicePhase | null,
  statusLabel?: string
) {
  switch (phase) {
    case "peak":
      return {
        label: statusLabel ?? "피크 시간 혼잡",
        pillClass: "border-amber-200/80 bg-amber-50/90 text-amber-800",
        icon: <Flame className="h-3.5 w-3.5 text-accent-amber" />,
      };
    case "last_bus_soon":
      return {
        label: statusLabel ?? "막차 임박",
        pillClass: "border-orange-200/80 bg-orange-50/90 text-orange-800",
        icon: <AlertTriangle className="h-3.5 w-3.5 text-orange-500" />,
      };
    case "ended":
    case "before_first":
      return {
        label: statusLabel ?? "야간 운행 종료",
        pillClass: "border-sand-300 bg-sand-200/70 text-ink-700",
        icon: <Moon className="h-3.5 w-3.5 text-ink-500" />,
      };
    default:
      return {
        label: statusLabel ?? "정상 운행 중",
        pillClass: "border-emerald-200/70 bg-emerald-50/90 text-emerald-700",
        icon: (
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
        ),
      };
  }
}

export function Header({ servicePhase, statusLabel }: HeaderProps) {
  const { showToast } = useToast();
  const { user, logoutAccount } = useUserSession();
  const { theme, preference, mounted: themeMounted, toggleTheme } = useTheme();
  const router = useRouter();
  const [profileOpen, setProfileOpen] = useState(false);
  const status = getHeaderStatusConfig(servicePhase, statusLabel);

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 pb-6 sm:pb-7">
        <Link href="/" className="group flex items-center gap-3">
          {/* 저작권 준수: 자체 제작 아이콘 마크 사용 (외부 상표/로고 미사용) */}
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center rounded-2xl bg-ink-900 text-sand-50 shadow-sm transition-transform duration-200 group-hover:scale-[1.04]"
          >
            <CarTaxiFront className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-ko-tight text-ink-900 sm:text-lg">
                셔틀메이트
              </h1>
              <span className="rounded-full bg-sand-200/90 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-ink-700">
                ERICA
              </span>
            </div>
            <p className="text-xs text-ink-500">
              한대앞역 ↔ 캠퍼스 셔틀 운행 정보 및 택시 동승 매칭
            </p>
          </div>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              !themeMounted || preference === "system"
                ? "테마: 시스템 자동 (클릭하여 다크 모드)"
                : preference === "dark"
                  ? "테마: 다크 모드 (클릭하여 라이트 모드)"
                  : "테마: 라이트 모드 (클릭하여 시스템 자동)"
            }
            title={
              !themeMounted || preference === "system"
                ? "테마: 시스템 자동"
                : preference === "dark"
                  ? "테마: 다크 모드"
                  : "테마: 라이트 모드"
            }
            className="inline-flex h-8 items-center gap-1 rounded-full border border-sand-200 bg-white px-2.5 text-[11px] font-semibold text-ink-700 shadow-bento transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.96]"
          >
            {!themeMounted || preference === "system" ? (
              <>
                <Monitor className="h-3.5 w-3.5 text-ink-500" />
                <span className="hidden sm:inline">자동</span>
              </>
            ) : theme === "dark" ? (
              <Sun className="h-3.5 w-3.5 text-amber-400" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-ink-600" />
            )}
          </button>

          {user.role === "ADMIN" && (
            <Link
              href="/admin"
              className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 shadow-bento transition hover:bg-amber-100"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>관리자 콘솔</span>
            </Link>
          )}

          {!user.isAuthenticated && (
            <>
              <Link
                href="/login"
                className="inline-flex items-center rounded-full bg-ink-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-bento transition hover:bg-ink-700 active:scale-[0.98]"
              >
                로그인
              </Link>
              <Link
                href="/signup"
                className="hidden items-center rounded-full border border-sand-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-ink-800 shadow-bento transition hover:bg-sand-50 active:scale-[0.98] sm:inline-flex"
              >
                회원가입
              </Link>
            </>
          )}

          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-sand-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 shadow-bento transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98]"
          >
            <UserRound className="h-3.5 w-3.5 text-ink-500" />
            <span className="max-w-[96px] truncate">{user.nickname}</span>
            <span className="tnum rounded-full bg-sand-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
              {user.trustScore}점
            </span>
          </button>

          {user.isAuthenticated && (
            <button
              type="button"
              onClick={async () => {
                await logoutAccount();
                showToast("로그아웃되었습니다.");
                router.replace("/");
                router.refresh();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-sand-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 shadow-bento transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98]"
            >
              <LogOut className="h-3.5 w-3.5 text-ink-500" />
              <span>로그아웃</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              showToast(
                "여객자동차 운수사업법 준수 · 영리 목적 없는 순수 1/N 동승 서비스입니다.",
                "success"
              )
            }
            className="hidden items-center gap-1.5 rounded-full border border-sand-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 shadow-bento transition hover:border-sand-300 hover:bg-sand-50 active:scale-[0.98] md:inline-flex"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-accent-sage" />
            <span>안심 1/N</span>
          </button>

          <span
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-300",
              status.pillClass
            )}
          >
            {status.icon}
            <span>{status.label}</span>
          </span>
        </div>
      </header>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </>
  );
}
