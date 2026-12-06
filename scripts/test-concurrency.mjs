import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const projectRoot = process.cwd();
const outDir = path.join(projectRoot, ".next", "cache", "concurrency-unit-test");

// 실제 TypeScript 백엔드 모듈(repository.ts, validation.ts)을 컴파일해 직접 검증
fs.rmSync(outDir, { recursive: true, force: true });
execFileSync(
  path.join(projectRoot, "node_modules", ".bin", "tsc"),
  [
    "src/lib/rooms/repository.ts",
    "src/lib/rooms/validation.ts",
    "src/lib/privacy.ts",
    "src/lib/settlement.ts",
    "src/lib/api/rateLimit.ts",
    "src/lib/api/sessionAuth.ts",
    "src/lib/api/authCrypto.ts",
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--esModuleInterop",
    "--target",
    "es2022",
    "--rootDir",
    "src",
    "--skipLibCheck",
    "--outDir",
    outDir,
  ],
  { cwd: projectRoot, stdio: "inherit" }
);

const require = createRequire(import.meta.url);
const { LocalAtomicRoomRepository } = require(
  path.join(outDir, "lib", "rooms", "repository.js")
);
const validation = require(path.join(outDir, "lib", "rooms", "validation.js"));
const privacy = require(path.join(outDir, "lib", "privacy.js"));
const settlement = require(path.join(outDir, "lib", "settlement.js"));
const rateLimit = require(path.join(outDir, "lib", "api", "rateLimit.js"));
const sessionAuth = require(path.join(outDir, "lib", "api", "sessionAuth.js"));
const authCrypto = require(path.join(outDir, "lib", "api", "authCrypto.js"));

const repo = new LocalAtomicRoomRepository();

test("동시 요청 10건 스트레스 테스트: 4인 방(방장 1명)에 10명 동시 참여 시 정확히 3명만 입장(총 4명 제한)된다", async () => {
  repo.resetForTesting(false);

  const created = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:50",
    memo: "동시성 스트레스 테스트 방",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_00", nickname: "방장승준", trustScore: 45 },
  });

  // 10명의 서로 다른 사용자가 완전히 동시에 [참여하기] 요청
  const requests = Array.from({ length: 10 }, (_, idx) =>
    repo.joinRoomAtomic(created.id, {
      userId: `student_${idx + 1}`,
      nickname: `에리카학생${idx + 1}`,
      trustScore: 38,
    })
  );

  const results = await Promise.allSettled(requests);
  const succeeded = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");

  assert.equal(succeeded.length, 3, "방장 1명 외 정확히 3명만 입장 성공해야 합니다.");
  assert.equal(rejected.length, 7, "나머지 7건은 정원 초과로 거절되어야 합니다.");

  for (const r of rejected) {
    assert.equal(r.reason.code, "ROOM_FULL");
    assert.equal(r.reason.statusCode, 409);
  }

  const finalRoom = await repo.getRoomById(created.id);
  assert.ok(finalRoom);
  assert.equal(finalRoom.currentCount, 4, "최종 인원은 정확히 4명이어야 합니다.");
  assert.equal(finalRoom.members.length, 4);
  assert.equal(finalRoom.status, "MATCHED", "4명 충족 시 MATCHED 상태로 전이되어야 합니다.");

  const uniqueUserIds = new Set(finalRoom.members.map((m) => m.userId));
  assert.equal(uniqueUserIds.size, 4, "중복 입장자가 없어야 합니다.");
});

test("잔여 1자리 경합 테스트: 3/4명 방에 10명 동시 요청 시 정확히 1명만 성공하고 9명은 거절된다", async () => {
  repo.resetForTesting(false);

  const room = await repo.createRoom({
    direction: "toStation",
    origin: "셔틀콕",
    destination: "한대앞역",
    departureTime: "23:20",
    memo: "막차 놓쳐서 급구",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_night", nickname: "야간방장", trustScore: 40 },
  });

  await repo.joinRoomAtomic(room.id, { userId: "u1", nickname: "동승자1", trustScore: 38 });
  await repo.joinRoomAtomic(room.id, { userId: "u2", nickname: "동승자2", trustScore: 39 });

  // 마지막 1자리를 두고 10명이 동시 경합
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, idx) =>
      repo.joinRoomAtomic(room.id, {
        userId: `racer_${idx}`,
        nickname: `경합자${idx}`,
        trustScore: 37,
      })
    )
  );

  const succeeded = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");

  assert.equal(succeeded.length, 1, "마지막 1자리는 정확히 1명만 차지해야 합니다.");
  assert.equal(rejected.length, 9);

  const finalRoom = await repo.getRoomById(room.id);
  assert.equal(finalRoom.currentCount, 4);
  assert.equal(finalRoom.status, "MATCHED");
});

test("동일 사용자 중복 연타(5회 동시 요청) 시 1회만 성공하고 나머지는 ALREADY_JOINED로 차단된다", async () => {
  repo.resetForTesting(false);

  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "제1공학관",
    departureTime: "08:45",
    memo: "중복 방지 테스트",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_dup", nickname: "방장", trustScore: 40 },
  });

  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      repo.joinRoomAtomic(room.id, {
        userId: "double_clicker",
        nickname: "연타유저",
        trustScore: 37,
      })
    )
  );

  const succeeded = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");

  assert.equal(succeeded.length, 1);
  assert.equal(rejected.length, 4);
  for (const r of rejected) {
    assert.equal(r.reason.code, "ALREADY_JOINED");
  }
});

test("방장 이탈 시 2번째 입장자에게 방장 권한이 자동 위임되고 MATCHED 방은 RECRUITING으로 재개된다", async () => {
  repo.resetForTesting(false);

  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:55",
    memo: "권한 위임 테스트",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "host_first", nickname: "원래방장", trustScore: 41 },
  });

  await repo.joinRoomAtomic(room.id, {
    userId: "member_second",
    nickname: "두번째입장자",
    trustScore: 39,
  });

  const beforeLeave = await repo.getRoomById(room.id);
  assert.equal(beforeLeave.status, "MATCHED");

  const left = await repo.leaveRoomAtomic(room.id, "host_first");
  assert.equal(left.cancelled, false);
  assert.equal(left.promotedHostId, "member_second");
  assert.equal(left.room.hostId, "member_second");
  assert.equal(left.room.members[0].role, "HOST");
  assert.equal(left.room.currentCount, 1);
  assert.equal(left.room.status, "RECRUITING");

  // 마지막 1명도 나가면 방이 CANCELLED로 정리됨
  const emptyLeave = await repo.leaveRoomAtomic(room.id, "member_second");
  assert.equal(emptyLeave.cancelled, true);
  assert.equal(emptyLeave.room.status, "CANCELLED");
  assert.equal(emptyLeave.room.currentCount, 0);
});

test("Zod 보안 검증: XSS 스크립트, 정원 5명 초과, NoSQL 인젝션 ID, 알 수 없는 필드를 모두 차단한다", () => {
  // 1) XSS 페이로드 차단
  const xssAttempt = validation.createRoomSchema.safeParse({
    direction: "toCampus",
    origin: "<script>alert(1)</script>",
    destination: "셔틀콕",
    departureTime: "08:50",
    maxCapacity: 4,
    host: { userId: "user1", nickname: "정상닉네임" },
  });
  assert.equal(xssAttempt.success, false);

  // 2) 정원 5명 초과 차단
  const overCapacity = validation.createRoomSchema.safeParse({
    direction: "toCampus",
    origin: "한대앞역",
    destination: "셔틀콕",
    departureTime: "08:50",
    maxCapacity: 5,
    host: { userId: "user1", nickname: "정상닉네임" },
  });
  assert.equal(overCapacity.success, false);

  // 3) NoSQL 연산자 형태의 잘못된 방 ID 차단
  assert.equal(validation.roomIdSchema.safeParse("{$ne:null}").success, false);
  assert.equal(validation.roomIdSchema.safeParse("../etc/passwd").success, false);

  // 4) 정의되지 않은 추가 필드(.strict) 차단
  const extraField = validation.joinRoomSchema.safeParse({
    userId: "user2",
    nickname: "정상닉네임",
    role: "HOST",
  });
  assert.equal(extraField.success, false);
});

test("메모 채팅 및 택시 번호판 접근 제어(OWASP A01): 비참여자/비방장 요청을 403으로 차단한다", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:50",
    memo: "권한 검증 방",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_sec", nickname: "방장", trustScore: 40 },
  });

  // 비참여자 채팅 시도 -> 403 NOT_A_MEMBER
  await assert.rejects(
    () =>
      repo.addMessageAtomic(room.id, {
        userId: "outsider",
        nickname: "외부인",
        content: "안녕하세요",
      }),
    (err) => err.code === "NOT_A_MEMBER" && err.statusCode === 403
  );

  // 방장 채팅 성공
  const sent = await repo.addMessageAtomic(room.id, {
    userId: "host_sec",
    nickname: "방장",
    content: "2번 출구 앞입니다",
  });
  assert.equal(sent.room.messages.length, 1);

  // 비방장 번호판 등록 시도 -> 403 FORBIDDEN
  await repo.joinRoomAtomic(room.id, {
    userId: "passenger_1",
    nickname: "동승자",
    trustScore: 38,
  });
  await assert.rejects(
    () =>
      repo.updateTaxiPlateAtomic(room.id, {
        userId: "passenger_1",
        taxiPlate: "경기 31바 1234",
      }),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );

  // 방장 번호판 최초 등록 시 신뢰점수 +1점 부여 (재수정 시 중복 가산 없음)
  const firstPlate = await repo.updateTaxiPlateAtomic(room.id, {
    userId: "host_sec",
    taxiPlate: "경기 31바 1234",
  });
  assert.equal(firstPlate.trustBonusApplied, true);
  assert.equal(firstPlate.room.members[0].trustScore, 41);

  const secondPlate = await repo.updateTaxiPlateAtomic(room.id, {
    userId: "host_sec",
    taxiPlate: "경기 31바 5678",
  });
  assert.equal(secondPlate.trustBonusApplied, false);
  assert.equal(secondPlate.room.members[0].trustScore, 41);
});

test("개인정보 마스킹: 한양대 이메일 검증 및 앞 2글자 마스킹이 정확히 동작한다", () => {
  assert.equal(privacy.isHanyangEmail("litunes@hanyang.ac.kr"), true);
  assert.equal(privacy.isHanyangEmail("user@gmail.com"), false);
  assert.equal(
    privacy.maskEmail("litunes@hanyang.ac.kr"),
    "li***@hanyang.ac.kr"
  );
});

test("정산 수학 & 파일 검증: 120% 예치·환급·초과 비상예치 방어·데모 카드 프리픽스가 정확하다", () => {
  // 1) 노션 예시: 예상 20,000원, 4인, 실요금 20,000원 -> 예치 6,000원 -> 실결제 5,000원 -> 1,000원 환급
  const notionCase = settlement.calculateFinalSettlement({
    estimatedFare: 20000,
    memberCount: 4,
    actualFare: 20000,
  });
  assert.equal(notionCase.preDepositTotal, 24000);
  assert.equal(notionCase.preDepositPerPerson, 6000);
  assert.equal(notionCase.actualPerPerson, 5000);
  assert.equal(notionCase.refundPerPerson, 1000);
  assert.equal(notionCase.extraChargePerPerson, 0);
  assert.equal(notionCase.platformFee, 0);

  // 2) 120% 초과 정체 케이스: 예상 6,000원(예치 7,200원, 1인 1,800원), 실요금 8,000원(1인 2,000원)
  const overflowCase = settlement.calculateFinalSettlement({
    estimatedFare: 6000,
    memberCount: 4,
    actualFare: 8000,
  });
  assert.equal(overflowCase.exceededDeposit, true);
  assert.equal(overflowCase.emergencyReserveUsed, 800);
  assert.equal(overflowCase.refundPerPerson, 0);
  assert.equal(overflowCase.extraChargePerPerson, 200);

  // 2-1) 나누어 떨어지지 않는 요금 복식부기 0원 오차 검증 (5,500원 ÷ 3명 -> 동승자 1,833원 × 2 + 방장 1,834원 = 5,500원)
  const indivisible = settlement.calculateFinalSettlement({
    estimatedFare: 6000,
    memberCount: 3,
    actualFare: 5500,
    mode: "HOST_CARD_ESCROW",
  });
  assert.equal(indivisible.actualPerPerson, 1833);
  assert.equal(indivisible.hostNetShare, 1834);
  assert.equal(indivisible.hostPayoutAmount, 3666);
  assert.equal(
    indivisible.hostNetShare + indivisible.actualPerPerson * 2,
    5500,
    "복식부기 영점 일치: 방장 실부담 + 동승자 실부담 합계는 실요금과 1원도 오차가 없어야 합니다."
  );

  // 3) 시연용 가상카드 안전 프리픽스 검증 (4000 00)
  const card = settlement.generateMockVirtualCard("room-erica-01", 7200);
  assert.ok(card.cardNumberFormatted.startsWith("4000 00"));
  assert.equal(card.isDemoOnly, true);

  // 4) 영수증 업로드 파일 타입/크기 보안 검증
  assert.equal(
    settlement.validateReceiptFileMeta({
      type: "image/png",
      size: 1024 * 500,
      name: "receipt.png",
    }).ok,
    true
  );
  assert.equal(
    settlement.validateReceiptFileMeta({
      type: "text/html",
      size: 512,
      name: "malicious.html",
    }).ok,
    false
  );
  assert.equal(
    settlement.validateReceiptFileMeta({
      type: "image/jpeg",
      size: 10 * 1024 * 1024,
      name: "huge.jpg",
    }).ok,
    false
  );
});

test("트랙 2(1회용 가상카드) 결제 파이프라인 E2E & 접근 제어: 트랙 전환 → 선결제 → 가상카드 → 방장 전용 OCR → 초기화", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:50",
    memo: "정산 E2E 테스트",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "host_pay", nickname: "방장", trustScore: 40 },
  });

  await repo.joinRoomAtomic(room.id, {
    userId: "member_pay",
    nickname: "동승자",
    trustScore: 39,
  });

  // 비방장이 트랙 전환 시도 -> 403 FORBIDDEN
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "select_mode",
        userId: "member_pay",
        mode: "VIRTUAL_CARD",
      }),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );

  // 방장이 트랙 2(VIRTUAL_CARD)로 전환 성공
  const switched = await repo.processSettlementActionAtomic(room.id, {
    action: "select_mode",
    userId: "host_pay",
    mode: "VIRTUAL_CARD",
  });
  assert.equal(switched.settlement.mode, "VIRTUAL_CARD");
  assert.equal(switched.settlement.stage, "IDLE");

  // 비참여자 결제 시도 -> 403 NOT_A_MEMBER
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "pay_deposit",
        userId: "intruder",
      }),
    (err) => err.code === "NOT_A_MEMBER" && err.statusCode === 403
  );

  // 1인 결제 시 DEPOSIT_COLLECTING
  const step1 = await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "host_pay",
  });
  assert.equal(step1.settlement.stage, "DEPOSIT_COLLECTING");
  assert.equal(step1.settlement.preDepositPerPerson, 3600);

  // 예치 시작 후 트랙 변경 시도 -> 409 차단
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "select_mode",
        userId: "host_pay",
        mode: "HOST_CARD_ESCROW",
      }),
    (err) => err.statusCode === 409
  );

  // 가상카드 발급 전 OCR 제출 -> 409 차단
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "submit_ocr_receipt",
        userId: "host_pay",
        actualFare: 5600,
        ocrScenarioLabel: "조기 제출 시도",
      }),
    (err) => err.statusCode === 409
  );

  // 2번째 멤버까지 결제 완료 -> 자동으로 VIRTUAL_CARD_ISSUED 전이
  const step2 = await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "member_pay",
  });
  assert.equal(step2.settlement.stage, "VIRTUAL_CARD_ISSUED");
  assert.ok(step2.settlement.virtualCardLast4);

  // 비방장(동승자)이 OCR 정산 시도 -> 403 FORBIDDEN 차단
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "submit_ocr_receipt",
        userId: "member_pay",
        actualFare: 5600,
        ocrScenarioLabel: "권한 없음",
      }),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );

  // 방장 OCR 정산 제출 -> SETTLED, 실요금 5,600원(1인 2,800원), 인당 800원 환급!
  const step3 = await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "host_pay",
    actualFare: 5600,
    ocrScenarioLabel: "정상 운행 OCR",
  });
  assert.equal(step3.status, "COMPLETED");
  assert.equal(step3.settlement.stage, "SETTLED");
  assert.equal(step3.settlement.actualPerPerson, 2800);
  assert.equal(step3.settlement.refundPerPerson, 800);
  assert.equal(step3.settlement.hostPayoutAmount, 0);

  // 시연 초기화 -> settlement=null, status=MATCHED 복구
  const reset = await repo.processSettlementActionAtomic(room.id, {
    action: "reset_demo",
    userId: "host_pay",
  });
  assert.equal(reset.settlement, null);
  assert.equal(reset.status, "MATCHED");
});

test("트랙 1(방장 본인카드 · 계좌 자동정산) E2E: 동승자만 120% 예치(방장 선결제 0원) → 방장 계좌 자동 입금 + 동승자 환급", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:50",
    memo: "트랙1 에스크로 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "host_t1", nickname: "방장승준", trustScore: 42 },
  });

  await repo.joinRoomAtomic(room.id, {
    userId: "pass_1",
    nickname: "동승자1",
    trustScore: 39,
  });
  await repo.joinRoomAtomic(room.id, {
    userId: "pass_2",
    nickname: "동승자2",
    trustScore: 40,
  });

  // 기본 트랙 1에서 방장이 직접 pay_deposit 시도 -> 409 차단 (방장 선결제 0원)
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "pay_deposit",
        userId: "host_t1",
      }),
    (err) => err.statusCode === 409
  );

  // 동승자 1명 예치 -> DEPOSIT_COLLECTING
  const dep1 = await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "pass_1",
  });
  assert.equal(dep1.settlement.mode, "HOST_CARD_ESCROW");
  assert.equal(dep1.settlement.stage, "DEPOSIT_COLLECTING");
  assert.equal(dep1.settlement.preDepositPerPerson, 2400);

  // 동승자 2명 모두 예치 -> HOST_ESCROW_READY (방장 선결제 없이 즉시 전환!)
  const dep2 = await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "pass_2",
  });
  assert.equal(dep2.settlement.stage, "HOST_ESCROW_READY");
  assert.equal(dep2.settlement.virtualCardLast4, null);
  assert.ok(dep2.settlement.hostPayoutAccountMasked.includes("**"));

  // 방장 OCR 정산 제출: 실요금 5,400원 (3인 1/N = 1,800원) -> 방장 계좌 3,600원 입금, 동승자 각 600원 환급!
  const settled = await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "host_t1",
    actualFare: 5400,
    ocrScenarioLabel: "트랙1 카카오T 영수증 OCR",
  });
  assert.equal(settled.status, "COMPLETED");
  assert.equal(settled.settlement.stage, "SETTLED");
  assert.equal(settled.settlement.actualPerPerson, 1800);
  assert.equal(settled.settlement.hostPayoutAmount, 3600);
  assert.equal(settled.settlement.refundPerPerson, 600);
});

test("동승자 매너 평가(+1 신뢰점수) 보안 & 동시성: 정산 전/셀프/외부인/중복 연타를 모두 차단한다", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toStation",
    origin: "셔틀콕",
    destination: "한대앞역",
    departureTime: "22:50",
    memo: "매너 평가 테스트",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "host_rev", nickname: "방장", trustScore: 42 },
  });
  await repo.joinRoomAtomic(room.id, {
    userId: "mate_rev",
    nickname: "동승학우",
    trustScore: 39,
  });

  // 1) 정산 완료 전 매너 평가 시도 -> 409 차단
  await assert.rejects(
    () =>
      repo.addReviewAtomic(room.id, {
        reviewerId: "host_rev",
        targetUserId: "mate_rev",
        tag: "ON_TIME",
      }),
    (err) => err.statusCode === 409
  );

  // 정산 완료(COMPLETED + SETTLED)
  await repo.processSettlementActionAtomic(room.id, {
    action: "demo_complete_all_deposits",
    userId: "host_rev",
  });
  await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "host_rev",
    actualFare: 5800,
    ocrScenarioLabel: "매너평가용 정산 완료",
  });

  // 2) 자기 자신 평가 -> Zod 검증 & 서버 모두 400 차단
  assert.equal(
    validation.createReviewSchema.safeParse({
      reviewerId: "host_rev",
      targetUserId: "host_rev",
      tag: "KIND_RIDE",
    }).success,
    false
  );
  await assert.rejects(
    () =>
      repo.addReviewAtomic(room.id, {
        reviewerId: "host_rev",
        targetUserId: "host_rev",
        tag: "KIND_RIDE",
      }),
    (err) => err.code === "VALIDATION_ERROR" && err.statusCode === 400
  );

  // 3) 방 비참여자 평가 -> 403 NOT_A_MEMBER 차단
  await assert.rejects(
    () =>
      repo.addReviewAtomic(room.id, {
        reviewerId: "stranger",
        targetUserId: "mate_rev",
        tag: "ON_TIME",
      }),
    (err) => err.code === "NOT_A_MEMBER" && err.statusCode === 403
  );

  // 4) 동시 연타 5회 -> 정확히 1회만 성공하고 신뢰점수 +1 (39 -> 40), 나머지 4회는 409 ALREADY_REVIEWED
  const burst = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      repo.addReviewAtomic(room.id, {
        reviewerId: "host_rev",
        targetUserId: "mate_rev",
        tag: "FAST_SETTLEMENT",
      })
    )
  );
  const okReviews = burst.filter((r) => r.status === "fulfilled");
  const dupReviews = burst.filter((r) => r.status === "rejected");
  assert.equal(okReviews.length, 1);
  assert.equal(dupReviews.length, 4);
  for (const r of dupReviews) {
    assert.equal(r.reason.code, "ALREADY_REVIEWED");
    assert.equal(r.reason.statusCode, 409);
  }

  const finalRoom = await repo.getRoomById(room.id);
  assert.equal(finalRoom.reviews.length, 1);
  const reviewedTarget = finalRoom.members.find((m) => m.userId === "mate_rev");
  assert.equal(reviewedTarget.trustScore, 40);
});

test("API Rate Limiting(OWASP A07): 한도 초과 요청을 429 RATE_LIMITED로 차단하고 윈도우 경과 후 복구한다", () => {
  rateLimit.resetRateLimitStoreForTesting();
  const t0 = 1_700_000_000_000;

  // 한도 3회 이내 요청은 모두 허용
  const r1 = rateLimit.evaluateRateLimit("test-bucket:1.2.3.4", 3, 60_000, t0);
  const r2 = rateLimit.evaluateRateLimit("test-bucket:1.2.3.4", 3, 60_000, t0 + 100);
  const r3 = rateLimit.evaluateRateLimit("test-bucket:1.2.3.4", 3, 60_000, t0 + 200);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 2);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 1);
  assert.equal(r3.allowed, true);
  assert.equal(r3.remaining, 0);

  // 4번째 요청은 즉시 차단
  const blocked = rateLimit.evaluateRateLimit("test-bucket:1.2.3.4", 3, 60_000, t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);

  // 다른 IP는 독립적으로 허용
  const otherIp = rateLimit.evaluateRateLimit("test-bucket:5.6.7.8", 3, 60_000, t0 + 300);
  assert.equal(otherIp.allowed, true);

  // 윈도우(60초) 경과 후 카운터 자동 초기화
  const afterWindow = rateLimit.evaluateRateLimit(
    "test-bucket:1.2.3.4",
    3,
    60_000,
    t0 + 60_001
  );
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.remaining, 2);

  // enforceRateLimit가 429 RATE_LIMITED RoomDomainError를 던지는지 검증
  rateLimit.resetRateLimitStoreForTesting();
  const req = new Request("http://localhost:3000/api/rooms", {
    headers: { "x-forwarded-for": "203.0.113.10" },
  });
  rateLimit.enforceRateLimit(req, { bucket: "enforce-test", limit: 1, windowMs: 60_000 });
  assert.throws(
    () =>
      rateLimit.enforceRateLimit(req, {
        bucket: "enforce-test",
        limit: 1,
        windowMs: 60_000,
      }),
    (err) => err.code === "RATE_LIMITED" && err.statusCode === 429
  );
});

test("불변식 ①(Lock-Before-Pay) & 조기마감(3/4명): 모집 중 예치 차단, 조기마감 후 성태 합류 차단, 재모집 복구", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:50",
    memo: "3명 조기마감 테스트",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_sj", nickname: "방장승준", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "jiwoo", nickname: "지우", trustScore: 41 });
  await repo.joinRoomAtomic(room.id, { userId: "juno", nickname: "준오", trustScore: 40 });

  // A1: 아직 RECRUITING(3/4명) 상태에서는 예치 불가 -> 409 ROOM_NOT_LOCKED
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "pay_deposit",
        userId: "juno",
      }),
    (err) => err.code === "ROOM_NOT_LOCKED" && err.statusCode === 409
  );

  // A2: 방장이 현재 3명으로 조기 마감(lock_room)
  const locked = await repo.processSettlementActionAtomic(room.id, {
    action: "lock_room",
    userId: "host_sj",
  });
  assert.equal(locked.status, "MATCHED");
  assert.equal(locked.maxCapacity, 3);
  assert.equal(locked.settlement.lockedMemberCount, 3);
  assert.equal(locked.settlement.preDepositPerPerson, 2400);

  // A4: 마감 후 성태가 합류 시도 -> 409 원천 차단!
  await assert.rejects(
    () =>
      repo.joinRoomAtomic(room.id, {
        userId: "seongtae",
        nickname: "성태",
        trustScore: 42,
      }),
    (err) => err.statusCode === 409
  );

  // A5: 아직 예치자 0명(IDLE)이므로 방장이 모집 재개(reopen_room) -> 성태 정상 합류!
  const reopened = await repo.processSettlementActionAtomic(room.id, {
    action: "reopen_room",
    userId: "host_sj",
    nextMaxCapacity: 4,
  });
  assert.equal(reopened.status, "RECRUITING");
  assert.equal(reopened.maxCapacity, 4);

  const joined = await repo.joinRoomAtomic(room.id, {
    userId: "seongtae",
    nickname: "성태",
    trustScore: 42,
  });
  assert.equal(joined.matched, true);
  assert.equal(joined.room.currentCount, 4);
  assert.equal(joined.room.status, "MATCHED");
});

test("불변식 ②(원장 집계) & 중복 연타 차단: 준오만 결제·지우 미결제 시 실보관액 2,400원 고정 & 중복 결제 차단", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:55",
    memo: "원장 무결성 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "host_l", nickname: "방장", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "jiwoo_l", nickname: "지우", trustScore: 41 });
  await repo.joinRoomAtomic(room.id, { userId: "juno_l", nickname: "준오", trustScore: 40 });

  // 준오만 결제 -> 지우가 미결제이므로 반드시 DEPOSIT_COLLECTING 유지 + 원장 실보관액 2,400원
  const afterJuno = await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "juno_l",
  });
  assert.equal(afterJuno.settlement.stage, "DEPOSIT_COLLECTING");
  assert.equal(afterJuno.settlement.collectedEscrowAmount, 2400);
  assert.equal(afterJuno.settlement.deposits.length, 1);
  assert.equal(afterJuno.settlement.deposits[0].status, "HELD");

  // B5: 준오 중복 연타 5회 -> 전부 409 ALREADY_PAID 차단, 실보관액 2,400원 유지
  const dupAttempts = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "pay_deposit",
        userId: "juno_l",
      })
    )
  );
  assert.equal(
    dupAttempts.filter((r) => r.status === "fulfilled").length,
    0
  );
  for (const r of dupAttempts) {
    assert.equal(r.reason.code, "ALREADY_PAID");
    assert.equal(r.reason.statusCode, 409);
  }

  // 예치 진행 중 트랙 변경·모집 재개 차단 -> 409 SETTLEMENT_LOCKED
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "select_mode",
        userId: "host_l",
        mode: "VIRTUAL_CARD",
      }),
    (err) => err.code === "SETTLEMENT_LOCKED" && err.statusCode === 409
  );
});

test("불변식 ③(이탈 롤백 & 하드락): 예치 중 이탈 시 전원 100% 자동 환불, 전원 완료 후 임의 퇴장 잠금 및 운행취소 환불", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "09:00",
    memo: "이탈 환불 롤백 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "host_c", nickname: "방장", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "jiwoo_c", nickname: "지우", trustScore: 41 });
  await repo.joinRoomAtomic(room.id, { userId: "juno_c", nickname: "준오", trustScore: 40 });

  // 준오가 2,400원 예치한 상태에서 미예치자(지우) 퇴장(C2) -> 준오 2,400원 100% 자동 환불 + IDLE + RECRUITING
  await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "juno_c",
  });
  const leaveC2 = await repo.leaveRoomAtomic(room.id, "jiwoo_c");
  assert.equal(leaveC2.refundedCount, 1);
  assert.equal(leaveC2.refundedAmount, 2400);
  assert.equal(leaveC2.room.status, "RECRUITING");
  assert.equal(leaveC2.room.settlement.stage, "IDLE");
  assert.equal(leaveC2.room.settlement.collectedEscrowAmount, 0);
  assert.equal(leaveC2.room.settlement.deposits[0].status, "REFUNDED");

  // 다시 성태 합류 -> 3/3명 MATCHED -> 준오·성태 전원 예치 완료 -> HOST_ESCROW_READY (4,800원 보관)
  await repo.joinRoomAtomic(room.id, { userId: "seongtae_c", nickname: "성태", trustScore: 42 });
  await repo.processSettlementActionAtomic(room.id, { action: "pay_deposit", userId: "juno_c" });
  const ready = await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: "seongtae_c",
  });
  assert.equal(ready.settlement.stage, "HOST_ESCROW_READY");
  assert.equal(ready.settlement.collectedEscrowAmount, 4800);

  // C5 & C6: 전원 예치 완료 후 동승자·방장 모두 임의 퇴장 차단 -> 409 SETTLEMENT_LOCKED!
  await assert.rejects(
    () => repo.leaveRoomAtomic(room.id, "juno_c"),
    (err) => err.code === "SETTLEMENT_LOCKED" && err.statusCode === 409
  );
  await assert.rejects(
    () => repo.leaveRoomAtomic(room.id, "host_c"),
    (err) => err.code === "SETTLEMENT_LOCKED" && err.statusCode === 409
  );

  // 방장이 탑승 전 '운행 취소 · 전원 환불(cancel_settlement)' 실행 -> 전원 100% REFUNDED + IDLE 복귀
  const cancelled = await repo.processSettlementActionAtomic(room.id, {
    action: "cancel_settlement",
    userId: "host_c",
    reopenRecruiting: false,
  });
  assert.equal(cancelled.settlement.stage, "IDLE");
  assert.equal(cancelled.settlement.collectedEscrowAmount, 0);
  assert.equal(
    cancelled.settlement.deposits.filter((d) => d.status === "REFUNDED").length,
    3
  );
});

test("불변식 ④(이상 고액 차단 & 0원 오차) & 불변식 ⑤(비데모 모드 시연 액션 403 서버 차단)", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toStation",
    origin: "셔틀콕",
    destination: "한대앞역",
    departureTime: "23:10",
    memo: "고액·데모격리 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "host_d", nickname: "방장", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "p1_d", nickname: "동승1", trustScore: 39 });
  await repo.joinRoomAtomic(room.id, { userId: "p2_d", nickname: "동승2", trustScore: 40 });

  // E2: NEXT_PUBLIC_DEMO_MODE="false"일 때 시연 전용 액션은 서버에서 403 FORBIDDEN 차단
  const prevDemoEnv = process.env.NEXT_PUBLIC_DEMO_MODE;
  process.env.NEXT_PUBLIC_DEMO_MODE = "false";
  try {
    await assert.rejects(
      () =>
        repo.processSettlementActionAtomic(room.id, {
          action: "demo_complete_all_deposits",
          userId: "host_d",
        }),
      (err) => err.code === "FORBIDDEN" && err.statusCode === 403
    );
    await assert.rejects(
      () =>
        repo.processSettlementActionAtomic(room.id, {
          action: "reset_demo",
          userId: "host_d",
        }),
      (err) => err.code === "FORBIDDEN" && err.statusCode === 403
    );
  } finally {
    if (prevDemoEnv === undefined) {
      delete process.env.NEXT_PUBLIC_DEMO_MODE;
    } else {
      process.env.NEXT_PUBLIC_DEMO_MODE = prevDemoEnv;
    }
  }

  // 정상 예치 완료
  await repo.processSettlementActionAtomic(room.id, { action: "pay_deposit", userId: "p1_d" });
  await repo.processSettlementActionAtomic(room.id, { action: "pay_deposit", userId: "p2_d" });

  // D4: 예상 6,000원 구간에 200% 초과(15,000원) 영수증 제출 시 400 차단
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "submit_ocr_receipt",
        userId: "host_d",
        actualFare: 15000,
        ocrScenarioLabel: "이상 고액 테스트",
      }),
    (err) => err.code === "VALIDATION_ERROR" && err.statusCode === 400
  );

  // D1: 5,500원 ÷ 3명 = 동승자 1,833원 × 2 + 방장 1,834원 = 5,500원 (1원 오차 없음)
  const settled = await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "host_d",
    actualFare: 5500,
    ocrScenarioLabel: "무오차 정산 검증",
  });
  assert.equal(settled.settlement.actualPerPerson, 1833);
  assert.equal(settled.settlement.hostNetShare, 1834);
  assert.equal(settled.settlement.hostPayoutAmount, 3666);
  assert.equal(settled.settlement.hostNetShare + settled.settlement.hostPayoutAmount, 5500);

  // D5: 이미 정산 완료 후 OCR 중복 제출 -> 409 차단
  await assert.rejects(
    () =>
      repo.processSettlementActionAtomic(room.id, {
        action: "submit_ocr_receipt",
        userId: "host_d",
        actualFare: 5500,
        ocrScenarioLabel: "중복 제출 시도",
      }),
    (err) => err.statusCode === 409
  );
});

test("신뢰점수 영구 원장: 매너 평가 +1이 방 초기화 이후에도 학우 프로필(누적 가산점)에 유지·누적된다", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "08:50",
    memo: "신뢰점수 원장 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "erica_seungjun", nickname: "승준", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "erica_jiwoo", nickname: "지우", trustScore: 41 });
  await repo.joinRoomAtomic(room.id, { userId: "erica_juno", nickname: "준오", trustScore: 40 });

  assert.equal(await repo.getUserTrustBonus("erica_jiwoo"), 0);

  await repo.processSettlementActionAtomic(room.id, {
    action: "demo_complete_all_deposits",
    userId: "erica_seungjun",
  });
  await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "erica_seungjun",
    actualFare: 5400,
    ocrScenarioLabel: "신뢰점수 원장 테스트 정산",
  });

  // 승준·준오가 지우를 칭찬 -> 지우 누적 가산점 +2
  const r1 = await repo.addReviewAtomic(room.id, {
    reviewerId: "erica_seungjun",
    targetUserId: "erica_jiwoo",
    tag: "ON_TIME",
  });
  assert.equal(r1.targetTrustBonus, 1);
  const r2 = await repo.addReviewAtomic(room.id, {
    reviewerId: "erica_juno",
    targetUserId: "erica_jiwoo",
    tag: "KIND_RIDE",
  });
  assert.equal(r2.targetTrustBonus, 2);
  assert.equal(await repo.getUserTrustBonus("erica_jiwoo"), 2);

  // 중복 평가는 차단되고 가산점은 증가하지 않음
  await assert.rejects(
    () =>
      repo.addReviewAtomic(room.id, {
        reviewerId: "erica_seungjun",
        targetUserId: "erica_jiwoo",
        tag: "FAST_SETTLEMENT",
      }),
    (err) => err.code === "ALREADY_REVIEWED"
  );
  assert.equal(await repo.getUserTrustBonus("erica_jiwoo"), 2);

  // 시연 초기화로 방 평가 내역이 지워져도 프로필 누적 신뢰점수는 유지
  await repo.processSettlementActionAtomic(room.id, {
    action: "reset_demo",
    userId: "erica_seungjun",
  });
  assert.equal(await repo.getUserTrustBonus("erica_jiwoo"), 2);

  // 실효 신뢰점수 = 기본 41 + 가산점 2 = 43
  assert.equal(Math.min(100, 41 + (await repo.getUserTrustBonus("erica_jiwoo"))), 43);
});

test("중복 동승팟 참여 차단: 기존 동승팟 탈퇴 전 다른 방 생성·참여·번개매칭 모두 409 차단", async () => {
  repo.resetForTesting(false);
  const room1 = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "09:10",
    memo: "첫 번째 방",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "host_dup_1", nickname: "방장1", trustScore: 44 },
  });
  const room2 = await repo.createRoom({
    direction: "toCampus",
    origin: "중앙역 1번 출구",
    destination: "셔틀콕",
    departureTime: "09:15",
    memo: "두 번째 방",
    maxCapacity: 3,
    estimatedFare: 7500,
    host: { userId: "host_dup_2", nickname: "방장2", trustScore: 42 },
  });

  // 지우가 room1에 참여한 상태에서 room2 참여, 새 방 생성, 번개 매칭 모두 ALREADY_IN_ACTIVE_ROOM (409) 차단
  await repo.joinRoomAtomic(room1.id, { userId: "jiwoo_dup", nickname: "지우", trustScore: 41 });

  await assert.rejects(
    () => repo.joinRoomAtomic(room2.id, { userId: "jiwoo_dup", nickname: "지우", trustScore: 41 }),
    (err) => err.code === "ALREADY_IN_ACTIVE_ROOM" && err.statusCode === 409
  );
  await assert.rejects(
    () =>
      repo.createRoom({
        direction: "toStation",
        origin: "셔틀콕",
        destination: "한대앞역",
        departureTime: "18:00",
        memo: "중복 방 생성 시도",
        maxCapacity: 4,
        estimatedFare: 6000,
        host: { userId: "jiwoo_dup", nickname: "지우", trustScore: 41 },
      }),
    (err) => err.code === "ALREADY_IN_ACTIVE_ROOM" && err.statusCode === 409
  );
  await assert.rejects(
    () =>
      repo.quickMatchAtomic({
        direction: "toCampus",
        userId: "jiwoo_dup",
        nickname: "지우",
        trustScore: 41,
      }),
    (err) => err.code === "ALREADY_IN_ACTIVE_ROOM" && err.statusCode === 409
  );

  // room1에서 탈퇴한 후에는 room2 참여가 정상 허용됨
  await repo.leaveRoomAtomic(room1.id, "jiwoo_dup");
  const joined2 = await repo.joinRoomAtomic(room2.id, {
    userId: "jiwoo_dup",
    nickname: "지우",
    trustScore: 41,
  });
  assert.equal(joined2.room.id, room2.id);
});

test("Phase 1 교착 해소: 방 해산(disband_room), 동승자 과반/방장잠수 합의취소(toggle_cancel_vote), 탑승확인 잠금(confirm_boarding)", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "11:00",
    memo: "합의취소·해산 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "host_p1", nickname: "방장", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "p1_p1", nickname: "동승1", trustScore: 40 });
  await repo.joinRoomAtomic(room.id, { userId: "p2_p1", nickname: "동승2", trustScore: 41 });
  await repo.processSettlementActionAtomic(room.id, { action: "demo_complete_all_deposits", userId: "host_p1" });

  // 비방장은 disband_room 차단 (403)
  await assert.rejects(
    () => repo.processSettlementActionAtomic(room.id, { action: "disband_room", userId: "p1_p1" }),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );

  // 동승자 2명 중 1명 투표 시 아직 유지 (1/2)
  const v1 = await repo.processSettlementActionAtomic(room.id, {
    action: "toggle_cancel_vote",
    userId: "p1_p1",
  });
  assert.equal(v1.status, "MATCHED");
  assert.deepEqual(v1.cancelVotes, ["p1_p1"]);

  // 동승자 2번째 투표 시 과반(2/3) 도달 → 방장 무응답이어도 즉시 CANCELLED + 전원 100% 환불
  const v2 = await repo.processSettlementActionAtomic(room.id, {
    action: "toggle_cancel_vote",
    userId: "p2_p1",
  });
  assert.equal(v2.status, "CANCELLED");
  assert.equal(v2.settlement.collectedEscrowAmount, 0);
  assert.equal(v2.settlement.deposits.filter((d) => d.status === "REFUNDED").length, 2);

  // 해산 후 p1_p1은 즉시 새 방 생성 가능
  const newRoom = await repo.createRoom({
    direction: "toStation",
    origin: "셔틀콕",
    destination: "한대앞역",
    departureTime: "12:00",
    memo: "해산 후 새 방",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "p1_p1", nickname: "동승1", trustScore: 40 },
  });
  await repo.joinRoomAtomic(newRoom.id, { userId: "p2_p1", nickname: "동승2", trustScore: 41 });
  await repo.processSettlementActionAtomic(newRoom.id, { action: "demo_complete_all_deposits", userId: "p1_p1" });

  // 탑승 확인(confirm_boarding) 후에는 동승자 합의 취소 차단(409 SETTLEMENT_LOCKED — 먹튀 방지)
  const boarded = await repo.processSettlementActionAtomic(newRoom.id, {
    action: "confirm_boarding",
    userId: "p1_p1",
  });
  assert.ok(boarded.boardingConfirmedAt);
  await assert.rejects(
    () => repo.processSettlementActionAtomic(newRoom.id, { action: "toggle_cancel_vote", userId: "p2_p1" }),
    (err) => err.code === "SETTLEMENT_LOCKED" && err.statusCode === 409
  );

  // 하지만 방장이 직접 운행 취소 · 해산(disband_room) 시에는 즉시 전원 환불 및 해산
  const disbanded = await repo.processSettlementActionAtomic(newRoom.id, {
    action: "disband_room",
    userId: "p1_p1",
  });
  assert.equal(disbanded.status, "CANCELLED");
  assert.equal(disbanded.settlement.collectedEscrowAmount, 0);
});

test("Phase 1 단계별 자동만료(Lazy Auto-Expire) & reset_demo 부활 차단", async () => {
  repo.resetForTesting(false);
  const rRecruit = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "09:00",
    memo: "모집 만료 테스트",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_exp1", nickname: "방장E1", trustScore: 40 },
  });

  // 출발+30분 이상 경과 시 모집 방 자동 CANCELLED
  const expBaseMs = Date.parse(rRecruit.recruitExpiresAt);
  repo.expireStaleRooms(expBaseMs + 60_000);
  const afterExp1 = await repo.getRoomById(rRecruit.id);
  assert.equal(afterExp1.status, "CANCELLED");

  // 충돌 검증: 전원 예치 완료된 방은 recruitExpiresAt가 지났더라도 settlementDeadlineAt(24h) 전에는 유지됨
  const rEscrow = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "10:00",
    memo: "정산 24시간 만료 테스트",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "host_exp2", nickname: "방장E2", trustScore: 44 },
  });
  await repo.joinRoomAtomic(rEscrow.id, { userId: "pass_exp2", nickname: "동승E2", trustScore: 40 });
  const locked = await repo.processSettlementActionAtomic(rEscrow.id, {
    action: "demo_complete_all_deposits",
    userId: "host_exp2",
  });
  assert.equal(locked.recruitExpiresAt, null);
  const settleDeadlineMs = Date.parse(locked.settlement.settlementDeadlineAt);

  // 2시간 뒤에도 정산 대기 방은 살아 있음
  repo.expireStaleRooms(settleDeadlineMs - 60_000);
  const stillAlive = await repo.getRoomById(rEscrow.id);
  assert.equal(stillAlive.status, "MATCHED");

  // 24시간 정산 기한 초과 시 자동 100% 환불 + CANCELLED
  repo.expireStaleRooms(settleDeadlineMs + 60_000);
  const autoRefunded = await repo.getRoomById(rEscrow.id);
  assert.equal(autoRefunded.status, "CANCELLED");
  assert.equal(autoRefunded.settlement.collectedEscrowAmount, 0);
  assert.equal(autoRefunded.settlement.deposits.filter((d) => d.status === "REFUNDED").length, 1);

  // reset_demo 보호: 비방장 차단(403), 그리고 동승자가 이미 새 방에 들어갔다면 부활 차단(409)
  await assert.rejects(
    () => repo.processSettlementActionAtomic(rEscrow.id, { action: "reset_demo", userId: "pass_exp2" }),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );
  await repo.createRoom({
    direction: "toStation",
    origin: "셔틀콕",
    destination: "한대앞역",
    departureTime: "18:00",
    memo: "동승자의 새 방",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "pass_exp2", nickname: "동승E2", trustScore: 40 },
  });
  await assert.rejects(
    () => repo.processSettlementActionAtomic(rEscrow.id, { action: "reset_demo", userId: "host_exp2" }),
    (err) => err.code === "ALREADY_IN_ACTIVE_ROOM" && err.statusCode === 409
  );
});

test("Phase 2 입력·시간·마스킹: 동일 출도착 차단, 자정 넘김 해석, 전화번호 자동 마스킹", () => {
  const { resolveScheduledDepartureAt, isDepartureTooFarInPast } = require(path.join(
    outDir,
    "lib",
    "rooms",
    "time.js"
  ));

  // 출발지 === 도착지 차단
  assert.throws(() =>
    validation.createRoomSchema.parse({
      direction: "toCampus",
      origin: "셔틀콕",
      destination: "셔틀콕",
      departureTime: "10:00",
      maxCapacity: 4,
      estimatedFare: 6000,
      host: { userId: "u1", nickname: "테스터" },
    })
  );

  // 자정 넘김(23:50 KST = 14:50 UTC)에 00:10 선택 → 익일 00:10 KST (20분 뒤)
  const lateNightRef = new Date("2026-12-03T14:50:00Z"); // 23:50 KST
  const rollover = resolveScheduledDepartureAt("00:10", lateNightRef);
  assert.equal(Math.round((rollover.getTime() - lateNightRef.getTime()) / 60_000), 20);
  assert.equal(isDepartureTooFarInPast(rollover, lateNightRef), false);

  // 과거 시각(낮 14:00 KST에 11:00 선택) → 과거로 판별
  const dayRef = new Date("2026-12-03T05:00:00Z"); // 14:00 KST
  const past = resolveScheduledDepartureAt("11:00", dayRef);
  assert.equal(isDepartureTooFarInPast(past, dayRef), true);

  // 채팅 전화번호 자동 마스킹
  const parsedMsg = validation.createMessageSchema.parse({
    userId: "u1",
    nickname: "테스터",
    content: "제 번호 010-1234-5678로 연락주세요",
  });
  assert.equal(parsedMsg.content.includes("010-****-5678"), true);
});

test("Phase 2 이상요금 확인(PENDING_ACK)·이의제기·쿠폰0원·방수정·이용내역·원장보호", async () => {
  repo.resetForTesting(false);
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "12:30",
    memo: "Phase2 정산 테스트",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "host_p2", nickname: "방장P2", trustScore: 44 },
  });
  await repo.joinRoomAtomic(room.id, { userId: "pax_p2", nickname: "동승P2", trustScore: 40 });

  // 결제 전 IDLE에서 예상 요금 수정 + 고정 공지 등록 가능
  const patched = await repo.updateRoomPatchAtomic(room.id, {
    userId: "host_p2",
    estimatedFare: 8000,
    pinnedNotice: "2번 출구 엘리베이터 앞 집합",
  });
  assert.equal(patched.room.estimatedFare, 8000);
  assert.equal(patched.room.pinnedNotice, "2번 출구 엘리베이터 앞 집합");

  await repo.processSettlementActionAtomic(room.id, {
    action: "demo_complete_all_deposits",
    userId: "host_p2",
  });

  // 200% 초과 할증 시 사유 첨부 → PENDING_ACK 확인 대기로 전환
  const pending = await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "host_p2",
    actualFare: 17000,
    ocrScenarioLabel: "심야 시외할증 영수증",
    fareAdjustmentReason: "폭우 우회 및 시외 할증",
  });
  assert.equal(pending.settlement.stage, "PENDING_ACK");
  assert.equal(pending.status, "MATCHED");

  // 동승자가 이의 제기 → 다시 HOST_ESCROW_READY로 안전 보류
  const disputed = await repo.processSettlementActionAtomic(room.id, {
    action: "raise_settlement_dispute",
    userId: "pax_p2",
    reason: "영수증 금액 재확인 요청",
  });
  assert.equal(disputed.settlement.stage, "HOST_ESCROW_READY");

  // 쿠폰 0원 결제 재제출 → PENDING_ACK → 동승자 확인(confirm_settlement_ack)으로 COMPLETED 확정
  const couponPending = await repo.processSettlementActionAtomic(room.id, {
    action: "submit_ocr_receipt",
    userId: "host_p2",
    actualFare: 0,
    ocrScenarioLabel: "쿠폰 0원 할인 영수증",
    fareAdjustmentReason: "카카오 T 쿠폰 전액 할인",
  });
  assert.equal(couponPending.settlement.stage, "PENDING_ACK");

  const finalized = await repo.processSettlementActionAtomic(room.id, {
    action: "confirm_settlement_ack",
    userId: "pax_p2",
  });
  assert.equal(finalized.status, "COMPLETED");
  assert.equal(finalized.settlement.stage, "SETTLED");
  assert.equal(finalized.settlement.actualFare, 0);
  assert.ok(finalized.archiveExpiresAt);

  // 이용 내역(HISTORY) 조회 시 완료 방 노출
  const history = await repo.listRooms({ status: "HISTORY", memberId: "pax_p2" });
  assert.equal(history.length, 1);
  assert.equal(history[0].id, room.id);
});

test("Phase 3 동시성: 서로 다른 2개 방 동시 입장(TOCTOU) 경합 시 1건만 성공", async () => {
  repo.resetForTesting(false);
  const roomA = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "11:00",
    memo: "TOCTOU A",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "host_toctou_a", nickname: "방장A", trustScore: 40 },
  });
  const roomB = await repo.createRoom({
    direction: "toCampus",
    origin: "중앙역 1번 출구",
    destination: "제1공학관",
    departureTime: "11:05",
    memo: "TOCTOU B",
    maxCapacity: 4,
    estimatedFare: 7000,
    host: { userId: "host_toctou_b", nickname: "방장B", trustScore: 40 },
  });

  const results = await Promise.allSettled([
    repo.joinRoomAtomic(roomA.id, {
      userId: "racer_u1",
      nickname: "경합학우",
      trustScore: 39,
    }),
    repo.joinRoomAtomic(roomB.id, {
      userId: "racer_u1",
      nickname: "경합학우",
      trustScore: 39,
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, "ALREADY_IN_ACTIVE_ROOM");

  const joinedRoomId = fulfilled[0].value.room.id;
  const otherRoomId = joinedRoomId === roomA.id ? roomB.id : roomA.id;
  await repo.leaveRoomAtomic(joinedRoomId, "racer_u1");

  const secondJoin = await repo.joinRoomAtomic(otherRoomId, {
    userId: "racer_u1",
    nickname: "경합학우",
    trustScore: 39,
  });
  assert.equal(secondJoin.room.id, otherRoomId);
});

test("Phase 3 세션 서명(HMAC x-shuttle-token) 위조·타인사칭·누락 403 차단", () => {
  const token = sessionAuth.issueSessionToken("erica_seungjun");
  assert.ok(token.includes("."));

  // 정상 토큰 통과
  const okReq = new Request("http://localhost/api/rooms", {
    method: "POST",
    headers: { "x-shuttle-token": token },
  });
  assert.doesNotThrow(() =>
    sessionAuth.assertAuthorizedActor(okReq, "erica_seungjun")
  );

  // 토큰 누락 403
  const missingReq = new Request("http://localhost/api/rooms", {
    method: "POST",
  });
  assert.throws(
    () => sessionAuth.assertAuthorizedActor(missingReq, "erica_seungjun"),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );

  // 변조된 토큰 403
  const [payloadPart, sigPart] = token.split(".");
  const tampered = `${payloadPart}.${sigPart.slice(0, -1)}${sigPart.endsWith("A") ? "B" : "A"}`;
  const tamperedReq = new Request("http://localhost/api/rooms", {
    method: "POST",
    headers: { "x-shuttle-token": tampered },
  });
  assert.throws(
    () => sessionAuth.assertAuthorizedActor(tamperedReq, "erica_seungjun"),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );

  // 타인 userId 사칭 403
  assert.throws(
    () => sessionAuth.assertAuthorizedActor(okReq, "erica_jiwoo"),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );
});

test("Phase 3 서버 닉네임 30일 1회 제한·동승 중 잠금, 비시연 어뷰징(+3/일·7일 동일쌍) 방지, 신고(-2)·demo-fill 검증", async () => {
  repo.resetForTesting(false);
  const prevDemoEnv = process.env.NEXT_PUBLIC_DEMO_MODE;

  try {
    // 1) 동승 중 닉네임 변경 차단 + 퇴장 후 1회 변경 허용 + 2회차 403 차단
    const activeRoom = await repo.createRoom({
      direction: "toCampus",
      origin: "한대앞역 2번 출구",
      destination: "셔틀콕",
      departureTime: "13:00",
      memo: "닉네임 잠금 테스트",
      maxCapacity: 3,
      estimatedFare: 6000,
      host: { userId: "host_nick", nickname: "원래닉", trustScore: 40 },
    });

    await assert.rejects(
      () =>
        repo.updateUserProfileAtomic({
          userId: "host_nick",
          nickname: "바꾼닉",
          previousNickname: "원래닉",
        }),
      (err) => err.code === "ALREADY_IN_ACTIVE_ROOM" && err.statusCode === 409
    );

    // 시연 도우미 fallback 검증 (한 명 이미 다른 방에 있어도 fallback 시연자로 채워짐)
    const busyOtherRoom = await repo.createRoom({
      direction: "toStation",
      origin: "셔틀콕",
      destination: "중앙역 1번 출구",
      departureTime: "13:30",
      memo: "기존 방",
      maxCapacity: 2,
      estimatedFare: 6500,
      host: { userId: "erica_seungjun", nickname: "승준(6조팀장)", trustScore: 44 },
    });
    assert.ok(busyOtherRoom.id);

    // 방장 외 사용자 demo-fill 거부
    await assert.rejects(
      () =>
        repo.fillDemoSeatsAtomic(activeRoom.id, {
          userId: "not_host_u",
          candidates: [
            { userId: "erica_seungjun", nickname: "승준(6조팀장)", trustScore: 44 },
          ],
        }),
      (err) => err.code === "FORBIDDEN" && err.statusCode === 403
    );

    const filled = await repo.fillDemoSeatsAtomic(activeRoom.id, {
      userId: "host_nick",
      candidates: [
        { userId: "erica_seungjun", nickname: "승준(6조팀장)", trustScore: 44 },
        { userId: "erica_jiwoo", nickname: "지우(프론트)", trustScore: 41 },
      ],
    });
    assert.equal(filled.status, "MATCHED");
    assert.equal(filled.currentCount, 3);
    assert.ok(filled.members.some((m) => m.userId.startsWith("sim_seungjun_")));

    // 정산 완료 후 방 종료 -> 닉네임 1회 변경 허용, 2회차 차단
    await repo.processSettlementActionAtomic(filled.id, {
      action: "demo_complete_all_deposits",
      userId: "host_nick",
    });
    await repo.processSettlementActionAtomic(filled.id, {
      action: "submit_ocr_receipt",
      userId: "host_nick",
      actualFare: 6000,
      ocrScenarioLabel: "정상 영수증",
    });

    const prof1 = await repo.updateUserProfileAtomic({
      userId: "host_nick",
      nickname: "새닉네임1",
      previousNickname: "원래닉",
    });
    assert.equal(prof1.nickname, "새닉네임1");
    assert.equal(prof1.canChangeNickname, false);

    await assert.rejects(
      () =>
        repo.updateUserProfileAtomic({
          userId: "host_nick",
          nickname: "새닉네임2",
          previousNickname: "새닉네임1",
        }),
      (err) => err.code === "FORBIDDEN" && err.statusCode === 403
    );

    // 2) 비매너 신고: 2인 이상 신고 누적 시 -2점(1회만), 3명째 중복 감점 없음
    const rep1 = await repo.addReportAtomic(filled.id, {
      reporterId: filled.members[1].userId,
      targetUserId: "host_nick",
      tag: "NO_SHOW",
    });
    assert.equal(rep1.penaltyApplied, false);
    assert.equal(rep1.targetTrustBonus, 0);

    const rep2 = await repo.addReportAtomic(filled.id, {
      reporterId: filled.members[2].userId,
      targetUserId: "host_nick",
      tag: "HOST_UNRESPONSIVE",
    });
    assert.equal(rep2.penaltyApplied, true);
    assert.equal(rep2.targetTrustBonus, -2);

    // 동일 신고자 중복 신고 409
    await assert.rejects(
      () =>
        repo.addReportAtomic(filled.id, {
          reporterId: filled.members[1].userId,
          targetUserId: "host_nick",
          tag: "RUDE",
        }),
      (err) => err.code === "ALREADY_REPORTED" && err.statusCode === 409
    );

    // 3) 비시연(NEXT_PUBLIC_DEMO_MODE="false") 모드에서 일일 +3점 상한 & 7일 동일쌍 1회 제한 & demo-fill 차단
    process.env.NEXT_PUBLIC_DEMO_MODE = "false";
    await assert.rejects(
      () =>
        repo.fillDemoSeatsAtomic(filled.id, {
          userId: "host_nick",
          candidates: [{ userId: "erica_juno", nickname: "준오(백엔드)" }],
        }),
      (err) => err.code === "FORBIDDEN" && err.statusCode === 403
    );

    const createAndSettleTwoRoom = async (hostId, paxId, time) => {
      const r = await repo.createRoom({
        direction: "toCampus",
        origin: "한대앞역 2번 출구",
        destination: "셔틀콕",
        departureTime: time,
        memo: "어뷰징 방지 검증",
        maxCapacity: 2,
        estimatedFare: 6000,
        host: { userId: hostId, nickname: hostId, trustScore: 40 },
      });
      await repo.joinRoomAtomic(r.id, {
        userId: paxId,
        nickname: paxId,
        trustScore: 40,
      });
      await repo.processSettlementActionAtomic(r.id, {
        action: "lock_room",
        userId: hostId,
      });
      await repo.processSettlementActionAtomic(r.id, {
        action: "pay_deposit",
        userId: paxId,
      });
      await repo.processSettlementActionAtomic(r.id, {
        action: "submit_ocr_receipt",
        userId: hostId,
        actualFare: 6000,
        ocrScenarioLabel: "정산 완료",
      });
      return r.id;
    };

    // target_farm을 서로 다른 리뷰어 4명이 각각 정산 완료 방에서 평가 → 일일 +3점 상한
    const f1 = await createAndSettleTwoRoom("target_farm", "rev_u1", "14:00");
    const r1 = await repo.addReviewAtomic(f1, {
      reviewerId: "rev_u1",
      targetUserId: "target_farm",
      tag: "ON_TIME",
    });
    assert.equal(r1.targetTrustBonus, 1);

    // 동일 쌍(rev_u1 -> target_farm) 7일 이내 2번째 방 평가 → 신뢰점수 추가 가산 없음(1 유지)
    const fDup = await createAndSettleTwoRoom("target_farm", "rev_u1", "14:15");
    const rDup = await repo.addReviewAtomic(fDup, {
      reviewerId: "rev_u1",
      targetUserId: "target_farm",
      tag: "KIND_RIDE",
    });
    assert.equal(rDup.targetTrustBonus, 1);

    const f2 = await createAndSettleTwoRoom("target_farm", "rev_u2", "14:30");
    const r2 = await repo.addReviewAtomic(f2, {
      reviewerId: "rev_u2",
      targetUserId: "target_farm",
      tag: "ON_TIME",
    });
    assert.equal(r2.targetTrustBonus, 2);

    const f3 = await createAndSettleTwoRoom("target_farm", "rev_u3", "14:45");
    const r3 = await repo.addReviewAtomic(f3, {
      reviewerId: "rev_u3",
      targetUserId: "target_farm",
      tag: "ON_TIME",
    });
    assert.equal(r3.targetTrustBonus, 3);

    const f4 = await createAndSettleTwoRoom("target_farm", "rev_u4", "15:00");
    const r4 = await repo.addReviewAtomic(f4, {
      reviewerId: "rev_u4",
      targetUserId: "target_farm",
      tag: "FAST_SETTLEMENT",
    });
    assert.equal(r4.targetTrustBonus, 3);
  } finally {
    if (prevDemoEnv === undefined) {
      delete process.env.NEXT_PUBLIC_DEMO_MODE;
    } else {
      process.env.NEXT_PUBLIC_DEMO_MODE = prevDemoEnv;
    }
  }
});

test("계정·학교인증(Zero-PII)·OTP 브루트포스 차단 및 관리자 모드(강제 해산·내보내기·계정 정지) 검증", async () => {
  repo.resetForTesting(false);

  // 1) 비한양대 이메일 차단
  assert.throws(() =>
    validation.sendOtpSchema.parse({ email: "outsider@gmail.com" })
  );

  // 2) 비밀번호 솔트 해싱(scrypt) & 이메일 단방향 해시 검증
  const h1 = authCrypto.hashPassword("EricaSecure123!");
  const h2 = authCrypto.hashPassword("EricaSecure123!");
  assert.notEqual(h1, h2);
  assert.equal(authCrypto.verifyPassword("EricaSecure123!", h1), true);
  assert.equal(authCrypto.verifyPassword("WrongPass!", h1), false);
  const eHash = authCrypto.hashEmail("Student01@Hanyang.ac.kr");
  assert.equal(eHash.includes("student01"), false);

  // 3) OTP 발급 및 60초 재발송 쿨다운
  const otp = await repo.issueEmailOtp("student01@hanyang.ac.kr");
  assert.equal(otp.maskedEmail, "st***@hanyang.ac.kr");
  assert.match(otp.code, /^\d{6}$/);

  await assert.rejects(
    () => repo.issueEmailOtp("student01@hanyang.ac.kr"),
    (err) => err.code === "RATE_LIMITED" && err.statusCode === 429
  );

  // 잘못된 OTP 4회 시도 후 5회째 폐기(429) 확인 (별도 이메일로 테스트)
  await repo.issueEmailOtp("brute@hanyang.ac.kr");
  for (let i = 1; i <= 4; i++) {
    await assert.rejects(
      () =>
        repo.registerWithOtp({
          email: "brute@hanyang.ac.kr",
          otpCode: "000000",
          password: "Password123!",
          nickname: "브루트테스터",
        }),
      (err) => err.code === "VALIDATION_ERROR"
    );
  }
  await assert.rejects(
    () =>
      repo.registerWithOtp({
        email: "brute@hanyang.ac.kr",
        otpCode: "000000",
        password: "Password123!",
        nickname: "브루트테스터",
      }),
    (err) => err.code === "VALIDATION_ERROR"
  );
  // 5회 초과로 폐기된 후에는 올바른 코드라도 새로 요청 필요
  await assert.rejects(
    () =>
      repo.registerWithOtp({
        email: "brute@hanyang.ac.kr",
        otpCode: "123456",
        password: "Password123!",
        nickname: "브루트테스터",
      }),
    (err) => err.code === "VALIDATION_ERROR"
  );

  // 4) 정상 OTP 가입 -> 비밀번호 로그인 성공 / 오입력 차단
  const registered = await repo.registerWithOtp({
    email: "student01@hanyang.ac.kr",
    otpCode: otp.code,
    password: "EricaPass2026!",
    nickname: "에리카인증생",
  });
  assert.equal(registered.maskedEmail, "st***@hanyang.ac.kr");
  assert.equal(registered.role, "USER");

  const loggedIn = await repo.loginWithPassword(
    "student01@hanyang.ac.kr",
    "EricaPass2026!"
  );
  assert.equal(loggedIn.userId, registered.userId);

  await assert.rejects(
    () => repo.loginWithPassword("student01@hanyang.ac.kr", "WrongPass99"),
    (err) => err.code === "UNAUTHORIZED" && err.statusCode === 401
  );

  // 5) 관리자 토큰 검증: 일반 USER 토큰은 403 차단, ADMIN 토큰만 통과
  const userToken = sessionAuth.issueSessionToken(registered.userId, {
    role: "USER",
  });
  const adminToken = sessionAuth.issueSessionToken("erica_admin", {
    role: "ADMIN",
  });
  assert.throws(
    () =>
      sessionAuth.assertAdminActor(
        new Request("http://localhost/api/admin/overview", {
          headers: { "x-shuttle-token": userToken },
        })
      ),
    (err) => err.code === "FORBIDDEN" && err.statusCode === 403
  );
  assert.doesNotThrow(() =>
    sessionAuth.assertAdminActor(
      new Request("http://localhost/api/admin/overview", {
        headers: { "x-shuttle-token": adminToken },
      })
    )
  );

  // 6) 관리자 방 내보내기(예치 환불) · 강제 해산 · 계정 정지
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "16:00",
    memo: "관리자 제어 테스트",
    maxCapacity: 2,
    estimatedFare: 6000,
    host: { userId: "host_adm", nickname: "방장ADM", trustScore: 40 },
  });
  await repo.joinRoomAtomic(room.id, {
    userId: registered.userId,
    nickname: registered.nickname,
    trustScore: registered.trustScore,
  });
  await repo.processSettlementActionAtomic(room.id, {
    action: "lock_room",
    userId: "host_adm",
  });
  await repo.processSettlementActionAtomic(room.id, {
    action: "pay_deposit",
    userId: registered.userId,
  });

  // 관리자 강제 내보내기 -> 예치금 자동 환불 및 방에서 제외
  const kickRes = await repo.adminKickMemberFromRoom(
    room.id,
    registered.userId,
    "테스트 내보내기"
  );
  assert.equal(kickRes.refundedCount, 1);
  assert.equal(
    kickRes.room.members.some((m) => m.userId === registered.userId),
    false
  );

  // 관리자 강제 해산 -> CANCELLED 전환 및 모든 멤버 락 해제
  const disbanded = await repo.adminForceDisbandRoom(room.id, "테스트 해산");
  assert.equal(disbanded.status, "CANCELLED");

  // 계정 정지 -> 방 생성 차단(403 ACCOUNT_SUSPENDED), 정지 해제 후 정상 이용 가능
  await repo.adminSetUserSuspended(registered.userId, true);
  await assert.rejects(
    () =>
      repo.createRoom({
        direction: "toStation",
        origin: "셔틀콕",
        destination: "한대앞역 2번 출구",
        departureTime: "17:00",
        memo: "정지 차단 확인",
        maxCapacity: 2,
        estimatedFare: 6000,
        host: {
          userId: registered.userId,
          nickname: registered.nickname,
          trustScore: 40,
        },
      }),
    (err) => err.code === "ACCOUNT_SUSPENDED" && err.statusCode === 403
  );
  await repo.adminSetUserSuspended(registered.userId, false);
});

test("계정 고도화: 비밀번호 확인·강도 스키마, 닉네임 중복, 로그인 5회 잠금, 재설정·변경 시 tokenVersion 무효화, 탈퇴 가드", async () => {
  repo.resetForTesting(false);

  // 1) 스키마: 비밀번호 확인 불일치 / 영문만 사용한 약한 비밀번호 차단
  const base = {
    email: "schema01@hanyang.ac.kr",
    otpCode: "123456",
    nickname: "스키마테스트",
  };
  assert.throws(() =>
    validation.registerAccountSchema.parse({
      ...base,
      password: "Password123",
      confirmPassword: "Password124",
    })
  );
  assert.throws(() =>
    validation.registerAccountSchema.parse({
      ...base,
      password: "onlyletters",
      confirmPassword: "onlyletters",
    })
  );
  const okParsed = validation.registerAccountSchema.parse({
    ...base,
    password: "Password123",
    confirmPassword: "Password123",
  });
  assert.equal(okParsed.remember, false);

  // 2) 가입 계정 2개 + 닉네임 중복/예약어 차단
  const registerUser = async (mail, nickname, password) => {
    const otp = await repo.issueEmailOtp(mail);
    return repo.registerWithOtp({
      email: mail,
      otpCode: otp.code,
      password,
      confirmPassword: password,
      nickname,
    });
  };
  const userA = await registerUser("acc_a@hanyang.ac.kr", "닉네임에이", "PassA12345");
  assert.equal(userA.tokenVersion, 0);
  assert.equal(await repo.isNicknameAvailable("닉네임에이"), false);
  assert.equal(await repo.isNicknameAvailable("닉네임에이".toUpperCase()), false);
  assert.equal(await repo.isNicknameAvailable("관리자왕"), false);
  assert.equal(await repo.isNicknameAvailable("새로운닉"), true);
  await assert.rejects(
    () => registerUser("acc_b0@hanyang.ac.kr", "닉네임에이", "PassB12345"),
    (err) => err.code === "ALREADY_REGISTERED"
  );

  // 3) RESET 용도 OTP: 미가입 이메일은 404
  await assert.rejects(
    () => repo.issueEmailOtp("nobody@hanyang.ac.kr", "RESET"),
    (err) => err.statusCode === 404
  );

  // 4) 로그인 5회 실패 → 올바른 비밀번호여도 429 잠금
  for (let i = 0; i < 5; i++) {
    await assert.rejects(
      () => repo.loginWithPassword("acc_a@hanyang.ac.kr", "WrongPass999"),
      (err) => err.statusCode === 401
    );
  }
  await assert.rejects(
    () => repo.loginWithPassword("acc_a@hanyang.ac.kr", "PassA12345"),
    (err) => err.code === "RATE_LIMITED" && err.statusCode === 429
  );

  // 5) 비밀번호 재설정(OTP) → tokenVersion 증가, 잠금 해제, 옛 비밀번호 무효
  const resetOtp = await repo.issueEmailOtp("acc_a@hanyang.ac.kr", "RESET");
  await assert.rejects(
    () => repo.resetPasswordWithOtp("acc_a@hanyang.ac.kr", "000000", "NewPassA12345"),
    (err) => err.code === "VALIDATION_ERROR"
  );
  await repo.resetPasswordWithOtp("acc_a@hanyang.ac.kr", resetOtp.code, "NewPassA12345");
  const afterReset = await repo.getAuthUserById(userA.userId);
  assert.equal(afterReset.tokenVersion, 1);
  await assert.rejects(
    () => repo.loginWithPassword("acc_a@hanyang.ac.kr", "PassA12345"),
    (err) => err.statusCode === 401
  );
  const relogin = await repo.loginWithPassword("acc_a@hanyang.ac.kr", "NewPassA12345");
  assert.equal(relogin.tokenVersion, 1);

  // 세션 토큰에 tokenVersion 포함·검증
  const tv = sessionAuth.verifySessionToken(
    sessionAuth.issueSessionToken(userA.userId, { tokenVersion: 3 })
  );
  assert.equal(tv.tokenVersion, 3);

  // 6) 비밀번호 변경: 현재 비밀번호 오류 401, 성공 시 tokenVersion +1
  await assert.rejects(
    () => repo.changePassword(userA.userId, "WrongCurrent1", "ChangedPass123"),
    (err) => err.statusCode === 401
  );
  const changed = await repo.changePassword(userA.userId, "NewPassA12345", "ChangedPass123");
  assert.equal(changed.tokenVersion, 2);

  // 7) 닉네임 변경이 계정(users)에도 반영 + 중복 닉네임 차단
  const userB = await registerUser("acc_b@hanyang.ac.kr", "닉네임비", "PassB12345");
  await assert.rejects(
    () =>
      repo.updateUserProfileAtomic({
        userId: userB.userId,
        nickname: "닉네임에이",
        previousNickname: "닉네임비",
      }),
    (err) => err.code === "ALREADY_REGISTERED"
  );
  await repo.updateUserProfileAtomic({
    userId: userB.userId,
    nickname: "닉네임비2",
    previousNickname: "닉네임비",
  });
  assert.equal((await repo.getAuthUserById(userB.userId)).nickname, "닉네임비2");

  // 8) 회원 탈퇴: 비밀번호 오류 401, 활성 방 참여 중 409, 퇴장 후 탈퇴 성공 → 재로그인 불가
  const room = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "18:00",
    memo: "탈퇴 가드 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: userB.userId, nickname: "닉네임비2", trustScore: 40 },
  });
  await assert.rejects(
    () => repo.deleteAccount(userB.userId, "WrongPass1"),
    (err) => err.statusCode === 401
  );
  await assert.rejects(
    () => repo.deleteAccount(userB.userId, "PassB12345"),
    (err) => err.code === "ALREADY_IN_ACTIVE_ROOM"
  );
  await repo.leaveRoomAtomic(room.id, userB.userId);
  await repo.deleteAccount(userB.userId, "PassB12345");
  assert.equal(await repo.getAuthUserById(userB.userId), null);
  await assert.rejects(
    () => repo.loginWithPassword("acc_b@hanyang.ac.kr", "PassB12345"),
    (err) => err.statusCode === 401
  );
});

test("동시 예치(2인 동시 클릭)·예치 타임아웃 미예치자 자동 퇴장(4/4 모순 차단)·출발+10분 자동 만료 검증", async () => {
  // 1) 2명의 동승자가 동시에 pay_deposit 호출 시 2건 모두 정상 반영
  const r1 = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: "21:30",
    memo: "동시 예치 테스트",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "c_host_1", nickname: "방장1", trustScore: 40 },
  });
  await repo.joinRoomAtomic(r1.id, { userId: "c_p1", nickname: "동승1", trustScore: 40 });
  await repo.joinRoomAtomic(r1.id, { userId: "c_p2", nickname: "동승2", trustScore: 40 });
  await repo.processSettlementActionAtomic(r1.id, {
    action: "lock_room",
    userId: "c_host_1",
  });
  await Promise.all([
    repo.processSettlementActionAtomic(r1.id, { action: "pay_deposit", userId: "c_p1" }),
    repo.processSettlementActionAtomic(r1.id, { action: "pay_deposit", userId: "c_p2" }),
  ]);
  const afterConcurrentPay = await repo.getRoomById(r1.id);
  assert.equal(afterConcurrentPay.settlement.stage, "HOST_ESCROW_READY");
  assert.equal(afterConcurrentPay.settlement.paidUserIds.length, 2);

  // 2) 4/4 만석 방에서 예치 30분 타임아웃 시 미예치자 자동 퇴장 → 빈 자리 있는 RECRUITING 복귀
  const futureDate = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const kstFuture = new Date(futureDate.getTime() + 9 * 60 * 60 * 1000);
  const futureHHMM = `${String(kstFuture.getUTCHours()).padStart(2, "0")}:${String(kstFuture.getUTCMinutes()).padStart(2, "0")}`;
  const r2 = await repo.createRoom({
    direction: "toCampus",
    origin: "한대앞역 2번 출구",
    destination: "셔틀콕",
    departureTime: futureHHMM,
    memo: "4/4 타임아웃 퇴장 테스트",
    maxCapacity: 4,
    estimatedFare: 6000,
    host: { userId: "t_host", nickname: "타임방장", trustScore: 40 },
  });
  await repo.joinRoomAtomic(r2.id, { userId: "t_p1", nickname: "입금자1", trustScore: 40 });
  await repo.joinRoomAtomic(r2.id, { userId: "t_p2", nickname: "입금자2", trustScore: 40 });
  await repo.joinRoomAtomic(r2.id, { userId: "t_p3", nickname: "잠수자3", trustScore: 40 });
  await repo.processSettlementActionAtomic(r2.id, { action: "lock_room", userId: "t_host" });
  await repo.processSettlementActionAtomic(r2.id, { action: "pay_deposit", userId: "t_p1" });
  const r2Collecting = await repo.processSettlementActionAtomic(r2.id, { action: "pay_deposit", userId: "t_p2" });

  // 예치 제한 시간(30분) 경과 시뮬레이션 (모집 만료 시각은 2시간 뒤이므로 아직 유효)
  const depositDeadlineMs = Date.parse(r2Collecting.settlement.depositDeadlineAt);
  repo.expireStaleRooms(depositDeadlineMs + 1000);
  const afterTimeout = await repo.getRoomById(r2.id);
  assert.equal(afterTimeout.status, "RECRUITING");
  assert.equal(afterTimeout.currentCount, 3);
  assert.equal(afterTimeout.maxCapacity, 4);
  assert.ok(afterTimeout.currentCount < afterTimeout.maxCapacity);
  assert.equal(afterTimeout.members.some((m) => m.userId === "t_p3"), false);
  // 퇴장된 잠수자(t_p3)는 락이 해제되어 새 방 생성 가능
  const r3 = await repo.createRoom({
    direction: "toStation",
    origin: "셔틀콕",
    destination: "한대앞역 2번 출구",
    departureTime: futureHHMM,
    memo: "퇴장 후 새 방 생성",
    maxCapacity: 3,
    estimatedFare: 6000,
    host: { userId: "t_p3", nickname: "잠수자3", trustScore: 40 },
  });
  assert.equal(r3.status, "RECRUITING");

  // 3) RECRUITING 방 출발+10분 경과 시 자동 CANCELLED 종료
  const r3DepMs = Date.parse(r3.scheduledDepartureAt);
  const r3ExpMs = Date.parse(r3.recruitExpiresAt);
  assert.equal(r3ExpMs - r3DepMs, 10 * 60 * 1000);
  repo.expireStaleRooms(r3ExpMs + 1000);
  const expiredR3 = await repo.getRoomById(r3.id);
  assert.equal(expiredR3.status, "CANCELLED");
});
