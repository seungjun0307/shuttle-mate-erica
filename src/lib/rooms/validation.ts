import { z } from "zod";

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{4,40}$/;
const USER_ID_PATTERN = /^[a-zA-Z0-9_.-]{2,40}$/;
const DANGEROUS_TEXT_PATTERN = /[<>]|javascript:|data:text\/html/i;

/**
 * XSS·제어문자 방어를 위한 서버 측 일반 텍스트 정규화 유틸
 */
export function sanitizePlainText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const safeText = (min: number, max: number, fieldLabel: string) =>
  z
    .string()
    .transform(sanitizePlainText)
    .refine((val) => val.length >= min, {
      message: `${fieldLabel}은(는) 최소 ${min}자 이상 입력해야 합니다.`,
    })
    .refine((val) => val.length <= max, {
      message: `${fieldLabel}은(는) 최대 ${max}자까지 입력할 수 있습니다.`,
    })
    .refine((val) => !DANGEROUS_TEXT_PATTERN.test(val), {
      message: `${fieldLabel}에 허용되지 않는 문자나 스크립트 패턴이 포함되어 있습니다.`,
    });

export const roomIdSchema = z
  .string()
  .trim()
  .regex(ROOM_ID_PATTERN, "유효하지 않은 방 ID 형식입니다.");

export const userIdSchema = z
  .string()
  .trim()
  .regex(
    USER_ID_PATTERN,
    "사용자 ID는 영문·숫자·밑줄·하이픈·마침표 2~40자여야 합니다."
  );

export const nicknameSchema = safeText(2, 16, "닉네임");

export const trustScoreSchema = z
  .number()
  .int()
  .min(0)
  .max(100)
  .default(37);

export const roomDirectionSchema = z.enum(["toCampus", "toStation"]);

export const listRoomsQuerySchema = z
  .object({
    direction: roomDirectionSchema.optional(),
    status: z
      .enum(["RECRUITING", "MATCHED", "COMPLETED", "CANCELLED", "ALL"])
      .optional()
      .default("RECRUITING"),
  })
  .strict();

export const createRoomSchema = z
  .object({
    direction: roomDirectionSchema,
    origin: safeText(2, 40, "출발지"),
    destination: safeText(2, 40, "도착지"),
    departureTime: z
      .string()
      .trim()
      .regex(TIME_PATTERN, "출발 시각은 HH:MM 형식이어야 합니다."),
    memo: z
      .string()
      .transform(sanitizePlainText)
      .refine((val) => val.length <= 80, {
        message: "메모는 최대 80자까지 입력할 수 있습니다.",
      })
      .refine((val) => !DANGEROUS_TEXT_PATTERN.test(val), {
        message: "메모에 허용되지 않는 문자가 포함되어 있습니다.",
      })
      .optional()
      .default("택시 승강장에서 바로 탑승해요"),
    maxCapacity: z
      .number()
      .int("정원은 정수여야 합니다.")
      .min(2, "동승 정원은 최소 2명 이상이어야 합니다.")
      .max(4, "택시 동승 정원은 최대 4명까지 설정할 수 있습니다.")
      .default(4),
    estimatedFare: z
      .number()
      .int()
      .min(3000, "예상 요금은 최소 3,000원 이상이어야 합니다.")
      .max(50000, "예상 요금은 최대 50,000원 이하로 입력해 주세요.")
      .default(6000),
    host: z
      .object({
        userId: userIdSchema,
        nickname: nicknameSchema,
        trustScore: trustScoreSchema.optional(),
      })
      .strict(),
  })
  .strict();

export const joinRoomSchema = z
  .object({
    userId: userIdSchema,
    nickname: nicknameSchema,
    trustScore: trustScoreSchema.optional(),
  })
  .strict();

export const leaveRoomSchema = z
  .object({
    userId: userIdSchema,
  })
  .strict();

export const quickMatchSchema = z
  .object({
    direction: roomDirectionSchema.optional(),
    userId: userIdSchema,
    nickname: nicknameSchema,
    trustScore: trustScoreSchema.optional(),
  })
  .strict();

export const createMessageSchema = z
  .object({
    userId: userIdSchema,
    nickname: nicknameSchema,
    content: safeText(1, 120, "메모 메시지"),
  })
  .strict();

export const updateTaxiPlateSchema = z
  .object({
    userId: userIdSchema,
    taxiPlate: safeText(4, 16, "택시 번호판"),
  })
  .strict();

export const settlementModeSchema = z.enum([
  "HOST_CARD_ESCROW",
  "VIRTUAL_CARD",
]);

export const reviewTagSchema = z.enum([
  "ON_TIME",
  "KIND_RIDE",
  "FAST_SETTLEMENT",
]);

export const createReviewSchema = z
  .object({
    reviewerId: userIdSchema,
    targetUserId: userIdSchema,
    tag: reviewTagSchema,
  })
  .strict()
  .refine((data) => data.reviewerId !== data.targetUserId, {
    message: "자기 자신에게는 매너 평가를 남길 수 없습니다.",
    path: ["targetUserId"],
  });

export const settlementActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("lock_room"),
      userId: userIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("reopen_room"),
      userId: userIdSchema,
      nextMaxCapacity: z.number().int().min(2).max(4).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("select_mode"),
      userId: userIdSchema,
      mode: settlementModeSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("pay_deposit"),
      userId: userIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel_settlement"),
      userId: userIdSchema,
      reopenRecruiting: z.boolean().optional().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal("demo_complete_all_deposits"),
      userId: userIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("submit_ocr_receipt"),
      userId: userIdSchema,
      actualFare: z
        .number()
        .int("실결제 요금은 정수여야 합니다.")
        .min(1000, "실결제 요금은 최소 1,000원 이상이어야 합니다.")
        .max(100000, "실결제 요금은 최대 100,000원 이하로 입력해 주세요."),
      ocrScenarioLabel: safeText(2, 60, "영수증 인식 설명")
        .optional()
        .default("영수증 OCR 자동 인식"),
    })
    .strict(),
  z
    .object({
      action: z.literal("disband_room"),
      userId: userIdSchema,
      reason: safeText(2, 80, "취소 사유").optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("toggle_cancel_vote"),
      userId: userIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_boarding"),
      userId: userIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("reset_demo"),
      userId: userIdSchema,
    })
    .strict(),
]);

export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export type JoinRoomInput = z.infer<typeof joinRoomSchema>;
export type LeaveRoomInput = z.infer<typeof leaveRoomSchema>;
export type QuickMatchInput = z.infer<typeof quickMatchSchema>;
export type CreateMessageInput = z.infer<typeof createMessageSchema>;
export type UpdateTaxiPlateInput = z.infer<typeof updateTaxiPlateSchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type SettlementActionInput = z.infer<typeof settlementActionSchema>;
export type ListRoomsQuery = z.infer<typeof listRoomsQuerySchema>;
