import { z } from "zod";
import { isHanyangEmail } from "../privacy";

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{4,40}$/;
const USER_ID_PATTERN = /^[a-zA-Z0-9_.-]{2,40}$/;
const DANGEROUS_TEXT_PATTERN =
  /<\s*\/?\s*(script|iframe|object|embed|svg|img|style|link|meta)\b|on[a-z]+\s*=|javascript:|data:text\/html/i;

/**
 * XSS·제어문자 방어를 위한 서버 측 일반 텍스트 정규화 유틸
 */
export function sanitizePlainText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 채팅 메시지 내 휴대전화·계좌번호 패턴을 자동 마스킹해 개인정보 유출을 방지합니다.
 */
export function maskSensitiveMessageText(text: string): string {
  return text
    .replace(/(01[016789])[-\s.]?(\d{3,4})[-\s.]?(\d{4})/g, "$1-****-$3")
    .replace(/(\d{3,6})[-\s]?(\d{2,6})[-\s]?(\d{4,7})/g, (match, p1, _p2, p3) =>
      match.replace(/\D/g, "").length >= 10 ? `${p1}-****-${p3}` : match
    );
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

export const settlementModeSchema = z.enum([
  "HOST_CARD_ESCROW",
  "VIRTUAL_CARD",
]);

export const listRoomsQuerySchema = z
  .object({
    direction: roomDirectionSchema.optional(),
    status: z
      .enum(["RECRUITING", "MATCHED", "COMPLETED", "CANCELLED", "ALL", "HISTORY"])
      .optional(),
    memberId: userIdSchema.optional(),
  })
  .strict();

export const ALLOWED_SHUTTLE_STOPS = [
  "한대앞역 2번 출구",
  "중앙역 1번 출구",
  "셔틀콕",
  "창의인재원 기숙사",
] as const;

const shuttleStopSchema = z.enum(ALLOWED_SHUTTLE_STOPS, {
  message: "지정된 셔틀 정류장만 선택할 수 있습니다.",
});

export const createRoomSchema = z
  .object({
    direction: roomDirectionSchema,
    origin: shuttleStopSchema,
    destination: shuttleStopSchema,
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
    settlementMode: settlementModeSchema.optional().default("HOST_CARD_ESCROW"),
    host: z
      .object({
        userId: userIdSchema,
        nickname: nicknameSchema,
        trustScore: trustScoreSchema.optional(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (data) =>
      sanitizePlainText(data.origin).toLowerCase() !==
      sanitizePlainText(data.destination).toLowerCase(),
    {
      message: "출발지와 도착지는 서로 다르게 입력해 주세요.",
      path: ["destination"],
    }
  );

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
    content: safeText(1, 120, "메모 메시지").transform(maskSensitiveMessageText),
  })
  .strict();

export const updateTaxiPlateSchema = z
  .object({
    userId: userIdSchema,
    taxiPlate: safeText(4, 16, "택시 번호판"),
  })
  .strict();

export const updateRoomPatchSchema = z
  .object({
    userId: userIdSchema,
    taxiPlate: safeText(4, 16, "택시 번호판").optional(),
    origin: shuttleStopSchema.optional(),
    destination: shuttleStopSchema.optional(),
    departureTime: z
      .string()
      .trim()
      .regex(TIME_PATTERN, "출발 시각은 HH:MM 형식이어야 합니다.")
      .optional(),
    estimatedFare: z
      .number()
      .int()
      .min(3000, "예상 요금은 최소 3,000원 이상이어야 합니다.")
      .max(50000, "예상 요금은 최대 50,000원 이하로 입력해 주세요.")
      .optional(),
    pinnedNotice: z
      .union([safeText(1, 80, "고정 공지"), z.literal(""), z.null()])
      .optional(),
  })
  .strict()
  .refine(
    (d) =>
      d.taxiPlate !== undefined ||
      d.origin !== undefined ||
      d.destination !== undefined ||
      d.departureTime !== undefined ||
      d.estimatedFare !== undefined ||
      d.pinnedNotice !== undefined,
    { message: "수정할 항목이 최소 1개 이상 필요합니다." }
  );

export const reviewTagSchema = z.enum([
  "ON_TIME",
  "KIND_RIDE",
  "FAST_SETTLEMENT",
]);

export const reportTagSchema = z.enum([
  "NO_SHOW",
  "HOST_UNRESPONSIVE",
  "RUDE",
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

export const createReportSchema = z
  .object({
    reporterId: userIdSchema,
    targetUserId: userIdSchema,
    tag: reportTagSchema,
  })
  .strict()
  .refine((data) => data.reporterId !== data.targetUserId, {
    message: "자기 자신은 신고할 수 없습니다.",
    path: ["targetUserId"],
  });

export const updateProfileSchema = z
  .object({
    userId: userIdSchema,
    nickname: nicknameSchema,
    previousNickname: nicknameSchema.optional(),
  })
  .strict();

export const demoFillCandidatesSchema = z
  .object({
    userId: userIdSchema,
    candidates: z
      .array(
        z
          .object({
            userId: userIdSchema,
            nickname: nicknameSchema,
            trustScore: trustScoreSchema.optional(),
          })
          .strict()
      )
      .min(1)
      .max(3),
  })
  .strict();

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
        .min(0, "실결제 요금은 0원 이상이어야 합니다.")
        .max(100000, "실결제 요금은 최대 100,000원 이하로 입력해 주세요."),
      ocrScenarioLabel: safeText(2, 60, "영수증 인식 설명")
        .optional()
        .default("영수증 OCR 자동 인식"),
      fareAdjustmentReason: safeText(2, 80, "요금 조정 사유").optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_settlement_ack"),
      userId: userIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("raise_settlement_dispute"),
      userId: userIdSchema,
      reason: safeText(2, 80, "이의 제기 사유"),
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
export type UpdateRoomPatchInput = z.infer<typeof updateRoomPatchSchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type CreateReportInput = z.infer<typeof createReportSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type DemoFillCandidatesInput = z.infer<typeof demoFillCandidatesSchema>;
export type SettlementActionInput = z.infer<typeof settlementActionSchema>;
export type ListRoomsQuery = z.infer<typeof listRoomsQuerySchema>;

const hanyangEmailSchema = z
  .string()
  .trim()
  .email("올바른 이메일 형식을 입력해 주세요.")
  .refine(isHanyangEmail, {
    message: "한양대학교 학교 이메일(@hanyang.ac.kr)만 인증할 수 있습니다.",
  });

export const sendOtpSchema = z
  .object({
    email: hanyangEmailSchema,
    purpose: z.enum(["REGISTER", "RESET"]).optional().default("REGISTER"),
  })
  .strict();

export const strongPasswordSchema = z
  .string()
  .min(8, "비밀번호는 최소 8자 이상이어야 합니다.")
  .max(64, "비밀번호는 최대 64자까지 입력할 수 있습니다.")
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), {
    message: "비밀번호는 영문과 숫자를 모두 포함해야 합니다.",
  });

const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "6자리 숫자 인증번호를 입력해 주세요.");

export const registerAccountSchema = z
  .object({
    email: hanyangEmailSchema,
    otpCode: otpCodeSchema,
    password: strongPasswordSchema,
    confirmPassword: z.string().max(64),
    nickname: nicknameSchema,
    remember: z.boolean().optional().default(false),
  })
  .strict()
  .refine((d) => d.password === d.confirmPassword, {
    message: "비밀번호와 비밀번호 확인이 일치하지 않습니다.",
    path: ["confirmPassword"],
  });

export const loginAccountSchema = z
  .object({
    email: z.string().trim().email("올바른 이메일 형식을 입력해 주세요."),
    password: z
      .string()
      .min(1, "비밀번호를 입력해 주세요.")
      .max(64, "비밀번호는 최대 64자 이하입니다."),
    remember: z.boolean().optional().default(false),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    email: hanyangEmailSchema,
    otpCode: otpCodeSchema,
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().max(64),
  })
  .strict()
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "새 비밀번호와 비밀번호 확인이 일치하지 않습니다.",
    path: ["confirmPassword"],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "현재 비밀번호를 입력해 주세요.").max(64),
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().max(64),
  })
  .strict()
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "새 비밀번호와 비밀번호 확인이 일치하지 않습니다.",
    path: ["confirmPassword"],
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: "새 비밀번호는 현재 비밀번호와 달라야 합니다.",
    path: ["newPassword"],
  });

export const deleteAccountSchema = z
  .object({
    password: z.string().min(1, "비밀번호를 입력해 주세요.").max(64),
  })
  .strict();

export const adminLoginSchema = z
  .object({
    passkey: z
      .string()
      .trim()
      .min(4, "관리자 인증 키를 4자 이상 입력해 주세요.")
      .max(64, "관리자 인증 키가 너무 깁니다."),
  })
  .strict();

export const adminDisbandRoomSchema = z
  .object({
    reason: safeText(2, 80, "관리자 해산 사유").optional(),
  })
  .strict();

export const adminKickMemberSchema = z
  .object({
    targetUserId: userIdSchema,
    reason: safeText(2, 80, "관리자 조치 사유").optional(),
  })
  .strict();

export const adminSuspendUserSchema = z
  .object({
    suspended: z.boolean(),
  })
  .strict();

export type SendOtpInput = z.infer<typeof sendOtpSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type RegisterAccountInput = z.infer<typeof registerAccountSchema>;
export type LoginAccountInput = z.infer<typeof loginAccountSchema>;
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
