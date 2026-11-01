'use client';
// AI로 영상 만들기(회의 10/20 → 10/27 영상 유형·정보 전달):
// ① 영상 유형(정보 전달, 나머지는 준비 중) → ② 숏폼/롱폼 → ③ 세부 모양(비우면 AI가 고름) → ④ 주제·자료 → ⑤ 대본 확인
// (장면마다 화면 요소 이름표와 바꾸기, 사진 장면은 'AI로 만들기 / 내가 올리기' 고르기, 자막 자리) → 영상 문서 → 편집기.
import React, { useRef, useState } from 'react';
import { api } from './app';
import {
  SHORTS_MIN_SCENES,
  SHORTS_MAX_SCENES,
  SHORTS_DEFAULT_SCENES,
  needsSecondShot,
  hasEndingCall,
  SCRIPT_TRANSITIONS,
  LONG_MIN_SCENES,
  LONG_MAX_SCENES,
  VIDEO_TYPES,
  INFO_SHAPES,
  shortsSeconds,
  titleLines,
  starKeywords,
  type ShortsScript,
  type InfoShape,
} from '../utils/shorts-script';
import { SHORT_MAX_SECONDS } from '../utils/scene-doc';
import { VISUAL_KINDS, cardFallback, type SceneVisual } from '../utils/visual';
import { resizeImage } from '../utils/upload';
import { useTextAi, textAiOff } from '@/hooks/use-text-ai';
import { useSession } from '@/hooks/use-session';
import { useAiImageState, type AiImageState } from '@/features/card-editor';
import { ReferenceInput } from './reference-input';
import { Choices } from './choices';
import type { VideoReference } from '../utils/reference';
import { TRANSITION_LABELS } from './nle/timeline';
import { TransitionSpeed } from './nle/transition-speed';
import type { Transition } from '../utils/scene-doc';
import { Select } from '@/components/ui/select';

type Created = {
  doc: {
    meta: { id: string; version: number };
    doc: { scenes: { image?: string }[]; thumbnail?: { image?: string } } & Record<string, unknown>;
  };
};
type Pic = 'ai' | 'upload';
const KIND_LABEL = Object.fromEntries(VISUAL_KINDS.map(k => [k.kind, k.label])) as Record<
  SceneVisual['kind'],
  string
>;
/** 대본 확인에 보여 줄 요소 이름표(예: '숫자 게이지 · 27.6%'). */
export function visualTag(v: SceneVisual) {
  const d =
    v.kind === 'number'
      ? v.value
      : v.kind === 'flow'
        ? `${v.steps.length}단계`
        : v.kind === 'compare'
          ? `${v.columns[0]} vs ${v.columns[1]}`
          : v.kind === 'list'
            ? `${v.items.length}개`
            : v.kind === 'bars'
              ? v.items.map(x => `${x.label} ${x.value}${v.unit}`).join(' · ')
              : v.kind === 'card'
                ? v.title
                : v.kind === 'relation'
                  ? `${v.left} → ${v.right}`
                  : v.kind === 'ticker'
                    ? `${v.words.length}개`
                    : v.kind === 'source'
                      ? v.name
                      : '';
  return `${KIND_LABEL[v.kind]}${d ? ` · ${d}` : ''}`;
}
/** 만들 때 고르는 자막 자리. 숏폼 '아래'도 앱 버튼이 가리는 아래 35% 밖(0.62). */
const CAPTION_SPOTS = [
  { id: 'auto', label: '기본 자리' },
  { id: 'top', label: '위' },
  { id: 'middle', label: '가운데' },
  { id: 'bottom', label: '아래' },
] as const;
type Spot = (typeof CAPTION_SPOTS)[number]['id'];
const spotPos = (spot: Spot, long: boolean) =>
  spot === 'auto'
    ? undefined
    : { x: 0.5, y: spot === 'top' ? 0.2 : spot === 'middle' ? 0.5 : long ? 0.88 : 0.62 };

export function ShortsMaker({
  clientId,
  busy,
  onOpen,
}: {
  clientId: string;
  busy: boolean;
  onOpen: (id: string) => void;
}) {
  const [type, setType] = useState<'reel' | 'info'>('reel'),
    [kind, setKind] = useState<'short' | 'long'>('short'),
    [shape, setShape] = useState<InfoShape | ''>(''),
    [topic, setTopic] = useState(''),
    [audience, setAudience] = useState(''),
    [material, setMaterial] = useState(''),
    [count, setCount] = useState(SHORTS_DEFAULT_SCENES);
  const [script, setScript] = useState<ShortsScript | null>(null),
    [fix, setFix] = useState(''),
    [work, setWork] = useState(''),
    [error, setError] = useState(''),
    [note, setNote] = useState('');
  const [pics, setPics] = useState<Record<number, Pic>>({}),
    [uploads, setUploads] = useState<Record<number, string>>({}),
    [spot, setSpot] = useState<Spot>('auto');
  const original = useRef<Record<number, SceneVisual>>({}),
    [reference, setReference] = useState<VideoReference>({});
  const topicRef = useRef<HTMLInputElement>(null),
    [topicError, setTopicError] = useState(false);
  const topicOk = Array.from(topic.trim()).length >= 4;
  const ref = Object.keys(reference).length ? reference : undefined;
  const aiOff = textAiOff(useTextAi());
  const userId = useSession().data?.user?.id,
    img: AiImageState | null = useAiImageState(userId).data ?? null;
  const [agree, setAgree] = useState(false);
  const long = kind === 'long',
    [minN, maxN] = long
      ? [LONG_MIN_SCENES, LONG_MAX_SCENES]
      : [SHORTS_MIN_SCENES, SHORTS_MAX_SCENES];
  const seconds = script ? shortsSeconds(script) : 0,
    tooLong = !long && seconds > SHORT_MAX_SECONDS,
    left = img ? Math.max(0, img.limit - img.used) : 0;
  // 사진 장면만 그림을 고른다. 나머지는 화면 요소로 그린다(그림 비용 없음).
  const photoScenes = (script?.scenes ?? [])
    .map((sc, i) => ({ sc, i }))
    .filter(x => x.sc.visual?.kind === 'photo');
  const picOf = (i: number): Pic => pics[i] ?? 'ai',
    aiJobs = photoScenes.filter(x => picOf(x.i) === 'ai'),
    // 3초 넘게 읽히는 줄은 같은 순간을 다른 거리에서 찍은 두 번째 사진을 써서, 2~3초 컷이 다른 사진으로 바뀐다.
    secondJobs = long
      ? []
      : aiJobs.filter(x => x.sc.imagePrompt2 && needsSecondShot(x.sc.narration)),
    // 사진 릴스는 썸네일 전용 사진을 한 장 더 만든다(11/2: 썸네일과 영상 내용은 별개).
    thumbJob = script?.type === 'reel' ? 1 : 0,
    aiImages = aiJobs.length + secondJobs.length + thumbJob,
    missingUpload = photoScenes.some(x => picOf(x.i) === 'upload' && !uploads[x.i]);
  const needAgree = aiJobs.length + thumbJob > 0 && !!img?.enabled && !img.simulation;
  async function step(label: string, f: () => Promise<void>) {
    setWork(label);
    setError('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWork('');
    }
  }
  const write = (instruction?: string) =>
    step(instruction ? '대본 고치는 중…' : '대본 쓰는 중…', async () => {
      const v = await api<{ script: ShortsScript; sample: boolean; tooLong: boolean }>(
        '/api/cora/video-editor',
        {
          action: 'shorts-script',
          type,
          ...(type === 'info' && shape ? { shape } : {}),
          ...(ref ? { reference: ref } : {}),
          kind,
          topic,
          audience,
          material,
          count,
          ...(clientId ? { clientId } : {}),
          ...(instruction && script ? { previous: script, instruction } : {}),
        }
      );
      original.current = Object.fromEntries(
        v.script.scenes.flatMap((sc, i) => (sc.visual ? [[i, sc.visual]] : []))
      );
      setPics({});
      setUploads({});
      setScript(v.script);
      setFix('');
      setNote(
        [
          v.sample
            ? '이 서버는 AI가 꺼져 있어 자료 문장으로 예시 대본을 만들었어요(비용 없음). 데모 서버에서는 AI가 대본을 써요.'
            : v.script.type === 'reel'
              ? 'AI가 대본과 장면마다 넣을 사진 설명을 썼어요(AI 1회).'
              : 'AI가 대본과 장면마다 화면 요소를 골랐어요(AI 1회).',
          v.script.replaced
            ? `AI가 고른 화면 요소 가운데 ${v.script.replaced}장이 규칙에 맞지 않아 핵심어 카드로 바꿨어요.`
            : '',
          v.script.improved
            ? `화면 요소 ${v.script.improved}장을 내용에 맞게 고쳤어요(숫자 비교는 막대로, ‘미확인’ 글은 핵심어로).`
            : '',
        ]
          .filter(Boolean)
          .join(' ')
      );
    });
  const patch = (i: number, p: Partial<ShortsScript['scenes'][number]>) =>
    setScript(
      x => x && { ...x, scenes: x.scenes.map((sc, k) => (k === i ? { ...sc, ...p } : sc)) }
    );
  function changeVisual(i: number, choice: string) {
    const sc = script!.scenes[i];
    patch(i, {
      visual:
        choice === 'ai'
          ? original.current[i]
          : choice === 'photo'
            ? { kind: 'photo' }
            : cardFallback(
                starKeywords(sc.narration).keywords[0] ??
                  starKeywords(sc.narration).text.split(/\s+/).slice(0, 2).join(' ')
              ),
    });
  }
  const make = () =>
    step('영상 만드는 중…', async () => {
      const c = await api<Created>('/api/cora/video-editor', {
        action: 'shorts-create',
        script,
        ...(ref ? { reference: ref } : {}),
        ...(spotPos(spot, long) ? { captionPos: spotPos(spot, long) } : {}),
        ...(clientId ? { clientId } : {}),
      });
      const doc = structuredClone(c.doc.doc);
      let made = 0,
        put = 0;
      for (const { i } of photoScenes)
        if (picOf(i) === 'upload' && uploads[i]) {
          (doc.scenes[i] as { image?: string }).image = uploads[i];
          put++;
        }
      let thumb = 0;
      if (thumbJob && doc.thumbnail && img?.enabled && left > 0) {
        setWork('썸네일 사진 만드는 중…');
        try {
          const r = await api<{ image: string }>('/api/cora/ai-image', {
            target: 'video',
            clientId: clientId || null,
            description: (
              script!.coverImagePrompt || script!.title.replace(/\s*\/\s*/g, ' ')
            ).slice(0, 300),
            style: script!.visualStyle,
            ratio: '9:16',
            confirm: agree,
          });
          doc.thumbnail.image = r.image;
          made++;
          thumb = 1;
        } catch (e) {
          setError(
            `썸네일 사진을 만들지 못했어요: ${(e as Error).message} 편집기 썸네일 패널에서 다시 만들 수 있어요.`
          );
        }
      }
      const jobs = [
        ...aiJobs.map(x => ({ ...x, second: false })),
        ...secondJobs.map(x => ({ ...x, second: true })),
      ];
      for (const [n, { sc, i, second }] of jobs.entries()) {
        if (!img?.enabled || made >= left) break;
        setWork(`사진 장면 그림 ${n + 1}/${jobs.length} 만드는 중…`);
        const desc = (
          (second ? sc.imagePrompt2 : sc.imagePrompt) || script!.title.replace(/\s*\/\s*/, ' ')
        ).slice(0, 300);
        try {
          const r = await api<{ image: string }>('/api/cora/ai-image', {
            target: 'video',
            clientId: clientId || null,
            description: desc,
            style: script!.visualStyle,
            ratio: long ? '16:9' : '9:16',
            confirm: agree,
          });
          (doc.scenes[i] as { image?: string; image2?: string })[second ? 'image2' : 'image'] =
            r.image;
          made++;
        } catch (e) {
          setError(
            `${i + 1}번 장면 ${second ? '두 번째 ' : ''}그림을 만들지 못했어요: ${(e as Error).message} 편집기에서 다시 만들 수 있어요.`
          );
          break;
        }
      }
      if (made || put)
        await api('/api/cora/video-editor', {
          action: 'save',
          id: c.doc.meta.id,
          expectedVersion: c.doc.meta.version,
          doc,
          note: `사진 ${made + put}장(AI ${made}·올림 ${put}${thumb ? '·썸네일 1' : ''})`,
        });
      onOpen(c.doc.meta.id);
    });
  const disabled = busy || !!work;
  return (
    <section className="vedit-panel" aria-label="AI로 영상 만들기">
      <h2>✦ AI로 영상 만들기</h2>
      <h3>① 어떤 영상인가요?</h3>
      <Choices
        label="영상 유형"
        value={type}
        disabled={disabled}
        options={VIDEO_TYPES.map(t => ({
          id: t.id,
          label: t.ready ? t.label : `${t.label} · 준비 중`,
          disabled: !t.ready,
        }))}
        onChange={id => {
          if (id !== 'reel' && id !== 'info') return;
          setType(id);
          setScript(null);
          setNote('');
        }}
      />
      <p className="vedit-muted">
        {type === 'reel'
          ? '사진 릴스: 장면마다 사진을 꽉 채우고, 첫 장면에 말머리와 큰 제목, 이후는 짧은 자막 한 줄로 이야기해요. 사진은 AI로 만들거나 직접 올려요.'
          : '정보 전달: 보는 사람이 몰랐던 것을 알게 하는 영상. 장면마다 사진 대신 숫자 게이지·흐름·비교표 같은 화면 요소가 움직이며 나와요.'}
      </p>
      <h3>② 길이</h3>
      <Choices
        label="영상 길이"
        value={kind}
        disabled={disabled}
        options={
          [
            { id: 'short', label: '숏폼 (세로 9:16 · 15~45초, 1분까지)' },
            { id: 'long', label: '롱폼 (가로 16:9 · 챕터, 길이 제한 없음)' },
          ] as const
        }
        onChange={k => {
          setKind(k);
          setScript(null);
          setNote('');
          setCount(k === 'long' ? 8 : SHORTS_DEFAULT_SCENES);
        }}
      />
      {type === 'info' && (
        <>
          <h3>③ 세부 모양</h3>
          <label className="vedit-field">
            대본을 어떤 흐름으로 쓸까요?
            <Select
              value={shape}
              disabled={disabled}
              onChange={e => setShape(e.target.value as InfoShape | '')}
            >
              <option value="">주제를 보고 AI가 고르기</option>
              {(Object.entries(INFO_SHAPES) as [InfoShape, (typeof INFO_SHAPES)[InfoShape]][]).map(
                ([id, x]) => (
                  <option key={id} value={id}>
                    {x.label} — {x.flow}
                  </option>
                )
              )}
            </Select>
          </label>
        </>
      )}
      <h3>{type === 'info' ? '④' : '③'} 주제와 자료</h3>
      <div className="vedit-grid">
        <label className="vedit-field">
          주제
          <input
            ref={topicRef}
            value={topic}
            maxLength={200}
            disabled={disabled}
            aria-invalid={topicError || undefined}
            aria-describedby="shorts-topic-hint"
            onChange={e => {
              setTopic(e.target.value);
              if (topicError && Array.from(e.target.value.trim()).length >= 4) setTopicError(false);
            }}
            placeholder={
              type === 'reel'
                ? '예: 흔하지 않은 가을 롱슬리브 추천'
                : '예: 왜 다들 벤치마크 점수를 버릴까'
            }
          />
          <span id="shorts-topic-hint" className="vedit-hint" data-error={topicError || undefined}>
            {topicError
              ? '주제를 네 글자 이상 적어 주세요. 예: 가을 롱슬리브 추천'
              : '네 글자 이상'}
          </span>
        </label>
        <label className="vedit-field">
          보는 사람(선택)
          <input
            value={audience}
            maxLength={200}
            disabled={disabled}
            onChange={e => setAudience(e.target.value)}
            placeholder="예: 혼자 SNS를 운영하는 사장님"
          />
        </label>
        <label className="vedit-field">
          장 수
          <Select
            value={count}
            disabled={disabled}
            onChange={e => setCount(Number(e.target.value))}
          >
            {Array.from({ length: maxN - minN + 1 }, (_, i) => i + minN).map(n => (
              <option key={n} value={n}>
                {long ? `${n}장` : `${n}장 · 약 ${n * 2}~${n * 3}초`}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <label className="vedit-field">
        참고 자료(선택) · AI는 이 안의 사실과 숫자만 써요
        <textarea
          rows={4}
          maxLength={20000}
          value={material}
          disabled={disabled}
          onChange={e => setMaterial(e.target.value)}
          placeholder={
            type === 'reel'
              ? '상품 설명·후기·가격 같은 글을 붙여 넣으면 AI가 그 안의 사실만 써요.'
              : '기사·보고서·메뉴판 글을 붙여 넣으면 숫자 게이지·비교표에 그 숫자를 그대로 써요.'
          }
        />
      </label>
      <ReferenceInput value={reference} onChange={setReference} disabled={disabled} />
      <div className="vedit-row">
        <button
          type="button"
          className={`vedit-btn vedit-primary`}
          disabled={disabled}
          onClick={() => {
            if (!topicOk) {
              setTopicError(true);
              topicRef.current?.focus();
              return;
            }
            void write();
          }}
        >
          {work.startsWith('대본')
            ? work
            : aiOff
              ? script
                ? '예시 대본 다시 만들기 · 무료'
                : '예시 대본 만들기 · 무료'
              : script
                ? '대본 다시 쓰기 · AI 1회'
                : '대본 만들기 · AI 1회'}
        </button>
      </div>
      {aiOff && !note && (
        <p className="vedit-muted" role="note">
          이 서버는 AI 글쓰기가 꺼져 있어, 자료 문장으로 예시 대본을 만들어요(비용 없음). AI 대본은
          데모 서버에서 써 주세요.
        </p>
      )}
      {/* 안내·오류 자리는 늘 두고 글만 바꾼다(화면 읽기 프로그램이 바뀐 글을 읽는다). */}
      <div className="vedit-live">
        <p className="vedit-muted" role="status">
          {note}
        </p>
        <p role="alert" className="vedit-danger">
          {error}
        </p>
      </div>
      {script && (
        <div className="vedit-panel">
          <h3>
            ⑤ 대본 확인 · 약 {seconds}초{script.shape && ` · ${INFO_SHAPES[script.shape].label}`}
            {tooLong && <span className="vedit-danger"> · {SHORT_MAX_SECONDS}초를 넘어요</span>}
          </h3>
          {!long && !hasEndingCall(script) && (
            <p className="vedit-muted" role="note">
              마지막 장면에 저장·팔로우·방문 권유가 없어요. 마지막 줄을 고치거나 다시 만들어 보세요.
            </p>
          )}
          {script.type === 'reel' ? (
            <div className="vedit-grid">
              <label className="vedit-field">
                표지 말머리(작은 한 줄)
                <input
                  value={script.kicker ?? ''}
                  maxLength={18}
                  disabled={disabled}
                  onChange={e => setScript(x => x && { ...x, kicker: e.target.value || undefined })}
                  placeholder="예: 저장하고 봐야 하는"
                />
              </label>
              <label className="vedit-field">
                표지 제목(줄은 / 로 나눠요, 3줄까지)
                <input
                  value={script.title}
                  maxLength={60}
                  disabled={disabled}
                  onChange={e => setScript(x => x && { ...x, title: e.target.value })}
                />
              </label>
            </div>
          ) : (
            <p>
              <b>{long ? '제목' : '위에 고정되는 제목'}</b>:{' '}
              {titleLines(script.title).map((l, i) => (
                <span
                  key={i}
                  style={{ color: i === 0 ? 'hsl(var(--warning))' : undefined, marginRight: 8 }}
                >
                  {l}
                </span>
              ))}
            </p>
          )}
          {script.type === 'info' && (
            <div
              className="vedit-row"
              style={{ alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}
            >
              <label className="vedit-field">
                장면 전환{script.transition ? ' (AI가 고름)' : ''}
                <Select
                  value={script.transition ?? 'cut'}
                  disabled={disabled}
                  onChange={e => {
                    const t = e.target.value as Transition;
                    setScript(x => {
                      if (!x) return x;
                      const n = { ...x, transition: t };
                      if (t === 'cut') delete n.transitionSeconds;
                      return n;
                    });
                  }}
                >
                  {SCRIPT_TRANSITIONS.map(t => (
                    <option key={t} value={t}>
                      {TRANSITION_LABELS.find(x => x[0] === t)?.[1] ?? t}
                    </option>
                  ))}
                </Select>
              </label>
              {script.transition && script.transition !== 'cut' && (
                <div style={{ minWidth: 260 }}>
                  <TransitionSpeed
                    label="전환에 걸리는 시간"
                    value={script.transitionSeconds}
                    fallback={0.3}
                    onChange={v =>
                      setScript(
                        x =>
                          x && {
                            ...x,
                            transitionSeconds: v === undefined ? undefined : Math.min(v, 0.8),
                          }
                      )
                    }
                  />
                </div>
              )}
            </div>
          )}
          <p className="vedit-muted">내레이션의 *별표* 단어는 자막에서 노랗게 강조돼요.</p>
          <ol className="vedit-sceneList">
            {script.scenes.map((sc, i) => (
              <li key={i} className="vedit-sceneCard">
                <div className="vedit-sceneHead">
                  <span className="vedit-sceneNo">{i + 1}</span>
                  {sc.chapter && <b>챕터 · {sc.chapter}</b>}
                  {sc.visual && (
                    <span className="vedit-sceneChip" title="이 장면 화면에 그릴 요소">
                      {visualTag(sc.visual)}
                    </span>
                  )}
                  {sc.visual && script.type !== 'reel' && (
                    <Select
                      className="vedit-sceneSelect"
                      aria-label={`${i + 1}장 화면 요소`}
                      value={
                        sc.visual.kind === 'photo'
                          ? 'photo'
                          : original.current[i] &&
                              JSON.stringify(original.current[i]) === JSON.stringify(sc.visual)
                            ? 'ai'
                            : 'card'
                      }
                      disabled={disabled}
                      onChange={e => changeVisual(i, e.target.value)}
                    >
                      {original.current[i] && (
                        <option value="ai">
                          AI가 고른 것({KIND_LABEL[original.current[i].kind]})
                        </option>
                      )}
                      <option value="card">핵심어 카드</option>
                      <option value="photo">사진</option>
                    </Select>
                  )}
                </div>
                <textarea
                  className="vedit-sceneText"
                  aria-label={`${i + 1}장 내레이션`}
                  rows={long ? 4 : 2}
                  maxLength={long ? 400 : 200}
                  value={sc.narration}
                  disabled={disabled}
                  onChange={e => patch(i, { narration: e.target.value })}
                />
                {sc.visual?.kind === 'photo' && (
                  <div className="vedit-row" style={{ alignItems: 'center', gap: 8 }}>
                    {sc.visual.kind === 'photo' && (
                      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        사진
                        <Select
                          aria-label={`${i + 1}장 사진 고르기`}
                          value={picOf(i)}
                          disabled={disabled}
                          onChange={e => setPics({ ...pics, [i]: e.target.value as Pic })}
                        >
                          <option value="ai">AI로 만들기</option>
                          <option value="upload">내가 올리기</option>
                        </Select>
                      </label>
                    )}
                    {sc.visual.kind === 'photo' && picOf(i) === 'upload' && (
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label={`${i + 1}장 사진 올리기`}
                        disabled={disabled}
                        onChange={async e => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          try {
                            setUploads({ ...uploads, [i]: await resizeImage(f) });
                          } catch (x) {
                            setError((x as Error).message);
                          }
                        }}
                      />
                    )}
                    {sc.visual.kind === 'photo' && picOf(i) === 'upload' && uploads[i] && (
                      <span className="vedit-muted">올림 ✓</span>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {script.facts.length > 0 && (
            <div>
              <b>대본 속 숫자·사실 확인</b>
              <p className="vedit-muted">
                대본에 쓴 숫자와 사실이 넣어 준 참고 자료에 있는지 AI가 표시했어요. 주황색은 자료에
                없는 것이라 올리기 전에 직접 확인해 주세요.
              </p>
              <ul>
                {script.facts.map((f, i) => (
                  <li key={i} style={{ color: f.inMaterial ? undefined : 'hsl(var(--orange))' }}>
                    <b>{f.inMaterial ? '자료에 있음' : '자료에 없음 · 직접 확인해 주세요'}</b> ·{' '}
                    {f.claim}
                    {f.note
                      ? ` — 어디서 확인할지: ${f.note.replace(/^확인 필요\s*[:：]\s*/, '')}`
                      : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="vedit-field">
            이 대본 고치기
            <textarea
              rows={2}
              maxLength={2000}
              value={fix}
              disabled={disabled}
              onChange={e => setFix(e.target.value)}
              placeholder="예: 2장을 더 짧게, 3장은 비교표로"
            />
          </label>
          <div className="vedit-row">
            <button
              type="button"
              className="vedit-btn"
              disabled={disabled || !fix.trim() || !!aiOff}
              title={aiOff ?? undefined}
              onClick={() => void write(fix)}
            >
              고칠 점 반영해 다시 쓰기 · AI 1회
            </button>
          </div>
          <div className="vedit-panel">
            <div className="vedit-row" style={{ alignItems: 'center' }}>
              <b>자막 자리</b>
              <Choices
                label="자막 자리"
                value={spot}
                disabled={disabled}
                options={CAPTION_SPOTS}
                onChange={setSpot}
              />
            </div>
            {!long && (
              <p className="vedit-muted">
                숏폼은 앱 버튼이 가리는 화면 아래 35%에는 자막을 두지 않아요. 만든 뒤 편집기에서
                끌어서 옮길 수도 있어요.
              </p>
            )}
            <p className="vedit-muted">
              {!photoScenes.length
                ? '사진 장면이 없어요. 모든 장면을 화면 요소로 그려서 그림 비용이 들지 않아요.'
                : `사진 장면 ${photoScenes.length}장 · AI로 만들 그림 ${aiImages}장${secondJobs.length ? `(긴 줄 ${secondJobs.length}장은 두 번째 사진 포함)` : ''}${thumbJob ? ' · 썸네일 사진 1장 포함' : ''}${img?.enabled ? '' : ' (지금은 AI 그림을 만들 수 없어요)'}`}
              {aiJobs.length + thumbJob > 0 &&
                img &&
                (img.enabled
                  ? img.simulation
                    ? ` · 무료 시험 그림 · 오늘 ${left}장 남음`
                    : ` · 장당 최대 ${img.unitCapKRW?.toLocaleString('ko-KR')}원 · 오늘 ${left}장 남음`
                  : ` · ${img.reason}`)}
            </p>
            {needAgree && (
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto' }}
                  checked={agree}
                  onChange={e => setAgree(e.target.checked)}
                />
                AI 그림 {Math.min(aiImages, left)}장 비용(장당 최대{' '}
                {img!.unitCapKRW?.toLocaleString('ko-KR')}원)에 동의해요
              </label>
            )}
            <div className="vedit-row">
              <button
                type="button"
                className={`vedit-btn vedit-primary`}
                disabled={disabled || tooLong || (needAgree && !agree) || missingUpload}
                onClick={() => void make()}
              >
                {work && !work.startsWith('대본')
                  ? work
                  : `이 대본으로 ${long ? '롱폼' : '숏폼'} 만들어 편집기 열기`}
              </button>
              {tooLong && (
                <span className="vedit-danger">
                  {SHORT_MAX_SECONDS}초를 넘어요. 장을 줄이거나 내레이션을 짧게 고쳐 주세요.
                </span>
              )}
              {missingUpload && (
                <span className="vedit-danger">
                  '내가 올리기'를 고른 장면에 사진을 올려 주세요.
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
