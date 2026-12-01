import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

interface BentoCardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  padding?: "sm" | "md" | "lg";
}

const paddingMap = {
  sm: "p-4",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-7",
} as const;

export function BentoCard({
  className,
  interactive = false,
  padding = "md",
  children,
  ...props
}: BentoCardProps) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-3xl border border-sand-200 bg-white shadow-bento transition-all duration-300",
        paddingMap[padding],
        interactive &&
          "hover:-translate-y-0.5 hover:border-sand-300 hover:shadow-bento-hover",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
