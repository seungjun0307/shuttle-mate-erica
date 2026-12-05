"use client";

import { useEffect, useState } from "react";

/** 목표 시각(ms)까지 남은 초를 1초 단위로 반환합니다. 목표가 없으면 0. */
export function useCountdownSeconds(targetMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!targetMs) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [targetMs]);

  if (!targetMs) return 0;
  return Math.max(0, Math.ceil((targetMs - now) / 1000));
}

export function formatMmSs(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
