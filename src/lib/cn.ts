import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * TailwindCSS 클래스 병합 유틸리티
 * 조건부 클래스 조합과 유틸리티 충돌 해결을 안전하게 처리합니다.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
