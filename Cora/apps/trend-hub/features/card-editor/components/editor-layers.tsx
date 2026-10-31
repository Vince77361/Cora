'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { Layer, LayerType, Slide } from '@/features/card-editor/utils/model';
import { MAX_LAYERS, CARD_FONTS, type CardFont } from '@/features/card-editor/utils/model';
import {
  addLayer,
  duplicateLayer,
  moveLayer,
  orderedLayers,
  removeLayer,
  toggleHidden,
  toggleLocked,
  updateLayer,
  groupLayers,
  ungroupLayers,
  reorderLayer,
  type LayerPatch,
} from '@/features/card-editor/utils/layers';

import {
  layerTextContrast,
  recommendedLayerTextColor,
} from '@/features/card-editor/utils/layer-text-color';
import { completeLayerImageUpload } from '@/features/card-editor/utils/layer-image-upload';
import { LayerTextInspection } from './layer-text-inspection';
import { fitLayerText, layerTextLayout } from '@/features/card-editor/utils/layer-text-fit';
import { Select } from '@/components/ui/select';
import {
  LAYER_EMPHASIS_DEFAULT,
  LAYER_FILL_DEFAULT,
  LAYER_PANEL_BACKGROUND,
  LAYER_TEXT_DEFAULT,
  LAYER_TEXT_LIGHT,
} from '@/features/card-editor/utils/layer-colors';

const KIND: Record<LayerType, string> = {
  text: '텍스트',
  image: '이미지',
  logo: '로고',
  shape: '도형',
};
const box = {
  display: 'grid',
  gap: 8,
  padding: 12,
  border: '1px solid hsl(var(--border-strong))',
  borderRadius: 12,
  background: 'hsl(var(--card))',
} as const;
const row = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } as const;
const btn = {
  padding: '4px 10px',
  border: '1px solid hsl(var(--input))',
  borderRadius: 8,
  background: LAYER_PANEL_BACKGROUND,
  cursor: 'pointer',
} as const;
const num = { width: 72 } as const;

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type))
      return reject(new Error('PNG, JPEG, WebP 사진만 올릴 수 있습니다.'));
    if (file.size > 290_000) return reject(new Error('사진은 290KB 이하만 올릴 수 있습니다.'));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('사진을 읽지 못했습니다.'));
    r.readAsDataURL(file);
  });
}

/** Layer list and property editor for one card. Every change goes through onChange with a new Slide. */
export function LayerPanel({
  slide,
  onChange,
  scopeKey = '',
  disabled = false,
  background,
  previewSvg,
  renderSlide,
}: {
  slide: Slide;
  onChange: (s: Slide) => void;
  scopeKey?: string;
  disabled?: boolean;
  background?: string | null;
  previewSvg?: string;
  renderSlide?: (s: Slide) => string;
}) {
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [dragId, setDragId] = useState('');
  const context = useRef({ slide, scopeKey, disabled });
  const uploadSequence = useRef(0);
  if (
    context.current.slide !== slide ||
    context.current.scopeKey !== scopeKey ||
    context.current.disabled !== disabled
  )
    uploadSequence.current++;
  context.current = { slide, scopeKey, disabled };
  useEffect(
    () => () => {
      uploadSequence.current++;
    },
    []
  );
  const layers = orderedLayers(slide).slice().reverse(); // front layer first
  const selected = layers.find(l => l.id === selectedId) ?? null;
  const recommendation = recommendedLayerTextColor(background);
  const contrast =
    selected?.type === 'text' && background
      ? layerTextContrast(selected.color ?? LAYER_TEXT_DEFAULT, background, selected.opacity ?? 1)
      : null;
  const textLayout = selected?.type === 'text' ? layerTextLayout(selected) : null;
  const run = (fn: () => Slide) => {
    try {
      onChange(fn());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '요소를 바꾸지 못했습니다.');
    }
  };
  const add = (type: LayerType) =>
    run(() => {
      const next = addLayer(
        slide,
        type,
        type === 'text' && recommendedLayerTextColor(background)
          ? { color: recommendedLayerTextColor(background)! }
          : {}
      );
      setSelectedId(next.layers!.find(l => !slide.layers?.some(o => o.id === l.id))!.id);
      return next;
    });
  async function pick(e: ChangeEvent<HTMLInputElement>, type: 'image' | 'logo') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || disabled) return;
    const sequence = ++uploadSequence.current;
    const isCurrent = () =>
      uploadSequence.current === sequence &&
      context.current.slide === slide &&
      context.current.scopeKey === scopeKey &&
      !context.current.disabled;
    try {
      const next = await completeLayerImageUpload(slide, type, () => readImage(file), isCurrent);
      if (!next) return;
      setSelectedId(next.layers!.find(l => !slide.layers?.some(o => o.id === l.id))!.id);
      onChange(next);
      setError('');
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : '사진을 추가하지 못했습니다.');
    }
  }
  const patch = (id: string, p: LayerPatch) => run(() => updateLayer(slide, id, p));
  const numField = (
    l: Layer,
    k: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'fontSize' | 'radius',
    label: string
  ) => (
    <label key={k} style={{ display: 'grid', gap: 2, fontSize: 13 }}>
      {label}
      <input
        type="number"
        aria-label={label}
        style={num}
        disabled={!!l.locked}
        value={l[k] ?? 0}
        onChange={e => {
          const n = e.currentTarget.valueAsNumber;
          if (Number.isFinite(n)) patch(l.id, { [k]: n });
        }}
      />
    </label>
  );
  return (
    <section aria-label="요소 레이어" style={box}>
      <h3 style={{ margin: 0, fontSize: 16 }}>
        요소 추가와 순서 ({layers.length}/{MAX_LAYERS})
      </h3>
      <div style={row} role="group" aria-label="요소 추가">
        <button type="button" style={btn} onClick={() => add('text')}>
          텍스트 추가
        </button>
        <button type="button" style={btn} onClick={() => add('shape')}>
          사각형 추가
        </button>
        <button
          type="button"
          style={btn}
          onClick={() =>
            run(() => {
              const next = addLayer(slide, 'shape', { shape: 'ellipse' });
              setSelectedId(next.layers!.find(l => !slide.layers?.some(o => o.id === l.id))!.id);
              return next;
            })
          }
        >
          원 추가
        </button>
        <button
          type="button"
          style={btn}
          onClick={() =>
            run(() => {
              const next = addLayer(slide, 'shape', { shape: 'line', h: 6, radius: 0 });
              setSelectedId(next.layers!.find(l => !slide.layers?.some(o => o.id === l.id))!.id);
              return next;
            })
          }
        >
          선 추가
        </button>
        <label style={btn}>
          이미지 추가
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="이미지 요소 사진 선택"
            hidden
            disabled={disabled}
            onChange={e => void pick(e, 'image')}
          />
        </label>
        <label style={btn}>
          로고 추가
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="로고 요소 사진 선택"
            hidden
            disabled={disabled}
            onChange={e => void pick(e, 'logo')}
          />
        </label>
      </div>
      {error && (
        <p role="alert" style={{ margin: 0, color: 'hsl(var(--destructive))' }}>
          {error}
        </p>
      )}
      {!layers.length && (
        <p style={{ margin: 0, color: 'hsl(var(--muted-foreground))' }}>
          아직 추가한 요소가 없습니다. 위 버튼으로 텍스트, 이미지, 로고, 도형을 카드 위에 올릴 수
          있습니다.
        </p>
      )}
      {layers.length > 1 && (
        <div style={row} role="group" aria-label="요소 묶기">
          <button
            type="button"
            style={btn}
            disabled={checked.length < 2}
            onClick={() =>
              run(() => {
                const n = groupLayers(slide, checked);
                setChecked([]);
                return n;
              })
            }
          >
            고른 요소 묶기 ({checked.length})
          </button>
          {selected?.groupId && (
            <button
              type="button"
              style={btn}
              onClick={() => run(() => ungroupLayers(slide, selected.id))}
            >
              선택한 묶음 풀기
            </button>
          )}
          <small style={{ color: 'hsl(var(--muted-foreground))' }}>
            왼쪽 칸에 체크해 묶고, 목록을 끌어서 앞뒤 순서를 바꿉니다.
          </small>
        </div>
      )}
      <ul
        aria-label="요소 목록"
        style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}
      >
        {layers.map((l, i) => {
          const name = `${KIND[l.type]} ${layers.length - i}${l.type === 'text' && l.text ? ` (${Array.from(l.text).slice(0, 8).join('')})` : ''}`;
          return (
            <li
              key={l.id}
              draggable={!disabled}
              onDragStart={() => setDragId(l.id)}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                if (dragId && dragId !== l.id)
                  run(() => reorderLayer(slide, dragId, layers.length - 1 - i));
                setDragId('');
              }}
              style={{
                ...row,
                padding: 4,
                borderRadius: 8,
                background: l.id === selectedId ? 'hsl(var(--accent-strong))' : 'transparent',
                opacity: l.hidden ? 0.55 : 1,
                cursor: 'grab',
                borderLeft: l.groupId ? '3px solid hsl(var(--primary))' : undefined,
              }}
            >
              <input
                type="checkbox"
                aria-label={`${name} 묶을 요소로 고르기`}
                checked={checked.includes(l.id)}
                onChange={e =>
                  setChecked(c => (e.target.checked ? [...c, l.id] : c.filter(x => x !== l.id)))
                }
              />
              <button
                type="button"
                style={{ ...btn, flex: 1, textAlign: 'left' }}
                aria-pressed={l.id === selectedId}
                aria-label={`${name} 선택`}
                onClick={() => setSelectedId(l.id)}
              >
                {name}
                {l.groupId ? ' · 묶음' : ''}
                {l.locked ? ' 잠김' : ''}
                {l.hidden ? ' 숨김' : ''}
              </button>
              <button
                type="button"
                style={btn}
                aria-label={`${name} 앞으로`}
                disabled={i === 0}
                onClick={() => run(() => moveLayer(slide, l.id, 'up'))}
              >
                위로
              </button>
              <button
                type="button"
                style={btn}
                aria-label={`${name} 뒤로`}
                disabled={i === layers.length - 1}
                onClick={() => run(() => moveLayer(slide, l.id, 'down'))}
              >
                아래로
              </button>
              <button
                type="button"
                style={btn}
                aria-label={`${name} 복제`}
                disabled={layers.length >= MAX_LAYERS}
                onClick={() => run(() => duplicateLayer(slide, l.id))}
              >
                복제
              </button>
              <button
                type="button"
                style={btn}
                aria-label={`${name} ${l.hidden ? '보이기' : '숨기기'}`}
                onClick={() => run(() => toggleHidden(slide, l.id))}
              >
                {l.hidden ? '보이기' : '숨기기'}
              </button>
              <button
                type="button"
                style={btn}
                aria-label={`${name} ${l.locked ? '잠금 해제' : '잠그기'}`}
                onClick={() => run(() => toggleLocked(slide, l.id))}
              >
                {l.locked ? '잠금 해제' : '잠그기'}
              </button>
              <button
                type="button"
                style={btn}
                aria-label={`${name} 삭제`}
                disabled={!!l.locked}
                onClick={() =>
                  run(() => {
                    const n = removeLayer(slide, l.id);
                    if (l.id === selectedId) setSelectedId('');
                    return n;
                  })
                }
              >
                삭제
              </button>
            </li>
          );
        })}
      </ul>
      {selected && (
        <fieldset
          style={{ ...row, border: '1px solid hsl(var(--border))', borderRadius: 8 }}
          aria-label="선택한 요소 설정"
        >
          <legend>{KIND[selected.type]} 설정 (캔버스 너비 1080px 기준)</legend>
          {numField(selected, 'x', '가로 위치 x')}
          {numField(selected, 'y', '세로 위치 y')}
          {numField(selected, 'w', '너비 w')}
          {numField(selected, 'h', '높이 h')}
          {numField(selected, 'rotation', '회전(도)')}
          <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
            불투명도(0~1)
            <input
              type="number"
              aria-label="불투명도"
              style={num}
              step={0.1}
              min={0}
              max={1}
              disabled={!!selected.locked}
              value={selected.opacity ?? 1}
              onChange={e => {
                const n = e.currentTarget.valueAsNumber;
                if (Number.isFinite(n)) patch(selected.id, { opacity: n });
              }}
            />
          </label>
          {selected.type === 'text' && (
            <>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                문구
                <textarea
                  aria-label="요소 문구"
                  rows={2}
                  maxLength={300}
                  disabled={!!selected.locked}
                  value={selected.text ?? ''}
                  onChange={e => patch(selected.id, { text: e.currentTarget.value })}
                />
              </label>
              {numField(selected, 'fontSize', '글자 크기')}
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                글꼴
                <Select
                  aria-label="요소 글꼴"
                  disabled={!!selected.locked}
                  value={selected.font ?? ''}
                  onChange={e =>
                    patch(selected.id, {
                      font: (e.target.value || undefined) as CardFont | undefined,
                    })
                  }
                >
                  <option value="">카드 글꼴 따르기</option>
                  {CARD_FONTS.map(f => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                자간
                <input
                  type="number"
                  aria-label="요소 자간"
                  style={num}
                  step={0.5}
                  min={-20}
                  max={50}
                  disabled={!!selected.locked}
                  value={selected.letterSpacing ?? 0}
                  onChange={e => {
                    const n = e.currentTarget.valueAsNumber;
                    if (Number.isFinite(n)) patch(selected.id, { letterSpacing: n || undefined });
                  }}
                />
              </label>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                행간
                <input
                  type="number"
                  aria-label="요소 행간"
                  style={num}
                  step={0.05}
                  min={0.8}
                  max={3}
                  disabled={!!selected.locked}
                  value={selected.lineHeight ?? 1.3}
                  onChange={e => {
                    const n = e.currentTarget.valueAsNumber;
                    if (Number.isFinite(n) && n >= 0.8 && n <= 3)
                      patch(selected.id, { lineHeight: n });
                  }}
                />
              </label>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                강조 단어
                <input
                  aria-label="요소 강조 단어"
                  maxLength={40}
                  disabled={!!selected.locked}
                  value={selected.emphasis ?? ''}
                  onChange={e => patch(selected.id, { emphasis: e.target.value || undefined })}
                />
              </label>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                강조 색
                <input
                  type="color"
                  aria-label="요소 강조 색"
                  disabled={!!selected.locked}
                  value={selected.emphasisColor ?? LAYER_EMPHASIS_DEFAULT}
                  onChange={e => patch(selected.id, { emphasisColor: e.target.value })}
                />
              </label>
              <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                <input
                  type="checkbox"
                  aria-label="기울임"
                  disabled={!!selected.locked}
                  checked={!!selected.italic}
                  onChange={e => patch(selected.id, { italic: e.target.checked || undefined })}
                />
                기울임
              </label>
              <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                <input
                  type="checkbox"
                  aria-label="밑줄"
                  disabled={!!selected.locked}
                  checked={!!selected.underline}
                  onChange={e => patch(selected.id, { underline: e.target.checked || undefined })}
                />
                밑줄
              </label>
              {textLayout && (
                <div style={{ display: 'grid', gap: 6 }}>
                  <p
                    style={{
                      margin: 0,
                      fontSize: 12,
                      color: textLayout.fits
                        ? 'hsl(var(--muted-foreground))'
                        : 'hsl(var(--destructive))',
                    }}
                    role={textLayout.fits ? 'status' : 'alert'}
                  >
                    줄 배치 참고: {textLayout.lineCount}줄 · 마지막 기준선{' '}
                    {Math.round(textLayout.baselineExtent)}px / 상자 높이 {selected.h}px
                    {textLayout.fits ? '' : ' · 상자 높이를 넘습니다.'}
                  </p>
                  <button
                    type="button"
                    style={btn}
                    disabled={disabled || !!selected.locked || textLayout.fits}
                    onClick={() => {
                      if (
                        context.current.disabled ||
                        context.current.slide !== slide ||
                        context.current.scopeKey !== scopeKey
                      )
                        return;
                      run(() => fitLayerText(slide, selected.id));
                    }}
                  >
                    상자에 글자 맞추기
                  </button>
                  <small>
                    문구는 유지하고 글자 크기만 줄입니다. 글꼴의 실제 폭·회전·사진 겹침은
                    미리보기에서 확인한 뒤 저장하세요.
                  </small>
                </div>
              )}
              {previewSvg && (
                <LayerTextInspection
                  svg={previewSvg}
                  layer={selected}
                  slide={slide}
                  scopeKey={scopeKey}
                  disabled={disabled}
                  renderSlide={renderSlide}
                  onChange={onChange}
                />
              )}
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                글자 색
                <input
                  type="color"
                  aria-label="글자 색"
                  disabled={!!selected.locked}
                  value={selected.color ?? LAYER_TEXT_DEFAULT}
                  onChange={e => patch(selected.id, { color: e.currentTarget.value })}
                />
              </label>
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={row} role="group" aria-label="글자 색 빠른 선택">
                  <button
                    type="button"
                    style={btn}
                    disabled={disabled || !!selected.locked}
                    onClick={() => patch(selected.id, { color: LAYER_TEXT_LIGHT })}
                  >
                    흰 글자
                  </button>
                  <button
                    type="button"
                    style={btn}
                    disabled={disabled || !!selected.locked}
                    onClick={() => patch(selected.id, { color: LAYER_TEXT_DEFAULT })}
                  >
                    짙은 글자
                  </button>
                  {recommendation && (
                    <button
                      type="button"
                      style={btn}
                      disabled={disabled || !!selected.locked}
                      onClick={() => patch(selected.id, { color: recommendation })}
                    >
                      바탕에 맞춘 글자 색
                    </button>
                  )}
                </div>
                {contrast !== null && (
                  <p style={{ margin: 0, fontSize: 12, color: 'hsl(var(--muted-foreground))' }}>
                    단색 바탕 기준 대비 {contrast.toFixed(1)}:1 · 사진이나 다른 요소 위에서는
                    미리보기를 확인하세요.
                  </p>
                )}
              </div>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                글자 굵기
                <Select
                  aria-label="글자 굵기"
                  disabled={!!selected.locked}
                  value={selected.weight ?? 700}
                  onChange={e =>
                    patch(selected.id, { weight: Number(e.currentTarget.value) as Layer['weight'] })
                  }
                >
                  {[400, 500, 600, 700, 800].map(w => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </Select>
              </label>
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                정렬
                <Select
                  aria-label="요소 문자 정렬"
                  disabled={!!selected.locked}
                  value={selected.align ?? 'left'}
                  onChange={e =>
                    patch(selected.id, { align: e.currentTarget.value as Layer['align'] })
                  }
                >
                  <option value="left">왼쪽</option>
                  <option value="center">가운데</option>
                  <option value="right">오른쪽</option>
                </Select>
              </label>
            </>
          )}
          {selected.type === 'shape' && (
            <>
              {numField(selected, 'radius', '모서리 둥글기')}
              <label style={{ display: 'grid', gap: 2, fontSize: 13 }}>
                채움 색
                <input
                  type="color"
                  aria-label="도형 채움 색"
                  disabled={!!selected.locked}
                  value={selected.fill ?? LAYER_FILL_DEFAULT}
                  onChange={e => patch(selected.id, { fill: e.currentTarget.value })}
                />
              </label>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}
