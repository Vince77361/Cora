'use client';
import { useEffect, useRef } from 'react';

/** 버튼 하나로 접어 두는 작은 메뉴. 바깥을 누르거나 Esc, 항목을 고르면 닫힌다(브라우저 기본 details 라 키보드로도 열린다). */
export function Menu({
  label,
  children,
  align = 'start',
  className = '',
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  align?: 'start' | 'end';
  className?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (e: Event) => {
      const d = ref.current;
      if (d?.open && !d.contains(e.target as Node)) d.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      const d = ref.current;
      if (e.key === 'Escape' && d?.open) {
        d.open = false;
        d.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details
      ref={ref}
      className={['cora-menu', align === 'end' ? 'cora-menu-end' : '', className]
        .filter(Boolean)
        .join(' ')}
      onClick={e => {
        const t = e.target as HTMLElement;
        if (ref.current && t.closest('.cora-menu-list button:not(:disabled), .cora-menu-list a'))
          ref.current.open = false;
      }}
    >
      <summary>{label}</summary>
      <div className="cora-menu-list">{children}</div>
    </details>
  );
}

/** 메뉴 항목: 굵은 이름 한 줄과 옅은 설명 한 줄. */
export function MenuItem({
  title,
  detail,
  ...rest
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest}>
      <span>{title}</span>
      {detail && <small>{detail}</small>}
    </button>
  );
}
