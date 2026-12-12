import type { Config } from "tailwindcss";

// Design tokens (shadcn-style: semantic names, single source of truth).
// NativeWind v4 reads this via Tailwind CSS v3.
export default {
  content: ["./app.tsx", "./components/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        ink: "#111111",
        surface: "#1c1c1c",
        raised: "#222222",
        control: "#2b2b2b",
        line: "#333333",
        "line-strong": "#555555",
        myu: "#ffd166",
        ring: "#ff6b6b",
        "ring-surface": "#4a1f1f",
        guard: "#4ecdc4",
        done: "#7bd88a",
        muted: "#bbbbbb",
        faint: "#666666",
        foreground: "#eeeeee",
      },
    },
  },
  plugins: [],
} satisfies Config;
