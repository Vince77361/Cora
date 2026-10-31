'use client';
import { TemplateLayoutPanel } from '@/features/card-editor/components/template-layout';
import { RatioCopy } from '@/features/card-editor/components/ratio-copy';
import { type CardRatio } from '@/features/card-editor/utils/ratio-copy';
import {
  defaultDesign,
  CARD_TEMPLATES,
  type CardTemplate,
} from '@/features/card-editor/utils/model';
import { CardFontPicker } from '@/features/card-editor/components/card-editor-a';
import styles from '@/features/card-editor/components/studio.module.css';
import {
  useStudio,
  useStudioDraft,
  useStudioUser,
} from '@/features/card-editor/components/studio/studio-context';

export function DesignTab() {
  const {
    selected,
    setDraft,
    project,
    sharedFrom,
    audioReading,
    busy,
    templateStrict,
    templateMode,
    templateRelease,
    copyRatio,
  } = useStudio();
  const draft = useStudioDraft();
  const user = useStudioUser();
  return (
    <>
      <TemplateLayoutPanel
        draft={draft}
        disabled={busy || audioReading}
        onMode={templateMode}
        onRelease={templateRelease}
      />
      <section className={styles.panel}>
        <h3>카드 디자인</h3>
        <div className={styles.actions}>
          <label>
            카드 비율
            <select
              aria-label="카드 비율"
              disabled={busy || templateStrict}
              value={draft.design?.ratio ?? '4:5'}
              onChange={e =>
                setDraft({
                  ...draft,
                  design: {
                    ...defaultDesign,
                    ...draft.design,
                    ratio: e.target.value as CardRatio,
                  },
                })
              }
            >
              <option>4:5</option>
              <option>1:1</option>
              <option>9:16</option>
              <option>3:4</option>
              <option>16:9</option>
            </select>
          </label>
          <label>
            디자인 템플릿
            <select
              aria-label="디자인 템플릿"
              disabled={busy || templateStrict}
              value={draft.design?.template ?? defaultDesign.template}
              onChange={e =>
                setDraft({
                  ...draft,
                  design: {
                    ...defaultDesign,
                    ...draft.design,
                    template: e.target.value as CardTemplate,
                  },
                })
              }
            >
              {CARD_TEMPLATES.map(t => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <CardFontPicker
            draft={draft}
            selected={selected}
            disabled={busy || templateStrict}
            onChange={setDraft}
          />
          <label>
            카드 언어
            <select
              aria-label="카드 언어"
              disabled={busy}
              value={draft.design?.lang ?? 'ko'}
              onChange={e =>
                setDraft({
                  ...draft,
                  design: {
                    ...defaultDesign,
                    ...draft.design,
                    lang: e.target.value as 'ko' | 'en',
                  },
                })
              }
            >
              <option value="ko">한국어</option>
              <option value="en">English</option>
            </select>
          </label>
          <label>
            글자 크기
            <select
              aria-label="글자 크기"
              disabled={busy || templateStrict}
              value={draft.design?.textScale ?? 1}
              onChange={e =>
                setDraft({
                  ...draft,
                  design: {
                    ...defaultDesign,
                    ...draft.design,
                    textScale: Number(e.target.value),
                  },
                })
              }
            >
              <option value="0.85">작게</option>
              <option value="1">보통</option>
              <option value="1.15">크게</option>
            </select>
          </label>
        </div>
        <p className={styles.hint}>
          선택한 비율과 서체를 저장본과 PNG에 함께 적용합니다. 글이 넘치면 내보내기 전에 안내합니다.
        </p>
        {!sharedFrom && (
          <RatioCopy
            key={`${user.id}:${project?.id ?? draft.slides[0]?.id}`}
            ratio={draft.design?.ratio ?? '4:5'}
            disabled={busy || audioReading}
            onCopy={copyRatio}
          />
        )}
      </section>
    </>
  );
}
