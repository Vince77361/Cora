'use client';
// 장면 설정 '화면' 탭의 화면 요소 칸(정보 전달 판): 종류 고르기, 내용 고치기(줄마다 한 항목), 움직임(등장·속도 곡선·길이·방향·사라지기).
// 고친 글이 규칙에 맞지 않으면 문서는 그대로 두고 칸 아래에 이유를 보여 준다(입력 중인 글은 지우지 않는다).
import { useEffect, useState } from 'react';
import type { VideoDoc } from '@/features/video/utils/scene-doc';
import {
  VISUAL_KINDS,
  MOTION_DEFAULTS,
  motionOf,
  type SceneVisual,
  type VisualKind,
  type VisualMotion,
  type Ease,
  type Enter,
} from '@/features/video/utils/visual';
import { setVisual } from '@/features/video/utils/timeline';
import { resizeImage } from '@/features/video/utils/upload';
import type { SetDoc } from './types';
import { Select } from '@/components/ui/select';

const ENTERS: [Enter, string][] = [
  ['fade', '서서히 나타남'],
  ['slide', '밀려 들어옴'],
  ['stagger', '하나씩 차례로'],
  ['countup', '숫자 올라감'],
  ['marquee', '옆으로 흐름'],
  ['none', '바로 보임'],
];
const EASES: [Ease, string][] = [
  ['out', '끝이 느리게'],
  ['in', '시작이 느리게'],
  ['in-out', '둘 다 느리게'],
  ['linear', '일정하게'],
];
const DIRS: [NonNullable<VisualMotion['dir']>, string][] = [
  ['left', '왼쪽에서'],
  ['right', '오른쪽에서'],
  ['up', '위에서'],
  ['down', '아래에서'],
];

/** 종류를 바꿀 때 채울 첫 내용(장면 핵심어로 시작). */
export function starterVisual(kind: VisualKind, word: string): SceneVisual | null {
  const w = Array.from(word.trim() || '핵심')
    .slice(0, 10)
    .join('');
  switch (kind) {
    case 'number':
      return { kind: 'number', value: '50%', label: w };
    case 'bars':
      return {
        kind: 'bars',
        unit: '',
        items: [
          { label: '가', value: 1 },
          { label: '나', value: 2 },
        ],
      };
    case 'flow':
      return {
        kind: 'flow',
        steps: [{ title: '처음' }, { title: '다음' }, { title: '나중', pending: true }],
      };
    case 'compare':
      return {
        kind: 'compare',
        columns: ['A', 'B'],
        rows: [
          { label: '항목 1', left: '-', right: '-' },
          { label: '항목 2', left: '-', right: '-' },
        ],
      };
    case 'list':
      return { kind: 'list', items: [w, '둘째'], numbered: true };
    case 'card':
      return { kind: 'card', title: w };
    case 'relation':
      return { kind: 'relation', left: '원인', right: '결과', dashed: true };
    case 'ticker':
      return { kind: 'ticker', words: [w, '둘', '셋', '넷'] };
    case 'photo':
      return { kind: 'photo' };
    case 'source':
      return null;
    case 'headline':
      return { kind: 'headline', lines: [{ text: w, tone: 'ink' }] };
    case 'tiles':
      return {
        kind: 'tiles',
        items: [
          { small: '1', big: w.slice(0, 6), tone: 'yellow' },
          { small: '2', big: '둘째', tone: 'mint' },
        ],
      };
    case 'progress':
      return {
        kind: 'progress',
        items: [
          { tag: '1', label: w, value: 0.4 },
          { tag: '2', label: '둘째', value: 0.8 },
        ],
      };
  }
}
const lines = (t: string) =>
  t
    .split('\n')
    .map(x => x.trim())
    .filter(Boolean);
/** 줄 글 ↔ 요소. 표·흐름은 ' | '로 칸을 나눈다. */
function toText(v: SceneVisual): string {
  switch (v.kind) {
    case 'bars':
      return v.items.map(x => `${x.label} | ${x.value}`).join('\n');
    case 'flow':
      return v.steps
        .map(x =>
          [x.title, x.note ?? '', x.pending ? '예정' : ''].join(' | ').replace(/( \| )+$/, '')
        )
        .join('\n');
    case 'compare':
      return v.rows.map(r => `${r.label} | ${r.left} | ${r.right}`).join('\n');
    case 'list':
      return v.items.join('\n');
    case 'ticker':
      return v.words.join(', ');
    default:
      return '';
  }
}
function fromText(v: SceneVisual, text: string): SceneVisual {
  switch (v.kind) {
    case 'bars':
      return {
        ...v,
        items: lines(text).map(l => {
          const [label, value] = l.split('|').map(x => x.trim());
          return { label: label ?? '', value: Number((value ?? '').replace(/,/g, '')) };
        }),
      };
    case 'flow':
      return {
        ...v,
        steps: lines(text).map(l => {
          const [title, note, mark] = l.split('|').map(x => x.trim());
          return {
            title: title ?? '',
            ...(note ? { note } : {}),
            ...(mark === '예정' ? { pending: true } : {}),
          };
        }),
      };
    case 'compare':
      return {
        ...v,
        rows: lines(text).map(l => {
          const [label, left, right] = l.split('|').map(x => x.trim());
          return { label: label ?? '', left: left ?? '', right: right ?? '' };
        }),
      };
    case 'list':
      return { ...v, items: lines(text) };
    case 'ticker':
      return {
        ...v,
        words: text
          .split(/[,\n]/)
          .map(x => x.trim())
          .filter(Boolean),
      };
    default:
      return v;
  }
}
const HELP: Partial<Record<VisualKind, string>> = {
  bars: '한 줄에 막대 하나: 이름 | 값 (2~6줄)',
  flow: '한 줄에 상자 하나: 제목 | 작은 글 | 예정 (아직 안 일어난 일은 끝에 "예정", 2~5줄)',
  compare: '한 줄에 행 하나: 행 이름 | 왼쪽 | 오른쪽 (칸마다 8자, 2~5줄)',
  list: '한 줄에 항목 하나 (2~5줄)',
  ticker: '쉼표로 나눠 4~12개',
};

export function VisualSection({
  doc,
  setDoc,
  i,
  onError,
}: {
  doc: VideoDoc;
  setDoc: SetDoc;
  i: number;
  onError: (m: string) => void;
}) {
  const sc = doc.scenes[i],
    v = sc.visual,
    [draft, setDraft] = useState(v ? toText(v) : ''),
    [err, setErr] = useState('');
  useEffect(() => {
    setDraft(sc.visual ? toText(sc.visual) : '');
    setErr('');
  }, [i, sc.visual?.kind]); // 다른 장면·종류로 바뀌면 줄 글을 새로
  const keyword = sc.keywords?.[0] ?? sc.narration.split(/\s+/).slice(0, 2).join(' ');
  const apply = (next: SceneVisual | null, note: string) => {
    try {
      setDoc(setVisual(doc, i, next), note);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const field = (patch: Partial<SceneVisual>, note: string) =>
    v && apply({ ...v, ...patch } as SceneVisual, note);
  const m = v ? motionOf(v) : null,
    setMotion = (p: Partial<VisualMotion>) =>
      v && m && apply({ ...v, motion: { ...m, ...p } }, '요소 움직임');
  return (
    <section aria-label="화면 요소">
      <h3>화면 요소</h3>
      <p className="nle-note">
        정보 전달 판 위에 그릴 것을 고르고 내용을 고쳐요. 뷰어에서 바로 움직임을 볼 수 있어요.
      </p>
      <label className="nle-field">
        <span>종류</span>
        <Select
          value={v?.kind ?? ''}
          onChange={async e => {
            const k = e.target.value as VisualKind | '';
            if (!k) return apply(null, '화면 요소 빼기');
            if (k === 'source') return setErr('출처 화면은 아래에서 이미지를 올리면 만들어져요.');
            apply(starterVisual(k, keyword), '화면 요소 종류');
          }}
        >
          <option value="">없음(사진이 있으면 사진을 판에)</option>
          {VISUAL_KINDS.map(k => (
            <option key={k.kind} value={k.kind}>
              {k.label}
            </option>
          ))}
        </Select>
      </label>
      {!v || v.kind !== 'source' ? (
        <label className="nle-field">
          <span>출처 화면 이미지 올리기(기사·발표 캡처)</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async e => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                apply(
                  { kind: 'source', image: await resizeImage(f, 1600), name: '출처' },
                  '출처 화면'
                );
              } catch (x) {
                onError((x as Error).message);
              }
            }}
          />
        </label>
      ) : null}
      {v?.kind === 'number' && (
        <>
          <label className="nle-field">
            <span>숫자(단위까지, 예: 27.6% · 4,500원)</span>
            <input
              maxLength={12}
              value={v.value}
              onChange={e => field({ value: e.target.value }, '숫자')}
            />
          </label>
          <label className="nle-field">
            <span>이름표</span>
            <input
              maxLength={20}
              value={v.label}
              onChange={e => field({ label: e.target.value }, '이름표')}
            />
          </label>
          <label className="nle-field">
            <span>게이지 최대값(선택, 비우면 %는 100)</span>
            <input
              type="number"
              min={0}
              value={v.max ?? ''}
              onChange={e => {
                const n = Number(e.target.value);
                const next = { ...v };
                if (e.target.value && n > 0) next.max = n;
                else delete next.max;
                apply(next, '게이지 최대값');
              }}
            />
          </label>
        </>
      )}
      {v && ['bars', 'flow', 'compare', 'list', 'ticker'].includes(v.kind) && (
        <>
          {v.kind === 'compare' && (
            <div className="nle-row">
              <label className="nle-field">
                <span>왼쪽 열</span>
                <input
                  maxLength={8}
                  value={v.columns[0]}
                  onChange={e => field({ columns: [e.target.value, v.columns[1]] }, '열 이름')}
                />
              </label>
              <label className="nle-field">
                <span>오른쪽 열</span>
                <input
                  maxLength={8}
                  value={v.columns[1]}
                  onChange={e => field({ columns: [v.columns[0], e.target.value] }, '열 이름')}
                />
              </label>
            </div>
          )}
          {v.kind === 'bars' && (
            <label className="nle-field">
              <span>단위(선택)</span>
              <input
                maxLength={6}
                value={v.unit}
                onChange={e => field({ unit: e.target.value }, '단위')}
              />
            </label>
          )}
          {v.kind === 'list' && (
            <label className="nle-check">
              <input
                type="checkbox"
                checked={v.numbered}
                onChange={e => field({ numbered: e.target.checked }, '번호')}
              />
              번호 붙이기
            </label>
          )}
          <label className="nle-field">
            <span>{HELP[v.kind]}</span>
            <textarea
              rows={5}
              value={draft}
              onChange={e => {
                setDraft(e.target.value);
                apply(fromText(v, e.target.value), '요소 내용');
              }}
            />
          </label>
        </>
      )}
      {v?.kind === 'card' && (
        <>
          <label className="nle-field">
            <span>큰 글(16자)</span>
            <input
              maxLength={16}
              value={v.title}
              onChange={e => field({ title: e.target.value }, '카드 글')}
            />
          </label>
          <label className="nle-field">
            <span>작은 글(선택, 30자)</span>
            <input
              maxLength={30}
              value={v.note ?? ''}
              onChange={e => {
                const next = { ...v };
                if (e.target.value) next.note = e.target.value;
                else delete next.note;
                apply(next, '카드 작은 글');
              }}
            />
          </label>
          <label className="nle-field">
            <span>로고·아이콘(선택)</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async e => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  field({ icon: await resizeImage(f, 512) }, '카드 아이콘');
                } catch (x) {
                  onError((x as Error).message);
                }
              }}
            />
          </label>
        </>
      )}
      {v?.kind === 'relation' && (
        <>
          <div className="nle-row">
            <label className="nle-field">
              <span>왼쪽 상자</span>
              <input
                maxLength={10}
                value={v.left}
                onChange={e => field({ left: e.target.value }, '관계 상자')}
              />
            </label>
            <label className="nle-field">
              <span>오른쪽 상자</span>
              <input
                maxLength={10}
                value={v.right}
                onChange={e => field({ right: e.target.value }, '관계 상자')}
              />
            </label>
          </div>
          <label className="nle-field">
            <span>사이 말(선택)</span>
            <input
              maxLength={12}
              value={v.link ?? ''}
              onChange={e => {
                const next = { ...v };
                if (e.target.value) next.link = e.target.value;
                else delete next.link;
                apply(next, '사이 말');
              }}
            />
          </label>
          <label className="nle-check">
            <input
              type="checkbox"
              checked={v.dashed}
              onChange={e => field({ dashed: e.target.checked }, '점선')}
            />
            점선으로(아직 안 된 일·약한 관계)
          </label>
        </>
      )}
      {v?.kind === 'source' && (
        <label className="nle-field">
          <span>출처 이름</span>
          <input
            maxLength={30}
            value={v.name}
            onChange={e => field({ name: e.target.value }, '출처 이름')}
          />
        </label>
      )}
      {err && (
        <p className="nle-note" role="alert" style={{ color: 'hsl(var(--destructive))' }}>
          {err}
        </p>
      )}
      {v && m && v.kind !== 'photo' && (
        <>
          <h3>움직임</h3>
          <label className="nle-field">
            <span>나타나는 방법</span>
            <Select value={m.enter} onChange={e => setMotion({ enter: e.target.value as Enter })}>
              {ENTERS.map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </Select>
          </label>
          <label className="nle-field">
            <span>속도 곡선</span>
            <Select value={m.ease} onChange={e => setMotion({ ease: e.target.value as Ease })}>
              {EASES.map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </Select>
          </label>
          <label className="nle-field">
            <span>걸리는 시간 {m.seconds}초</span>
            <input
              type="range"
              min={0.2}
              max={2}
              step={0.1}
              value={m.seconds}
              onChange={e => setMotion({ seconds: Number(e.target.value) })}
            />
          </label>
          {(m.enter === 'slide' || m.enter === 'stagger') && (
            <label className="nle-field">
              <span>들어오는 쪽</span>
              <Select
                value={m.dir ?? ''}
                onChange={e =>
                  setMotion({ dir: (e.target.value || undefined) as VisualMotion['dir'] })
                }
              >
                {m.enter === 'stagger' && <option value="">제자리에서</option>}
                {DIRS.map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label className="nle-check">
            <input
              type="checkbox"
              checked={m.exit}
              onChange={e => setMotion({ exit: e.target.checked })}
            />
            장면 끝에서 사라지기(다음 장면이 같은 종류면 그대로 이어져요)
          </label>
          {v.motion && (
            <button
              type="button"
              className="nle-btn"
              onClick={() => {
                const next = { ...v };
                delete next.motion;
                apply(next, '움직임 기본으로');
              }}
            >
              기본 움직임으로({ENTERS.find(x => x[0] === MOTION_DEFAULTS[v.kind].enter)?.[1]})
            </button>
          )}
        </>
      )}
    </section>
  );
}
