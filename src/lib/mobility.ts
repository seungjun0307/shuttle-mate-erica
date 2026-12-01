/**
 * 한양대 ERICA 주요 승하차 거점 좌표 · 주소 · 카카오맵/카카오 T 연동 헬퍼
 * 저작권 준수: 공식 로고 이미지 없이 표준 공개 URL Scheme과 좌표 텍스트만 사용합니다.
 */

export interface CampusLandmark {
  name: string;
  address: string;
  lat: number;
  lng: number;
  category: "station" | "campus";
}

export const ERICA_LANDMARKS: readonly CampusLandmark[] = [
  {
    name: "한대앞역 2번 출구",
    address: "경기도 안산시 상록구 충장로 337 한대앞역 2번 출구 택시승강장",
    lat: 37.3097,
    lng: 126.8535,
    category: "station",
  },
  {
    name: "중앙역 1번 출구",
    address: "경기도 안산시 단원구 중앙대로 918 중앙역 1번 출구",
    lat: 37.3159,
    lng: 126.8386,
    category: "station",
  },
  {
    name: "셔틀콕",
    address: "경기도 안산시 상록구 한양대학로 55 한양대학교 ERICA 셔틀콕",
    lat: 37.2975,
    lng: 126.8378,
    category: "campus",
  },
  {
    name: "제1공학관",
    address: "경기도 안산시 상록구 한양대학로 55 한양대학교 ERICA 제1공학관",
    lat: 37.2966,
    lng: 126.8343,
    category: "campus",
  },
  {
    name: "융합교육관",
    address: "경기도 안산시 상록구 한양대학로 55 한양대학교 ERICA 융합교육관",
    lat: 37.2979,
    lng: 126.8355,
    category: "campus",
  },
  {
    name: "창의인재원 기숙사",
    address: "경기도 안산시 상록구 한양대학로 55 한양대학교 ERICA 창의인재원",
    lat: 37.2943,
    lng: 126.8396,
    category: "campus",
  },
] as const;

export function resolveLandmark(label: string): CampusLandmark {
  const normalized = label.replace(/\s+/g, "");
  const matched = ERICA_LANDMARKS.find((item) => {
    const target = item.name.replace(/\s+/g, "");
    return normalized.includes(target) || target.includes(normalized);
  });

  if (matched) {
    return matched;
  }

  return {
    name: label,
    address: `경기도 안산시 상록구 한양대학로 55 ${label}`,
    lat: 37.2975,
    lng: 126.8378,
    category: "campus",
  };
}

/**
 * 카카오맵 길찾기/목적지 바로가기 링크 (모바일 앱 + 데스크톱 웹 모두 지원)
 */
export function buildKakaoMapDestinationUrl(destinationLabel: string): string {
  const landmark = resolveLandmark(destinationLabel);
  const encodedName = encodeURIComponent(landmark.name);
  return `https://map.kakao.com/link/to/${encodedName},${landmark.lat},${landmark.lng}`;
}

export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * 클립보드 복사 유틸 (HTTPS Clipboard API + 구형 브라우저 안전한 폴백)
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback below
    }
  }

  if (typeof document === "undefined") return false;

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export const KAKAO_T_URL_SCHEME = "kakaot://";
