/**
 * 작업 15 다중 사용자·부하 시험: 계정 5개가 동시에 카드와 영상을 만든다.
 *
 * 실행: npx tsx scripts/load-5users.ts http://127.0.0.1:3411 [반복 수=2] [preview|final]
 *
 * - 로컬 개발 서버만 허용한다(.test 이메일 계정을 새로 만든다). 비밀번호·쿠키는 출력하지 않는다.
 * - 유료 AI·외부 발송 없음: 서버는 CORA_GATEWAY=offline, CORA_TTS=synthetic 으로 띄운다.
 * - 계정마다 같은 순서로 동시에: 고객사 → 카드 프로젝트 저장 → 프로젝트 목록 → 영상 문서 만들기 → 저장 → 미리 보기 렌더 → 렌더 파일 받기 → 영상 목록.
 * - "섞임": 한 계정의 응답에 다른 계정의 표식 문구가 보이면 섞임으로 적는다.
 * - "느림": 단계마다 p50·최대 시간을 적고, 단독 실행(계정 1개) 대비 배수를 같이 적는다.
 * - 결과 표를 마크다운으로 stdout에 낸다. 섞임이 1건이라도 있으면 종료 코드 1.
 */
import { randomBytes } from 'node:crypto';

const base = (process.argv[2] ?? '').replace(/\/+$/, '');
const rounds = Number(process.argv[3] ?? 2);
/** 세 번째 인자 final: 미리 보기 대신 최종 MP4(1080p)를 렌더한다. */
const kind = process.argv[4] === 'final' ? 'final' : 'preview';
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error(
    '사용법: npx tsx scripts/load-5users.ts http://127.0.0.1:3411 [반복 수] (로컬 개발 서버만 허용)'
  );
  process.exit(2);
}
const run = randomBytes(3).toString('hex');
type Acct = { label: string; cookie: string; id: string; marker: string };
type Step = {
  user: string;
  step: string;
  ms: number;
  status: number;
  mixed: string;
  error: string;
};
const steps: Step[] = [];

async function call(who: Acct | null, method: string, p: string, body?: unknown, timeout = 300000) {
  const headers: Record<string, string> = { origin: base };
  if (who) headers.cookie = who.cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const t = performance.now();
  const r = await fetch(base + '/api/cora' + p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const buf = Buffer.from(await r.arrayBuffer()),
    ct = r.headers.get('content-type') ?? '';
  const text = /json|text/.test(ct) ? buf.toString('utf8') : '';
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 파일 응답 */
  }
  return { status: r.status, ms: performance.now() - t, text, json, bytes: buf.length };
}

async function signup(label: string): Promise<Acct> {
  const email = `load-${label}-${run}@example.test`,
    password = randomBytes(18).toString('base64url');
  const r = await fetch(base + '/api/cora/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ mode: 'signup', email, password, ageConfirmed: true }),
  });
  if (r.status !== 200) throw new Error(`계정 ${label} 가입 실패(${r.status})`);
  const j: any = await r.json();
  return {
    label,
    cookie: (r.headers.getSetCookie()[0] ?? '').split(';')[0],
    id: j.user.id,
    marker: `LOAD${label}${run}`,
  };
}

let all: Acct[] = [];
/** 다른 계정 표식이 응답에 보이면 그 계정 이름. */
const mixedIn = (me: Acct, text: string) =>
  all
    .filter(o => o !== me && text.includes(o.marker))
    .map(o => o.label)
    .join(',');

async function step(
  me: Acct,
  name: string,
  f: () => ReturnType<typeof call>,
  ok = (s: number) => s >= 200 && s < 300
) {
  try {
    const r = await f();
    steps.push({
      user: me.label,
      step: name,
      ms: r.ms,
      status: r.status,
      mixed: mixedIn(me, r.text),
      error: ok(r.status) ? '' : (r.json?.error ?? '').slice(0, 80),
    });
    return r;
  } catch (e) {
    steps.push({
      user: me.label,
      step: name,
      ms: NaN,
      status: 0,
      mixed: '',
      error: (e as Error).message.slice(0, 80),
    });
    return null;
  }
}

async function flow(me: Acct, round: number) {
  const M = me.marker;
  const c = await step(
    me,
    '고객사 만들기',
    () =>
      call(me, 'POST', '/clients', {
        name: `${M} 고객사 ${round}`,
        audience: `${M} 대상`,
        goal: '안내',
        voice: '',
        visualRules: '',
        pillars: '',
        avoid: '',
        accent: '#205b4a',
      }),
    s => s === 200 || s === 201
  );
  const clientId = c?.json?.client?.id;
  const draft = {
    clientId,
    brief: {
      brand: `${M} 브랜드`,
      audience: '',
      goal: '안내',
      material: `${M} 자료: 목요일 저녁 7시 모임입니다.`,
      sourceUrl: '',
      accent: '#205b4a',
    },
    idea: `${M} 소재`,
    caption: `${M} 캡션`,
    slides: [
      { id: 's1', headline: `${M} 표지`, body: '목요일 저녁 7시' },
      { id: 's2', headline: '신청', body: `${M} 예약 페이지` },
    ],
  };
  await step(
    me,
    '카드 저장',
    () => call(me, 'POST', '/projects', draft),
    s => s === 201
  );
  await step(me, '카드 목록', () => call(me, 'GET', '/projects'));
  const beats = [1, 2, 3].map(i => ({
    headline: `${M} 장면${i}`,
    narration: `${M} 낭독 ${i}번입니다.`,
  }));
  const d = await step(me, '영상 만들기', () =>
    call(me, 'POST', '/video-editor', {
      action: 'create',
      templateId: 'narrated-scenes',
      clientId,
      title: `${M} 영상 ${round}`,
      values: { brand: `${M} 브랜드`, accent: '#205b4a' },
      groups: { beats },
    })
  );
  const doc = d?.json?.doc;
  if (!doc) return;
  const saved = await step(me, '영상 저장', () =>
    call(me, 'POST', '/video-editor', {
      action: 'save',
      id: doc.meta.id,
      expectedVersion: doc.meta.version,
      doc: doc.doc,
      note: `${M} 저장`,
    })
  );
  const version = saved?.json?.doc?.meta?.version ?? saved?.json?.meta?.version ?? doc.meta.version;
  const r = await step(me, kind === 'final' ? '최종 MP4 렌더' : '미리 보기 렌더', () =>
    call(me, 'POST', '/video-editor', {
      action: 'render',
      confirm: true,
      id: doc.meta.id,
      version,
      kind,
    })
  );
  const rid = r?.json?.render?.id;
  if (rid)
    await step(me, '렌더 파일 받기', () =>
      call(me, 'GET', `/video-editor?id=${doc.meta.id}&render=${rid}&file=mp4`)
    );
  await step(me, '영상 목록', () => call(me, 'GET', '/video-editor'));
}

const pct = (xs: number[], p: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : NaN;
};
const fmt = (n: number) => (Number.isFinite(n) ? `${Math.round(n)}ms` : '-');

(async () => {
  // 1) 단독 기준: 계정 1개로 한 번.
  const solo = await signup('solo');
  all = [solo];
  await flow(solo, 0);
  const soloSteps = steps.splice(0);
  // 2) 동시: 계정 5개가 같은 흐름을 rounds번 동시에.
  all = [solo, ...(await Promise.all(['A', 'B', 'C', 'D', 'E'].map(signup)))];
  const five = all.slice(1),
    t0 = performance.now();
  for (let i = 1; i <= rounds; i++) await Promise.all(five.map(u => flow(u, i)));
  const wall = performance.now() - t0;
  const names = [...new Set(steps.map(s => s.step))];
  const lines = [
    `# 작업 15 다중 사용자·부하 시험 (${new Date().toISOString()})`,
    '',
    `- 서버: ${base} · 계정 5개 동시 · 반복 ${rounds}회 · 전체 ${Math.round(wall / 1000)}초 · 요청 ${steps.length}건`,
    '',
    '| 단계 | 단독 | 동시 p50 | 동시 최대 | 배수(p50/단독) | 실패 | 섞임 |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const n of names) {
    const xs = steps.filter(s => s.step === n),
      soloMs = soloSteps.find(s => s.step === n)?.ms ?? NaN,
      p50 = pct(
        xs.map(x => x.ms),
        0.5
      );
    lines.push(
      `| ${n} | ${fmt(soloMs)} | ${fmt(p50)} | ${fmt(
        pct(
          xs.map(x => x.ms),
          1
        )
      )} | ${Number.isFinite(soloMs) && Number.isFinite(p50) ? (p50 / soloMs).toFixed(1) + '배' : '-'} | ${xs.filter(x => x.error || !x.status).length} | ${xs.filter(x => x.mixed).length} |`
    );
  }
  const bad = steps.filter(s => s.error || !s.status || s.mixed);
  lines.push('', bad.length ? '## 실패·섞임 상세' : '## 실패·섞임 없음');
  for (const b of bad)
    lines.push(
      `- ${b.user} · ${b.step} · ${b.status} · ${b.mixed ? '섞임: ' + b.mixed : ''} ${b.error}`
    );
  console.log(lines.join('\n'));
  process.exit(steps.some(s => s.mixed) ? 1 : 0);
})().catch(e => {
  console.error(e);
  process.exit(2);
});
