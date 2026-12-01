"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Bus, Clock, X } from "lucide-react";
import {
  getBusTypeLabel,
  getFullTimetable,
  type DayType,
  type RouteDirection,
} from "@/lib/shuttle";
import { cn } from "@/lib/cn";

interface TimetableModalProps {
  open: boolean;
  onClose: () => void;
  initialDayType: DayType;
  initialDirection: RouteDirection;
  nextDepartureTime: string | null;
}

export function TimetableModal({
  open,
  onClose,
  initialDayType,
  initialDirection,
  nextDepartureTime,
}: TimetableModalProps) {
  const [dayType, setDayType] = useState<DayType>(initialDayType);
  const [direction, setDirection] = useState<RouteDirection>(initialDirection);

  useEffect(() => {
    if (open) {
      setDayType(initialDayType);
      setDirection(initialDirection);
    }
  }, [open, initialDayType, initialDirection]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const { entries, meta } = getFullTimetable(dayType, direction);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="timetable-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-sand-200 bg-white shadow-2xl animate-fade-up sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-sand-200/80 px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <Bus className="h-4 w-4 text-ink-700" />
              <h2
                id="timetable-modal-title"
                className="text-base font-bold tracking-ko-tight text-ink-900"
              >
                ERICA 셔틀 전체 시간표
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">{meta.semester}</p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="시간표 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-500 transition hover:bg-sand-100 hover:text-ink-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-100 bg-sand-50/70 px-5 py-3 sm:px-6">
          <div className="inline-flex rounded-xl bg-sand-200/70 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setDirection("toCampus")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition",
                direction === "toCampus"
                  ? "bg-white font-semibold text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-900"
              )}
            >
              <span>한대앞역</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
              <span>셔틀콕</span>
            </button>
            <button
              type="button"
              onClick={() => setDirection("toStation")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition",
                direction === "toStation"
                  ? "bg-white font-semibold text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-900"
              )}
            >
              <span>셔틀콕</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
              <span>한대앞역</span>
            </button>
          </div>

          <div className="inline-flex rounded-xl bg-sand-200/70 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setDayType("weekday")}
              className={cn(
                "rounded-lg px-2.5 py-1 transition",
                dayType === "weekday"
                  ? "bg-white font-semibold text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-900"
              )}
            >
              평일
            </button>
            <button
              type="button"
              onClick={() => setDayType("weekend")}
              className={cn(
                "rounded-lg px-2.5 py-1 transition",
                dayType === "weekend"
                  ? "bg-white font-semibold text-ink-900 shadow-sm"
                  : "text-ink-500 hover:text-ink-900"
              )}
            >
              주말·공휴일
            </button>
          </div>
        </div>

        {/* Timetable Grid */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-500">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-ink-400" />
              총 <strong className="font-semibold text-ink-900">{entries.length}회</strong>{" "}
              운행 ({entries[0]?.time} ~ {entries[entries.length - 1]?.time})
            </span>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-accent-blue" />
                DH 직행
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-accent-sage" />
                C 순환
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-accent-amber" />
                DJ 중앙역
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {entries.map((entry) => {
              const isNext =
                dayType === initialDayType &&
                direction === initialDirection &&
                nextDepartureTime === entry.time;

              return (
                <div
                  key={`${entry.time}-${entry.busType}`}
                  className={cn(
                    "flex items-center justify-between rounded-xl border px-3 py-2 text-xs transition",
                    isNext
                      ? "border-ink-900 bg-ink-900 text-white shadow-sm"
                      : "border-sand-200/80 bg-sand-50 text-ink-900"
                  )}
                >
                  <span className="tnum font-semibold">{entry.time}</span>
                  <span
                    title={getBusTypeLabel(entry.busType)}
                    className={cn(
                      "rounded-md px-1.5 py-0.5 text-[10px] font-semibold",
                      isNext
                        ? "bg-white/20 text-white"
                        : entry.busType === "DH"
                          ? "bg-accent-blue/10 text-accent-blue"
                          : entry.busType === "DJ"
                            ? "bg-accent-amber/15 text-accent-amber"
                            : "bg-accent-sage/15 text-ink-700"
                    )}
                  >
                    {entry.busType}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-sand-200/80 bg-sand-50/70 px-5 py-3 text-[11px] leading-relaxed text-ink-500 sm:px-6">
          {meta.notice}
        </div>
      </div>
    </div>
  );
}
