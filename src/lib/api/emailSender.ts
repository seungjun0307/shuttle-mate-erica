import nodemailer from "nodemailer";
import { RoomDomainError } from "../rooms/types";

export interface OtpDeliveryResult {
  delivered: boolean;
  demoCode?: string;
}

function buildOtpHtml(code: string): string {
  return `<div style="font-family:sans-serif;max-width:460px;padding:20px;border:1px solid #e5e0d5;border-radius:16px">
    <h2 style="margin:0 0 8px">셔틀메이트 ERICA 학교 인증</h2>
    <p style="color:#555;font-size:14px">아래 6자리 인증번호를 5분 이내에 입력해 주세요. 인증 완료 후 이메일 원문은 저장하지 않고 즉시 폐기됩니다.</p>
    <div style="margin:16px 0;padding:14px;background:#f7f5f0;border-radius:12px;font-size:24px;font-weight:700;letter-spacing:6px;text-align:center">${code}</div>
  </div>`;
}

/**
 * 한양대 이메일 OTP 발송 유틸리티:
 * 1) GMAIL_USER + GMAIL_APP_PASSWORD 설정 시 Gmail SMTP(nodemailer)로 실제 발송 (커스텀 도메인 불필요)
 * 2) RESEND_API_KEY 설정 시 Resend API로 발송
 * 3) 미설정/발송 제한 시 시연 모드(NEXT_PUBLIC_DEMO_MODE !== "false")면 demoCode 반환, 프로덕션은 Fail-Closed 차단
 */
export async function sendVerificationOtpEmail(
  recipientEmail: string,
  code: string
): Promise<OtpDeliveryResult> {
  const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";
  const gmailUser = process.env.GMAIL_USER?.trim();
  const gmailPass = process.env.GMAIL_APP_PASSWORD?.trim();

  if (gmailUser && gmailPass) {
    try {
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: gmailUser,
          pass: gmailPass.replace(/\s+/g, ""),
        },
      });
      await transporter.sendMail({
        from: `셔틀메이트 ERICA <${gmailUser}>`,
        to: recipientEmail,
        subject: "[셔틀메이트 ERICA] 한양대 학우 이메일 인증번호",
        html: buildOtpHtml(code),
      });
      return { delivered: true };
    } catch {
      if (isDemoMode) {
        return { delivered: false, demoCode: code };
      }
      throw new RoomDomainError(
        "INTERNAL_ERROR",
        "Gmail SMTP 인증 메일 발송 중 오류가 발생했습니다.",
        502
      );
    }
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    if (isDemoMode) {
      return { delivered: false, demoCode: code };
    }
    throw new RoomDomainError(
      "INTERNAL_ERROR",
      "학교 인증 메일 발송 설정이 완료되지 않았습니다. 관리자에게 문의해 주세요.",
      500
    );
  }

  const fromEmail =
    process.env.OTP_FROM_EMAIL?.trim() || "ShuttleMate ERICA <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [recipientEmail],
      subject: "[셔틀메이트 ERICA] 한양대 학우 이메일 인증번호",
      html: buildOtpHtml(code),
    }),
  });

  if (!res.ok) {
    if (isDemoMode) {
      return { delivered: false, demoCode: code };
    }
    throw new RoomDomainError(
      "INTERNAL_ERROR",
      "인증 메일 발송 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
      502
    );
  }

  return { delivered: true };
}
