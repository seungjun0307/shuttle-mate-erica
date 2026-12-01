/**
 * 셔틀메이트 ERICA — 120% 선결제 · 1회용 가상카드 · 실요금 1/N 차액 환급 정산 엔진
 *
 * [보안 및 시연 원칙]
 * - 실제 카드사 PG 연동이나 실명·실제 카드번호·계좌번호를 수집/저장하지 않습니다.
 * - 가상카드 번호는 테스트 전용 프리픽스(4000-00)를 사용하는 100% 시뮬레이션 데이터입니다.
 * - 여객자동차 운수사업법 준수: 플랫폼 중개 수수료는 항상 0원이며, 실요금을 인원수로 균등 1/N 분담합니다.
 */

export type SettlementStage =
  | "IDLE"
  | "DEPOSIT_COLLECTING"
  | "VIRTUAL_CARD_ISSUED"
  | "SETTLED";

export interface RoomSettlementDTO {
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
  settledAt: string | null;
  updatedAt: string;
}

export interface SettlementCalculation {
  estimatedFare: number;
  memberCount: number;
  preDepositTotal: number;
  preDepositPerPerson: number;
  actualFare: number;
  actualPerPerson: number;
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
export const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024; // 5MB
export const ALLOWED_RECEIPT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/**
 * 120% 선결제 총액 및 1인당 예치금을 정수(원) 단위로 계산합니다.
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
 * 하차 후 영수증 실결제액 기준으로 1/N 최종 정산(환급 또는 초과 후불 승인)을 계산합니다.
 */
export function calculateFinalSettlement(params: {
  estimatedFare: number;
  memberCount: number;
  actualFare: number;
}): SettlementCalculation {
  const safeCount = Math.max(1, Math.floor(params.memberCount));
  const { preDepositTotal, preDepositPerPerson } = calculatePreDeposit(
    params.estimatedFare,
    safeCount
  );

  const actualFare = Math.max(0, Math.round(params.actualFare));
  const actualPerPerson = Math.round(actualFare / safeCount);
  const deltaPerPerson = preDepositPerPerson - actualPerPerson;

  const refundPerPerson = deltaPerPerson > 0 ? deltaPerPerson : 0;
  const extraChargePerPerson = deltaPerPerson < 0 ? Math.abs(deltaPerPerson) : 0;
  const exceededDeposit = actualFare > preDepositTotal;
  const emergencyReserveUsed = exceededDeposit
    ? actualFare - preDepositTotal
    : 0;

  return {
    estimatedFare: params.estimatedFare,
    memberCount: safeCount,
    preDepositTotal,
    preDepositPerPerson,
    actualFare,
    actualPerPerson,
    refundPerPerson,
    extraChargePerPerson,
    exceededDeposit,
    emergencyReserveUsed,
    platformFee: 0,
  };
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
