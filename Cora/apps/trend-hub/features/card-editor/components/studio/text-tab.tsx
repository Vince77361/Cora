'use client';
import {
  defaultDesign,
  LINE_HEIGHTS,
  type SlideStyle,
  CARD_TEXT_LIMITS,
} from '@/features/card-editor/utils/model';
import { CharCount } from '@/features/card-editor/components/card-editor-a';
import { artwork } from '@/features/card-editor/services/artwork';
import styles from '@/features/card-editor/components/studio.module.css';
import { canvasColor } from '@/features/card-editor/utils/layer-text-color';
import { LogoLayoutInspection } from '@/features/card-editor/components/logo-layout-inspection';
import { DraftTextInspection } from '@/features/card-editor/components/draft-text-inspection';
import { LayerPanel } from '@/features/card-editor/components/editor-layers';
import { SentenceRewrite } from '@/features/card-editor/components/sentence-rewrite';
import { BrandPhotoPicker } from '@/features/brands';
import { AiImageMaker } from '@/features/card-editor/components/ai-image-maker';
import {
  useStudio,
  useStudioDraft,
  useStudioUser,
} from '@/features/card-editor/components/studio/studio-context';

export function TextTab() {
  const {
    selected,
    dirty,
    setDraft,
    project,
    audioReading,
    sentenceSel,
    setSentenceSel,
    busy,
    setNotice,
    brandNotes,
    activeClientId,
    templateStrict,
    preview,
    patchSlide,
    patchStyle,
    photo,
  } = useStudio();
  const draft = useStudioDraft();
  const user = useStudioUser();
  return (
    <>
      <fieldset disabled={busy}>
        <section className={styles.inspector}>
          <div className={styles.panelTitle}>
            <span>✎</span>
            <h3>내 이야기로 다듬기</h3>
          </div>
          {(draft.design?.template ?? defaultDesign.template) === 'reel' && (
            <label>
              말머리(제목 위 작은 한 줄)
              <input
                aria-label="말머리"
                maxLength={30}
                placeholder={
                  selected === 0 ? '예: 저장하고 봐야 하는 롱슬리브' : '비워 두면 안 보여요'
                }
                value={draft.slides[selected].kicker ?? ''}
                onChange={e => patchSlide({ kicker: e.target.value || undefined })}
              />
            </label>
          )}
          <label>
            카드 제목
            <textarea
              aria-label="카드 제목"
              onSelect={e => {
                const t = e.currentTarget;
                setSentenceSel(
                  t.selectionEnd > t.selectionStart
                    ? {
                        field: 'headline',
                        start: t.selectionStart,
                        end: t.selectionEnd,
                      }
                    : null
                );
              }}
              rows={3}
              maxLength={80}
              value={draft.slides[selected].headline}
              onChange={e => patchSlide({ headline: e.target.value })}
            />
            <CharCount value={draft.slides[selected].headline} max={CARD_TEXT_LIMITS.headline} />
          </label>
          <label>
            카드 본문
            {draft.slides[selected].locked && (
              <span className="locked-badge">
                🔒 잠긴 문장 · AI가 바꾸지 않아요{' '}
                <button type="button" onClick={() => patchSlide({ locked: undefined })}>
                  잠금 풀기
                </button>
              </span>
            )}
            <textarea
              aria-label="카드 본문"
              readOnly={!!draft.slides[selected].locked}
              onSelect={e => {
                const t = e.currentTarget;
                setSentenceSel(
                  !draft.slides[selected].locked && t.selectionEnd > t.selectionStart
                    ? { field: 'body', start: t.selectionStart, end: t.selectionEnd }
                    : null
                );
              }}
              rows={5}
              maxLength={500}
              value={draft.slides[selected].body}
              onChange={e => patchSlide({ body: e.target.value })}
            />
            <CharCount value={draft.slides[selected].body} max={CARD_TEXT_LIMITS.body} />
          </label>
          {sentenceSel && (
            <SentenceRewrite
              key={
                selected + ':' + sentenceSel.field + ':' + sentenceSel.start + ':' + sentenceSel.end
              }
              draft={draft}
              slide={selected}
              field={sentenceSel.field}
              range={sentenceSel}
              instructions={brandNotes}
              onApply={setDraft}
              onClose={() => setSentenceSel(null)}
            />
          )}
          <label className={styles.upload}>
            사진 추가 또는 바꾸기
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={e => {
                void photo(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <small>JPG · PNG · WebP / 최대 8MB</small>
          </label>
          {draft.slides[selected].image && (
            <button className={styles.textButton} onClick={() => patchSlide({ image: undefined })}>
              사진 빼기
            </button>
          )}
          <AiImageMaker
            target="card"
            clientId={draft.clientId ?? null}
            ratio={draft.design?.ratio ?? '4:5'}
            headline={draft.slides[selected].headline}
            body={draft.slides[selected].body}
            disabled={busy || templateStrict}
            onUse={uri => {
              patchSlide({ image: uri });
              setNotice(`${selected + 1}번 카드에 AI 사진을 넣었습니다. 저장해야 반영됩니다.`);
            }}
          />
          {draft.clientId && (
            <BrandPhotoPicker
              clientId={draft.clientId}
              draft={draft}
              selected={selected}
              disabled={busy || templateStrict}
              onPick={uri => {
                patchSlide({ image: uri });
                setNotice(`${selected + 1}번 카드 사진을 바꿨습니다. 저장해야 반영됩니다.`);
              }}
            />
          )}
          <div className={styles.panelTitle}>
            <h3>문자와 사진 설정</h3>
          </div>
          <label>
            문자 정렬
            <select
              aria-label="문자 정렬"
              disabled={templateStrict}
              value={draft.slides[selected].style?.align ?? 'left'}
              onChange={e => patchStyle({ align: e.target.value as SlideStyle['align'] })}
            >
              <option value="left">왼쪽</option>
              <option value="center">가운데</option>
              <option value="right">오른쪽</option>
            </select>
          </label>
          <label>
            강조할 단어
            <input
              aria-label="강조할 단어"
              maxLength={40}
              value={draft.slides[selected].style?.emphasis ?? ''}
              onChange={e => patchStyle({ emphasis: e.target.value })}
              placeholder="제목·본문에서 색으로 강조할 말"
            />
          </label>
          <label>
            자간
            <select
              aria-label="자간"
              disabled={templateStrict}
              value={String(draft.slides[selected].style?.letterSpacing ?? 0)}
              onChange={e => patchStyle({ letterSpacing: Number(e.target.value) })}
            >
              {[-2, -1, 0, 1, 2, 4, 6, 8].map(n => (
                <option key={n} value={n}>
                  {n === 0 ? '기본' : n > 0 ? `넓게 ${n}` : `좁게 ${-n}`}
                </option>
              ))}
            </select>
          </label>
          <label>
            본문 행간
            <select
              aria-label="본문 행간"
              disabled={templateStrict}
              value={String(draft.slides[selected].style?.lineHeight ?? 1.55)}
              onChange={e => patchStyle({ lineHeight: Number(e.target.value) })}
            >
              {LINE_HEIGHTS.map(n => (
                <option key={n} value={n}>
                  {n === 1.55 ? '기본 1.55' : String(n)}
                </option>
              ))}
            </select>
          </label>
          {draft.slides[selected].image && (
            <>
              <label>
                사진 맞춤
                <select
                  aria-label="사진 맞춤"
                  disabled={templateStrict}
                  value={draft.slides[selected].style?.imageFit ?? 'cover'}
                  onChange={e => patchStyle({ imageFit: e.target.value as SlideStyle['imageFit'] })}
                >
                  <option value="cover">영역 채우기(잘림)</option>
                  <option value="contain">사진 전체 보이기</option>
                </select>
              </label>
              <label>
                사진 기준 위치
                <select
                  aria-label="사진 기준 위치"
                  disabled={templateStrict}
                  value={draft.slides[selected].style?.imagePosition ?? 'center'}
                  onChange={e =>
                    patchStyle({
                      imagePosition: e.target.value as SlideStyle['imagePosition'],
                    })
                  }
                >
                  <option value="top">위</option>
                  <option value="center">가운데</option>
                  <option value="bottom">아래</option>
                </select>
              </label>
              <label>
                사진 밝기 {Math.round((draft.slides[selected].style?.imageBrightness ?? 1) * 100)}
                %
                <input
                  aria-label="사진 밝기"
                  disabled={templateStrict}
                  type="range"
                  min={50}
                  max={150}
                  step={5}
                  value={Math.round((draft.slides[selected].style?.imageBrightness ?? 1) * 100)}
                  onChange={e => patchStyle({ imageBrightness: Number(e.target.value) / 100 })}
                />
              </label>
            </>
          )}
          <label className={styles.colorRow}>
            전체 카드 색상
            <input
              type="color"
              value={draft.brief.accent}
              onChange={e =>
                setDraft({
                  ...draft,
                  brief: { ...draft.brief, accent: e.target.value },
                })
              }
            />
          </label>
          <div className={styles.inspectorNote}>
            수정한 문구와 사진이 미리보기와 PNG에 그대로 반영됩니다. 저장 버튼을 눌러 변경을
            보관하세요.
          </div>
          <details>
            <summary>사진·로고·텍스트 요소 편집</summary>
            <LayerPanel
              renderSlide={sl => artwork(sl, draft, selected).svg}
              previewSvg={preview?.svg}
              background={canvasColor(preview?.svg)}
              slide={draft.slides[selected]}
              scopeKey={`${user.id}:${project?.id ?? 'new'}:${activeClientId}`}
              disabled={busy}
              onChange={sl => patchSlide({ layers: sl.layers })}
            />
            <LogoLayoutInspection
              actorId={user.id}
              draft={draft}
              project={project}
              scopeKey={`${user.id}:${project?.id ?? 'new'}:${activeClientId}:${selected}`}
              dirty={dirty}
              blocked={busy || audioReading}
            />
            <DraftTextInspection
              actorId={user.id}
              draft={draft}
              project={project}
              scopeKey={`${user.id}:${project?.id ?? 'new'}:${activeClientId}:${selected}`}
              dirty={dirty}
              blocked={busy || audioReading}
            />
          </details>
        </section>
      </fieldset>
    </>
  );
}
