'use client';
// 카드 편집 화면 부품: 글꼴·글자수·카드 수 선택기와 드래그로 요소를 옮기는 미리보기.
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  CARD_FONTS,
  type CardFont,
  type Draft,
  type Layer,
  type Slide,
} from '@/features/card-editor/utils/model';
import {
  applyCardFont,
  moveLayerBy,
  updateLayer,
  orderedLayers,
} from '@/features/card-editor/utils/layers';
import { fontFaceCss } from '@/features/card-editor/utils/card-fonts-browser';
import { Select } from '@/components/ui/select';

/** 미리보기가 PNG와 같은 글꼴로 보이도록 번들 글꼴 @font-face를 페이지에 넣는다 (D04). */
export function CardFontFaces() {
  return <style>{fontFaceCss()}</style>;
}

/** D119/D64: 권장 글자수 대비 현재 글자수. 넘으면 주황으로 경고만 하고 막지 않는다. */
export function CharCount({ value, max }: { value: string; max: number }) {
  const n = Array.from(value).length,
    over = n > max;
  return (
    <small
      aria-live="polite"
      style={{
        display: 'block',
        textAlign: 'right',
        fontSize: 12,
        color: over ? 'hsl(var(--warning))' : 'hsl(var(--muted-foreground))',
        fontWeight: over ? 600 : 400,
      }}
    >
      {n}/{max}자{over ? ' · 권장 길이를 넘으면 글자가 작아질 수 있어요' : ''}
    </small>
  );
}

/** D04/D120: 번들 글꼴만 고르고 이 카드 또는 모든 카드에 적용한다. 이름은 각자 그 글꼴로 보여 준다. */
export function CardFontPicker({
  draft,
  selected,
  disabled,
  onChange,
}: {
  draft: Draft;
  selected: number;
  disabled: boolean;
  onChange: (d: Draft) => void;
}) {
  const [scope, setScope] = useState<'card' | 'all'>('all');
  const current =
    scope === 'card'
      ? (draft.slides[selected]?.style?.font ?? draft.design?.font ?? 'sans')
      : (draft.design?.font ?? 'sans');
  // 적용 범위는 라디오를 그대로 두되 세그먼트 모양으로(줄바꿈 없이 한 줄).
  return (
    <fieldset
      style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 6, gridColumn: 'span 2' }}
      disabled={disabled}
    >
      <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>글꼴</legend>
      <div
        style={{
          display: 'inline-flex',
          gap: 2,
          padding: 3,
          borderRadius: 10,
          background: 'rgba(118,118,128,.12)',
          justifySelf: 'start',
        }}
      >
        {(['card', 'all'] as const).map(v => (
          <label
            key={v}
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              whiteSpace: 'nowrap',
              padding: '5px 12px',
              borderRadius: 8,
              fontSize: 13,
              fontWeight: scope === v ? 600 : 500,
              cursor: 'pointer',
              background: scope === v ? 'hsl(var(--card))' : 'transparent',
              color: scope === v ? 'hsl(var(--primary))' : 'hsl(var(--muted-foreground))',
              boxShadow: scope === v ? '0 1px 3px rgba(0,0,0,.08)' : 'none',
              margin: 0,
            }}
          >
            <input
              type="radio"
              name="card-font-scope"
              checked={scope === v}
              onChange={() => setScope(v)}
              style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
            />
            {v === 'card' ? `이 카드만 (${selected + 1}번)` : '전체 카드'}
          </label>
        ))}
      </div>
      <Select
        aria-label="서체"
        value={current}
        onChange={e =>
          onChange(
            applyCardFont(
              draft,
              e.target.value as CardFont,
              scope === 'card' ? { card: selected } : { all: true }
            )
          )
        }
      >
        {CARD_FONTS.map(f => (
          <option key={f.id} value={f.id} style={{ fontFamily: f.family }}>
            {f.label} · 점심시간, 오늘도 짧죠
          </option>
        ))}
      </Select>
    </fieldset>
  );
}

/** F020: 자료로 만들 때의 카드 수. 자동(문단마다 한 장)이거나 정한 숫자. */
export function CardCountPicker({
  value,
  onChange,
}: {
  value: 'auto' | number;
  onChange: (v: 'auto' | number) => void;
}) {
  return (
    <label
      style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, whiteSpace: 'nowrap' }}
    >
      카드 장수
      <Select
        style={{ whiteSpace: 'normal' }}
        aria-label="카드 장수"
        value={String(value)}
        onChange={e => onChange(e.target.value === 'auto' ? 'auto' : Number(e.target.value))}
      >
        <option value="auto">자동 (자료 문단 수대로)</option>
        {Array.from({ length: 10 }, (_, i) => i + 3).map(n => (
          <option key={n} value={n}>
            {n}장 (표지·마무리 포함)
          </option>
        ))}
      </Select>
    </label>
  );
}

type Preview = {
  url: string;
  height: number;
  regions: {
    headline: { x: number; y: number; w: number; h: number };
    body: { x: number; y: number; w: number; h: number };
  };
};
/**
 * D63/F023: 카드 미리보기. 제목·본문을 누르면 입력칸으로 가고, 요소는 끌어서 옮기고(그룹은 함께)
 * 모서리 손잡이로 키운다. 잠기거나 숨긴 요소에는 손잡이가 없다.
 */
export function CardCanvas({
  preview,
  slide,
  disabled,
  onLayers,
  onEditText,
}: {
  preview: Preview;
  slide: Slide;
  disabled: boolean;
  onLayers: (s: Slide) => void;
  onEditText?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null),
    [drag, setDrag] = useState<{
      id: string;
      mode: 'move' | 'size';
      x: number;
      y: number;
      dx: number;
      dy: number;
    } | null>(null),
    [error, setError] = useState('');
  // D66: 글자 요소를 두 번 누르면 그 자리에서 바로 입력한다.
  const [typing, setTyping] = useState<{ id: string; text: string } | null>(null);
  const commit = () => {
    if (!typing) return;
    const t = typing;
    setTyping(null);
    try {
      onLayers(updateLayer(slide, t.id, { text: t.text }));
      setError('');
    } catch (x) {
      setError((x as Error).message);
    }
  };
  const pct = (n: number, of: number) => `${(n / of) * 100}%`;
  const scale = () => 1080 / (box.current?.clientWidth || 1080);
  // 레이아웃 리뉴얼(10/31): 입력칸이 사이드바의 다른 탭에 숨어 있을 수 있어 먼저 그 탭을 열고 다음 그림 때 옮긴다.
  const focus = (label: string) => {
    onEditText?.();
    requestAnimationFrame(() => focusNow(label));
  };
  const focusNow = (label: string) => {
    const el = document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  const start = (e: ReactPointerEvent, l: Layer, mode: 'move' | 'size') => {
    if (disabled || l.locked) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ id: l.id, mode, x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
  };
  const moveTo = (e: ReactPointerEvent) => {
    if (!drag) return;
    setDrag({ ...drag, dx: (e.clientX - drag.x) * scale(), dy: (e.clientY - drag.y) * scale() });
  };
  const end = () => {
    if (!drag) return;
    const { id, mode, dx, dy } = drag;
    setDrag(null);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    try {
      const l = slide.layers!.find(x => x.id === id)!;
      onLayers(
        mode === 'move'
          ? moveLayerBy(slide, id, Math.round(dx), Math.round(dy))
          : updateLayer(slide, id, {
              w: Math.max(10, Math.round(l.w + dx)),
              h: Math.max(10, Math.round(l.h + dy)),
            })
      );
      setError('');
    } catch (x) {
      setError((x as Error).message);
    }
  };
  const layers = orderedLayers(slide).filter(l => !l.hidden);
  const group = (l: Layer) =>
    drag &&
    (l.id === drag.id ||
      (l.groupId && l.groupId === slide.layers?.find(x => x.id === drag.id)?.groupId));
  return (
    <div>
      <div
        ref={box}
        style={{ position: 'relative' }}
        onPointerMove={moveTo}
        onPointerUp={end}
        onPointerCancel={() => setDrag(null)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={preview.url}
          alt="선택한 카드 전체 미리보기"
          style={{ display: 'block', width: '100%', height: 'auto' }}
        />
        {(['headline', 'body'] as const).map(k => {
          const r = preview.regions[k];
          return (
            <button
              key={k}
              type="button"
              aria-label={k === 'headline' ? '카드 제목 고치기' : '카드 본문 고치기'}
              title={k === 'headline' ? '제목 고치기' : '본문 고치기'}
              onClick={() => focus(k === 'headline' ? '카드 제목' : '카드 본문')}
              style={{
                position: 'absolute',
                left: pct(r.x, 1080),
                top: pct(r.y, preview.height),
                width: pct(r.w, 1080),
                height: pct(r.h, preview.height),
                background: 'transparent',
                border: '1px dashed transparent',
                cursor: 'text',
              }}
              onMouseEnter={e => (e.currentTarget.style.borderColor = 'hsl(var(--primary) / 0.53)')}
              onMouseLeave={e => (e.currentTarget.style.borderColor = 'transparent')}
            />
          );
        })}
        {layers.map(l => {
          const moving = group(l),
            dx = moving && drag?.mode === 'move' ? drag.dx : 0,
            dy = moving && drag?.mode === 'move' ? drag.dy : 0,
            dw = drag?.id === l.id && drag.mode === 'size' ? drag.dx : 0,
            dh = drag?.id === l.id && drag.mode === 'size' ? drag.dy : 0;
          return (
            <div
              key={l.id}
              role="button"
              tabIndex={0}
              aria-label={`요소 옮기기: ${l.type === 'text' ? (l.text ?? '').slice(0, 20) : l.type}`}
              onPointerDown={e => start(e, l, 'move')}
              onDoubleClick={() => {
                if (l.type === 'text' && !l.locked && !disabled)
                  setTyping({ id: l.id, text: l.text ?? '' });
              }}
              style={{
                position: 'absolute',
                left: pct(l.x + dx, 1080),
                top: pct(l.y + dy, preview.height),
                width: pct(Math.max(10, l.w + dw), 1080),
                height: pct(Math.max(10, l.h + dh), preview.height),
                outline: `1px ${l.locked ? 'dotted hsl(var(--subtle))' : 'solid hsl(var(--primary))'}`,
                cursor: l.locked ? 'not-allowed' : 'move',
                touchAction: l.locked ? 'auto' : 'none',
                transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined,
              }}
            >
              {typing?.id === l.id && (
                <textarea
                  aria-label="글자 요소 바로 고치기"
                  autoFocus
                  onFocus={e => e.currentTarget.select()}
                  value={typing.text}
                  maxLength={500}
                  onPointerDown={e => e.stopPropagation()}
                  onChange={e => setTyping({ id: l.id, text: e.target.value })}
                  onBlur={commit}
                  onKeyDown={e => {
                    if (e.key === 'Escape') setTyping(null);
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit();
                  }}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    font: 'inherit',
                    fontSize: 14,
                    background: 'hsl(var(--card) / 0.95)',
                    border: '2px solid hsl(var(--primary))',
                    resize: 'none',
                    zIndex: 2,
                  }}
                />
              )}
              {!l.locked && (
                <span
                  aria-label="크기 조절"
                  role="button"
                  onPointerDown={e => start(e, l, 'size')}
                  style={{
                    position: 'absolute',
                    right: -6,
                    bottom: -6,
                    width: 12,
                    height: 12,
                    background: 'hsl(var(--primary))',
                    borderRadius: 2,
                    cursor: 'nwse-resize',
                    touchAction: 'none',
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      <small
        style={{
          display: 'block',
          marginTop: 12,
          color: 'rgba(60,60,67,.78)',
          fontSize: 13,
          lineHeight: 1.5,
          textAlign: 'center',
        }}
      >
        카드 위 제목·본문을 누르면 그 입력칸으로 갑니다. 글자 요소는 두 번 누르면 바로 고칩니다.
        요소는 끌어서 옮기고 모서리로 크기를 바꿉니다. 묶은 요소는 함께 움직입니다.
      </small>
      {error && (
        <p role="alert" style={{ color: 'hsl(var(--destructive))', margin: 0 }}>
          {error}
        </p>
      )}
    </div>
  );
}
