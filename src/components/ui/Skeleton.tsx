import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export function Skeleton({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-xl bg-sand-200/75",
        className
      )}
      {...props}
    />
  );
}

export function RoomCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col justify-between rounded-2xl border border-sand-200/80 bg-sand-50 p-4"
    >
      <div>
        <div className="mb-3 flex items-center justify-between">
          <Skeleton className="h-5 w-20 rounded-md" />
          <Skeleton className="h-4 w-16 rounded-md" />
        </div>
        <Skeleton className="h-5 w-44 rounded-lg" />
        <Skeleton className="mt-2 h-3.5 w-full rounded-md" />
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-sand-200/60 pt-3">
        <div className="flex items-center -space-x-1.5">
          <Skeleton className="h-6 w-6 rounded-full border-2 border-white" />
          <Skeleton className="h-6 w-6 rounded-full border-2 border-white" />
          <Skeleton className="h-6 w-6 rounded-full border-2 border-white" />
        </div>
        <Skeleton className="h-4 w-12 rounded-md" />
      </div>
    </div>
  );
}
