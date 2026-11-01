import type { Config } from 'tailwindcss';

// 색은 app/globals.css의 CSS 변수(HSL 채널)에서 온다. 값은 docs/design/DESIGN.md에 이유와 함께 있다.
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`;
const pair = (name: string) => ({ DEFAULT: token(name), foreground: token(`${name}-foreground`) });

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './features/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: { DEFAULT: token('border'), strong: token('border-strong') },
        input: token('input'),
        ring: token('ring'),
        background: token('background'),
        foreground: { DEFAULT: token('foreground'), 2: token('foreground-2') },
        card: pair('card'),
        popover: pair('card'),
        primary: {
          ...pair('primary'),
          hover: token('primary-hover'),
          deep: token('primary-deep'),
          ink: token('primary-ink'),
          line: token('primary-line'),
          soft: token('primary-soft'),
          mid: token('primary-mid'),
        },
        secondary: { DEFAULT: token('secondary'), foreground: token('foreground') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        subtle: token('subtle'),
        faint: token('faint'),
        accent: {
          DEFAULT: token('accent'),
          strong: token('accent-strong'),
          foreground: token('primary'),
        },
        destructive: {
          DEFAULT: token('destructive'),
          bright: token('destructive-bright'),
          soft: token('destructive-soft'),
          foreground: token('primary-foreground'),
        },
        warning: { DEFAULT: token('warning'), soft: token('warning-soft') },
        orange: { DEFAULT: token('orange'), soft: token('orange-soft') },
        info: { DEFAULT: token('info'), soft: token('info-soft') },
        ai: { DEFAULT: token('ai'), soft: token('ai-soft') },
        mark: { DEFAULT: token('mark'), soft: token('mark-soft'), deep: token('mark-deep') },
        table: token('table'),
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        xl: 'calc(var(--radius) + 6px)',
      },
      fontFamily: { sans: ['var(--font-ui)'] },
      boxShadow: {
        sm: '0 1px 2px hsl(228 10% 10% / 0.06)',
        md: '0 10px 28px -6px hsl(228 10% 10% / 0.18)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-in-right': {
          from: { transform: 'translateX(100%)' },
          to: { transform: 'translateX(0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 150ms ease-out',
        'slide-in-right': 'slide-in-right 200ms ease-out',
      },
    },
  },
  plugins: [],
} satisfies Config;
