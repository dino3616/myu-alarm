/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./App.tsx", "./components/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        ink: "#111111",
        surface: "#1c1c1c",
        line: "#333333",
        myu: "#ffd166",
        ring: "#ff6b6b",
        guard: "#4ecdc4",
        done: "#7bd88a",
        muted: "#bbbbbb",
      },
    },
  },
  plugins: [],
};
