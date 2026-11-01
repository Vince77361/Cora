// Cora 아이콘(11/1 리디자인 2차: 밝은 초록 원 · 흰 C · 민트 점). 파비콘(app/icon.svg)·홈 화면 아이콘(app/apple-icon.png)과 같은 모양이다.
export function CoraIcon({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <circle cx="50" cy="50" r="50" style={{ fill: 'hsl(var(--primary))' }} />
      <path
        d="M62.2 33.3A20.7 20.7 0 1 0 62.2 66.7"
        fill="none"
        style={{ stroke: 'hsl(var(--card))' }}
        strokeWidth="10.4"
        strokeLinecap="round"
      />
      <circle cx="64.7" cy="50" r="6.2" style={{ fill: 'hsl(var(--primary-soft))' }} />
    </svg>
  );
}
