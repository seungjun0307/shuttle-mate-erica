/**
 * 셔틀메이트 ERICA — 무결점 에스크로 투트랙 정산 엔진 (원장 기반 · 복식부기 0원 오차)
 *
 * [5대 핀테크 불변식]
 * 1. Lock-Before-Pay: 모집 마감(MATCHED) 전에는 예치 불가, 마감 후 신규 입장 불가
 * 2. Ledger as Source of Truth: 예치 보관액은 개별 원장(deposits[])의 HELD 합계로만 집계
 * 3. Clean Rollback / Hard Lock: 예치 중 이탈 시 전원 100% 자동 환불, 전원 예치 완료 후 임의 퇴장 잠금
 * 4. Zero-Won Discrepancy: 동승자 floor(실요금/N) + 방장 잔여분 흡수 -> 합계 === 실요금 (0원 오차)
 * 5. Demo Isolation: 실사용 UI와 시연 단축 버튼 분리 + 비데모 모드 서버 차단
 */

export type SettlementMode = "HOST_CARD_ESCROW" | "VIRTUAL_CARD";

export type SettlementStage =
  | "IDLE"
  | "DEPOSIT_COLLECTING"
  | "HOST_ESCROW_READY"
  | "VIRTUAL_CARD_ISSUED"
  | "PENDING_ACK"
  | "SETTLED";

export type DepositStatus = "HELD" | "REFUNDED" | "SETTLED";

export interface DepositLedgerEntryDTO {
  id: string;
  userId: string;
  nickname: string;
  amount: number;
  status: DepositStatus;
  note: string;
  createdAt: string; // ISO-8601
  updatedAt: string; // ISO-8601
}

export interface RoomSettlementDTO {
  mode: SettlementMode;
  stage: SettlementStage;
  lockedMemberCount: number;
  requiredPayerIds: string[];
  paidUserIds: string[];
  deposits: DepositLedgerEntryDTO[];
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
  fareAdjustmentReason?: string | null;
  ackUserIds?: string[];
  disputedBy?: string | null;
  disputeReason?: string | null;
  pendingAckExpiresAt?: string | null;
  depositDeadlineAt?: string | null;
  virtualCardExpiresAt?: string | null;
  settlementDeadlineAt?: string | null;
  settledAt: string | null;
  updatedAt: string;
}

export interface SettlementCalculation {
  mode: SettlementMode;
  estimatedFare: number;
  memberCount: number;
  passengerCount: number;
  preDepositTotal: number;
  preDepositPerPerson: number;
  escrowCollectedTotal: number;
  actualFare: number;
  actualPerPerson: number;
  hostNetShare: number;
  hostPayoutAmount: number;
  refundPerPerson: number;
  extraChargePerPerson: number;
  exceededDeposit: boolean;
  emergencyReserveUsed: number;
  platformFee: 0;
}

export interface MockVirtualCardDetails {
  cardNumberFormatted: string;
  last4: string;
  expiry: string;
  cvc: string;
  holderLabel: string;
  limitAmount: number;
  isDemoOnly: true;
}

export interface ReceiptOcrPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  actualFare: number;
  confidence: number;
  taxiCompany: string;
  distanceKm: string;
  durationMin: number;
}

export const DEPOSIT_BUFFER_RATIO = 1.2;
export const MAX_ABNORMAL_FARE_RATIO = 2.0; // 사유 미첨부 시 예상 요금 200% 초과 차단
export const MAX_EXPLAINED_FARE_RATIO = 3.0; // 할증 사유 + 동승자 확인 시 최대 300%까지 허용
export const NORMAL_FARE_MIN_RATIO = 0.5; // 예상 요금 50% 미만(대폭 할인/쿠폰) 시 확인 단계
export const NORMAL_FARE_MAX_RATIO = 1.5; // 예상 요금 150% 초과(할증/우회) 시 확인 단계
export const PENDING_ACK_WINDOW_MS = 15 * 60 * 1000; // 이상 요금 동승자 이의제기 윈도우 15분
export const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024; // 5MB
export const ALLOWED_RECEIPT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

const DEMO_MASKED_BANKS = [
  "토스뱅크",
  "카카오뱅크",
  "신한은행(모의)",
  "KB국민(모의)",
] as const;

/**
 * 120% 선결제 총액(예상 요금의 120%) 및 1인당 예치금을 정수(원) 단위로 계산합니다.
 */
export function calculatePreDeposit(
  estimatedFare: number,
  memberCount: number
): { preDepositTotal: number; preDepositPerPerson: number } {
  const safeCount = Math.max(1, Math.floor(memberCount));
  const preDepositTotal = Math.round(estimatedFare * DEPOSIT_BUFFER_RATIO);
  const preDepositPerPerson = Math.ceil(preDepositTotal / safeCount);
  return { preDepositTotal, preDepositPerPerson };
}

/**
 * 개별 결제 원장(deposits)에서 현재 보관 중(HELD) 또는 정산 완료(SETTLED) 금액 합계를 정확히 계산합니다.
 */
export function sumActiveEscrowDeposits(
  deposits: ReadonlyArray<Pick<DepositLedgerEntryDTO, "amount" | "status">>
): number {
  return deposits.reduce((sum, entry) => {
    if (entry.status === "HELD" || entry.status === "SETTLED") {
      return sum + entry.amount;
    }
    return sum;
  }, 0);
}

/**
 * 하차 후 영수증 실결제액 기준으로 1원 오차 없는 복식부기 1/N 최종 정산을 계산합니다.
 * - 동승자 1인 부담금: Math.floor(actualFare / N)
 * - 방장 실부담금: actualFare - actualPerPerson * (N - 1)  (1~3원 잔여분 투명 흡수)
 * - 불변식: hostNetShare + actualPerPerson * passengerCount === actualFare
 */
export function calculateFinalSettlement(params: {
  estimatedFare: number;
  memberCount: number;
  actualFare: number;
  mode?: SettlementMode;
  lockedPerPersonDeposit?: number;
}): SettlementCalculation {
  const mode: SettlementMode = params.mode ?? "HOST_CARD_ESCROW";
  const safeCount = Math.max(1, Math.floor(params.memberCount));
  const passengerCount = Math.max(0, safeCount - 1);
  const computedPre = calculatePreDeposit(params.estimatedFare, safeCount);
  const preDepositPerPerson =
    params.lockedPerPersonDeposit && params.lockedPerPersonDeposit > 0
      ? params.lockedPerPersonDeposit
      : computedPre.preDepositPerPerson;
  const preDepositTotal = computedPre.preDepositTotal;

  const escrowCollectedTotal =
    mode === "HOST_CARD_ESCROW"
      ? preDepositPerPerson * passengerCount
      : preDepositPerPerson * safeCount;

  const actualFare = Math.max(0, Math.round(params.actualFare));
  const actualPerPerson = Math.floor(actualFare / safeCount);
  const hostPayoutAmount =
    mode === "HOST_CARD_ESCROW" ? actualPerPerson * passengerCount : 0;
  const hostNetShare = actualFare - actualPerPerson * passengerCount;

  const deltaPerPerson = preDepositPerPerson - actualPerPerson;
  const refundPerPerson = deltaPerPerson > 0 ? deltaPerPerson : 0;
  const extraChargePerPerson =
    deltaPerPerson < 0 ? Math.abs(deltaPerPerson) : 0;
  const exceededDeposit =
    actualFare > preDepositTotal || actualPerPerson > preDepositPerPerson;
  const emergencyReserveUsed = exceededDeposit
    ? Math.max(0, actualFare - preDepositTotal)
    : 0;

  return {
    mode,
    estimatedFare: params.estimatedFare,
    memberCount: safeCount,
    passengerCount,
    preDepositTotal,
    preDepositPerPerson,
    escrowCollectedTotal,
    actualFare,
    actualPerPerson,
    hostNetShare,
    hostPayoutAmount,
    refundPerPerson,
    extraChargePerPerson,
    exceededDeposit,
    emergencyReserveUsed,
    platformFee: 0,
  };
}

/**
 * 방 ID 기반으로 결정적인 시연용 마스킹 정산 계좌 라벨을 생성합니다.
 * 실제 은행 계좌번호를 수집하거나 저장하지 않습니다.
 */
export function generateMockHostPayoutAccount(roomId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < roomId.length; i++) {
    hash ^= roomId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  const bank = DEMO_MASKED_BANKS[unsigned % DEMO_MASKED_BANKS.length]!;
  const prefix = String(1000 + (unsigned % 8999));
  const suffix = String(10 + (Math.floor(unsigned / 100) % 89));
  return `${bank} ${prefix}-**-****${suffix}`;
}

/**
 * 방 ID 기반으로 결정적인(재현 가능한) 시연용 1회용 가상카드 표시 정보를 생성합니다.
 * 실제 결제망과 무관한 4000-00 테스트 프리픽스만 사용합니다.
 */
export function generateMockVirtualCard(
  roomId: string,
  limitAmount: number
): MockVirtualCardDetails {
  let hash = 2166136261;
  for (let i = 0; i < roomId.length; i++) {
    hash ^= roomId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  const seg2 = String(unsigned % 100).padStart(2, "0");
  const seg3 = String(Math.floor(unsigned / 100) % 10000).padStart(4, "0");
  const last4 = String(Math.floor(unsigned / 1000000) % 10000).padStart(4, "0");
  const cvc = String(100 + (unsigned % 899));

  return {
    cardNumberFormatted: `4000 00${seg2} ${seg3} ${last4}`,
    last4,
    expiry: "12/26",
    cvc,
    holderLabel: "SHUTTLE MATE ONE-TIME",
    limitAmount,
    isDemoOnly: true,
  };
}

/**
 * 업로드된 영수증 이미지의 파일 형식과 용량을 안전하게 검증합니다.
 */
export function validateReceiptFileMeta(file: {
  type: string;
  size: number;
  name: string;
}): { ok: boolean; error?: string } {
  const allowed = (ALLOWED_RECEIPT_MIME_TYPES as readonly string[]).includes(
    file.type
  );
  if (!allowed) {
    return {
      ok: false,
      error: "영수증 이미지는 JPG, PNG, WEBP 형식만 업로드할 수 있습니다.",
    };
  }
  if (file.size <= 0 || file.size > MAX_RECEIPT_FILE_BYTES) {
    return {
      ok: false,
      error: "영수증 파일 크기는 5MB 이하로 업로드해 주세요.",
    };
  }
  return { ok: true };
}

/**
 * 발표 시연 시 예상 요금에 비례한 3가지 현실적 OCR 시나리오 프리셋을 제공합니다.
 */
export function buildReceiptOcrPresets(estimatedFare: number): ReceiptOcrPreset[] {
  const lowerFare = Math.max(3800, Math.round((estimatedFare * 0.92) / 100) * 100);
  const exactFare = Math.round(estimatedFare / 100) * 100;
  const trafficFare = Math.round((estimatedFare * 1.32) / 100) * 100;

  return [
    {
      id: "normal-refund",
      title: "원활 주행 (예상보다 절감)",
      badge: "자동 환급",
      description: "신호 대기가 적어 예상보다 저렴하게 도착한 일반 케이스",
      actualFare: lowerFare,
      confidence: 99.4,
      taxiCompany: "안산모빌리티(모의)",
      distanceKm: "2.4km",
      durationMin: 7,
    },
    {
      id: "exact-refund",
      title: "예상 요금 일치 (20% 여유분 환급)",
      badge: "여유분 환급",
      description: "예상 요금 그대로 결제되어 사전 예치 여유분 20% 전액 환급",
      actualFare: exactFare,
      confidence: 99.1,
      taxiCompany: "에리카운수(모의)",
      distanceKm: "2.6km",
      durationMin: 9,
    },
    {
      id: "traffic-overflow",
      title: "폭우·정체 초과 (120% 한도 초과)",
      badge: "비상예치 방어",
      description: "120% 예치 초과 시 비상 예치금 1차 방어 + 차액 자동 후불 승인",
      actualFare: trafficFare,
      confidence: 98.7,
      taxiCompany: "상록택시(모의)",
      distanceKm: "3.1km",
      durationMin: 16,
    },
  ];
}
