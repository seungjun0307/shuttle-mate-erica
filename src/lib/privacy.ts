/**
 * 개인정보 보호(PII 최소화 및 마스킹) 유틸리티
 * 강의 보안 가이드(개인정보법·데이터 최소화)에 따라 화면/로그에 원문 이메일·전화번호를 직접 노출하지 않습니다.
 */

const HANYANG_EMAIL_PATTERN = /^[\w.+-]+@hanyang\.ac\.kr$/i;
const GENERIC_EMAIL_PATTERN = /^[\w.+-]+@([\w-]+\.)+[a-zA-Z]{2,}$/;

export function isHanyangEmail(email: string): boolean {
  return HANYANG_EMAIL_PATTERN.test(email.trim());
}

/**
 * 이메일 앞 2글자만 남기고 나머지를 마스킹합니다.
 * 예: "litunes@hanyang.ac.kr" -> "li***@hanyang.ac.kr"
 */
export function maskEmail(email: string): string {
  const trimmed = email.trim();
  if (!GENERIC_EMAIL_PATTERN.test(trimmed)) {
    return "***@hanyang.ac.kr";
  }
  const [localPart, domain] = trimmed.split("@");
  if (!localPart || !domain) {
    return "***@hanyang.ac.kr";
  }
  const visible = localPart.slice(0, Math.min(2, localPart.length));
  return `${visible}***@${domain}`;
}
