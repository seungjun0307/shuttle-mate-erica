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
