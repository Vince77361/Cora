import type { Config } from 'tailwindcss';
// shadcn/ui(10/31): CSS 변수 대신 Cora 기존 색을 그대로 이름에 붙인다. 앱 안의 --border·--muted 변수와 겹치지 않게.
export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './features/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: '#e5e8eb',
        input: '#e5e8eb',
        ring: '#205b4a',
        background: '#ffffff',
        foreground: '#191f28',
        primary: { DEFAULT: '#205b4a', foreground: '#ffffff' },
        secondary: { DEFAULT: '#f2f4f6', foreground: '#191f28' },
        muted: { DEFAULT: '#f2f4f6', foreground: '#4e5968' },
        accent: { DEFAULT: '#f2f8f5', foreground: '#205b4a' },
        card: { DEFAULT: '#ffffff', foreground: '#191f28' },
      },
      fontFamily: { sans: ['var(--font-ui)'] },
    },
  },
} satisfies Config;
