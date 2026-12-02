# 셔틀메이트 ERICA — REST API 명세서

본 문서는 `셔틀메이트 ERICA` 백엔드 Route Handler(`src/app/api/**`)의 전체 요청/응답 스펙과 보안·동시성 정책을 정의합니다.

---

## 1. 공통 정책

- **Base URL**: 로컬 `http://localhost:3000/api` / 배포 `https://<your-vercel-domain>/api`
- **콘텐츠 타입**: 요청·응답 모두 `application/json; charset=utf-8`
- **캐시 제어**: 모든 API 응답에 `Cache-Control: no-store, max-age=0` 적용 (동적 실시간 데이터 캐시 오염 방지)
- **요청 크기 제한**: 모든 `POST`/`PATCH` 본문 최대 **16KB** (`16,384 bytes`) 초과 시 `413 PAYLOAD_TOO_LARGE` 반환
- **입력값 검증**: 모든 경로 파라미터·쿼리·JSON 본문에 `Zod .strict()` 적용 (정의되지 않은 필드, `<script>`/`javascript:`/`data:text/html` 패턴, 제어문자, NoSQL 연산자형 ID 차단)
- **Rate Limiting**: `x-forwarded-for` / `x-real-ip` 기반 IP별 슬라이딩 윈도우(60초) 적용, 한도 초과 시 `429 RATE_LIMITED` 반환
- **오류 응답 형식**: 내부 스택 트레이스나 DB 원시 오류를 클라이언트에 노출하지 않으며 아래 형식으로 통일

```json
{
  "ok": false,
  "code": "VALIDATION_ERROR",
  "message": "사람이 읽을 수 있는 오류 안내 메시지"
}
```

---

## 2. 엔드포인트 요약

| Method | Endpoint | 설명 | Rate Limit (IP/분) | 주요 상태 코드 |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | 서버·DB 연결 헬스체크 | 무제한 (모니터링) | `200`, `503` |
| `GET` | `/api/rooms` | 동승 팟 목록 조회 (방향/상태 필터) | 읽기 전용 | `200`, `400` |
| `POST` | `/api/rooms` | 신규 동승 팟 생성 | 30회 | `201`, `400`, `413`, `429` |
| `GET` | `/api/rooms/[id]` | 동승 팟 상세 조회 (대기실 Polling) | 읽기 전용 | `200`, `400`, `404` |
| `PATCH` | `/api/rooms/[id]` | 택시 번호판 등록/수정 (방장 전용, 최초 +1점) | 40회 | `200`, `400`, `403`, `404`, `429` |
| `POST` | `/api/rooms/[id]/join` | 원자적 4인 정원 보장 동승 참여 | 60회 | `200`, `400`, `404`, `409`, `429` |
| `POST` | `/api/rooms/[id]/leave` | 퇴장 · 방장 자동 위임 · 빈 방 종료 | 60회 | `200`, `400`, `403`, `404`, `429` |
| `POST` | `/api/rooms/[id]/messages` | 간단 메모 채팅 전송 (참여자 전용) | 60회 | `201`, `400`, `403`, `404`, `429` |
| `POST` | `/api/rooms/[id]/settlement` | 에스크로 투트랙 선택·120% 예치·OCR 정산 | 40회 | `200`, `400`, `403`, `404`, `409`, `429` |
| `POST` | `/api/rooms/[id]/reviews` | 정산 완료 후 동승자 매너 평가 (+1 신뢰점수) | 40회 | `201`, `400`, `403`, `404`, `409`, `429` |
| `POST` | `/api/rooms/quick-match` | 번개 자동 매칭 (출발 임박 빈 방 합류) | 40회 | `200`, `400`, `404`, `429` |

---

## 3. 엔드포인트 상세 명세

### 3.1 `GET /api/health`
운영 모니터링 및 배포 검증용 헬스체크. `DATABASE_URL` 설정 시 MongoDB `ping` 명령으로 실제 DB 연결 지연 시간을 측정합니다.

**Response (`200 OK`)**
```json
{
  "status": "ok",
  "service": "shuttle-mate-erica",
  "storage": "mongodb",
  "db": "connected",
  "latencyMs": 14,
  "timestamp": "2026-12-02T05:30:00.000Z"
}
```
> DB 연결 장애 시 `503 Service Unavailable`과 `status: "degraded"`, `db: "disconnected"` 반환.

---

### 3.2 `GET /api/rooms`
동승 팟 목록을 조회합니다. 대시보드의 3초 주기 Polling이 호출합니다.

**Query Parameters**
- `direction` (선택): `"toCampus"` | `"toStation"`
- `status` (선택, 기본 `"RECRUITING"`): `"RECRUITING"` | `"MATCHED"` | `"COMPLETED"` | `"CANCELLED"` | `"ALL"`

**Response (`200 OK`)**
```json
{
  "ok": true,
  "mode": "local-demo",
  "count": 3,
  "rooms": [ /* RoomDTO[] */ ],
  "serverTime": "2026-12-02T05:30:00.000Z"
}
```

---

### 3.3 `POST /api/rooms`
새로운 택시 동승 팟을 생성합니다.

**Request Body**
```json
{
  "direction": "toCampus",
  "origin": "한대앞역 2번 출구",
  "destination": "셔틀콕",
  "departureTime": "08:50",
  "memo": "검은 패딩 입고 승강장 앞 대기 중",
  "maxCapacity": 4,
  "estimatedFare": 6000,
  "host": {
    "userId": "erica_seungjun",
    "nickname": "승준(6조팀장)",
    "trustScore": 44
  }
}
```
- 제약 조건: `maxCapacity` 정수 `2~4`, `estimatedFare` 정수 `3,000~50,000`, `departureTime` `HH:MM`, `memo` 최대 80자

**Response (`201 Created`)**
```json
{
  "ok": true,
  "mode": "local-demo",
  "room": { /* RoomDTO */ }
}
```

---

### 3.4 `GET /api/rooms/[id]`
특정 동승 팟의 최신 참여자, 메모 채팅, 차량번호판, 정산 상태를 조회합니다.

- `id` 패턴: `^[a-zA-Z0-9_-]{4,40}$`
- 존재하지 않을 경우 `404 ROOM_NOT_FOUND`

---

### 3.5 `PATCH /api/rooms/[id]`
방장이 탑승 택시 번호판을 등록/수정합니다. **방장만 호출 가능**하며 최초 등록 시 방장 신뢰점수 `+1`점(최대 100점)이 1회 부여됩니다.

**Request Body**
```json
{
  "userId": "erica_seungjun",
  "taxiPlate": "경기 31바 1234"
}
```

**Response (`200 OK`)**
```json
{
  "ok": true,
  "mode": "local-demo",
  "room": { /* RoomDTO */ },
  "trustBonusApplied": true
}
```
- 비방장 호출 시 `403 FORBIDDEN`

---

### 3.6 `POST /api/rooms/[id]/join`
**원자적 동시성 제어**를 적용해 택시팟에 입장합니다.
- MongoDB 모드: 단일 도큐먼트 `findAndModify` 조건(`status: "RECRUITING"`, `$expr: { $lt: ["$currentCount", "$maxCapacity"] }`, `"members.userId": { $ne: userId }`)으로 4명 초과 및 중복 입장을 DB 레벨에서 원천 차단
- 로컬 폴백 모드: 방 ID 단위 `withRoomLock` 비동기 뮤텍스로 직렬화
- 입장 직후 `currentCount === maxCapacity`가 되면 상태를 자동으로 `"MATCHED"`로 전이하고 `matched: true` 반환

**Request Body**
```json
{
  "userId": "erica_jiwoo",
  "nickname": "지우(프론트)",
  "trustScore": 41
}
```

**Response (`200 OK`)**
```json
{
  "ok": true,
  "mode": "local-demo",
  "room": { /* RoomDTO */ },
  "matched": false
}
```
- 정원 초과 시 `409 ROOM_FULL`, 중복 입장 시 `409 ALREADY_JOINED`, 마감/종료 시 `409 ROOM_CLOSED`

---

### 3.7 `POST /api/rooms/[id]/leave`
동승 팟에서 퇴장합니다.
- 방장이 퇴장하면 2번째 입장자에게 `HOST` 권한 자동 위임 (`promotedHostId` 반환)
- 정원 미달이 되면 `MATCHED` 방을 `RECRUITING`으로 자동 재개
- 마지막 1명이 퇴장하면 `status: "CANCELLED"`로 자동 정리 (`cancelled: true`)

**Request Body**
```json
{
  "userId": "erica_seungjun"
}
```

---

### 3.8 `POST /api/rooms/[id]/messages`
대기실 간단 메모 채팅을 등록합니다. **현재 방 참여자만 전송 가능**하며 비참여자는 `403 NOT_A_MEMBER`로 차단됩니다.

**Request Body**
```json
{
  "userId": "erica_seungjun",
  "nickname": "승준(6조팀장)",
  "content": "2번 출구 앞 도착했어요"
}
```
- `content`: 1~120자 일반 텍스트 (XSS 태그/스크립트 패턴 차단)
- Response: `201 Created`

---

### 3.9 `POST /api/rooms/[id]/settlement`
5대 핀테크 불변식(`Lock-Before-Pay`, 개별 원장 집계, 이탈 자동 환불 롤백, 복식부기 0원 오차, 시연 도우미 서버 격리)을 강제하는 **에스크로 투트랙 정산 FSM**입니다.

| `action` | 권한 | 동작 | 추가 필수 필드 |
| --- | --- | --- | --- |
| `lock_room` | **방장 전용** | `RECRUITING` 방을 현재 인원(`2명 이상`)으로 조기 마감(`MATCHED`), 신규 입장 차단 및 예치 단가 고정 | `userId` |
| `reopen_room` | **방장 전용** | `MATCHED + IDLE`(예치자 0명) 상태에서 최대 4인까지 추가 모집 재개 | `userId`, `nextMaxCapacity`(선택) |
| `select_mode` | **방장 전용** | `MATCHED + IDLE`(예치자 0명) 상태에서 정산 트랙 전환 (`HOST_CARD_ESCROW` \| `VIRTUAL_CARD`) | `userId`, `mode` |
| `pay_deposit` | 참여자 | `MATCHED` 상태에서만 본인 120% 예치 원장(`HELD`) 기록 (중복 시 `409 ALREADY_PAID`). 전원 충족 시 `HOST_ESCROW_READY` 또는 `VIRTUAL_CARD_ISSUED` 전이 | `userId` |
| `cancel_settlement` | **방장 전용** | `DEPOSIT_COLLECTING`/`READY` 단계 취소 → `HELD` 예치 원장 전원 `100% REFUNDED` 자동 환불 및 `IDLE` 복귀 | `userId`, `reopenRecruiting`(선택) |
| `submit_ocr_receipt` | **방장 전용** | 예상 요금 200% 초과 차단 + 복식부기 0원 오차 계산(`hostNetShare + actualPerPerson × 동승자 수 === actualFare`) 후 `SETTLED` / `COMPLETED` 전이 | `userId`, `actualFare`, `ocrScenarioLabel`(선택) |
| `demo_complete_all_deposits` | 참여자 *(데모 전용)* | `NEXT_PUBLIC_DEMO_MODE !== "false"`에서만 허용(비데모 `403`). 미예치자 일괄 `HELD` 처리 | `userId` |
| `reset_demo` | 참여자 *(데모 전용)* | `NEXT_PUBLIC_DEMO_MODE !== "false"`에서만 허용(비데모 `403`). 정산·매너 평가 초기화 | `userId` |

---

### 3.10 `POST /api/rooms/[id]/reviews`
정산이 완료된(`COMPLETED` & `SETTLED`) 택시팟에서 함께 탄 동승자에게 매너 칭찬 평가를 남기고, 대상자의 신뢰점수(`trustScore`)를 원자적으로 `+1`(최대 100점) 상승시킵니다.

**Request Body**
```json
{
  "reviewerId": "erica_seungjun",
  "targetUserId": "erica_jiwoo",
  "tag": "ON_TIME"
}
```
- `tag`: `"ON_TIME"`(시간 약속 준수) | `"KIND_RIDE"`(친절한 동승) | `"FAST_SETTLEMENT"`(빠른 정산)
- **보안·무결성 규칙**: 자기 자신 평가 `400 VALIDATION_ERROR`, 비참여자 `403 NOT_A_MEMBER`, 정산 미완료 방 `409`, 동일 대상 중복 평가 `409 ALREADY_REVIEWED` (MongoDB 단일 문서 `findAndModify` + `$not: { $elemMatch }`로 동시 연타 중복 원천 차단)
- **Response (`201 Created`)**: `{ ok: true, mode, room, review }`

---

### 3.11 `GET /api/users/[userId]/trust`
학우의 누적 신뢰점수 가산점을 조회합니다. (매너 평가 `+1`, 택시 번호판 등록 `+1` 등이 영구 원장 `user_trust`에 누적, 상한 60점)
- 실효 신뢰점수 = 학우 기본 점수 + `bonus` (최대 100점)
- **Response (`200`)**: `{ ok: true, mode, userId, bonus }`
- 시연 학우 프로필 전환 화면과 상단 세션이 8초 주기로 동기화합니다.

---

### 3.12 `POST /api/rooms/quick-match`
현재 모집 중(`RECRUITING`)이고 본인이 아직 참여하지 않은 방 중 **출발 시각이 가장 임박한 빈 방**에 원자적으로 즉시 합류합니다.

**Request Body**
```json
{
  "direction": "toCampus",
  "userId": "erica_juno",
  "nickname": "준오(백엔드)",
  "trustScore": 40
}
```
- 조건에 맞는 빈 방이 없을 경우 `404 NO_AVAILABLE_ROOM` 반환

---

## 4. 오류 코드 카탈로그

| HTTP | `code` | 설명 |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Zod 스키마 검증 실패 또는 잘못된 JSON |
| `403` | `FORBIDDEN` | 방장 전용 기능(차량번호판, OCR 정산)에 동승자 접근 |
| `403` | `NOT_A_MEMBER` | 비참여자가 채팅/퇴장/정산 시도 |
| `404` | `ROOM_NOT_FOUND` | 존재하지 않는 방 ID |
| `404` | `NO_AVAILABLE_ROOM` | 번개 매칭 가능한 빈 방 없음 |
| `409` | `ROOM_FULL` | 최대 정원 도달 (원자적 경합 차단) |
| `409` | `ROOM_CLOSED` | 이미 마감·종료된 방 |
| `409` | `ALREADY_JOINED` | 이미 참여 중인 사용자의 중복 요청 |
| `409` | `ALREADY_REVIEWED` | 이미 매너 평가를 완료한 대상에 대한 중복 평가 시도 |
| `409` | `INVALID_SETTLEMENT_STATE` | 잘못된 정산 단계 전이 시도 (예: 가상카드 발급 전 OCR 제출) |
| `413` | `PAYLOAD_TOO_LARGE` | JSON 요청 본문 16KB 초과 |
| `429` | `RATE_LIMITED` | 단시간 과다 요청으로 Rate Limiter 차단 |
| `500` | `INTERNAL_ERROR` | 서버 내부 예외 (스택 트레이스 비노출) |
| `503` | `SERVICE_UNAVAILABLE` | `/api/health` DB 연결 실패 시 |
