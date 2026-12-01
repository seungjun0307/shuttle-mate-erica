import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getPrismaClient, isMongoConfigured } from "../prisma";
import {
  calculateFinalSettlement,
  calculatePreDeposit,
  generateMockVirtualCard,
  type RoomSettlementDTO,
  type SettlementStage,
} from "../settlement";
import {
  RoomDomainError,
  type JoinRoomResult,
  type LeaveRoomResult,
  type MemberRole,
  type RoomDTO,
  type RoomDirection,
  type RoomMemberDTO,
  type RoomMessageDTO,
  type RoomStatus,
  type StorageMode,
} from "./types";
import type {
  CreateMessageInput,
  CreateRoomInput,
  JoinRoomInput,
  QuickMatchInput,
  SettlementActionInput,
  UpdateTaxiPlateInput,
} from "./validation";

export interface RoomListFilter {
  direction?: RoomDirection;
  status?: RoomStatus | "ALL";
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
  processSettlementActionAtomic(
    roomId: string,
    input: SettlementActionInput
  ): Promise<RoomDTO>;
}

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

/**
 * MongoDB·로컬 리포지토리가 공통으로 사용하는 순수 정산 상태 전이 엔진
 */
function computeNextSettlementTransition(
  room: RoomDTO,
  input: SettlementActionInput
): {
  nextSettlement: RoomSettlementDTO | null;
  nextStatus: RoomStatus;
  nextTotalFare: number | null;
} {
  const isMember = room.members.some((m) => m.userId === input.userId);
  if (!isMember) {
    throw new RoomDomainError(
      "NOT_A_MEMBER",
      "택시팟에 참여한 사용자만 정산 단계를 진행할 수 있습니다.",
      403
    );
  }

  const nowIso = new Date().toISOString();
  const memberCount = Math.max(1, room.members.length);
  const { preDepositTotal, preDepositPerPerson } = calculatePreDeposit(
    room.estimatedFare,
    memberCount
  );

  if (input.action === "reset_demo") {
    return {
      nextSettlement: null,
      nextStatus:
        room.currentCount >= room.maxCapacity ? "MATCHED" : "RECRUITING",
      nextTotalFare: null,
    };
  }

  if (input.action === "pay_deposit") {
    if (room.settlement?.stage === "SETTLED") {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "이미 최종 정산이 완료된 택시팟입니다.",
        409
      );
    }

    const existingPaid = new Set(room.settlement?.paidUserIds ?? []);
    existingPaid.add(input.userId);
    const paidUserIds = Array.from(existingPaid);

    const allMembersPaid = room.members.every((m) => existingPaid.has(m.userId));
    const canIssueCard =
      allMembersPaid && (room.status === "MATCHED" || room.members.length >= 2);
    const virtualCard = canIssueCard
      ? generateMockVirtualCard(room.id, preDepositTotal)
      : null;

    return {
      nextSettlement: {
        stage: canIssueCard ? "VIRTUAL_CARD_ISSUED" : "DEPOSIT_COLLECTING",
        paidUserIds,
        preDepositTotal,
        preDepositPerPerson,
        virtualCardLast4: virtualCard?.last4 ?? null,
        virtualCardLimit: preDepositTotal,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: room.status,
      nextTotalFare: room.totalFare,
    };
  }

  if (input.action === "demo_complete_all_deposits") {
    if (room.settlement?.stage === "SETTLED") {
      throw new RoomDomainError(
        "ROOM_NOT_RECRUITING",
        "이미 최종 정산이 완료된 택시팟입니다.",
        409
      );
    }

    const paidUserIds = room.members.map((m) => m.userId);
    const virtualCard = generateMockVirtualCard(room.id, preDepositTotal);

    return {
      nextSettlement: {
        stage: "VIRTUAL_CARD_ISSUED",
        paidUserIds,
        preDepositTotal,
        preDepositPerPerson,
        virtualCardLast4: virtualCard.last4,
        virtualCardLimit: preDepositTotal,
        actualFare: null,
        actualPerPerson: null,
        refundPerPerson: 0,
        extraChargePerPerson: 0,
        ocrScenarioLabel: null,
        settledAt: null,
        updatedAt: nowIso,
      },
      nextStatus: room.status,
      nextTotalFare: room.totalFare,
    };
  }

  // action === "submit_ocr_receipt"
  if (room.hostId !== input.userId) {
    throw new RoomDomainError(
      "FORBIDDEN",
      "영수증 OCR 스캔 및 최종 정산은 방장만 제출할 수 있습니다.",
      403
    );
  }

  if (room.settlement?.stage !== "VIRTUAL_CARD_ISSUED") {
    throw new RoomDomainError(
      "ROOM_NOT_RECRUITING",
      "120% 선결제 및 1회용 가상카드 발급 이후에 영수증 정산을 진행할 수 있습니다.",
      409
    );
  }

  const calc = calculateFinalSettlement({
    estimatedFare: room.estimatedFare,
    memberCount,
    actualFare: input.actualFare,
  });

  return {
    nextSettlement: {
      stage: "SETTLED",
      paidUserIds: room.settlement.paidUserIds,
      preDepositTotal: calc.preDepositTotal,
      preDepositPerPerson: calc.preDepositPerPerson,
      virtualCardLast4: room.settlement.virtualCardLast4,
      virtualCardLimit: room.settlement.virtualCardLimit,
      actualFare: calc.actualFare,
      actualPerPerson: calc.actualPerPerson,
      refundPerPerson: calc.refundPerPerson,
      extraChargePerPerson: calc.extraChargePerPerson,
      ocrScenarioLabel: input.ocrScenarioLabel,
      settledAt: nowIso,
      updatedAt: nowIso,
    },
    nextStatus: "COMPLETED",
    nextTotalFare: calc.actualFare,
  };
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

interface RawMongoSettlement {
  stage: SettlementStage;
  paidUserIds: string[];
  preDepositTotal: number;
  preDepositPerPerson: number;
  virtualCardLast4?: string | null;
  virtualCardLimit: number;
  actualFare?: number | null;
  actualPerPerson?: number | null;
  refundPerPerson?: number;
  extraChargePerPerson?: number;
  ocrScenarioLabel?: string | null;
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
  memo: string;
  maxCapacity: number;
  currentCount: number;
  estimatedFare: number;
  totalFare?: number | null;
  taxiPlate?: string | null;
  status: RoomStatus;
  members?: RawMongoMember[];
  messages?: RawMongoMessage[];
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

function mapRawMongoRoom(doc: RawMongoRoomDoc): RoomDTO {
  return {
    id: normalizeOid(doc._id),
    hostId: doc.hostId,
    direction: doc.direction,
    origin: doc.origin,
    destination: doc.destination,
    departureTime: doc.departureTime,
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
    settlement: doc.settlement
      ? {
          stage: doc.settlement.stage,
          paidUserIds: doc.settlement.paidUserIds ?? [],
          preDepositTotal: doc.settlement.preDepositTotal,
          preDepositPerPerson: doc.settlement.preDepositPerPerson,
          virtualCardLast4: doc.settlement.virtualCardLast4 ?? null,
          virtualCardLimit: doc.settlement.virtualCardLimit,
          actualFare: doc.settlement.actualFare ?? null,
          actualPerPerson: doc.settlement.actualPerPerson ?? null,
          refundPerPerson: doc.settlement.refundPerPerson ?? 0,
          extraChargePerPerson: doc.settlement.extraChargePerPerson ?? 0,
          ocrScenarioLabel: doc.settlement.ocrScenarioLabel ?? null,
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
  settlement: {
    stage: SettlementStage;
    paidUserIds: string[];
    preDepositTotal: number;
    preDepositPerPerson: number;
    virtualCardLast4: string | null;
    virtualCardLimit: number;
    actualFare: number | null;
    actualPerPerson: number | null;
    refundPerPerson: number;
    extraChargePerPerson: number;
    ocrScenarioLabel: string | null;
    settledAt: Date | null;
    updatedAt: Date;
  } | null;
  createdAt: Date;
  updatedAt: Date;
}): RoomDTO {
  return {
    id: record.id,
    hostId: record.hostId,
    direction: record.direction,
    origin: record.origin,
    destination: record.destination,
    departureTime: record.departureTime,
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
    settlement: record.settlement
      ? {
          stage: record.settlement.stage,
          paidUserIds: record.settlement.paidUserIds,
          preDepositTotal: record.settlement.preDepositTotal,
          preDepositPerPerson: record.settlement.preDepositPerPerson,
          virtualCardLast4: record.settlement.virtualCardLast4,
          virtualCardLimit: record.settlement.virtualCardLimit,
          actualFare: record.settlement.actualFare,
          actualPerPerson: record.settlement.actualPerPerson,
          refundPerPerson: record.settlement.refundPerPerson,
          extraChargePerPerson: record.settlement.extraChargePerPerson,
          ocrScenarioLabel: record.settlement.ocrScenarioLabel,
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

  async listRooms(filter?: RoomListFilter): Promise<RoomDTO[]> {
    const prisma = getPrismaClient();
    const where: Prisma.RoomWhereInput = {};

    if (filter?.direction) {
      where.direction = filter.direction;
    }
    if (filter?.status && filter.status !== "ALL") {
      where.status = filter.status;
    } else if (!filter?.status) {
      where.status = { in: ["RECRUITING", "MATCHED"] };
    }

    const rows = await prisma.room.findMany({
      where,
      orderBy: [{ departureTime: "asc" }, { createdAt: "desc" }],
      take: 30,
    });

    return rows.map(mapPrismaRoom);
  }

  async getRoomById(roomId: string): Promise<RoomDTO | null> {
    if (!OBJECT_ID_PATTERN.test(roomId)) {
      return null;
    }
    const prisma = getPrismaClient();
    const row = await prisma.room.findUnique({ where: { id: roomId } });
    return row ? mapPrismaRoom(row) : null;
  }

  async createRoom(input: CreateRoomInput): Promise<RoomDTO> {
    const prisma = getPrismaClient();
    const now = new Date();
    const created = await prisma.room.create({
      data: {
        hostId: input.host.userId,
        direction: input.direction,
        origin: input.origin,
        destination: input.destination,
        departureTime: input.departureTime,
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
      },
    });
    return mapPrismaRoom(created);
  }

  /**
   * MongoDB 단일 도큐먼트 원자적 갱신(findAndModify + $expr)으로 4인 정원 초과(Race Condition)를 원천 차단합니다.
   * 단순 SELECT -> UPDATE가 아닌, DB 쓰기 락 내부에서 조건 검사·카운트 증가·멤버 추가를 1회 원자 연산으로 처리합니다.
   */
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
      if (!existing) {
        throw new RoomDomainError(
          "ROOM_NOT_FOUND",
          "존재하지 않는 동승 방입니다.",
          404
        );
      }
      if (existing.members.some((m) => m.userId === input.userId)) {
        throw new RoomDomainError(
          "ALREADY_JOINED",
          "이미 해당 택시팟에 참여 중입니다.",
          409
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
        "현재 모집 중인 방이 아닙니다.",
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

    const prisma = getPrismaClient();
    const nowIso = new Date().toISOString();

    const pullResult = (await prisma.$runCommandRaw({
      findAndModify: "rooms",
      query: {
        _id: { $oid: roomId },
        status: { $in: ["RECRUITING", "MATCHED"] },
        "members.userId": userId,
      },
      update: {
        $pull: { members: { userId } },
        $inc: { currentCount: -1 },
        $set: { updatedAt: { $date: nowIso } },
      },
      new: true,
    })) as unknown as { value?: RawMongoRoomDoc | null };

    if (!pullResult.value) {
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
        "해당 택시팟의 참여자가 아닙니다.",
        409
      );
    }

    let room = mapRawMongoRoom(pullResult.value);
    let promotedHostId: string | null = null;
    let cancelled = false;

    if (room.members.length === 0) {
      cancelled = true;
      const updated = await prisma.room.update({
        where: { id: roomId },
        data: { status: "CANCELLED", currentCount: 0 },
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
        // 방장 이탈 시 2번째 입장자에게 방장 권한 자동 위임
        nextMembers[0].role = "HOST";
        nextHostId = nextMembers[0].userId;
        promotedHostId = nextHostId;
      }

      const nextStatus: RoomStatus =
        room.status === "MATCHED" && nextMembers.length < room.maxCapacity
          ? "RECRUITING"
          : room.status;

      const updated = await prisma.room.update({
        where: { id: roomId },
        data: {
          hostId: nextHostId,
          status: nextStatus,
          currentCount: nextMembers.length,
          members: nextMembers,
        },
      });
      room = mapPrismaRoom(updated);
    }

    return { room, promotedHostId, cancelled };
  }

  async quickMatchAtomic(input: QuickMatchInput): Promise<JoinRoomResult> {
    const candidates = await this.listRooms({
      direction: input.direction,
      status: "RECRUITING",
    });

    for (const candidate of candidates) {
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
        status: { $in: ["RECRUITING", "MATCHED"] },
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
        "택시 차량번호는 방장만 등록할 수 있습니다.",
        403
      );
    }

    const prisma = getPrismaClient();
    const trustBonusApplied = !existing.taxiPlate;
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

    const updated = await prisma.room.update({
      where: { id: roomId },
      data: {
        taxiPlate: input.taxiPlate,
        members: nextMembers,
      },
    });

    return { room: mapPrismaRoom(updated), trustBonusApplied };
  }

  async processSettlementActionAtomic(
    roomId: string,
    input: SettlementActionInput
  ): Promise<RoomDTO> {
    const existing = await this.getRoomById(roomId);
    if (!existing) {
      throw new RoomDomainError(
        "ROOM_NOT_FOUND",
        "존재하지 않는 동승 방입니다.",
        404
      );
    }

    const { nextSettlement, nextStatus, nextTotalFare } =
      computeNextSettlementTransition(existing, input);

    const prisma = getPrismaClient();
    const updated = await prisma.room.update({
      where: { id: roomId },
      data: {
        status: nextStatus,
        totalFare: nextTotalFare,
        settlement: nextSettlement
          ? {
              stage: nextSettlement.stage,
              paidUserIds: nextSettlement.paidUserIds,
              preDepositTotal: nextSettlement.preDepositTotal,
              preDepositPerPerson: nextSettlement.preDepositPerPerson,
              virtualCardLast4: nextSettlement.virtualCardLast4,
              virtualCardLimit: nextSettlement.virtualCardLimit,
              actualFare: nextSettlement.actualFare,
              actualPerPerson: nextSettlement.actualPerPerson,
              refundPerPerson: nextSettlement.refundPerPerson,
              extraChargePerPerson: nextSettlement.extraChargePerPerson,
              ocrScenarioLabel: nextSettlement.ocrScenarioLabel,
              settledAt: nextSettlement.settledAt
                ? new Date(nextSettlement.settledAt)
                : null,
              updatedAt: new Date(nextSettlement.updatedAt),
            }
          : null,
      },
    });

    return mapPrismaRoom(updated);
  }
}

// ============================================================================
// 2. 로컬 원자적 뮤텍스 리포지토리 (DATABASE_URL 미설정 시 자동 폴백 & 스트레스 테스트)
// ============================================================================

interface LocalStoreState {
  rooms: Map<string, RoomDTO>;
  locks: Map<string, Promise<void>>;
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
      seeded: false,
    };
  }
  return globalForLocalStore.__shuttleMateLocalStore;
}

function cloneRoom(room: RoomDTO): RoomDTO {
  return {
    ...room,
    members: room.members.map((m) => ({ ...m })),
    messages: room.messages.map((msg) => ({ ...msg })),
    settlement: room.settlement
      ? {
          ...room.settlement,
          paidUserIds: [...room.settlement.paidUserIds],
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
      memo: "셔틀 막차 끊겨서 기숙사·셔틀콕 앞 출발합니다",
      maxCapacity: 4,
      currentCount: 1,
      estimatedFare: 6000,
      totalFare: null,
      taxiPlate: null,
      status: "RECRUITING",
      members: [buildMember("erica_host_03", "야간귀가러", "HOST", 40)],
      messages: [],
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
    if (!state.seeded) {
      for (const room of createSeedRooms()) {
        state.rooms.set(room.id, room);
      }
      state.seeded = true;
    }
    return state;
  }

  /**
   * 방 단위 직렬화 뮤텍스(Atomic Critical Section)
   * 동시 요청이 유입되어도 조건 확인 -> 카운트 증가 -> 상태 전이를 원자적으로 실행합니다.
   */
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
    state.seeded = true;
    if (seed) {
      for (const room of createSeedRooms()) {
        state.rooms.set(room.id, room);
      }
    }
  }

  async listRooms(filter?: RoomListFilter): Promise<RoomDTO[]> {
    const state = this.ensureSeeded();
    const list = Array.from(state.rooms.values()).filter((room) => {
      if (filter?.direction && room.direction !== filter.direction) {
        return false;
      }
      if (filter?.status && filter.status !== "ALL") {
        return room.status === filter.status;
      }
      if (!filter?.status) {
        return room.status === "RECRUITING" || room.status === "MATCHED";
      }
      return true;
    });

    list.sort((a, b) => a.departureTime.localeCompare(b.departureTime));
    return list.map(cloneRoom);
  }

  async getRoomById(roomId: string): Promise<RoomDTO | null> {
    const state = this.ensureSeeded();
    const room = state.rooms.get(roomId);
    return room ? cloneRoom(room) : null;
  }

  async createRoom(input: CreateRoomInput): Promise<RoomDTO> {
    const state = this.ensureSeeded();
    const now = new Date().toISOString();
    const id = `room-${crypto.randomBytes(6).toString("hex")}`;

    const room: RoomDTO = {
      id,
      hostId: input.host.userId,
      direction: input.direction,
      origin: input.origin,
      destination: input.destination,
      departureTime: input.departureTime,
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
      settlement: null,
      createdAt: now,
      updatedAt: now,
    };

    state.rooms.set(id, room);
    return cloneRoom(room);
  }

  async joinRoomAtomic(
    roomId: string,
    input: JoinRoomInput
  ): Promise<JoinRoomResult> {
    return this.withRoomLock(roomId, async () => {
      // 실제 DB 네트워크 I/O 경합 상황을 재현하는 마이크로태스크 양보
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

      if (room.members.some((m) => m.userId === input.userId)) {
        throw new RoomDomainError(
          "ALREADY_JOINED",
          "이미 해당 택시팟에 참여 중입니다.",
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

      if (room.status !== "RECRUITING") {
        throw new RoomDomainError(
          "ROOM_NOT_RECRUITING",
          "현재 모집 중인 방이 아닙니다.",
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

      return { room: cloneRoom(room), matched };
    });
  }

  async leaveRoomAtomic(
    roomId: string,
    userId: string
  ): Promise<LeaveRoomResult> {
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

      const wasHost = room.hostId === userId;
      room.members.splice(idx, 1);
      room.currentCount = room.members.length;
      room.updatedAt = new Date().toISOString();

      let promotedHostId: string | null = null;
      let cancelled = false;

      if (room.members.length === 0) {
        room.status = "CANCELLED";
        cancelled = true;
      } else {
        if (wasHost && room.members[0]) {
          // 방장 이탈 시 2번째 입장자에게 방장 권한 자동 위임
          room.members[0].role = "HOST";
          room.hostId = room.members[0].userId;
          promotedHostId = room.hostId;
        }
        if (room.status === "MATCHED" && room.currentCount < room.maxCapacity) {
          room.status = "RECRUITING";
        }
      }

      return { room: cloneRoom(room), promotedHostId, cancelled };
    });
  }

  async quickMatchAtomic(input: QuickMatchInput): Promise<JoinRoomResult> {
    const candidates = await this.listRooms({
      direction: input.direction,
      status: "RECRUITING",
    });

    for (const candidate of candidates) {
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
          "택시 차량번호는 방장만 등록할 수 있습니다.",
          403
        );
      }

      const trustBonusApplied = !room.taxiPlate;
      room.taxiPlate = input.taxiPlate;
      if (trustBonusApplied) {
        const host = room.members.find((m) => m.userId === room.hostId);
        if (host) {
          host.trustScore = Math.min(100, host.trustScore + 1);
        }
      }
      room.updatedAt = new Date().toISOString();

      return { room: cloneRoom(room), trustBonusApplied };
    });
  }

  async processSettlementActionAtomic(
    roomId: string,
    input: SettlementActionInput
  ): Promise<RoomDTO> {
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

      const { nextSettlement, nextStatus, nextTotalFare } =
        computeNextSettlementTransition(room, input);

      room.settlement = nextSettlement;
      room.status = nextStatus;
      room.totalFare = nextTotalFare;
      room.updatedAt = new Date().toISOString();

      return cloneRoom(room);
    });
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
