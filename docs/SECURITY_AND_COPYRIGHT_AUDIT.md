# 셔틀메이트 ERICA — 최종 보안·저작권 감사 보고서 및 Vercel 배포 체크리스트

- **감사 일시**: 2026-12-02 (6턴 최종 QA)
- **감사 대상**: `shuttle-mate-erica` 전체 소스코드(`src/**`, `prisma/**`, `next.config.mjs`, `package.json`) 및 의존성 트리
- **감사 기준**: OWASP Top 10 (2021), 개인정보 보호 원칙, 오픈소스 라이선스 컴플라이언스, 상표권/저작권 보호, Next.js 프로덕션 배포 기준

---

## 1. 감사 종합 요약

| 감사 영역 | 결과 | 핵심 확인 사항 |
| --- | --- | --- |
| **비밀키 / `.env` 노출 방지** | **PASS** | 실제 `.env` / `.env.local` 파일 없음(`.gitignore` 차단), `DATABASE_URL` 서버 모듈(`src/lib/env.ts`, `src/lib/prisma.ts`)에만 격리 |
| **서버 측 입력 검증 & XSS/인젝션 방어** | **PASS** | 전 API 16KB 본문 제한 + `Zod .strict()` + 제어문자·스크립트 패턴 차단 + NoSQL 연산자형 ID 차단 |
| **접근 제어 & 동시성/Rate Limit 방어** | **PASS** | 방장/참여자 RBAC(`403`), 4인 원자적 잠금(`findAndModify`/Mutex), 전 쓰기 API IP 기반 Rate Limiting(`429`) |
| **보안 HTTP 응답 헤더** | **PASS** | `CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false` |
| **정적 코드 분석 (TS Strict / ESLint)** | **PASS** | `dangerouslySetInnerHTML`, `eval`, `innerHTML` **0건** / `npm run lint`, `npm run typecheck`, `npm run build` **에러 0건** |
| **오픈소스 라이선스 & 저작권/상표권** | **PASS** | 직접 의존성 18/18 **허용 라이선스(MIT/Apache-2.0/ISC)**, Copyleft **0건**, 카카오·한양대·토스 로고 이미지 무단 사용 **0건** |
| **업스트림 `npm audit` 관리** | **MITIGATED** | 메이저 버전 업그레이드 필요 7건에 대해 앱/설정 레벨 보완 통제 적용 및 사유 문서화 (4절 참조) |

---

## 2. OWASP Top 10 (2021) 보안 통제 매트릭스

| 코드 | 항목 | 적용된 구체적 방어 통제 | 검증 파일 |
| --- | --- | --- | --- |
| **A01** | Broken Access Control | 방장 전용 기능(차량번호판 등록, 영수증 OCR 정산)과 참여자 전용 기능(채팅, 퇴장, 예치 결제)에 서버 측 역할 검증 적용, 미인가 시 `403` 차단 | `src/lib/rooms/repository.ts`, `scripts/test-concurrency.mjs` |
| **A02** | Cryptographic / Privacy | 실제 비밀번호·실명·전화번호·실제 카드번호 비저장. 학교 이메일 `@hanyang.ac.kr` 앞 2글자만 마스킹(`li***@hanyang.ac.kr`)해 `sessionStorage`에만 유지. HSTS(`max-age=63072000`) 강제 | `src/lib/privacy.ts`, `src/components/auth/UserSessionProvider.tsx`, `next.config.mjs` |
| **A03** | Injection & XSS | 모든 API 경로·쿼리·본문을 `Zod .strict()`로 검증. `< >`, `javascript:`, `data:text/html`, 제어문자 차단. Room ID는 `^[a-zA-Z0-9_-]{4,40}$` 정규식으로 NoSQL 연산자(`{$ne:null}`) 원천 차단. `dangerouslySetInnerHTML` 0건 | `src/lib/rooms/validation.ts`, `src/lib/api/response.ts` |
| **A04** | Insecure Design | 4인 정원 초과 방지를 위해 MongoDB 단일 문서 `$runCommandRaw` `findAndModify` 조건부 잠금 적용. 정산 계산은 정수(원) 반올림 및 120% 초과 시 비상 예치금 보전 분기 설계 | `src/lib/rooms/repository.ts`, `src/lib/settlement.ts` |
| **A05** | Security Misconfiguration | `next.config.mjs`에 `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false`, `images: { unoptimized: true }` 적용 | `next.config.mjs` |
| **A06** | Vulnerable Components | 직접 의존성 18개 라이선스·취약점 점검 완료. 메이저 브레이킹 변경이 필요한 업스트림 CVE는 4절의 보완 통제로 공격 표면 차단 | `package.json`, `NOTICE.md` |
| **A07** | Auth & Rate Limiting | 모든 쓰기 API 7종에 IP 기반 슬라이딩 윈도우 Rate Limiter(`30~60 req/min`, 메모리 2,000 엔트리 상한) 적용, 초과 시 `429 RATE_LIMITED` 차단 | `src/lib/api/rateLimit.ts`, `src/app/api/rooms/**` |
| **A08** | Software & Data Integrity | 영수증 업로드 클라이언트 측 MIME 화이트리스트(`image/jpeg`, `image/png`, `image/webp`) + 5MB 크기 제한 + 파일 서버 미전송. GitHub Actions CI 자동 검증 파이프라인 구축 | `src/lib/settlement.ts`, `.github/workflows/ci.yml` |
| **A09** | Logging & Monitoring | 운영 헬스체크 `GET /api/health`(DB 지연시간·연결 상태 확인) 제공. 에러 응답 시 내부 스택 트레이스·DB 접속 문자열 클라이언트 비노출 | `src/app/api/health/route.ts`, `src/lib/api/response.ts` |
| **A10** | SSRF | 서버 측 외부 임의 URL fetch 기능 없음. 외부 링크(`카카오맵`)는 고정 베이스 URL + `encodeURIComponent` 쿼리 생성 + `rel="noopener noreferrer"` 적용 | `src/lib/mobility.ts`, `src/components/rooms/RoomDetailClient.tsx` |

---

## 3. `.env` 비밀 관리 및 정적 패턴 스캔 결과

1. **비밀 파일 노출 점검**:
   - 프로젝트 루트에는 템플릿인 `.env.example`만 존재하며, 실제 `.env`, `.env.local`은 `.gitignore`에 의해 Git 추적에서 제외되어 있습니다.
   - `process.env.DATABASE_URL` 참조는 서버 전용 모듈(`src/lib/env.ts`, `src/lib/prisma.ts`)에만 존재하며, 클라이언트 컴포넌트(`"use client"`)에서는 `NEXT_PUBLIC_*` 접두사 변수만 참조합니다.
2. **위험 코드 패턴 스캔(`src/` 전수 검사)**:
   - `dangerouslySetInnerHTML`: **0건**
   - `eval(` / `new Function`: **0건**
   - `innerHTML` / `outerHTML` / `document.write`: **0건**
   - 하드코딩된 API 키 / MongoDB 접속 문자열 / 비밀번호: **0건**

---

## 4. `npm audit --omit=dev` 취약점 분석 및 보완 통제

프로덕션 의존성 기준 `npm audit --omit=dev` 실행 시 업스트림 메이저 업그레이드가 필요한 항목이 보고되었으며, 프로젝트 제약 조건(Next.js 14 App Router + Prisma MongoDB)과의 호환성을 유지하기 위해 아래와 같이 **공격 표면 제거 및 보완 통제**를 적용했습니다.

| 패키지 | 현재 버전 | 보고 사항 요약 | 메이저 업그레이드 보류 사유 | 적용된 보완 통제 (Mitigation) |
| --- | --- | --- | --- | --- |
| `next` | `14.2.35` | Image Optimizer/Server Actions/RSC 프로토콜 관련 업스트림 권고 (`16.x` 요구) | 기말 프로젝트 지정 스택이 **Next.js 14 App Router** | ① `images: { unoptimized: true }`로 Image Optimizer 경로 비활성화 ② Server Actions 미사용(순수 REST Route Handler 사용) ③ 외부 프록시 `rewrites` 미사용 ④ 16KB 요청 제한 및 Rate Limiting 적용 |
| `@prisma/client` / `prisma` | `6.19.3` | 내부 의존성(`hono`/`lodash`) 업스트림 권고 (`7.x` 요구) | **Prisma 7부터 MongoDB 커넥터 제거** — Prisma 6.19.3이 MongoDB Atlas 지원 최신 안정 라인 | Prisma Studio / 내부 CLI 서버를 프로덕션 런타임에 노출하지 않으며, 런타임에서는 파라미터화된 `@prisma/client` 쿼리만 실행 |
| `zod` | `3.25.76` | 대용량 입력 파싱 시 ReDoS 권고 (`4.x` 요구) | Zod v3 API 안정성 유지 | `parseJsonBody`에서 JSON 파싱 및 Zod 실행 **이전 단계에 요청 본문 최대 16KB 제한(`413`)**과 각 문자열 필드 길이 상한(`max 16~120자`)을 강제해 ReDoS 조건 원천 차단 |

> **향후 고도화 로드맵**: 실서비스 전환 시 Next.js 15/16 LTS 마이그레이션 및 MongoDB 공식 드라이버 또는 Mongoose 전환 검토.

---

## 5. 저작권 · 상표권 · 법적 준수 감사

1. **오픈소스 라이선스 전수 검증 (18/18 직접 의존성)**:
   - 프로덕션 8개 + 개발 10개 패키지 **전부 허용 라이선스(`MIT`, `Apache-2.0`, `ISC`)**이며, 소스 공개 의무가 발생하는 Copyleft(`GPL`, `LGPL`, `AGPL`) 패키지 **0건**입니다.
   - 웹폰트 `Pretendard Variable`은 상업적 사용이 허용된 `SIL OFL 1.1`이며, 모든 출처를 `NOTICE.md`에 최신 버전 기준으로 명시했습니다.
2. **상표권 및 브랜드 자산 침해 여부**:
   - 한양대학교, 카카오(카카오 T / 카카오맵), 토스(Toss)의 공식 로고 이미지, 캐릭터, 상표 SVG를 프로젝트 내(`public/`, `src/`)에 **일체 포함하지 않았습니다**.
   - 모든 아이콘은 `lucide-react`(ISC) 및 자체 제작한 단순 기하학 SVG(가상카드 EMV IC 칩 도형)로 구성했습니다.
3. **도메인 법규 및 시연 안전성**:
   - **여객자동차 운수사업법 준수**: 영리 목적 중개 수수료 **0원**, 순수 미터기 실요금 1/N 균등 분담.
   - **금융정보 비저장**: 1회용 가상카드는 실제 카드 BIN과 충돌하지 않는 시연 전용 프리픽스(`4000 00`)와 `"시연용 모의 가상카드"` 배지를 명시하며, 영수증 이미지는 브라우저 메모리(`FileReader`)에서만 검증되고 서버/DB로 업로드되지 않습니다.

---

## 6. Vercel 프로덕션 배포 체크리스트

발표 시연 또는 실배포를 위해 아래 순서대로 진행하면 즉시 HTTPS 프로덕션 URL을 확보할 수 있습니다.

### 6.1 사전 코드 & GitHub 준비
- [ ] 프로젝트 루트에서 최종 검증 4종 통과 확인:
  ```bash
  npm test && npm run lint && npm run typecheck && npm run build
  ```
- [ ] `git status`로 `.env`, `.env.local`, `.next`, `node_modules`가 커밋 대상에 포함되지 않았는지 확인
- [ ] GitHub 저장소 생성 및 `main` 브랜치에 Push → GitHub Actions **CI 워크플로(`.github/workflows/ci.yml`) 초록색 통과** 확인

### 6.2 MongoDB Atlas 준비 (선택 — 미설정 시에도 로컬 데모 모드 동작)
> **주의**: Vercel 서버리스 환경에서는 인스턴스가 콜드 스타트될 수 있으므로, 다수 학우가 동시에 접속하는 실제 시연에서는 **MongoDB Atlas 무료 M0 클러스터 연동**을 권장합니다.
- [ ] MongoDB Atlas 무료 M0 클러스터 생성 (`AWS / Seoul ap-northeast-2` 권장)
- [ ] **Database Access**: 최소 권한(`readWrite` on `shuttle-mate`) DB 계정 생성
- [ ] **Network Access**: Vercel 서버리스 접속 허용을 위해 IP Allowlist에 `0.0.0.0/0` 등록
- [ ] 연결 문자열 복사 후 로컬에서 1회 스키마 동기화: `DATABASE_URL="..." npm run db:push`

### 6.3 Vercel 프로젝트 생성 & 환경변수 설정
- [ ] [Vercel Dashboard](https://vercel.com/new) → GitHub 저장소 Import
- [ ] **Framework Preset**: `Next.js` (자동 인식)
- [ ] **Build Command**: `npm run build` (`prisma generate && next build` 자동 실행)
- [ ] **Environment Variables** 설정 (Production / Preview):
  - `DATABASE_URL`: `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/shuttle-mate?retryWrites=true&w=majority` *(선택: 미입력 시 데모 메모리 모드)*
  - `NEXT_PUBLIC_APP_URL`: `https://<your-project>.vercel.app`
  - `NEXT_PUBLIC_DEMO_MODE`: `"true"` *(발표 시연 도우미 활성화; 실서비스 전환 시 `"false"`)*
- [ ] **Deploy** 클릭 후 빌드 로그 에러 0건 확인

### 6.4 배포 직후 스모크 테스트 (필수 확인 5항목)
- [ ] `GET https://<your-project>.vercel.app/api/health` 접속 → `status: "ok"`, `db: "connected"` 확인
- [ ] 개발자 도구(Network 탭)에서 응답 헤더에 `Content-Security-Policy`, `X-Frame-Options: DENY`, `Strict-Transport-Security` 포함 여부 확인
- [ ] 모바일 폭(`375px`)과 데스크톱(`1280px`)에서 셔틀 카운트다운 · 방 생성 · 3초 Polling · 대기실 진입 레이아웃 확인
- [ ] 1인 시연 흐름 완주 확인: 방 생성 → `빈 자리 자동 채우기` → `120% 선결제` → `1회용 가상카드` → `영수증 OCR` → `1/N 환급 결과`
- [ ] 다른 브라우저/스마트폰 2대에서 동일 대기실 링크 열어 3초 실시간 동기화 및 메모 채팅 동작 확인
