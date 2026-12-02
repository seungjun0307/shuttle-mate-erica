# 셔틀메이트 ERICA (Shuttle-Mate ERICA)

> **한양대학교 ERICA 캠퍼스 실시간 셔틀 카운트다운 연동 & 택시 1/N 동승 매칭 웹 서비스**
>
> 한양대학교 ERICA 인공지능학과 전공 수업 **바이브코딩(DAI1003)** 6조 **식스센스** 기말 프로젝트

---

## 1. 프로젝트 개요

등교 피크타임(08:00 ~ 10:00) 및 야간 막차 시간대(22:00 ~ 23:10) 한대앞역 ↔ ERICA 캠퍼스 간 셔틀버스 혼잡·배차 종료 문제를 해결하기 위해, **실시간 셔틀 출발 카운트다운**과 **원자적 4인 정원 보장 택시 동승 매칭 · 120% 안심 예치 모의 정산 파이프라인**을 하나의 소프트 뉴트럴 벤토 대시보드에 통합한 풀스택 웹 애플리케이션입니다.

- **팀 구성 (6조 식스센스)**: 이승준(팀장/CTO), 배건영, 송지우, 안세로, 정성태, 정준오
- **핵심 원칙**: 플랫폼 중개 수수료 **0원** · 순수 미터기 1/N 균등 분담 · 개인 연락처/민감 금융정보 비저장

---

## 2. 주요 구현 기능

| 영역 | 기능 설명 |
| --- | --- |
| **실시간 셔틀 카운트다운** | 한양대 ERICA 공식 학기 중 평일/주말 시간표(`hybus.app/all` 기준)를 KST(UTC+9) 1초 주기로 계산. 직행(DH)·순환(C)·중앙역(DJ) 배지, 5가지 운행 페이즈(정상/피크/막차 임박/운행 종료/첫차 전), 전체 시간표 모달, 발표 시연용 7종 시간대 프리셋 제공 |
| **실시간 동승 매칭 & 동시성 제어** | 3초 주기 Polling(`AbortController` + 비활성 탭 일시중지), **번개 자동 매칭**(출발 임박 빈 방 1클릭 합류), 정원 2~4명 방 생성 모달. 백엔드에서 MongoDB `$runCommandRaw` `findAndModify` 조건부 잠금(로컬 폴백 시 방 단위 Async Mutex)으로 **10명 동시 요청 시에도 4명 초과 불가** 보장 |
| **방 상세 대기실 (`/rooms/[id]`)** | 참여자 닉네임·방장 배지·신뢰점수, 방장 퇴장 시 2번째 입장자 자동 권한 위임, 개인 연락처 노출 없는 **간단 메모 채팅**, **목적지 자동 복사 + 카카오 T / 카카오맵 실행**, 선택적 **택시 번호판 등록(+1 신뢰점수)**, 발표/단독 테스트용 **빈 자리 자동 채우기 도우미** |
| **에스크로 투트랙 정산 · 매너 평가** | 웹앱 NFC 제약과 카카오 T 본인 명의 카드 제약을 해결한 **투트랙 정산**: ① **방장 본인카드 결제 → 계좌 자동정산** *(추천: 동승자만 120% 예치·방장 선결제 0원·24시간 미제출 자동환불)* ② **1회용 가상카드 발급** *(우버·타다 등 카드번호 입력 가능 앱용)*. 하차 후 영수증 OCR 1/N 자동 정산 및 **동승자 매너 평가(+1 신뢰점수)** 제공 |
| **보안 · 개인정보 · 저작권 준수** | 전 API 16KB 페이로드 제한 + `Zod .strict()` 검증 + IP 기반 슬라이딩 윈도우 Rate Limiting(`429`), CSP/HSTS/XSS 보안 헤더, `@hanyang.ac.kr` 앞 2글자 마스킹, 오픈소스 허용 라이선스 100%(Copyleft 0건) |

---

## 3. 시스템 아키텍처

```mermaid
flowchart LR
    Client["Client Browser<br/>Next.js 14 App Router + TailwindCSS<br/>(3s Polling · SessionStorage)"]
    API["Next.js Route Handlers<br/>(/api/rooms/*, /api/health)<br/>Rate Limit · 16KB Cap · Zod Strict"]
    Repo["Dual Atomic Repository"]
    Mongo["MongoDB Atlas<br/>Prisma 6 ($runCommandRaw findAndModify)"]
    Local["Local Atomic Fallback<br/>(Per-Room Async Mutex, Zero-Config Demo)"]

    Client -->|"REST JSON (no-store)"| API
    API --> Repo
    Repo -->|"DATABASE_URL 설정 시"| Mongo
    Repo -->|"DATABASE_URL 미설정 시"| Local
```

---

## 4. 기술 스택

- **Framework**: Next.js `14.2.35` (App Router), React `18.3.1`, TypeScript `5.9.3` (Strict)
- **Styling & UI**: Tailwind CSS `3.4.19`, Lucide React `0.468.0`, Pretendard Variable (`SIL OFL 1.1`)
- **Validation & ORM**: Zod `3.25.76`, Prisma `6.19.3` (`@prisma/client 6.19.3`) + MongoDB Atlas
- **Testing & CI**: Node.js `node:test` 기반 셔틀 로직 · 동시성 · 보안 · 정산 · Rate Limit 자동화 테스트, GitHub Actions CI

---

## 5. 디렉터리 구조

```text
├── .github/workflows/ci.yml              # GitHub Actions CI (lint · typecheck · test · build)
├── docs/
│   ├── API.md                            # REST API 전체 명세서
│   └── SECURITY_AND_COPYRIGHT_AUDIT.md   # OWASP Top 10 보안 · 저작권 감사 보고서 & Vercel 배포 체크리스트
├── prisma/schema.prisma                  # MongoDB Atlas 데이터 모델 (Room, Embedded Member/Message/Settlement)
├── scripts/
│   ├── test-shuttle.mjs                  # 셔틀 시간표·카운트다운 단위 테스트 (8건)
│   └── test-concurrency.mjs              # 동시성·보안·핀테크 FSM·원장 롤백·매너 평가·Rate Limit 테스트 (16건)
├── src/
│   ├── app/
│   │   ├── api/                          # REST Route Handlers (/health, /rooms/*)
│   │   ├── rooms/[id]/page.tsx           # 동승 방 상세 대기실 페이지
│   │   └── page.tsx                      # 메인 소프트 뉴트럴 벤토 대시보드
│   ├── components/
│   │   ├── auth/                         # 세션 컨텍스트(sessionStorage) · 학교 이메일 마스킹 모달
│   │   ├── dashboard/                    # 실시간 팟 대시보드 · 번개 매칭
│   │   ├── layout/                       # 헤더 · 푸터
│   │   ├── rooms/                        # 방 생성 모달 · 대기실 클라이언트
│   │   ├── settlement/                   # 120% 모의 PG · 1회용 가상카드 · OCR 모달 · 정산 영수증
│   │   ├── shuttle/                      # 셔틀 카운트다운 카드 · 전체 시간표 모달
│   │   └── ui/                           # BentoCard · Skeleton · StateDisplay · ToastProvider
│   ├── data/shuttleSchedule.json         # ERICA 학기 중 평일/주말 셔틀 시간표 JSON
│   ├── hooks/                            # useShuttleCountdown, useRoomsPolling
│   └── lib/                              # api(rateLimit, response), rooms(repository, validation), shuttle, settlement, privacy, mobility, env, prisma
├── NOTICE.md                             # 오픈소스 라이선스 및 비제휴/저작권 고지
└── next.config.mjs                       # CSP, HSTS, X-Frame-Options 등 보안 헤더 설정
```

---

## 6. 로컬 실행 및 검증 방법

### 6.1 사전 요구 사항
- **Node.js 20+ (권장: v22 LTS)** 및 npm

### 6.2 설치 및 실행
```bash
# 1. 의존성 설치 (postinstall에서 prisma generate 자동 실행)
npm install

# 2. (선택) MongoDB Atlas 연동 시 환경변수 파일 생성
cp .env.example .env.local
# .env.local에 DATABASE_URL 입력 후 스키마 동기화:
# npm run db:push
# ※ DATABASE_URL을 비워 두어도 로컬 원자적 데모 모드로 즉시 실행됩니다.

# 3. 개발 서버 실행 (http://localhost:3000)
npm run dev
```

### 6.3 테스트 및 품질 검증
```bash
npm test            # 셔틀 로직(8건) + 동시성·보안·핀테크 FSM·원장 롤백·매너 평가(17건) 총 25건 테스트
npm run lint        # ESLint 정적 분석
npm run typecheck   # TypeScript Strict 타입 검사
npm run build       # 프로덕션 빌드 검증
```

---

## 7. 문서 및 감사 자료

- REST API 명세서: [`docs/API.md`](./docs/API.md)
- 보안·저작권 최종 감사 보고서 & Vercel 배포 가이드: [`docs/SECURITY_AND_COPYRIGHT_AUDIT.md`](./docs/SECURITY_AND_COPYRIGHT_AUDIT.md)
- 오픈소스 라이선스 및 법적 고지: [`NOTICE.md`](./NOTICE.md)

---

## 8. 비제휴 및 시연 고지

본 프로젝트는 한양대학교 및 카카오모빌리티(카카오 T / 카카오맵)의 공식 앱이 아닌 비영리 학습용 프로토타입입니다.
결제·가상카드·영수증 OCR 기능은 실제 PG나 카드사와 연동되지 않는 **발표 시연용 시뮬레이션**이며, 실제 금융정보나 민감 개인정보를 저장하지 않습니다.

---

## 9. AI 활용 범위 명시 · 품질 감사 · KPT 회고

### 9.1 AI 활용 범위 명시 (AI Usage Policy)
본 프로젝트는 바이브코딩(DAI1003) 수업의 AI 활용 정책에 따라 아래와 같이 AI 보조 범위를 명시합니다.
- **UI/UX 프로토타이핑 및 보일러플레이트 생성**: Next.js App Router 페이지/컴포넌트 초안, 무한 순환 시간 휠 피커, 반응형 레이아웃 구현 보조
- **백엔드 API·상태 머신·테스트 코드 작성 보조**: 정산 FSM(`RECRUITING` → `BOARDED` → `SETTLED`), MongoDB 원자적 연산, 단위 테스트 25건 작성 및 리팩토링 보조
- **코드 리뷰·보안 점검·문서화**: `tsc --noEmit` / `eslint` / 보안·저작권 감사, `API.md` 및 `README.md` 문서화 보조
- **사람(팀원)의 최종 검토 및 검증**: 모든 AI 생성 코드는 팀원이 직접 로직을 이해·검토하고, 실제 브라우저 QA 및 단위 테스트를 통해 동작을 검증한 후 반영했습니다.

### 9.2 Lighthouse 품질 감사 (라이브 배포 기준)
- 측정 대상: `https://shuttle-mate-erica.vercel.app` (Chrome Headless Lighthouse)
- **Accessibility**: `96 / 100` (목표 90점 이상 달성)
- **Best Practices**: `96 / 100` (목표 90점 이상 달성)

### 9.3 KPT 회고 (Keep / Problem / Try)
- **Keep**: 정산 상태 머신과 동시성 제어, 자동 테스트(25건)를 먼저 설계해 돈·정원 관련 예외 상황을 사전에 차단한 점, MongoDB Atlas + Vercel 실배포까지 완주한 점
- **Problem**: 초기 방장 카드 결제 모드에서 선결제·중도 이탈·인원 변동 엣지 케이스가 얽히며 UX가 복잡해졌고, 모바일 휠 피커 대비/무한 스크롤을 뒤늦게 개선한 점
- **Try**: 향후 실제 카카오페이/토스페이먼츠 샌드박스 연동 및 실시간 WebSocket 알림을 추가해 프로덕션 수준으로 고도화하기
