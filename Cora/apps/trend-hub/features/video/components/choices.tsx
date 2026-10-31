'use client';
// 하나 고르기(유비 10/31 better-interface): 브라우저 라디오라 Tab 한 번에 들어가고 화살표로 옮겨 다닌다.
// 고른 칸은 옅은 초록 + 테두리 + ✓로 보여 주고, 꽉 찬 초록은 그 화면의 주 버튼 하나에만 남긴다.
import React, { useId } from 'react';
import s from './editor.module.css';

export interface Choice<T extends string> {
  id: T;
  label: React.ReactNode;
  disabled?: boolean;
}

export function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <div className={s.choices} role="radiogroup" aria-label={label}>
      {options.map(o => (
        <label key={o.id} className={s.choice}>
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={o.id === value}
            disabled={disabled || o.disabled}
            onChange={() => onChange(o.id)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}
