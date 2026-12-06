import type { RoomSettlementDTO } from "../settlement";

export type RoomDirection = "toCampus" | "toStation";
export type RoomStatus = "RECRUITING" | "MATCHED" | "COMPLETED" | "CANCELLED";
export type MemberRole = "HOST" | "PASSENGER";
export type StorageMode = "mongodb" | "local-demo";
export type ReviewTag = "ON_TIME" | "KIND_RIDE" | "FAST_SETTLEMENT";
export type ReportTag = "NO_SHOW" | "HOST_UNRESPONSIVE" | "RUDE";
export type UserRole = "USER" | "ADMIN";
export type AccountStatus = "ACTIVE" | "SUSPENDED";

export interface AuthUserDTO {
  userId: string;
  nickname: string;
  maskedEmail: string;
  role: UserRole;
  status: AccountStatus;
  verified: boolean;
  bonus: number;
  baseTrustScore: number;
  trustScore: number;
  verifiedAt: string;
  tokenVersion?: number;
}

export interface AdminUserSummaryDTO {
  userId: string;
  nickname: string;
  maskedEmail: string;
  role: UserRole;
  status: AccountStatus;
  bonus: number;
  verifiedAt: string;
}

export interface AdminOverviewDTO {
  rooms: RoomDTO[];
  users: AdminUserSummaryDTO[];
}

export interface RoomMemberDTO {
  userId: string;
  nickname: string;
  role: MemberRole;
  trustScore: number;
  joinedAt: string; // ISO-8601
}

export interface RoomMessageDTO {
  id: string;
  userId: string;
  nickname: string;
  content: string;
  createdAt: string; // ISO-8601
}

export interface RoomReviewDTO {
  id: string;
  reviewerId: string;
  targetUserId: string;
  tag: ReviewTag;
  createdAt: string; // ISO-8601
}

export interface RoomReportDTO {
  id: string;
  reporterId: string;
  targetUserId: string;
  tag: ReportTag;
  penaltyApplied: boolean;
  createdAt: string; // ISO-8601
}

export interface UserProfileMetaDTO {
  userId: string;
  nickname: string | null;
  nicknameChangedAt: string | null;
  canChangeNickname: boolean;
  bonus: number;
}

export interface RoomDTO {
  id: string;
  hostId: string;
  direction: RoomDirection;
  origin: string;
  destination: string;
  departureTime: string; // HH:MM
  scheduledDepartureAt: string | null; // ISO-8601
  recruitExpiresAt: string | null; // ISO-8601
  boardingConfirmedAt: string | null; // ISO-8601
  cancelVotes: string[];
  cancelledReason: string | null;
  pinnedNotice: string | null;
  archiveExpiresAt: string | null;
  memo: string;
  maxCapacity: number;
  currentCount: number;
  estimatedFare: number;
  totalFare: number | null;
  taxiPlate: string | null;
  status: RoomStatus;
  members: RoomMemberDTO[];
  messages: RoomMessageDTO[];
  reviews: RoomReviewDTO[];
  reports: RoomReportDTO[];
  settlement: RoomSettlementDTO | null;
  createdAt: string;
  updatedAt: string;
}

export interface JoinRoomResult {
  room: RoomDTO;
  matched: boolean;
}

export interface LeaveRoomResult {
  room: RoomDTO;
  promotedHostId: string | null;
  cancelled: boolean;
  refundedCount: number;
  refundedAmount: number;
}

export type RoomErrorCode =
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "ROOM_NOT_RECRUITING"
  | "ROOM_NOT_LOCKED"
  | "ALREADY_JOINED"
  | "ALREADY_IN_ACTIVE_ROOM"
  | "ALREADY_PAID"
  | "ALREADY_REVIEWED"
  | "ALREADY_REPORTED"
  | "SETTLEMENT_LOCKED"
  | "NOT_A_MEMBER"
  | "FORBIDDEN"
  | "UNAUTHORIZED"
  | "ACCOUNT_SUSPENDED"
  | "ALREADY_REGISTERED"
  | "NO_AVAILABLE_ROOM"
  | "VALIDATION_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "CONCURRENT_UPDATE"
  | "INTERNAL_ERROR";

export function isGuestUserId(userId: string): boolean {
  return userId.startsWith("anon_") || /^erica_(\d+|guest)$/.test(userId);
}

export class RoomDomainError extends Error {
  public readonly code: RoomErrorCode;
  public readonly statusCode: number;

  constructor(code: RoomErrorCode, message: string, statusCode: number) {
    super(message);
    this.name = "RoomDomainError";
    this.code = code;
    this.statusCode = statusCode;
  }
}
