# 셔틀메이트 ERICA API 명세서

모든 API는 Next.js App Router Route Handler(`src/app/api/**/route.ts`)로 구현되어 있습니다.  
인증은 `httpOnly` 쿠키(`shuttle_mate_session`, `shuttle_mate_admin`)를 기반으로 동작합니다.

---

## 1. 헬스체크 & 세션

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | 서버 및 DB 연결 상태 확인 | 불필요 |
| `GET` | `/api/session` | 현재 익명/로그인 세션 정보 조회 | 불필요 |

---

## 2. 인증 & 계정 (`/api/auth/*`)

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/send-otp` | `@hanyang.ac.kr` 이메일로 6자리 인증번호 발송 | 불필요 |
| `POST` | `/api/auth/register` | 이메일 인증번호 검증 후 회원가입 | 불필요 |
| `POST` | `/api/auth/login` | 이메일·비밀번호 로그인 및 세션 쿠키 발급 | 불필요 |
| `POST` | `/api/auth/logout` | 로그아웃 및 세션 쿠키 삭제 | 필요 |
| `GET` | `/api/auth/me` | 현재 로그인한 사용자 정보 조회 | 필요 |
| `POST` | `/api/auth/check-nickname` | 닉네임 중복 여부 확인 | 불필요 |
| `POST` | `/api/auth/change-password` | 로그인 상태에서 비밀번호 변경 | 필요 |
| `POST` | `/api/auth/reset-password` | 이메일 OTP 검증 후 비밀번호 재설정 | 불필요 |
| `POST` | `/api/auth/delete-account` | 회원 탈퇴 및 개인정보 정리 | 필요 |
| `POST` | `/api/auth/admin-login` | 관리자 전용 로그인 | 불필요 |

---

## 3. 프로필 & 신뢰도

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `GET` / `PATCH` | `/api/profile` | 내 프로필(닉네임, 계좌정보 등) 조회 및 수정 | 필요 |
| `GET` | `/api/users/[userId]/trust` | 특정 사용자의 매너온도·동승 횟수·리뷰 요약 조회 | 불필요 |

---

## 4. 동승방 (`/api/rooms/*`)

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/rooms` | 동승방 목록 조회 (출발지/목적지/상태 필터 지원) | 불필요 |
| `POST` | `/api/rooms` | 새 동승방 생성 | 필요 |
| `POST` | `/api/rooms/quick-match` | 조건에 맞는 대기방 자동 매칭 또는 신규 방 생성 | 필요 |
| `GET` | `/api/rooms/[id]` | 특정 동승방 상세 정보 및 참여자 목록 조회 | 불필요 |
| `PATCH` / `DELETE` | `/api/rooms/[id]` | 방장 전용 방 상태 변경 또는 방 삭제 | 방장 |
| `POST` | `/api/rooms/[id]/join` | 동승방 참여 (낙관적 동시성 제어 적용) | 필요 |
| `POST` | `/api/rooms/[id]/leave` | 동승방 나가기 | 참여자 |
| `POST` | `/api/rooms/[id]/demo-fill` | 시연용 가상 참여자 채우기 | 방장 |

---

## 5. 채팅 · 정산 · 리뷰 · 신고 (`/api/rooms/[id]/*`)

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `GET` / `POST` | `/api/rooms/[id]/messages` | 동승방 실시간 채팅 메시지 조회 및 전송 | 참여자 |
| `GET` / `POST` / `PATCH` | `/api/rooms/[id]/settlement` | 택시비 정산 요청, 1/N 금액 계산, 송금 완료 처리 | 참여자 |
| `POST` | `/api/rooms/[id]/reviews` | 동승 완료 후 동승자 매너 평가 작성 | 참여자 |
| `POST` | `/api/rooms/[id]/reports` | 부적절한 사용자/방 신고 접수 | 참여자 |

---

## 6. 영수증 OCR (`/api/ocr/receipt`)

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/ocr/receipt` | 택시 영수증 이미지 업로드 후 결제 금액 자동 추출 | 필요 |

---

## 7. 관리자 (`/api/admin/*`)

| Method | Endpoint | 설명 | 인증 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/overview` | 전체 방·사용자·신고 현황 대시보드 데이터 조회 | 관리자 |
| `POST` | `/api/admin/rooms/[id]/disband` | 관리자 권한으로 동승방 강제 해산 | 관리자 |
| `POST` | `/api/admin/rooms/[id]/kick` | 관리자 권한으로 특정 참여자 강제 퇴장 | 관리자 |
| `POST` | `/api/admin/users/[userId]/suspend` | 관리자 권한으로 사용자 이용 정지/해제 | 관리자 |
