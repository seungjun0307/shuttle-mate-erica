"use client";

import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Clock } from "lucide-react";
import { cn } from "@/lib/cn";

const ITEM_HEIGHT = 40;
const VISIBLE_ROWS = 5;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ROWS;
const PADDING = ITEM_HEIGHT * Math.floor(VISIBLE_ROWS / 2);
const MINUTE_STEP = 5;

const REPEAT_BLOCKS = 5;
const CENTER_BLOCK = 2;

interface WheelColumnProps {
  items: readonly string[];
  selectedIndex: number;
  ariaLabel: string;
  loop?: boolean;
  onSelect: (index: number) => void;
  className?: string;
}

/**
 * iOS 스타일 스크롤 스냅 휠 컬럼 (loop=true 시 위아래 무한 순환)
 * - 터치: 네이티브 스크롤 + scroll-snap
 * - 마우스: 휠 스크롤 / 드래그 / 항목 클릭
 * - 키보드: ↑ ↓ 키
 */
function WheelColumn({
  items,
  selectedIndex,
  ariaLabel,
  loop = false,
  onSelect,
  className,
}: WheelColumnProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const programmaticRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{ startY: number; startTop: number } | null>(null);
  const mountedRef = useRef(false);

  const len = items.length;
  const renderedItems = loop
    ? Array.from({ length: len * REPEAT_BLOCKS }, (_, i) => items[i % len]!)
    : items;
  const centerRawIndex = loop ? CENTER_BLOCK * len + selectedIndex : selectedIndex;

  const scrollToRawIndex = useCallback((rawIndex: number, smooth: boolean) => {
    const el = ref.current;
    if (!el) return;
    const top = rawIndex * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - top) < 1) return;
    programmaticRef.current = true;
    el.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    window.setTimeout(
      () => {
        programmaticRef.current = false;
      },
      smooth ? 380 : 30
    );
  }, []);

  // 외부 값 변경(빠른 선택 칩 등)이나 최초 마운트 시 중앙 블록 위치 동기화
  useEffect(() => {
    scrollToRawIndex(centerRawIndex, mountedRef.current);
    mountedRef.current = true;
  }, [centerRawIndex, scrollToRawIndex]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
    };
  }, []);

  const commitRawIndex = useCallback(
    (rawIdx: number) => {
      const clampedRaw = Math.min(
        renderedItems.length - 1,
        Math.max(0, rawIdx)
      );
      const logicalIdx = loop
        ? ((clampedRaw % len) + len) % len
        : clampedRaw;

      if (loop && Math.floor(clampedRaw / len) !== CENTER_BLOCK) {
        // 다른 반복 블록에 멈췄다면 중앙 블록의 동일 위치로 티 안 나게 순간 재정렬
        scrollToRawIndex(CENTER_BLOCK * len + logicalIdx, false);
      } else {
        scrollToRawIndex(clampedRaw, true);
      }

      if (logicalIdx !== selectedIndex) {
        onSelect(logicalIdx);
      }
    },
    [len, loop, onSelect, renderedItems.length, scrollToRawIndex, selectedIndex]
  );

  const handleScroll = () => {
    if (programmaticRef.current) return;
    const el = ref.current;
    if (!el) return;
    if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      const rawIdx = Math.round(el.scrollTop / ITEM_HEIGHT);
      commitRawIndex(rawIdx);
    }, 110);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = loop
        ? (selectedIndex + 1) % len
        : Math.min(len - 1, selectedIndex + 1);
      onSelect(next);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = loop
        ? (selectedIndex - 1 + len) % len
        : Math.max(0, selectedIndex - 1);
      onSelect(prev);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = ref.current;
    if (!el) return;
    dragRef.current = { startY: e.clientY, startTop: el.scrollTop };
    el.style.scrollSnapType = "none";
    el.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    const drag = dragRef.current;
    if (!el || !drag) return;
    el.scrollTop = drag.startTop - (e.clientY - drag.startY);
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || !dragRef.current) return;
    dragRef.current = null;
    el.style.scrollSnapType = "";
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    const rawIdx = Math.round(el.scrollTop / ITEM_HEIGHT);
    commitRawIndex(rawIdx);
  };

  return (
    <div
      ref={ref}
      role="listbox"
      aria-label={ariaLabel}
      tabIndex={0}
      onScroll={handleScroll}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={cn(
        "relative cursor-grab snap-y snap-mandatory overflow-y-scroll overscroll-contain outline-none [scrollbar-width:none] active:cursor-grabbing [&::-webkit-scrollbar]:hidden",
        "focus-visible:ring-2 focus-visible:ring-ink-900/20",
        className
      )}
      style={{
        height: WHEEL_HEIGHT,
        paddingTop: PADDING,
        paddingBottom: PADDING,
        touchAction: "pan-y",
      }}
    >
      {renderedItems.map((label, rawIdx) => {
        const isSelected = rawIdx === centerRawIndex;
        const distance = Math.abs(rawIdx - centerRawIndex);
        return (
          <div
            key={`${label}-${rawIdx}`}
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              const logicalIdx = loop ? rawIdx % len : rawIdx;
              onSelect(logicalIdx);
              scrollToRawIndex(
                loop ? CENTER_BLOCK * len + logicalIdx : rawIdx,
                true
              );
            }}
            className={cn(
              "tnum flex snap-center select-none items-center justify-center transition-all duration-150",
              isSelected
                ? "text-lg font-bold text-ink-900"
                : distance === 1
                  ? "text-sm font-medium text-ink-400"
                  : "text-xs font-medium text-ink-400/50"
            )}
            style={{ height: ITEM_HEIGHT }}
          >
            {label}
          </div>
        );
      })}
    </div>
  );
}

const MERIDIEM_ITEMS = ["오전", "오후"] as const;
const HOUR_ITEMS = Array.from({ length: 12 }, (_, i) => `${i + 1}`);
const MINUTE_ITEMS = Array.from({ length: 60 / MINUTE_STEP }, (_, i) =>
  String(i * MINUTE_STEP).padStart(2, "0")
);

function parseTime(value: string): { meridiem: 0 | 1; hour12: number; minuteIdx: number } {
  const [hh, mm] = value.split(":").map((v) => Number.parseInt(v, 10));
  const hour24 = Number.isFinite(hh) ? Math.min(23, Math.max(0, hh!)) : 8;
  const minute = Number.isFinite(mm) ? Math.min(59, Math.max(0, mm!)) : 0;
  const meridiem = hour24 >= 12 ? 1 : 0;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const minuteIdx = Math.min(
    MINUTE_ITEMS.length - 1,
    Math.round(minute / MINUTE_STEP)
  );
  return { meridiem, hour12, minuteIdx };
}

function buildTime(meridiem: 0 | 1, hour12: number, minuteIdx: number): string {
  const base = hour12 % 12;
  const hour24 = meridiem === 1 ? base + 12 : base;
  const minute = minuteIdx * MINUTE_STEP;
  return `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** 현재 KST 기준 HH:MM 문자열에 분을 더해 반환 */
export function addMinutesToHHMM(base: string, minutesToAdd: number): string {
  const [hh, mm] = base.split(":").map((v) => Number.parseInt(v, 10));
  const total = ((hh ?? 0) * 60 + (mm ?? 0) + minutesToAdd + 1440 * 2) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** 5분 단위로 올림 정렬 */
export function roundUpToStep(value: string): string {
  const [hh, mm] = value.split(":").map((v) => Number.parseInt(v, 10));
  const total = (hh ?? 0) * 60 + (mm ?? 0);
  const rounded = Math.ceil(total / MINUTE_STEP) * MINUTE_STEP;
  return addMinutesToHHMM("00:00", rounded);
}

interface TimeWheelPickerProps {
  value: string; // HH:MM (24h)
  onChange: (value: string) => void;
  nowHHMM: string; // 현재 KST HH:MM (상대 시간 표시·빠른 선택 기준)
}

export function TimeWheelPicker({
  value,
  onChange,
  nowHHMM,
}: TimeWheelPickerProps) {
  const { meridiem, hour12, minuteIdx } = parseTime(value);

  const [nowH, nowM] = nowHHMM.split(":").map((v) => Number.parseInt(v, 10));
  const [valH, valM] = value.split(":").map((v) => Number.parseInt(v, 10));
  const diffMinutes =
    (((valH ?? 0) * 60 + (valM ?? 0) - ((nowH ?? 0) * 60 + (nowM ?? 0))) %
      1440 +
      1440) %
    1440;
  const relativeLabel =
    diffMinutes === 0
      ? "지금 바로 출발"
      : diffMinutes < 60
        ? `${diffMinutes}분 뒤 출발`
        : `${Math.floor(diffMinutes / 60)}시간${diffMinutes % 60 ? ` ${diffMinutes % 60}분` : ""} 뒤 출발`;

  const summary = `${MERIDIEM_ITEMS[meridiem]} ${hour12}시 ${MINUTE_ITEMS[minuteIdx]}분`;

  const quickOffsets = [10, 20, 30, 60] as const;
  const isQuickActive = (offset: number) =>
    value === roundUpToStep(addMinutesToHHMM(nowHHMM, offset));

  return (
    <div className="mt-1.5 rounded-2xl border border-sand-200/90 bg-sand-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <span className="tnum inline-flex items-center gap-1.5 text-sm font-bold text-ink-900">
          <Clock className="h-4 w-4 text-accent-blue" />
          {summary}
        </span>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-500 shadow-xs">
          {relativeLabel}
        </span>
      </div>

      {/* 휠 영역 */}
      <div className="relative mt-2 overflow-hidden rounded-2xl bg-white">
        {/* 선택선 하이라이트 (z-0: 글자 뒤에 배치해 가시성 100% 확보) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2 top-1/2 z-0 -translate-y-1/2 rounded-xl bg-sand-100 ring-1 ring-sand-200/90"
          style={{ height: ITEM_HEIGHT }}
        />
        {/* 상·하단 페이드 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-14 bg-gradient-to-b from-white via-white/80 to-transparent dark:from-[#1c1c1b] dark:via-[#1c1c1b]/80"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-14 bg-gradient-to-t from-white via-white/80 to-transparent dark:from-[#1c1c1b] dark:via-[#1c1c1b]/80"
        />

        <div className="relative z-10 grid grid-cols-[1fr_1fr_1fr] items-stretch px-2">
          <WheelColumn
            items={MERIDIEM_ITEMS}
            selectedIndex={meridiem}
            ariaLabel="오전 오후 선택"
            onSelect={(idx) =>
              onChange(buildTime(idx as 0 | 1, hour12, minuteIdx))
            }
          />
          <WheelColumn
            items={HOUR_ITEMS}
            selectedIndex={hour12 - 1}
            ariaLabel="시 선택"
            loop
            onSelect={(idx) => onChange(buildTime(meridiem, idx + 1, minuteIdx))}
          />
          <WheelColumn
            items={MINUTE_ITEMS}
            selectedIndex={minuteIdx}
            ariaLabel="분 선택"
            loop
            onSelect={(idx) => onChange(buildTime(meridiem, hour12, idx))}
          />
        </div>
      </div>

      {/* 빠른 선택 칩 */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-ink-400">빠른 선택</span>
        {quickOffsets.map((offset) => {
          const active = isQuickActive(offset);
          return (
            <button
              key={offset}
              type="button"
              onClick={() =>
                onChange(roundUpToStep(addMinutesToHHMM(nowHHMM, offset)))
              }
              className={cn(
                "rounded-full px-2.5 py-1 text-[11px] font-semibold transition active:scale-[0.97]",
                active
                  ? "bg-ink-900 text-white shadow-sm"
                  : "bg-white text-ink-500 hover:bg-sand-200/70"
              )}
            >
              {offset < 60 ? `${offset}분 뒤` : "1시간 뒤"}
            </button>
          );
        })}
      </div>
    </div>
  );
}
