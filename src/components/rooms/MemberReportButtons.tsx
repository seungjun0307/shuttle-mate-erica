"use client";

import { useState } from "react";
import { Flag, Loader2, ShieldAlert } from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { buildAuthJsonHeaders } from "@/lib/sessionClient";
import type { ReportTag, RoomDTO, RoomReportDTO } from "@/lib/rooms/types";
import { cn } from "@/lib/cn";

export const REPORT_TAG_OPTIONS: ReadonlyArray<{
  tag: ReportTag;
  label: string;
}> = [
  { tag: "NO_SHOW", label: "미탑승 · 사전 미통보 이탈" },
  { tag: "HOST_UNRESPONSIVE", label: "정산 · 연락 무응답" },
  { tag: "RUDE", label: "부적절한 언행" },
];

export const REPORT_TAG_LABEL: Record<ReportTag, string> = {
  NO_SHOW: "미탑승 · 사전 미통보 이탈",
  HOST_UNRESPONSIVE: "정산 · 연락 무응답",
  RUDE: "부적절한 언행",
};

interface MemberReportButtonsProps {
  roomId: string;
  currentUserId: string;
  targetUserId: string;
  targetNickname: string;
  reports: ReadonlyArray<RoomReportDTO>;
  onRoomUpdated: (room: RoomDTO) => void;
  compact?: boolean;
}

export function MemberReportButtons({
  roomId,
  currentUserId,
  targetUserId,
  targetNickname,
  reports,
  onRoomUpdated,
  compact = false,
}: MemberReportButtonsProps) {
  const { showToast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [submittingTag, setSubmittingTag] = useState<ReportTag | null>(null);

  const existingReport = reports.find(
    (r) => r.reporterId === currentUserId && r.targetUserId === targetUserId
  );
  const targetPenaltyApplied = reports.some(
    (r) => r.targetUserId === targetUserId && r.penaltyApplied
  );

  if (existingReport) {
    return (
      <div
        className={cn(
          "flex items-center justify-between rounded-xl border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] font-medium text-amber-800",
          compact ? "mt-1.5" : "mt-2"
        )}
      >
        <span className="inline-flex items-center gap-1">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          신고 접수 · {REPORT_TAG_LABEL[existingReport.tag]}
        </span>
        {targetPenaltyApplied && (
          <span className="tnum rounded bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
            신뢰 -2점 반영
          </span>
        )}
      </div>
    );
  }

  const submitReport = async (tag: ReportTag) => {
    if (submittingTag) return;
    setSubmittingTag(tag);
    try {
      const headers = await buildAuthJsonHeaders(currentUserId);
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/reports`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            reporterId: currentUserId,
            targetUserId,
            tag,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        room?: RoomDTO;
        penaltyApplied?: boolean;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok || !payload.room) {
        showToast(
          payload?.message ?? "신고 접수 중 오류가 발생했습니다.",
          "warning"
        );
        return;
      }

      onRoomUpdated(payload.room);
      setExpanded(false);
      showToast(
        payload.penaltyApplied
          ? `${targetNickname}님에 대한 신고가 누적되어 신뢰점수 -2점이 즉시 반영되었습니다.`
          : `${targetNickname}님에 대한 이용 불편 신고(${REPORT_TAG_LABEL[tag]})가 접수되었습니다.`,
        "success"
      );
    } catch {
      showToast("신고 처리 중 네트워크 오류가 발생했습니다.", "warning");
    } finally {
      setSubmittingTag(null);
    }
  };

  return (
    <div className={compact ? "mt-1.5" : "mt-2"}>
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-400 transition hover:text-accent-amber"
        >
          <Flag className="h-3 w-3" />
          <span>이용 불편 신고</span>
        </button>
      ) : (
        <div className="rounded-xl border border-amber-200/80 bg-white p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-ink-700">
              {targetNickname}님 신고 사유 선택
            </span>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="text-ink-400 hover:text-ink-700"
            >
              닫기
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REPORT_TAG_OPTIONS.map((option) => (
              <button
                key={option.tag}
                type="button"
                disabled={Boolean(submittingTag)}
                onClick={() => void submitReport(option.tag)}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300/80 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submittingTag === option.tag ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Flag className="h-3 w-3" />
                )}
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
