'use client';
// D133 비활성 버튼은 사유 한 문장과 다음 행동 버튼을 항상 함께 그린다. 동작하지 않는 버튼을 활성으로 보이지 않는다.
import React from 'react';

export interface Gate {
  reason: string;
  next?: { label: string; onClick?: () => void; href?: string };
}
/** 조건 목록에서 처음 걸리는 사유를 고른다(없으면 null). */
export function firstGate(rules: [boolean, Gate][]): Gate | null {
  for (const [on, gate] of rules) if (on) return gate;
  return null;
}
export function GatedButton({
  gate,
  busy,
  className,
  onClick,
  children,
}: {
  gate: Gate | null;
  busy?: boolean;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <span className="gated">
      <button type="button" className={className} disabled={!!gate || busy} onClick={onClick}>
        {children}
      </button>
      {gate && (
        <span className="gated-reason" role="note">
          {gate.reason}
          {gate.next &&
            (gate.next.href ? (
              <a href={gate.next.href}>{gate.next.label}</a>
            ) : (
              <button type="button" onClick={gate.next.onClick}>
                {gate.next.label}
              </button>
            ))}
        </span>
      )}
    </span>
  );
}
