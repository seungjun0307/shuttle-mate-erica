"use client";

import type { ReactNode } from "react";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";

interface StateDisplayProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon,
  className,
}: StateDisplayProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-dashed border-sand-300 bg-sand-50/70 px-6 py-12 text-center",
        className
      )}
    >
      <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-sand-200/70 text-ink-500">
        {icon ?? <Inbox className="h-5 w-5" strokeWidth={1.8} />}
      </div>
      <h3 className="text-sm font-semibold tracking-ko-tight text-ink-900">
        {title}
      </h3>
      <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-ink-500">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-ink-900 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-ink-700 active:scale-[0.98]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  title,
  description,
  actionLabel = "다시 시도하기",
  onAction,
  className,
}: StateDisplayProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-accent-amber/30 bg-accent-amber/[0.04] px-6 py-11 text-center",
        className
      )}
    >
      <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-amber/15 text-accent-amber">
        <AlertCircle className="h-5 w-5" strokeWidth={1.9} />
      </div>
      <h3 className="text-sm font-semibold tracking-ko-tight text-ink-900">
        {title}
      </h3>
      <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-500">
        {description}
      </p>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-sand-300 bg-white px-4 py-2 text-xs font-medium text-ink-900 shadow-sm transition hover:bg-sand-50 active:scale-[0.98]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}
