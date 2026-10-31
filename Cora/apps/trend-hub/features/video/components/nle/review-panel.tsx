'use client';
// 검수 패널: 편집 중인 문서를 바로 검사하고(저장 안 해도 됨, AI·비용 없음), 기계적으로 고칠 것은 한 번에 고친다.
// 글을 다시 써야 하는 것은 'AI로 수정'에 요청을 채워 넘긴다(AI는 사용자가 누를 때만, 하루 횟수 한도 없이).
// AI 검수는 규칙이 못 보는 훅·메시지·행동 안내·사실·흐름 의견을 받고, 'AI로 모두 고치기'는 고칠 요청을 한 번에 묶어 보낸다.
import { useEffect, useMemo, useState } from 'react';
import type { VideoDoc } from '@/features/video/utils/scene-doc';
import {
  REVIEW_AREAS,
  applyAllReviewFixes,
  applyReviewFix,
  autoFixable,
  fixAllInstruction,
  reviewVideo,
} from '@/features/video/utils/review';
import { AI_REVIEW_LABELS, type AiReviewResult } from '@/features/video/services/ai-review';
import { useTextAi, textAiOff } from '@/hooks/use-text-ai';
import { ruleName } from '@/features/video/utils/success-rules';

/** 잘 된 영상의 특징 이름(예: "S2 첫 문장이 훅"). */
const ruleTag = (id?: string) =>
  id && ruleName(id) ? (
    <span title="잘 된 영상의 특징" style={{ marginLeft: 6, fontWeight: 400, opacity: 0.75 }}>
      · {id} {ruleName(id)}
    </span>
  ) : null;
import type { Selection, SetDoc } from './types';

// 사진 밝기(0..1)는 한 번 잰 값을 다시 쓴다. 사진 글자열이 그대로 키다.
const measured = new Map<string, number>(),
  dims = new Map<string, { w: number; h: number }>();
function luminance(src: string): Promise<number | null> {
  const hit = measured.get(src);
  if (hit !== undefined) return Promise.resolve(hit);
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      dims.set(src, { w: img.naturalWidth, h: img.naturalHeight });
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 16;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0, 16, 16);
        const d = g.getImageData(0, 0, 16, 16).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4)
          n += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        const v = n / (d.length / 4);
        measured.set(src, v);
        resolve(v);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
const hexLum = (h: string) => {
  const n = parseInt(h.slice(1), 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
};

export function useSceneBrightness(doc: VideoDoc) {
  const key = doc.scenes
    .map(x => (x.image ? x.image.length + ':' + x.image.slice(-24) : '') + (x.background ?? ''))
    .join('|');
  const [b, setB] = useState<{
    brightness: (number | null)[];
    sizes: ({ w: number; h: number } | null)[];
  }>({ brightness: [], sizes: [] });
  useEffect(() => {
    let live = true;
    void Promise.all(
      doc.scenes.map(x =>
        x.image ? luminance(x.image) : Promise.resolve(x.background ? hexLum(x.background) : null)
      )
    ).then(v => {
      if (live)
        setB({
          brightness: v,
          sizes: doc.scenes.map(x => (x.image ? (dims.get(x.image) ?? null) : null)),
        });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return b;
}

/** 받은 AI 검수와 그때의 문서(바뀌면 '검수 뒤 바뀜'으로 알린다). */
export type AiReviewed = {
  doc: VideoDoc;
  result: AiReviewResult;
  usage: { used: number; limit: number };
};

export function ReviewPanel({
  doc,
  setDoc,
  setSel,
  notify,
  onError,
  aiReview,
  aiReviewed,
  setAiReviewed,
}: {
  doc: VideoDoc;
  setDoc: SetDoc;
  setSel: (s: Selection) => void;
  notify: (m: string) => void;
  onError: (m: string) => void;
  aiReview: (doc: VideoDoc) => Promise<AiReviewResult & { usage: { used: number; limit: number } }>;
  aiReviewed: AiReviewed | null;
  setAiReviewed: (v: AiReviewed | null) => void;
}) {
  const measuredScenes = useSceneBrightness(doc),
    aiOff = textAiOff(useTextAi()),
    [busy, setBusy] = useState(false);
  const findings = useMemo(
    () => reviewVideo(doc, measuredScenes.brightness, measuredScenes.sizes),
    [doc, measuredScenes]
  );
  const ai = aiReviewed?.result,
    stale = !!aiReviewed && aiReviewed.doc !== doc;
  const fixAll = fixAllInstruction([
    ...findings
      .filter(f => f.ai)
      .map(f => ({ scene: f.ai!.scene, instruction: f.ai!.instruction })),
    ...(ai && !stale ? ai.notes.map(n => ({ scene: n.scene, instruction: n.instruction })) : []),
  ]);
  const askAi = async () => {
    setBusy(true);
    try {
      const r = await aiReview(doc);
      const { usage, ...result } = r;
      setAiReviewed({ doc, result, usage });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const fixable = findings.filter(autoFixable).length,
    must = findings.filter(f => f.level === 'must').length;
  return (
    <div className="nle-insp">
      <header className="nle-inspHead">
        <button
          type="button"
          className="nle-back"
          onClick={() => setSel({ kind: 'doc' })}
          aria-label="영상 전체 설정으로"
        >
          ‹
        </button>
        <div>
          <h2>✓ 검수</h2>
          <p>
            {doc.format === 'short'
              ? '숏폼: 첫 1~2초, 이음, 자막, 소리, 1분 길이를 봐요.'
              : '영상: 첫 장면, 이음, 자막, 소리, 그림 빈 곳을 봐요.'}
          </p>
        </div>
      </header>
      <section>
        {!findings.length ? (
          <p className="nle-ok">고칠 곳을 찾지 못했어요. 미리 렌더로 소리까지 확인해 보세요.</p>
        ) : (
          <>
            <p className="nle-aiLead">
              {must ? `꼭 고칠 것 ${must}곳` : '꼭 고칠 것은 없어요'} · 고치면 좋은 것{' '}
              {findings.length - must}곳
            </p>
            {fixable > 0 && (
              <button
                type="button"
                className={`nle-btn nle-primary`}
                onClick={() => {
                  const r = applyAllReviewFixes(doc, findings);
                  setDoc(r.doc, '검수 자동 수정');
                  notify(`${r.count}곳을 고쳤어요. ⌘Z로 되돌릴 수 있어요.`);
                }}
              >
                바로 고칠 수 있는 {fixable}곳 모두 고치기
              </button>
            )}
            <p className="nle-note">
              바로 고치기는 AI를 쓰지 않아요. 글을 다시 써야 하는 곳은 &lsquo;AI로 고치기&rsquo;로
              요청을 채워 드려요. AI 검수·AI로 고치기는 하루 횟수 제한 없이 쓸 수 있어요(비용은 사용
              기록에 남아요).
            </p>
          </>
        )}
      </section>
      <section aria-label="AI 검수">
        <h3>✦ AI 검수</h3>
        <p className="nle-note">
          규칙이 못 보는 것(첫 1~2초 훅의 힘, 장면당 메시지 하나, 마지막 행동 안내, 확인이 필요한
          사실, 흐름)을 AI가 보고 의견을 줘요. 문서는 바로 바뀌지 않아요.
        </p>
        {aiOff && (
          <p className="nle-warn" role="note">
            {aiOff}
          </p>
        )}
        <div className="nle-row">
          <button
            type="button"
            className="nle-aiBtn"
            disabled={busy || !!aiOff}
            onClick={() => void askAi()}
          >
            {busy ? 'AI가 보는 중…' : ai ? 'AI 검수 다시 받기' : 'AI 검수 받기'}
          </button>
          {fixAll.count > 0 && (
            <button
              type="button"
              className={`nle-btn nle-primary`}
              disabled={busy || !!aiOff}
              title={aiOff ?? undefined}
              onClick={() =>
                setSel({
                  kind: 'ai',
                  preset: { scene: 'all', text: fixAll.instruction, auto: true },
                })
              }
            >
              ✦ AI로 {fixAll.count}곳 모두 고치기
            </button>
          )}
        </div>
        {fixAll.count > 0 && (
          <p className="nle-note">
            규칙 검수{ai && !stale ? '와 AI 의견' : ''}에서 글을 다시 써야 하는 {fixAll.count}곳을
            요청 하나로 보내요. 바뀔 곳을 먼저 보여 주고, &lsquo;적용&rsquo;을 눌러야 바뀌어요(⌘Z로
            되돌리기).{fixAll.skipped ? ` 길어서 ${fixAll.skipped}곳은 빠졌어요.` : ''}
          </p>
        )}
        {ai && (
          <>
            {stale && (
              <p className="nle-warn">
                AI 검수 뒤에 영상이 바뀌었어요. 아래 의견은 바뀌기 전 기준이에요.
              </p>
            )}
            {ai.summary && <p className="nle-quote">{ai.summary}</p>}
            {!ai.notes.length ? (
              <p className="nle-ok">AI도 따로 고칠 점을 찾지 못했어요.</p>
            ) : (
              <ul className="nle-files">
                {ai.notes.map(n => (
                  <li key={n.id}>
                    <div>
                      <b className={n.level === 'must' ? 'nle-danger' : undefined}>
                        AI 의견 · {n.level === 'must' ? '꼭 · ' : ''}
                        {AI_REVIEW_LABELS[n.area]}
                        {n.scene !== null ? ` · ${n.scene + 1}번 장면` : ''}
                        {ruleTag(n.rule)}
                      </b>
                      <small>{n.message}</small>
                    </div>
                    <div
                      className="nle-row"
                      style={{ flexDirection: 'column', alignItems: 'stretch' }}
                    >
                      {n.instruction && (
                        <button
                          type="button"
                          className="nle-aiBtn"
                          disabled={!!aiOff}
                          onClick={() =>
                            setSel({
                              kind: 'ai',
                              preset: { scene: n.scene ?? 'all', text: n.instruction },
                            })
                          }
                        >
                          ✦ AI로 고치기
                        </button>
                      )}
                      {n.scene !== null && (
                        <button
                          type="button"
                          className="nle-btn"
                          onClick={() => setSel({ kind: 'scene', i: n.scene! })}
                        >
                          장면 보기
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {ai.dropped > 0 && (
              <p className="nle-note">형식이 맞지 않은 의견 {ai.dropped}개는 뺐어요.</p>
            )}
          </>
        )}
      </section>
      {findings.length > 0 && (
        <section aria-label="검수 결과">
          <ul className="nle-files">
            {findings.map(f => (
              <li key={f.id}>
                <div>
                  <b className={f.level === 'must' ? 'nle-danger' : undefined}>
                    {f.level === 'must' ? '꼭 · ' : ''}
                    {REVIEW_AREAS[f.area]}
                    {f.scene !== null ? ` · ${f.scene + 1}번 장면` : ''}
                    {ruleTag(f.rule)}
                  </b>
                  <small>{f.message}</small>
                </div>
                <div className="nle-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  {f.fix && (
                    <button
                      type="button"
                      className="nle-btn"
                      onClick={() => {
                        setDoc(applyReviewFix(doc, f.fix!), '검수 수정');
                        notify(`${f.fixLabel}: 고쳤어요.`);
                      }}
                    >
                      {f.fixLabel}
                    </button>
                  )}
                  {f.ai && (
                    <button
                      type="button"
                      className="nle-aiBtn"
                      onClick={() =>
                        setSel({
                          kind: 'ai',
                          preset: { scene: f.ai!.scene, text: f.ai!.instruction },
                        })
                      }
                    >
                      ✦ AI로 고치기
                    </button>
                  )}
                  {f.scene !== null && (
                    <button
                      type="button"
                      className="nle-btn"
                      onClick={() => setSel({ kind: 'scene', i: f.scene! })}
                    >
                      장면 보기
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
