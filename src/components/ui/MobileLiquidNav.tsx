"use client";

import { Bus, CarTaxiFront, History, Users } from "lucide-react";
import { cn } from "@/lib/cn";

export type MobileNavTab = "home" | "pods" | "myroom" | "history";

interface MobileLiquidNavProps {
  activeTab: MobileNavTab;
  recruitingCount?: number;
  hasActiveMyRoom?: boolean;
  onSelectTab: (tab: MobileNavTab) => void;
}

const NAV_ITEMS: Array<{
  id: MobileNavTab;
  label: string;
  Icon: typeof Bus;
}> = [
  { id: "home", label: "셔틀", Icon: Bus },
  { id: "pods", label: "모집 팟", Icon: Users },
  { id: "myroom", label: "내 동승팟", Icon: CarTaxiFront },
  { id: "history", label: "이용 내역", Icon: History },
];

export function MobileLiquidNav({
  activeTab,
  recruitingCount = 0,
  hasActiveMyRoom = false,
  onSelectTab,
}: MobileLiquidNavProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:hidden">
      <nav
        aria-label="모바일 하단 내비게이션"
        className={cn(
          "pointer-events-auto flex w-full max-w-[366px] items-center justify-between gap-1 rounded-full p-1.5",
          "border border-white/75 bg-white/75 shadow-[0_12px_36px_rgba(15,23,42,0.14),inset_0_1px_0_rgba(255,255,255,0.85)] ring-1 ring-black/[0.06] backdrop-blur-2xl backdrop-saturate-150",
          "dark:border-white/15 dark:bg-stone-900/80 dark:shadow-[0_14px_38px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.12)] dark:ring-white/10"
        )}
      >
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-2 text-[10px] font-semibold tracking-tight transition-all duration-200 active:scale-95",
                isActive
                  ? "bg-stone-900/90 text-white shadow-sm dark:bg-white/90 dark:text-stone-950"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
              )}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="h-[18px] w-[18px]" strokeWidth={isActive ? 2.2 : 1.9} />
                {id === "pods" && recruitingCount > 0 && (
                  <span
                    className={cn(
                      "tnum absolute -right-3 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold",
                      isActive
                        ? "bg-white text-stone-900 dark:bg-stone-900 dark:text-white"
                        : "bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900"
                    )}
                  >
                    {recruitingCount > 9 ? "9+" : recruitingCount}
                  </span>
                )}
                {id === "myroom" && hasActiveMyRoom && (
                  <span
                    aria-label="참여 중인 방 있음"
                    className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-stone-900"
                  />
                )}
              </span>
              <span className="whitespace-nowrap">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
