import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  generateOtpCode,
  hashEmail,
  hashOtpCode,
  hashPassword,
  verifyOtpCode,
  verifyPassword,
} from "../api/authCrypto";
import { maskEmail } from "../privacy";
import { getPrismaClient, isMongoConfigured } from "../prisma";
import {
  calculateFinalSettlement,
  calculatePreDeposit,
  generateMockHostPayoutAccount,
  generateMockVirtualCard,
  MAX_ABNORMAL_FARE_RATIO,
  MAX_EXPLAINED_FARE_RATIO,
  NORMAL_FARE_MAX_RATIO,
  NORMAL_FARE_MIN_RATIO,
  PENDING_ACK_WINDOW_MS,
  sumActiveEscrowDeposits,
  type DepositLedgerEntryDTO,
  type DepositStatus,
  type RoomSettlementDTO,
  type SettlementMode,
  type SettlementStage,
} from "../settlement";
import {
  RoomDomainError,
  type AdminOverviewDTO,
  type AdminUserSummaryDTO,
  type AuthUserDTO,
  type JoinRoomResult,
  type LeaveRoomResult,
  type MemberRole,
  type ReportTag,
  type ReviewTag,
  type RoomDTO,
  type RoomDirection,
  type RoomMemberDTO,
  type RoomMessageDTO,
  type RoomReportDTO,
  type RoomReviewDTO,
  type RoomStatus,
  type StorageMode,
  type UserProfileMetaDTO,
} from "./types";
import {
  ARCHIVE_TTL_MS,
  computeRecruitExpiresAt,
  DEPOSIT_TIMEOUT_MS,
  HOST_UNRESPONSIVE_GRACE_MS,
  LEGACY_ROOM_TTL_MS,
  RECRUIT_EXPIRE_GRACE_MS,
  resolveScheduledDepartureAt,
  SETTLEMENT_DEADLINE_MS,
  VIRTUAL_CARD_TTL_MS,
} from "./time";
import type {
  CreateMessageInput,
  CreateReportInput,
  CreateReviewInput,
  CreateRoomInput,
  DemoFillCandidatesInput,
  JoinRoomInput,
  QuickMatchInput,
  RegisterAccountInput,
  SettlementActionInput,
  UpdateProfileInput,
  UpdateRoomPatchInput,
  UpdateTaxiPlateInput,
} from "./validation";

export interface RoomListFilter {
  direction?: RoomDirection;
  status?: RoomStatus | "ALL" | "HISTORY";
  memberId?: string;
}

export interface RoomRepository {
  readonly mode: StorageMode;
  listRooms(filter?: RoomListFilter): Promise<RoomDTO[]>;
  getRoomById(roomId: string): Promise<RoomDTO | null>;
  createRoom(input: CreateRoomInput): Promise<RoomDTO>;
  joinRoomAtomic(roomId: string, input: JoinRoomInput): Promise<JoinRoomResult>;
  leaveRoomAtomic(roomId: string, userId: string): Promise<LeaveRoomResult>;
  quickMatchAtomic(input: QuickMatchInput): Promise<JoinRoomResult>;
  addMessageAtomic(
    roomId: string,
    input: CreateMessageInput
  ): Promise<{ room: RoomDTO; message: RoomMessageDTO }>;
  updateTaxiPlateAtomic(
    roomId: string,
    input: UpdateTaxiPlateInput
  ): Promise<{ room: RoomDTO; trustBonusApplied: boolean }>;
  updateRoomPatchAtomic(
    roomId: string,
    input: UpdateRoomPatchInput
  ): Promise<{ room: RoomDTO; trustBonusApplied: boolean }>;
  processSettlementActionAtomic(
    roomId: string,
    input: SettlementActionInput
  ): Promise<RoomDTO>;
  addReviewAtomic(
    roomId: string,
    input: CreateReviewInput
  ): Promise<{
    room: RoomDTO;
    review: RoomReviewDTO;
    targetTrustBonus: number;
  }>;
  addReportAtomic(
    roomId: string,
    input: CreateReportInput
  ): Promise<{
    room: RoomDTO;
    report: RoomReportDTO;
    penaltyApplied: boolean;
    targetTrustBonus: number;
  }>;
  fillDemoSeatsAtomic(
    roomId: string,
    input: DemoFillCandidatesInput
  ): Promise<RoomDTO>;
  getUserTrustBonus(userId: string): Promise<number>;
  getUserProfileMeta(userId: string): Promise<UserProfileMetaDTO>;
  updateUserProfileAtomic(
    input: UpdateProfileInput
  ): Promise<UserProfileMetaDTO>;
  issueEmailOtp(
    email: string,
    purpose?: "REGISTER" | "RESET"
  ): Promise<{ maskedEmail: string; expiresAt: string; code: string }>;
  registerWithOtp(input: RegisterAccountInput): Promise<AuthUserDTO>;
  loginWithPassword(email: string, password: string): Promise<AuthUserDTO>;
  getAuthUserById(userId: string): Promise<AuthUserDTO | null>;
  isNicknameAvailable(nickname: string): Promise<boolean>;
  resetPasswordWithOtp(
    email: string,
    otpCode: string,
    newPassword: string
  ): Promise<void>;
  changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<AuthUserDTO>;
  deleteAccount(userId: string, password: string): Promise<void>;
  adminListOverview(): Promise<AdminOverviewDTO>;
  adminForceDisbandRoom(roomId: string, reason?: string): Promise<RoomDTO>;
  adminKickMemberFromRoom(
    roomId: string,
    targetUserId: string,
    reason?: string
  ): Promise<{ room: RoomDTO; cancelled: boolean; refundedCount: number }>;
  adminSetUserSuspended(
    targetUserId: string,
    suspended: boolean
  ): Promise<AdminUserSummaryDTO>;
}

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 10 * 60 * 1000;
const RESERVED_NICKNAMES = ["관리자", "운영자", "admin", "셔틀메이트"];
const ACCOUNT_BASE_TRUST = 40;

/** 학우 1인이 누적할 수 있는 신뢰점수 가산·감산 한도 (기본 점수 + bonus ∈ [0, 100]) */
export const MAX_TRUST_BONUS = 60;
export const MIN_TRUST_BONUS = -15;
export const DAILY_REVIEW_CAP = 3;
export const REVIEW_PAIR_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const NICKNAME_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

function getKstDateString(nowMs = Date.now()): string {
  return new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const HARD_LOCKED_STAGES: ReadonlySet<SettlementStage> =
  new Set<SettlementStage>([
    "HOST_ESCROW_READY",
    "VIRTUAL_CARD_ISSUED",
    "PENDING_ACK",
    "SETTLED",
  ]);

function computeArchiveExpiresAt(
  status: RoomStatus,
  nowMs = Date.now()
): Date | null {
  return status === "COMPLETED" || status === "CANCELLED"
    ? new Date(nowMs + ARCHIVE_TTL_MS)
    : null;
}

/**
 * 원장 최대 개수(30건) 제한 시 보관중(HELD)·정산완료(SETTLED) 내역은 절대 자르지 않고
 * 오래된 환불(REFUNDED) 이력만 정리합니다. (#20 원장 잘림 방지)
 */
function trimDepositLedger(
  deposits: ReadonlyArray<DepositLedgerEntryDTO>,
  maxTotal = 30
): DepositLedgerEntryDTO[] {
  if (deposits.length <= maxTotal) return [...deposits];
  const protectedEntries = deposits.filter(
    (d) => d.status === "HELD" || d.status === "SETTLED"
  );
  const refundedEntries = deposits.filter((d) => d.status === "REFUNDED");
  const keepRefundCount = Math.max(0, maxTotal - protectedEntries.length);
  const keptRefunds =
    keepRefundCount > 0 ? refundedEntries.slice(-keepRefundCount) : [];
  return [...keptRefunds, ...protectedEntries].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
}

function isDemoModeAllowed(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE !== "false";
}

function computeRequiredPayerIds(
  room: Pick<RoomDTO, "hostId" | "members">,
  mode: SettlementMode
): string[] {
  if (mode === "HOST_CARD_ESCROW") {
    return room.members
      .filter((m) => m.userId !== room.hostId)
      .map((m) => m.userId);
  }
  return room.members.map((m) => m.userId);
}

function getHeldDeposits(
  deposits: ReadonlyArray<DepositLedgerEntryDTO>
): DepositLedgerEntryDTO[] {
  return deposits.filter((d) => d.status === "HELD");
}

function createSystemMessage(content: string, nowIso: string): RoomMessageDTO {
  return {
    id: `sys-${crypto.randomBytes(5).toString("hex")}`,
    userId: "system",
    nickname: "안심정산 알림",
    content,
    createdAt: nowIso,
  };
}

/**
 * 예치 진행 중 이탈 또는 방장 취소 시, 현재 HELD 상태인 모든 원장을 100% REFUNDED로 안전하게 롤백합니다.
 */
function refundAllHeldDeposits(
  existingDeposits: ReadonlyArray<DepositLedgerEntryDTO>,
  reasonNote: string,
  nowIso: string
): {
  nextDeposits: DepositLedgerEntryDTO[];
  refundedCount: number;
  refundedAmount: number;
} {
  let refundedCount = 0;
  let refundedAmount = 0;

  const nextDeposits = existingDeposits.map((entry) => {
    if (entry.status === "HELD") {
      refundedCount += 1;
      refundedAmount += entry.amount;
      return {
        ...entry,
        status: "REFUNDED" as const,
        note: reasonNote,
        updatedAt: nowIso,
      };
    }
    return { ...entry };
  });

  return {
    nextDeposits: trimDepositLedger(nextDeposits),
    refundedCount,
    refundedAmount,
  };
}

/**
 * MongoDB·로컬 리포지토리가 공통으로 사용하는 무결점 에스크로 투트랙 FSM 전이 엔진
 */
function computeNextSettlementTransition(
  room: RoomDTO,
  input: SettlementActionInput,
  options?: { nowMs?: number }
): {
  nextSettlement: RoomSettlementDTO | null;
  nextStatus: RoomStatus;
  nextMaxCapacity: number;
  nextTotalFare: number | null;
  nextRecruitExpiresAt: string | null;
  nextBoardingConfirmedAt: string | null;
  nextCancelVotes: string[];
  nextCancelledReason: string | null;
  clearReviews: boolean;
  systemMessage: RoomMessageDTO | null;
} {
  const isMember = room.members.some((m) => m.userId === input.userId);
  if (!isMember) {
    throw new RoomDomainError(
      "NOT_A_MEMBER",
      "택시팟에 참여한 사용자만 정산 단계를 진행할 수 있습니다.",
      403
    );
  }

  const nowMs = options?.nowMs ?? Date.now();
  const nowDate = new Date(nowMs);
  const nowIso = nowDate.toISOString();
  const currentMode: SettlementMode =
    room.settlement?.mode ?? "HOST_CARD_ESCROW";
  const currentStage: SettlementStage = room.settlement?.stage ?? "IDLE";
  const existingDeposits = room.settlement?.deposits ?? [];
  const heldDeposits = getHeldDeposits(existingDeposits);
  const maskedAccount =
    room.settlement?.hostPayoutAccountMasked ??
    generateMockHostPayoutAccount(room.id);

  // 0) 시연 전용 액션 서버 레벨 격리 (불변식 ⑤)
  if (
    (input.action === "demo_complete_all_deposits" ||
      input.action === "reset_demo") &&
    !isDemoModeAllowed()
  ) {
    throw new RoomDomainError(
      "FORBIDDEN",
      "프로덕션 모드에서는 시연 전용 액션을 사용할 수 없습니다.",
      403
    );
  }

  // 1) 시연 초기화 (방장 전용 · 타 방 소속 시 부활 차단은 호출부에서 검증)
  if (input.action === "reset_demo") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "시연 상태 초기화는 방장만 실행할 수 있습니다.",
        403
      );
    }
    const nextMaxCap = Math.max(2, room.maxCapacity);
    const nextStatus: RoomStatus =
      room.currentCount >= nextMaxCap ? "MATCHED" : "RECRUITING";
    const refreshedDeparture = resolveScheduledDepartureAt(
      room.departureTime,
      nowDate
    );
    const refreshedExpiry = room.hostId.startsWith("erica_host_")
      ? null
      : computeRecruitExpiresAt(refreshedDeparture, nowDate).toISOString();

    return {
      nextSettlement: null,
      nextStatus,
      nextMaxCapacity: nextMaxCap,
      nextTotalFare: null,
      nextRecruitExpiresAt: refreshedExpiry,
      nextBoardingConfirmedAt: null,
      nextCancelVotes: [],
      nextCancelledReason: null,
      clearReviews: true,
      systemMessage: null,
    };
  }

  // 1-B) 방장 운행 완전 취소 · 방 해산 (disband_room — IDLE 포함 언제든 방 폭파 & 전원 해방)
  if (input.action === "disband_room") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "운행 취소 및 방 해산은 방장만 실행할 수 있습니다.",
        403
      );
    }
    if (
      room.status === "COMPLETED" ||
      room.status === "CANCELLED" ||
      currentStage === "SETTLED"
    ) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 정산이 완료되었거나 종료된 택시팟입니다.",
        409
      );
    }

    const reason =
      input.reason ?? "방장이 운행을 취소하고 택시팟을 해산했습니다.";
    const { nextDeposits, refundedCount, refundedAmount } =
      refundAllHeldDeposits(
        existingDeposits,
        "방장 운행 취소 및 방 해산 · 100% 자동 환불",
        nowIso
      );

    const notice =
      refundedCount > 0
        ? `방장이 택시팟을 해산하여 예치금 ${refundedCount}건(총 ${refundedAmount.toLocaleString("ko-KR")}원)이 100% 자동 환불되었습니다.`
        : `방장이 택시팟을 해산했습니다. (${reason})`;

    return {
      nextSettlement: room.settlement
        ? {
            ...room.settlement,
            stage: "IDLE",
            lockedMemberCount: 0,
            requiredPayerIds: [],
            paidUserIds: [],
            deposits: nextDeposits,
            collectedEscrowAmount: 0,
            virtualCardLast4: null,
            virtualCardExpiresAt: null,
            depositDeadlineAt: null,
            settlementDeadlineAt: null,
            lastEventNotice: notice,
            updatedAt: nowIso,
          }
        : null,
      nextStatus: "CANCELLED",
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: null,
      nextRecruitExpiresAt: null,
      nextBoardingConfirmedAt: null,
      nextCancelVotes: [],
      nextCancelledReason: reason,
      clearReviews: false,
      systemMessage: createSystemMessage(notice, nowIso),
    };
  }

  // 1-C) 방장 탑승 확인 (confirm_boarding — 택시 탑승 후 동승자 임의 합의 취소 잠금)
  if (input.action === "confirm_boarding") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "택시 탑승 확인은 방장만 진행할 수 있습니다.",
        403
      );
    }
    if (
      room.status !== "MATCHED" ||
      (currentStage !== "HOST_ESCROW_READY" &&
        currentStage !== "VIRTUAL_CARD_ISSUED")
    ) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "전원 예치가 완료된 이후에만 탑승 확인을 누를 수 있습니다.",
        409
      );
    }
    if (room.boardingConfirmedAt) {
      return {
        nextSettlement: room.settlement,
        nextStatus: room.status,
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: room.totalFare,
        nextRecruitExpiresAt: room.recruitExpiresAt,
        nextBoardingConfirmedAt: room.boardingConfirmedAt,
        nextCancelVotes: [],
        nextCancelledReason: null,
        clearReviews: false,
        systemMessage: null,
      };
    }

    const notice =
      "방장이 택시 탑승을 확인했습니다. (운행·결제 진행 중 · 합의 취소 잠금)";
    return {
      nextSettlement: room.settlement
        ? {
            ...room.settlement,
            lastEventNotice: notice,
            updatedAt: nowIso,
          }
        : null,
      nextStatus: room.status,
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: room.totalFare,
      nextRecruitExpiresAt: null,
      nextBoardingConfirmedAt: nowIso,
      nextCancelVotes: [],
      nextCancelledReason: null,
      clearReviews: false,
      systemMessage: createSystemMessage(notice, nowIso),
    };
  }

  // 1-D) 동승자 합의 취소 / 방장 잠수 탈출 투표 (toggle_cancel_vote)
  if (input.action === "toggle_cancel_vote") {
    if (
      room.status === "COMPLETED" ||
      room.status === "CANCELLED" ||
      currentStage === "SETTLED"
    ) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 정산이 완료되었거나 종료된 택시팟입니다.",
        409
      );
    }
    if (room.boardingConfirmedAt) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "방장이 택시 탑승 확인을 완료해 합의 취소가 잠겨 있습니다. 하차 후 영수증 정산 완료 또는 정산 기한 만료를 기다려 주세요.",
        409
      );
    }

    const memberIds = new Set(room.members.map((m) => m.userId));
    const currentVotes = room.cancelVotes.filter((id) => memberIds.has(id));
    const alreadyVoted = currentVotes.includes(input.userId);
    const nextVotes = alreadyVoted
      ? currentVotes.filter((id) => id !== input.userId)
      : [...currentVotes, input.userId];

    const majorityNeeded = Math.floor(room.members.length / 2) + 1;
    const nonHostIds = room.members
      .filter((m) => m.userId !== room.hostId)
      .map((m) => m.userId);
    const allPassengersVoted =
      nonHostIds.length > 0 &&
      nonHostIds.every((id) => nextVotes.includes(id));

    const scheduledMs = room.scheduledDepartureAt
      ? Date.parse(room.scheduledDepartureAt)
      : Date.parse(room.createdAt);
    const settlementUpdatedMs = Date.parse(
      room.settlement?.updatedAt ?? room.updatedAt
    );
    const graceAnchorMs =
      currentStage === "HOST_ESCROW_READY" ||
      currentStage === "VIRTUAL_CARD_ISSUED"
        ? Math.min(scheduledMs, settlementUpdatedMs)
        : scheduledMs;
    const hostTimedOut =
      Number.isFinite(graceAnchorMs) &&
      nowMs >= graceAnchorMs + HOST_UNRESPONSIVE_GRACE_MS;

    const passedByMajority = nextVotes.length >= majorityNeeded;
    const passedByHostTimeout = allPassengersVoted && hostTimedOut;

    if (passedByMajority || passedByHostTimeout) {
      const cancelReason = passedByHostTimeout
        ? "방장 미응답 · 동승자 전원 합의 취소로 100% 자동 환불 및 해산되었습니다."
        : "참여자 과반 합의 취소로 택시팟이 해산되고 100% 자동 환불되었습니다.";

      const { nextDeposits, refundedCount, refundedAmount } =
        refundAllHeldDeposits(
          existingDeposits,
          "참여자 합의 취소 · 100% 자동 환불",
          nowIso
        );

      const notice =
        refundedCount > 0
          ? `${cancelReason} (예치금 ${refundedCount}건 · ${refundedAmount.toLocaleString("ko-KR")}원 환불)`
          : cancelReason;

      return {
        nextSettlement: room.settlement
          ? {
              ...room.settlement,
              stage: "IDLE",
              lockedMemberCount: 0,
              requiredPayerIds: [],
              paidUserIds: [],
              deposits: nextDeposits,
              collectedEscrowAmount: 0,
              virtualCardLast4: null,
              virtualCardExpiresAt: null,
              depositDeadlineAt: null,
              settlementDeadlineAt: null,
              lastEventNotice: notice,
              updatedAt: nowIso,
            }
          : null,
        nextStatus: "CANCELLED",
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: null,
        nextRecruitExpiresAt: null,
        nextBoardingConfirmedAt: null,
        nextCancelVotes: [],
        nextCancelledReason: cancelReason,
        clearReviews: false,
        systemMessage: createSystemMessage(notice, nowIso),
      };
    }

    const voterNick =
      room.members.find((m) => m.userId === input.userId)?.nickname ??
      input.userId;
    const voteNotice = alreadyVoted
      ? `${voterNick}님이 합의 취소 요청을 철회했습니다. (${nextVotes.length}/${majorityNeeded}명)`
      : `${voterNick}님이 합의 취소를 요청했습니다. (${nextVotes.length}/${majorityNeeded}명 동의 시 즉시 해산·전액 환불)`;

    return {
      nextSettlement: room.settlement
        ? {
            ...room.settlement,
            lastEventNotice: voteNotice,
            updatedAt: nowIso,
          }
        : null,
      nextStatus: room.status,
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: room.totalFare,
      nextRecruitExpiresAt: room.recruitExpiresAt,
      nextBoardingConfirmedAt: room.boardingConfirmedAt,
      nextCancelVotes: nextVotes,
      nextCancelledReason: room.cancelledReason,
      clearReviews: false,
      systemMessage: createSystemMessage(voteNotice, nowIso),
    };
  }

  const preserveMeta = {
    nextRecruitExpiresAt: room.recruitExpiresAt,
    nextBoardingConfirmedAt: room.boardingConfirmedAt,
    nextCancelVotes: room.cancelVotes,
    nextCancelledReason: room.cancelledReason,
  };

  // 2) 조기 마감 / 인원 확정 (lock_room — 2명 이상이면 언제든 모집 마감 & 정산 시작)
  if (input.action === "lock_room") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "모집 마감(인원 확정)은 방장만 진행할 수 있습니다.",
        403
      );
    }

    if (room.status === "MATCHED") {
      // 동시성(A6): 이미 만석/마감 완료된 경우 안전하게 멱등 반환
      return {
        nextSettlement: room.settlement,
        nextStatus: "MATCHED",
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: room.totalFare,
        ...preserveMeta,
        clearReviews: false,
        systemMessage: null,
      };
    }

    if (room.status !== "RECRUITING") {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "현재 모집 중인 택시팟만 마감할 수 있습니다.",
        409
      );
    }

    if (room.members.length < 2) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "최소 2명 이상 모여야 모집을 마감하고 1/N 정산을 시작할 수 있습니다.",
        409
      );
    }

    const lockedCount = room.members.length;
    const { preDepositTotal, preDepositPerPerson } = calculatePreDeposit(
      room.estimatedFare,
      lockedCount
    );
    const requiredPayerIds = computeRequiredPayerIds(room, currentMode);
    const depositDeadlineAt = new Date(nowMs + DEPOSIT_TIMEOUT_MS).toISOString();
    const notice = `현재 ${lockedCount}명으로 모집이 마감되었습니다. 추가 입장이 잠기며 120% 안심 예치를 시작할 수 있습니다.`;

    return {
      nextSettlement: {
        mode: currentMode,
        stage: "IDLE",
        lockedMemberCount: lockedCount,
        requiredPayerIds,
        paidUserIds: [],
        deposits: existingDeposits,
        preDepositTotal,
        preDepositPerPerson,
        collectedEscrowAmount: 0,
        virtualCardLast4: null,
        virtualCardLimit:
          currentMode === "VIRTUAL_CARD" ? preDepositTotal : 0,
        hostPayoutAccountMasked:
          currentMode === "HOST_CARD_ESCROW" ? maskedAccount : null,
        hostPayoutAmount: 0,
        hostNetShare: 0,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        lastEventNotice: notice,
        depositDeadlineAt,
        virtualCardExpiresAt: null,
        settlementDeadlineAt: null,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: "MATCHED",
      nextMaxCapacity: lockedCount,
      nextTotalFare: room.totalFare,
      ...preserveMeta,
      nextCancelVotes: [],
      clearReviews: false,
      systemMessage: createSystemMessage(notice, nowIso),
    };
  }

  // 3) 모집 다시 열기 (reopen_room — 예치자 0명일 때만 허용)
  if (input.action === "reopen_room") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "추가 모집 재개는 방장만 진행할 수 있습니다.",
        403
      );
    }

    if (room.status !== "MATCHED") {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "모집이 마감된 상태에서만 추가 모집을 다시 열 수 있습니다.",
        409
      );
    }

    if (currentStage !== "IDLE" || heldDeposits.length > 0) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "예치 결제가 시작된 이후에는 모집을 다시 열 수 없습니다. 먼저 예치를 취소·환불해 주세요.",
        409
      );
    }

    if (room.members.length >= 4) {
      throw new RoomDomainError(
        "ROOM_FULL",
        "이미 택시 최대 정원(4명)이 가득 차 있어 추가 모집을 열 수 없습니다.",
        409
      );
    }

    const nextMaxCapacity = Math.min(
      4,
      Math.max(room.members.length + 1, input.nextMaxCapacity ?? 4)
    );
    const notice = `방장이 추가 모집을 다시 열었습니다. (정원 ${room.members.length}/${nextMaxCapacity}명)`;

    return {
      nextSettlement:
        existingDeposits.length > 0
          ? {
              mode: currentMode,
              stage: "IDLE",
              lockedMemberCount: 0,
              requiredPayerIds: [],
              paidUserIds: [],
              deposits: existingDeposits,
              preDepositTotal: 0,
              preDepositPerPerson: 0,
              collectedEscrowAmount: 0,
              virtualCardLast4: null,
              virtualCardLimit: 0,
              hostPayoutAccountMasked: null,
              hostPayoutAmount: 0,
              hostNetShare: 0,
              actualFare: null,
              actualPerPerson: null,
              refundPerPerson: 0,
              extraChargePerPerson: 0,
              ocrScenarioLabel: null,
              lastEventNotice: notice,
              depositDeadlineAt: null,
              virtualCardExpiresAt: null,
              settlementDeadlineAt: null,
              settledAt: null,
              updatedAt: nowIso,
            }
          : null,
      nextStatus: "RECRUITING",
      nextMaxCapacity,
      nextTotalFare: null,
      ...preserveMeta,
      nextCancelVotes: [],
      clearReviews: false,
      systemMessage: createSystemMessage(notice, nowIso),
    };
  }

  // 4) 정산 트랙 선택 (select_mode — RECRUITING/MATCHED + IDLE + 방장 전용)
  if (input.action === "select_mode") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "정산 방식(트랙) 선택은 방장만 변경할 수 있습니다.",
        403
      );
    }

    if (room.status !== "RECRUITING" && room.status !== "MATCHED") {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 종료되었거나 정산이 완료된 택시팟은 정산 방식을 변경할 수 없습니다.",
        409
      );
    }

    if (currentStage !== "IDLE" || heldDeposits.length > 0) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "예치 결제가 시작된 이후에는 정산 방식을 변경할 수 없습니다. 변경하려면 먼저 예치를 취소·환불해 주세요.",
        409
      );
    }

    const isStillRecruiting = room.status === "RECRUITING";
    const lockedCount = isStillRecruiting ? 0 : room.members.length;
    const { preDepositTotal, preDepositPerPerson } = isStillRecruiting
      ? { preDepositTotal: 0, preDepositPerPerson: 0 }
      : calculatePreDeposit(room.estimatedFare, lockedCount);
    const requiredPayerIds = isStillRecruiting
      ? []
      : computeRequiredPayerIds(room, input.mode);

    return {
      nextSettlement: {
        mode: input.mode,
        stage: "IDLE",
        lockedMemberCount: lockedCount,
        requiredPayerIds,
        paidUserIds: [],
        deposits: existingDeposits,
        preDepositTotal,
        preDepositPerPerson,
        collectedEscrowAmount: 0,
        virtualCardLast4: null,
        virtualCardLimit:
          !isStillRecruiting && input.mode === "VIRTUAL_CARD"
            ? preDepositTotal
            : 0,
        hostPayoutAccountMasked:
          input.mode === "HOST_CARD_ESCROW" ? maskedAccount : null,
        hostPayoutAmount: 0,
        hostNetShare: 0,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        lastEventNotice:
          input.mode === "HOST_CARD_ESCROW"
            ? "트랙 1(방장 본인카드 · 계좌 자동정산) 모드가 선택되었습니다."
            : "트랙 2(1회용 가상카드 발급) 모드가 선택되었습니다.",
        depositDeadlineAt: isStillRecruiting
          ? null
          : (room.settlement?.depositDeadlineAt ??
            new Date(nowMs + DEPOSIT_TIMEOUT_MS).toISOString()),
        virtualCardExpiresAt: null,
        settlementDeadlineAt: null,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: room.status,
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: room.totalFare,
      ...preserveMeta,
      clearReviews: false,
      systemMessage: null,
    };
  }

  // 5) 예치 / 운행 취소 & 전원 100% 원장 환불 (cancel_settlement — 방장 전용)
  if (input.action === "cancel_settlement") {
    if (room.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "예치·운행 취소 및 전원 환불은 방장만 실행할 수 있습니다.",
        403
      );
    }

    if (currentStage === "SETTLED") {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 최종 정산이 완료된 운행은 취소할 수 없습니다.",
        409
      );
    }

    if (currentStage === "IDLE" && heldDeposits.length === 0) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "현재 환불할 보관 예치금이 없습니다.",
        409
      );
    }

    const { nextDeposits, refundedCount, refundedAmount } =
      refundAllHeldDeposits(
        existingDeposits,
        "방장 운행/예치 취소 · 100% 전액 자동 환불",
        nowIso
      );

    const canReopen = input.reopenRecruiting && room.members.length < 4;
    const nextStatus: RoomStatus = canReopen ? "RECRUITING" : "MATCHED";
    const nextMaxCapacity = canReopen
      ? Math.min(4, Math.max(room.maxCapacity, room.members.length + 1))
      : room.maxCapacity;

    const notice =
      refundedCount > 0
        ? `방장이 예치·운행을 취소하여 보관 중이던 예치금 ${refundedCount}건(총 ${refundedAmount.toLocaleString("ko-KR")}원)이 100% 자동 환불되었습니다.${canReopen ? " 추가 모집이 다시 열렸습니다." : ""}`
        : "예치 단계가 초기화되었습니다.";

    const lockedCount = canReopen ? 0 : room.members.length;
    const { preDepositTotal, preDepositPerPerson } = calculatePreDeposit(
      room.estimatedFare,
      Math.max(1, room.members.length)
    );

    return {
      nextSettlement: {
        mode: currentMode,
        stage: "IDLE",
        lockedMemberCount: lockedCount,
        requiredPayerIds: canReopen
          ? []
          : computeRequiredPayerIds(room, currentMode),
        paidUserIds: [],
        deposits: nextDeposits,
        preDepositTotal: canReopen ? 0 : preDepositTotal,
        preDepositPerPerson: canReopen ? 0 : preDepositPerPerson,
        collectedEscrowAmount: 0,
        virtualCardLast4: null,
        virtualCardLimit:
          !canReopen && currentMode === "VIRTUAL_CARD" ? preDepositTotal : 0,
        hostPayoutAccountMasked:
          !canReopen && currentMode === "HOST_CARD_ESCROW"
            ? maskedAccount
            : null,
        hostPayoutAmount: 0,
        hostNetShare: 0,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        lastEventNotice: notice,
        depositDeadlineAt: canReopen
          ? null
          : new Date(nowMs + DEPOSIT_TIMEOUT_MS).toISOString(),
        virtualCardExpiresAt: null,
        settlementDeadlineAt: null,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus,
      nextMaxCapacity,
      nextTotalFare: null,
      ...preserveMeta,
      nextRecruitExpiresAt: canReopen
        ? room.hostId.startsWith("erica_host_")
          ? null
          : computeRecruitExpiresAt(
              resolveScheduledDepartureAt(room.departureTime, nowDate),
              nowDate
            ).toISOString()
        : room.recruitExpiresAt,
      nextBoardingConfirmedAt: null,
      nextCancelVotes: [],
      clearReviews: false,
      systemMessage: createSystemMessage(notice, nowIso),
    };
  }

  // 6) 개별 120% 예치금 결제 (pay_deposit)
  if (input.action === "pay_deposit") {
    // 불변식 ①: Lock-Before-Pay
    if (room.status !== "MATCHED") {
      throw new RoomDomainError(
        "ROOM_NOT_LOCKED",
        "아직 모집 중인 방입니다. 만석이 되거나 방장이 「모집 마감」을 눌러 인원을 확정한 뒤 120% 예치를 진행할 수 있습니다.",
        409
      );
    }

    if (HARD_LOCKED_STAGES.has(currentStage)) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 전원 예치가 완료되었거나 최종 정산이 종료된 택시팟입니다.",
        409
      );
    }

    if (currentMode === "HOST_CARD_ESCROW" && room.hostId === input.userId) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "방장 본인카드 결제 모드에서는 동승자만 120% 안심 예치를 진행합니다. (방장 선결제 0원)",
        409
      );
    }

    const lockedCount =
      room.settlement?.lockedMemberCount &&
      room.settlement.lockedMemberCount >= 2
        ? room.settlement.lockedMemberCount
        : room.members.length;

    const requiredPayerIds =
      room.settlement?.requiredPayerIds &&
      room.settlement.requiredPayerIds.length > 0
        ? room.settlement.requiredPayerIds
        : computeRequiredPayerIds(room, currentMode);

    if (!requiredPayerIds.includes(input.userId)) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "이번 정산 회차의 예치 대상자가 아닙니다.",
        403
      );
    }

    // 중복 예치 방지 (B5)
    if (
      existingDeposits.some(
        (d) => d.userId === input.userId && d.status === "HELD"
      )
    ) {
      throw new RoomDomainError(
        "ALREADY_PAID",
        "이미 120% 안심 예치를 완료했습니다.",
        409
      );
    }

    const computedPre = calculatePreDeposit(room.estimatedFare, lockedCount);
    const preDepositTotal =
      room.settlement?.preDepositTotal && room.settlement.preDepositTotal > 0
        ? room.settlement.preDepositTotal
        : computedPre.preDepositTotal;
    const preDepositPerPerson =
      room.settlement?.preDepositPerPerson &&
      room.settlement.preDepositPerPerson > 0
        ? room.settlement.preDepositPerPerson
        : computedPre.preDepositPerPerson;

    const payerMember = room.members.find((m) => m.userId === input.userId);
    const newEntry: DepositLedgerEntryDTO = {
      id: `dep-${crypto.randomBytes(5).toString("hex")}`,
      userId: input.userId,
      nickname: payerMember?.nickname ?? input.userId,
      amount: preDepositPerPerson,
      status: "HELD",
      note: "120% 안심 에스크로 예치",
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextDeposits = trimDepositLedger([...existingDeposits, newEntry]);
    const nextHeldIds = new Set(
      nextDeposits.filter((d) => d.status === "HELD").map((d) => d.userId)
    );
    const paidUserIds = Array.from(nextHeldIds);
    const collectedEscrowAmount = sumActiveEscrowDeposits(nextDeposits);

    const allRequiredPaid =
      requiredPayerIds.length > 0 &&
      requiredPayerIds.every((id) => nextHeldIds.has(id));

    if (currentMode === "HOST_CARD_ESCROW") {
      const nextStage: SettlementStage = allRequiredPaid
        ? "HOST_ESCROW_READY"
        : "DEPOSIT_COLLECTING";
      const settlementDeadlineAt = allRequiredPaid
        ? new Date(nowMs + SETTLEMENT_DEADLINE_MS).toISOString()
        : null;

      return {
        nextSettlement: {
          mode: "HOST_CARD_ESCROW",
          stage: nextStage,
          lockedMemberCount: lockedCount,
          requiredPayerIds,
          paidUserIds,
          deposits: nextDeposits,
          preDepositTotal,
          preDepositPerPerson,
          collectedEscrowAmount,
          virtualCardLast4: null,
          virtualCardLimit: 0,
          hostPayoutAccountMasked: maskedAccount,
          hostPayoutAmount: 0,
          hostNetShare: 0,
          actualFare: null,
          actualPerPerson: null,
          refundPerPerson: 0,
          extraChargePerPerson: 0,
          ocrScenarioLabel: null,
          lastEventNotice: allRequiredPaid
            ? `동승자 전원(${requiredPayerIds.length}명 · ${collectedEscrowAmount.toLocaleString("ko-KR")}원) 안심 예치 완료! 방장님 본인 카드로 결제해 주세요.`
            : `${newEntry.nickname}님 120% 안심 예치(${preDepositPerPerson.toLocaleString("ko-KR")}원) 완료`,
          depositDeadlineAt: allRequiredPaid
            ? null
            : room.settlement?.depositDeadlineAt ??
              new Date(nowMs + DEPOSIT_TIMEOUT_MS).toISOString(),
          virtualCardExpiresAt: null,
          settlementDeadlineAt,
          settledAt: null,
          updatedAt: nowIso,
        },
        nextStatus: room.status,
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: room.totalFare,
        ...preserveMeta,
        nextRecruitExpiresAt: allRequiredPaid ? null : room.recruitExpiresAt,
        clearReviews: false,
        systemMessage: allRequiredPaid
          ? createSystemMessage(
              `동승자 전원 안심 예치(${collectedEscrowAmount.toLocaleString("ko-KR")}원)가 완료되었습니다. 이제 방장님이 본인 카드로 택시를 결제하고 하차 후 영수증을 스캔합니다.`,
              nowIso
            )
          : null,
      };
    }

    const virtualCard = allRequiredPaid
      ? generateMockVirtualCard(room.id, preDepositTotal)
      : null;
    const nextStage: SettlementStage = allRequiredPaid
      ? "VIRTUAL_CARD_ISSUED"
      : "DEPOSIT_COLLECTING";
    const virtualCardExpiresAt = allRequiredPaid
      ? new Date(nowMs + VIRTUAL_CARD_TTL_MS).toISOString()
      : null;
    const settlementDeadlineAt = allRequiredPaid
      ? new Date(nowMs + SETTLEMENT_DEADLINE_MS).toISOString()
      : null;

    return {
      nextSettlement: {
        mode: "VIRTUAL_CARD",
        stage: nextStage,
        lockedMemberCount: lockedCount,
        requiredPayerIds,
        paidUserIds,
        deposits: nextDeposits,
        preDepositTotal,
        preDepositPerPerson,
        collectedEscrowAmount,
        virtualCardLast4: virtualCard?.last4 ?? null,
        virtualCardLimit: preDepositTotal,
        hostPayoutAccountMasked: null,
        hostPayoutAmount: 0,
        hostNetShare: 0,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        lastEventNotice: allRequiredPaid
          ? `전원(${requiredPayerIds.length}명 · ${collectedEscrowAmount.toLocaleString("ko-KR")}원) 예치 완료! 1회용 가상카드가 발급되었습니다.`
          : `${newEntry.nickname}님 120% 안심 예치(${preDepositPerPerson.toLocaleString("ko-KR")}원) 완료`,
        depositDeadlineAt: allRequiredPaid
          ? null
          : room.settlement?.depositDeadlineAt ??
            new Date(nowMs + DEPOSIT_TIMEOUT_MS).toISOString(),
        virtualCardExpiresAt,
        settlementDeadlineAt,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: room.status,
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: room.totalFare,
      ...preserveMeta,
      nextRecruitExpiresAt: allRequiredPaid ? null : room.recruitExpiresAt,
      clearReviews: false,
      systemMessage: allRequiredPaid
        ? createSystemMessage(
            `참여자 전원 120% 예치(${collectedEscrowAmount.toLocaleString("ko-KR")}원)가 완료되어 방장님께 1회용 가상카드가 발급되었습니다.`,
            nowIso
          )
        : null,
    };
  }

  // 7) 시연 전용 일괄 예치 (demo_complete_all_deposits)
  if (input.action === "demo_complete_all_deposits") {
    if (room.status !== "MATCHED") {
      throw new RoomDomainError(
        "ROOM_NOT_LOCKED",
        "먼저 「현재 인원으로 모집 마감」을 눌러 인원을 확정한 뒤 시연 일괄 예치를 진행해 주세요.",
        409
      );
    }

    if (HARD_LOCKED_STAGES.has(currentStage)) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 전원 예치가 완료되었거나 최종 정산이 종료된 택시팟입니다.",
        409
      );
    }

    const lockedCount =
      room.settlement?.lockedMemberCount &&
      room.settlement.lockedMemberCount >= 2
        ? room.settlement.lockedMemberCount
        : room.members.length;
    const requiredPayerIds =
      room.settlement?.requiredPayerIds &&
      room.settlement.requiredPayerIds.length > 0
        ? room.settlement.requiredPayerIds
        : computeRequiredPayerIds(room, currentMode);

    if (requiredPayerIds.length === 0) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "예치 대상 동승자가 최소 1명 이상 필요합니다.",
        409
      );
    }

    const computedPre = calculatePreDeposit(room.estimatedFare, lockedCount);
    const preDepositTotal =
      room.settlement?.preDepositTotal && room.settlement.preDepositTotal > 0
        ? room.settlement.preDepositTotal
        : computedPre.preDepositTotal;
    const preDepositPerPerson =
      room.settlement?.preDepositPerPerson &&
      room.settlement.preDepositPerPerson > 0
        ? room.settlement.preDepositPerPerson
        : computedPre.preDepositPerPerson;

    const alreadyHeld = new Set(
      existingDeposits.filter((d) => d.status === "HELD").map((d) => d.userId)
    );
    const addedEntries: DepositLedgerEntryDTO[] = [];

    for (const payerId of requiredPayerIds) {
      if (alreadyHeld.has(payerId)) continue;
      const member = room.members.find((m) => m.userId === payerId);
      addedEntries.push({
        id: `dep-${crypto.randomBytes(5).toString("hex")}`,
        userId: payerId,
        nickname: member?.nickname ?? payerId,
        amount: preDepositPerPerson,
        status: "HELD",
        note: "120% 안심 에스크로 예치 (시연 일괄)",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    const nextDeposits = trimDepositLedger([...existingDeposits, ...addedEntries]);
    const paidUserIds = Array.from(
      new Set(
        nextDeposits.filter((d) => d.status === "HELD").map((d) => d.userId)
      )
    );
    const collectedEscrowAmount = sumActiveEscrowDeposits(nextDeposits);

    const settlementDeadlineAt = new Date(
      nowMs + SETTLEMENT_DEADLINE_MS
    ).toISOString();

    if (currentMode === "HOST_CARD_ESCROW") {
      return {
        nextSettlement: {
          mode: "HOST_CARD_ESCROW",
          stage: "HOST_ESCROW_READY",
          lockedMemberCount: lockedCount,
          requiredPayerIds,
          paidUserIds,
          deposits: nextDeposits,
          preDepositTotal,
          preDepositPerPerson,
          collectedEscrowAmount,
          virtualCardLast4: null,
          virtualCardLimit: 0,
          hostPayoutAccountMasked: maskedAccount,
          hostPayoutAmount: 0,
          hostNetShare: 0,
          actualFare: null,
          actualPerPerson: null,
          refundPerPerson: 0,
          extraChargePerPerson: 0,
          ocrScenarioLabel: null,
          lastEventNotice: `시연 도우미로 동승자 전원(${requiredPayerIds.length}명 · ${collectedEscrowAmount.toLocaleString("ko-KR")}원) 예치가 완료되었습니다.`,
          depositDeadlineAt: null,
          virtualCardExpiresAt: null,
          settlementDeadlineAt,
          settledAt: null,
          updatedAt: nowIso,
        },
        nextStatus: room.status,
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: room.totalFare,
        ...preserveMeta,
        nextRecruitExpiresAt: null,
        clearReviews: false,
        systemMessage: createSystemMessage(
          `[시연] 동승자 전원 예치(${collectedEscrowAmount.toLocaleString("ko-KR")}원)가 완료되었습니다. 방장 본인카드 결제 단계로 전환합니다.`,
          nowIso
        ),
      };
    }

    const virtualCard = generateMockVirtualCard(room.id, preDepositTotal);
    const virtualCardExpiresAt = new Date(
      nowMs + VIRTUAL_CARD_TTL_MS
    ).toISOString();
    return {
      nextSettlement: {
        mode: "VIRTUAL_CARD",
        stage: "VIRTUAL_CARD_ISSUED",
        lockedMemberCount: lockedCount,
        requiredPayerIds,
        paidUserIds,
        deposits: nextDeposits,
        preDepositTotal,
        preDepositPerPerson,
        collectedEscrowAmount,
        virtualCardLast4: virtualCard.last4,
        virtualCardLimit: preDepositTotal,
        hostPayoutAccountMasked: null,
        hostPayoutAmount: 0,
        hostNetShare: 0,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        lastEventNotice: `시연 도우미로 전원(${requiredPayerIds.length}명 · ${collectedEscrowAmount.toLocaleString("ko-KR")}원) 예치 및 1회용 가상카드 발급이 완료되었습니다.`,
        depositDeadlineAt: null,
        virtualCardExpiresAt,
        settlementDeadlineAt,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: room.status,
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: room.totalFare,
      ...preserveMeta,
      nextRecruitExpiresAt: null,
      clearReviews: false,
      systemMessage: createSystemMessage(
        `[시연] 전원 예치(${collectedEscrowAmount.toLocaleString("ko-KR")}원) 완료 · 1회용 가상카드가 발급되었습니다.`,
        nowIso
      ),
    };
  }

  // 8) 이상 요금 확인/이의제기 액션 (PENDING_ACK 전용: 동승자 확인 or 이의제기)
  if (input.action === "confirm_settlement_ack") {
    if (currentStage !== "PENDING_ACK" || !room.settlement) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "확인 대기 중인 정산 내역이 없습니다.",
        409
      );
    }
    const existingAck = room.settlement.ackUserIds ?? [];
    const nextAck = existingAck.includes(input.userId)
      ? existingAck
      : [...existingAck, input.userId];
    const hasPassengerAck = nextAck.some((id) => id !== room.hostId);
    const majorityAck =
      nextAck.length >= Math.floor(room.members.length / 2) + 1;

    if (!hasPassengerAck && !majorityAck) {
      const ackNotice = `확인 동의 (${nextAck.length}명) · 동승자 확인 후 최종 입금·환급이 확정됩니다.`;
      return {
        nextSettlement: {
          ...room.settlement,
          ackUserIds: nextAck,
          lastEventNotice: ackNotice,
          updatedAt: nowIso,
        },
        nextStatus: room.status,
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: room.totalFare,
        ...preserveMeta,
        clearReviews: false,
        systemMessage: createSystemMessage(ackNotice, nowIso),
      };
    }

    const finalized = finalizePendingSettlement(room, room.settlement, nowIso);
    return {
      ...finalized,
      nextSettlement: {
        ...finalized.nextSettlement,
        ackUserIds: nextAck,
      },
      nextRecruitExpiresAt: null,
      nextBoardingConfirmedAt: room.boardingConfirmedAt ?? nowIso,
      nextCancelVotes: [],
      nextCancelledReason: null,
      clearReviews: false,
    };
  }

  if (input.action === "raise_settlement_dispute") {
    if (currentStage !== "PENDING_ACK" || !room.settlement) {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "이의를 제기할 확인 대기 정산 내역이 없습니다.",
        409
      );
    }
    if (room.hostId === input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "방장 본인이 제출한 영수증에 스스로 이의를 제기할 수 없습니다. 다시 제출하려면 동승자 확인 전 재검토를 요청해 주세요.",
        403
      );
    }
    const disputerNick =
      room.members.find((m) => m.userId === input.userId)?.nickname ??
      input.userId;
    const revertedStage: SettlementStage =
      currentMode === "VIRTUAL_CARD"
        ? "VIRTUAL_CARD_ISSUED"
        : "HOST_ESCROW_READY";
    const disputeNotice = `${disputerNick}님이 영수증 금액에 이의를 제기해 정산이 보류되었습니다: "${input.reason}"`;

    return {
      nextSettlement: {
        ...room.settlement,
        stage: revertedStage,
        disputedBy: disputerNick,
        disputeReason: input.reason,
        ackUserIds: [],
        pendingAckExpiresAt: null,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        hostPayoutAmount: 0,
        hostNetShare: 0,
        lastEventNotice: disputeNotice,
        settlementDeadlineAt: new Date(
          nowMs + SETTLEMENT_DEADLINE_MS
        ).toISOString(),
        updatedAt: nowIso,
      },
      nextStatus: "MATCHED",
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: null,
      ...preserveMeta,
      clearReviews: false,
      systemMessage: createSystemMessage(disputeNotice, nowIso),
    };
  }

  // 9) 영수증 OCR 최종 정산 (submit_ocr_receipt — 방장 전용 · 복식부기 0원 오차 · 2단계 이상요금 가드)
  if (room.hostId !== input.userId) {
    throw new RoomDomainError(
      "FORBIDDEN",
      "영수증 OCR 스캔 및 최종 정산은 방장만 제출할 수 있습니다.",
      403
    );
  }

  const readyStage =
    currentStage === "HOST_ESCROW_READY" ||
    currentStage === "VIRTUAL_CARD_ISSUED";
  if (!readyStage || !room.settlement) {
    throw new RoomDomainError(
      "ROOM_NOT_RECRUITING",
      "전원 120% 안심 예치가 완료된 이후에만 영수증 OCR 정산을 제출할 수 있습니다.",
      409
    );
  }

  // 2단계 이상 고액 가드: 사유 없으면 200% 초과 차단, 할증 사유 첨부 시 최대 300%(최소 12,000원)까지 허용 + PENDING_ACK 확인
  const maxUnexplainedFare = Math.round(
    room.estimatedFare * MAX_ABNORMAL_FARE_RATIO
  );
  const maxExplainedFare = Math.max(
    12000,
    Math.round(room.estimatedFare * MAX_EXPLAINED_FARE_RATIO)
  );
  if (!input.fareAdjustmentReason && input.actualFare > maxUnexplainedFare) {
    throw new RoomDomainError(
      "VALIDATION_ERROR",
      `영수증 금액(${input.actualFare.toLocaleString("ko-KR")}원)이 예상 요금의 200%(${maxUnexplainedFare.toLocaleString("ko-KR")}원)를 초과해 자동 정산이 보류되었습니다. 할증 사유를 입력하거나 영수증을 다시 확인해 주세요.`,
      400
    );
  }
  if (input.fareAdjustmentReason && input.actualFare > maxExplainedFare) {
    throw new RoomDomainError(
      "VALIDATION_ERROR",
      `할증 사유를 입력해도 예상 요금의 300%(${maxExplainedFare.toLocaleString("ko-KR")}원)를 초과할 수 없습니다.`,
      400
    );
  }

  const lockedCount =
    room.settlement.lockedMemberCount >= 2
      ? room.settlement.lockedMemberCount
      : room.members.length;

  const calc = calculateFinalSettlement({
    estimatedFare: room.estimatedFare,
    memberCount: lockedCount,
    actualFare: input.actualFare,
    mode: currentMode,
    lockedPerPersonDeposit: room.settlement.preDepositPerPerson,
  });

  const minNormalFare = Math.round(room.estimatedFare * NORMAL_FARE_MIN_RATIO);
  const maxNormalFare = Math.round(room.estimatedFare * NORMAL_FARE_MAX_RATIO);
  const requiresPassengerAck =
    input.actualFare < minNormalFare || input.actualFare > maxNormalFare;

  if (requiresPassengerAck) {
    const defaultReason =
      input.fareAdjustmentReason ??
      (input.actualFare < minNormalFare
        ? "쿠폰·포인트 할인 적용 실결제"
        : "할증·우회 정체 구간 운행");
    const pendingNotice = `영수증 금액(${calc.actualFare.toLocaleString("ko-KR")}원 · 사유: ${defaultReason})이 일반 범위를 벗어나 동승자 확인(15분) 후 입금·환급이 확정됩니다.`;
    const pendingAckExpiresAt = new Date(
      nowMs + PENDING_ACK_WINDOW_MS
    ).toISOString();

    return {
      nextSettlement: {
        mode: currentMode,
        stage: "PENDING_ACK",
        lockedMemberCount: lockedCount,
        requiredPayerIds: room.settlement.requiredPayerIds,
        paidUserIds: room.settlement.paidUserIds,
        deposits: existingDeposits,
        preDepositTotal: calc.preDepositTotal,
        preDepositPerPerson: calc.preDepositPerPerson,
        collectedEscrowAmount: sumActiveEscrowDeposits(existingDeposits),
        virtualCardLast4: room.settlement.virtualCardLast4,
        virtualCardLimit: room.settlement.virtualCardLimit,
        hostPayoutAccountMasked:
          currentMode === "HOST_CARD_ESCROW" ? maskedAccount : null,
        hostPayoutAmount: calc.hostPayoutAmount,
        hostNetShare: calc.hostNetShare,
        actualFare: calc.actualFare,
        actualPerPerson: calc.actualPerPerson,
        refundPerPerson: calc.refundPerPerson,
        extraChargePerPerson: calc.extraChargePerPerson,
        ocrScenarioLabel: input.ocrScenarioLabel,
        lastEventNotice: pendingNotice,
        fareAdjustmentReason: defaultReason,
        ackUserIds: [room.hostId],
        disputedBy: null,
        disputeReason: null,
        pendingAckExpiresAt,
        depositDeadlineAt: null,
        virtualCardExpiresAt: null,
        settlementDeadlineAt: room.settlement.settlementDeadlineAt ?? null,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: "MATCHED",
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: calc.actualFare,
      nextRecruitExpiresAt: null,
      nextBoardingConfirmedAt: room.boardingConfirmedAt ?? nowIso,
      nextCancelVotes: [],
      nextCancelledReason: null,
      clearReviews: false,
      systemMessage: createSystemMessage(pendingNotice, nowIso),
    };
  }

  const settledDeposits: DepositLedgerEntryDTO[] = existingDeposits.map(
    (entry) => {
      if (entry.status === "HELD") {
        return {
          ...entry,
          status: "SETTLED" as const,
          note:
            calc.extraChargePerPerson > 0
              ? `실요금 ${calc.actualPerPerson.toLocaleString("ko-KR")}원 정산 · 초과 +${calc.extraChargePerPerson.toLocaleString("ko-KR")}원 후불`
              : `실요금 ${calc.actualPerPerson.toLocaleString("ko-KR")}원 정산 · ${calc.refundPerPerson.toLocaleString("ko-KR")}원 자동 환급`,
          updatedAt: nowIso,
        };
      }
      return { ...entry };
    }
  );

  const settledNotice =
    currentMode === "HOST_CARD_ESCROW"
      ? `영수증 OCR 정산 완료! 방장 계좌로 +${calc.hostPayoutAmount.toLocaleString("ko-KR")}원 자동 입금, 동승자 1인 ${calc.refundPerPerson.toLocaleString("ko-KR")}원 환급.`
      : `영수증 OCR 정산 완료! 1인 실요금 ${calc.actualPerPerson.toLocaleString("ko-KR")}원 확정, ${calc.refundPerPerson.toLocaleString("ko-KR")}원 환급.`;

  return {
    nextSettlement: {
      mode: currentMode,
      stage: "SETTLED",
      lockedMemberCount: lockedCount,
      requiredPayerIds: room.settlement.requiredPayerIds,
      paidUserIds: room.settlement.paidUserIds,
      deposits: settledDeposits,
      preDepositTotal: calc.preDepositTotal,
      preDepositPerPerson: calc.preDepositPerPerson,
      collectedEscrowAmount: sumActiveEscrowDeposits(settledDeposits),
      virtualCardLast4: room.settlement.virtualCardLast4,
      virtualCardLimit: room.settlement.virtualCardLimit,
      hostPayoutAccountMasked:
        currentMode === "HOST_CARD_ESCROW" ? maskedAccount : null,
      hostPayoutAmount: calc.hostPayoutAmount,
      hostNetShare: calc.hostNetShare,
      actualFare: calc.actualFare,
      actualPerPerson: calc.actualPerPerson,
      refundPerPerson: calc.refundPerPerson,
      extraChargePerPerson: calc.extraChargePerPerson,
      ocrScenarioLabel: input.ocrScenarioLabel,
      lastEventNotice: settledNotice,
      fareAdjustmentReason: input.fareAdjustmentReason ?? null,
      ackUserIds: [],
      disputedBy: null,
      disputeReason: null,
      pendingAckExpiresAt: null,
      depositDeadlineAt: null,
      virtualCardExpiresAt: null,
      settlementDeadlineAt: null,
      settledAt: nowIso,
      updatedAt: nowIso,
    },
    nextStatus: "COMPLETED",
    nextMaxCapacity: room.maxCapacity,
    nextTotalFare: calc.actualFare,
    nextRecruitExpiresAt: null,
    nextBoardingConfirmedAt: room.boardingConfirmedAt ?? nowIso,
    nextCancelVotes: [],
    nextCancelledReason: null,
    clearReviews: false,
    systemMessage: createSystemMessage(settledNotice, nowIso),
  };
}

function finalizePendingSettlement(
  room: RoomDTO,
  settlement: RoomSettlementDTO,
  nowIso: string
): {
  nextSettlement: RoomSettlementDTO;
  nextStatus: RoomStatus;
  nextMaxCapacity: number;
  nextTotalFare: number;
  systemMessage: RoomMessageDTO;
} {
  const lockedCount =
    settlement.lockedMemberCount >= 2
      ? settlement.lockedMemberCount
      : room.members.length;
  const calc = calculateFinalSettlement({
    estimatedFare: room.estimatedFare,
    memberCount: lockedCount,
    actualFare: settlement.actualFare ?? room.estimatedFare,
    mode: settlement.mode,
    lockedPerPersonDeposit: settlement.preDepositPerPerson,
  });

  const settledDeposits = settlement.deposits.map((entry) =>
    entry.status === "HELD"
      ? {
          ...entry,
          status: "SETTLED" as const,
          note:
            calc.extraChargePerPerson > 0
              ? `실요금 ${calc.actualPerPerson.toLocaleString("ko-KR")}원 정산 · 초과 +${calc.extraChargePerPerson.toLocaleString("ko-KR")}원 후불`
              : `실요금 ${calc.actualPerPerson.toLocaleString("ko-KR")}원 정산 · ${calc.refundPerPerson.toLocaleString("ko-KR")}원 자동 환급`,
          updatedAt: nowIso,
        }
      : { ...entry }
  );

  const notice =
    settlement.mode === "HOST_CARD_ESCROW"
      ? `동승자 확인 완료! 방장 계좌로 +${calc.hostPayoutAmount.toLocaleString("ko-KR")}원 자동 입금, 동승자 1인 ${calc.refundPerPerson.toLocaleString("ko-KR")}원 환급.`
      : `동승자 확인 완료! 1인 실요금 ${calc.actualPerPerson.toLocaleString("ko-KR")}원 확정, ${calc.refundPerPerson.toLocaleString("ko-KR")}원 환급.`;

  return {
    nextSettlement: {
      ...settlement,
      stage: "SETTLED",
      deposits: settledDeposits,
      collectedEscrowAmount: sumActiveEscrowDeposits(settledDeposits),
      hostPayoutAmount: calc.hostPayoutAmount,
      hostNetShare: calc.hostNetShare,
      actualFare: calc.actualFare,
      actualPerPerson: calc.actualPerPerson,
      refundPerPerson: calc.refundPerPerson,
      extraChargePerPerson: calc.extraChargePerPerson,
      lastEventNotice: notice,
      pendingAckExpiresAt: null,
      depositDeadlineAt: null,
      virtualCardExpiresAt: null,
      settlementDeadlineAt: null,
      settledAt: nowIso,
      updatedAt: nowIso,
    },
    nextStatus: "COMPLETED",
    nextMaxCapacity: room.maxCapacity,
    nextTotalFare: calc.actualFare,
    systemMessage: createSystemMessage(notice, nowIso),
  };
}

interface ExpirationPatch {
  nextStatus: RoomStatus;
  nextMaxCapacity: number;
  nextTotalFare: number | null;
  nextSettlement: RoomSettlementDTO | null;
  nextRecruitExpiresAt: string | null;
  nextBoardingConfirmedAt: string | null;
  nextCancelVotes: string[];
  nextCancelledReason: string | null;
  nextMembers?: RoomMemberDTO[];
  evictedUserIds?: string[];
  systemMessage: RoomMessageDTO;
}

/**
 * 단계별 만료 시각(모집+30분 / 예치 30분 / 정산 24시간)을 순수 계산해 교착 방을 자동 청산합니다.
 * - 전제 충돌 방지: 전원 예치 완료(HOST_ESCROW_READY / VIRTUAL_CARD_ISSUED) 후에는 recruitExpiresAt을 무시하고 settlementDeadlineAt(24h)만 적용합니다.
 */
function evaluateRoomExpiration(
  room: RoomDTO,
  nowMs: number
): ExpirationPatch | null {
  if (room.status === "COMPLETED" || room.status === "CANCELLED") {
    return null;
  }

  const nowIso = new Date(nowMs).toISOString();
  const stage: SettlementStage = room.settlement?.stage ?? "IDLE";
  const existingDeposits = room.settlement?.deposits ?? [];

  // 0) 이상 요금 확인 대기(PENDING_ACK) 15분 무이의 경과 → 자동 정산 확정
  if (stage === "PENDING_ACK" && room.settlement) {
    const ackDeadlineMs = room.settlement.pendingAckExpiresAt
      ? Date.parse(room.settlement.pendingAckExpiresAt)
      : Date.parse(room.settlement.updatedAt) + PENDING_ACK_WINDOW_MS;
    if (Number.isFinite(ackDeadlineMs) && nowMs > ackDeadlineMs) {
      const finalized = finalizePendingSettlement(room, room.settlement, nowIso);
      return {
        nextStatus: finalized.nextStatus,
        nextMaxCapacity: finalized.nextMaxCapacity,
        nextTotalFare: finalized.nextTotalFare,
        nextSettlement: finalized.nextSettlement,
        nextRecruitExpiresAt: null,
        nextBoardingConfirmedAt: room.boardingConfirmedAt ?? nowIso,
        nextCancelVotes: [],
        nextCancelledReason: null,
        systemMessage: finalized.systemMessage,
      };
    }
    return null;
  }

  // 1) 전원 예치 완료 후 영수증 제출 마감(24시간) 초과 → 동승자 100% 자동 환불 & 종료
  if (stage === "HOST_ESCROW_READY" || stage === "VIRTUAL_CARD_ISSUED") {
    const deadlineMs = room.settlement?.settlementDeadlineAt
      ? Date.parse(room.settlement.settlementDeadlineAt)
      : Date.parse(room.settlement?.updatedAt ?? room.updatedAt) +
        SETTLEMENT_DEADLINE_MS;

    if (Number.isFinite(deadlineMs) && nowMs > deadlineMs && room.settlement) {
      const { nextDeposits, refundedCount, refundedAmount } =
        refundAllHeldDeposits(
          existingDeposits,
          "영수증 정산 기한(24시간) 초과 · 100% 자동 환불",
          nowIso
        );
      const reason =
        "영수증 정산 기한(24시간)이 지나 예치금이 100% 자동 환불되고 택시팟이 종료되었습니다.";
      const notice =
        refundedCount > 0
          ? `${reason} (환불 ${refundedCount}건 · ${refundedAmount.toLocaleString("ko-KR")}원)`
          : reason;

      return {
        nextStatus: "CANCELLED",
        nextMaxCapacity: room.maxCapacity,
        nextTotalFare: null,
        nextSettlement: {
          ...room.settlement,
          stage: "IDLE",
          lockedMemberCount: 0,
          requiredPayerIds: [],
          paidUserIds: [],
          deposits: nextDeposits,
          collectedEscrowAmount: 0,
          virtualCardLast4: null,
          virtualCardExpiresAt: null,
          depositDeadlineAt: null,
          settlementDeadlineAt: null,
          lastEventNotice: notice,
          updatedAt: nowIso,
        },
        nextRecruitExpiresAt: null,
        nextBoardingConfirmedAt: null,
        nextCancelVotes: [],
        nextCancelledReason: reason,
        systemMessage: createSystemMessage(notice, nowIso),
      };
    }
    return null;
  }

  // 2) 일부 예치 중(DEPOSIT_COLLECTING) 30분 타임아웃 → 100% 환불 후 모집 복귀 (또는 출발만료 시 종료)
  if (stage === "DEPOSIT_COLLECTING" && room.settlement) {
    const deadlineMs = room.settlement.depositDeadlineAt
      ? Date.parse(room.settlement.depositDeadlineAt)
      : Date.parse(room.settlement.updatedAt) + DEPOSIT_TIMEOUT_MS;

    if (Number.isFinite(deadlineMs) && nowMs > deadlineMs) {
      const { nextDeposits, refundedCount, refundedAmount } =
        refundAllHeldDeposits(
          existingDeposits,
          "예치 제한 시간(30분) 초과 · 100% 자동 환불",
          nowIso
        );

      const recruitExpired =
        room.recruitExpiresAt !== null &&
        Number.isFinite(Date.parse(room.recruitExpiresAt)) &&
        nowMs > Date.parse(room.recruitExpiresAt);

      const paidSet = new Set(room.settlement.paidUserIds ?? []);
      const unpaidIds = (room.settlement.requiredPayerIds ?? []).filter(
        (uid) => !paidSet.has(uid)
      );
      const unpaidSet = new Set(unpaidIds);
      const remainingMembers = room.members.filter(
        (m) => !unpaidSet.has(m.userId)
      );
      const hostEvicted = unpaidSet.has(room.hostId);

      if (recruitExpired || hostEvicted || remainingMembers.length === 0) {
        const reason =
          "예치 제한 시간(30분)이 지나 예치금이 100% 자동 환불되고 택시팟이 종료되었습니다.";
        return {
          nextStatus: "CANCELLED",
          nextMaxCapacity: room.maxCapacity,
          nextTotalFare: null,
          nextSettlement: {
            ...room.settlement,
            stage: "IDLE",
            lockedMemberCount: 0,
            requiredPayerIds: [],
            paidUserIds: [],
            deposits: nextDeposits,
            collectedEscrowAmount: 0,
            virtualCardLast4: null,
            virtualCardExpiresAt: null,
            depositDeadlineAt: null,
            settlementDeadlineAt: null,
            lastEventNotice: reason,
            updatedAt: nowIso,
          },
          nextRecruitExpiresAt: null,
          nextBoardingConfirmedAt: null,
          nextCancelVotes: [],
          nextCancelledReason: reason,
          systemMessage: createSystemMessage(reason, nowIso),
        };
      }

      const evictedCount = room.members.length - remainingMembers.length;
      const notice =
        refundedCount > 0
          ? `예치 제한 시간(30분)이 지나 미예치 인원 ${evictedCount}명이 자동 퇴장되고, 예치금 ${refundedCount}건(${refundedAmount.toLocaleString("ko-KR")}원)이 100% 환불되어 다시 모집 중으로 전환되었습니다.`
          : `예치 제한 시간(30분)이 지나 미예치 인원 ${evictedCount}명이 자동 퇴장되고 다시 모집 중으로 전환되었습니다.`;

      return {
        nextStatus: "RECRUITING",
        nextMaxCapacity: Math.min(4, Math.max(room.maxCapacity, remainingMembers.length + 1)),
        nextTotalFare: null,
        nextSettlement: {
          ...room.settlement,
          stage: "IDLE",
          lockedMemberCount: 0,
          requiredPayerIds: [],
          paidUserIds: [],
          deposits: nextDeposits,
          collectedEscrowAmount: 0,
          virtualCardLast4: null,
          virtualCardExpiresAt: null,
          depositDeadlineAt: null,
          settlementDeadlineAt: null,
          lastEventNotice: notice,
          updatedAt: nowIso,
        },
        nextRecruitExpiresAt: room.recruitExpiresAt,
        nextBoardingConfirmedAt: null,
        nextCancelVotes: [],
        nextCancelledReason: null,
        nextMembers: remainingMembers,
        evictedUserIds: unpaidIds,
        systemMessage: createSystemMessage(notice, nowIso),
      };
    }
    return null;
  }

  // 3) 모집 중(RECRUITING) 또는 예치 전 마감(MATCHED+IDLE): 출발+10분 경과 시 자동 종료 (오래된 시드 방 포함)
  let recruitExpireMs: number | null = null;
  if (room.recruitExpiresAt) {
    recruitExpireMs = Date.parse(room.recruitExpiresAt);
    // 기존 30분 유예로 저장된 모집 방도 출발+10분 기준으로 정리
    if (room.status === "RECRUITING" && room.scheduledDepartureAt) {
      const strictMs =
        Math.max(
          Date.parse(room.scheduledDepartureAt),
          Date.parse(room.createdAt)
        ) + RECRUIT_EXPIRE_GRACE_MS;
      if (Number.isFinite(strictMs)) {
        recruitExpireMs = Math.min(recruitExpireMs, strictMs);
      }
    }
  } else {
    recruitExpireMs = Date.parse(room.createdAt) + LEGACY_ROOM_TTL_MS;
  }

  if (recruitExpireMs !== null && Number.isFinite(recruitExpireMs) && nowMs > recruitExpireMs) {
    const { nextDeposits } = refundAllHeldDeposits(
      existingDeposits,
      "모집/출발 시간 만료 · 자동 환불",
      nowIso
    );
    const reason = "출발 예정 시간(+10분)이 지나 택시팟이 자동 종료되었습니다.";
    return {
      nextStatus: "CANCELLED",
      nextMaxCapacity: room.maxCapacity,
      nextTotalFare: null,
      nextSettlement: room.settlement
        ? {
            ...room.settlement,
            stage: "IDLE",
            lockedMemberCount: 0,
            requiredPayerIds: [],
            paidUserIds: [],
            deposits: nextDeposits,
            collectedEscrowAmount: 0,
            virtualCardLast4: null,
            virtualCardExpiresAt: null,
            depositDeadlineAt: null,
            settlementDeadlineAt: null,
            lastEventNotice: reason,
            updatedAt: nowIso,
          }
        : null,
      nextRecruitExpiresAt: null,
      nextBoardingConfirmedAt: null,
      nextCancelVotes: [],
      nextCancelledReason: reason,
      systemMessage: createSystemMessage(reason, nowIso),
    };
  }

  return null;
}

// ============================================================================
// 1. MongoDB Atlas + Prisma 원자적 리포지토리 (프로덕션)
// ============================================================================

interface RawMongoDate {
  $date: string;
}

interface RawMongoOid {
  $oid: string;
}

interface RawMongoMember {
  userId: string;
  nickname: string;
  role: MemberRole;
  trustScore: number;
  joinedAt: string | Date | RawMongoDate;
}

interface RawMongoMessage {
  id: string;
  userId: string;
  nickname: string;
  content: string;
  createdAt: string | Date | RawMongoDate;
}

interface RawMongoReview {
  id: string;
  reviewerId: string;
  targetUserId: string;
  tag: ReviewTag;
  createdAt: string | Date | RawMongoDate;
}

interface RawMongoReport {
  id: string;
  reporterId: string;
  targetUserId: string;
  tag: ReportTag;
  penaltyApplied?: boolean;
  createdAt: string | Date | RawMongoDate;
}

interface RawMongoDeposit {
  id: string;
  userId: string;
  nickname: string;
  amount: number;
  status: DepositStatus;
  note: string;
  createdAt: string | Date | RawMongoDate;
  updatedAt: string | Date | RawMongoDate;
}

interface RawMongoSettlement {
  mode?: SettlementMode;
  stage: SettlementStage;
  lockedMemberCount?: number;
  requiredPayerIds?: string[];
  paidUserIds: string[];
  deposits?: RawMongoDeposit[];
  preDepositTotal: number;
  preDepositPerPerson: number;
  collectedEscrowAmount?: number;
  virtualCardLast4?: string | null;
  virtualCardLimit: number;
  hostPayoutAccountMasked?: string | null;
  hostPayoutAmount?: number;
  hostNetShare?: number;
  actualFare?: number | null;
  actualPerPerson?: number | null;
  refundPerPerson?: number;
  extraChargePerPerson?: number;
  ocrScenarioLabel?: string | null;
  lastEventNotice?: string | null;
  fareAdjustmentReason?: string | null;
  ackUserIds?: string[];
  disputedBy?: string | null;
  disputeReason?: string | null;
  pendingAckExpiresAt?: string | Date | RawMongoDate | null;
  depositDeadlineAt?: string | Date | RawMongoDate | null;
  virtualCardExpiresAt?: string | Date | RawMongoDate | null;
  settlementDeadlineAt?: string | Date | RawMongoDate | null;
  settledAt?: string | Date | RawMongoDate | null;
  updatedAt: string | Date | RawMongoDate;
}

interface RawMongoRoomDoc {
  _id: string | RawMongoOid;
  hostId: string;
  direction: RoomDirection;
  origin: string;
  destination: string;
  departureTime: string;
  scheduledDepartureAt?: string | Date | RawMongoDate | null;
  recruitExpiresAt?: string | Date | RawMongoDate | null;
  boardingConfirmedAt?: string | Date | RawMongoDate | null;
  cancelVotes?: string[];
  cancelledReason?: string | null;
  pinnedNotice?: string | null;
  archiveExpiresAt?: string | Date | RawMongoDate | null;
  memo: string;
  maxCapacity: number;
  currentCount: number;
  estimatedFare: number;
  totalFare?: number | null;
  taxiPlate?: string | null;
  status: RoomStatus;
  members?: RawMongoMember[];
  messages?: RawMongoMessage[];
  reviews?: RawMongoReview[];
  reports?: RawMongoReport[];
  settlement?: RawMongoSettlement | null;
  createdAt: string | Date | RawMongoDate;
  updatedAt: string | Date | RawMongoDate;
}

function normalizeIsoDate(value: string | Date | RawMongoDate): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return value.$date;
}

function normalizeOid(value: string | RawMongoOid): string {
  return typeof value === "string" ? value : value.$oid;
}

function toPrismaSettlementInput(
  settlement: RoomSettlementDTO | null
): Prisma.RoomSettlementNullableCreateEnvelopeInput["set"] | null {
  if (!settlement) return null;
  return {
    mode: settlement.mode,
    stage: settlement.stage,
    lockedMemberCount: settlement.lockedMemberCount,
    requiredPayerIds: settlement.requiredPayerIds,
    paidUserIds: settlement.paidUserIds,
    deposits: settlement.deposits.map((d) => ({
      id: d.id,
      userId: d.userId,
      nickname: d.nickname,
      amount: d.amount,
      status: d.status,
      note: d.note,
      createdAt: new Date(d.createdAt),
      updatedAt: new Date(d.updatedAt),
    })),
    preDepositTotal: settlement.preDepositTotal,
    preDepositPerPerson: settlement.preDepositPerPerson,
    collectedEscrowAmount: settlement.collectedEscrowAmount,
    virtualCardLast4: settlement.virtualCardLast4,
    virtualCardLimit: settlement.virtualCardLimit,
    hostPayoutAccountMasked: settlement.hostPayoutAccountMasked,
    hostPayoutAmount: settlement.hostPayoutAmount,
    hostNetShare: settlement.hostNetShare,
    actualFare: settlement.actualFare,
    actualPerPerson: settlement.actualPerPerson,
    refundPerPerson: settlement.refundPerPerson,
    extraChargePerPerson: settlement.extraChargePerPerson,
    ocrScenarioLabel: settlement.ocrScenarioLabel,
    lastEventNotice: settlement.lastEventNotice,
    fareAdjustmentReason: settlement.fareAdjustmentReason ?? null,
    ackUserIds: settlement.ackUserIds ?? [],
    disputedBy: settlement.disputedBy ?? null,
    disputeReason: settlement.disputeReason ?? null,
    pendingAckExpiresAt: settlement.pendingAckExpiresAt
      ? new Date(settlement.pendingAckExpiresAt)
      : null,
    depositDeadlineAt: settlement.depositDeadlineAt
      ? new Date(settlement.depositDeadlineAt)
      : null,
    virtualCardExpiresAt: settlement.virtualCardExpiresAt
      ? new Date(settlement.virtualCardExpiresAt)
      : null,
    settlementDeadlineAt: settlement.settlementDeadlineAt
      ? new Date(settlement.settlementDeadlineAt)
      : null,
    settledAt: settlement.settledAt ? new Date(settlement.settledAt) : null,
    updatedAt: new Date(settlement.updatedAt),
  };
}

function mapRawMongoRoom(doc: RawMongoRoomDoc): RoomDTO {
  const mappedDeposits: DepositLedgerEntryDTO[] = (
    doc.settlement?.deposits ?? []
  ).map((d) => ({
    id: d.id,
    userId: d.userId,
    nickname: d.nickname,
    amount: d.amount,
    status: d.status,
    note: d.note,
    createdAt: normalizeIsoDate(d.createdAt),
    updatedAt: normalizeIsoDate(d.updatedAt),
  }));

  return {
    id: normalizeOid(doc._id),
    hostId: doc.hostId,
    direction: doc.direction,
    origin: doc.origin,
    destination: doc.destination,
    departureTime: doc.departureTime,
    scheduledDepartureAt: doc.scheduledDepartureAt
      ? normalizeIsoDate(doc.scheduledDepartureAt)
      : null,
    recruitExpiresAt: doc.recruitExpiresAt
      ? normalizeIsoDate(doc.recruitExpiresAt)
      : null,
    boardingConfirmedAt: doc.boardingConfirmedAt
      ? normalizeIsoDate(doc.boardingConfirmedAt)
      : null,
    cancelVotes: doc.cancelVotes ?? [],
    cancelledReason: doc.cancelledReason ?? null,
    pinnedNotice: doc.pinnedNotice ?? null,
    archiveExpiresAt: doc.archiveExpiresAt
      ? normalizeIsoDate(doc.archiveExpiresAt)
      : null,
    memo: doc.memo,
    maxCapacity: doc.maxCapacity,
    currentCount: doc.currentCount,
    estimatedFare: doc.estimatedFare,
    totalFare: doc.totalFare ?? null,
    taxiPlate: doc.taxiPlate ?? null,
    status: doc.status,
    members: (doc.members ?? []).map((m) => ({
      userId: m.userId,
      nickname: m.nickname,
      role: m.role,
      trustScore: m.trustScore,
      joinedAt: normalizeIsoDate(m.joinedAt),
    })),
    messages: (doc.messages ?? []).map((msg) => ({
      id: msg.id,
      userId: msg.userId,
      nickname: msg.nickname,
      content: msg.content,
      createdAt: normalizeIsoDate(msg.createdAt),
    })),
    reviews: (doc.reviews ?? []).map((rev) => ({
      id: rev.id,
      reviewerId: rev.reviewerId,
      targetUserId: rev.targetUserId,
      tag: rev.tag,
      createdAt: normalizeIsoDate(rev.createdAt),
    })),
    reports: (doc.reports ?? []).map((rep) => ({
      id: rep.id,
      reporterId: rep.reporterId,
      targetUserId: rep.targetUserId,
      tag: rep.tag,
      penaltyApplied: Boolean(rep.penaltyApplied),
      createdAt: normalizeIsoDate(rep.createdAt),
    })),
    settlement: doc.settlement
      ? {
          mode: doc.settlement.mode ?? "HOST_CARD_ESCROW",
          stage: doc.settlement.stage,
          lockedMemberCount:
            doc.settlement.lockedMemberCount ?? doc.currentCount,
          requiredPayerIds: doc.settlement.requiredPayerIds ?? [],
          paidUserIds: doc.settlement.paidUserIds ?? [],
          deposits: mappedDeposits,
          preDepositTotal: doc.settlement.preDepositTotal,
          preDepositPerPerson: doc.settlement.preDepositPerPerson,
          collectedEscrowAmount:
            doc.settlement.collectedEscrowAmount ??
            sumActiveEscrowDeposits(mappedDeposits),
          virtualCardLast4: doc.settlement.virtualCardLast4 ?? null,
          virtualCardLimit: doc.settlement.virtualCardLimit,
          hostPayoutAccountMasked:
            doc.settlement.hostPayoutAccountMasked ?? null,
          hostPayoutAmount: doc.settlement.hostPayoutAmount ?? 0,
          hostNetShare: doc.settlement.hostNetShare ?? 0,
          actualFare: doc.settlement.actualFare ?? null,
          actualPerPerson: doc.settlement.actualPerPerson ?? null,
          refundPerPerson: doc.settlement.refundPerPerson ?? 0,
          extraChargePerPerson: doc.settlement.extraChargePerPerson ?? 0,
          ocrScenarioLabel: doc.settlement.ocrScenarioLabel ?? null,
          lastEventNotice: doc.settlement.lastEventNotice ?? null,
          fareAdjustmentReason: doc.settlement.fareAdjustmentReason ?? null,
          ackUserIds: doc.settlement.ackUserIds ?? [],
          disputedBy: doc.settlement.disputedBy ?? null,
          disputeReason: doc.settlement.disputeReason ?? null,
          pendingAckExpiresAt: doc.settlement.pendingAckExpiresAt
            ? normalizeIsoDate(doc.settlement.pendingAckExpiresAt)
            : null,
          depositDeadlineAt: doc.settlement.depositDeadlineAt
            ? normalizeIsoDate(doc.settlement.depositDeadlineAt)
            : null,
          virtualCardExpiresAt: doc.settlement.virtualCardExpiresAt
            ? normalizeIsoDate(doc.settlement.virtualCardExpiresAt)
            : null,
          settlementDeadlineAt: doc.settlement.settlementDeadlineAt
            ? normalizeIsoDate(doc.settlement.settlementDeadlineAt)
            : null,
          settledAt: doc.settlement.settledAt
            ? normalizeIsoDate(doc.settlement.settledAt)
            : null,
          updatedAt: normalizeIsoDate(doc.settlement.updatedAt),
        }
      : null,
    createdAt: normalizeIsoDate(doc.createdAt),
    updatedAt: normalizeIsoDate(doc.updatedAt),
  };
}

function mapPrismaRoom(record: {
  id: string;
  hostId: string;
  direction: RoomDirection;
  origin: string;
  destination: string;
  departureTime: string;
  scheduledDepartureAt: Date | null;
  recruitExpiresAt: Date | null;
  boardingConfirmedAt: Date | null;
  cancelVotes: string[];
  cancelledReason: string | null;
  pinnedNotice: string | null;
  archiveExpiresAt: Date | null;
  memo: string;
  maxCapacity: number;
  currentCount: number;
  estimatedFare: number;
  totalFare: number | null;
  taxiPlate: string | null;
  status: RoomStatus;
  members: Array<{
    userId: string;
    nickname: string;
    role: MemberRole;
    trustScore: number;
    joinedAt: Date;
  }>;
  messages: Array<{
    id: string;
    userId: string;
    nickname: string;
    content: string;
    createdAt: Date;
  }>;
  reviews: Array<{
    id: string;
    reviewerId: string;
    targetUserId: string;
    tag: ReviewTag;
    createdAt: Date;
  }>;
  reports: Array<{
    id: string;
    reporterId: string;
    targetUserId: string;
    tag: ReportTag;
    penaltyApplied: boolean;
    createdAt: Date;
  }>;
  settlement: {
    mode: SettlementMode;
    stage: SettlementStage;
    lockedMemberCount: number;
    requiredPayerIds: string[];
    paidUserIds: string[];
    deposits: Array<{
      id: string;
      userId: string;
      nickname: string;
      amount: number;
      status: DepositStatus;
      note: string;
      createdAt: Date;
      updatedAt: Date;
    }>;
    preDepositTotal: number;
    preDepositPerPerson: number;
    collectedEscrowAmount: number;
    virtualCardLast4: string | null;
    virtualCardLimit: number;
    hostPayoutAccountMasked: string | null;
    hostPayoutAmount: number;
    hostNetShare: number;
    actualFare: number | null;
    actualPerPerson: number | null;
    refundPerPerson: number;
    extraChargePerPerson: number;
    ocrScenarioLabel: string | null;
    lastEventNotice: string | null;
    fareAdjustmentReason: string | null;
    ackUserIds: string[];
    disputedBy: string | null;
    disputeReason: string | null;
    pendingAckExpiresAt: Date | null;
    depositDeadlineAt: Date | null;
    virtualCardExpiresAt: Date | null;
    settlementDeadlineAt: Date | null;
    settledAt: Date | null;
    updatedAt: Date;
  } | null;
  createdAt: Date;
  updatedAt: Date;
}): RoomDTO {
  const mappedDeposits: DepositLedgerEntryDTO[] = (
    record.settlement?.deposits ?? []
  ).map((d) => ({
    id: d.id,
    userId: d.userId,
    nickname: d.nickname,
    amount: d.amount,
    status: d.status,
    note: d.note,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  }));

  return {
    id: record.id,
    hostId: record.hostId,
    direction: record.direction,
    origin: record.origin,
    destination: record.destination,
    departureTime: record.departureTime,
    scheduledDepartureAt: record.scheduledDepartureAt
      ? record.scheduledDepartureAt.toISOString()
      : null,
    recruitExpiresAt: record.recruitExpiresAt
      ? record.recruitExpiresAt.toISOString()
      : null,
    boardingConfirmedAt: record.boardingConfirmedAt
      ? record.boardingConfirmedAt.toISOString()
      : null,
    cancelVotes: record.cancelVotes ?? [],
    cancelledReason: record.cancelledReason ?? null,
    pinnedNotice: record.pinnedNotice ?? null,
    archiveExpiresAt: record.archiveExpiresAt
      ? record.archiveExpiresAt.toISOString()
      : null,
    memo: record.memo,
    maxCapacity: record.maxCapacity,
    currentCount: record.currentCount,
    estimatedFare: record.estimatedFare,
    totalFare: record.totalFare,
    taxiPlate: record.taxiPlate,
    status: record.status,
    members: record.members.map((m) => ({
      userId: m.userId,
      nickname: m.nickname,
      role: m.role,
      trustScore: m.trustScore,
      joinedAt: m.joinedAt.toISOString(),
    })),
    messages: record.messages.map((msg) => ({
      id: msg.id,
      userId: msg.userId,
      nickname: msg.nickname,
      content: msg.content,
      createdAt: msg.createdAt.toISOString(),
    })),
    reviews: (record.reviews ?? []).map((rev) => ({
      id: rev.id,
      reviewerId: rev.reviewerId,
      targetUserId: rev.targetUserId,
      tag: rev.tag,
      createdAt: rev.createdAt.toISOString(),
    })),
    reports: (record.reports ?? []).map((rep) => ({
      id: rep.id,
      reporterId: rep.reporterId,
      targetUserId: rep.targetUserId,
      tag: rep.tag,
      penaltyApplied: Boolean(rep.penaltyApplied),
      createdAt: rep.createdAt.toISOString(),
    })),
    settlement: record.settlement
      ? {
          mode: record.settlement.mode ?? "HOST_CARD_ESCROW",
          stage: record.settlement.stage,
          lockedMemberCount:
            record.settlement.lockedMemberCount ?? record.currentCount,
          requiredPayerIds: record.settlement.requiredPayerIds ?? [],
          paidUserIds: record.settlement.paidUserIds,
          deposits: mappedDeposits,
          preDepositTotal: record.settlement.preDepositTotal,
          preDepositPerPerson: record.settlement.preDepositPerPerson,
          collectedEscrowAmount:
            record.settlement.collectedEscrowAmount ??
            sumActiveEscrowDeposits(mappedDeposits),
          virtualCardLast4: record.settlement.virtualCardLast4,
          virtualCardLimit: record.settlement.virtualCardLimit,
          hostPayoutAccountMasked: record.settlement.hostPayoutAccountMasked,
          hostPayoutAmount: record.settlement.hostPayoutAmount,
          hostNetShare: record.settlement.hostNetShare ?? 0,
          actualFare: record.settlement.actualFare,
          actualPerPerson: record.settlement.actualPerPerson,
          refundPerPerson: record.settlement.refundPerPerson,
          extraChargePerPerson: record.settlement.extraChargePerPerson,
          ocrScenarioLabel: record.settlement.ocrScenarioLabel,
          lastEventNotice: record.settlement.lastEventNotice ?? null,
          fareAdjustmentReason: record.settlement.fareAdjustmentReason ?? null,
          ackUserIds: record.settlement.ackUserIds ?? [],
          disputedBy: record.settlement.disputedBy ?? null,
          disputeReason: record.settlement.disputeReason ?? null,
          pendingAckExpiresAt: record.settlement.pendingAckExpiresAt
            ? record.settlement.pendingAckExpiresAt.toISOString()
            : null,
          depositDeadlineAt: record.settlement.depositDeadlineAt
            ? record.settlement.depositDeadlineAt.toISOString()
            : null,
          virtualCardExpiresAt: record.settlement.virtualCardExpiresAt
            ? record.settlement.virtualCardExpiresAt.toISOString()
            : null,
          settlementDeadlineAt: record.settlement.settlementDeadlineAt
            ? record.settlement.settlementDeadlineAt.toISOString()
            : null,
          settledAt: record.settlement.settledAt
            ? record.settlement.settledAt.toISOString()
            : null,
          updatedAt: record.settlement.updatedAt.toISOString(),
        }
      : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

class MongoPrismaRoomRepository implements RoomRepository {
  public readonly mode: StorageMode = "mongodb";
  private schemaBackfilled = false;

  private async ensureSchemaBackfilled(): Promise<void> {
    if (this.schemaBackfilled) return;
    const prisma = getPrismaClient();
    try {
      await prisma.$runCommandRaw({
        update: "rooms",
        updates: [
          {
            q: { cancelVotes: { $exists: false } },
            u: { $set: { cancelVotes: [] } },
            multi: true,
          },
          {
            q: { reports: { $exists: false } },
            u: { $set: { reports: [] } },
            multi: true,
          },
        ],
      });
      await prisma.$runCommandRaw({
        createIndexes: "rooms",
        indexes: [
          {
            key: { archiveExpiresAt: 1 },
            name: "rooms_archive_ttl",
            expireAfterSeconds: 0,
          },
        ],
      });
    } catch {
      // 이미 필드가 존재하거나 권한 제한 시 무시
    }
    this.schemaBackfilled = true;
  }

  private async expireStaleRooms(
    nowMs = Date.now(),
    targetRoomId?: string
  ): Promise<void> {
    await this.ensureSchemaBackfilled();
    const prisma = getPrismaClient();
    const rows = await prisma.room.findMany({
      where: {
        ...(targetRoomId ? { id: targetRoomId } : {}),
        status: { in: ["RECRUITING", "MATCHED"] },
      },
      take: targetRoomId ? 1 : 50,
    });

    for (const row of rows) {
      const dto = mapPrismaRoom(row);
      const patch = evaluateRoomExpiration(dto, nowMs);
      if (!patch) continue;

      const wasEscrowTimeout =
        patch.nextStatus === "CANCELLED" &&
        (dto.settlement?.stage === "HOST_ESCROW_READY" ||
          dto.settlement?.stage === "VIRTUAL_CARD_ISSUED");

      const nextMessages = [...dto.messages, patch.systemMessage].slice(-50);
      await prisma.room.update({
        where: { id: dto.id },
        data: {
          status: patch.nextStatus,
          maxCapacity: patch.nextMaxCapacity,
          ...(patch.nextMembers
            ? {
                currentCount: patch.nextMembers.length,
                members: patch.nextMembers.map((m) => ({
                  userId: m.userId,
                  nickname: m.nickname,
                  role: m.role,
                  trustScore: m.trustScore,
                  joinedAt: new Date(m.joinedAt),
                })),
              }
            : {}),
          totalFare: patch.nextTotalFare,
          recruitExpiresAt: patch.nextRecruitExpiresAt
            ? new Date(patch.nextRecruitExpiresAt)
            : null,
          boardingConfirmedAt: patch.nextBoardingConfirmedAt
            ? new Date(patch.nextBoardingConfirmedAt)
            : null,
          cancelVotes: patch.nextCancelVotes,
          cancelledReason: patch.nextCancelledReason,
          archiveExpiresAt: computeArchiveExpiresAt(patch.nextStatus, nowMs),
          settlement: toPrismaSettlementInput(patch.nextSettlement),
          messages: nextMessages.map((msg) => ({
            id: msg.id,
            userId: msg.userId,
            nickname: msg.nickname,
            content: msg.content,
            createdAt: new Date(msg.createdAt),
          })),
        },
      });

      if (wasEscrowTimeout) {
        await this.adjustUserTrustBonus(dto.hostId, -2);
      }
      if (
        patch.nextStatus === "COMPLETED" ||
        patch.nextStatus === "CANCELLED"
      ) {
        await this.releaseRoomMemberLocks(dto.id);
      } else if (patch.evictedUserIds && patch.evictedUserIds.length > 0) {
        for (const evictedId of patch.evictedUserIds) {
          await this.releaseUserActiveLock(evictedId, dto.id);
        }
      }
    }
  }

  private async ensureMembersHaveNoOtherActiveRoom(
    room: RoomDTO
  ): Promise<void> {
    const prisma = getPrismaClient();
    const memberIds = room.members.map((m) => m.userId);
    if (memberIds.length === 0) return;

    const raw = (await prisma.$runCommandRaw({
      find: "rooms",
      filter: {
        _id: { $ne: { $oid: room.id } },
        status: { $in: ["RECRUITING", "MATCHED"] },
        "members.userId": { $in: memberIds },
      },
      projection: { _id: 1 },
      limit: 1,
    })) as unknown as {
      cursor?: { firstBatch?: Array<{ _id?: unknown }> };
    };

    if ((raw.cursor?.firstBatch?.length ?? 0) > 0) {
      throw new RoomDomainError(
        "ALREADY_IN_ACTIVE_ROOM",
        "이미 다른 동승팟에 참여 중인 학우가 있어 이 방을 다시 열 수 없습니다. 새 택시팟을 만들어 이용해 주세요.",
        409
      );
    }
  }

  async getUserTrustBonus(userId: string): Promise<number> {
    const prisma = getPrismaClient();
    const row = await prisma.userTrust.findUnique({ where: { userId } });
    return row?.bonus ?? 0;
  }

  private async adjustUserTrustBonus(
    userId: string,
    delta: number
  ): Promise<number> {
    const prisma = getPrismaClient();
    const current = await this.getUserTrustBonus(userId);
    const next = Math.max(
      MIN_TRUST_BONUS,
      Math.min(MAX_TRUST_BONUS, current + delta)
    );
    const row = await prisma.userTrust.upsert({
      where: { userId },
      create: { userId, bonus: next },
      update: { bonus: next },
    });
    return row.bonus;
  }

  private async acquireUserActiveLock(
    userId: string,
    targetRoomId: string
  ): Promise<void> {
    await this.expireStaleRooms();
    const prisma = getPrismaClient();

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await prisma.userActiveLock.create({
          data: { userId, roomId: targetRoomId },
        });
        return;
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code !== "P2002") {
          await this.ensureNoActiveRoom(userId, targetRoomId);
          throw err;
        }

        const existingLock = await prisma.userActiveLock.findUnique({
          where: { userId },
        });
        if (existingLock && existingLock.roomId === targetRoomId) {
          return;
        }

        await this.ensureNoActiveRoom(userId, targetRoomId);
        // 기존 락이 가리키던 방이 이미 종료/만료된 고아 락이면 안전하게 회수 후 재시도
        await prisma.userActiveLock.deleteMany({ where: { userId } });
      }
    }

    await this.ensureNoActiveRoom(userId, targetRoomId);
  }

  private async releaseUserActiveLock(
    userId: string,
    roomId?: string
  ): Promise<void> {
    const prisma = getPrismaClient();
    try {
      await prisma.userActiveLock.deleteMany({
        where: { userId, ...(roomId ? { roomId } : {}) },
      });
    } catch {
      // 이미 해제됨
    }
  }

  private async releaseRoomMemberLocks(roomId: string): Promise<void> {
    const prisma = getPrismaClient();
    try {
      await prisma.userActiveLock.deleteMany({ where: { roomId } });
    } catch {
      // 무시
    }
  }

  async listRooms(filter?: RoomListFilter): Promise<RoomDTO[]> {
    await this.expireStaleRooms();
    const prisma = getPrismaClient();
    const where: Prisma.RoomWhereInput = {};

    if (filter?.direction) {
      where.direction = filter.direction;
    }
    if (filter?.status === "HISTORY") {
      where.status = { in: ["COMPLETED", "CANCELLED"] };
    } else if (filter?.status && filter.status !== "ALL") {
      where.status = filter.status;
    } else if (!filter?.status) {
      where.status = { in: ["RECRUITING", "MATCHED"] };
    }

    if (filter?.memberId) {
      where.members = {
        some: { userId: filter.memberId },
      };
    }

    const isHistory = filter?.status === "HISTORY";
    const isAll = filter?.status === "ALL";
    const rows = await prisma.room.findMany({
      where,
      orderBy: isHistory
        ? [{ updatedAt: "desc" }]
        : isAll
          ? [{ createdAt: "desc" }]
          : [{ departureTime: "asc" }, { createdAt: "desc" }],
      take: isHistory ? 20 : isAll ? 100 : 50,
    });

    const mapped = rows.map(mapPrismaRoom);
    if (!isHistory) {
      mapped.sort((a, b) => {
        if (a.scheduledDepartureAt && b.scheduledDepartureAt) {
          return a.scheduledDepartureAt.localeCompare(b.scheduledDepartureAt);
        }
        return a.departureTime.localeCompare(b.departureTime);
      });
    }
    return mapped;
  }

  async getRoomById(roomId: string): Promise<RoomDTO | null> {
    if (!OBJECT_ID_PATTERN.test(roomId)) {
      return null;
    }
    await this.expireStaleRooms(Date.now(), roomId);
    const prisma = getPrismaClient();
    const row = await prisma.room.findUnique({ where: { id: roomId } });
    return row ? mapPrismaRoom(row) : null;
  }

  private async ensureNoActiveRoom(
    userId: string,
    excludeRoomId?: string
  ): Promise<void> {
    await this.expireStaleRooms();
    const prisma = getPrismaClient();
    const filter = {
      status: { $in: ["RECRUITING", "MATCHED"] },
      "members.userId": userId,
      ...(excludeRoomId && OBJECT_ID_PATTERN.test(excludeRoomId)
        ? { _id: { $ne: { $oid: excludeRoomId } } }
        : {}),
    };
    const raw = (await prisma.$runCommandRaw({
      find: "rooms",
      filter,
      projection: { _id: 1, origin: 1, destination: 1 },
      limit: 1,
    })) as unknown as {
      cursor?: {
        firstBatch?: Array<{
          _id?: unknown;
          origin?: string;
          destination?: string;
        }>;
      };
    };
    const active = raw.cursor?.firstBatch?.[0];
    if (active) {
      throw new RoomDomainError(
        "ALREADY_IN_ACTIVE_ROOM",
        `이미 다른 동승팟(${active.origin ?? "출발"} → ${active.destination ?? "도착"})에 참여 중입니다. 기존 동승팟에서 탈퇴한 후 이용해 주세요.`,
        409
      );
    }
  }

  private async ensureUserNotSuspended(userId: string): Promise<void> {
    const prisma = getPrismaClient();
    const acc = await prisma.user.findUnique({
      where: { userId },
      select: { status: true },
    });
    if (acc?.status === "SUSPENDED") {
      throw new RoomDomainError(
        "ACCOUNT_SUSPENDED",
        "운영 정책 위반으로 이용이 정지된 계정입니다. 관리자에게 문의해 주세요.",
        403
      );
    }
  }

  async createRoom(input: CreateRoomInput): Promise<RoomDTO> {
    if ((input.host.trustScore ?? 37) < 35) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "신뢰점수가 35점 미만인 계정은 새 동승팟(방장)을 개설할 수 없습니다.",
        403
      );
    }
    await this.ensureUserNotSuspended(input.host.userId);
    await this.ensureNoActiveRoom(input.host.userId);
    const pendingRoomId = `pending-${crypto.randomBytes(6).toString("hex")}`;
    await this.acquireUserActiveLock(input.host.userId, pendingRoomId);

    const prisma = getPrismaClient();
    const now = new Date();
    const scheduledDepartureAt = resolveScheduledDepartureAt(
      input.departureTime,
      now
    );
    const recruitExpiresAt = computeRecruitExpiresAt(scheduledDepartureAt, now);

    try {
      const created = await prisma.room.create({
        data: {
          hostId: input.host.userId,
          direction: input.direction,
          origin: input.origin,
          destination: input.destination,
          departureTime: input.departureTime,
          scheduledDepartureAt,
          recruitExpiresAt,
          boardingConfirmedAt: null,
          cancelVotes: [],
          cancelledReason: null,
          memo: input.memo,
          maxCapacity: input.maxCapacity,
          currentCount: 1,
          estimatedFare: input.estimatedFare,
          status: "RECRUITING",
          members: [
            {
              userId: input.host.userId,
              nickname: input.host.nickname,
              role: "HOST",
              trustScore: input.host.trustScore ?? 37,
              joinedAt: now,
            },
          ],
          messages: [],
          reviews: [],
          reports: [],
          ...(input.settlementMode === "VIRTUAL_CARD"
            ? {
                settlement: toPrismaSettlementInput({
                  mode: "VIRTUAL_CARD",
                  stage: "IDLE",
                  lockedMemberCount: 0,
                  requiredPayerIds: [],
                  paidUserIds: [],
                  deposits: [],
                  preDepositTotal: 0,
                  preDepositPerPerson: 0,
                  collectedEscrowAmount: 0,
                  virtualCardLast4: null,
                  virtualCardLimit: 0,
                  hostPayoutAccountMasked: null,
                  hostPayoutAmount: 0,
                  hostNetShare: 0,
                  actualFare: null,
                  actualPerPerson: null,
                  refundPerPerson: 0,
                  extraChargePerPerson: 0,
                  ocrScenarioLabel: null,
                  lastEventNotice: null,
                  settledAt: null,
                  updatedAt: now.toISOString(),
                }),
              }
            : {}),
        },
      });
      await prisma.userActiveLock
        .updateMany({
          where: { userId: input.host.userId, roomId: pendingRoomId },
          data: { roomId: created.id },
        })
        .catch(() => {});
      return mapPrismaRoom(created);
    } catch (err) {
      await this.releaseUserActiveLock(input.host.userId, pendingRoomId);
      throw err;
    }
  }

  async joinRoomAtomic(
    roomId: string,
    input: JoinRoomInput
  ): Promise<JoinRoomResult> {
    if (!OBJECT_ID_PATTERN.test(roomId)) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }

    await this.ensureUserNotSuspended(input.userId);
    await this.ensureNoActiveRoom(input.userId, roomId);
    await this.acquireUserActiveLock(input.userId, roomId);

    const prisma = getPrismaClient();
    const nowIso = new Date().toISOString();

    const rawResult = (await prisma.$runCommandRaw({
      findAndModify: "rooms",
      query: {
        _id: { $oid: roomId },
        status: "RECRUITING",
        $expr: { $lt: ["$currentCount", "$maxCapacity"] },
        "members.userId": { $ne: input.userId },
      },
      update: {
        $push: {
          members: {
            userId: input.userId,
            nickname: input.nickname,
            role: "PASSENGER",
            trustScore: input.trustScore ?? 37,
            joinedAt: { $date: nowIso },
          },
        },
        $inc: { currentCount: 1 },
        $set: { updatedAt: { $date: nowIso } },
      },
      new: true,
    })) as unknown as { value?: RawMongoRoomDoc | null };

    if (!rawResult.value) {
      const existing = await this.getRoomById(roomId);
      if (existing && existing.members.some((m) => m.userId === input.userId)) {
        throw new RoomDomainError(
          "ALREADY_JOINED",
          "이미 해당 택시팟에 참여 중입니다.",
          409
        );
      }
      await this.releaseUserActiveLock(input.userId, roomId);
      if (!existing) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      if (existing.currentCount >= existing.maxCapacity) {
        throw new RoomDomainError(
          "ROOM_FULL",
          `정원(${existing.maxCapacity}명)이 마감되어 참여할 수 없습니다.`,
          409
        );
      }
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "이미 모집이 마감되어 정산이 진행 중인 방입니다.",
        409
      );
    }

    let room = mapRawMongoRoom(rawResult.value);
    const matched = room.currentCount >= room.maxCapacity;

    if (matched && room.status === "RECRUITING") {
      const statusResult = (await prisma.$runCommandRaw({
        findAndModify: "rooms",
        query: {
          _id: { $oid: roomId },
          status: "RECRUITING",
          $expr: { $gte: ["$currentCount", "$maxCapacity"] },
        },
        update: {
          $set: {
            status: "MATCHED",
            updatedAt: { $date: new Date().toISOString() },
          },
        },
        new: true,
      })) as unknown as { value?: RawMongoRoomDoc | null };

      if (statusResult.value) {
        room = mapRawMongoRoom(statusResult.value);
      }
    }

    return { room, matched };
  }

  async leaveRoomAtomic(
    roomId: string,
    userId: string
  ): Promise<LeaveRoomResult> {
    if (!OBJECT_ID_PATTERN.test(roomId)) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }

    const existingBefore = await this.getRoomById(roomId);
    if (!existingBefore) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    const leavingMember = existingBefore.members.find(
      (m) => m.userId === userId
    );
    if (!leavingMember) {
      throw new RoomDomainError(
        "NOT_A_MEMBER",
        "해당 택시팟의 참여자가 아닙니다.",
        409
      );
    }

    // 불변식 ③: 전원 예치 완료 또는 정산 완료 상태에서는 임의 퇴장 원천 차단 (C5/C6/C7)
    if (
      existingBefore.status === "COMPLETED" ||
      (existingBefore.settlement &&
        HARD_LOCKED_STAGES.has(existingBefore.settlement.stage))
    ) {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        existingBefore.status === "COMPLETED"
          ? "정산이 완료된 택시팟에서는 퇴장할 수 없습니다."
          : "전원 120% 예치가 완료되어 임의로 나갈 수 없습니다. 탑승 전 합의 취소는 방장의 「운행 취소 · 전원 환불」을 이용해 주세요.",
        409
      );
    }

    const prisma = getPrismaClient();
    const nowIso = new Date().toISOString();

    // DB 원자적 락: 동시 최종 예치와 경합해도 LOCKED 스테이지에 들어가면 퇴장 거절!
    const pullResult = (await prisma.$runCommandRaw({
      findAndModify: "rooms",
      query: {
        _id: { $oid: roomId },
        status: { $in: ["RECRUITING", "MATCHED"] },
        "members.userId": userId,
        "settlement.stage": {
          $nin: ["HOST_ESCROW_READY", "VIRTUAL_CARD_ISSUED", "SETTLED"],
        },
      },
      update: {
        $pull: { members: { userId }, cancelVotes: userId },
        $inc: { currentCount: -1 },
        $set: { updatedAt: { $date: nowIso } },
      },
      new: true,
    })) as unknown as { value?: RawMongoRoomDoc | null };

    if (!pullResult.value) {
      const latest = await this.getRoomById(roomId);
      if (
        latest &&
        (latest.status === "COMPLETED" ||
          (latest.settlement &&
            HARD_LOCKED_STAGES.has(latest.settlement.stage)))
      ) {
        throw new RoomDomainError(
          "SETTLEMENT_LOCKED",
          "전원 예치가 완료되어 임의로 나갈 수 없습니다. 방장의 「운행 취소 · 전원 환불」을 이용해 주세요.",
          409
        );
      }
      throw new RoomDomainError(
        "NOT_A_MEMBER",
        "해당 택시팟에서 퇴장할 수 없는 상태입니다.",
        409
      );
    }

    let room = mapRawMongoRoom(pullResult.value);
    let promotedHostId: string | null = null;
    let cancelled = false;
    let refundedCount = 0;
    let refundedAmount = 0;

    // 불변식 ③: 예치 진행 중(DEPOSIT_COLLECTING) 퇴장 시 HELD 예치금 전원 100% 자동 환불 롤백 (C2/C3/C4)
    const heldBefore = getHeldDeposits(room.settlement?.deposits ?? []);
    let nextSettlement: RoomSettlementDTO | null = room.settlement;
    const nextMessages = [...room.messages];

    if (heldBefore.length > 0 && room.settlement) {
      const rollback = refundAllHeldDeposits(
        room.settlement.deposits,
        `${leavingMember.nickname}님 퇴장 · 인원 변경으로 100% 자동 환불`,
        nowIso
      );
      refundedCount = rollback.refundedCount;
      refundedAmount = rollback.refundedAmount;

      const notice = `${leavingMember.nickname}님 퇴장으로 인원이 변경되어 기존 예치금 ${refundedCount}건(총 ${refundedAmount.toLocaleString("ko-KR")}원)이 100% 자동 환불되었습니다.`;
      nextMessages.push(createSystemMessage(notice, nowIso));

      nextSettlement = {
        ...room.settlement,
        stage: "IDLE",
        lockedMemberCount: 0,
        requiredPayerIds: [],
        paidUserIds: [],
        deposits: rollback.nextDeposits,
        collectedEscrowAmount: 0,
        virtualCardLast4: null,
        lastEventNotice: notice,
        updatedAt: nowIso,
      };
    } else if (room.settlement && room.settlement.stage === "IDLE") {
      // IDLE 상태에서 퇴장 시 스냅샷 초기화(과거 환불 원장은 보존)
      nextSettlement =
        room.settlement.deposits.length > 0
          ? {
              ...room.settlement,
              lockedMemberCount: 0,
              requiredPayerIds: [],
              paidUserIds: [],
              collectedEscrowAmount: 0,
              updatedAt: nowIso,
            }
          : null;
    }

    if (room.members.length === 0) {
      cancelled = true;
      const updated = await prisma.room.update({
        where: { id: roomId },
        data: {
          status: "CANCELLED",
          currentCount: 0,
          recruitExpiresAt: null,
          boardingConfirmedAt: null,
          cancelVotes: [],
          cancelledReason: "참여자 전원 퇴장으로 택시팟이 자동 종료되었습니다.",
          archiveExpiresAt: computeArchiveExpiresAt("CANCELLED"),
          settlement: toPrismaSettlementInput(nextSettlement),
          messages: nextMessages.slice(-50).map((msg) => ({
            id: msg.id,
            userId: msg.userId,
            nickname: msg.nickname,
            content: msg.content,
            createdAt: new Date(msg.createdAt),
          })),
        },
      });
      room = mapPrismaRoom(updated);
    } else {
      const nextMembers = room.members.map((m) => ({
        userId: m.userId,
        nickname: m.nickname,
        role: m.role,
        trustScore: m.trustScore,
        joinedAt: new Date(m.joinedAt),
      }));

      let nextHostId = room.hostId;
      if (room.hostId === userId && nextMembers[0]) {
        nextMembers[0].role = "HOST";
        nextHostId = nextMembers[0].userId;
        promotedHostId = nextHostId;
      }

      const nextStatus: RoomStatus =
        room.status === "MATCHED" && nextMembers.length < room.maxCapacity
          ? "RECRUITING"
          : room.status === "MATCHED"
            ? "RECRUITING"
            : room.status;

      const updated = await prisma.room.update({
        where: { id: roomId },
        data: {
          hostId: nextHostId,
          status: nextStatus,
          currentCount: nextMembers.length,
          cancelVotes: room.cancelVotes.filter((id) => id !== userId),
          members: nextMembers,
          settlement: toPrismaSettlementInput(nextSettlement),
          messages: nextMessages.slice(-50).map((msg) => ({
            id: msg.id,
            userId: msg.userId,
            nickname: msg.nickname,
            content: msg.content,
            createdAt: new Date(msg.createdAt),
          })),
        },
      });
      room = mapPrismaRoom(updated);
    }

    await this.releaseUserActiveLock(userId, roomId);

    return {
      room,
      promotedHostId,
      cancelled,
      refundedCount,
      refundedAmount,
    };
  }

  async quickMatchAtomic(input: QuickMatchInput): Promise<JoinRoomResult> {
    if ((input.trustScore ?? 37) < 32) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "신뢰점수가 32점 미만인 계정은 번개 자동 매칭을 이용할 수 없습니다.",
        403
      );
    }
    await this.ensureNoActiveRoom(input.userId);
    const candidates = await this.listRooms({
      direction: input.direction,
      status: "RECRUITING",
    });

    const nowMs = Date.now();
    for (const candidate of candidates) {
      if (candidate.currentCount >= candidate.maxCapacity) {
        continue;
      }
      if (
        candidate.scheduledDepartureAt &&
        Date.parse(candidate.scheduledDepartureAt) < nowMs
      ) {
        continue;
      }
      if (candidate.members.some((m) => m.userId === input.userId)) {
        continue;
      }
      try {
        return await this.joinRoomAtomic(candidate.id, {
          userId: input.userId,
          nickname: input.nickname,
          trustScore: input.trustScore,
        });
      } catch (err) {
        if (
          err instanceof RoomDomainError &&
          (err.code === "ROOM_FULL" || err.code === "ROOM_NOT_RECRUITING")
        ) {
          continue;
        }
        throw err;
      }
    }

    throw new RoomDomainError(
      "NO_AVAILABLE_ROOM",
      "현재 즉시 참여 가능한 빈 택시팟이 없습니다. 새 팟을 만들어 보세요!",
      404
    );
  }

  async addMessageAtomic(
    roomId: string,
    input: CreateMessageInput
  ): Promise<{ room: RoomDTO; message: RoomMessageDTO }> {
    if (!OBJECT_ID_PATTERN.test(roomId)) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }

    const prisma = getPrismaClient();
    const nowIso = new Date().toISOString();
    const message: RoomMessageDTO = {
      id: `msg-${crypto.randomBytes(5).toString("hex")}`,
      userId: input.userId,
      nickname: input.nickname,
      content: input.content,
      createdAt: nowIso,
    };

    const rawResult = (await prisma.$runCommandRaw({
      findAndModify: "rooms",
      query: {
        _id: { $oid: roomId },
        status: { $in: ["RECRUITING", "MATCHED", "COMPLETED"] },
        "members.userId": input.userId,
      },
      update: {
        $push: {
          messages: {
            $each: [
              {
                id: message.id,
                userId: message.userId,
                nickname: message.nickname,
                content: message.content,
                createdAt: { $date: nowIso },
              },
            ],
            $slice: -50,
          },
        },
        $set: { updatedAt: { $date: nowIso } },
      },
      new: true,
    })) as unknown as { value?: RawMongoRoomDoc | null };

    if (!rawResult.value) {
      const existing = await this.getRoomById(roomId);
      if (!existing) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      throw new RoomDomainError(
        "NOT_A_MEMBER",
        "택시팟에 참여한 사용자만 메모를 남길 수 있습니다.",
        403
      );
    }

    return { room: mapRawMongoRoom(rawResult.value), message };
  }

  async updateTaxiPlateAtomic(
    roomId: string,
    input: UpdateTaxiPlateInput
  ): Promise<{ room: RoomDTO; trustBonusApplied: boolean }> {
    return this.updateRoomPatchAtomic(roomId, input);
  }

  async updateRoomPatchAtomic(
    roomId: string,
    input: UpdateRoomPatchInput
  ): Promise<{ room: RoomDTO; trustBonusApplied: boolean }> {
    const existing = await this.getRoomById(roomId);
    if (!existing) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    if (existing.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "방 정보·번호판·공지 수정은 방장만 할 수 있습니다.",
        403
      );
    }
    if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 종료되거나 정산 완료된 택시팟은 수정할 수 없습니다.",
        409
      );
    }

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const hasRouteFareTimeChange =
      input.origin !== undefined ||
      input.destination !== undefined ||
      input.departureTime !== undefined ||
      input.estimatedFare !== undefined;

    if (hasRouteFareTimeChange) {
      const stage = existing.settlement?.stage ?? "IDLE";
      const hasHeld = getHeldDeposits(existing.settlement?.deposits ?? []).length > 0;
      if (stage !== "IDLE" || hasHeld) {
        throw new RoomDomainError(
          "SETTLEMENT_LOCKED",
          "예치 결제가 시작된 이후에는 노선·출발시각·예상요금을 변경할 수 없습니다.",
          409
        );
      }
    }

    const nextOrigin = input.origin ?? existing.origin;
    const nextDestination = input.destination ?? existing.destination;
    if (nextOrigin.trim().toLowerCase() === nextDestination.trim().toLowerCase()) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "출발지와 도착지는 서로 다르게 입력해 주세요.",
        400
      );
    }

    const nextDepartureTime = input.departureTime ?? existing.departureTime;
    const nextEstimatedFare = input.estimatedFare ?? existing.estimatedFare;
    const nextScheduled =
      input.departureTime !== undefined
        ? resolveScheduledDepartureAt(nextDepartureTime, nowDate)
        : existing.scheduledDepartureAt
          ? new Date(existing.scheduledDepartureAt)
          : null;
    const nextRecruitExpiry =
      input.departureTime !== undefined &&
      nextScheduled &&
      !existing.hostId.startsWith("erica_host_")
        ? computeRecruitExpiresAt(nextScheduled, nowDate)
        : existing.recruitExpiresAt
          ? new Date(existing.recruitExpiresAt)
          : null;

    let nextSettlement = existing.settlement;
    if (
      nextEstimatedFare !== existing.estimatedFare &&
      nextSettlement &&
      nextSettlement.stage === "IDLE" &&
      nextSettlement.lockedMemberCount >= 2
    ) {
      const pre = calculatePreDeposit(
        nextEstimatedFare,
        nextSettlement.lockedMemberCount
      );
      nextSettlement = {
        ...nextSettlement,
        preDepositTotal: pre.preDepositTotal,
        preDepositPerPerson: pre.preDepositPerPerson,
        virtualCardLimit:
          nextSettlement.mode === "VIRTUAL_CARD" ? pre.preDepositTotal : 0,
        updatedAt: nowIso,
      };
    }

    const nextPinnedNotice =
      input.pinnedNotice === undefined
        ? existing.pinnedNotice
        : input.pinnedNotice === null || input.pinnedNotice.trim() === ""
          ? null
          : input.pinnedNotice.trim();

    const changeLogs: string[] = [];
    if (input.origin !== undefined || input.destination !== undefined) {
      changeLogs.push(`노선(${nextOrigin} → ${nextDestination})`);
    }
    if (input.departureTime !== undefined) {
      changeLogs.push(`출발시각(${nextDepartureTime})`);
    }
    if (input.estimatedFare !== undefined) {
      changeLogs.push(
        `예상요금(${nextEstimatedFare.toLocaleString("ko-KR")}원)`
      );
    }
    if (input.pinnedNotice !== undefined && nextPinnedNotice) {
      changeLogs.push(`고정공지("${nextPinnedNotice}")`);
    }

    const prisma = getPrismaClient();
    const trustBonusApplied =
      Boolean(input.taxiPlate) && !existing.taxiPlate;
    const nextMembers = existing.members.map((m) => ({
      userId: m.userId,
      nickname: m.nickname,
      role: m.role,
      trustScore:
        trustBonusApplied && m.userId === existing.hostId
          ? Math.min(100, m.trustScore + 1)
          : m.trustScore,
      joinedAt: new Date(m.joinedAt),
    }));

    const shouldConfirmBoarding =
      Boolean(input.taxiPlate) &&
      !existing.boardingConfirmedAt &&
      (existing.settlement?.stage === "HOST_ESCROW_READY" ||
        existing.settlement?.stage === "VIRTUAL_CARD_ISSUED");

    const nextMessages =
      changeLogs.length > 0
        ? [
            ...existing.messages,
            createSystemMessage(
              `방장이 방 정보를 수정했습니다: ${changeLogs.join(", ")}`,
              nowIso
            ),
          ].slice(-50)
        : null;

    const updated = await prisma.room.update({
      where: { id: roomId },
      data: {
        ...(input.taxiPlate !== undefined ? { taxiPlate: input.taxiPlate } : {}),
        origin: nextOrigin,
        destination: nextDestination,
        departureTime: nextDepartureTime,
        scheduledDepartureAt: nextScheduled,
        recruitExpiresAt: nextRecruitExpiry,
        estimatedFare: nextEstimatedFare,
        pinnedNotice: nextPinnedNotice,
        members: nextMembers,
        settlement: toPrismaSettlementInput(nextSettlement),
        ...(shouldConfirmBoarding
          ? { boardingConfirmedAt: nowDate, cancelVotes: [] }
          : {}),
        ...(nextMessages
          ? {
              messages: nextMessages.map((msg) => ({
                id: msg.id,
                userId: msg.userId,
                nickname: msg.nickname,
                content: msg.content,
                createdAt: new Date(msg.createdAt),
              })),
            }
          : {}),
      },
    });

    if (trustBonusApplied) {
      await this.adjustUserTrustBonus(existing.hostId, 1);
    }

    return { room: mapPrismaRoom(updated), trustBonusApplied };
  }

  async processSettlementActionAtomic(
    roomId: string,
    input: SettlementActionInput
  ): Promise<RoomDTO> {
    const prisma = getPrismaClient();

    for (let attempt = 0; attempt < 3; attempt++) {
      const existing = await this.getRoomById(roomId);
      if (!existing) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }

      if (
        input.action === "reset_demo" &&
        (existing.status === "COMPLETED" || existing.status === "CANCELLED")
      ) {
        await this.ensureMembersHaveNoOtherActiveRoom(existing);
      }

      const {
        nextSettlement,
        nextStatus,
        nextMaxCapacity,
        nextTotalFare,
        nextRecruitExpiresAt,
        nextBoardingConfirmedAt,
        nextCancelVotes,
        nextCancelledReason,
        clearReviews,
        systemMessage,
      } = computeNextSettlementTransition(existing, input);

      let expectedUpdatedAt = new Date(existing.updatedAt);

      // A6 동시성 방어: lock_room은 단일 문서 원자적 상태 전이로 뒤늦은 /join 경합을 원천 차단
      if (input.action === "lock_room" && existing.status === "RECRUITING") {
        const lockTs = new Date();
        const lockedRaw = (await prisma.$runCommandRaw({
          findAndModify: "rooms",
          query: {
            _id: { $oid: roomId },
            status: "RECRUITING",
            hostId: input.userId,
            currentCount: existing.currentCount,
          },
          update: {
            $set: {
              status: "MATCHED",
              maxCapacity: existing.currentCount,
              updatedAt: { $date: lockTs.toISOString() },
            },
          },
          new: true,
        })) as unknown as { value?: RawMongoRoomDoc | null };

        if (!lockedRaw.value) {
          const refreshed = await this.getRoomById(roomId);
          if (refreshed && refreshed.status === "MATCHED") {
            return refreshed;
          }
          throw new RoomDomainError(
            "ROOM_NOT_RECRUITING",
            "참여 인원이 방금 변경되었습니다. 최신 인원을 확인한 뒤 다시 마감해 주세요.",
            409
          );
        }
        expectedUpdatedAt = lockTs;
      }

      const nextMessages = systemMessage
        ? [...existing.messages, systemMessage].slice(-50)
        : null;

      // 낙관적 동시성 제어(CAS): 동시 예치·합의취소·요금확인 시 Lost Update 원천 차단
      const casResult = await prisma.room.updateMany({
        where: {
          id: roomId,
          updatedAt: expectedUpdatedAt,
        },
        data: {
          status: nextStatus,
          maxCapacity: nextMaxCapacity,
          totalFare: nextTotalFare,
          recruitExpiresAt: nextRecruitExpiresAt
            ? new Date(nextRecruitExpiresAt)
            : null,
          boardingConfirmedAt: nextBoardingConfirmedAt
            ? new Date(nextBoardingConfirmedAt)
            : null,
          cancelVotes: nextCancelVotes,
          cancelledReason: nextCancelledReason,
          archiveExpiresAt: computeArchiveExpiresAt(nextStatus),
          ...(clearReviews ? { reviews: [] } : {}),
          ...(nextMessages
            ? {
                messages: nextMessages.map((msg) => ({
                  id: msg.id,
                  userId: msg.userId,
                  nickname: msg.nickname,
                  content: msg.content,
                  createdAt: new Date(msg.createdAt),
                })),
              }
            : {}),
          settlement: toPrismaSettlementInput(nextSettlement),
        },
      });

      if (casResult.count === 0) {
        // 동시 요청으로 updatedAt이 변경됨 → 최신 상태로 자동 재시도
        continue;
      }

      if (nextStatus === "COMPLETED" || nextStatus === "CANCELLED") {
        await this.releaseRoomMemberLocks(roomId);
      } else if (input.action === "reset_demo") {
        for (const member of existing.members) {
          await this.acquireUserActiveLock(member.userId, roomId).catch(() => {});
        }
      }

      const fresh = await this.getRoomById(roomId);
      if (!fresh) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      return fresh;
    }

    throw new RoomDomainError(
      "CONCURRENT_UPDATE",
      "동시에 정산 요청이 몰렸습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.",
      409
    );
  }

  async addReviewAtomic(
    roomId: string,
    input: CreateReviewInput
  ): Promise<{
    room: RoomDTO;
    review: RoomReviewDTO;
    targetTrustBonus: number;
  }> {
    if (input.reviewerId === input.targetUserId) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "자기 자신에게는 매너 평가를 남길 수 없습니다.",
        400
      );
    }

    if (!OBJECT_ID_PATTERN.test(roomId)) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }

    const prisma = getPrismaClient();
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const todayKey = getKstDateString(nowDate.getTime());

    let awardTrustPoint = true;
    if (!isDemoModeAllowed()) {
      const targetMeta = await prisma.userTrust.findUnique({
        where: { userId: input.targetUserId },
      });
      if (
        targetMeta?.dailyReviewDate === todayKey &&
        targetMeta.dailyReviewCount >= DAILY_REVIEW_CAP
      ) {
        awardTrustPoint = false;
      }

      if (awardTrustPoint) {
        const sevenDaysAgo = new Date(
          nowDate.getTime() - REVIEW_PAIR_COOLDOWN_MS
        );
        const recentPair = await prisma.room.findFirst({
          where: {
            id: { not: roomId },
            reviews: {
              some: {
                reviewerId: input.reviewerId,
                targetUserId: input.targetUserId,
                createdAt: { gte: sevenDaysAgo },
              },
            },
          },
          select: { id: true },
        });
        if (recentPair) {
          awardTrustPoint = false;
        }
      }
    }

    const review: RoomReviewDTO = {
      id: `rev-${crypto.randomBytes(5).toString("hex")}`,
      reviewerId: input.reviewerId,
      targetUserId: input.targetUserId,
      tag: input.tag,
      createdAt: nowIso,
    };

    const rawResult = (await prisma.$runCommandRaw({
      findAndModify: "rooms",
      query: {
        _id: { $oid: roomId },
        status: "COMPLETED",
        "settlement.stage": "SETTLED",
        "members.userId": { $all: [input.reviewerId, input.targetUserId] },
        reviews: {
          $not: {
            $elemMatch: {
              reviewerId: input.reviewerId,
              targetUserId: input.targetUserId,
            },
          },
        },
      },
      update: {
        $push: {
          reviews: {
            id: review.id,
            reviewerId: review.reviewerId,
            targetUserId: review.targetUserId,
            tag: review.tag,
            createdAt: { $date: nowIso },
          },
        },
        ...(awardTrustPoint
          ? { $inc: { "members.$[target].trustScore": 1 } }
          : {}),
        $set: { updatedAt: { $date: nowIso } },
      },
      ...(awardTrustPoint
        ? {
            arrayFilters: [
              {
                "target.userId": input.targetUserId,
                "target.trustScore": { $lt: 100 },
              },
            ],
          }
        : {}),
      new: true,
    })) as unknown as { value?: RawMongoRoomDoc | null };

    if (!rawResult.value) {
      const existing = await this.getRoomById(roomId);
      if (!existing) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      if (
        existing.status !== "COMPLETED" ||
        existing.settlement?.stage !== "SETTLED"
      ) {
        throw new RoomDomainError(
          "ROOM_NOT_RECRUITING",
          "정산이 완료된 택시팟에서만 매너 평가를 남길 수 있습니다.",
          409
        );
      }
      if (!existing.members.some((m) => m.userId === input.reviewerId)) {
        throw new RoomDomainError(
          "NOT_A_MEMBER",
          "택시팟에 참여한 사용자만 매너 평가를 남길 수 있습니다.",
          403
        );
      }
      if (!existing.members.some((m) => m.userId === input.targetUserId)) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "평가 대상 동승자를 찾을 수 없습니다.",
          404
        );
      }
      if (
        existing.reviews.some(
          (r) =>
            r.reviewerId === input.reviewerId &&
            r.targetUserId === input.targetUserId
        )
      ) {
        throw new RoomDomainError(
          "ALREADY_REVIEWED",
          "이미 해당 동승자에게 매너 평가를 완료했습니다.",
          409
        );
      }
      throw new RoomDomainError(
        "INTERNAL_ERROR",
        "매너 평가 처리 중 일시적인 충돌이 발생했습니다.",
        409
      );
    }

    // 방 단위 중복·어뷰징 방지를 통과한 경우에만 영구 신뢰점수 원장에 +1 반영
    let targetTrustBonus: number;
    if (awardTrustPoint) {
      targetTrustBonus = await this.adjustUserTrustBonus(
        input.targetUserId,
        1
      );
      const existingTarget = await prisma.userTrust.findUnique({
        where: { userId: input.targetUserId },
      });
      const nextDailyCount =
        existingTarget?.dailyReviewDate === todayKey
          ? existingTarget.dailyReviewCount + 1
          : 1;
      await prisma.userTrust.update({
        where: { userId: input.targetUserId },
        data: { dailyReviewDate: todayKey, dailyReviewCount: nextDailyCount },
      });
    } else {
      targetTrustBonus = await this.getUserTrustBonus(input.targetUserId);
    }

    return { room: mapRawMongoRoom(rawResult.value), review, targetTrustBonus };
  }

  async addReportAtomic(
    roomId: string,
    input: CreateReportInput
  ): Promise<{
    room: RoomDTO;
    report: RoomReportDTO;
    penaltyApplied: boolean;
    targetTrustBonus: number;
  }> {
    if (input.reporterId === input.targetUserId) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "자기 자신은 신고할 수 없습니다.",
        400
      );
    }

    const existing = await this.getRoomById(roomId);
    if (!existing) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    if (existing.status === "RECRUITING") {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "인원 확정 이후 또는 종료된 택시팟에서만 이용 불편 신고를 접수할 수 있습니다.",
        409
      );
    }
    if (!existing.members.some((m) => m.userId === input.reporterId)) {
      throw new RoomDomainError(
        "NOT_A_MEMBER",
        "택시팟 참여자만 신고할 수 있습니다.",
        403
      );
    }
    if (!existing.members.some((m) => m.userId === input.targetUserId)) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "신고 대상 참여자를 찾을 수 없습니다.",
        404
      );
    }
    if (
      existing.reports.some(
        (r) =>
          r.reporterId === input.reporterId &&
          r.targetUserId === input.targetUserId
      )
    ) {
      throw new RoomDomainError(
        "ALREADY_REPORTED",
        "이미 해당 학우에 대한 신고가 접수되었습니다.",
        409
      );
    }

    const targetReportsBefore = existing.reports.filter(
      (r) => r.targetUserId === input.targetUserId
    );
    const alreadyPenalized = targetReportsBefore.some((r) => r.penaltyApplied);
    const isTwoPersonHostTimeout =
      existing.members.length === 2 &&
      input.targetUserId === existing.hostId &&
      Boolean(existing.cancelledReason?.includes("미응답") || existing.cancelledReason?.includes("기한"));
    const meetsThreshold =
      targetReportsBefore.length + 1 >= 2 || isTwoPersonHostTimeout;
    const penaltyApplied = !alreadyPenalized && meetsThreshold;

    const nowDate = new Date();
    const report: RoomReportDTO = {
      id: `rep-${crypto.randomBytes(5).toString("hex")}`,
      reporterId: input.reporterId,
      targetUserId: input.targetUserId,
      tag: input.tag,
      penaltyApplied,
      createdAt: nowDate.toISOString(),
    };

    const nextMembers = existing.members.map((m) => ({
      userId: m.userId,
      nickname: m.nickname,
      role: m.role,
      trustScore:
        penaltyApplied && m.userId === input.targetUserId
          ? Math.max(0, m.trustScore - 2)
          : m.trustScore,
      joinedAt: new Date(m.joinedAt),
    }));

    const prisma = getPrismaClient();
    const updated = await prisma.room.update({
      where: { id: roomId },
      data: {
        members: nextMembers,
        reports: [...existing.reports, report].map((r) => ({
          id: r.id,
          reporterId: r.reporterId,
          targetUserId: r.targetUserId,
          tag: r.tag,
          penaltyApplied: r.penaltyApplied,
          createdAt: new Date(r.createdAt),
        })),
      },
    });

    const targetTrustBonus = penaltyApplied
      ? await this.adjustUserTrustBonus(input.targetUserId, -2)
      : await this.getUserTrustBonus(input.targetUserId);

    return {
      room: mapPrismaRoom(updated),
      report,
      penaltyApplied,
      targetTrustBonus,
    };
  }

  async fillDemoSeatsAtomic(
    roomId: string,
    input: DemoFillCandidatesInput
  ): Promise<RoomDTO> {
    if (!isDemoModeAllowed()) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "프로덕션 모드에서는 시연 도우미를 사용할 수 없습니다.",
        403
      );
    }

    let currentRoom = await this.getRoomById(roomId);
    if (!currentRoom) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    if (currentRoom.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "시연용 동승자 채우기는 방장만 실행할 수 있습니다.",
        403
      );
    }

    for (const candidate of input.candidates) {
      if (
        currentRoom.status !== "RECRUITING" ||
        currentRoom.currentCount >= currentRoom.maxCapacity
      ) {
        break;
      }
      try {
        const res = await this.joinRoomAtomic(roomId, candidate);
        currentRoom = res.room;
      } catch (err) {
        if (
          err instanceof RoomDomainError &&
          (err.code === "ALREADY_IN_ACTIVE_ROOM" ||
            err.code === "ALREADY_JOINED")
        ) {
          const fallbackId = `sim_${candidate.userId.replace("erica_", "")}_${roomId.slice(-4)}`;
          const fallbackNick = `${candidate.nickname.split("(")[0]}·시연`;
          const res = await this.joinRoomAtomic(roomId, {
            userId: fallbackId,
            nickname: fallbackNick,
            trustScore: candidate.trustScore ?? 40,
          });
          currentRoom = res.room;
        } else {
          throw err;
        }
      }
    }

    return currentRoom;
  }

  async getUserProfileMeta(userId: string): Promise<UserProfileMetaDTO> {
    const prisma = getPrismaClient();
    const row = await prisma.userTrust.findUnique({ where: { userId } });
    const changedAtMs = row?.nicknameChangedAt?.getTime() ?? null;
    const withinCooldown =
      changedAtMs !== null && Date.now() - changedAtMs < NICKNAME_COOLDOWN_MS;
    return {
      userId,
      nickname: row?.nickname ?? null,
      nicknameChangedAt:
        withinCooldown && row?.nicknameChangedAt
          ? row.nicknameChangedAt.toISOString()
          : null,
      canChangeNickname: !withinCooldown,
      bonus: row?.bonus ?? 0,
    };
  }

  async updateUserProfileAtomic(
    input: UpdateProfileInput
  ): Promise<UserProfileMetaDTO> {
    const prisma = getPrismaClient();
    const existing = await prisma.userTrust.findUnique({
      where: { userId: input.userId },
    });
    const currentServerNick = existing?.nickname ?? input.previousNickname ?? null;
    const isNicknameChanging =
      currentServerNick !== null && input.nickname !== currentServerNick;

    if (isNicknameChanging) {
      await this.ensureNoActiveRoom(input.userId);
      const changedAtMs = existing?.nicknameChangedAt?.getTime() ?? null;
      if (
        changedAtMs !== null &&
        Date.now() - changedAtMs < NICKNAME_COOLDOWN_MS
      ) {
        throw new RoomDomainError(
          "FORBIDDEN",
          "신뢰도 보호를 위해 닉네임은 30일에 1회만 변경할 수 있습니다.",
          403
        );
      }
    }

    const nowDate = new Date();
    const isAccountUser = Boolean(
      await prisma.user.findUnique({
        where: { userId: input.userId },
        select: { id: true },
      })
    );
    if (isAccountUser && isNicknameChanging) {
      if (!(await this.isNicknameAvailable(input.nickname))) {
        throw new RoomDomainError(
          "ALREADY_REGISTERED",
          "이미 사용 중이거나 사용할 수 없는 닉네임입니다.",
          409
        );
      }
    }
    const row = await prisma.userTrust.upsert({
      where: { userId: input.userId },
      create: {
        userId: input.userId,
        bonus: 0,
        nickname: input.nickname,
        nicknameChangedAt: isNicknameChanging ? nowDate : null,
      },
      update: {
        nickname: input.nickname,
        ...(isNicknameChanging ? { nicknameChangedAt: nowDate } : {}),
      },
    });

    if (isAccountUser) {
      await prisma.user.update({
        where: { userId: input.userId },
        data: { nickname: input.nickname },
      });
    }

    const effectiveChangedAtMs = row.nicknameChangedAt?.getTime() ?? null;
    const withinCooldown =
      effectiveChangedAtMs !== null &&
      Date.now() - effectiveChangedAtMs < NICKNAME_COOLDOWN_MS;

    return {
      userId: input.userId,
      nickname: row.nickname,
      nicknameChangedAt:
        withinCooldown && row.nicknameChangedAt
          ? row.nicknameChangedAt.toISOString()
          : null,
      canChangeNickname: !withinCooldown,
      bonus: row.bonus,
    };
  }

  private mapPrismaUserToAuthDTO(
    user: {
      userId: string;
      nickname: string;
      maskedEmail: string;
      role: "USER" | "ADMIN";
      status: "ACTIVE" | "SUSPENDED";
      verifiedAt: Date;
      tokenVersion: number;
    },
    bonus: number
  ): AuthUserDTO {
    const trustScore = Math.max(
      0,
      Math.min(100, ACCOUNT_BASE_TRUST + bonus)
    );
    return {
      userId: user.userId,
      nickname: user.nickname,
      maskedEmail: user.maskedEmail,
      role: user.role,
      status: user.status,
      verified: true,
      bonus,
      baseTrustScore: ACCOUNT_BASE_TRUST,
      trustScore,
      verifiedAt: user.verifiedAt.toISOString(),
      tokenVersion: user.tokenVersion,
    };
  }

  async issueEmailOtp(
    email: string,
    purpose: "REGISTER" | "RESET" = "REGISTER"
  ): Promise<{ maskedEmail: string; expiresAt: string; code: string }> {
    const prisma = getPrismaClient();
    const emailHash = hashEmail(email);
    const maskedEmail = maskEmail(email);

    const existingUser = await prisma.user.findUnique({
      where: { emailHash },
      select: { id: true },
    });
    if (purpose === "REGISTER" && existingUser) {
      throw new RoomDomainError(
        "ALREADY_REGISTERED",
        "이미 가입된 한양대 이메일입니다. 로그인 화면에서 로그인해 주세요.",
        409
      );
    }
    if (purpose === "RESET" && !existingUser) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "가입된 계정이 없는 이메일입니다. 회원가입을 먼저 진행해 주세요.",
        404
      );
    }

    const nowMs = Date.now();
    const existingOtp = await prisma.emailOtp.findUnique({
      where: { emailHash },
    });
    if (
      existingOtp &&
      nowMs - existingOtp.lastSentAt.getTime() < OTP_RESEND_COOLDOWN_MS
    ) {
      const waitSec = Math.ceil(
        (OTP_RESEND_COOLDOWN_MS - (nowMs - existingOtp.lastSentAt.getTime())) /
          1000
      );
      throw new RoomDomainError(
        "RATE_LIMITED",
        `인증번호는 ${waitSec}초 후에 다시 요청할 수 있습니다.`,
        429
      );
    }

    const code = generateOtpCode();
    const otpHash = hashOtpCode(emailHash, code);
    const nowDate = new Date(nowMs);
    const expiresAt = new Date(nowMs + OTP_TTL_MS);

    await prisma.emailOtp.upsert({
      where: { emailHash },
      create: {
        emailHash,
        otpHash,
        attempts: 0,
        expiresAt,
        lastSentAt: nowDate,
      },
      update: {
        otpHash,
        attempts: 0,
        expiresAt,
        lastSentAt: nowDate,
      },
    });

    return { maskedEmail, expiresAt: expiresAt.toISOString(), code };
  }

  async registerWithOtp(input: RegisterAccountInput): Promise<AuthUserDTO> {
    const prisma = getPrismaClient();
    const emailHash = hashEmail(input.email);
    const maskedEmail = maskEmail(input.email);

    if (!(await this.isNicknameAvailable(input.nickname))) {
      throw new RoomDomainError(
        "ALREADY_REGISTERED",
        "이미 사용 중이거나 사용할 수 없는 닉네임입니다.",
        409
      );
    }

    const existingUser = await prisma.user.findUnique({
      where: { emailHash },
      select: { id: true },
    });
    if (existingUser) {
      throw new RoomDomainError(
        "ALREADY_REGISTERED",
        "이미 가입된 한양대 이메일입니다. 로그인해 주세요.",
        409
      );
    }

    const otpRecord = await prisma.emailOtp.findUnique({
      where: { emailHash },
    });
    if (!otpRecord) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "먼저 이메일 인증번호를 요청해 주세요.",
        400
      );
    }
    if (Date.now() > otpRecord.expiresAt.getTime()) {
      await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "인증번호 유효시간(5분)이 만료되었습니다. 새 인증번호를 발급받아 주세요.",
        400
      );
    }
    if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
      await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});
      throw new RoomDomainError(
        "RATE_LIMITED",
        "인증번호 시도 횟수(5회)를 초과하여 폐기되었습니다. 다시 요청해 주세요.",
        429
      );
    }

    if (!verifyOtpCode(emailHash, input.otpCode, otpRecord.otpHash)) {
      const nextAttempts = otpRecord.attempts + 1;
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});
      } else {
        await prisma.emailOtp.update({
          where: { emailHash },
          data: { attempts: nextAttempts },
        });
      }
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        `인증번호가 일치하지 않습니다. (${nextAttempts}/${OTP_MAX_ATTEMPTS}회)`,
        400
      );
    }

    const nowDate = new Date();
    const userId = `u_${crypto.randomBytes(6).toString("hex")}`;
    const passwordHash = hashPassword(input.password);

    const created = await prisma.user.create({
      data: {
        userId,
        emailHash,
        maskedEmail,
        nickname: input.nickname,
        passwordHash,
        role: "USER",
        status: "ACTIVE",
        verifiedAt: nowDate,
      },
    });

    await prisma.userTrust.upsert({
      where: { userId },
      create: {
        userId,
        bonus: 0,
        nickname: input.nickname,
        nicknameChangedAt: null,
      },
      update: { nickname: input.nickname },
    });
    await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});

    return this.mapPrismaUserToAuthDTO(created, 0);
  }

  async loginWithPassword(
    email: string,
    password: string
  ): Promise<AuthUserDTO> {
    const prisma = getPrismaClient();
    const emailHash = hashEmail(email);
    const user = await prisma.user.findUnique({ where: { emailHash } });
    if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const waitMin = Math.ceil(
        (user.lockedUntil.getTime() - Date.now()) / 60_000
      );
      throw new RoomDomainError(
        "RATE_LIMITED",
        `로그인 시도 횟수를 초과했습니다. ${waitMin}분 후 다시 시도해 주세요.`,
        429
      );
    }
    if (!user || !verifyPassword(password, user.passwordHash)) {
      if (user) {
        const nextFailures = user.failedLoginCount + 1;
        const shouldLock = nextFailures >= LOGIN_MAX_FAILURES;
        await prisma.user.update({
          where: { userId: user.userId },
          data: {
            failedLoginCount: shouldLock ? 0 : nextFailures,
            lockedUntil: shouldLock
              ? new Date(Date.now() + LOGIN_LOCK_MS)
              : null,
          },
        });
      }
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "이메일 또는 비밀번호가 올바르지 않습니다.",
        401
      );
    }
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await prisma.user.update({
        where: { userId: user.userId },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }
    if (user.status === "SUSPENDED") {
      throw new RoomDomainError(
        "ACCOUNT_SUSPENDED",
        "운영 정책 위반으로 이용이 정지된 계정입니다. 관리자에게 문의해 주세요.",
        403
      );
    }
    const bonus = await this.getUserTrustBonus(user.userId);
    return this.mapPrismaUserToAuthDTO(user, bonus);
  }

  async getAuthUserById(userId: string): Promise<AuthUserDTO | null> {
    const prisma = getPrismaClient();
    const user = await prisma.user.findUnique({ where: { userId } });
    if (!user) return null;
    const bonus = await this.getUserTrustBonus(user.userId);
    return this.mapPrismaUserToAuthDTO(user, bonus);
  }

  async isNicknameAvailable(nickname: string): Promise<boolean> {
    const lowered = nickname.trim().toLowerCase();
    if (RESERVED_NICKNAMES.some((r) => lowered.includes(r.toLowerCase()))) {
      return false;
    }
    const prisma = getPrismaClient();
    const found = await prisma.user.findFirst({
      where: { nickname: { equals: nickname.trim(), mode: "insensitive" } },
      select: { id: true },
    });
    return !found;
  }

  private async consumeOtpOrThrow(
    emailHash: string,
    code: string
  ): Promise<void> {
    const prisma = getPrismaClient();
    const otpRecord = await prisma.emailOtp.findUnique({
      where: { emailHash },
    });
    if (!otpRecord) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "먼저 이메일 인증번호를 요청해 주세요.",
        400
      );
    }
    if (Date.now() > otpRecord.expiresAt.getTime()) {
      await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "인증번호 유효시간(5분)이 만료되었습니다. 새 인증번호를 발급받아 주세요.",
        400
      );
    }
    if (!verifyOtpCode(emailHash, code, otpRecord.otpHash)) {
      const nextAttempts = otpRecord.attempts + 1;
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});
      } else {
        await prisma.emailOtp.update({
          where: { emailHash },
          data: { attempts: nextAttempts },
        });
      }
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        `인증번호가 일치하지 않습니다. (${nextAttempts}/${OTP_MAX_ATTEMPTS}회)`,
        400
      );
    }
    await prisma.emailOtp.delete({ where: { emailHash } }).catch(() => {});
  }

  async resetPasswordWithOtp(
    email: string,
    otpCode: string,
    newPassword: string
  ): Promise<void> {
    const prisma = getPrismaClient();
    const emailHash = hashEmail(email);
    const user = await prisma.user.findUnique({ where: { emailHash } });
    if (!user) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "가입된 계정이 없는 이메일입니다.",
        404
      );
    }
    await this.consumeOtpOrThrow(emailHash, otpCode);
    await prisma.user.update({
      where: { userId: user.userId },
      data: {
        passwordHash: hashPassword(newPassword),
        tokenVersion: { increment: 1 },
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<AuthUserDTO> {
    const prisma = getPrismaClient();
    const user = await prisma.user.findUnique({ where: { userId } });
    if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "현재 비밀번호가 올바르지 않습니다.",
        401
      );
    }
    const updated = await prisma.user.update({
      where: { userId },
      data: {
        passwordHash: hashPassword(newPassword),
        tokenVersion: { increment: 1 },
      },
    });
    const bonus = await this.getUserTrustBonus(userId);
    return this.mapPrismaUserToAuthDTO(updated, bonus);
  }

  async deleteAccount(userId: string, password: string): Promise<void> {
    const prisma = getPrismaClient();
    const user = await prisma.user.findUnique({ where: { userId } });
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "비밀번호가 올바르지 않습니다.",
        401
      );
    }
    await this.ensureNoActiveRoom(userId);
    await prisma.user.delete({ where: { userId } });
    await prisma.userTrust.deleteMany({ where: { userId } });
    await prisma.userActiveLock.deleteMany({ where: { userId } });
  }

  async adminListOverview(): Promise<AdminOverviewDTO> {
    await this.expireStaleRooms();
    const prisma = getPrismaClient();
    const [roomRows, userRows, trustRows] = await Promise.all([
      prisma.room.findMany({
        orderBy: { updatedAt: "desc" },
        take: 40,
      }),
      prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        take: 60,
      }),
      prisma.userTrust.findMany({ take: 100 }),
    ]);

    const bonusMap = new Map(trustRows.map((t) => [t.userId, t.bonus]));
    return {
      rooms: roomRows.map(mapPrismaRoom),
      users: userRows.map((u) => ({
        userId: u.userId,
        nickname: u.nickname,
        maskedEmail: u.maskedEmail,
        role: u.role,
        status: u.status,
        bonus: bonusMap.get(u.userId) ?? 0,
        verifiedAt: u.verifiedAt.toISOString(),
      })),
    };
  }

  async adminForceDisbandRoom(roomId: string, reason?: string): Promise<RoomDTO> {
    const existing = await this.getRoomById(roomId);
    if (!existing) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 완료되었거나 해산된 택시팟입니다.",
        409
      );
    }

    const prisma = getPrismaClient();
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const noticeReason =
      reason?.trim() || "관리자 직권으로 동승팟이 강제 해산되었습니다.";

    let nextSettlement = existing.settlement;
    if (nextSettlement) {
      const heldBefore = getHeldDeposits(nextSettlement.deposits);
      const nextDeposits =
        heldBefore.length > 0
          ? refundAllHeldDeposits(
              nextSettlement.deposits,
              `관리자 강제 해산 · 예치금 100% 자동 환불`,
              nowIso
            ).nextDeposits
          : nextSettlement.deposits;
      nextSettlement = {
        ...nextSettlement,
        stage: "IDLE",
        lockedMemberCount: 0,
        requiredPayerIds: [],
        paidUserIds: [],
        deposits: nextDeposits,
        collectedEscrowAmount: 0,
        virtualCardLast4: null,
        virtualCardExpiresAt: null,
        depositDeadlineAt: null,
        settlementDeadlineAt: null,
        lastEventNotice: noticeReason,
        updatedAt: nowIso,
      };
    }

    const sysMsg = createSystemMessage(`[관리자 조치] ${noticeReason}`, nowIso);
    const updated = await prisma.room.update({
      where: { id: roomId },
      data: {
        status: "CANCELLED",
        recruitExpiresAt: null,
        boardingConfirmedAt: null,
        cancelVotes: [],
        cancelledReason: `[관리자 조치] ${noticeReason}`,
        archiveExpiresAt: computeArchiveExpiresAt("CANCELLED", nowDate.getTime()),
        settlement: toPrismaSettlementInput(nextSettlement),
        messages: [...existing.messages, sysMsg].slice(-50).map((msg) => ({
          id: msg.id,
          userId: msg.userId,
          nickname: msg.nickname,
          content: msg.content,
          createdAt: new Date(msg.createdAt),
        })),
      },
    });

    await this.releaseRoomMemberLocks(roomId);
    return mapPrismaRoom(updated);
  }

  async adminKickMemberFromRoom(
    roomId: string,
    targetUserId: string,
    reason?: string
  ): Promise<{ room: RoomDTO; cancelled: boolean; refundedCount: number }> {
    const existing = await this.getRoomById(roomId);
    if (!existing) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    const targetMember = existing.members.find((m) => m.userId === targetUserId);
    if (!targetMember) {
      throw new RoomDomainError(
        "NOT_A_MEMBER",
        "해당 사용자는 이 택시팟에 참여하고 있지 않습니다.",
        404
      );
    }
    if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
      throw new RoomDomainError(
        "SETTLEMENT_LOCKED",
        "이미 종료된 택시팟에서는 인원을 내보낼 수 없습니다.",
        409
      );
    }

    const prisma = getPrismaClient();
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const reasonText = reason?.trim() || "운영 기준 위반으로 내보내기 처리됨";
    const remainingMembers = existing.members.filter(
      (m) => m.userId !== targetUserId
    );
    const wasHost = existing.hostId === targetUserId;

    let refundedCount = 0;
    let nextSettlement = existing.settlement;
    const heldBefore = getHeldDeposits(nextSettlement?.deposits ?? []);
    if (heldBefore.length > 0 && nextSettlement) {
      const rollback = refundAllHeldDeposits(
        nextSettlement.deposits,
        `관리자 퇴장 조치 · 예치금 100% 자동 환불`,
        nowIso
      );
      refundedCount = rollback.refundedCount;
      nextSettlement = {
        ...nextSettlement,
        stage: "IDLE",
        lockedMemberCount: 0,
        requiredPayerIds: [],
        paidUserIds: [],
        deposits: rollback.nextDeposits,
        collectedEscrowAmount: 0,
        virtualCardLast4: null,
        virtualCardExpiresAt: null,
        depositDeadlineAt: null,
        settlementDeadlineAt: null,
        lastEventNotice: `관리자 조치(${targetMember.nickname}님 제외)로 예치금 ${refundedCount}건이 자동 환불되었습니다.`,
        updatedAt: nowIso,
      };
    } else if (nextSettlement) {
      nextSettlement = {
        ...nextSettlement,
        stage: "IDLE",
        lockedMemberCount: 0,
        requiredPayerIds: [],
        paidUserIds: [],
        collectedEscrowAmount: 0,
        updatedAt: nowIso,
      };
    }

    const cancelled = remainingMembers.length === 0;
    const nextHostId = remainingMembers[0]?.userId ?? existing.hostId;
    const nextMembers = remainingMembers.map((m, idx) => ({
      userId: m.userId,
      nickname: m.nickname,
      role: (wasHost && idx === 0 ? "HOST" : m.role) as MemberRole,
      trustScore: m.trustScore,
      joinedAt: new Date(m.joinedAt),
    }));

    const sysMsg = createSystemMessage(
      `[관리자 조치] ${targetMember.nickname}님이 방에서 제외되었습니다. (${reasonText})`,
      nowIso
    );

    const updated = await prisma.room.update({
      where: { id: roomId },
      data: {
        hostId: nextHostId,
        currentCount: remainingMembers.length,
        status: cancelled ? "CANCELLED" : "RECRUITING",
        recruitExpiresAt: cancelled
          ? null
          : existing.recruitExpiresAt
            ? new Date(existing.recruitExpiresAt)
            : null,
        boardingConfirmedAt: null,
        cancelVotes: existing.cancelVotes.filter((id) => id !== targetUserId),
        cancelledReason: cancelled
          ? "관리자 조치로 마지막 참여자가 제외되어 택시팟이 종료되었습니다."
          : null,
        archiveExpiresAt: cancelled
          ? computeArchiveExpiresAt("CANCELLED", nowDate.getTime())
          : null,
        members: nextMembers,
        settlement: toPrismaSettlementInput(nextSettlement),
        messages: [...existing.messages, sysMsg].slice(-50).map((msg) => ({
          id: msg.id,
          userId: msg.userId,
          nickname: msg.nickname,
          content: msg.content,
          createdAt: new Date(msg.createdAt),
        })),
      },
    });

    await this.releaseUserActiveLock(targetUserId, roomId);
    return {
      room: mapPrismaRoom(updated),
      cancelled,
      refundedCount,
    };
  }

  async adminSetUserSuspended(
    targetUserId: string,
    suspended: boolean
  ): Promise<AdminUserSummaryDTO> {
    const prisma = getPrismaClient();
    const existing = await prisma.user.findUnique({
      where: { userId: targetUserId },
    });
    if (!existing) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "해당 계정을 찾을 수 없습니다.",
        404
      );
    }
    const updated = await prisma.user.update({
      where: { userId: targetUserId },
      data: { status: suspended ? "SUSPENDED" : "ACTIVE" },
    });
    const bonus = await this.getUserTrustBonus(targetUserId);
    return {
      userId: updated.userId,
      nickname: updated.nickname,
      maskedEmail: updated.maskedEmail,
      role: updated.role,
      status: updated.status,
      bonus,
      verifiedAt: updated.verifiedAt.toISOString(),
    };
  }
}

// ============================================================================
// 2. 로컬 원자적 뮤텍스 리포지토리 (DATABASE_URL 미설정 시 자동 폴백 & 스트레스 테스트)
// ============================================================================

interface LocalUserRecord {
  userId: string;
  emailHash: string;
  maskedEmail: string;
  nickname: string;
  passwordHash: string;
  role: "USER" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED";
  verifiedAt: string;
  tokenVersion: number;
  failedLoginCount: number;
  lockedUntilMs: number | null;
}

interface LocalOtpRecord {
  emailHash: string;
  otpHash: string;
  attempts: number;
  expiresAtMs: number;
  lastSentAtMs: number;
}

interface LocalStoreState {
  rooms: Map<string, RoomDTO>;
  locks: Map<string, Promise<void>>;
  userLocks?: Map<string, Promise<void>>;
  userActiveLocks?: Map<string, string>;
  trustBonus?: Map<string, number>;
  profileMeta?: Map<
    string,
    { nickname: string; nicknameChangedAt: string | null }
  >;
  dailyReviewMeta?: Map<string, { date: string; count: number }>;
  pairReviewLog?: Map<string, number>;
  usersByUserId?: Map<string, LocalUserRecord>;
  usersByEmailHash?: Map<string, LocalUserRecord>;
  emailOtps?: Map<string, LocalOtpRecord>;
  seeded: boolean;
}

const globalForLocalStore = globalThis as unknown as {
  __shuttleMateLocalStore?: LocalStoreState;
};

function getLocalStoreState(): LocalStoreState {
  if (!globalForLocalStore.__shuttleMateLocalStore) {
    globalForLocalStore.__shuttleMateLocalStore = {
      rooms: new Map<string, RoomDTO>(),
      locks: new Map<string, Promise<void>>(),
      userLocks: new Map<string, Promise<void>>(),
      userActiveLocks: new Map<string, string>(),
      trustBonus: new Map<string, number>(),
      profileMeta: new Map<
        string,
        { nickname: string; nicknameChangedAt: string | null }
      >(),
      dailyReviewMeta: new Map<string, { date: string; count: number }>(),
      pairReviewLog: new Map<string, number>(),
      usersByUserId: new Map<string, LocalUserRecord>(),
      usersByEmailHash: new Map<string, LocalUserRecord>(),
      emailOtps: new Map<string, LocalOtpRecord>(),
      seeded: false,
    };
  }
  return globalForLocalStore.__shuttleMateLocalStore;
}

function cloneRoom(room: RoomDTO): RoomDTO {
  return {
    ...room,
    cancelVotes: [...room.cancelVotes],
    members: room.members.map((m) => ({ ...m })),
    messages: room.messages.map((msg) => ({ ...msg })),
    reviews: room.reviews.map((rev) => ({ ...rev })),
    reports: (room.reports ?? []).map((rep) => ({ ...rep })),
    settlement: room.settlement
      ? {
          ...room.settlement,
          requiredPayerIds: [...room.settlement.requiredPayerIds],
          paidUserIds: [...room.settlement.paidUserIds],
          deposits: room.settlement.deposits.map((d) => ({ ...d })),
        }
      : null,
  };
}

function createSeedRooms(): RoomDTO[] {
  const now = new Date().toISOString();
  const buildMember = (
    userId: string,
    nickname: string,
    role: MemberRole,
    trustScore: number
  ): RoomMemberDTO => ({
    userId,
    nickname,
    role,
    trustScore,
    joinedAt: now,
  });

  const buildMsg = (
    id: string,
    userId: string,
    nickname: string,
    content: string
  ): RoomMessageDTO => ({
    id,
    userId,
    nickname,
    content,
    createdAt: now,
  });

  return [
    {
      id: "room-erica-01",
      hostId: "erica_host_01",
      direction: "toCampus",
      origin: "한대앞역 2번 출구",
      destination: "셔틀콕",
      departureTime: "08:50",
      scheduledDepartureAt: null,
      recruitExpiresAt: null,
      boardingConfirmedAt: null,
      cancelVotes: [],
      cancelledReason: null,
      pinnedNotice: null,
      archiveExpiresAt: null,
      memo: "검은색 숏패딩 입고 개찰구 앞 택시 승강장입니다",
      maxCapacity: 4,
      currentCount: 3,
      estimatedFare: 6000,
      totalFare: null,
      taxiPlate: null,
      status: "RECRUITING",
      members: [
        buildMember("erica_host_01", "에리카라이온", "HOST", 42),
        buildMember("erica_user_02", "컴공새내기", "PASSENGER", 38),
        buildMember("erica_user_03", "융교관러너", "PASSENGER", 39),
      ],
      messages: [
        buildMsg(
          "msg-seed-1",
          "erica_host_01",
          "에리카라이온",
          "2번 출구 에스컬레이터 바로 앞에서 대기 중입니다!"
        ),
      ],
      reviews: [],
      reports: [],
      settlement: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "room-erica-02",
      hostId: "erica_host_02",
      direction: "toCampus",
      origin: "한대앞역 2번 출구",
      destination: "제1공학관",
      departureTime: "08:55",
      scheduledDepartureAt: null,
      recruitExpiresAt: null,
      boardingConfirmedAt: null,
      cancelVotes: [],
      cancelledReason: null,
      pinnedNotice: null,
      archiveExpiresAt: null,
      memo: "9시 정각 전공 수업이라 빠른 택시 탑승 희망해요",
      maxCapacity: 4,
      currentCount: 2,
      estimatedFare: 6400,
      totalFare: null,
      taxiPlate: null,
      status: "RECRUITING",
      members: [
        buildMember("erica_host_02", "바이브코더", "HOST", 41),
        buildMember("erica_user_04", "인공지능26", "PASSENGER", 37),
      ],
      messages: [],
      reviews: [],
      reports: [],
      settlement: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "room-erica-03",
      hostId: "erica_host_03",
      direction: "toStation",
      origin: "셔틀콕",
      destination: "한대앞역",
      departureTime: "23:15",
      scheduledDepartureAt: null,
      recruitExpiresAt: null,
      boardingConfirmedAt: null,
      cancelVotes: [],
      cancelledReason: null,
      pinnedNotice: null,
      archiveExpiresAt: null,
      memo: "셔틀 막차 끊겨서 기숙사·셔틀콕 앞 출발합니다",
      maxCapacity: 4,
      currentCount: 1,
      estimatedFare: 6000,
      totalFare: null,
      taxiPlate: null,
      status: "RECRUITING",
      members: [buildMember("erica_host_03", "야간귀가러", "HOST", 40)],
      messages: [],
      reviews: [],
      reports: [],
      settlement: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export class LocalAtomicRoomRepository implements RoomRepository {
  public readonly mode: StorageMode = "local-demo";

  private ensureSeeded(): LocalStoreState {
    const state = getLocalStoreState();
    if (!state.userLocks) state.userLocks = new Map<string, Promise<void>>();
    if (!state.userActiveLocks) state.userActiveLocks = new Map<string, string>();
    if (!state.trustBonus) state.trustBonus = new Map<string, number>();
    if (!state.profileMeta) {
      state.profileMeta = new Map<
        string,
        { nickname: string; nicknameChangedAt: string | null }
      >();
    }
    if (!state.dailyReviewMeta) {
      state.dailyReviewMeta = new Map<string, { date: string; count: number }>();
    }
    if (!state.pairReviewLog) {
      state.pairReviewLog = new Map<string, number>();
    }
    if (!state.usersByUserId) {
      state.usersByUserId = new Map<string, LocalUserRecord>();
    }
    if (!state.usersByEmailHash) {
      state.usersByEmailHash = new Map<string, LocalUserRecord>();
    }
    if (!state.emailOtps) {
      state.emailOtps = new Map<string, LocalOtpRecord>();
    }
    if (!state.seeded) {
      for (const room of createSeedRooms()) {
        state.rooms.set(room.id, room);
        if (room.status === "RECRUITING" || room.status === "MATCHED") {
          for (const member of room.members) {
            state.userActiveLocks.set(member.userId, room.id);
          }
        }
      }
      state.seeded = true;
    }
    return state;
  }

  private async withUserLock<T>(
    userId: string,
    task: () => Promise<T>
  ): Promise<T> {
    const state = this.ensureSeeded();
    const userLocks = state.userLocks!;
    const previous = userLocks.get(userId) ?? Promise.resolve();

    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });

    const tail = previous.then(() => current);
    userLocks.set(userId, tail);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (userLocks.get(userId) === tail) {
        userLocks.delete(userId);
      }
    }
  }

  private async withRoomLock<T>(
    roomId: string,
    task: () => Promise<T>
  ): Promise<T> {
    const state = this.ensureSeeded();
    const previous = state.locks.get(roomId) ?? Promise.resolve();

    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });

    const tail = previous.then(() => current);
    state.locks.set(roomId, tail);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (state.locks.get(roomId) === tail) {
        state.locks.delete(roomId);
      }
    }
  }

  public resetForTesting(seed = false): void {
    const state = getLocalStoreState();
    state.rooms.clear();
    state.locks.clear();
    state.userLocks = new Map<string, Promise<void>>();
    state.userActiveLocks = new Map<string, string>();
    state.trustBonus = new Map<string, number>();
    state.profileMeta = new Map<
      string,
      { nickname: string; nicknameChangedAt: string | null }
    >();
    state.dailyReviewMeta = new Map<string, { date: string; count: number }>();
    state.pairReviewLog = new Map<string, number>();
    state.usersByUserId = new Map<string, LocalUserRecord>();
    state.usersByEmailHash = new Map<string, LocalUserRecord>();
    state.emailOtps = new Map<string, LocalOtpRecord>();
    state.seeded = true;
    if (seed) {
      for (const room of createSeedRooms()) {
        state.rooms.set(room.id, room);
        if (room.status === "RECRUITING" || room.status === "MATCHED") {
          for (const member of room.members) {
            state.userActiveLocks.set(member.userId, room.id);
          }
        }
      }
    }
  }

  private getTrustMap(): Map<string, number> {
    const state = this.ensureSeeded();
    return state.trustBonus!;
  }

  private releaseRoomMemberLocksLocal(roomId: string): void {
    const state = this.ensureSeeded();
    const locks = state.userActiveLocks!;
    for (const [uid, activeRoomId] of Array.from(locks.entries())) {
      if (activeRoomId === roomId) {
        locks.delete(uid);
      }
    }
  }

  async getUserTrustBonus(userId: string): Promise<number> {
    return this.getTrustMap().get(userId) ?? 0;
  }

  private adjustUserTrustBonus(userId: string, delta: number): number {
    const map = this.getTrustMap();
    const next = Math.max(
      MIN_TRUST_BONUS,
      Math.min(MAX_TRUST_BONUS, (map.get(userId) ?? 0) + delta)
    );
    map.set(userId, next);
    return next;
  }

  private bumpUserTrustBonus(userId: string): number {
    return this.adjustUserTrustBonus(userId, 1);
  }

  public expireStaleRooms(nowMs = Date.now()): void {
    const state = this.ensureSeeded();
    const nowIso = new Date(nowMs).toISOString();
    for (const room of Array.from(state.rooms.values())) {
      const patch = evaluateRoomExpiration(room, nowMs);
      if (!patch) continue;
      const wasEscrowTimeout =
        patch.nextStatus === "CANCELLED" &&
        (room.settlement?.stage === "HOST_ESCROW_READY" ||
          room.settlement?.stage === "VIRTUAL_CARD_ISSUED");

      room.status = patch.nextStatus;
      room.maxCapacity = patch.nextMaxCapacity;
      if (patch.nextMembers) {
        room.members = patch.nextMembers;
        room.currentCount = patch.nextMembers.length;
      }
      room.totalFare = patch.nextTotalFare;
      room.settlement = patch.nextSettlement;
      room.recruitExpiresAt = patch.nextRecruitExpiresAt;
      room.boardingConfirmedAt = patch.nextBoardingConfirmedAt;
      room.cancelVotes = patch.nextCancelVotes;
      room.cancelledReason = patch.nextCancelledReason;
      const archExp = computeArchiveExpiresAt(patch.nextStatus, nowMs);
      room.archiveExpiresAt = archExp ? archExp.toISOString() : null;
      room.messages.push(patch.systemMessage);
      if (room.messages.length > 50) {
        room.messages.splice(0, room.messages.length - 50);
      }
      room.updatedAt = nowIso;

      if (wasEscrowTimeout) {
        this.adjustUserTrustBonus(room.hostId, -2);
      }
      if (
        patch.nextStatus === "COMPLETED" ||
        patch.nextStatus === "CANCELLED"
      ) {
        this.releaseRoomMemberLocksLocal(room.id);
      } else if (patch.evictedUserIds && patch.evictedUserIds.length > 0) {
        for (const evictedId of patch.evictedUserIds) {
          if (state.userActiveLocks?.get(evictedId) === room.id) {
            state.userActiveLocks.delete(evictedId);
          }
        }
      }
    }
  }

  private ensureMembersHaveNoOtherActiveRoom(targetRoom: RoomDTO): void {
    const state = this.ensureSeeded();
    const memberIds = new Set(targetRoom.members.map((m) => m.userId));
    for (const room of Array.from(state.rooms.values())) {
      if (room.id === targetRoom.id) continue;
      if (
        (room.status === "RECRUITING" || room.status === "MATCHED") &&
        room.members.some((m) => memberIds.has(m.userId))
      ) {
        throw new RoomDomainError(
          "ALREADY_IN_ACTIVE_ROOM",
          "이미 다른 동승팟에 참여 중인 학우가 있어 이 방을 다시 열 수 없습니다. 새 택시팟을 만들어 이용해 주세요.",
          409
        );
      }
    }
  }

  async listRooms(filter?: RoomListFilter): Promise<RoomDTO[]> {
    this.expireStaleRooms();
    const state = this.ensureSeeded();
    const isHistory = filter?.status === "HISTORY";
    const list = Array.from(state.rooms.values()).filter((room) => {
      if (filter?.direction && room.direction !== filter.direction) {
        return false;
      }
      if (
        filter?.memberId &&
        !room.members.some((m) => m.userId === filter.memberId)
      ) {
        return false;
      }
      if (isHistory) {
        return room.status === "COMPLETED" || room.status === "CANCELLED";
      }
      if (filter?.status && filter.status !== "ALL") {
        return room.status === filter.status;
      }
      if (!filter?.status) {
        return room.status === "RECRUITING" || room.status === "MATCHED";
      }
      return true;
    });

    list.sort((a, b) => {
      if (isHistory) {
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      if (a.scheduledDepartureAt && b.scheduledDepartureAt) {
        return a.scheduledDepartureAt.localeCompare(b.scheduledDepartureAt);
      }
      return a.departureTime.localeCompare(b.departureTime);
    });
    return list.slice(0, isHistory ? 20 : 30).map(cloneRoom);
  }

  async getRoomById(roomId: string): Promise<RoomDTO | null> {
    this.expireStaleRooms();
    const state = this.ensureSeeded();
    const room = state.rooms.get(roomId);
    return room ? cloneRoom(room) : null;
  }

  private ensureNoActiveRoom(userId: string, excludeRoomId?: string): void {
    this.expireStaleRooms();
    const state = this.ensureSeeded();
    for (const room of Array.from(state.rooms.values())) {
      if (excludeRoomId && room.id === excludeRoomId) continue;
      if (
        (room.status === "RECRUITING" || room.status === "MATCHED") &&
        room.members.some((m) => m.userId === userId)
      ) {
        throw new RoomDomainError(
          "ALREADY_IN_ACTIVE_ROOM",
          `이미 다른 동승팟(${room.origin} → ${room.destination})에 참여 중입니다. 기존 동승팟에서 탈퇴한 후 이용해 주세요.`,
          409
        );
      }
    }
  }

  private ensureUserNotSuspendedLocal(userId: string): void {
    const state = this.ensureSeeded();
    const acc = state.usersByUserId!.get(userId);
    if (acc?.status === "SUSPENDED") {
      throw new RoomDomainError(
        "ACCOUNT_SUSPENDED",
        "운영 정책 위반으로 이용이 정지된 계정입니다. 관리자에게 문의해 주세요.",
        403
      );
    }
  }

  async createRoom(input: CreateRoomInput): Promise<RoomDTO> {
    return this.withUserLock(input.host.userId, async () => {
      if ((input.host.trustScore ?? 37) < 35) {
        throw new RoomDomainError(
          "FORBIDDEN",
          "신뢰점수가 35점 미만인 계정은 새 동승팟(방장)을 개설할 수 없습니다.",
          403
        );
      }
      this.ensureUserNotSuspendedLocal(input.host.userId);
      this.ensureNoActiveRoom(input.host.userId);
      const state = this.ensureSeeded();
      if (state.userActiveLocks?.has(input.host.userId)) {
        throw new RoomDomainError(
          "ALREADY_IN_ACTIVE_ROOM",
          "이미 다른 동승팟에 참여 중입니다. 기존 동승팟에서 퇴장한 후 이용해 주세요.",
          409
        );
      }

      const nowDate = new Date();
      const now = nowDate.toISOString();
      const scheduled = resolveScheduledDepartureAt(input.departureTime, nowDate);
      const recruitExpiresAt = computeRecruitExpiresAt(
        scheduled,
        nowDate
      ).toISOString();
      const id = `room-${crypto.randomBytes(6).toString("hex")}`;

      const room: RoomDTO = {
        id,
        hostId: input.host.userId,
        direction: input.direction,
        origin: input.origin,
        destination: input.destination,
        departureTime: input.departureTime,
        scheduledDepartureAt: scheduled.toISOString(),
        recruitExpiresAt,
        boardingConfirmedAt: null,
        cancelVotes: [],
        cancelledReason: null,
        pinnedNotice: null,
        archiveExpiresAt: null,
        memo: input.memo,
        maxCapacity: input.maxCapacity,
        currentCount: 1,
        estimatedFare: input.estimatedFare,
        totalFare: null,
        taxiPlate: null,
        status: "RECRUITING",
        members: [
          {
            userId: input.host.userId,
            nickname: input.host.nickname,
            role: "HOST",
            trustScore: input.host.trustScore ?? 37,
            joinedAt: now,
          },
        ],
        messages: [],
        reviews: [],
        reports: [],
        settlement:
          input.settlementMode === "VIRTUAL_CARD"
            ? {
                mode: "VIRTUAL_CARD",
                stage: "IDLE",
                lockedMemberCount: 0,
                requiredPayerIds: [],
                paidUserIds: [],
                deposits: [],
                preDepositTotal: 0,
                preDepositPerPerson: 0,
                collectedEscrowAmount: 0,
                virtualCardLast4: null,
                virtualCardLimit: 0,
                hostPayoutAccountMasked: null,
                hostPayoutAmount: 0,
                hostNetShare: 0,
                actualFare: null,
                actualPerPerson: null,
                refundPerPerson: 0,
                extraChargePerPerson: 0,
                ocrScenarioLabel: null,
                lastEventNotice: null,
                settledAt: null,
                updatedAt: now,
              }
            : null,
        createdAt: now,
        updatedAt: now,
      };

      state.rooms.set(id, room);
      state.userActiveLocks!.set(input.host.userId, id);
      return cloneRoom(room);
    });
  }

  async joinRoomAtomic(
    roomId: string,
    input: JoinRoomInput
  ): Promise<JoinRoomResult> {
    return this.withUserLock(input.userId, async () => {
      return this.withRoomLock(roomId, async () => {
        await Promise.resolve();
        this.expireStaleRooms();

        const state = this.ensureSeeded();
        const room = state.rooms.get(roomId);
        if (!room) {
          throw new RoomDomainError(
            "ROOM_NOT_FOUND",
            "존재하지 않는 동승 방입니다.",
            404
          );
        }

        if (room.members.some((m) => m.userId === input.userId)) {
          throw new RoomDomainError(
            "ALREADY_JOINED",
            "이미 해당 택시팟에 참여 중입니다.",
            409
          );
        }

        const existingLockRoom = state.userActiveLocks!.get(input.userId);
        if (existingLockRoom && existingLockRoom !== roomId) {
          throw new RoomDomainError(
            "ALREADY_IN_ACTIVE_ROOM",
            "이미 다른 동승팟에 참여 중입니다. 기존 동승팟에서 탈퇴한 후 이용해 주세요.",
            409
          );
        }

        this.ensureUserNotSuspendedLocal(input.userId);
        this.ensureNoActiveRoom(input.userId, roomId);

        if (room.status !== "RECRUITING") {
          throw new RoomDomainError(
            room.currentCount >= room.maxCapacity
              ? "ROOM_FULL"
              : "ROOM_NOT_RECRUITING",
            room.currentCount >= room.maxCapacity
              ? `정원(${room.maxCapacity}명)이 마감되어 참여할 수 없습니다.`
              : "이미 모집이 마감되어 정산이 진행 중인 방입니다.",
            409
          );
        }

        if (room.currentCount >= room.maxCapacity) {
          throw new RoomDomainError(
            "ROOM_FULL",
            `정원(${room.maxCapacity}명)이 마감되어 참여할 수 없습니다.`,
            409
          );
        }

        const now = new Date().toISOString();
        room.members.push({
          userId: input.userId,
          nickname: input.nickname,
          role: "PASSENGER",
          trustScore: input.trustScore ?? 37,
          joinedAt: now,
        });
        room.currentCount = room.members.length;
        const matched = room.currentCount >= room.maxCapacity;
        if (matched) {
          room.status = "MATCHED";
        }
        room.updatedAt = now;
        state.userActiveLocks!.set(input.userId, roomId);

        return { room: cloneRoom(room), matched };
      });
    });
  }

  async leaveRoomAtomic(
    roomId: string,
    userId: string
  ): Promise<LeaveRoomResult> {
    return this.withUserLock(userId, async () => {
      return this.withRoomLock(roomId, async () => {
        await Promise.resolve();

        const state = this.ensureSeeded();
        const room = state.rooms.get(roomId);
        if (!room) {
          throw new RoomDomainError(
            "ROOM_NOT_FOUND",
            "존재하지 않는 동승 방입니다.",
            404
          );
        }

        const idx = room.members.findIndex((m) => m.userId === userId);
        if (idx === -1) {
          throw new RoomDomainError(
            "NOT_A_MEMBER",
            "해당 택시팟의 참여자가 아닙니다.",
            409
          );
        }

        // 불변식 ③: 전원 예치 완료 또는 정산 완료 상태에서는 임의 퇴장 원천 차단 (C5/C6/C7)
        if (
          room.status === "COMPLETED" ||
          (room.settlement && HARD_LOCKED_STAGES.has(room.settlement.stage))
        ) {
          throw new RoomDomainError(
            "SETTLEMENT_LOCKED",
            room.status === "COMPLETED"
              ? "정산이 완료된 택시팟에서는 퇴장할 수 없습니다."
              : "전원 120% 예치가 완료되어 임의로 나갈 수 없습니다. 탑승 전 합의 취소는 방장의 「운행 취소 · 전원 환불」을 이용해 주세요.",
            409
          );
        }

        const now = new Date().toISOString();
        const leavingMember = room.members[idx]!;
        const wasHost = room.hostId === userId;
        let refundedCount = 0;
        let refundedAmount = 0;

        // 불변식 ③: 예치 진행 중 이탈 시 HELD 원장 전원 100% 자동 환불 롤백 (C2/C3/C4)
        const heldBefore = getHeldDeposits(room.settlement?.deposits ?? []);
        if (heldBefore.length > 0 && room.settlement) {
          const rollback = refundAllHeldDeposits(
            room.settlement.deposits,
            `${leavingMember.nickname}님 퇴장 · 인원 변경으로 100% 자동 환불`,
            now
          );
          refundedCount = rollback.refundedCount;
          refundedAmount = rollback.refundedAmount;

          const notice = `${leavingMember.nickname}님 퇴장으로 인원이 변경되어 기존 예치금 ${refundedCount}건(총 ${refundedAmount.toLocaleString("ko-KR")}원)이 100% 자동 환불되었습니다.`;
          room.messages.push(createSystemMessage(notice, now));
          if (room.messages.length > 50) {
            room.messages.splice(0, room.messages.length - 50);
          }

          room.settlement = {
            ...room.settlement,
            stage: "IDLE",
            lockedMemberCount: 0,
            requiredPayerIds: [],
            paidUserIds: [],
            deposits: rollback.nextDeposits,
            collectedEscrowAmount: 0,
            virtualCardLast4: null,
            lastEventNotice: notice,
            updatedAt: now,
          };
        } else if (room.settlement && room.settlement.stage === "IDLE") {
          room.settlement =
            room.settlement.deposits.length > 0
              ? {
                  ...room.settlement,
                  lockedMemberCount: 0,
                  requiredPayerIds: [],
                  paidUserIds: [],
                  collectedEscrowAmount: 0,
                  updatedAt: now,
                }
              : null;
        }

        room.members.splice(idx, 1);
        room.cancelVotes = room.cancelVotes.filter((id) => id !== userId);
        room.currentCount = room.members.length;
        room.updatedAt = now;

        if (state.userActiveLocks?.get(userId) === roomId) {
          state.userActiveLocks.delete(userId);
        }

        let promotedHostId: string | null = null;
        let cancelled = false;

        if (room.members.length === 0) {
          room.status = "CANCELLED";
          room.recruitExpiresAt = null;
          room.boardingConfirmedAt = null;
          room.cancelVotes = [];
          room.cancelledReason =
            "참여자 전원 퇴장으로 택시팟이 자동 종료되었습니다.";
          const arch = computeArchiveExpiresAt("CANCELLED");
          room.archiveExpiresAt = arch ? arch.toISOString() : null;
          cancelled = true;
        } else {
          if (wasHost && room.members[0]) {
            room.members[0].role = "HOST";
            room.hostId = room.members[0].userId;
            promotedHostId = room.hostId;
          }
          if (room.status === "MATCHED") {
            room.status = "RECRUITING";
          }
        }

        return {
          room: cloneRoom(room),
          promotedHostId,
          cancelled,
          refundedCount,
          refundedAmount,
        };
      });
    });
  }

  async quickMatchAtomic(input: QuickMatchInput): Promise<JoinRoomResult> {
    if ((input.trustScore ?? 37) < 32) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "신뢰점수가 32점 미만인 계정은 번개 자동 매칭을 이용할 수 없습니다.",
        403
      );
    }
    await this.ensureNoActiveRoom(input.userId);
    const candidates = await this.listRooms({
      direction: input.direction,
      status: "RECRUITING",
    });

    const nowMs = Date.now();
    for (const candidate of candidates) {
      if (candidate.currentCount >= candidate.maxCapacity) {
        continue;
      }
      if (
        candidate.scheduledDepartureAt &&
        Date.parse(candidate.scheduledDepartureAt) < nowMs
      ) {
        continue;
      }
      if (candidate.members.some((m) => m.userId === input.userId)) {
        continue;
      }
      try {
        return await this.joinRoomAtomic(candidate.id, {
          userId: input.userId,
          nickname: input.nickname,
          trustScore: input.trustScore,
        });
      } catch (err) {
        if (
          err instanceof RoomDomainError &&
          (err.code === "ROOM_FULL" || err.code === "ROOM_NOT_RECRUITING")
        ) {
          continue;
        }
        throw err;
      }
    }

    throw new RoomDomainError(
      "NO_AVAILABLE_ROOM",
      "현재 즉시 참여 가능한 빈 택시팟이 없습니다. 새 팟을 만들어 보세요!",
      404
    );
  }

  async addMessageAtomic(
    roomId: string,
    input: CreateMessageInput
  ): Promise<{ room: RoomDTO; message: RoomMessageDTO }> {
    return this.withRoomLock(roomId, async () => {
      await Promise.resolve();
      const state = this.ensureSeeded();
      const room = state.rooms.get(roomId);
      if (!room) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }

      if (!room.members.some((m) => m.userId === input.userId)) {
        throw new RoomDomainError(
          "NOT_A_MEMBER",
          "택시팟에 참여한 사용자만 메모를 남길 수 있습니다.",
          403
        );
      }

      const now = new Date().toISOString();
      const message: RoomMessageDTO = {
        id: `msg-${crypto.randomBytes(5).toString("hex")}`,
        userId: input.userId,
        nickname: input.nickname,
        content: input.content,
        createdAt: now,
      };

      room.messages.push(message);
      if (room.messages.length > 50) {
        room.messages.splice(0, room.messages.length - 50);
      }
      room.updatedAt = now;

      return { room: cloneRoom(room), message };
    });
  }

  async updateTaxiPlateAtomic(
    roomId: string,
    input: UpdateTaxiPlateInput
  ): Promise<{ room: RoomDTO; trustBonusApplied: boolean }> {
    return this.updateRoomPatchAtomic(roomId, input);
  }

  async updateRoomPatchAtomic(
    roomId: string,
    input: UpdateRoomPatchInput
  ): Promise<{ room: RoomDTO; trustBonusApplied: boolean }> {
    return this.withRoomLock(roomId, async () => {
      await Promise.resolve();
      const state = this.ensureSeeded();
      const room = state.rooms.get(roomId);
      if (!room) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }

      if (room.hostId !== input.userId) {
        throw new RoomDomainError(
          "FORBIDDEN",
          "방 정보·번호판·공지 수정은 방장만 할 수 있습니다.",
          403
        );
      }

      if (room.status === "COMPLETED" || room.status === "CANCELLED") {
        throw new RoomDomainError(
          "SETTLEMENT_LOCKED",
          "이미 종료되거나 정산 완료된 택시팟은 수정할 수 없습니다.",
          409
        );
      }

      const nowDate = new Date();
      const nowIso = nowDate.toISOString();
      const hasRouteFareTimeChange =
        input.origin !== undefined ||
        input.destination !== undefined ||
        input.departureTime !== undefined ||
        input.estimatedFare !== undefined;

      if (hasRouteFareTimeChange) {
        const stage = room.settlement?.stage ?? "IDLE";
        const hasHeld = getHeldDeposits(room.settlement?.deposits ?? []).length > 0;
        if (stage !== "IDLE" || hasHeld) {
          throw new RoomDomainError(
            "SETTLEMENT_LOCKED",
            "예치 결제가 시작된 이후에는 노선·출발시각·예상요금을 변경할 수 없습니다.",
            409
          );
        }
      }

      const nextOrigin = input.origin ?? room.origin;
      const nextDestination = input.destination ?? room.destination;
      if (
        nextOrigin.trim().toLowerCase() === nextDestination.trim().toLowerCase()
      ) {
        throw new RoomDomainError(
          "VALIDATION_ERROR",
          "출발지와 도착지는 서로 다르게 입력해 주세요.",
          400
        );
      }

      const nextDepartureTime = input.departureTime ?? room.departureTime;
      const nextEstimatedFare = input.estimatedFare ?? room.estimatedFare;
      if (input.departureTime !== undefined) {
        const scheduled = resolveScheduledDepartureAt(nextDepartureTime, nowDate);
        room.scheduledDepartureAt = scheduled.toISOString();
        if (!room.hostId.startsWith("erica_host_")) {
          room.recruitExpiresAt = computeRecruitExpiresAt(
            scheduled,
            nowDate
          ).toISOString();
        }
      }

      room.origin = nextOrigin;
      room.destination = nextDestination;
      room.departureTime = nextDepartureTime;
      room.estimatedFare = nextEstimatedFare;

      if (
        room.settlement &&
        room.settlement.stage === "IDLE" &&
        room.settlement.lockedMemberCount >= 2
      ) {
        const pre = calculatePreDeposit(
          nextEstimatedFare,
          room.settlement.lockedMemberCount
        );
        room.settlement.preDepositTotal = pre.preDepositTotal;
        room.settlement.preDepositPerPerson = pre.preDepositPerPerson;
        room.settlement.virtualCardLimit =
          room.settlement.mode === "VIRTUAL_CARD" ? pre.preDepositTotal : 0;
        room.settlement.updatedAt = nowIso;
      }

      if (input.pinnedNotice !== undefined) {
        room.pinnedNotice =
          input.pinnedNotice === null || input.pinnedNotice.trim() === ""
            ? null
            : input.pinnedNotice.trim();
      }

      const trustBonusApplied = Boolean(input.taxiPlate) && !room.taxiPlate;
      if (input.taxiPlate !== undefined) {
        room.taxiPlate = input.taxiPlate;
        if (
          !room.boardingConfirmedAt &&
          (room.settlement?.stage === "HOST_ESCROW_READY" ||
            room.settlement?.stage === "VIRTUAL_CARD_ISSUED")
        ) {
          room.boardingConfirmedAt = nowIso;
          room.cancelVotes = [];
        }
        if (trustBonusApplied) {
          const host = room.members.find((m) => m.userId === room.hostId);
          if (host) {
            host.trustScore = Math.min(100, host.trustScore + 1);
          }
          this.bumpUserTrustBonus(room.hostId);
        }
      }

      const changeLogs: string[] = [];
      if (input.origin !== undefined || input.destination !== undefined) {
        changeLogs.push(`노선(${nextOrigin} → ${nextDestination})`);
      }
      if (input.departureTime !== undefined) {
        changeLogs.push(`출발시각(${nextDepartureTime})`);
      }
      if (input.estimatedFare !== undefined) {
        changeLogs.push(
          `예상요금(${nextEstimatedFare.toLocaleString("ko-KR")}원)`
        );
      }
      if (input.pinnedNotice !== undefined && room.pinnedNotice) {
        changeLogs.push(`고정공지("${room.pinnedNotice}")`);
      }
      if (changeLogs.length > 0) {
        room.messages.push(
          createSystemMessage(
            `방장이 방 정보를 수정했습니다: ${changeLogs.join(", ")}`,
            nowIso
          )
        );
        if (room.messages.length > 50) {
          room.messages.splice(0, room.messages.length - 50);
        }
      }

      room.updatedAt = nowIso;
      return { room: cloneRoom(room), trustBonusApplied };
    });
  }

  async processSettlementActionAtomic(
    roomId: string,
    input: SettlementActionInput,
    nowMs?: number
  ): Promise<RoomDTO> {
    return this.withRoomLock(roomId, async () => {
      await Promise.resolve();
      this.expireStaleRooms(nowMs ?? Date.now());
      const state = this.ensureSeeded();
      const room = state.rooms.get(roomId);
      if (!room) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }

      if (
        input.action === "reset_demo" &&
        (room.status === "COMPLETED" || room.status === "CANCELLED")
      ) {
        this.ensureMembersHaveNoOtherActiveRoom(room);
      }

      const {
        nextSettlement,
        nextStatus,
        nextMaxCapacity,
        nextTotalFare,
        nextRecruitExpiresAt,
        nextBoardingConfirmedAt,
        nextCancelVotes,
        nextCancelledReason,
        clearReviews,
        systemMessage,
      } = computeNextSettlementTransition(room, input, { nowMs });

      room.settlement = nextSettlement;
      room.status = nextStatus;
      room.maxCapacity = nextMaxCapacity;
      room.totalFare = nextTotalFare;
      room.recruitExpiresAt = nextRecruitExpiresAt;
      room.boardingConfirmedAt = nextBoardingConfirmedAt;
      room.cancelVotes = nextCancelVotes;
      room.cancelledReason = nextCancelledReason;
      const arch = computeArchiveExpiresAt(nextStatus, nowMs ?? Date.now());
      room.archiveExpiresAt = arch ? arch.toISOString() : null;
      if (clearReviews) {
        room.reviews = [];
      }
      if (systemMessage) {
        room.messages.push(systemMessage);
        if (room.messages.length > 50) {
          room.messages.splice(0, room.messages.length - 50);
        }
      }
      room.updatedAt = new Date(nowMs ?? Date.now()).toISOString();

      if (nextStatus === "COMPLETED" || nextStatus === "CANCELLED") {
        this.releaseRoomMemberLocksLocal(roomId);
      } else if (input.action === "reset_demo") {
        for (const member of room.members) {
          state.userActiveLocks?.set(member.userId, roomId);
        }
      }

      return cloneRoom(room);
    });
  }

  async addReviewAtomic(
    roomId: string,
    input: CreateReviewInput
  ): Promise<{
    room: RoomDTO;
    review: RoomReviewDTO;
    targetTrustBonus: number;
  }> {
    return this.withRoomLock(roomId, async () => {
      await Promise.resolve();
      if (input.reviewerId === input.targetUserId) {
        throw new RoomDomainError(
          "VALIDATION_ERROR",
          "자기 자신에게는 매너 평가를 남길 수 없습니다.",
          400
        );
      }

      const state = this.ensureSeeded();
      const room = state.rooms.get(roomId);
      if (!room) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }

      if (
        room.status !== "COMPLETED" ||
        room.settlement?.stage !== "SETTLED"
      ) {
        throw new RoomDomainError(
          "ROOM_NOT_RECRUITING",
          "정산이 완료된 택시팟에서만 매너 평가를 남길 수 있습니다.",
          409
        );
      }

      if (!room.members.some((m) => m.userId === input.reviewerId)) {
        throw new RoomDomainError(
          "NOT_A_MEMBER",
          "택시팟에 참여한 사용자만 매너 평가를 남길 수 있습니다.",
          403
        );
      }

      const targetMember = room.members.find(
        (m) => m.userId === input.targetUserId
      );
      if (!targetMember) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "평가 대상 동승자를 찾을 수 없습니다.",
          404
        );
      }

      if (
        room.reviews.some(
          (r) =>
            r.reviewerId === input.reviewerId &&
            r.targetUserId === input.targetUserId
        )
      ) {
        throw new RoomDomainError(
          "ALREADY_REVIEWED",
          "이미 해당 동승자에게 매너 평가를 완료했습니다.",
          409
        );
      }

      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      const now = nowDate.toISOString();
      const todayKey = getKstDateString(nowMs);
      const pairKey = `${input.reviewerId}::${input.targetUserId}`;

      let awardTrustPoint = true;
      if (!isDemoModeAllowed()) {
        const dailyMeta = state.dailyReviewMeta!.get(input.targetUserId);
        if (
          dailyMeta?.date === todayKey &&
          dailyMeta.count >= DAILY_REVIEW_CAP
        ) {
          awardTrustPoint = false;
        }
        const lastPairMs = state.pairReviewLog!.get(pairKey);
        if (
          awardTrustPoint &&
          lastPairMs !== undefined &&
          nowMs - lastPairMs < REVIEW_PAIR_COOLDOWN_MS
        ) {
          awardTrustPoint = false;
        }
      }

      const review: RoomReviewDTO = {
        id: `rev-${crypto.randomBytes(5).toString("hex")}`,
        reviewerId: input.reviewerId,
        targetUserId: input.targetUserId,
        tag: input.tag,
        createdAt: now,
      };

      room.reviews.push(review);
      if (awardTrustPoint) {
        targetMember.trustScore = Math.min(100, targetMember.trustScore + 1);
      }
      room.updatedAt = now;

      let targetTrustBonus: number;
      if (awardTrustPoint) {
        targetTrustBonus = this.adjustUserTrustBonus(input.targetUserId, 1);
        const prevDaily = state.dailyReviewMeta!.get(input.targetUserId);
        const nextCount =
          prevDaily?.date === todayKey ? prevDaily.count + 1 : 1;
        state.dailyReviewMeta!.set(input.targetUserId, {
          date: todayKey,
          count: nextCount,
        });
        state.pairReviewLog!.set(pairKey, nowMs);
      } else {
        targetTrustBonus = await this.getUserTrustBonus(input.targetUserId);
      }

      return { room: cloneRoom(room), review, targetTrustBonus };
    });
  }

  async addReportAtomic(
    roomId: string,
    input: CreateReportInput
  ): Promise<{
    room: RoomDTO;
    report: RoomReportDTO;
    penaltyApplied: boolean;
    targetTrustBonus: number;
  }> {
    return this.withRoomLock(roomId, async () => {
      await Promise.resolve();
      if (input.reporterId === input.targetUserId) {
        throw new RoomDomainError(
          "VALIDATION_ERROR",
          "자기 자신은 신고할 수 없습니다.",
          400
        );
      }

      const state = this.ensureSeeded();
      const room = state.rooms.get(roomId);
      if (!room) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      if (room.status === "RECRUITING") {
        throw new RoomDomainError(
          "ROOM_NOT_RECRUITING",
          "인원 확정 이후 또는 종료된 택시팟에서만 이용 불편 신고를 접수할 수 있습니다.",
          409
        );
      }
      if (!room.members.some((m) => m.userId === input.reporterId)) {
        throw new RoomDomainError(
          "NOT_A_MEMBER",
          "택시팟 참여자만 신고할 수 있습니다.",
          403
        );
      }
      const targetMember = room.members.find(
        (m) => m.userId === input.targetUserId
      );
      if (!targetMember) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "신고 대상 참여자를 찾을 수 없습니다.",
          404
        );
      }
      if (
        (room.reports ?? []).some(
          (r) =>
            r.reporterId === input.reporterId &&
            r.targetUserId === input.targetUserId
        )
      ) {
        throw new RoomDomainError(
          "ALREADY_REPORTED",
          "이미 해당 학우에 대한 신고가 접수되었습니다.",
          409
        );
      }

      const targetReportsBefore = (room.reports ?? []).filter(
        (r) => r.targetUserId === input.targetUserId
      );
      const alreadyPenalized = targetReportsBefore.some(
        (r) => r.penaltyApplied
      );
      const isTwoPersonHostTimeout =
        room.members.length === 2 &&
        input.targetUserId === room.hostId &&
        Boolean(
          room.cancelledReason?.includes("미응답") ||
            room.cancelledReason?.includes("기한")
        );
      const meetsThreshold =
        targetReportsBefore.length + 1 >= 2 || isTwoPersonHostTimeout;
      const penaltyApplied = !alreadyPenalized && meetsThreshold;

      const now = new Date().toISOString();
      const report: RoomReportDTO = {
        id: `rep-${crypto.randomBytes(5).toString("hex")}`,
        reporterId: input.reporterId,
        targetUserId: input.targetUserId,
        tag: input.tag,
        penaltyApplied,
        createdAt: now,
      };
      if (!room.reports) room.reports = [];
      room.reports.push(report);
      if (penaltyApplied) {
        targetMember.trustScore = Math.max(0, targetMember.trustScore - 2);
      }
      room.updatedAt = now;

      const targetTrustBonus = penaltyApplied
        ? this.adjustUserTrustBonus(input.targetUserId, -2)
        : await this.getUserTrustBonus(input.targetUserId);

      return {
        room: cloneRoom(room),
        report,
        penaltyApplied,
        targetTrustBonus,
      };
    });
  }

  async fillDemoSeatsAtomic(
    roomId: string,
    input: DemoFillCandidatesInput
  ): Promise<RoomDTO> {
    if (!isDemoModeAllowed()) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "프로덕션 모드에서는 시연 도우미를 사용할 수 없습니다.",
        403
      );
    }

    let currentRoom = await this.getRoomById(roomId);
    if (!currentRoom) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }
    if (currentRoom.hostId !== input.userId) {
      throw new RoomDomainError(
        "FORBIDDEN",
        "시연용 동승자 채우기는 방장만 실행할 수 있습니다.",
        403
      );
    }

    for (const candidate of input.candidates) {
      if (
        currentRoom.status !== "RECRUITING" ||
        currentRoom.currentCount >= currentRoom.maxCapacity
      ) {
        break;
      }
      try {
        const res = await this.joinRoomAtomic(roomId, candidate);
        currentRoom = res.room;
      } catch (err) {
        if (
          err instanceof RoomDomainError &&
          (err.code === "ALREADY_IN_ACTIVE_ROOM" ||
            err.code === "ALREADY_JOINED")
        ) {
          const fallbackId = `sim_${candidate.userId.replace("erica_", "")}_${roomId.slice(-4)}`;
          const fallbackNick = `${candidate.nickname.split("(")[0]}·시연`;
          const res = await this.joinRoomAtomic(roomId, {
            userId: fallbackId,
            nickname: fallbackNick,
            trustScore: candidate.trustScore ?? 40,
          });
          currentRoom = res.room;
        } else {
          throw err;
        }
      }
    }

    return currentRoom;
  }

  async getUserProfileMeta(userId: string): Promise<UserProfileMetaDTO> {
    const state = this.ensureSeeded();
    const meta = state.profileMeta!.get(userId);
    const changedAtMs = meta?.nicknameChangedAt
      ? new Date(meta.nicknameChangedAt).getTime()
      : null;
    const withinCooldown =
      changedAtMs !== null && Date.now() - changedAtMs < NICKNAME_COOLDOWN_MS;
    return {
      userId,
      nickname: meta?.nickname ?? null,
      nicknameChangedAt: withinCooldown ? meta?.nicknameChangedAt ?? null : null,
      canChangeNickname: !withinCooldown,
      bonus: await this.getUserTrustBonus(userId),
    };
  }

  async updateUserProfileAtomic(
    input: UpdateProfileInput
  ): Promise<UserProfileMetaDTO> {
    const state = this.ensureSeeded();
    const existing = state.profileMeta!.get(input.userId);
    const currentServerNick =
      existing?.nickname ?? input.previousNickname ?? null;
    const isNicknameChanging =
      currentServerNick !== null && input.nickname !== currentServerNick;

    if (isNicknameChanging) {
      this.ensureNoActiveRoom(input.userId);
      const changedAtMs = existing?.nicknameChangedAt
        ? new Date(existing.nicknameChangedAt).getTime()
        : null;
      if (
        changedAtMs !== null &&
        Date.now() - changedAtMs < NICKNAME_COOLDOWN_MS
      ) {
        throw new RoomDomainError(
          "FORBIDDEN",
          "신뢰도 보호를 위해 닉네임은 30일에 1회만 변경할 수 있습니다.",
          403
        );
      }
    }

    const nextChangedAt = isNicknameChanging
      ? new Date().toISOString()
      : existing?.nicknameChangedAt ?? null;
    const accountRecord = state.usersByUserId!.get(input.userId);
    if (accountRecord && isNicknameChanging) {
      if (!(await this.isNicknameAvailable(input.nickname))) {
        throw new RoomDomainError(
          "ALREADY_REGISTERED",
          "이미 사용 중이거나 사용할 수 없는 닉네임입니다.",
          409
        );
      }
    }
    if (accountRecord) {
      accountRecord.nickname = input.nickname;
    }
    state.profileMeta!.set(input.userId, {
      nickname: input.nickname,
      nicknameChangedAt: nextChangedAt,
    });

    return this.getUserProfileMeta(input.userId);
  }

  private mapLocalUserToAuthDTO(
    user: LocalUserRecord,
    bonus: number
  ): AuthUserDTO {
    return {
      userId: user.userId,
      nickname: user.nickname,
      maskedEmail: user.maskedEmail,
      role: user.role,
      status: user.status,
      verified: true,
      bonus,
      baseTrustScore: ACCOUNT_BASE_TRUST,
      trustScore: Math.max(0, Math.min(100, ACCOUNT_BASE_TRUST + bonus)),
      verifiedAt: user.verifiedAt,
      tokenVersion: user.tokenVersion,
    };
  }

  async issueEmailOtp(
    email: string,
    purpose: "REGISTER" | "RESET" = "REGISTER"
  ): Promise<{ maskedEmail: string; expiresAt: string; code: string }> {
    const state = this.ensureSeeded();
    const emailHash = hashEmail(email);
    const maskedEmail = maskEmail(email);

    const exists = state.usersByEmailHash!.has(emailHash);
    if (purpose === "REGISTER" && exists) {
      throw new RoomDomainError(
        "ALREADY_REGISTERED",
        "이미 가입된 한양대 이메일입니다. 로그인 화면에서 로그인해 주세요.",
        409
      );
    }
    if (purpose === "RESET" && !exists) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "가입된 계정이 없는 이메일입니다. 회원가입을 먼저 진행해 주세요.",
        404
      );
    }

    const nowMs = Date.now();
    const existingOtp = state.emailOtps!.get(emailHash);
    if (existingOtp && nowMs - existingOtp.lastSentAtMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil(
        (OTP_RESEND_COOLDOWN_MS - (nowMs - existingOtp.lastSentAtMs)) / 1000
      );
      throw new RoomDomainError(
        "RATE_LIMITED",
        `인증번호는 ${waitSec}초 후에 다시 요청할 수 있습니다.`,
        429
      );
    }

    const code = generateOtpCode();
    const otpHash = hashOtpCode(emailHash, code);
    const expiresAtMs = nowMs + OTP_TTL_MS;
    state.emailOtps!.set(emailHash, {
      emailHash,
      otpHash,
      attempts: 0,
      expiresAtMs,
      lastSentAtMs: nowMs,
    });

    return {
      maskedEmail,
      expiresAt: new Date(expiresAtMs).toISOString(),
      code,
    };
  }

  async registerWithOtp(input: RegisterAccountInput): Promise<AuthUserDTO> {
    const state = this.ensureSeeded();
    const emailHash = hashEmail(input.email);
    const maskedEmail = maskEmail(input.email);

    if (!(await this.isNicknameAvailable(input.nickname))) {
      throw new RoomDomainError(
        "ALREADY_REGISTERED",
        "이미 사용 중이거나 사용할 수 없는 닉네임입니다.",
        409
      );
    }

    if (state.usersByEmailHash!.has(emailHash)) {
      throw new RoomDomainError(
        "ALREADY_REGISTERED",
        "이미 가입된 한양대 이메일입니다. 로그인해 주세요.",
        409
      );
    }

    const otpRecord = state.emailOtps!.get(emailHash);
    if (!otpRecord) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "먼저 이메일 인증번호를 요청해 주세요.",
        400
      );
    }
    if (Date.now() > otpRecord.expiresAtMs) {
      state.emailOtps!.delete(emailHash);
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "인증번호 유효시간(5분)이 만료되었습니다. 새 인증번호를 발급받아 주세요.",
        400
      );
    }
    if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
      state.emailOtps!.delete(emailHash);
      throw new RoomDomainError(
        "RATE_LIMITED",
        "인증번호 시도 횟수(5회)를 초과하여 폐기되었습니다. 다시 요청해 주세요.",
        429
      );
    }

    if (!verifyOtpCode(emailHash, input.otpCode, otpRecord.otpHash)) {
      otpRecord.attempts += 1;
      if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
        state.emailOtps!.delete(emailHash);
      }
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        `인증번호가 일치하지 않습니다. (${otpRecord.attempts}/${OTP_MAX_ATTEMPTS}회)`,
        400
      );
    }

    const userId = `u_${crypto.randomBytes(6).toString("hex")}`;
    const record: LocalUserRecord = {
      userId,
      emailHash,
      maskedEmail,
      nickname: input.nickname,
      passwordHash: hashPassword(input.password),
      role: "USER",
      status: "ACTIVE",
      verifiedAt: new Date().toISOString(),
      tokenVersion: 0,
      failedLoginCount: 0,
      lockedUntilMs: null,
    };
    state.usersByUserId!.set(userId, record);
    state.usersByEmailHash!.set(emailHash, record);
    state.profileMeta!.set(userId, {
      nickname: input.nickname,
      nicknameChangedAt: null,
    });
    state.emailOtps!.delete(emailHash);

    return this.mapLocalUserToAuthDTO(record, 0);
  }

  async loginWithPassword(
    email: string,
    password: string
  ): Promise<AuthUserDTO> {
    const state = this.ensureSeeded();
    const emailHash = hashEmail(email);
    const record = state.usersByEmailHash!.get(emailHash);
    if (record?.lockedUntilMs && record.lockedUntilMs > Date.now()) {
      const waitMin = Math.ceil((record.lockedUntilMs - Date.now()) / 60_000);
      throw new RoomDomainError(
        "RATE_LIMITED",
        `로그인 시도 횟수를 초과했습니다. ${waitMin}분 후 다시 시도해 주세요.`,
        429
      );
    }
    if (!record || !verifyPassword(password, record.passwordHash)) {
      if (record) {
        record.failedLoginCount += 1;
        if (record.failedLoginCount >= LOGIN_MAX_FAILURES) {
          record.failedLoginCount = 0;
          record.lockedUntilMs = Date.now() + LOGIN_LOCK_MS;
        }
      }
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "이메일 또는 비밀번호가 올바르지 않습니다.",
        401
      );
    }
    record.failedLoginCount = 0;
    record.lockedUntilMs = null;
    if (record.status === "SUSPENDED") {
      throw new RoomDomainError(
        "ACCOUNT_SUSPENDED",
        "운영 정책 위반으로 이용이 정지된 계정입니다. 관리자에게 문의해 주세요.",
        403
      );
    }
    const bonus = await this.getUserTrustBonus(record.userId);
    return this.mapLocalUserToAuthDTO(record, bonus);
  }

  async getAuthUserById(userId: string): Promise<AuthUserDTO | null> {
    const state = this.ensureSeeded();
    const record = state.usersByUserId!.get(userId);
    if (!record) return null;
    const bonus = await this.getUserTrustBonus(userId);
    return this.mapLocalUserToAuthDTO(record, bonus);
  }

  async isNicknameAvailable(nickname: string): Promise<boolean> {
    const state = this.ensureSeeded();
    const lowered = nickname.trim().toLowerCase();
    if (RESERVED_NICKNAMES.some((r) => lowered.includes(r.toLowerCase()))) {
      return false;
    }
    for (const u of Array.from(state.usersByUserId!.values())) {
      if (u.nickname.toLowerCase() === lowered) return false;
    }
    return true;
  }

  private consumeOtpOrThrowLocal(emailHash: string, code: string): void {
    const state = this.ensureSeeded();
    const otpRecord = state.emailOtps!.get(emailHash);
    if (!otpRecord) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "먼저 이메일 인증번호를 요청해 주세요.",
        400
      );
    }
    if (Date.now() > otpRecord.expiresAtMs) {
      state.emailOtps!.delete(emailHash);
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "인증번호 유효시간(5분)이 만료되었습니다. 새 인증번호를 발급받아 주세요.",
        400
      );
    }
    if (!verifyOtpCode(emailHash, code, otpRecord.otpHash)) {
      otpRecord.attempts += 1;
      if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
        state.emailOtps!.delete(emailHash);
      }
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        `인증번호가 일치하지 않습니다. (${otpRecord.attempts}/${OTP_MAX_ATTEMPTS}회)`,
        400
      );
    }
    state.emailOtps!.delete(emailHash);
  }

  async resetPasswordWithOtp(
    email: string,
    otpCode: string,
    newPassword: string
  ): Promise<void> {
    const state = this.ensureSeeded();
    const emailHash = hashEmail(email);
    const record = state.usersByEmailHash!.get(emailHash);
    if (!record) {
      throw new RoomDomainError(
        "VALIDATION_ERROR",
        "가입된 계정이 없는 이메일입니다.",
        404
      );
    }
    this.consumeOtpOrThrowLocal(emailHash, otpCode);
    record.passwordHash = hashPassword(newPassword);
    record.tokenVersion += 1;
    record.failedLoginCount = 0;
    record.lockedUntilMs = null;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<AuthUserDTO> {
    const state = this.ensureSeeded();
    const record = state.usersByUserId!.get(userId);
    if (!record || !verifyPassword(currentPassword, record.passwordHash)) {
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "현재 비밀번호가 올바르지 않습니다.",
        401
      );
    }
    record.passwordHash = hashPassword(newPassword);
    record.tokenVersion += 1;
    return this.mapLocalUserToAuthDTO(record, await this.getUserTrustBonus(userId));
  }

  async deleteAccount(userId: string, password: string): Promise<void> {
    const state = this.ensureSeeded();
    const record = state.usersByUserId!.get(userId);
    if (!record || !verifyPassword(password, record.passwordHash)) {
      throw new RoomDomainError(
        "UNAUTHORIZED",
        "비밀번호가 올바르지 않습니다.",
        401
      );
    }
    this.ensureNoActiveRoom(userId);
    state.usersByUserId!.delete(userId);
    state.usersByEmailHash!.delete(record.emailHash);
    state.profileMeta!.delete(userId);
    state.trustBonus!.delete(userId);
    state.userActiveLocks!.delete(userId);
  }

  async adminListOverview(): Promise<AdminOverviewDTO> {
    this.expireStaleRooms();
    const state = this.ensureSeeded();
    const rooms = Array.from(state.rooms.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 40)
      .map(cloneRoom);
    const users: AdminUserSummaryDTO[] = [];
    for (const u of Array.from(state.usersByUserId!.values())) {
      users.push({
        userId: u.userId,
        nickname: u.nickname,
        maskedEmail: u.maskedEmail,
        role: u.role,
        status: u.status,
        bonus: await this.getUserTrustBonus(u.userId),
        verifiedAt: u.verifiedAt,
      });
    }
    return { rooms, users };
  }

  async adminForceDisbandRoom(roomId: string, reason?: string): Promise<RoomDTO> {
    return this.withRoomLock(roomId, async () => {
      await Promise.resolve();
      const state = this.ensureSeeded();
      const room = state.rooms.get(roomId);
      if (!room) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      if (room.status === "COMPLETED" || room.status === "CANCELLED") {
        throw new RoomDomainError(
          "SETTLEMENT_LOCKED",
          "이미 완료되었거나 해산된 택시팟입니다.",
          409
        );
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const noticeReason =
        reason?.trim() || "관리자 직권으로 동승팟이 강제 해산되었습니다.";

      if (room.settlement) {
        const held = getHeldDeposits(room.settlement.deposits);
        const nextDeposits =
          held.length > 0
            ? refundAllHeldDeposits(
                room.settlement.deposits,
                "관리자 강제 해산 · 예치금 100% 자동 환불",
                nowIso
              ).nextDeposits
            : room.settlement.deposits;
        room.settlement = {
          ...room.settlement,
          stage: "IDLE",
          lockedMemberCount: 0,
          requiredPayerIds: [],
          paidUserIds: [],
          deposits: nextDeposits,
          collectedEscrowAmount: 0,
          virtualCardLast4: null,
          virtualCardExpiresAt: null,
          depositDeadlineAt: null,
          settlementDeadlineAt: null,
          lastEventNotice: noticeReason,
          updatedAt: nowIso,
        };
      }

      room.status = "CANCELLED";
      room.recruitExpiresAt = null;
      room.boardingConfirmedAt = null;
      room.cancelVotes = [];
      room.cancelledReason = `[관리자 조치] ${noticeReason}`;
      const arch = computeArchiveExpiresAt("CANCELLED", nowMs);
      room.archiveExpiresAt = arch ? arch.toISOString() : null;
      room.messages.push(
        createSystemMessage(`[관리자 조치] ${noticeReason}`, nowIso)
      );
      if (room.messages.length > 50) {
        room.messages.splice(0, room.messages.length - 50);
      }
      room.updatedAt = nowIso;
      this.releaseRoomMemberLocksLocal(roomId);
      return cloneRoom(room);
    });
  }

  async adminKickMemberFromRoom(
    roomId: string,
    targetUserId: string,
    reason?: string
  ): Promise<{ room: RoomDTO; cancelled: boolean; refundedCount: number }> {
    return this.withUserLock(targetUserId, async () => {
      return this.withRoomLock(roomId, async () => {
        await Promise.resolve();
        const state = this.ensureSeeded();
        const room = state.rooms.get(roomId);
        if (!room) {
          throw new RoomDomainError(
            "ROOM_NOT_FOUND",
            "존재하지 않는 동승 방입니다.",
            404
          );
        }
        const idx = room.members.findIndex((m) => m.userId === targetUserId);
        if (idx === -1) {
          throw new RoomDomainError(
            "NOT_A_MEMBER",
            "해당 사용자는 이 택시팟에 참여하고 있지 않습니다.",
            404
          );
        }
        if (room.status === "COMPLETED" || room.status === "CANCELLED") {
          throw new RoomDomainError(
            "SETTLEMENT_LOCKED",
            "이미 종료된 택시팟에서는 인원을 내보낼 수 없습니다.",
            409
          );
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const target = room.members[idx]!;
        const wasHost = room.hostId === targetUserId;
        const reasonText = reason?.trim() || "운영 기준 위반으로 내보내기 처리됨";

        let refundedCount = 0;
        const held = getHeldDeposits(room.settlement?.deposits ?? []);
        if (held.length > 0 && room.settlement) {
          const rollback = refundAllHeldDeposits(
            room.settlement.deposits,
            "관리자 퇴장 조치 · 예치금 100% 자동 환불",
            nowIso
          );
          refundedCount = rollback.refundedCount;
          room.settlement = {
            ...room.settlement,
            stage: "IDLE",
            lockedMemberCount: 0,
            requiredPayerIds: [],
            paidUserIds: [],
            deposits: rollback.nextDeposits,
            collectedEscrowAmount: 0,
            virtualCardLast4: null,
            virtualCardExpiresAt: null,
            depositDeadlineAt: null,
            settlementDeadlineAt: null,
            lastEventNotice: `관리자 조치(${target.nickname}님 제외)로 예치금 ${refundedCount}건이 자동 환불되었습니다.`,
            updatedAt: nowIso,
          };
        } else if (room.settlement) {
          room.settlement = {
            ...room.settlement,
            stage: "IDLE",
            lockedMemberCount: 0,
            requiredPayerIds: [],
            paidUserIds: [],
            collectedEscrowAmount: 0,
            updatedAt: nowIso,
          };
        }

        room.members.splice(idx, 1);
        room.cancelVotes = room.cancelVotes.filter((id) => id !== targetUserId);
        room.currentCount = room.members.length;
        if (state.userActiveLocks?.get(targetUserId) === roomId) {
          state.userActiveLocks.delete(targetUserId);
        }

        const cancelled = room.members.length === 0;
        if (cancelled) {
          room.status = "CANCELLED";
          room.recruitExpiresAt = null;
          room.boardingConfirmedAt = null;
          room.cancelledReason =
            "관리자 조치로 마지막 참여자가 제외되어 택시팟이 종료되었습니다.";
          const arch = computeArchiveExpiresAt("CANCELLED", nowMs);
          room.archiveExpiresAt = arch ? arch.toISOString() : null;
        } else {
          if (wasHost && room.members[0]) {
            room.members[0].role = "HOST";
            room.hostId = room.members[0].userId;
          }
          room.status = "RECRUITING";
        }

        room.messages.push(
          createSystemMessage(
            `[관리자 조치] ${target.nickname}님이 방에서 제외되었습니다. (${reasonText})`,
            nowIso
          )
        );
        if (room.messages.length > 50) {
          room.messages.splice(0, room.messages.length - 50);
        }
        room.updatedAt = nowIso;

        return {
          room: cloneRoom(room),
          cancelled,
          refundedCount,
        };
      });
    });
  }

  async adminSetUserSuspended(
    targetUserId: string,
    suspended: boolean
  ): Promise<AdminUserSummaryDTO> {
    const state = this.ensureSeeded();
    const record = state.usersByUserId!.get(targetUserId);
    if (!record) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "해당 계정을 찾을 수 없습니다.",
        404
      );
    }
    record.status = suspended ? "SUSPENDED" : "ACTIVE";
    return {
      userId: record.userId,
      nickname: record.nickname,
      maskedEmail: record.maskedEmail,
      role: record.role,
      status: record.status,
      bonus: await this.getUserTrustBonus(targetUserId),
      verifiedAt: record.verifiedAt,
    };
  }
}

const mongoRepo = new MongoPrismaRoomRepository();
const localRepo = new LocalAtomicRoomRepository();

/**
 * DATABASE_URL 설정 여부에 따라 MongoDB Atlas(Prisma) 또는 로컬 원자적 저장소를 자동 선택합니다.
 */
export function getRoomRepository(): RoomRepository {
  return isMongoConfigured() ? mongoRepo : localRepo;
}
