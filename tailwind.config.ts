import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "Pretendard Variable",
          "Pretendard",
          "-apple-system",
          "BlinkMacSystemFont",
          "system-ui",
          "Roboto",
          "Helvetica Neue",
          "Segoe UI",
          "Apple SD Gothic Neo",
          "Noto Sans KR",
          "Malgun Gothic",
          "sans-serif",
        ],
      },
      colors: {
        sand: {
          50: "#FDFCF9",
          100: "#F7F5F0",
          200: "#ECE8DF",
          300: "#DDD7CA",
          400: "#C5BEB0",
        },
        ink: {
          900: "#191918",
          850: "#1F1F1E",
          700: "#3D3C39",
          500: "#6F6D67",
          400: "#9A978F",
        },
        accent: {
          blue: "#2B59C3",
          amber: "#E07A5F",
          sage: "#819885",
          emerald: "#10B981",
        },
      },
      boxShadow: {
        bento:
          "0 4px 20px -2px rgba(28, 25, 23, 0.04), 0 2px 6px -1px rgba(28, 25, 23, 0.02)",
        "bento-hover":
          "0 12px 28px -4px rgba(28, 25, 23, 0.07), 0 4px 10px -2px rgba(28, 25, 23, 0.03)",
        floating:
          "0 14px 34px -6px rgba(25, 25, 24, 0.24), 0 4px 12px -2px rgba(25, 25, 24, 0.12)",
      },
      keyframes: {
        "toast-in": {
          "0%": { opacity: "0", transform: "translate(-50%, 14px) scale(0.96)" },
          "100%": { opacity: "1", transform: "translate(-50%, 0) scale(1)" },
        },
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "toast-in": "toast-in 0.24s cubic-bezier(0.16, 1, 0.3, 1) forwards",
        "fade-up": "fade-up 0.32s cubic-bezier(0.16, 1, 0.3, 1) forwards",
      },
    },
  },
  plugins: [],
};

export default config;
