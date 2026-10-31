'use client';
import { ShortsHumanReviewPanel } from './shorts-human-review';
import { sameShortsCandidate } from '@/features/video/services/shorts-human-review-request';
import { useCallback, useEffect, useRef, useState } from 'react';
import s from '@/components/ui/workbench.module.css';
import {
  requestShortsPlan,
  shortsRange,
  assertShortsCandidates,
  type BrowserShortsPlan,
} from '@/features/video/services/shorts-plan-request';
import { toErrorMessage } from '@/lib/http/errors';
type Source = {
  id: string;
  name: string;
  status: string;
  duration: number;
  hasAudio: boolean;
  segmentCount: number;
};
type Theme = { id: string; label: string; guide: string };
type Cand = {
  startIndex: number;
  endIndex: number;
  start: number;
  end: number;
  duration: number;
  title: string;
  hook: string;
  reason: string;
  keyword: string;
  score: number;
};
type Plan = BrowserShortsPlan;
type Audio = { id: string; name: string; license: string; duration: number };
type Made = {
  url: string;
  duration: number;
  title: string;
  bgm: { name: string; license: string } | null;
};
async function call(url: string, data?: Record<string, unknown>) {
  const r = await fetch(url, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(toErrorMessage(v, '요청 실패'));
  return v;
}
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const b64 = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] ?? '');
    r.onerror = () => rej(new Error('파일을 읽지 못했습니다.'));
    r.readAsDataURL(f);
  });

/** Long video → themed vertical shorts: pick a purpose, get snapped segment suggestions (AI or rules), edit, then render with subtitles, hook card and background music. */
export function ShortsStudio({
  actorId,
  blocked = false,
  onGuardChange,
}: {
  actorId: string;
  blocked?: boolean;
  onGuardChange?: (guard: boolean) => void;
}) {
  const [reviewIndex, setReviewIndex] = useState<number | null>(null),
    [reviewGuard, setReviewGuard] = useState(false);
  const reviewGuardRef = useRef(false),
    outerGuard = useRef(onGuardChange);
  outerGuard.current = onGuardChange;
  const reportReviewGuard = useCallback((guard: boolean) => {
    reviewGuardRef.current = guard;
    setReviewGuard(guard);
    outerGuard.current?.(guard);
  }, []);
  useEffect(() => () => outerGuard.current?.(false), []);
  const [sources, setSources] = useState<Source[]>([]),
    [themes, setThemes] = useState<Theme[]>([]),
    [whisper, setWhisper] = useState(false),
    [audio, setAudio] = useState<Audio[]>([]);
  const [sourceId, setSourceId] = useState(''),
    [theme, setTheme] = useState('highlight'),
    [custom, setCustom] = useState(''),
    [count, setCount] = useState(3),
    [minSec, setMinSec] = useState(20),
    [maxSec, setMaxSec] = useState(55),
    [audience, setAudience] = useState('');
  const [rangeStart, setRangeStart] = useState(''),
    [rangeEnd, setRangeEnd] = useState(''),
    [savedPlans, setSavedPlans] = useState<Plan[]>([]),
    [savedId, setSavedId] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null),
    [picked, setPicked] = useState<Cand[]>([]),
    [keep, setKeep] = useState<boolean[]>([]);
  const [fit, setFit] = useState<'crop' | 'blur'>('crop'),
    [burn, setBurn] = useState(true),
    [hookCard, setHookCard] = useState(true),
    [titleBox, setTitleBox] = useState(true),
    [bgmId, setBgmId] = useState(''),
    [bgmVolume, setBgmVolume] = useState(0.18),
    [license, setLicense] = useState('');
  const [made, setMade] = useState<Made[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const live = useRef(true),
    pending = useRef(false),
    controller = useRef<AbortController | null>(null),
    key = useRef(''),
    generation = useRef(0);
  const nextKey = JSON.stringify({
    actorId,
    blocked,
    sourceId,
    theme,
    custom,
    count,
    minSec,
    maxSec,
    audience,
    rangeStart,
    rangeEnd,
  });
  if (key.current !== nextKey) {
    key.current = nextKey;
    generation.current++;
  }
  const load = useCallback(async () => {
    const [src, sh, au] = await Promise.all([
      call('/api/cora/video-sources'),
      call('/api/cora/video-shorts'),
      call('/api/cora/video-audio'),
    ]);
    if (!live.current) return;
    const ready = (src.sources as Source[]).filter(x => x.status === 'ready');
    setSources(ready);
    setThemes(sh.themes);
    setSavedPlans(sh.plans);
    setWhisper(sh.whisper);
    setAudio(au.audio);
    setSourceId(id => id || ready[0]?.id || '');
  }, []);
  useEffect(() => {
    live.current = true;
    void load().catch(e => {
      if (live.current) setError(e.message);
    });
    return () => {
      live.current = false;
      controller.current?.abort();
    };
  }, [load]);
  useEffect(() => {
    controller.current?.abort();
    setPlan(null);
    setPicked([]);
    setKeep([]);
    setError('');
    setNotice('');
    setSavedId('');
    setReviewIndex(null);
  }, [actorId, sourceId, theme, custom, count, minSec, maxSec, audience, rangeStart, rangeEnd]);
  async function recommend(mode: 'ai' | 'rules' | { savedId: string }) {
    if (pending.current || busy || blocked || reviewGuardRef.current || !src) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const expected = generation.current,
      c = new AbortController();
    controller.current = c;
    const current = () => live.current && !blocked && generation.current === expected;
    try {
      const input = {
        theme,
        custom,
        count,
        minSec,
        maxSec,
        audience,
        ...shortsRange(rangeStart, rangeEnd, src.duration),
      };
      const p = await requestShortsPlan(actorId, sourceId, input, mode, {
        current,
        signal: c.signal,
      });
      if (!p || !current()) return;
      applyPlan(p);
      setSavedPlans(list => [p, ...list.filter(x => x.id !== p.id)]);
      setNotice(
        typeof mode === 'string'
          ? `추천 ${p.candidates.length}개를 불러왔습니다. 범위와 원문을 검토해 주세요.`
          : '저장된 추천을 현재 원본과 대조해 불러왔습니다.'
      );
    } catch (e) {
      if (current() && !c.signal.aborted) setError((e as Error).message);
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function run(f: () => Promise<void>) {
    if (busy || blocked || pending.current || reviewGuardRef.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }
  const src = sources.find(x => x.id === sourceId);
  function applyPlan(p: Plan) {
    setPlan(p);
    setPicked(p.candidates.map(c => ({ ...c })));
    setKeep(p.candidates.map(c => c.score >= 70));
  }
  const edit = (i: number, v: Partial<Cand>) => {
    if (reviewGuardRef.current) return;
    generation.current++;
    setReviewIndex(null);
    setPicked(list =>
      list.map((c, j) =>
        j === i
          ? {
              ...c,
              ...v,
              duration: Math.round(((v.end ?? c.end) - (v.start ?? c.start)) * 10) / 10,
            }
          : c
      )
    );
  };
  return (
    <section className={s.panel} aria-label="긴 영상 숏츠 만들기">
      <span className={s.eyebrow}>LONG VIDEO → SHORTS</span>
      <h2>긴 영상을 목적에 맞는 숏츠로 나누기</h2>
      <p>
        아래 “원본 영상 올리기”에서 영상과 자막을 올린 뒤 이곳에서 목적을 고릅니다. AI(또는 규칙)가
        자막 맥락을 읽고 문장이 끊기지 않게 구간을 추천하고, 사람이 고친 구간만 세로 9:16 숏츠로
        만듭니다.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <fieldset
        disabled={reviewGuard || blocked || busy}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        <div className={s.grid}>
          <div>
            <label>
              원본 영상
              <select
                aria-label="숏츠 원본 영상"
                value={sourceId}
                onChange={e => {
                  setSourceId(e.target.value);
                  setPlan(null);
                  setMade([]);
                }}
              >
                <option value="">업로드를 마친 영상 선택</option>
                {sources.map(x => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {mmss(x.duration)} · 자막 {x.segmentCount}줄
                  </option>
                ))}
              </select>
            </label>
            {src && !src.segmentCount && (
              <p className={s.warning}>
                이 영상에는 자막이 없습니다. 아래에서 SRT를 붙이거나
                {whisper
                  ? ' 로컬 받아쓰기를 실행하세요.'
                  : ' 로컬 받아쓰기(whisper.cpp)를 설치하면 자동으로 만들 수 있습니다.'}
              </p>
            )}
            {src && whisper && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const v = await call('/api/cora/video-shorts', {
                      action: 'transcribe',
                      sourceId,
                    });
                    await load();
                    setNotice(`받아쓰기로 자막 ${v.segments}줄을 만들었습니다.`);
                  })
                }
              >
                로컬 받아쓰기로 자막 만들기
              </button>
            )}
            <label>
              숏츠 목적
              <select aria-label="숏츠 목적" value={theme} onChange={e => setTheme(e.target.value)}>
                {themes.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
                <option value="custom">직접 입력</option>
              </select>
            </label>
            {theme === 'custom' ? (
              <label>
                원하는 목적
                <input
                  aria-label="숏츠 목적 직접 입력"
                  value={custom}
                  onChange={e => setCustom(e.target.value)}
                  placeholder="예: 신제품 가격 이야기만 모아서"
                />
              </label>
            ) : (
              <small>{themes.find(t => t.id === theme)?.guide}</small>
            )}
            <label>
              보여 줄 시청자(선택)
              <input
                aria-label="숏츠 시청자"
                value={audience}
                onChange={e => setAudience(e.target.value)}
                placeholder="예: 20대 직장인"
              />
            </label>
            <div className={s.actions}>
              <label>
                개수
                <input
                  aria-label="숏츠 개수"
                  type="number"
                  min={1}
                  max={8}
                  value={count}
                  onChange={e => setCount(Number(e.target.value))}
                />
              </label>
              <label>
                최소 초
                <input
                  aria-label="숏츠 최소 길이"
                  type="number"
                  min={8}
                  max={90}
                  value={minSec}
                  onChange={e => setMinSec(Number(e.target.value))}
                />
              </label>
              <label>
                최대 초
                <input
                  aria-label="숏츠 최대 길이"
                  type="number"
                  min={10}
                  max={180}
                  value={maxSec}
                  onChange={e => setMaxSec(Number(e.target.value))}
                />
              </label>
            </div>
            <div className={s.actions}>
              <label>
                추출 시작(초, 선택)
                <input
                  aria-label="숏츠 추출 시작"
                  type="number"
                  min={0}
                  step="any"
                  value={rangeStart}
                  onChange={e => setRangeStart(e.target.value)}
                />
              </label>
              <label>
                추출 끝(초, 선택)
                <input
                  aria-label="숏츠 추출 끝"
                  type="number"
                  min={0}
                  step="any"
                  value={rangeEnd}
                  onChange={e => setRangeEnd(e.target.value)}
                />
              </label>
            </div>
            <p className={s.hint}>
              둘 다 비우면 전체 영상에서 추천합니다. 지정하면 그 안의 온전한 자막 문장만 사용합니다.
              문장 길이가 조건에 맞지 않으면 구간 또는 길이를 수정해 주세요.
            </p>
            <div className={s.actions}>
              <button
                className={s.primary}
                disabled={busy || blocked || !src?.segmentCount}
                onClick={() => void recommend('ai')}
              >
                AI로 구간 추천
              </button>
              <button
                disabled={busy || blocked || !src?.segmentCount}
                onClick={() => void recommend('rules')}
              >
                규칙으로 추천(AI 없음)
              </button>
            </div>
            <label>
              저장한 숏츠 추천
              <select
                aria-label="저장한 숏츠 추천"
                value={savedId}
                disabled={busy}
                onChange={e => setSavedId(e.target.value)}
              >
                <option value="">저장한 추천 선택</option>
                {savedPlans
                  .filter(p => p.sourceId === sourceId)
                  .map(p => (
                    <option key={p.id} value={p.id}>
                      {p.mode === 'ai' ? 'AI' : '규칙'} · {p.input.rangeStart ?? 0}~
                      {p.input.rangeEnd ?? src?.duration}초 · {p.createdAt}
                    </option>
                  ))}
              </select>
            </label>
            <button
              disabled={busy || blocked || !savedId}
              onClick={() => void recommend({ savedId })}
            >
              선택한 저장 추천 불러오기
            </button>
          </div>
          <div>
            <h3>배경음악</h3>
            <label>
              음악 선택
              <select
                aria-label="숏츠 배경음악"
                value={bgmId}
                onChange={e => setBgmId(e.target.value)}
              >
                <option value="">배경음악 없음</option>
                {audio.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.license}
                  </option>
                ))}
              </select>
            </label>
            <label>
              음악 크기 {Math.round(bgmVolume * 100)}%
              <input
                aria-label="숏츠 배경음악 크기"
                type="range"
                min={0}
                max={60}
                step={2}
                value={Math.round(bgmVolume * 100)}
                onChange={e => setBgmVolume(Number(e.target.value) / 100)}
              />
            </label>
            <label>
              새 음악의 이용 조건 메모
              <input
                aria-label="숏츠 음악 이용 조건"
                value={license}
                onChange={e => setLicense(e.target.value)}
                placeholder="예: 직접 제작, YouTube 오디오 보관함 무료"
              />
            </label>
            <label>
              음악 파일 올리기(mp3·m4a·wav, 10MB)
              <input
                aria-label="숏츠 음악 파일"
                type="file"
                accept="audio/mpeg,audio/mp4,audio/wav,.mp3,.m4a,.wav"
                disabled={busy || !license.trim()}
                onChange={e => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f)
                    void run(async () => {
                      const v = await call('/api/cora/video-audio', {
                        name: f.name,
                        data: await b64(f),
                        license,
                      });
                      await load();
                      setBgmId(v.audio.id);
                      setNotice('배경음악을 올렸습니다.');
                    });
                }}
              />
            </label>
            <h3>화면 설정</h3>
            <label>
              세로 맞춤
              <select
                aria-label="숏츠 세로 맞춤"
                value={fit}
                onChange={e => setFit(e.target.value as 'crop' | 'blur')}
              >
                <option value="crop">가운데를 잘라 화면 채우기</option>
                <option value="blur">전체를 보이고 위아래는 흐린 배경</option>
              </select>
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                aria-label="숏츠 자막 새기기"
                checked={burn}
                onChange={e => setBurn(e.target.checked)}
              />
              자막을 화면에 새기고 강조 단어 색칠
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                aria-label="숏츠 첫 화면 문구"
                checked={hookCard}
                onChange={e => setHookCard(e.target.checked)}
              />
              첫 2초에 도입 문구 크게 표시
            </label>
          </div>
        </div>
        {plan && (
          <div className="row">
            <button type="button" aria-pressed={!titleBox} onClick={() => setTitleBox(v => !v)}>
              {titleBox ? '제목 상자 끄기' : '제목 상자 켜기'}
            </button>
            <span className="muted">
              {titleBox
                ? '첫 5초 위쪽에 이 구간 자막 원문 한 문장을 제목 상자로 넣어요.'
                : '제목 상자 없이 만들어요.'}
            </span>
          </div>
        )}
        {plan && (
          <>
            <p>
              추천 점수는 조회수·바이럴·성공 확률이 아닙니다. 규칙 점수는 같은 요청의 최고 원본
              점수를 100으로 환산하며, AI 점수는 AI의 0~100 판단입니다. 다른 요청·영상·계산 방식의
              점수를 직접 비교하지 마세요. 원래 저장 구간의 사람 평가를 열어 기준과 근거를 따로
              기록할 수 있습니다.
            </p>
            <h3>추천 구간 ({plan.mode === 'ai' ? `AI · ${plan.provider}` : '규칙 기반'})</h3>
            <p>
              이 추천의 원본 범위 {plan.input.rangeStart ?? 0}~
              {plan.input.rangeEnd ?? src?.duration}초 · 길이 {plan.input.minSec}~
              {plan.input.maxSec}초. 입력을 바꾸면 추천을 닫습니다.
            </p>
            {plan.rejected.length > 0 && (
              <small>제외: {plan.rejected.slice(0, 4).join(' / ')}</small>
            )}
            {picked.map((c, i) => (
              <article className={s.row} key={i} aria-label={`추천 구간 ${i + 1}`}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto' }}
                    aria-label={`구간 ${i + 1} 만들기`}
                    checked={keep[i] ?? false}
                    onChange={e => {
                      generation.current++;
                      setKeep(k => k.map((x, j) => (j === i ? e.target.checked : x)));
                    }}
                  />
                  <b>
                    {mmss(c.start)}~{mmss(c.end)} · {c.duration}초 · 추천 점수 {c.score}
                    {c.score < 70 ? ' · 약한 추천(기본 선택 안 함)' : ''}
                  </b>
                </label>
                <p>{c.reason}</p>
                <div className={s.actions}>
                  <label>
                    제목
                    <input
                      aria-label={`구간 ${i + 1} 제목`}
                      value={c.title}
                      onChange={e => edit(i, { title: e.target.value })}
                    />
                  </label>
                  <label>
                    첫 화면 문구
                    <input
                      aria-label={`구간 ${i + 1} 도입 문구`}
                      value={c.hook}
                      onChange={e => edit(i, { hook: e.target.value })}
                    />
                  </label>
                  <label>
                    강조 단어
                    <input
                      aria-label={`구간 ${i + 1} 강조 단어`}
                      value={c.keyword}
                      onChange={e => edit(i, { keyword: e.target.value })}
                    />
                  </label>
                </div>
                <div className={s.actions}>
                  <label>
                    시작(초)
                    <input
                      aria-label={`구간 ${i + 1} 시작`}
                      type="number"
                      step={0.5}
                      value={c.start}
                      onChange={e => edit(i, { start: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    끝(초)
                    <input
                      aria-label={`구간 ${i + 1} 끝`}
                      type="number"
                      step={0.5}
                      value={c.end}
                      onChange={e => edit(i, { end: Number(e.target.value) })}
                    />
                  </label>
                </div>
                <button
                  style={{ minHeight: 44 }}
                  disabled={!sameShortsCandidate(plan.candidates[i], c) || !plan.sourceHash}
                  onClick={() => setReviewIndex(i)}
                >
                  구간 {i + 1}의 사람 평가 열기
                </button>
                {!sameShortsCandidate(plan.candidates[i], c) && (
                  <p>수정한 구간입니다. 이 평가는 저장 당시의 원래 구간에만 작성할 수 있습니다.</p>
                )}
              </article>
            ))}
            <button
              className={s.primary}
              disabled={busy || blocked || !keep.some(Boolean)}
              onClick={() =>
                void run(async () => {
                  const expected = generation.current;
                  const session = await call('/api/cora/session');
                  if (!live.current || generation.current !== expected) return;
                  if (session.user?.id !== actorId)
                    throw new Error('로그인이 바뀌었습니다. 현재 계정에서 다시 열어 주세요.');
                  const selected = picked.filter((_, i) => keep[i]);
                  assertShortsCandidates(plan.input, selected, src?.duration ?? 0);
                  const items = selected.map(c => ({
                    start: c.start,
                    end: c.end,
                    title: c.title,
                    hook: c.hook,
                    keyword: c.keyword,
                  }));
                  const v = await call('/api/cora/video-shorts', {
                    action: 'render',
                    sourceId,
                    planId: plan.id,
                    items,
                    fit,
                    burn,
                    hookCard,
                    titleBox,
                    bgmId,
                    bgmVolume,
                  });
                  if (!live.current || generation.current !== expected) return;
                  const finalSession = await call('/api/cora/session');
                  if (!live.current || generation.current !== expected) return;
                  if (finalSession.user?.id !== actorId)
                    throw new Error('로그인이 바뀌었습니다. 이전 결과를 닫았습니다.');
                  setMade(v.shorts);
                  setNotice(`숏츠 ${v.shorts.length}개를 만들었습니다.`);
                })
              }
            >
              선택한 구간을 숏츠로 만들기
            </button>
          </>
        )}
      </fieldset>
      {plan && reviewIndex !== null && plan.sourceHash && (
        <ShortsHumanReviewPanel
          key={actorId + ':' + plan.id + ':' + reviewIndex}
          scope={{
            actorId,
            planId: plan.id,
            sourceId: plan.sourceId,
            candidateIndex: reviewIndex,
            sourceHash: plan.sourceHash,
            candidate: plan.candidates[reviewIndex],
            mode: plan.mode,
          }}
          blocked={blocked || busy}
          onGuardChange={reportReviewGuard}
          onClose={() => {
            reportReviewGuard(false);
            setReviewIndex(null);
          }}
        />
      )}
      {made.length > 0 && (
        <>
          <h3>만든 숏츠</h3>
          {made.map((m, i) => (
            <article className={s.row} key={m.url}>
              <h4>
                {m.title || `숏츠 ${i + 1}`} · {m.duration}초{m.bgm ? ` · 음악 ${m.bgm.name}` : ''}
              </h4>
              <video
                controls
                src={m.url}
                style={{ maxWidth: 240, borderRadius: 8 }}
                aria-label={`만든 숏츠 ${i + 1}`}
              />
              <div className={s.actions}>
                <a href={m.url} download={`cora-short-${i + 1}.mp4`}>
                  MP4 다운로드
                </a>
              </div>
            </article>
          ))}
          <p className={s.hint}>
            실제 SNS 업로드는 Instagram·YouTube·TikTok 연결을 마친 뒤 게시 준비함에서 이어집니다.
            지금은 다운로드해 직접 올리거나 모의 게시로 흐름을 확인합니다.
          </p>
        </>
      )}
    </section>
  );
}
