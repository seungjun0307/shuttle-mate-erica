import type { RoomSettlementDTO } from "../settlement";

export type RoomDirection = "toCampus" | "toStation";
export type RoomStatus = "RECRUITING" | "MATCHED" | "COMPLETED" | "CANCELLED";
export type MemberRole = "HOST" | "PASSENGER";
export type StorageMode = "mongodb" | "local-demo";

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

export interface RoomDTO {
  id: string;
  hostId: string;
  direction: RoomDirection;
  origin: string;
  destination: string;
  departureTime: string; // HH:MM
  memo: string;
  maxCapacity: number;
  currentCount: number;
  estimatedFare: number;
  totalFare: number | null;
  taxiPlate: string | null;
  status: RoomStatus;
  members: RoomMemberDTO[];
  messages: RoomMessageDTO[];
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
}

export type RoomErrorCode =
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "ROOM_NOT_RECRUITING"
  | "ALREADY_JOINED"
  | "NOT_A_MEMBER"
  | "FORBIDDEN"
  | "NO_AVAILABLE_ROOM"
  | "VALIDATION_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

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
