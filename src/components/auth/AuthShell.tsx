import Link from "next/link";
import { CarTaxiFront } from "lucide-react";
import type { ReactNode } from "react";

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <main className="mx-auto flex min-h-[80vh] w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center justify-center gap-2.5">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-ink-900 text-sand-50 shadow-sm">
          <CarTaxiFront className="h-5 w-5" />
        </span>
        <span className="text-lg font-bold tracking-ko-tight text-ink-900">
          셔틀메이트 <span className="text-xs font-semibold text-ink-500">ERICA</span>
        </span>
      </Link>

      <div className="rounded-3xl border border-sand-200 bg-white p-6 shadow-bento sm:p-7">
        <h1 className="text-xl font-bold tracking-ko-tight text-ink-900">
          {title}
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">{subtitle}</p>
        <div className="mt-5">{children}</div>
      </div>

      {footer && (
        <div className="mt-4 text-center text-xs text-ink-500">{footer}</div>
      )}
    </main>
  );
}
