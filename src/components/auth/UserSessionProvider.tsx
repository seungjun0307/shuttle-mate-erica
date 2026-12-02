"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { isHanyangEmail, maskEmail } from "@/lib/privacy";
import { computeEffectiveTrust, fetchUserTrustBonus } from "@/lib/trust";

export interface UserSessionProfile {
  userId: string;
  nickname: string;
  maskedEmail: string;
  /** 실효 신뢰점수 = baseTrustScore + 서버 누적 가산점(매너 평가 등) */
  trustScore: number;
  baseTrustScore: number;
  verified: boolean;
}

interface UserSessionContextValue {
  user: UserSessionProfile;
  ready: boolean;
  refreshTrust: () => Promise<void>;
  updateProfile: (params: {
    nickname: string;
    email?: string;
  }) => { ok: boolean; error?: string };
  switchDemoPersona: (persona: {
    userId: string;
    nickname: string;
    email: string;
    trustScore: number;
  }) => void;
}

const SESSION_STORAGE_KEY = "shuttle_mate_erica_session_v1";
const TRUST_SYNC_INTERVAL_MS = 8000;

const DEFAULT_FALLBACK_PROFILE: UserSessionProfile = {
  userId: "erica_guest",
  nickname: "에리카학우",
  maskedEmail: "er***@hanyang.ac.kr",
  trustScore: 39,
  baseTrustScore: 39,
  verified: true,
};

export const DEMO_PERSONAS = [
  {
    userId: "erica_seungjun",
    nickname: "승준(6조팀장)",
    email: "seungjun@hanyang.ac.kr",
    trustScore: 44,
  },
  {
    userId: "erica_jiwoo",
    nickname: "지우(프론트)",
    email: "jiwoo@hanyang.ac.kr",
    trustScore: 41,
  },
  {
    userId: "erica_juno",
    nickname: "준오(백엔드)",
    email: "juno@hanyang.ac.kr",
    trustScore: 40,
  },
  {
    userId: "erica_seongtae",
    nickname: "성태(QA발표)",
    email: "seongtae@hanyang.ac.kr",
    trustScore: 42,
  },
] as const;

const UserSessionContext = createContext<UserSessionContextValue | null>(null);

function createRandomTabProfile(): UserSessionProfile {
  const randomSuffix = Math.floor(100 + Math.random() * 900);
  return {
    userId: `erica_${randomSuffix}`,
    nickname: `에리카학우${randomSuffix}`,
    maskedEmail: `hy***@hanyang.ac.kr`,
    trustScore: 39,
    baseTrustScore: 39,
    verified: true,
  };
}

export function UserSessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserSessionProfile>(DEFAULT_FALLBACK_PROFILE);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<UserSessionProfile>;
        if (parsed.userId && parsed.nickname) {
          const savedTrust =
            typeof parsed.trustScore === "number" ? parsed.trustScore : 39;
          setUser({
            userId: parsed.userId,
            nickname: parsed.nickname,
            maskedEmail: parsed.maskedEmail ?? "hy***@hanyang.ac.kr",
            trustScore: savedTrust,
            baseTrustScore:
              typeof parsed.baseTrustScore === "number"
                ? parsed.baseTrustScore
                : savedTrust,
            verified: Boolean(parsed.verified ?? true),
          });
          setReady(true);
          return;
        }
      }
      const fresh = createRandomTabProfile();
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(fresh));
      setUser(fresh);
    } catch {
      setUser(createRandomTabProfile());
    } finally {
      setReady(true);
    }
  }, []);

  const persist = useCallback((next: UserSessionProfile) => {
    setUser(next);
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // sessionStorage가 차단된 환경에서는 메모리 상태로만 유지
    }
  }, []);

  const syncTrust = useCallback(
    async (signal?: AbortSignal) => {
      const targetUserId = user.userId;
      const baseTrust = user.baseTrustScore;
      const bonus = await fetchUserTrustBonus(targetUserId, signal);
      if (bonus === null) return;
      const effective = computeEffectiveTrust(baseTrust, bonus);

      setUser((prev) => {
        if (prev.userId !== targetUserId || prev.trustScore === effective) {
          return prev;
        }
        const next = { ...prev, trustScore: effective };
        try {
          window.sessionStorage.setItem(
            SESSION_STORAGE_KEY,
            JSON.stringify(next)
          );
        } catch {
          // 무시
        }
        return next;
      });
    },
    [user.userId, user.baseTrustScore]
  );

  // 서버 누적 신뢰점수(매너 평가 등)를 주기적으로 · 포커스 복귀 시 동기화
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void syncTrust(controller.signal);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncTrust(controller.signal);
      }
    }, TRUST_SYNC_INTERVAL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void syncTrust(controller.signal);
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, syncTrust]);

  const refreshTrust = useCallback(async () => {
    await syncTrust();
  }, [syncTrust]);

  const updateProfile = useCallback(
    ({ nickname, email }: { nickname: string; email?: string }) => {
      const trimmedNick = nickname.replace(/[<>]/g, "").trim();
      if (trimmedNick.length < 2 || trimmedNick.length > 16) {
        return {
          ok: false,
          error: "닉네임은 2~16자 이내로 입력해 주세요.",
        };
      }

      let nextMasked = user.maskedEmail;
      let nextVerified = user.verified;

      if (email && email.trim().length > 0) {
        if (!isHanyangEmail(email)) {
          return {
            ok: false,
            error: "한양대 학교 이메일(@hanyang.ac.kr) 형식으로 입력해 주세요.",
          };
        }
        nextMasked = maskEmail(email);
        nextVerified = true;
      }

      persist({
        ...user,
        nickname: trimmedNick,
        maskedEmail: nextMasked,
        verified: nextVerified,
      });

      return { ok: true };
    },
    [persist, user]
  );

  const switchDemoPersona = useCallback(
    (persona: {
      userId: string;
      nickname: string;
      email: string;
      trustScore: number;
    }) => {
      persist({
        userId: persona.userId,
        nickname: persona.nickname,
        maskedEmail: maskEmail(persona.email),
        trustScore: persona.trustScore,
        baseTrustScore: persona.trustScore,
        verified: true,
      });
    },
    [persist]
  );

  return (
    <UserSessionContext.Provider
      value={{ user, ready, refreshTrust, updateProfile, switchDemoPersona }}
    >
      {children}
    </UserSessionContext.Provider>
  );
}

export function useUserSession(): UserSessionContextValue {
  const ctx = useContext(UserSessionContext);
  if (!ctx) {
    throw new Error(
      "useUserSession은 UserSessionProvider 내부에서만 사용할 수 있습니다."
    );
  }
  return ctx;
}
