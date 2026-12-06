"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/cn";

export function evaluatePasswordStrength(pw: string): {
  score: number;
  label: string;
} {
  if (!pw) return { score: 0, label: "" };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (pw.length >= 12) score += 1;
  const labels = ["매우 약함", "약함", "보통", "강함", "매우 강함"];
  return { score, label: labels[score] ?? "" };
}

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "new-password" | "current-password";
  placeholder?: string;
  showStrength?: boolean;
  /** 비밀번호 확인 칸일 때 원본 비밀번호를 넘기면 실시간 일치 여부를 표시합니다. */
  matchWith?: string;
}

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  showStrength,
  matchWith,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const strength = evaluatePasswordStrength(value);
  const showMatch = matchWith !== undefined && value.length > 0;
  const matches = showMatch && value === matchWith;

  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-ink-700">
        {label}
      </label>
      <div className="relative mt-1">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          maxLength={64}
          className="w-full rounded-xl border border-sand-300 bg-sand-50/70 py-2.5 pl-3.5 pr-10 text-xs outline-none transition focus:border-ink-900 focus:bg-white dark:focus:bg-stone-900"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "비밀번호 숨기기" : "비밀번호 보기"}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-400 transition hover:text-ink-800"
        >
          {visible ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {showStrength && value.length > 0 && (
        <div className="mt-1.5">
          <div className="flex gap-1">
            {[1, 2, 3, 4].map((n) => (
              <span
                key={n}
                className={cn(
                  "h-1 flex-1 rounded-full",
                  strength.score >= n
                    ? strength.score <= 1
                      ? "bg-amber-400"
                      : strength.score === 2
                        ? "bg-yellow-400"
                        : "bg-emerald-500"
                    : "bg-sand-200"
                )}
              />
            ))}
          </div>
          <p className="mt-1 text-[11px] text-ink-500">
            강도: <strong>{strength.label}</strong> · 8자 이상, 영문+숫자 필수
          </p>
        </div>
      )}

      {showMatch && (
        <p
          className={cn(
            "mt-1 text-[11px] font-medium",
            matches ? "text-emerald-700" : "text-accent-amber"
          )}
        >
          {matches ? "비밀번호가 일치합니다." : "비밀번호가 일치하지 않습니다."}
        </p>
      )}
    </div>
  );
}
