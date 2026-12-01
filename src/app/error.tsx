"use client";

import { useEffect } from "react";
import { BentoCard } from "@/components/ui/BentoCard";
import { ErrorState } from "@/components/ui/StateDisplay";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error("Application runtime error:", error.digest ?? error.message);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl items-center justify-center px-4 py-12">
      <BentoCard padding="lg" className="w-full">
        <ErrorState
          title="화면을 불러오는 중 문제가 발생했어요"
          description="일시적인 오류가 발생했습니다. 아래 버튼을 눌러 안전하게 다시 시도해 주세요."
          actionLabel="다시 불러오기"
          onAction={reset}
        />
      </BentoCard>
    </div>
  );
}
