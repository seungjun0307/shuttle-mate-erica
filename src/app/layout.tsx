import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { UserSessionProvider } from "@/components/auth/UserSessionProvider";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ToastProvider } from "@/components/ui/ToastProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "셔틀메이트 ERICA — 한대앞역 ↔ 캠퍼스 실시간 택시 동승",
  description:
    "한양대학교 ERICA 셔틀 실시간 카운트다운과 1/N 안심 택시 동승 매칭 웹 애플리케이션",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F7F5F0" },
    { media: "(prefers-color-scheme: dark)", color: "#111110" },
  ],
};

const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('shuttle_mate_theme_v1');var d=s?s==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Pretendard Variable (SIL Open Font License 1.1) */}
        <link
          rel="stylesheet"
          as="style"
          crossOrigin="anonymous"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body className="min-h-screen bg-sand-100 font-sans text-ink-900 antialiased selection:bg-sand-200 selection:text-ink-900">
        <ThemeProvider>
          <ToastProvider>
            <UserSessionProvider>{children}</UserSessionProvider>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
