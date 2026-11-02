'use client';
// 속성 패널: 고른 것(영상 전체·장면·자막·음악)의 설정만 보여 준다.
import { VisualSection } from './visual-section';
import { parsePronounce, speakable } from '@/features/video/utils/speech-text';
import { splitSentences } from '@/features/video/utils/scene-doc';
import { VoiceRecorder } from './voice-recorder';
import { ReviewPanel, type AiReviewed } from './review-panel';
import type { AiReviewResult } from '@/features/video/services/ai-review';
import { useTextAi, textAiOff } from '@/hooks/use-text-ai';
import { VOICE_TAKE_LICENSE, MAX_LEAD, MAX_HOLD, docLimits } from '../../utils/scene-doc';
import { AiImageMaker } from '@/features/card-editor';
import { useEffect, useRef, useState } from 'react';
import type { VideoDoc, VideoScene, TextLayer, ImageLayer } from '@/features/video/utils/scene-doc';
import type { SceneLayers } from '@/features/video/services/layers';
import type { AiEditProposal as AiProposal } from '@/features/video/services/ai-edit';
import { applyAiEdit } from '@/features/video/services/ai-edit';
import { captionsFromText } from '@/features/video/utils/scene-doc';
import {
  voiceSpan,
  followsNarration,
  setVoiceLength,
  manualCaptions,
  resetCaptionsToVoice,
} from '@/features/video/utils/voice-track';
import {
  countWord,
  replaceWord,
  swapPhoto,
  setTextStyle,
  chartToText,
  chartFromText,
} from '@/features/video/utils/editing';
import {
  holdScene,
  leadScene,
  resizeCaption,
  removeCaption,
  timingLocked,
  resizeScene,
  updateLayer,
  removeLayer,
  duplicateLayer,
  reorderLayer,
  resizeLayerTime,
  detachTemplateText,
  layerIndex,
} from '@/features/video/utils/timeline';
import { resizeImage, uploadVideo } from '@/features/video/utils/upload';
import { OPENAI_VOICES, type OpenAiVoice } from '@/features/video/utils/voices';
import type { FontId } from '@/features/video/render/text-outline';
import { SpeedSelect, FrameAndColor, SfxControl } from '../pro-controls';
import { TRANSITION_LABELS } from './timeline';
import { TransitionSpeed } from './transition-speed';
import { TRANSITION_SECONDS, transitionLength } from '@/features/video/utils/playback';
import type { Transition, Backdrop } from '@/features/video/utils/scene-doc';
import { Counter } from '../counter';
import type { AudioItem, Selection, SetDoc } from './types';
import { apiFetch } from '@/lib/api/client';
import { Select } from '@/components/ui/select';
import {
  FRAME_BRAND_DEFAULT,
  FRAME_HIGHLIGHT_DEFAULT,
  FRAME_TEXT_DEFAULT,
} from '@/features/video/utils/frame-colors';

const MOTIONS: [VideoScene['motion'], string][] = [
  ['none', '없음'],
  ['fade', '서서히'],
  ['zoom', '다가감'],
  ['slide', '밀려옴'],
];
const PRESETS: [VideoDoc['captionStyle'], string][] = [
  ['basic', '기본 흰 글자 + 검은 상자'],
  ['yellow', '노란 강조'],
  ['brand-box', '브랜드색 상자'],
  ['top-small', '상단 작은 자막'],
  ['outline', '테두리 흰 글자(상자 없음)'],
];
const FONTS: [FontId, string][] = [
  ['pretendard', '프리텐다드'],
  ['noto-sans-kr', 'Noto Sans KR'],
];

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="nle-field">
      <span>{label}</span>
      <div
        className="nle-seg"
        role="radiogroup"
        aria-label={label}
        onKeyDown={e => {
          // 하나 고르기 키보드(10/31): Tab 한 번에 들어오고 화살표로 옮긴다(APG radio group).
          const step =
            e.key === 'ArrowRight' || e.key === 'ArrowDown'
              ? 1
              : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                ? -1
                : 0;
          if (!step) return;
          e.preventDefault();
          const i = Math.max(
              0,
              options.findIndex(([v]) => v === value)
            ),
            next = options[(i + step + options.length) % options.length][0];
          onChange(next);
          const btns = e.currentTarget.querySelectorAll('button');
          (
            btns[(i + step + options.length) % options.length] as HTMLButtonElement | undefined
          )?.focus();
        }}
      >
        {options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            tabIndex={
              value === v || (!options.some(([o]) => o === value) && v === options[0][0]) ? 0 : -1
            }
            onClick={() => onChange(v)}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
const F = ({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: React.ReactNode;
}) => (
  <label className="nle-field">
    <span>{label}</span>
    {children}
    {hint}
  </label>
);

export interface InspectorProps {
  doc: VideoDoc;
  setDoc: SetDoc;
  sel: Selection;
  setSel: (s: Selection) => void;
  audio: AudioItem[];
  notify: (m: string) => void;
  onError: (m: string) => void;
  /** 'AI로 수정' 요청(제안만 받는다)과 지금 보고 있는 장면. */
  aiEdit: (
    scope: 'all' | number,
    instruction: string
  ) => Promise<{ proposal: AiProposal; usage: { used: number; limit: number } }>;
  currentScene: () => number;
  /** 장면마다 뷰어 층(템플릿 글자 자리 포함). */
  sceneLayers: (SceneLayers | null)[];
  newId: (prefix: string) => string;
  /** text를 주면 그 글의 첫 문장을 읽는다(장면 음성 패널). */
  voiceSample: (
    v: NonNullable<VideoDoc['voice']>,
    text?: string
  ) => Promise<{ text: string; voice: string; audio: string }>;
  videoTitle: string;
  /** 썸네일 그림(JPEG data URL). width가 없으면 영상 원래 크기(받기용). */
  thumbnailImage: (t: NonNullable<VideoDoc['thumbnail']>, width?: number) => Promise<string>;
  /** AI 검수(의견만 받는다, 하루 횟수 한도 없음). */
  aiReview: (doc: VideoDoc) => Promise<AiReviewResult & { usage: { used: number; limit: number } }>;
}

export function Inspector(p: InspectorProps) {
  const { sel, doc } = p;
  // AI 검수 결과는 'AI로 고치기'로 다른 패널에 다녀와도 남아 있어야 한다(같은 검수를 다시 받지 않게).
  const [aiReviewed, setAiReviewed] = useState<AiReviewed | null>(null);
  // 장면·자막이 바뀌면 패널 안의 입력 중 상태(차트 글, 단어 고치기)를 새로 시작한다.
  if (sel.kind === 'scene' && doc.scenes[sel.i])
    return <ScenePanel key={doc.scenes[sel.i].id} {...p} i={sel.i} />;
  if (sel.kind === 'caption' && doc.scenes[sel.i]?.captions[sel.k])
    return <CaptionPanel key={doc.scenes[sel.i].id + ':' + sel.k} {...p} i={sel.i} k={sel.k} />;
  if (sel.kind === 'music') return <MusicPanel {...p} />;
  if (sel.kind === 'thumb') return <ThumbPanel {...p} />;
  if (sel.kind === 'voice' && doc.scenes[sel.i])
    return <VoicePanel key={doc.scenes[sel.i].id} {...p} i={sel.i} />;
  if (sel.kind === 'ai')
    return <AiPanel key={sel.preset ? `${sel.preset.scene}:${sel.preset.text}` : ''} {...p} />;
  if (sel.kind === 'review')
    return (
      <ReviewPanel
        doc={doc}
        setDoc={p.setDoc}
        setSel={p.setSel}
        notify={p.notify}
        onError={p.onError}
        aiReview={p.aiReview}
        aiReviewed={aiReviewed}
        setAiReviewed={setAiReviewed}
      />
    );
  if (sel.kind === 'layer' && doc.scenes[sel.i] && layerIndex(doc.scenes[sel.i], sel.id) >= 0)
    return <LayerPanel key={sel.id} {...p} i={sel.i} id={sel.id} />;
  if (sel.kind === 'text' && doc.scenes[sel.i])
    return <TemplateTextPanel key={sel.i + sel.field} {...p} i={sel.i} field={sel.field} />;
  return <DocPanel {...p} />;
}

function Head({ title, sub, onBack }: { title: string; sub?: string; onBack?: () => void }) {
  return (
    <header className="nle-inspHead">
      {onBack && (
        <button type="button" className="nle-back" onClick={onBack} aria-label="영상 전체 설정으로">
          ‹
        </button>
      )}
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
    </header>
  );
}

function DocPanel({ doc, setDoc, voiceSample, onError }: InspectorProps) {
  const [sample, setSample] = useState<{ text: string; voice: string; audio: string } | null>(null),
    [busy, setBusy] = useState(false);
  const set = (patch: Partial<VideoDoc>, note: string) => setDoc({ ...doc, ...patch }, note);
  const opt = <K extends keyof VideoDoc>(k: K, v: VideoDoc[K] | undefined, note: string) => {
    const next = { ...doc };
    if (v === undefined) delete next[k];
    else next[k] = v;
    setDoc(next, note);
  };
  const voice = doc.voice ?? { name: 'alloy' as OpenAiVoice, speed: 1 };
  return (
    <div className="nle-insp">
      <Head title="영상 설정" sub="장면이나 자막을 누르면 그것만 고칠 수 있어요." />
      <section>
        <h3>모양</h3>
        <Seg
          label="디자인"
          value={doc.look ?? 'classic'}
          options={[
            ['reel', '사진 릴스'],
            ['magazine', '매거진'],
            ['classic', '기본'],
            ['plain', '영상 위 꾸밈 없음'],
            ['board', '정보 전달 판'],
          ]}
          onChange={v =>
            opt(
              'look',
              v === 'classic' ? undefined : (v as 'magazine' | 'plain' | 'board'),
              '디자인'
            )
          }
        />
        {/* 플레이테스터 10/27: '영상만'을 골라도 자막은 남는다. 자막 켜기·끄기를 바로 옆에 둔다. */}
        <label className="nle-check">
          <input
            type="checkbox"
            checked={doc.burnCaptions !== false}
            onChange={e => opt('burnCaptions', e.target.checked ? undefined : false, '자막 입히기')}
          />
          화면에 자막 입히기
          {doc.look === 'plain' && doc.burnCaptions !== false && (
            <span className="nle-note"> · 자막도 없애려면 체크를 끄세요</span>
          )}
        </label>
        <Seg
          label="글꼴"
          value={doc.font}
          options={FONTS}
          onChange={v => setDoc(setTextStyle(doc, { font: v }, { all: true }), '글꼴')}
        />
        <F label="글자 색">
          <input
            type="color"
            value={doc.textColor ?? FRAME_TEXT_DEFAULT}
            onChange={e =>
              setDoc(setTextStyle(doc, { color: e.target.value }, { all: true }), '글자 색')
            }
          />
        </F>
        <F label="브랜드 색">
          <input
            type="color"
            value={doc.accent}
            onChange={e => set({ accent: e.target.value }, '브랜드 색')}
          />
        </F>
      </section>
      <section>
        <h3>자막</h3>
        <div className="nle-row">
          <span className="nle-note">
            자막 위치:{' '}
            {doc.captionPos
              ? `직접 옮김 (가로 ${Math.round(doc.captionPos.x * 100)}%, 세로 ${Math.round(doc.captionPos.y * 100)}%)`
              : '자막 모양의 기본 자리'}{' '}
            · 뷰어에서 자막을 끌어 옮기면 영상 전체에 적용돼요.
          </span>
          {doc.captionPos && (
            <button
              type="button"
              className="nle-btn"
              onClick={() => {
                const next = { ...doc };
                delete next.captionPos;
                setDoc(next, '자막 위치 원래대로');
              }}
            >
              원래 위치로
            </button>
          )}
        </div>
        <F label="자막 모양">
          <Select
            value={doc.captionStyle}
            onChange={e =>
              set({ captionStyle: e.target.value as VideoDoc['captionStyle'] }, '자막 모양')
            }
          >
            {PRESETS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
            {doc.captionStyle === 'custom' && <option value="custom">직접 지정</option>}
          </Select>
        </F>
        <Seg
          label="나타나는 방식"
          value={doc.captionAnim ?? 'none'}
          options={[
            ['none', '한 번에'],
            ['typewriter', '한 글자씩'],
          ]}
          onChange={v =>
            opt('captionAnim', v === 'typewriter' ? 'typewriter' : undefined, '자막 방식')
          }
        />
        <p className="nle-note">자막 입히기는 위 '디자인' 바로 아래에서 켜고 끌 수 있어요.</p>
      </section>
      <section>
        <h3>흐름</h3>
        <F label="기본 장면 전환">
          <Select
            aria-label="기본 장면 전환"
            value={doc.transition}
            onChange={e => set({ transition: e.target.value as Transition }, '장면 전환')}
          >
            {TRANSITION_LABELS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </F>
        <TransitionSpeed
          label="전환에 걸리는 시간"
          value={doc.transitionSeconds}
          fallback={TRANSITION_SECONDS}
          onChange={v =>
            opt('transitionSeconds', v === TRANSITION_SECONDS ? undefined : v, '전환 시간')
          }
        />
        {doc.scenes.some(x => x.transition || x.transitionSeconds !== undefined) && (
          <button
            type="button"
            className="nle-btn"
            onClick={() =>
              setDoc(
                {
                  ...doc,
                  scenes: doc.scenes.map(x => {
                    const n = { ...x };
                    delete n.transition;
                    delete n.transitionSeconds;
                    return n;
                  }),
                },
                '전환 통일'
              )
            }
          >
            장면마다 바꾼 전환·시간을 모두 기본값으로
          </button>
        )}
        <p className="nle-note">타임라인 장면 사이 ◇ 단추로 경계마다 따로 바꿀 수 있어요.</p>
        <label className="nle-check">
          <input
            type="checkbox"
            checked={!!doc.progress}
            onChange={e => opt('progress', e.target.checked || undefined, '진행 막대')}
          />
          아래쪽 진행 막대
        </label>
      </section>
      <section>
        <h3>낭독 목소리</h3>
        <F label="목소리">
          <Select
            aria-label="낭독 목소리"
            value={voice.name}
            onChange={e => {
              setSample(null);
              set({ voice: { ...voice, name: e.target.value as OpenAiVoice } }, '목소리');
            }}
          >
            {OPENAI_VOICES.map(v => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </Select>
        </F>
        <F label={`말 빠르기 ${voice.speed.toFixed(2)}배`}>
          <input
            type="range"
            aria-label="말 빠르기"
            min={0.7}
            max={1.3}
            step={0.05}
            value={voice.speed}
            onChange={e => {
              setSample(null);
              set({ voice: { ...voice, speed: Number(e.target.value) } }, '말 빠르기');
            }}
          />
        </F>
        <button
          type="button"
          className="nle-btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setSample(await voiceSample(voice));
            } catch (e) {
              onError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? '만드는 중…' : '미리 듣기'}
        </button>
        {sample && (
          <>
            <audio controls autoPlay src={sample.audio} aria-label="목소리 미리 듣기" />
            <p className="nle-note">
              “{sample.text}”{sample.voice === 'synthetic' ? ' · 개발용 무음 목소리' : ''}
            </p>
          </>
        )}
        <p className="nle-note">
          미리 듣기는 오늘 쓸 수 있는 음성 글자 수에서 빠집니다. 뷰어에서는 음성 대신 자막만 보여요.
        </p>
      </section>
      <PronounceSection doc={doc} setDoc={setDoc} onError={onError} />
    </div>
  );
}

function ScenePanel({
  doc,
  setDoc,
  i,
  setSel,
  audio,
  onError,
  notify,
}: InspectorProps & { i: number }) {
  const sc = doc.scenes[i],
    [tab, setTab] = useState<'text' | 'look' | 'sound'>('text'),
    [upload, setUpload] = useState('');
  const [chart, setChart] = useState({ text: chartToText(sc.chart), unit: sc.chart?.unit ?? '' }),
    [chartError, setChartError] = useState('');
  const patch = (p: Partial<VideoScene>, note: string) =>
    setDoc({ ...doc, scenes: doc.scenes.map((x, k) => (k === i ? { ...x, ...p } : x)) }, note);
  // 영상 넣기(새로 올림·전에 올린 영상): 클립은 원본 전체(문서 종류 상한까지), 낭독이 없으면 장면 길이도 클립에 맞춘다.
  const putVideo = (source: string, duration: number) => {
    const lim = docLimits(doc),
      clip = Math.max(0.5, Math.min(duration, lim.clipSeconds, lim.sceneSeconds));
    const next = {
      ...doc,
      scenes: doc.scenes.map((x, k) =>
        k === i ? { ...x, video: { source, start: 0, end: Math.round(clip * 100) / 100 } } : x
      ),
    };
    setDoc(timingLocked(sc) ? next : resizeScene(next, i, Math.max(1, clip)).doc, '영상 넣기');
  };
  const replace = (next: VideoScene, note: string) =>
    setDoc({ ...doc, scenes: doc.scenes.map((x, k) => (k === i ? next : x)) }, note);
  const without = (key: keyof VideoScene, note: string) => {
    const next = { ...sc };
    delete next[key];
    replace(next, note);
  };
  const locked = timingLocked(sc);
  return (
    <div className="nle-insp">
      <Head
        title={`장면 ${i + 1}`}
        sub={`${sc.seconds}초${locked ? ' · 음성 길이로 맞춤' : ''}${i === 0 && doc.look === 'magazine' ? ' · 표지' : ''}`}
        onBack={() => setSel({ kind: 'doc' })}
      />
      <div className="nle-tabs" role="tablist">
        {(
          [
            ['text', '글자'],
            ['look', '화면'],
            ['sound', '소리'],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={tab === v}
            onClick={() => setTab(v)}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === 'text' && (
        <section>
          {doc.format !== 'short' && (
            <F label="챕터 제목(여기서 새 챕터 시작)">
              <input
                aria-label="챕터 제목"
                maxLength={30}
                placeholder="예: 핵심 1 · 고르는 법"
                value={sc.chapter ?? ''}
                onChange={e =>
                  e.target.value
                    ? patch({ chapter: e.target.value }, '챕터 제목')
                    : without('chapter', '챕터 제목')
                }
              />
            </F>
          )}
          {doc.look === 'magazine' && i === 0 && (
            <F label="표지 작은 라벨">
              <input
                aria-label="표지 작은 라벨"
                maxLength={24}
                placeholder="예: STORY | 점심"
                value={sc.tag ?? ''}
                onChange={e =>
                  e.target.value
                    ? patch({ tag: e.target.value }, '표지 라벨')
                    : without('tag', '표지 라벨')
                }
              />
            </F>
          )}
          <F label="화면 제목" hint={<Counter value={sc.headline} max={24} />}>
            <textarea
              rows={2}
              value={sc.headline}
              onChange={e => patch({ headline: e.target.value }, '화면 제목')}
            />
          </F>
          <F label="화면 본문" hint={<Counter value={sc.body} max={60} />}>
            <textarea
              rows={3}
              value={sc.body}
              onChange={e => patch({ body: e.target.value }, '화면 본문')}
            />
          </F>
          <F label="강조 단어 (쉼표로, 최대 5개)">
            <input
              value={(sc.keywords ?? []).join(', ')}
              onChange={e => {
                const k = e.target.value
                  .split(',')
                  .map(x => x.trim())
                  .filter(Boolean)
                  .slice(0, 5);
                if (k.length) patch({ keywords: k }, '강조 단어');
                else without('keywords', '강조 단어');
              }}
            />
          </F>
          <button type="button" className="nle-btn" onClick={() => setSel({ kind: 'voice', i })}>
            {sc.narration.trim() || sc.voiceTake ? '음성 고치기' : '+ 음성 넣기'}
          </button>
          <p className="nle-note">
            낭독 문장·목소리·빠르기는 타임라인 ‘음성’ 줄에서 고쳐요. 자막 글과 달라도 돼요.
          </p>
          {locked ? (
            <p className="nle-note">
              낭독이 있는 장면은 MP4를 만들 때 음성 길이로 장면 길이와 자막 시간을 다시 정합니다.
            </p>
          ) : (
            <F label="장면 길이 (초)">
              <input
                type="number"
                min={1}
                max={30}
                step={0.1}
                value={sc.seconds}
                onChange={e => {
                  const v = Number(e.target.value);
                  if (v >= 1 && v <= 30) {
                    const r = resizeScene(doc, i, v);
                    setDoc(r.doc, '장면 길이');
                    if (r.dropped) notify(`장면 밖으로 나간 자막 ${r.dropped}개를 뺐습니다.`);
                  }
                }}
              />
            </F>
          )}
          <button
            type="button"
            className="nle-btn"
            onClick={() =>
              patch(
                {
                  captions: captionsFromText(
                    sc.narration || sc.captions.map(c => c.text).join(' ') || sc.body,
                    sc.seconds
                  ),
                },
                '자막 다시 나누기'
              )
            }
          >
            문장대로 자막 다시 나누기
          </button>
          <h3>이 장면만</h3>
          <Seg
            label="글꼴"
            value={sc.font ?? doc.font}
            options={FONTS}
            onChange={v => setDoc(setTextStyle(doc, { font: v }, { scene: i }), '장면 글꼴')}
          />
          <F label="글자 색">
            <input
              type="color"
              value={sc.textColor ?? doc.textColor ?? FRAME_TEXT_DEFAULT}
              onChange={e =>
                setDoc(setTextStyle(doc, { color: e.target.value }, { scene: i }), '장면 글자 색')
              }
            />
          </F>
        </section>
      )}
      {tab === 'look' && doc.look === 'board' && (
        <VisualSection doc={doc} setDoc={setDoc} i={i} onError={onError} />
      )}
      {tab === 'look' && (
        <section>
          <Seg
            label="움직임"
            value={sc.motion}
            options={MOTIONS}
            onChange={v => patch({ motion: v }, '움직임')}
          />
          {i < doc.scenes.length - 1 && (
            <F label="다음 장면으로 넘어가는 전환">
              <Select
                value={sc.transition ?? ''}
                onChange={e =>
                  e.target.value
                    ? patch({ transition: e.target.value as Transition }, '장면 전환')
                    : without('transition', '장면 전환')
                }
              >
                <option value="">
                  영상 기본값 ({TRANSITION_LABELS.find(x => x[0] === doc.transition)![1]})
                </option>
                {TRANSITION_LABELS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </F>
          )}
          {i < doc.scenes.length - 1 && (sc.transition ?? doc.transition) !== 'cut' && (
            <TransitionSpeed
              label="이 전환에 걸리는 시간"
              allowDefault
              value={sc.transitionSeconds}
              fallback={doc.transitionSeconds ?? TRANSITION_SECONDS}
              onChange={v =>
                v === undefined
                  ? without('transitionSeconds', '전환 시간')
                  : patch({ transitionSeconds: v }, '전환 시간')
              }
            />
          )}
          {sc.video && sc.motion !== 'fade' && sc.motion !== 'none' && (
            <p className="nle-note">영상 장면은 &lsquo;서서히&rsquo;만 적용됩니다.</p>
          )}
          <h3>사진</h3>
          <F label="사진 바꾸기">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async e => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  setDoc(swapPhoto(doc, i, await resizeImage(f)), '사진');
                } catch (x) {
                  onError((x as Error).message);
                }
              }}
            />
          </F>
          <AiImageMaker
            target="video"
            ratio={doc.ratio}
            headline={sc.headline}
            body={sc.body}
            disabled={!!sc.card}
            onUse={uri => {
              try {
                setDoc(swapPhoto(doc, i, uri), 'AI 사진');
                notify(`${i + 1}번 장면에 AI 사진을 넣었어요. 저장해야 렌더에 들어가요.`);
              } catch (x) {
                onError((x as Error).message);
              }
            }}
          />
          {sc.image && !sc.card && (
            <Seg
              label="사진 놓기"
              value={sc.fit ?? 'cover'}
              options={[
                ['cover', '꽉 채우기'],
                ['contain', '전체 보기'],
              ]}
              onChange={v => {
                const next = { ...sc };
                if (v === 'contain') {
                  next.fit = 'contain';
                  next.backdrop = next.backdrop ?? 'blur';
                } else {
                  delete next.fit;
                  delete next.backdrop;
                }
                replace(next, '사진 놓기');
              }}
            />
          )}
          {sc.image && sc.fit === 'contain' && (
            <Seg
              label="빈 곳 배경"
              value={sc.backdrop ?? 'blur'}
              options={
                [
                  ['blur', '흐린 사진'],
                  ['dark', '어둡게'],
                  ['light', '밝게'],
                  ['brand', '브랜드색'],
                ] as [Backdrop, string][]
              }
              onChange={v => patch({ backdrop: v }, '빈 곳 배경')}
            />
          )}
          {sc.image ? (
            <button
              type="button"
              className="nle-btn"
              disabled={!!sc.card}
              onClick={() => {
                const next = { ...sc };
                delete next.image;
                delete next.image2;
                delete next.fit;
                delete next.backdrop;
                next.background = next.background ?? doc.accent;
                replace(next, '사진 빼기');
              }}
            >
              사진 빼고 색 카드로
            </button>
          ) : (
            <F label="카드 색">
              <input
                type="color"
                value={sc.background ?? doc.accent}
                onChange={e => patch({ background: e.target.value }, '카드 색')}
              />
            </F>
          )}
          {sc.image && !sc.card && !sc.video && (
            <>
              <h3>두 번째 사진</h3>
              <p className="nle-note">
                {doc.format === 'short'
                  ? '숏폼은 장면을 2~3초 컷으로 나눠 확대·이동을 바꿔요. 두 번째 사진을 넣으면 컷마다 첫 사진과 번갈아 나와요.'
                  : '두 번째 사진을 넣으면 약 8초마다 첫 사진과 번갈아 나와요. 긴 장면에서 한 그림이 오래 멈춰 있지 않아요.'}
              </p>
              <F label={sc.image2 ? '두 번째 사진 바꾸기' : '두 번째 사진 넣기'}>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async e => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      patch({ image2: await resizeImage(f) }, '두 번째 사진');
                    } catch (x) {
                      onError((x as Error).message);
                    }
                  }}
                />
              </F>
              <AiImageMaker
                target="video"
                ratio={doc.ratio}
                headline={sc.headline}
                body={sc.body}
                onUse={uri => {
                  patch({ image2: uri }, 'AI 두 번째 사진');
                  notify(`${i + 1}번 장면에 두 번째 사진을 넣었어요. 저장해야 렌더에 들어가요.`);
                }}
              />
              {sc.image2 && (
                <button
                  type="button"
                  className="nle-btn"
                  onClick={() => without('image2', '두 번째 사진 빼기')}
                >
                  두 번째 사진 빼기
                </button>
              )}
            </>
          )}
          <h3>영상</h3>
          {!sc.video ? (
            <F
              label="이 장면에 내 영상 넣기 (200MB 이하)"
              hint={
                upload && (
                  <span role="status" className="nle-note">
                    {upload}
                  </span>
                )
              }
            >
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm"
                disabled={!!upload || !!sc.card}
                onChange={async e => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const v = await uploadVideo(f, n => setUpload(`올리는 중 ${n}%`));
                    putVideo(v.id, v.duration);
                  } catch (x) {
                    onError((x as Error).message);
                  } finally {
                    setUpload('');
                  }
                }}
              />
            </F>
          ) : null}
          {!sc.video && !sc.card && <SourceSelect onPick={(id, d) => putVideo(id, d)} />}
          {!sc.video ? null : (
            <div className="nle-grid2">
              <F label="시작 (초)">
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={sc.video.start}
                  onChange={e => {
                    const v = Number(e.target.value);
                    if (v >= 0 && v < sc.video!.end)
                      patch({ video: { ...sc.video!, start: v } }, '영상 구간');
                  }}
                />
              </F>
              <F label="끝 (초)">
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={sc.video.end}
                  onChange={e => {
                    const v = Number(e.target.value);
                    if (v > sc.video!.start && v - sc.video!.start <= docLimits(doc).clipSeconds)
                      patch({ video: { ...sc.video!, end: v } }, '영상 구간');
                  }}
                />
              </F>
              <SpeedSelect
                speed={sc.video.speed ?? 1}
                onChange={v => {
                  const video = { ...sc.video! };
                  if (v === 1) delete video.speed;
                  else video.speed = v;
                  patch({ video }, '영상 속도');
                }}
              />
              <F label={`원본 소리 ${Math.round((sc.video.volume ?? 1) * 100)}%`}>
                <input
                  type="range"
                  aria-label="원본 소리 크기"
                  min={0}
                  max={1}
                  step={0.05}
                  value={sc.video.volume ?? 1}
                  onChange={e => {
                    const v = Number(e.target.value),
                      video = { ...sc.video! };
                    if (v === 1) delete video.volume;
                    else video.volume = v;
                    patch({ video }, '원본 소리');
                  }}
                />
              </F>
              <button
                type="button"
                className="nle-btn"
                onClick={() => without('video', '영상 빼기')}
              >
                영상 빼기
              </button>
            </div>
          )}
          {(sc.image || sc.video) && !sc.card && (
            <FrameAndColor
              compact
              scene={sc}
              onChange={v => {
                const next = { ...sc };
                if (v.frame) next.frame = v.frame;
                else delete next.frame;
                if (v.color) next.color = v.color;
                else delete next.color;
                replace(next, '위치·색');
              }}
              onApplyAll={g => {
                setDoc(
                  {
                    ...doc,
                    scenes: doc.scenes.map(x => {
                      if (!x.image && !x.video) return x;
                      const n = { ...x };
                      if (g) n.color = g;
                      else delete n.color;
                      return n;
                    }),
                  },
                  '색 보정 전체'
                );
                notify('사진·영상이 있는 모든 장면에 같은 색 보정을 적용했습니다.');
              }}
            />
          )}
          {!sc.card && (
            <details className="nle-fold" open={!!sc.chart}>
              <summary>막대 차트 {sc.chart ? `(${sc.chart.items.length}개)` : ''}</summary>
              {(() => {
                const apply = (n: { text: string; unit: string }) => {
                  setChart(n);
                  try {
                    const c = chartFromText(n.text, n.unit);
                    if (c && (c.items.length < 2 || c.items.length > 6))
                      throw new Error('차트는 막대 2~6개입니다.');
                    const next = { ...sc };
                    if (c) next.chart = c;
                    else delete next.chart;
                    replace(next, '차트');
                    setChartError('');
                  } catch (e) {
                    setChartError((e as Error).message);
                  }
                };
                return (
                  <>
                    <textarea
                      aria-label="차트 항목"
                      rows={4}
                      placeholder={'라떼: 1200\n아메리카노: 860'}
                      value={chart.text}
                      onChange={e => apply({ text: e.target.value, unit: chart.unit })}
                    />
                    <F label="단위">
                      <input
                        aria-label="차트 단위"
                        maxLength={6}
                        value={chart.unit}
                        placeholder="잔, 원, %"
                        onChange={e => apply({ text: chart.text, unit: e.target.value })}
                      />
                    </F>
                    <p className="nle-note">
                      한 줄에 &quot;이름: 숫자&quot;로 2~6줄. 비우면 차트를 뺍니다.
                    </p>
                    {chartError && (
                      <p role="alert" className="nle-err">
                        {chartError}
                      </p>
                    )}
                  </>
                );
              })()}
            </details>
          )}
        </section>
      )}
      {tab === 'sound' && (
        <section>
          <SfxControl
            scene={sc}
            audio={audio}
            onChange={sfx => {
              const next = { ...sc };
              if (sfx) next.sfx = sfx;
              else delete next.sfx;
              replace(next, '효과음');
            }}
          />
          <p className="nle-note">효과음은 MP4에서 들립니다. 뷰어에서는 아직 재생하지 않아요.</p>
        </section>
      )}
    </div>
  );
}

function VoicePanel({
  doc,
  setDoc,
  i,
  setSel,
  voiceSample,
  onError,
}: InspectorProps & { i: number }) {
  const sc = doc.scenes[i],
    span = voiceSpan(sc),
    base = doc.voice ?? { name: 'alloy' as OpenAiVoice, speed: 1 },
    v = sc.voice ?? base,
    [sample, setSample] = useState<{ text: string; voice: string; audio: string } | null>(null),
    [busy, setBusy] = useState(false);
  const patch = (p: Partial<VideoScene>, note: string) =>
    setDoc({ ...doc, scenes: doc.scenes.map((x, k) => (k === i ? { ...x, ...p } : x)) }, note);
  const replace = (next: VideoScene, note: string) =>
    setDoc({ ...doc, scenes: doc.scenes.map((x, k) => (k === i ? next : x)) }, note);
  const setVoice = (next: VideoScene['voice'], note: string) => {
    setSample(null);
    const n = { ...sc };
    if (next) n.voice = next;
    else delete n.voice;
    replace(n, note);
  };
  return (
    <div className="nle-insp">
      <Head
        title={`음성 · 장면 ${i + 1}`}
        sub={span ? `${span.start}초 ~ ${span.end}초` : '음성 없음'}
        onBack={() => setSel({ kind: 'scene', i })}
      />
      <section>
        <F
          label="낭독 문장 (비우면 음성 없이 자막만)"
          hint={<Counter value={sc.narration} max={200} />}
        >
          <textarea
            rows={3}
            value={sc.narration}
            onChange={e => patch({ narration: e.target.value }, '낭독 문장')}
          />
        </F>
        {sc.narration.trim() && !followsNarration(sc) && (
          <>
            <p className="nle-note">
              자막 글이 낭독과 달라요. MP4에서는 자막 글을 그대로 두고 시간만 음성에 맞춰요.
            </p>
            <button
              type="button"
              className="nle-btn"
              onClick={() =>
                patch({ captions: captionsFromText(sc.narration, sc.seconds) }, '자막을 낭독대로')
              }
            >
              자막을 낭독과 똑같이 맞추기
            </button>
          </>
        )}
        {span && sc.narration.trim() && !sc.voiceTake && (
          <F label={`음성 길이 (초) · 말 빠르기 ${v.speed.toFixed(2)}배`}>
            <input
              type="number"
              aria-label="음성 길이 (초)"
              min={0.5}
              max={30}
              step={0.1}
              value={Math.round((span.end - span.start) * 10) / 10}
              onChange={e => {
                const n = Number(e.target.value);
                if (n > 0) setDoc(setVoiceLength(doc, i, n), '음성 길이');
              }}
            />
          </F>
        )}
        {span && sc.narration.trim() && !sc.voiceTake && (
          <p className="nle-note">
            길이를 바꾸면 이 장면 말 빠르기가 0.7~1.3배 안에서 맞춰져요. 타임라인 음성 블록 끝을
            끌어도 돼요. 실제 길이는 MP4를 만들 때 음성으로 다시 정해져요.
          </p>
        )}
        {span && (
          <div className="nle-row">
            <F label="말 시작 (초 뒤)">
              <input
                type="number"
                min={0}
                max={MAX_LEAD}
                step={0.1}
                value={sc.lead ?? 0}
                onChange={e => {
                  const n = Number(e.target.value);
                  if (n >= 0 && n <= MAX_LEAD) setDoc(leadScene(doc, i, n), '말 시작');
                }}
              />
            </F>
            <F label="끝 여유 (초)">
              <input
                type="number"
                min={0}
                max={MAX_HOLD}
                step={0.1}
                value={sc.hold ?? 0}
                onChange={e => {
                  const n = Number(e.target.value);
                  if (n >= 0 && n <= MAX_HOLD)
                    setDoc(holdScene(doc, i, sc.seconds - (sc.hold ?? 0) + n), '끝 여유');
                }}
              />
            </F>
          </div>
        )}
      </section>
      <section>
        <h3>이 장면 목소리</h3>
        <F label="목소리">
          <Select
            aria-label="이 장면 목소리"
            value={sc.voice?.name ?? ''}
            onChange={e =>
              setVoice(
                e.target.value
                  ? { name: e.target.value as OpenAiVoice, speed: v.speed }
                  : undefined,
                '장면 목소리'
              )
            }
          >
            <option value="">
              영상 기본 ({base.name} · {base.speed.toFixed(2)}배)
            </option>
            {OPENAI_VOICES.map(x => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </F>
        <F label={`말 빠르기 ${v.speed.toFixed(2)}배`}>
          <input
            type="range"
            aria-label="이 장면 말 빠르기"
            min={0.7}
            max={1.3}
            step={0.05}
            value={v.speed}
            onChange={e =>
              setVoice({ name: v.name, speed: Number(e.target.value) }, '장면 말 빠르기')
            }
          />
        </F>
        <button
          type="button"
          className="nle-btn"
          disabled={busy || !sc.narration.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              setSample(await voiceSample(v, sc.narration));
            } catch (e) {
              onError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? '만드는 중…' : '이 장면 미리 듣기'}
        </button>
        {sample && (
          <>
            <audio controls autoPlay src={sample.audio} aria-label="장면 목소리 미리 듣기" />
            <p className="nle-note">
              “{sample.text}”{sample.voice === 'synthetic' ? ' · 개발용 무음 목소리' : ''}
            </p>
          </>
        )}
        <p className="nle-note">
          빠르기를 바꾸면 이 장면만 따로 정해져요. 미리 듣기는 첫 문장만, 오늘 쓸 수 있는 음성 글자
          수에서 빠집니다.
        </p>
      </section>
      <section>
        <h3>내 목소리</h3>
        <VoiceRecorder
          scene={i}
          take={sc.voiceTake}
          disabled={!!sc.card}
          onError={onError}
          onTake={t => {
            const next = { ...sc };
            if (t) next.voiceTake = t;
            else delete next.voiceTake;
            replace(next, t ? '내 목소리 녹음' : '녹음 빼기');
          }}
        />
      </section>
    </div>
  );
}

function ThumbPanel({
  doc,
  setDoc,
  setSel,
  onError,
  notify,
  videoTitle,
  thumbnailImage,
}: InspectorProps) {
  const t = doc.thumbnail,
    [preview, setPreview] = useState(''),
    [busy, setBusy] = useState(false);
  const set = (next: VideoDoc['thumbnail'], note: string) => {
    const d = { ...doc };
    if (next) d.thumbnail = next;
    else delete d.thumbnail;
    setDoc(d, note);
  };
  const put = (p: Partial<NonNullable<VideoDoc['thumbnail']>>, note: string) => {
    const next = { ...t!, ...p };
    for (const k of ['kicker', 'image', 'prompt'] as const) if (!next[k]) delete next[k];
    set(next, note);
  };
  // 글·사진을 고칠 때마다 서버가 그린 것과 같은 미리 보기(잠깐 멈춘 뒤 한 번).
  useEffect(() => {
    if (!t?.title.trim()) return setPreview('');
    let live = true;
    const h = setTimeout(() => {
      thumbnailImage(t, 360)
        .then(img => live && setPreview(img))
        .catch(e => live && onError((e as Error).message));
    }, 450);
    return () => {
      live = false;
      clearTimeout(h);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.title, t?.kicker, t?.image, doc.ratio, doc.font]);
  const scenePhotos = doc.scenes
    .map((sc, i) => ({ i, image: sc.image }))
    .filter((x): x is { i: number; image: string } => !!x.image);
  return (
    <div className="nle-insp">
      <Head
        title="썸네일"
        sub="영상 안에는 들어가지 않아요. 결과 카드와 릴스 표지로 써요."
        onBack={() => setSel({ kind: 'doc' })}
      />
      {!t ? (
        <section>
          <p className="nle-note">
            아직 썸네일이 없어요. 영상 제목으로 하나 만들어 고칠 수 있어요.
          </p>
          <button
            type="button"
            className="nle-btn"
            onClick={() =>
              set(
                {
                  title: Array.from(videoTitle || '제목')
                    .slice(0, 60)
                    .join(''),
                },
                '썸네일 만들기'
              )
            }
          >
            썸네일 만들기
          </button>
        </section>
      ) : (
        <>
          <section>
            <div className="nle-thumbPreview" data-ratio={doc.ratio}>
              {preview ? (
                <img src={preview} alt="썸네일 미리 보기" />
              ) : (
                <span className="nle-note">미리 보기를 만드는 중…</span>
              )}
            </div>
            <button
              type="button"
              className="nle-btn"
              disabled={busy || !t.title.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  const a = document.createElement('a');
                  a.href = await thumbnailImage(t);
                  a.download = `${(videoTitle || '영상').replace(/[\\/:*?"<>|]/g, ' ').trim()} 썸네일.jpg`;
                  a.click();
                } catch (e) {
                  onError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? '만드는 중…' : '썸네일 받기 (JPG)'}
            </button>
          </section>
          <section>
            <h3>글자</h3>
            <F label="말머리 (작은 한 줄)" hint={<Counter value={t.kicker ?? ''} max={18} />}>
              <input
                aria-label="썸네일 말머리"
                maxLength={18}
                value={t.kicker ?? ''}
                onChange={e => put({ kicker: e.target.value }, '썸네일 말머리')}
              />
            </F>
            <F label="제목 (줄은 ' / '로 나눠요)" hint={<Counter value={t.title} max={60} />}>
              <textarea
                aria-label="썸네일 제목"
                rows={3}
                maxLength={60}
                value={t.title}
                onChange={e => put({ title: e.target.value }, '썸네일 제목')}
              />
            </F>
          </section>
          <section>
            <h3>사진</h3>
            <F label="사진 올리기">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async e => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    put({ image: await resizeImage(f, 1920) }, '썸네일 사진');
                  } catch (x) {
                    onError((x as Error).message);
                  }
                }}
              />
            </F>
            <AiImageMaker
              target="video"
              ratio={doc.ratio}
              headline={t.title.replace(/\s*\/\s*/g, ' ')}
              body={t.prompt ?? ''}
              onUse={uri => {
                put({ image: uri }, 'AI 썸네일 사진');
                notify('썸네일에 AI 사진을 넣었어요. 저장해야 결과 카드에 보여요.');
              }}
            />
            {scenePhotos.length > 0 && (
              <>
                <p className="nle-note">장면 사진 가져오기</p>
                <div className="nle-thumbPick">
                  {scenePhotos.map(x => (
                    <button
                      key={x.i}
                      type="button"
                      aria-label={`${x.i + 1}번 장면 사진을 썸네일로`}
                      onClick={() => put({ image: x.image }, '장면 사진을 썸네일로')}
                    >
                      <img src={x.image} alt="" />
                    </button>
                  ))}
                </div>
              </>
            )}
            {t.image && (
              <button
                type="button"
                className="nle-btn"
                onClick={() => put({ image: undefined }, '썸네일 사진 빼기')}
              >
                사진 빼기
              </button>
            )}
          </section>
          <section>
            <button
              type="button"
              className={`nle-btn nle-danger`}
              onClick={() => set(undefined, '썸네일 빼기')}
            >
              썸네일 빼기
            </button>
          </section>
        </>
      )}
    </div>
  );
}

function CaptionPanel({
  doc,
  setDoc,
  i,
  k,
  setSel,
  notify,
}: InspectorProps & { i: number; k: number }) {
  const sc = doc.scenes[i],
    c = sc.captions[k],
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    locked = timingLocked(sc);
  const setText = (text: string) =>
    setDoc(
      {
        ...doc,
        scenes: doc.scenes.map((x, j) =>
          j === i ? { ...x, captions: x.captions.map((y, m) => (m === k ? { ...y, text } : y)) } : x
        ),
      },
      '자막 글'
    );
  return (
    <div className="nle-insp">
      <Head
        title={`자막 · 장면 ${i + 1}`}
        sub={`${c.start}초 ~ ${c.end}초`}
        onBack={() => setSel({ kind: 'scene', i })}
      />
      {locked ? (
        <section>
          <F label="문장" hint={<Counter value={c.text} max={40} />}>
            <textarea rows={3} value={c.text} onChange={e => setText(e.target.value)} />
          </F>
          <div className="nle-grid2">
            <F label="시작 (초)">
              <input
                type="number"
                step={0.1}
                min={0}
                value={c.start}
                onChange={e =>
                  setDoc(
                    manualCaptions(resizeCaption(doc, i, k, 'start', Number(e.target.value)), i),
                    '자막 시간'
                  )
                }
              />
            </F>
            <F label="끝 (초)">
              <input
                type="number"
                step={0.1}
                min={0}
                value={c.end}
                onChange={e =>
                  setDoc(
                    manualCaptions(resizeCaption(doc, i, k, 'end', Number(e.target.value)), i),
                    '자막 시간'
                  )
                }
              />
            </F>
          </div>
          <p className="nle-note">
            {sc.captionTiming === 'manual'
              ? '자막 시간을 직접 정했어요. MP4에서도 이 시간을 그대로 써요.'
              : '자막 글은 낭독과 달라도 그대로 나가요. 시간은 MP4를 만들 때 음성에 맞춰요. 시간을 바꾸면 그 시간을 그대로 써요.'}
          </p>
          <div className="nle-row">
            {sc.captionTiming === 'manual' && (
              <button
                type="button"
                className="nle-btn"
                onClick={() => setDoc(resetCaptionsToVoice(doc, i), '자막을 음성에 다시 맞추기')}
              >
                음성에 다시 맞추기
              </button>
            )}
            <button type="button" className="nle-btn" onClick={() => setSel({ kind: 'voice', i })}>
              낭독 문장 보기
            </button>
          </div>
        </section>
      ) : (
        <section>
          <F label="문장" hint={<Counter value={c.text} max={40} />}>
            <textarea rows={3} value={c.text} onChange={e => setText(e.target.value)} />
          </F>
          <div className="nle-grid2">
            <F label="시작 (초)">
              <input
                type="number"
                step={0.1}
                min={0}
                value={c.start}
                onChange={e =>
                  setDoc(resizeCaption(doc, i, k, 'start', Number(e.target.value)), '자막 시간')
                }
              />
            </F>
            <F label="끝 (초)">
              <input
                type="number"
                step={0.1}
                min={0}
                value={c.end}
                onChange={e =>
                  setDoc(resizeCaption(doc, i, k, 'end', Number(e.target.value)), '자막 시간')
                }
              />
            </F>
          </div>
          <p className="nle-note">타임라인에서 자막 블록을 끌거나 양끝을 당겨도 됩니다.</p>
          <button
            type="button"
            className={`nle-btn nle-danger`}
            onClick={() => {
              setDoc(removeCaption(doc, i, k), '자막 빼기');
              setSel({ kind: 'scene', i });
            }}
          >
            이 자막 빼기
          </button>
        </section>
      )}
      <section>
        <h3>단어 고치기</h3>
        <div className="nle-grid2">
          <F label="틀린 단어">
            <input value={from} onChange={e => setFrom(e.target.value)} />
          </F>
          <F label="바른 단어">
            <input value={to} onChange={e => setTo(e.target.value)} />
          </F>
        </div>
        <div className="nle-row">
          <button
            type="button"
            className="nle-btn"
            disabled={!from || !c.text.includes(from)}
            onClick={() => {
              setDoc(replaceWord(doc, from, to, { scene: i, caption: k }), '단어 고치기');
              notify('이 자막을 고쳤습니다.');
            }}
          >
            이 자막만
          </button>
          <button
            type="button"
            className="nle-btn"
            disabled={!from || !countWord(doc, from)}
            onClick={() => {
              const n = countWord(doc, from);
              setDoc(replaceWord(doc, from, to, { all: true }), '단어 모두 고치기');
              notify(`같은 단어 ${n}곳을 모두 고쳤습니다. 낭독 문장도 같이 바뀌었습니다.`);
            }}
          >
            모두 바꾸기 ({from ? countWord(doc, from) : 0})
          </button>
        </div>
      </section>
    </div>
  );
}

function MusicPanel({ doc, setDoc, audio, setSel }: InspectorProps) {
  const b = doc.bgm,
    set = (p: Partial<NonNullable<VideoDoc['bgm']>>) =>
      setDoc({ ...doc, bgm: { ...b!, ...p } }, '배경음악');
  return (
    <div className="nle-insp">
      <Head title="배경음악" onBack={() => setSel({ kind: 'doc' })} />
      <section>
        <F label="음원">
          <Select
            value={b?.file ?? ''}
            onChange={e => {
              const a = audio.find(x => `${x.id}.${x.ext}` === e.target.value);
              if (!a) {
                const next = { ...doc };
                delete next.bgm;
                setDoc(next, '배경음악 빼기');
                return;
              }
              setDoc(
                {
                  ...doc,
                  bgm: {
                    file: `${a.id}.${a.ext}`,
                    title: a.name,
                    author: '',
                    source: a.source || '직접 올림',
                    license: a.license,
                    start: b?.start ?? 0,
                    volume: b?.volume ?? 0.25,
                    fadeIn: b?.fadeIn ?? 0,
                    fadeOut: b?.fadeOut ?? 2,
                    duck: b?.duck ?? true,
                  },
                },
                '배경음악'
              );
            }}
          >
            <option value="">없음</option>
            {audio
              .filter(a => a.license !== VOICE_TAKE_LICENSE)
              .map(a => (
                <option key={a.id} value={`${a.id}.${a.ext}`}>
                  {a.name} ({a.duration}초)
                </option>
              ))}
          </Select>
        </F>
        {!audio.length && (
          <p className="nle-note">
            올린 음악이 없습니다. 이용 조건을 확인한 음악을 먼저 올려 주세요.
          </p>
        )}
        {b && (
          <>
            <F label={`볼륨 ${Math.round(b.volume * 100)}%`}>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={b.volume}
                onChange={e => set({ volume: Number(e.target.value) })}
              />
            </F>
            <div className="nle-grid2">
              <F label="시작 구간 (초)">
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={b.start}
                  onChange={e => set({ start: Math.max(0, Number(e.target.value)) })}
                />
              </F>
              <F label="페이드 인 (초)">
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={b.fadeIn}
                  onChange={e => set({ fadeIn: Math.min(10, Math.max(0, Number(e.target.value))) })}
                />
              </F>
              <F label="페이드 아웃 (초)">
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={b.fadeOut}
                  onChange={e =>
                    set({ fadeOut: Math.min(10, Math.max(0, Number(e.target.value))) })
                  }
                />
              </F>
            </div>
            <label className="nle-check">
              <input
                type="checkbox"
                checked={b.duck}
                onChange={e => set({ duck: e.target.checked })}
              />
              말할 때 음악 낮추기 (MP4에서)
            </label>
            <p className="nle-note">
              음원: {b.title} · 출처 {b.source} · 이용 조건 {b.license}
            </p>
          </>
        )}
      </section>
    </div>
  );
}

const ANIMS: [TextLayer['anim'], string][] = [
  ['none', '없음'],
  ['fade', '서서히'],
  ['rise', '떠오름'],
  ['slide', '밀려 들어옴'],
];
/** 나타남 속도 곡선(정보 전달 요소와 같은 이징). */
const LAYER_EASES: [NonNullable<TextLayer['ease']>, string][] = [
  ['out', '끝이 느리게'],
  ['in', '시작이 느리게'],
  ['in-out', '둘 다 느리게'],
  ['linear', '일정하게'],
];

function LayerPanel({
  doc,
  setDoc,
  i,
  id,
  setSel,
  notify,
  newId,
  onError,
}: InspectorProps & { i: number; id: string }) {
  const sc = doc.scenes[i],
    k = layerIndex(sc, id),
    l = sc.layers![k];
  const up = (p: Partial<TextLayer> | Partial<ImageLayer>, note: string) =>
    setDoc(updateLayer(doc, i, id, p), note);
  const timing = (
    <div className="nle-grid2">
      <F label="시작 (초)">
        <input
          type="number"
          min={0}
          step={0.1}
          value={l.start}
          onChange={e =>
            setDoc(resizeLayerTime(doc, i, id, 'start', Number(e.target.value)), '요소 시간')
          }
        />
      </F>
      <F label="끝 (초)">
        <input
          type="number"
          min={0}
          step={0.1}
          value={l.end}
          onChange={e =>
            setDoc(resizeLayerTime(doc, i, id, 'end', Number(e.target.value)), '요소 시간')
          }
        />
      </F>
    </div>
  );
  const actions = (
    <div className="nle-row">
      <button
        type="button"
        className="nle-btn"
        disabled={k === sc.layers!.length - 1}
        onClick={() => setDoc(reorderLayer(doc, i, id, 1), '요소 순서')}
      >
        앞으로
      </button>
      <button
        type="button"
        className="nle-btn"
        disabled={k === 0}
        onClick={() => setDoc(reorderLayer(doc, i, id, -1), '요소 순서')}
      >
        뒤로
      </button>
      <button
        type="button"
        className="nle-btn"
        onClick={() => {
          const nid = newId('el'),
            r = duplicateLayer(doc, i, id, nid);
          if (!r) return notify('요소는 장면마다 10개까지예요.');
          setDoc(r, '요소 복제');
          setSel({ kind: 'layer', i, id: nid });
        }}
      >
        복제
      </button>
      <button
        type="button"
        className={`nle-btn nle-danger`}
        onClick={() => {
          setDoc(removeLayer(doc, i, id), '요소 지우기');
          setSel({ kind: 'scene', i });
        }}
      >
        지우기
      </button>
    </div>
  );
  if (l.kind === 'image')
    return (
      <div className="nle-insp">
        <Head
          title={`이미지 · 장면 ${i + 1}`}
          sub="뷰어에서 끌어 옮기고, 손잡이로 크기를 바꿔요."
          onBack={() => setSel({ kind: 'scene', i })}
        />
        <section>
          <F label="이미지 바꾸기">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async e => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  up({ src: await resizeImage(f) }, '이미지 바꾸기');
                } catch (x) {
                  onError((x as Error).message);
                }
              }}
            />
          </F>
          <F label={`모서리 ${Math.round(l.radius * 100)}%`}>
            <input
              type="range"
              min={0}
              max={0.5}
              step={0.02}
              value={l.radius}
              onChange={e => up({ radius: Number(e.target.value) }, '모서리')}
            />
          </F>
          <Seg
            label="나타남"
            value={l.anim}
            options={ANIMS}
            onChange={v => up({ anim: v }, '나타남')}
          />
          {l.anim !== 'none' && (
            <Seg
              label="나타남 속도"
              value={l.ease ?? (l.anim === 'slide' ? 'out' : 'linear')}
              options={LAYER_EASES}
              onChange={v => up({ ease: v }, '나타남 속도')}
            />
          )}
          {timing}
          {actions}
        </section>
      </div>
    );
  const t = l as TextLayer;
  return (
    <div className="nle-insp">
      <Head
        title={`글자 · 장면 ${i + 1}`}
        sub="뷰어에서 끌어 옮기고, 모서리로 크기, 좌우로 줄바꿈 폭을 바꿔요. 두 번 누르면 바로 고쳐요."
        onBack={() => setSel({ kind: 'scene', i })}
      />
      <section>
        <F label="글">
          <textarea
            rows={3}
            value={t.text}
            onChange={e => e.target.value.trim() && up({ text: e.target.value }, '요소 글')}
          />
        </F>
        <F label={`크기 ${t.size}px`}>
          <input
            type="range"
            min={16}
            max={240}
            step={1}
            value={t.size}
            onChange={e => up({ size: Number(e.target.value) }, '글자 크기')}
          />
        </F>
        <Seg
          label="굵기"
          value={String(t.weight) as '400' | '700'}
          options={[
            ['400', '보통'],
            ['700', '굵게'],
          ]}
          onChange={v => up({ weight: Number(v) as 400 | 700 }, '굵기')}
        />
        <Seg
          label="정렬"
          value={t.align}
          options={[
            ['left', '왼쪽'],
            ['center', '가운데'],
            ['right', '오른쪽'],
          ]}
          onChange={v => up({ align: v }, '정렬')}
        />
        <div className="nle-grid2">
          <F label="글자 색">
            <input
              type="color"
              value={t.color}
              onChange={e => up({ color: e.target.value }, '글자 색')}
            />
          </F>
          <F label="상자 색">
            <span className="nle-row">
              <input
                type="color"
                value={t.bg ?? FRAME_BRAND_DEFAULT}
                onChange={e => up({ bg: e.target.value }, '상자 색')}
              />
              {t.bg && (
                <button
                  type="button"
                  className="nle-btn"
                  onClick={() => up({ bg: undefined }, '상자 빼기')}
                >
                  없음
                </button>
              )}
            </span>
          </F>
        </div>
        <div className="nle-grid2">
          <F label={`행간 ${t.lineHeight.toFixed(2)}`}>
            <input
              type="range"
              min={0.8}
              max={2.5}
              step={0.05}
              value={t.lineHeight}
              onChange={e => up({ lineHeight: Number(e.target.value) }, '행간')}
            />
          </F>
          <F label={`자간 ${t.letterSpacing}px`}>
            <input
              type="range"
              min={-20}
              max={40}
              step={1}
              value={t.letterSpacing}
              onChange={e => up({ letterSpacing: Number(e.target.value) }, '자간')}
            />
          </F>
        </div>
        <label className="nle-check">
          <input
            type="checkbox"
            checked={!!t.highlight}
            onChange={e =>
              up({ highlight: e.target.checked ? FRAME_HIGHLIGHT_DEFAULT : undefined }, '강조')
            }
          />
          장면 강조 단어를 노랗게 ({(sc.keywords ?? []).join(', ') || '강조 단어 없음'})
        </label>
        <Seg
          label="나타남"
          value={t.anim}
          options={ANIMS}
          onChange={v => up({ anim: v }, '나타남')}
        />
        {t.anim !== 'none' && (
          <Seg
            label="나타남 속도"
            value={t.ease ?? (t.anim === 'slide' ? 'out' : 'linear')}
            options={LAYER_EASES}
            onChange={v => up({ ease: v }, '나타남 속도')}
          />
        )}
        {timing}
        {actions}
      </section>
    </div>
  );
}

function TemplateTextPanel({
  doc,
  setDoc,
  i,
  field,
  setSel,
  sceneLayers,
  newId,
  notify,
}: InspectorProps & { i: number; field: 'headline' | 'body' }) {
  const sc = doc.scenes[i],
    lay = sceneLayers[i],
    boxes = lay?.boxes ?? [];
  return (
    <div className="nle-insp">
      <Head
        title={`${field === 'headline' ? '화면 제목' : '화면 본문'} · 장면 ${i + 1}`}
        sub="템플릿이 정한 자리에 그려지는 글이에요. 뷰어에서 두 번 누르면 바로 고쳐요."
        onBack={() => setSel({ kind: 'scene', i })}
      />
      <section>
        <F
          label={field === 'headline' ? '화면 제목' : '화면 본문'}
          hint={<Counter value={sc[field]} max={field === 'headline' ? 24 : 60} />}
        >
          <textarea
            rows={3}
            value={sc[field]}
            onChange={e =>
              setDoc(
                {
                  ...doc,
                  scenes: doc.scenes.map((x, k) =>
                    k === i ? { ...x, [field]: e.target.value } : x
                  ),
                },
                '화면 글'
              )
            }
          />
        </F>
      </section>
      <section>
        <h3>자유 배치로 풀기</h3>
        <p className="nle-note">
          제목·본문을 지금과 똑같은 모습의 글자 요소로 바꿔요. 그다음부터 끌어서 옮기고,
          크기·색·나타남을 따로 정할 수 있어요.
        </p>
        <button
          type="button"
          className={`nle-btn nle-primary`}
          disabled={!lay || !boxes.length}
          onClick={() => {
            const ids: Record<string, string> = {};
            const r = detachTemplateText(
              doc,
              i,
              boxes,
              lay!.width,
              lay!.height,
              f => (ids[f] = newId(f === 'headline' ? 'title' : 'body'))
            );
            if (!r) return notify('요소는 장면마다 10개까지예요.');
            setDoc(r, '자유 배치로 풀기');
            setSel({ kind: 'layer', i, id: ids[field] ?? Object.values(ids)[0] });
            notify('제목·본문을 글자 요소로 풀었어요. 이제 뷰어에서 끌어 옮길 수 있어요.');
          }}
        >
          자유 배치로 풀기
        </button>
      </section>
    </div>
  );
}

const MOTION_LABEL: Record<string, string> = {
  none: '움직임 없음',
  fade: '서서히',
  zoom: '다가감',
  slide: '밀려옴',
};
/** 'AI로 수정': 범위(현재 장면·영상 전체)를 고르고 말로 요청하면, 바뀔 곳을 먼저 보여 주고 적용한다. */
function AiPanel({
  doc,
  setDoc,
  sel,
  setSel,
  aiEdit,
  currentScene,
  notify,
  onError,
}: InspectorProps) {
  // 검수에서 넘어오면 범위·요청이 채워져 있다(AI는 누를 때만 부른다).
  const preset = sel.kind === 'ai' ? sel.preset : undefined,
    aiOff = textAiOff(useTextAi());
  const [scope, setScope] = useState<'scene' | 'all'>(
      preset ? (preset.scene === 'all' ? 'all' : 'scene') : 'all'
    ),
    [scene] = useState(() => (preset && preset.scene !== 'all' ? preset.scene : currentScene())),
    [text, setText] = useState(preset?.text ?? ''),
    [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    proposal: AiProposal;
    usage: { used: number; limit: number };
  } | null>(null);
  const chips =
    scope === 'all'
      ? [
          '영상 전체 톤 통일',
          '자막을 짧고 리듬감 있게',
          '장면 흐름과 전환 다듬기',
          '제목을 더 강하게',
        ]
      : ['이 장면 제목을 더 강하게', '자막을 더 짧게', '어울리는 움직임으로'];
  const ask = async (instruction: string) => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await aiEdit(scope === 'all' ? 'all' : scene, instruction));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // 검수의 'AI로 모두 고치기'로 오면 채운 요청을 바로 보낸다(누른 그 버튼이 곧 요청이다).
  // 한 번만 보낸다(개발 모드의 효과 두 번 실행에도 AI를 두 번 부르지 않게).
  const autoSent = useRef(false);
  useEffect(() => {
    if (preset?.auto && !aiOff && !autoSent.current) {
      autoSent.current = true;
      void ask(preset.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const p = result?.proposal;
  return (
    <div className="nle-insp">
      <Head
        title="✦ AI로 수정"
        sub="바로 바뀌지 않아요. 바뀔 곳을 보고 적용해요."
        onBack={() => setSel({ kind: 'doc' })}
      />
      <div className="nle-tabs" role="tablist">
        {(
          [
            ['scene', `현재 장면 ${scene + 1}`],
            ['all', '영상 전체'],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={scope === v}
            onClick={() => {
              setScope(v);
              setResult(null);
            }}
          >
            {l}
          </button>
        ))}
      </div>
      <section>
        <p className="nle-aiLead">
          {scope === 'all'
            ? '영상 전체를 어떻게 바꿀까요?'
            : `${scene + 1}번 장면을 어떻게 바꿀까요?`}
        </p>
        <p className="nle-note">
          대본, 장면 흐름, 스타일, 자막 등 원하는 변경을 자연스럽게 말해 주세요.
        </p>
        {aiOff && (
          <p className="nle-warn" role="note">
            {aiOff}
          </p>
        )}
        <div className="nle-chips">
          {chips.map(c => (
            <button
              key={c}
              type="button"
              disabled={busy || !!aiOff}
              onClick={() => {
                setText(c);
                void ask(c);
              }}
            >
              {c}
            </button>
          ))}
        </div>
        <textarea
          rows={3}
          aria-label="AI에게 요청할 내용"
          placeholder="예: 20대 직장인 말투로, 자막은 한 줄 10자 안팎으로"
          value={text}
          maxLength={1500}
          onChange={e => setText(e.target.value)}
        />
        <button
          type="button"
          className={`nle-btn nle-primary`}
          disabled={busy || !text.trim() || !!aiOff}
          onClick={() => void ask(text)}
        >
          {busy ? 'AI가 고치는 중…' : 'AI에게 요청'}
        </button>
        <p className="nle-note">
          횟수 제한 없이 요청할 수 있어요(비용은 사용 기록에 남아요). 자료에 없는 가격·날짜는 만들지
          않게 했어요.
        </p>
      </section>
      {p && (
        <section aria-label="AI 제안">
          <h3>바뀔 곳</h3>
          <p className="nle-quote">{p.summary}</p>
          {!p.scenes.length && (
            <p className="nle-note">
              바꿀 곳이 없다는 답이에요. 요청을 조금 더 구체적으로 적어 보세요.
            </p>
          )}
          <ul className="nle-diff">
            {p.scenes.flatMap(e => {
              const sc = doc.scenes[e.i];
              if (!sc) return [];
              const n = e.i + 1,
                rows: [string, string, string][] = [];
              if (e.headline !== undefined) rows.push([`${n}번 제목`, sc.headline, e.headline]);
              if (e.body !== undefined) rows.push([`${n}번 본문`, sc.body, e.body]);
              e.captions?.forEach((c, k) => {
                if (sc.captions[k] && c !== sc.captions[k].text)
                  rows.push([`${n}번 자막 ${k + 1}`, sc.captions[k].text, c]);
              });
              if (e.narration !== undefined) rows.push([`${n}번 낭독`, sc.narration, e.narration]);
              if (e.keywords)
                rows.push([
                  `${n}번 강조 단어`,
                  (sc.keywords ?? []).join(', '),
                  e.keywords.join(', '),
                ]);
              if (e.motion)
                rows.push([`${n}번 움직임`, MOTION_LABEL[sc.motion], MOTION_LABEL[e.motion]]);
              if (e.transition)
                rows.push([
                  `${n}번 다음 전환`,
                  TRANSITION_LABELS.find(x => x[0] === (sc.transition ?? doc.transition))![1],
                  TRANSITION_LABELS.find(x => x[0] === e.transition)![1],
                ]);
              if (e.transitionSeconds !== undefined)
                rows.push([
                  `${n}번 전환 시간`,
                  `${transitionLength(doc, e.i)}초`,
                  `${e.transitionSeconds}초`,
                ]);
              e.layers?.forEach(l => {
                const o = sc.layers?.find(x => x.id === l.id) as { text: string } | undefined;
                if (o) rows.push([`${n}번 글자 요소`, o.text, l.text]);
              });
              return rows.map(([label, a, b], k) => (
                <li key={e.i + ':' + k}>
                  <b>{label}</b>
                  <span className="nle-before">{a || '(없음)'}</span>
                  <span className="nle-after">{b}</span>
                </li>
              ));
            })}
          </ul>
          {p.dropped.length > 0 && (
            <p className="nle-note">맞지 않아 뺀 것: {p.dropped.join(', ')}</p>
          )}
          <div className="nle-row">
            <button
              type="button"
              className={`nle-btn nle-primary`}
              disabled={!p.scenes.length}
              onClick={() => {
                setDoc(applyAiEdit(doc, p), 'AI 수정');
                setResult(null);
                notify('AI 제안을 적용했어요. ⌘Z로 되돌릴 수 있어요.');
              }}
            >
              적용
            </button>
            <button type="button" className="nle-btn" onClick={() => setResult(null)}>
              버리기
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/** 발음 사전과 음성에 보내는 글 미리 보기. 숫자는 자동으로 한글 읽기로 바꾸고, 자막은 쓴 글 그대로다. */
function PronounceSection({
  doc,
  setDoc,
  onError,
}: Pick<InspectorProps, 'doc' | 'setDoc' | 'onError'>) {
  const toText = (d: VideoDoc) => (d.pronounce ?? []).map(e => `${e.from}=${e.to}`).join('\n');
  const [text, setText] = useState(toText(doc));
  const first = doc.scenes.map(x => splitSentences(x.narration)[0]).find(Boolean) ?? '';
  const save = () => {
    try {
      const list = parsePronounce(text);
      const next = { ...doc };
      if (list.length) next.pronounce = list;
      else delete next.pronounce;
      if (toText(next) !== toText(doc)) setDoc(next, '발음 사전');
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <section>
      <h3>발음</h3>
      <p className="nle-note">
        숫자는 음성에서 자동으로 한글로 읽어요(54% → 오십사 퍼센트, 3명 → 세 명). 브랜드 영어
        이름처럼 잘못 읽는 말은 아래에 &ldquo;원래 글=읽기&rdquo;로 한 줄씩 적어 주세요. 자막은 쓴
        글 그대로예요.
      </p>
      <textarea
        rows={3}
        aria-label="발음 사전"
        placeholder={'HaruCafe=하루카페\nlatte=라떼'}
        value={text}
        onChange={e => setText(e.target.value)}
        onBlur={save}
      />
      {first && (
        <p className="nle-note">
          음성에 보내는 첫 문장: &ldquo;{speakable(first, doc.pronounce)}&rdquo;
        </p>
      )}
    </section>
  );
}

/** 전에 올린 영상에서 골라 이 장면에 넣는다(다시 올리지 않게). */
function SourceSelect({ onPick }: { onPick: (id: string, duration: number) => void }) {
  const [list, setList] = useState<{ id: string; name: string; duration: number }[] | null>(null);
  useEffect(() => {
    apiFetch<{ sources?: { id: string; name: string; duration: number; status: string }[] }>(
      '/api/cora/video-sources'
    )
      .then(v => setList((v.sources ?? []).filter(x => x.status === 'ready')))
      .catch(() => setList([]));
  }, []);
  if (!list?.length) return null;
  return (
    <F label="전에 올린 영상에서 고르기">
      <Select
        value=""
        onChange={e => {
          const x = list.find(y => y.id === e.target.value);
          if (x) onPick(x.id, x.duration);
        }}
      >
        <option value="">영상을 고르세요</option>
        {list.map(x => (
          <option key={x.id} value={x.id}>
            {x.name} · {Math.floor(x.duration / 60)}분 {Math.round(x.duration % 60)}초
          </option>
        ))}
      </Select>
    </F>
  );
}
