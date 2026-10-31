'use client';
import { useEffect, useRef, useState } from 'react';
import type { AccessibleClient } from '@/lib/cora/clients';
import type { Draft } from '@/lib/cora/model';
import type { AdAccount, AdBrief, AdResult } from '@/lib/cora/ad-creative';
import {
  requestAdBrief,
  requestBriefAd,
  requestAdDraft,
  type AdBriefView,
} from '@/lib/cora/ad-brief-request';
import { SkillIdentityError } from '@/lib/cora/client-skill-request';
import { BrandReference } from './brand-reference';
import { requestAdMessages, type AdMessageView } from '@/lib/cora/ad-message-request';
import { AdMessageComparison } from './ad-message-comparison';
import s from './workbench.module.css';

type AccountForm = Omit<AdAccount, 'pillars' | 'avoid' | 'captions' | 'updatedAt'> & {
  pillars: string;
  avoid: string;
  captions: string;
};
const blank: AccountForm = {
  handle: '',
  brand: '',
  pillars: '',
  voice: '',
  visualRules: '',
  avoid: '',
  captions: '',
  accent: '#205b4a',
};
const briefBlank: AdBrief = {
  product: '',
  facts: '',
  audience: '',
  goal: 'awareness',
  cta: '',
  disclosure: '광고',
  landingUrl: '',
};
const lines = (value: string) =>
  value
    .split('\n')
    .map(x => x.trim())
    .filter(Boolean);
const samples = (value: string) =>
  value
    .split(/\n\s*---\s*\n/g)
    .map(x => x.trim())
    .filter(Boolean);
const formOf = (a: AdAccount): AccountForm => ({
  ...a,
  pillars: a.pillars.join('\n'),
  avoid: a.avoid.join('\n'),
  captions: a.captions.join('\n---\n'),
});
/** Explicit ad inputs remain local until the user's save/generate action. */
export function AdCreativeDesk({
  onDraft,
  actorId,
  clientId = '',
  client,
  blocked,
  onDirtyChange,
  onBusyChange,
}: {
  actorId: string;
  clientId?: string;
  client?: AccessibleClient;
  blocked: boolean;
  onDirtyChange: (v: boolean) => void;
  onBusyChange: (v: boolean) => void;
  onDraft: (draft: Draft) => void;
}) {
  const initialAccount = client
    ? {
        ...blank,
        brand: client.name,
        voice: client.voice,
        visualRules: client.visualRules,
        pillars: client.pillars,
        avoid: client.avoid,
        accent: client.accent,
      }
    : blank;
  const initialBrief = { ...briefBlank, audience: client?.audience ?? '' };
  const [personalProfiles, setPersonalProfiles] = useState<AdAccount[]>([]),
    [account, setAccount] = useState<AccountForm>(initialAccount),
    [brief, setBrief] = useState<AdBrief>(initialBrief),
    [profiles, setProfiles] = useState<AdAccount[]>([]),
    [results, setResults] = useState<AdResult[]>([]),
    [selected, setSelected] = useState<AdResult | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [briefs, setBriefs] = useState<AdBriefView['briefs']>([]),
    [briefId, setBriefId] = useState(''),
    [binding, setBinding] = useState<AdBriefView | null>(null);
  const [comparison, setComparison] = useState<(AdMessageView & { inputKey: string }) | null>(null);
  const [baseline, setBaseline] = useState(
    JSON.stringify({ account: initialAccount, brief: initialBrief })
  );
  const live = useRef(true),
    pending = useRef(false),
    generation = useRef(0),
    controller = useRef<AbortController | null>(null),
    scope = useRef('');
  const key = JSON.stringify({
    actorId,
    clientId,
    client,
    blocked,
    account,
    brief,
    briefId,
    selected,
  });
  if (scope.current !== key) {
    scope.current = key;
    generation.current++;
  }
  useEffect(() => {
    setComparison(null);
  }, [key]);
  const context = useRef({ blocked });
  context.current = { blocked };
  const dirty = JSON.stringify({ account, brief }) !== baseline;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      controller.current?.abort();
      onDirtyChange(false);
      onBusyChange(false);
    };
  }, [onDirtyChange, onBusyChange]);
  useEffect(() => {
    controller.current?.abort();
    setBinding(null);
  }, [actorId, clientId, client, blocked]);
  const withClient = (a: AccountForm): AccountForm =>
    client
      ? {
          ...a,
          brand: client.name,
          voice: client.voice,
          visualRules: client.visualRules,
          pillars: client.pillars,
          avoid: client.avoid,
          accent: client.accent,
        }
      : a;
  const data = () => ({
    handle: account.handle,
    brand: account.brand,
    pillars: lines(account.pillars),
    voice: account.voice,
    visualRules: account.visualRules,
    avoid: lines(account.avoid),
    captions: samples(account.captions),
    accent: account.accent,
  });
  function changed() {
    setComparison(null);
    generation.current++;
    controller.current?.abort();
    setBinding(null);
    setError('');
    setNotice('');
  }
  const update = (key: keyof AccountForm, value: string) => {
    changed();
    setAccount(a => ({ ...a, [key]: value }));
  };
  const updateBrief = (key: keyof AdBrief, value: string) => {
    changed();
    setBrief(b => ({ ...b, [key]: value }));
  };
  async function run(
    f: (options: { current: () => boolean; signal: AbortSignal }) => Promise<void>
  ) {
    if (pending.current || context.current.blocked) return;
    setComparison(null);
    pending.current = true;
    setBusy(true);
    onBusyChange(true);
    setError('');
    setNotice('');
    const expected = generation.current,
      c = new AbortController();
    controller.current = c;
    const current = () =>
      live.current &&
      !context.current.blocked &&
      expected === generation.current &&
      !c.signal.aborted;
    try {
      await f({ current, signal: c.signal });
    } catch (e) {
      if (current()) {
        if (e instanceof SkillIdentityError) {
          setBinding(null);
          setBriefs([]);
          setResults([]);
          setSelected(null);
        }
        setError(e instanceof Error ? e.message : '광고 요청 실패. 입력을 유지합니다.');
      }
    } finally {
      pending.current = false;
      onBusyChange(false);
      if (live.current) setBusy(false);
    }
  }
  async function call(
    input: Record<string, unknown> | undefined,
    options: { current: () => boolean; signal: AbortSignal }
  ) {
    const { current, signal } = options;
    async function read(url: string, body?: unknown) {
      if (!current()) return null;
      const r = await fetch(url, {
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!current()) return null;
      const v = await r.json();
      if (!current()) return null;
      return { ok: r.ok, v };
    }
    async function actor() {
      const r = await read('/api/cora/session');
      if (!r) return false;
      if (!r.ok || r.v.user?.id !== actorId) throw new SkillIdentityError();
      return true;
    }
    if (!(await actor())) return null;
    let r: Awaited<ReturnType<typeof read>> = null,
      failure: unknown;
    try {
      r = await read(
        '/api/cora/ad-creative?' + new URLSearchParams({ clientId }),
        input ? { ...input, clientId } : undefined
      );
    } catch (e) {
      failure = e;
    }
    if (!current() || !(await actor())) return null;
    if (failure) throw failure;
    if (!r) return null;
    if (!r.ok) throw new Error(r.v.error || '광고 제작 요청 실패');
    return r.v;
  }
  useEffect(() => {
    void run(async options => {
      const v = await call(undefined, options);
      if (v && options.current()) {
        setProfiles(v.profiles);
        setPersonalProfiles(v.personalProfiles || []);
        setResults(v.results);
      }
    });
  }, []);
  function reset() {
    changed();
    setAccount(initialAccount);
    setBrief(initialBrief);
    setBriefId('');
    setBaseline(JSON.stringify({ account: initialAccount, brief: initialBrief }));
  }
  async function readBrief(id?: string) {
    await run(async options => {
      const v = await requestAdBrief(actorId, clientId, id, options);
      if (!v || !options.current()) return;
      setBriefs(v.briefs);
      setBinding(id ? v : null);
      setNotice(
        id
          ? v.current
            ? '현재 확정 방향을 확인했습니다. 생성 버튼을 직접 눌러 사용하세요.'
            : '이전 또는 자료가 바뀐 확정본입니다. 기록만 읽을 수 있습니다.'
          : '확정 방향 목록을 읽었습니다. 사용할 버전을 직접 선택하세요.'
      );
    });
  }
  async function generateSelected() {
    if (!binding?.current || !binding.brief) return;
    await run(async options => {
      const r = await requestBriefAd(actorId, clientId, binding, data(), brief, options);
      if (r && options.current()) {
        setSelected(r);
        setResults(old => [r, ...old]);
        setBinding(null);
        setNotice(
          '선택한 확정 방향으로 광고안 3개를 만들었습니다. 사실과 문안을 검토한 뒤 직접 저장하세요.'
        );
      }
    });
  }
  async function compareMessages() {
    if (!selected) return;
    await run(async options => {
      const view = await requestAdMessages(actorId, clientId, selected, options);
      if (view && options.current()) setComparison({ ...view, inputKey: key });
    });
  }
  async function bringDraft(result: AdResult, index: number) {
    await run(async options => {
      const draft = await requestAdDraft(actorId, clientId, result, index, options);
      if (!draft || !options.current()) return;
      onDirtyChange(false);
      onDraft(draft);
    });
  }

  return (
    <div className={s.root}>
      <h1>계정에 어울리는 광고 만들기</h1>
      <p>
        {clientId
          ? `브랜드: ${client?.name ?? clientId} · 광고안과 결과도 이 브랜드에 저장됩니다.`
          : '브랜드 미지정 개인 작업입니다. 브랜드 광고는 먼저 브랜드를 선택하세요.'}
      </p>
      <p>
        평소 게시물의 주제·말투·시각 규칙을 먼저 기록하고, 광고 목적과 확인된 상품 사실을 넣어
        광고안 3개를 만듭니다. 계정 적합성 점검은 편집 판단을 돕는 규칙 검사이며 성과 예측이
        아닙니다.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <section className={s.panel}>
        <h2>1. 광고가 올라갈 계정의 평소 모습</h2>
        <p>
          현재는 계정 운영자가 제공한 예시로만 분석합니다. Instagram에 로그인해 게시물을 가져온
          것으로 표시하지 않습니다.
        </p>
        {personalProfiles.length > 0 && (
          <label>
            개인 계정 스타일에서 가져오기
            <select
              aria-label="개인 광고 계정 스타일 가져오기"
              disabled={busy || blocked}
              defaultValue=""
              onChange={e => {
                const p = personalProfiles.find(x => x.handle === e.target.value);
                if (p) {
                  changed();
                  setAccount(withClient(formOf(p)));
                  setNotice(
                    '개인 스타일을 입력란에 가져왔습니다. 브랜드와 실제 계정을 확인한 뒤 저장하세요.'
                  );
                }
              }}
            >
              <option value="">선택 후 검토·저장</option>
              {personalProfiles.map(p => (
                <option key={p.handle} value={p.handle}>
                  @{p.handle} · {p.brand}
                </option>
              ))}
            </select>
          </label>
        )}
        {profiles.length > 0 && (
          <label>
            저장한 계정
            <select
              aria-label="저장한 광고 계정"
              disabled={busy || blocked}
              defaultValue=""
              onChange={e => {
                const p = profiles.find(x => x.handle === e.target.value);
                if (p) {
                  changed();
                  setAccount(withClient(formOf(p)));
                }
              }}
            >
              <option value="">새 계정 입력</option>
              {profiles.map(p => (
                <option key={p.handle} value={p.handle}>
                  @{p.handle} · {p.brand}
                </option>
              ))}
            </select>
          </label>
        )}
        {clientId && (
          <p>
            공통 브랜드 규칙 v{client?.version} · 규칙 수정은 브랜드 화면에서 합니다. 저장한 개인
            스타일을 가져와도 공통 규칙이 우선하며, 계정 사용자명과 기존 캡션만 별도로 관리합니다.
            생성 시 서버의 최신 규칙을 사용합니다.
          </p>
        )}
        <label>
          Instagram 사용자명
          <input
            aria-label="광고 계정 사용자명"
            maxLength={31}
            value={account.handle}
            onChange={e => update('handle', e.target.value)}
            placeholder="예: bdm.lab"
          />
        </label>
        <label>
          브랜드 이름
          <input
            readOnly={!!clientId}
            aria-label="광고 브랜드"
            maxLength={80}
            value={account.brand}
            onChange={e => update('brand', e.target.value)}
          />
        </label>
        <label>
          계정의 반복 주제 — 한 줄에 하나
          <textarea
            readOnly={!!clientId}
            aria-label="계정 주제"
            rows={3}
            maxLength={2000}
            value={account.pillars}
            onChange={e => update('pillars', e.target.value)}
            placeholder="예: 데이터로 보는 마케팅\n실험과 근거"
          />
        </label>
        <label>
          평소 말투와 세계관
          <textarea
            readOnly={!!clientId}
            aria-label="계정 말투"
            rows={3}
            maxLength={2000}
            value={account.voice}
            onChange={e => update('voice', e.target.value)}
            placeholder="예: 담백하고 근거 중심, 과장된 판매 문구를 쓰지 않음"
          />
        </label>
        <label>
          사진·색·폰트·구도 규칙
          <textarea
            readOnly={!!clientId}
            aria-label="계정 시각 규칙"
            rows={3}
            maxLength={2000}
            value={account.visualRules}
            onChange={e => update('visualRules', e.target.value)}
            placeholder="예: 어두운 배경, 작은 청록색 강조, 도표 중심"
          />
        </label>
        <label>
          피할 표현 — 한 줄에 하나
          <textarea
            readOnly={!!clientId}
            aria-label="광고에서 피할 표현"
            rows={2}
            maxLength={2000}
            value={account.avoid}
            onChange={e => update('avoid', e.target.value)}
            placeholder="예: 무조건 성공"
          />
        </label>
        <label>
          기존 게시물 캡션 3~12개 — 캡션 사이에 --- 한 줄
          <textarea
            aria-label="계정 기존 캡션"
            rows={9}
            maxLength={12100}
            value={account.captions}
            onChange={e => update('captions', e.target.value)}
            placeholder={'첫 번째 캡션\n---\n두 번째 캡션\n---\n세 번째 캡션'}
          />
        </label>
        <label>
          강조색
          <input
            disabled={!!clientId}
            aria-label="광고 강조색"
            type="color"
            value={account.accent}
            onChange={e => update('accent', e.target.value)}
          />
        </label>
        <button
          disabled={busy || blocked}
          onClick={() =>
            void run(async options => {
              const v = await call({ action: 'profile', account: data() }, options);
              if (!v || !options.current()) return;
              setProfiles(p => [v.profile, ...p.filter(x => x.handle !== v.profile.handle)]);
              setNotice('계정 스타일을 저장했습니다.');
            })
          }
        >
          계정 스타일 저장
        </button>
      </section>
      <section className={s.panel}>
        <h2>2. 이번 광고의 기획</h2>
        <p>
          광고안을 만들 때 입력한 기존 캡션과 상품 사실을 설정된 AI 모델에 전송합니다. 고객
          비밀정보나 공개할 수 없는 자료는 입력하지 마세요.
        </p>
        <label>
          상품·서비스
          <input
            aria-label="광고 상품"
            maxLength={150}
            value={brief.product}
            onChange={e => updateBrief('product', e.target.value)}
          />
        </label>
        <label>
          확인된 사실만 입력
          <textarea
            aria-label="광고 사실 자료"
            rows={5}
            maxLength={3000}
            value={brief.facts}
            onChange={e => updateBrief('facts', e.target.value)}
            placeholder="가격·효과·후기 등 확인되지 않은 주장은 넣지 마세요."
          />
        </label>
        <label>
          광고 대상
          <input
            aria-label="광고 대상"
            maxLength={160}
            value={brief.audience}
            onChange={e => updateBrief('audience', e.target.value)}
          />
        </label>
        <label>
          목표
          <select
            aria-label="광고 목표"
            value={brief.goal}
            onChange={e => updateBrief('goal', e.target.value)}
          >
            <option value="awareness">인지</option>
            <option value="traffic">사이트 방문</option>
            <option value="leads">문의</option>
            <option value="sales">구매</option>
          </select>
        </label>
        <label>
          행동 안내
          <input
            aria-label="광고 행동 안내"
            maxLength={160}
            value={brief.cta}
            onChange={e => updateBrief('cta', e.target.value)}
            placeholder="예: 프로필 링크에서 자료 보기"
          />
        </label>
        <label>
          광고 표기 문구
          <input
            aria-label="광고 표기"
            maxLength={80}
            value={brief.disclosure}
            onChange={e => updateBrief('disclosure', e.target.value)}
          />
        </label>
        <label>
          연결 주소 (선택)
          <input
            aria-label="광고 연결 주소"
            type="url"
            maxLength={1500}
            value={brief.landingUrl}
            onChange={e => updateBrief('landingUrl', e.target.value)}
            placeholder="https://..."
          />
        </label>
        <button
          className={s.primary}
          disabled={busy || blocked}
          onClick={() =>
            void run(async options => {
              const v = await call({ action: 'generate', account: data(), brief }, options);
              if (!v || !options.current()) return;
              setSelected(v.result);
              setResults(r => [v.result, ...r]);
              setNotice(
                (v.brandRulesChanged
                  ? '제작 중 공통 규칙이 바뀌었습니다. 사용한 버전으로 결과를 보관했으니 다시 확인하세요. '
                  : '') +
                  '광고안 3개를 만들었습니다. 각 안의 계정 적합성과 사실 관계를 확인해 주세요.'
              );
            })
          }
        >
          {busy ? '제작 중…' : '계정 맞춤 광고안 3개 만들기'}
        </button>
      </section>
      {clientId && (
        <section className={s.panel} aria-label="광고 확정 운영 브리프">
          <h2>확정 운영 브리프와 함께 만들기</h2>
          <p>
            브랜드 이해 화면에서 확정한 목표·편집 방향·선택 자료를 사용합니다. 목록 읽기와 버전
            선택은 광고를 생성하지 않습니다. 광고 상품 입력은 그대로 유지됩니다.
          </p>
          <button disabled={busy || blocked} onClick={() => void readBrief()}>
            확정 방향 목록 읽기
          </button>
          <label>
            사용할 확정본
            <select
              aria-label="광고 확정 방향"
              disabled={busy || blocked}
              value={briefId}
              onChange={e => {
                changed();
                setBriefId(e.target.value);
              }}
            >
              <option value="">직접 선택하세요</option>
              {briefs.map(b => (
                <option key={b.id} value={b.id}>
                  확정 v{b.version} · 브랜드 v{b.brandVersion} · {b.answers.goal}
                </option>
              ))}
            </select>
          </label>
          <button disabled={busy || blocked || !briefId} onClick={() => void readBrief(briefId)}>
            선택한 확정 방향 읽기
          </button>
          {binding?.brief && (
            <div>
              <p>
                확정 v{binding.brief.version} · 브랜드 v{binding.brief.brandVersion} ·{' '}
                {binding.current ? '현재 사용 가능' : '이전 또는 변경된 자료 · 생성 차단'}
              </p>
              <p>목표: {binding.brief.answers.goal}</p>
              <p>지킬 범위: {binding.brief.answers.boundaries}</p>
              <p>선택 자료 {binding.brief.knowledge.length}개</p>
              {binding.brief.knowledge.map(k => (
                <details key={k.id}>
                  <summary>{k.title}</summary>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{k.text}</p>
                  {k.url && <p>{k.url}</p>}
                </details>
              ))}
            </div>
          )}
          <button
            className={s.primary}
            disabled={busy || blocked || !binding?.current}
            onClick={() => void generateSelected()}
          >
            선택한 확정 방향으로 광고안 3개 만들기
          </button>
        </section>
      )}
      <button disabled={busy || blocked} onClick={reset}>
        광고 입력 비우기
      </button>
      {results.length > 0 && (
        <section className={s.panel}>
          <h2>저장된 광고 기획</h2>
          <label>
            결과 선택
            <select
              aria-label="광고 결과 선택"
              value={selected?.id ?? ''}
              onChange={e => {
                changed();
                setSelected(results.find(r => r.id === e.target.value) ?? null);
              }}
            >
              <option value="">결과 선택</option>
              {results.map(r => (
                <option key={r.id} value={r.id}>
                  @{r.account.handle} · {r.brief.product} ·{' '}
                  {new Date(r.createdAt).toLocaleString('ko-KR')}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}
      {selected && (
        <section className={s.panel}>
          <h2>3. 계정 적합성 검토 후 편집</h2>
          <button
            style={{ minHeight: 44 }}
            disabled={busy || blocked}
            onClick={() => void compareMessages()}
          >
            저장 광고안 문안 비교
          </button>
          <p>
            선택한 저장 광고안끼리 비교합니다. 현재 입력란의 미저장 내용은 비교에 포함하지 않습니다.
          </p>
          {comparison?.inputKey === key && (
            <AdMessageComparison view={comparison} onClose={() => setComparison(null)} />
          )}
          <BrandReference rules={selected.brandRules} currentVersion={client?.version} />
          <p>
            입력한 기존 캡션 {selected.account.captions.length}개와 계정 규칙을 근거로 점검했습니다.
            사진·영상은 아직 검사하지 못했으므로 편집 화면에서 반드시 비교하세요.
          </p>
          {selected.concepts.map(({ concept, checks, draft }, i) => (
            <article key={i} className={s.row}>
              <h3>
                {i + 1}. {concept.name}
              </h3>
              <p>
                <b>첫 장:</b> {concept.hook}
              </p>
              <p style={{ whiteSpace: 'pre-wrap' }}>{concept.caption}</p>
              <details>
                <summary>카드 {concept.slides.length}장과 적합성 점검</summary>
                {concept.slides.map((slide, j) => (
                  <p key={j}>
                    {j + 1}장. <b>{slide.headline}</b> — {slide.body}
                  </p>
                ))}
                <ul>
                  {checks.map(c => (
                    <li key={c.id}>
                      <b>
                        {c.status === 'block'
                          ? '수정 필요'
                          : c.status === 'review'
                            ? '직접 확인'
                            : '확인됨'}
                      </b>{' '}
                      · {c.detail}
                    </li>
                  ))}
                </ul>
              </details>
              <button disabled={busy || blocked} onClick={() => void bringDraft(selected, i)}>
                이 광고안을 카드 편집기로 가져오기
              </button>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
