"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, Info, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/cn";

type ToastTone = "default" | "success" | "warning";

interface ToastPayload {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastPayload | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "default") => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      setToast({ id: Date.now(), message, tone });
      timerRef.current = setTimeout(() => {
        setToast(null);
      }, 2800);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className={cn(
            "fixed bottom-20 left-1/2 z-50 flex max-w-[90vw] items-center gap-2 rounded-full bg-stone-900/95 px-4 py-2.5 text-xs font-medium text-white shadow-floating backdrop-blur-md animate-toast-in dark:bg-stone-800/95 dark:text-stone-50 sm:bottom-24"
          )}
        >
          {toast.tone === "success" && (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          {toast.tone === "warning" && (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          )}
          {toast.tone === "default" && (
            <Info className="h-3.5 w-3.5 shrink-0 text-sand-300" />
          )}
          <span className="truncate">{toast.message}</span>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast는 ToastProvider 내부에서만 사용할 수 있습니다.");
  }
  return ctx;
}
