# OPEN SOURCE & COPYRIGHT NOTICE

본 프로젝트(**셔틀메이트 ERICA**)는 한양대학교 ERICA 캠퍼스 인공지능학과 전공 수업
**바이브코딩(DAI1003)** 6조(**식스센스**)의 비영리 학습용 기말 프로젝트입니다.

- **최종 라이선스·저작권 감사 일시**: 2026-12-02 (6턴 최종 QA 완료)
- **감사 결과**: 직접 의존성 18/18개 **100% 허용 라이선스(MIT / Apache-2.0 / ISC)** · Copyleft(GPL/LGPL/AGPL) 패키지 **0건** · 타사 로고/상표 이미지 무단 사용 **0건**

---

## 1. 프로덕션 오픈소스 소프트웨어 라이선스 고지 (8개)

| 패키지 | 설치 버전 | 용도 | SPDX 라이선스 | 출처 |
| --- | --- | --- | --- | --- |
| **next** | `14.2.35` | 풀스택 React 프레임워크 (App Router) | `MIT` | https://github.com/vercel/next.js |
| **react** | `18.3.1` | UI 컴포넌트 라이브러리 | `MIT` | https://github.com/facebook/react |
| **react-dom** | `18.3.1` | React DOM 렌더러 | `MIT` | https://github.com/facebook/react |
| **@prisma/client** | `6.19.3` | MongoDB Atlas 타입 안전 ORM 클라이언트 | `Apache-2.0` | https://github.com/prisma/prisma |
| **zod** | `3.25.76` | 서버/클라이언트 스키마 입력값 검증 | `MIT` | https://github.com/colinhacks/zod |
| **lucide-react** | `0.468.0` | UI 벡터 아이콘 세트 | `ISC` | https://github.com/lucide-icons/lucide |
| **clsx** | `2.1.1` | 조건부 클래스 조합 유틸리티 | `MIT` | https://github.com/lukeed/clsx |
| **tailwind-merge** | `2.6.2` | Tailwind 클래스 충돌 병합 | `MIT` | https://github.com/dcastil/tailwind-merge |

---

## 2. 개발·빌드·정적 분석 도구 라이선스 고지 (10개)

| 패키지 | 설치 버전 | 용도 | SPDX 라이선스 | 출처 |
| --- | --- | --- | --- | --- |
| **typescript** | `5.9.3` | 정적 타입 검사 (Strict Mode) | `Apache-2.0` | https://github.com/microsoft/TypeScript |
| **prisma** | `6.19.3` | Prisma CLI 및 스키마 생성기 | `Apache-2.0` | https://github.com/prisma/prisma |
| **tailwindcss** | `3.4.19` | 유틸리티 기반 CSS 프레임워크 | `MIT` | https://github.com/tailwindlabs/tailwindcss |
| **postcss** | `8.5.34` | CSS 변환 파이프라인 | `MIT` | https://github.com/postcss/postcss |
| **autoprefixer** | `10.7.1` | CSS 벤더 프리픽스 자동 부여 | `MIT` | https://github.com/postcss/autoprefixer |
| **eslint** | `8.57.1` | JavaScript/TypeScript 정적 린터 | `MIT` | https://github.com/eslint/eslint |
| **eslint-config-next** | `14.2.35` | Next.js 공식 ESLint 규칙 세트 | `MIT` | https://github.com/vercel/next.js |
| **@types/node** | `22.20.7` | Node.js TypeScript 타입 정의 | `MIT` | https://github.com/DefinitelyTyped/DefinitelyTyped |
| **@types/react** | `18.3.32` | React TypeScript 타입 정의 | `MIT` | https://github.com/DefinitelyTyped/DefinitelyTyped |
| **@types/react-dom** | `18.3.7` | React DOM TypeScript 타입 정의 | `MIT` | https://github.com/DefinitelyTyped/DefinitelyTyped |

---

## 3. 웹폰트 및 디자인 리소스 고지

| 리소스 | 용도 | 라이선스 | 출처 |
| --- | --- | --- | --- |
| **Pretendard Variable** (`v1.3.9`) | 국문/영문 UI 본문·`tabular-nums` 숫자 웹폰트 (jsDelivr CDN) | `SIL Open Font License 1.1` | https://github.com/orioncactus/pretendard |
| **가상카드 IC 칩 도형 SVG** | 시연용 1회용 가상카드 UI 장식 | 자체 제작 (프로젝트 내부) | `src/components/settlement/VirtualCardWidget.tsx` |

---

## 4. 상표권·저작권 준수 및 비제휴 고지

- 본 서비스는 **카카오모빌리티(카카오 T / 카카오맵)**, **한양대학교**, **비바리퍼블리카(토스)**의 공식 앱 또는 제휴 서비스가 아니며, 해당 기관·기업의 공식 로고, 워드마크, 캐릭터, 브랜드 이미지를 일체 복제하거나 포함하지 않습니다.
- 외부 지도·택시 호출 연결은 사용자의 편의를 위한 단순 텍스트 링크(`map.kakao.com`) 및 모바일 URL 스킴(`kakaot://`) 호출에 한정됩니다.
- ERICA 캠퍼스 셔틀 시간표(`src/data/shuttleSchedule.json`)는 공공 교통 안내 목적의 시각 표를 정형화한 JSON 데이터로 사용하며, 실제 배차 변경 시 교내 공식 안내를 우선합니다.

---

## 5. 법적·윤리적 운영 원칙 및 시연 안전성

- **여객자동차 운수사업법 준수**: 본 서비스는 승객 간 실제 미터기 운임을 영리 목적 없이 **순수 1/N으로 균등 분담**하는 자발적 편의 동승을 지원하며, 플랫폼 중개 수수료를 **0원**으로 유지합니다.
- **시연용 모의 결제 & 개인정보 비저장**: 결제창(120% 선결제), 1회용 가상카드(`4000 00` 시연 프리픽스), 영수증 OCR 정산 화면은 실제 PG·카드사와 연동되지 않는 **발표 시연용 시뮬레이션**입니다. 실제 카드번호, 계좌번호, 주민등록번호, 전화번호, 실명, 영수증 원본 이미지를 서버나 DB에 수집·저장하지 않습니다.
