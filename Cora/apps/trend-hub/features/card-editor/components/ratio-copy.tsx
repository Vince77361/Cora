'use client';
import { useState } from 'react';
import type { CardRatio } from '@/features/card-editor/utils/ratio-copy';
import { Select } from '@/components/ui/select';
export function RatioCopy({
  ratio,
  disabled,
  onCopy,
}: {
  ratio: CardRatio;
  disabled: boolean;
  onCopy: (ratio: CardRatio) => Promise<void>;
}) {
  const [target, setTarget] = useState<CardRatio>(ratio === '1:1' ? '4:5' : '1:1');
  return (
    <section className="ratio-copy">
      <h3 className="studio-subhead">다른 비율로 새 사본</h3>
      <div className="ratio-copy-row">
        <label>
          사본 비율
          <Select
            aria-label="사본 비율"
            disabled={disabled}
            value={target}
            onChange={e => setTarget(e.target.value as CardRatio)}
          >
            <option>1:1</option>
            <option>4:5</option>
            <option>9:16</option>
          </Select>
        </label>
        <button
          type="button"
          className="ratio-copy-btn"
          disabled={disabled || target === ratio}
          onClick={() => void onCopy(target)}
        >
          비율 사본 만들기
        </button>
      </div>
      <p>
        지금 편집 내용을 다른 비율의 새 사본으로 열어요. 원래 저장본은 그대로 남아요. 글이 넘치면
        사본을 열지 않으니, 그때는 글을 줄여 주세요. 사본에서는 사진이 글자를 가리지 않는지 한 번 더
        확인해 주세요.
      </p>
    </section>
  );
}
