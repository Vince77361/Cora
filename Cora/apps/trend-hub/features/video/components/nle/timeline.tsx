'use client';
// 타임라인: 장면 블록(끌어 순서, 끝을 당겨 길이), 자막 블록(끌어 옮기기, 양끝으로 시간, 두 번 눌러 글 고치기), 음악, 재생선.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { VideoDoc, TextLayer, Transition } from '@/features/video/utils/scene-doc';
import {
  sceneStarts,
  totalSeconds,
  locate,
  scenePeek,
  boundary,
} from '@/features/video/utils/playback';
import {
  resizeScene,
  moveScene,
  dropIndex,
  moveCaption,
  resizeCaption,
  insertCaption,
  timingLocked,
  moveLayerTime,
  resizeLayerTime,
  layerIndex,
  holdScene,
  leadScene,
  trimVideoStart,
} from '@/features/video/utils/timeline';
import { voiceSpan, setVoiceLength, manualCaptions } from '@/features/video/utils/voice-track';
import { type Clock, useTime } from './clock';
import type { Selection, SetDoc } from './types';

const MIN_PPS = 20,
  MAX_PPS = 200,
  PAD = 48;
/** 장면 사이 전환 이름과 표시. */
export const TRANSITION_LABELS: [Transition, string, string][] = [
  ['cut', '바로', '│'],
  ['fade', '부드럽게', '◐'],
  ['crossfade', '겹쳐서', '◇'],
  ['slide', '밀어내기', '→'],
  ['wipe', '닦아내기', '▎'],
  ['zoom', '확대하며', '⤢'],
  ['slideup', '위로 밀기', '↑'],
  ['wipeup', '위로 닦아내기', '⇡'],
];
const mark = (t: Transition) => TRANSITION_LABELS.find(x => x[0] === t)![2];
type Drag = {
  type:
    | 'scene-move'
    | 'scene-resize'
    | 'scene-hold'
    | 'scene-trim'
    | 'cap-move'
    | 'cap-pick'
    | 'cap-start'
    | 'cap-end'
    | 'voice-lead'
    | 'voice-end'
    | 'layer-move'
    | 'layer-start'
    | 'layer-end'
    | 'scrub';
  i: number;
  k: number;
  id?: string;
  x0: number;
  base: VideoDoc;
  moved: boolean;
  pointer: number;
};
const ROW = 26;

function Playhead({ clock, pps }: { clock: Clock; pps: number }) {
  const t = useTime(clock);
  return (
    <div
      className="nle-playhead"
      style={{ left: PAD / 2, transform: `translateX(${t * pps}px)` }}
      aria-hidden="true"
    >
      <i />
    </div>
  );
}

function Ruler({
  total,
  pps,
  onScrub,
}: {
  total: number;
  pps: number;
  onScrub: (e: React.PointerEvent) => void;
}) {
  const step = pps >= 60 ? 1 : pps >= 30 ? 2 : 5,
    marks = [];
  for (let n = 0; n <= total + step; n += step)
    marks.push(
      <span key={n} style={{ left: n * pps }}>
        {n < 60 ? `${n}s` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`}
      </span>
    );
  return (
    <div className="nle-ruler" onPointerDown={onScrub} aria-label="재생 위치 막대">
      {marks}
    </div>
  );
}

export function Timeline({
  doc,
  setDoc,
  sel,
  setSel,
  clock,
  notify,
  tools,
}: {
  doc: VideoDoc;
  setDoc: SetDoc;
  sel: Selection;
  setSel: (s: Selection) => void;
  clock: Clock;
  notify: (m: string) => void;
  tools?: React.ReactNode;
}) {
  const total = totalSeconds(doc.scenes),
    starts = sceneStarts(doc.scenes);
  const scroll = useRef<HTMLDivElement>(null),
    [pps, setPps] = useState(60),
    fitted = useRef(false);
  const drag = useRef<Drag | null>(null),
    [ghost, setGhost] = useState<{ i: number; dx: number; slot: number } | null>(null);
  const [editing, setEditing] = useState<{ i: number; k: number; text: string } | null>(null),
    [trans, setTrans] = useState<{ i: number; x: number; y: number } | null>(null);

  const fit = () => {
    const w = scroll.current?.clientWidth ?? 800;
    setPps(Math.max(MIN_PPS, Math.min(MAX_PPS, (w - PAD * 2) / Math.max(1, total))));
  };
  useLayoutEffect(() => {
    if (!fitted.current) {
      fitted.current = true;
      fit();
    }
  });
  // 재생 중에는 재생선이 화면 밖으로 나가지 않게 따라간다.
  useEffect(
    () =>
      clock.subscribe(() => {
        const el = scroll.current;
        if (!el || !clock.playing()) return;
        const x = clock.time() * pps;
        if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - PAD)
          el.scrollLeft = Math.max(0, x - PAD);
      }),
    [clock, pps]
  );

  const timeAt = (clientX: number) => {
    const el = scroll.current!;
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft - PAD / 2) / pps);
  };
  const begin = (e: React.PointerEvent, type: Drag['type'], i = 0, k = 0, id?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { type, i, k, id, x0: e.clientX, base: doc, moved: false, pointer: e.pointerId };
    if (type === 'scrub') {
      clock.pause();
      clock.seek(timeAt(e.clientX));
    }
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 4 && d.type !== 'scrub') return;
    d.moved = true;
    const sc = d.base.scenes[d.i],
      sec = dx / pps;
    switch (d.type) {
      case 'cap-pick':
        break;
      // 낭독 장면: 끝을 끌면 말이 끝난 뒤 머무는 시간. 말 시작은 음성 블록 앞 끝에서 바꾼다.
      case 'scene-hold':
        setDoc(holdScene(d.base, d.i, sc.seconds + sec), '끝 여유');
        break;
      case 'scene-trim':
        setDoc(trimVideoStart(d.base, d.i, sec), '영상 앞 자르기');
        break;
      case 'scrub':
        clock.seek(timeAt(e.clientX));
        break;
      case 'scene-move':
        setGhost({ i: d.i, dx, slot: dropIndex(d.base.scenes, d.i, timeAt(e.clientX)) });
        break;
      case 'scene-resize':
        setDoc(resizeScene(d.base, d.i, sc.seconds + sec).doc, '장면 길이');
        break;
      // 음성 장면에서 자막을 옮기거나 늘리면 '손으로 정한 시간'으로 표시해 MP4에서도 그대로 쓴다.
      case 'cap-move':
        setDoc(
          manualCaptions(moveCaption(d.base, d.i, d.k, sc.captions[d.k].start + sec), d.i),
          '자막 옮기기'
        );
        break;
      case 'cap-start':
        setDoc(
          manualCaptions(
            resizeCaption(d.base, d.i, d.k, 'start', sc.captions[d.k].start + sec),
            d.i
          ),
          '자막 시간'
        );
        break;
      case 'cap-end':
        setDoc(
          manualCaptions(resizeCaption(d.base, d.i, d.k, 'end', sc.captions[d.k].end + sec), d.i),
          '자막 시간'
        );
        break;
      // 음성 블록: 앞 끝은 말 시작, 뒤 끝은 음성 길이(말 빠르기로 맞춤).
      case 'voice-lead':
        setDoc(leadScene(d.base, d.i, (sc.lead ?? 0) + sec), '말 시작');
        break;
      case 'voice-end': {
        const span = voiceSpan(sc);
        if (span) setDoc(setVoiceLength(d.base, d.i, span.end - span.start + sec), '음성 길이');
        break;
      }
      case 'layer-move':
      case 'layer-start':
      case 'layer-end': {
        const l = sc.layers?.[layerIndex(sc, d.id!)];
        if (!l) break;
        if (d.type === 'layer-move')
          setDoc(moveLayerTime(d.base, d.i, d.id!, l.start + sec), '요소 시간');
        else
          setDoc(
            resizeLayerTime(
              d.base,
              d.i,
              d.id!,
              d.type === 'layer-start' ? 'start' : 'end',
              (d.type === 'layer-start' ? l.start : l.end) + sec
            ),
            '요소 시간'
          );
        break;
      }
    }
  };
  const end = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    if (d.type === 'scene-move') {
      setGhost(null);
      if (d.moved) {
        const to = dropIndex(d.base.scenes, d.i, timeAt(e.clientX));
        if (to !== d.i) {
          const next = moveScene(d.base, d.i, to);
          setDoc(next, '장면 순서');
          setSel({ kind: 'scene', i: to });
          clock.seek(scenePeek(next.scenes, to));
        }
      } else {
        setSel({ kind: 'scene', i: d.i });
        clock.seek(scenePeek(d.base.scenes, d.i));
      }
    } else if (d.type === 'scene-resize' && d.moved) {
      const r = resizeScene(d.base, d.i, d.base.scenes[d.i].seconds + (e.clientX - d.x0) / pps);
      if (r.dropped)
        notify(`장면 밖으로 나간 자막 ${r.dropped}개를 뺐습니다. 되돌리려면 ⌘Z를 누르세요.`);
    } else if (d.type.startsWith('cap') && !d.moved) {
      setSel({ kind: 'caption', i: d.i, k: d.k });
      clock.seek(starts[d.i] + d.base.scenes[d.i].captions[d.k].start);
    } else if (d.type.startsWith('layer') && !d.moved) {
      const l = d.base.scenes[d.i].layers?.[layerIndex(d.base.scenes[d.i], d.id!)];
      setSel({ kind: 'layer', i: d.i, id: d.id! });
      // 나타남 효과가 끝난 뒤의 모습을 보여 준다.
      if (l) clock.seek(starts[d.i] + Math.min(l.end - 0.05, l.start + 0.45));
    }
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  const sceneKeys = (e: React.KeyboardEvent, i: number) => {
    if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const dir = e.key === 'ArrowLeft' ? -1 : 1;
    if (e.shiftKey) {
      if (timingLocked(doc.scenes[i]))
        setDoc(holdScene(doc, i, doc.scenes[i].seconds + dir * 0.5), '끝 여유');
      else setDoc(resizeScene(doc, i, doc.scenes[i].seconds + dir * 0.5).doc, '장면 길이');
    } else {
      const to = i + dir;
      if (to < 0 || to >= doc.scenes.length) return;
      setDoc(moveScene(doc, i, to), '장면 순서');
      setSel({ kind: 'scene', i: to });
    }
  };
  const addCaptionAt = (t: number) => {
    const { index, local } = locate(doc.scenes, t),
      r = insertCaption(doc, index, local);
    if (!r)
      return notify('그 자리에는 비어 있는 시간이 없어요. 자막 사이 빈 곳을 두 번 눌러 주세요.');
    setDoc(r.doc, '자막 추가');
    setSel({ kind: 'caption', i: index, k: r.index });
    setEditing({ i: index, k: r.index, text: '새 자막' });
  };
  const commitEdit = () => {
    if (!editing) return;
    const text = editing.text.trim(),
      sc = doc.scenes[editing.i];
    if (text && sc?.captions[editing.k] && text !== sc.captions[editing.k].text)
      setDoc(
        {
          ...doc,
          scenes: doc.scenes.map((x, i) =>
            i === editing.i
              ? { ...x, captions: x.captions.map((c, k) => (k === editing.k ? { ...c, text } : c)) }
              : x
          ),
        },
        '자막 글'
      );
    setEditing(null);
  };

  const width = total * pps + PAD * 2,
    rows = Math.max(1, Math.min(4, Math.max(0, ...doc.scenes.map(x => x.layers?.length ?? 0))));
  const isSel = (i: number, k?: number) =>
    k === undefined
      ? sel.kind === 'scene' && sel.i === i
      : sel.kind === 'caption' && sel.i === i && sel.k === k;
  return (
    <div className="nle-timeline">
      <div className="nle-tlTools">
        {tools}
        <span className="nle-tlZoom">
          <button
            type="button"
            aria-label="타임라인 축소"
            onClick={() => setPps(p => Math.max(MIN_PPS, p / 1.5))}
          >
            −
          </button>
          <input
            type="range"
            aria-label="타임라인 확대"
            min={MIN_PPS}
            max={MAX_PPS}
            value={pps}
            onChange={e => setPps(Number(e.target.value))}
          />
          <button
            type="button"
            aria-label="타임라인 확대"
            onClick={() => setPps(p => Math.min(MAX_PPS, p * 1.5))}
          >
            +
          </button>
          <button type="button" onClick={fit}>
            맞춤
          </button>
        </span>
      </div>
      <div className="nle-tlBody">
        <div
          className="nle-tlLabels"
          aria-hidden="true"
          style={{ gridTemplateRows: `26px 64px 40px 34px ${rows * ROW + 6}px 34px` }}
        >
          <span className="nle-lRuler" />
          <span className="nle-lScene">장면</span>
          <span className="nle-lCap">자막</span>
          <span className="nle-lVoice">음성</span>
          <span>요소</span>
          <span className="nle-lMusic">음악</span>
        </div>
        <div className="nle-tlScroll" ref={scroll}>
          <div className="nle-tlCanvas" style={{ width, paddingLeft: PAD / 2 }}>
            <div {...handlers}>
              <Ruler total={total} pps={pps} onScrub={e => begin(e, 'scrub')} />
            </div>
            <div className={`nle-track nle-sceneTrack`} role="list" aria-label="장면 트랙">
              {doc.scenes.map((sc, i) => {
                const locked = timingLocked(sc),
                  g = ghost?.i === i ? ghost : null;
                return (
                  <div
                    key={sc.id}
                    role="listitem"
                    className="nle-sceneBlock"
                    data-selected={isSel(i) || undefined}
                    data-dragging={g ? true : undefined}
                    style={{
                      left: starts[i] * pps,
                      width: sc.seconds * pps,
                      transform: g ? `translateX(${g.dx}px)` : undefined,
                    }}
                  >
                    <button
                      type="button"
                      className="nle-sceneBody"
                      aria-pressed={isSel(i)}
                      aria-label={`${i + 1}번 장면 ${sc.headline || ''} ${sc.seconds}초${locked ? ' 음성 길이로 맞춤' : ''}`}
                      onPointerDown={e => begin(e, 'scene-move', i)}
                      {...handlers}
                      onKeyDown={e => sceneKeys(e, i)}
                      onClick={e => {
                        if (e.detail === 0) {
                          setSel({ kind: 'scene', i });
                          clock.seek(scenePeek(doc.scenes, i));
                        }
                      }}
                    >
                      <span
                        className="nle-thumb"
                        style={
                          sc.image
                            ? { backgroundImage: `url(${sc.image})` }
                            : { background: sc.background ?? doc.accent }
                        }
                      />
                      <span className="nle-sceneText">
                        <b>{i + 1}</b>{' '}
                        {sc.headline ||
                          sc.layers?.find((l): l is TextLayer => l.kind === 'text')?.text ||
                          sc.captions[0]?.text ||
                          sc.narration.replace(/\*/g, '') ||
                          '(제목 없음)'}
                        <small>
                          {sc.seconds}초{sc.video ? ' · 영상' : ''}
                          {locked ? ' · 음성' : ''}
                        </small>
                      </span>
                    </button>
                    {sc.video && (
                      <span
                        className={`nle-edge nle-edgeStart`}
                        role="presentation"
                        title="끌어서 영상 앞부분 자르기"
                        onPointerDown={e => begin(e, 'scene-trim', i)}
                        {...handlers}
                      />
                    )}
                    <span
                      className="nle-edge"
                      role="presentation"
                      title={
                        locked
                          ? '끌어서 말이 끝난 뒤 머무는 시간 바꾸기(음성보다 짧게는 안 돼요)'
                          : '끌어서 길이 바꾸기'
                      }
                      onPointerDown={e => begin(e, locked ? 'scene-hold' : 'scene-resize', i)}
                      {...handlers}
                    />
                  </div>
                );
              })}
              {/* 장면 사이 전환: 눌러서 이 경계만 바꾼다(없으면 영상 기본값). */}
              {doc.scenes.slice(0, -1).map((sc, i) => {
                const k = boundary(doc, i),
                  own = !!sc.transition;
                return (
                  <button
                    key={'t' + sc.id}
                    type="button"
                    className="nle-transBtn"
                    data-own={own || undefined}
                    style={{ left: starts[i + 1] * pps }}
                    aria-label={`${i + 1}번과 ${i + 2}번 장면 사이 전환: ${TRANSITION_LABELS.find(x => x[0] === k)![1]}`}
                    title="장면 전환 바꾸기"
                    onClick={e => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setTrans(trans?.i === i ? null : { i, x: r.left + r.width / 2, y: r.top });
                    }}
                  >
                    {mark(k)}
                  </button>
                );
              })}
              {/* 타임라인은 위아래가 잘리므로 메뉴는 화면 기준으로 단추 위에 띄운다. */}
              {trans !== null && doc.scenes[trans.i + 1] && (
                <div
                  className="nle-transMenu"
                  style={{ left: trans.x, bottom: window.innerHeight - trans.y + 6 }}
                  role="menu"
                  aria-label={`${trans.i + 1}번과 ${trans.i + 2}번 장면 사이 전환`}
                >
                  {TRANSITION_LABELS.map(([v, l, m]) => (
                    <button
                      key={v}
                      type="button"
                      role="menuitemradio"
                      aria-checked={boundary(doc, trans.i) === v}
                      onClick={() => {
                        setDoc(
                          {
                            ...doc,
                            scenes: doc.scenes.map((x, k) =>
                              k === trans.i ? { ...x, transition: v } : x
                            ),
                          },
                          '장면 전환'
                        );
                        setTrans(null);
                      }}
                    >
                      <span>{m}</span>
                      {l}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setDoc(
                        {
                          ...doc,
                          scenes: doc.scenes.map((x, k) => {
                            if (k !== trans.i) return x;
                            const n = { ...x };
                            delete n.transition;
                            return n;
                          }),
                        },
                        '장면 전환'
                      );
                      setTrans(null);
                    }}
                  >
                    <span>↺</span>영상 기본값
                  </button>
                </div>
              )}
              {ghost && (
                <div
                  className="nle-dropMark"
                  style={{
                    left:
                      (ghost.slot > ghost.i
                        ? starts[ghost.slot] + doc.scenes[ghost.slot].seconds
                        : starts[ghost.slot]) * pps,
                  }}
                />
              )}
            </div>
            <div
              className={`nle-track nle-capTrack`}
              aria-label="자막 트랙"
              onDoubleClick={e => {
                if (e.target === e.currentTarget) addCaptionAt(timeAt(e.clientX));
              }}
            >
              {doc.scenes.flatMap((sc, i) =>
                sc.captions.map((c, k) => {
                  const left = (starts[i] + c.start) * pps,
                    w = (c.end - c.start) * pps,
                    ed = editing?.i === i && editing.k === k;
                  const locked = timingLocked(sc);
                  return (
                    <div
                      key={sc.id + ':' + k}
                      className="nle-capBlock"
                      data-selected={isSel(i, k) || undefined}
                      data-locked={locked || undefined}
                      style={{ left, width: w }}
                    >
                      {ed ? (
                        <input
                          autoFocus
                          className="nle-capInput"
                          aria-label="자막 글"
                          value={editing.text}
                          onChange={e => setEditing({ ...editing, text: e.target.value })}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditing(null);
                            e.stopPropagation();
                          }}
                          onBlur={commitEdit}
                        />
                      ) : (
                        <button
                          type="button"
                          className="nle-capBody"
                          aria-pressed={isSel(i, k)}
                          aria-label={`자막 ${c.text} ${c.start}~${c.end}초${locked && sc.captionTiming !== 'manual' ? ' 시간은 음성에 맞춤' : ''}`}
                          title={c.text}
                          onPointerDown={e => begin(e, 'cap-move', i, k)}
                          {...handlers}
                          onDoubleClick={() => setEditing({ i, k, text: c.text })}
                          onClick={e => {
                            if (e.detail === 0) {
                              setSel({ kind: 'caption', i, k });
                              clock.seek(starts[i] + c.start);
                            }
                          }}
                        >
                          {c.text}
                        </button>
                      )}
                      {!ed && (
                        <>
                          <span
                            className={`nle-edge nle-edgeStart`}
                            role="presentation"
                            onPointerDown={e => begin(e, 'cap-start', i, k)}
                            {...handlers}
                          />
                          <span
                            className="nle-edge"
                            role="presentation"
                            onPointerDown={e => begin(e, 'cap-end', i, k)}
                            {...handlers}
                          />
                        </>
                      )}
                    </div>
                  );
                })
              )}
              {doc.scenes.every(sc => !sc.captions.length) && (
                <span className="nle-trackHint">빈 곳을 두 번 눌러 자막을 넣으세요</span>
              )}
            </div>
            <div className={`nle-track nle-voiceTrack`} aria-label="음성 트랙">
              {doc.scenes.map((sc, i) => {
                const span = voiceSpan(sc),
                  on = sel.kind === 'voice' && sel.i === i,
                  pick = () => {
                    setSel({ kind: 'voice', i });
                    clock.seek(starts[i] + (span?.start ?? 0));
                  };
                return span ? (
                  <div
                    key={sc.id}
                    className="nle-voiceWrap"
                    style={{
                      left: (starts[i] + span.start) * pps,
                      width: Math.max(4, (span.end - span.start) * pps - 2),
                    }}
                  >
                    <button
                      type="button"
                      className="nle-voiceBlock"
                      aria-pressed={on}
                      aria-label={`${i + 1}번 장면 음성 ${span.start}~${span.end}초`}
                      title={sc.narration || '내 목소리 녹음'}
                      onClick={pick}
                    >
                      {sc.voiceTake ? '● ' : '🔊 '}
                      {sc.voice ? `${sc.voice.name} ${sc.voice.speed}배 · ` : ''}
                      {sc.narration || '내 목소리'}
                    </button>
                    <span
                      className={`nle-edge nle-edgeStart`}
                      role="presentation"
                      title="말 시작"
                      onPointerDown={e => begin(e, 'voice-lead', i)}
                      {...handlers}
                    />
                    {!sc.voiceTake && (
                      <span
                        className="nle-edge"
                        role="presentation"
                        title="음성 길이(말 빠르기)"
                        onPointerDown={e => begin(e, 'voice-end', i)}
                        {...handlers}
                      />
                    )}
                  </div>
                ) : (
                  <button
                    key={sc.id}
                    type="button"
                    className="nle-addVoice"
                    aria-pressed={on}
                    aria-label={`${i + 1}번 장면에 음성 넣기`}
                    style={{ left: starts[i] * pps, width: Math.max(4, sc.seconds * pps - 2) }}
                    onClick={pick}
                  >
                    + 음성
                  </button>
                );
              })}
            </div>
            <div
              className={`nle-track nle-layerTrack`}
              aria-label="요소 트랙"
              style={{ height: rows * ROW + 6 }}
            >
              {doc.scenes.flatMap((sc, i) =>
                (sc.layers ?? []).map((l, k) => {
                  const on = sel.kind === 'layer' && sel.i === i && sel.id === l.id;
                  if (k >= 4) return null;
                  return (
                    <div
                      key={sc.id + ':' + l.id}
                      className="nle-layerBlock"
                      style={{
                        left: (starts[i] + l.start) * pps,
                        width: (l.end - l.start) * pps,
                        top: 3 + k * ROW,
                      }}
                    >
                      <button
                        type="button"
                        className="nle-layerBody"
                        data-kind={l.kind}
                        aria-pressed={on}
                        aria-label={`요소 ${l.kind === 'text' ? l.text : '이미지'} ${l.start}~${l.end}초`}
                        onPointerDown={e => begin(e, 'layer-move', i, 0, l.id)}
                        {...handlers}
                        onClick={e => {
                          if (e.detail === 0) setSel({ kind: 'layer', i, id: l.id });
                        }}
                      >
                        {l.kind === 'text' ? 'T ' + l.text : '▣ 이미지'}
                      </button>
                      <span
                        className={`nle-edge nle-edgeStart`}
                        role="presentation"
                        onPointerDown={e => begin(e, 'layer-start', i, 0, l.id)}
                        {...handlers}
                      />
                      <span
                        className="nle-edge"
                        role="presentation"
                        onPointerDown={e => begin(e, 'layer-end', i, 0, l.id)}
                        {...handlers}
                      />
                    </div>
                  );
                })
              )}
              {doc.scenes.every(sc => !sc.layers?.length) && (
                <span className="nle-trackHint">
                  뷰어 위 ‘+ 텍스트’·‘+ 이미지’로 요소를 더하세요
                </span>
              )}
            </div>
            <div className={`nle-track nle-musicTrack`} aria-label="음악 트랙">
              {doc.bgm ? (
                <button
                  type="button"
                  className="nle-musicBlock"
                  aria-pressed={sel.kind === 'music'}
                  style={{ width: total * pps }}
                  onClick={() => setSel({ kind: 'music' })}
                >
                  ♪ {doc.bgm.title} · {Math.round(doc.bgm.volume * 100)}%
                </button>
              ) : (
                <button
                  type="button"
                  className="nle-addMusic"
                  onClick={() => setSel({ kind: 'music' })}
                >
                  + 배경음악
                </button>
              )}
            </div>
            <Playhead clock={clock} pps={pps} />
          </div>
        </div>
      </div>
    </div>
  );
}
