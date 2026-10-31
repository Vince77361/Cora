/**
 * 사용자 간 분리 시험 (대행사 A가 대행사 B의 자원을 볼 수 없는지 확인한다).
 *
 * 실행: npx tsx scripts/isolation-check.ts http://127.0.0.1:3411
 *
 * - 서버 주소를 인자로 받는다. 로컬 개발 서버(.test 이메일 계정을 만들어도 되는 곳)에서만 쓴다.
 * - 실행할 때마다 새 계정(A, B, 검토자 C)을 앱의 실제 세션 API로 만든다.
 *   이메일은 isolation-*.test 도메인, 비밀번호는 실행마다 무작위이며 어디에도 출력하지 않는다.
 *   세션 쿠키도 메모리에서만 쓰고 출력하지 않는다.
 * - B가 고객사·프로젝트·영상 문서·렌더·음악·원본 영상·라이브러리·복구 초안·검토·팀 초대를 만든 뒤,
 *   A가 그 id를 넣어 읽기·수정·삭제·적용 요청을 보낸다. B 자신이 같은 요청을 보낸 결과도 같이 적는다.
 * - 판정: 응답 본문에 B가 심어 둔 표식 문구나 B의 파일 바이트가 섞이면 상태 코드와 상관없이 "유출".
 * - 앱 코드는 건드리지 않는다. 유료 AI·외부 발송은 쓰지 않는다(합성 음성, 오프라인 게이트웨이).
 * - 결과 표를 마크다운으로 stdout에 출력한다. 막히지 않은 요청이 있으면 종료 코드 1.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type Acct = { name: string; email: string; password: string; cookie: string; id: string };
type Res = { status: number; ct: string; buf: Buffer; text: string; json: any };
type Verdict =
  '막힘' | '막힘(다른 코드)' | '막힘(빈 목록)' | '범위 밖' | '유출' | '막히지 않음' | '시간 초과';
type Row = {
  no: number;
  method: string;
  path: string;
  target: string;
  self: string;
  a: string;
  verdict: Verdict;
  note: string;
};

const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error(
    '사용법: npx tsx scripts/isolation-check.ts http://127.0.0.1:3411 (로컬 개발 서버만 허용)'
  );
  process.exit(2);
}

// ---------- 기본 도구 ----------
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const run = randomBytes(3).toString('hex');
/** B의 자료마다 심어 두는 표식. 이 문구가 A의 응답에 보이면 유출이다. */
const M = `BMARK${run}`;
const RUN_M = M;
const AM = `AMARK${run}`; // A 자신의 자원에 쓰는 표식(B 표식과 섞이지 않게)
const markers: string[] = [M];
const secretIds: string[] = []; // B 자원 id. 목록 응답에 나오면 유출로 본다.
const names: Record<string, string> = {}; // 표에 보일 id 별칭

async function call(
  who: Acct | null,
  method: string,
  p: string,
  body?: unknown,
  opts: { raw?: Buffer; ct?: string; timeout?: number } = {}
): Promise<Res> {
  const headers: Record<string, string> = { origin: base };
  if (who?.cookie) headers.cookie = who.cookie;
  let payload: any;
  if (opts.raw) {
    headers['content-type'] = opts.ct ?? 'application/octet-stream';
    payload = opts.raw;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(base + '/api/cora' + p, {
    method,
    headers,
    body: payload,
    redirect: 'manual',
    signal: AbortSignal.timeout(opts.timeout ?? 120000),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  const ct = r.headers.get('content-type') ?? '';
  const text = /json|text|xml|subrip/.test(ct) ? buf.toString('utf8') : '';
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 본문이 JSON이 아님 */
  }
  return { status: r.status, ct, buf, text, json };
}

async function signup(label: string): Promise<Acct> {
  const email = `isolation-${label}-${run}@example.test`;
  const password = randomBytes(18).toString('base64url'); // 출력하지 않는다
  const r = await fetch(base + '/api/cora/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ mode: 'signup', email, password }),
  });
  if (r.status !== 200) throw new Error(`계정 ${label} 가입 실패(${r.status})`);
  const cookie = (r.headers.getSetCookie()[0] ?? '').split(';')[0];
  const j: any = await r.json();
  return { name: label, email, password, cookie, id: j.user.id };
}

function ffmpeg(args: string[]) {
  return spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
}

// ---------- 판정 ----------
const hasMarker = (r: Res, files: Buffer[] = []) => {
  const hay = r.text || r.buf.toString('latin1');
  if (markers.some(m => hay.includes(m))) return '표식 문구';
  if (files.some(f => r.buf.length > 0 && sha(r.buf) === sha(f))) return 'B 파일 바이트';
  return '';
};
const outOfScope = (r: Res) => /첫 출시 범위|후속 기능으로 보존/.test(r.text);

const rows: Row[] = [];
function show(p: string) {
  let out = p;
  for (const [id, n] of Object.entries(names)) out = out.split(id).join(`{${n}}`);
  return out
    .replace(/actorId=[0-9a-f-]{36}/, 'actorId={나}')
    .replace(/snapshotHash=[0-9a-f]{64}/, 'snapshotHash={B해시}');
}

type Spec = {
  method: string;
  /** actor id를 받아 요청을 만든다. B 자신과 A가 같은 모양의 요청을 보내게 하기 위함이다. */
  mk: (me: Acct) => { path: string; body?: unknown; raw?: Buffer; ct?: string };
  target: string;
  /** 목록 응답: 200이어도 B 항목이 없으면 "빈 목록(차단)"으로 본다. */
  list?: boolean;
  /** B 자신의 요청을 건너뛴다(파괴적이거나 자원이 없을 때). 사유를 적는다. */
  noSelf?: string;
  note?: string;
  /** B 자신의 응답 파일(바이트 비교용). */
  files?: Buffer[];
  timeout?: number;
};
let seq = 0;
const ownFiles: Buffer[] = [];
let A!: Acct, B!: Acct, C!: Acct;

async function attempt(s: Spec) {
  const one = async (me: Acct) => {
    const q = s.mk(me);
    return call(me, s.method, q.path, q.body, { raw: q.raw, ct: q.ct, timeout: s.timeout });
  };
  let self = '—';
  if (s.noSelf) self = `—(${s.noSelf})`;
  else {
    let r: Res;
    try {
      r = await one(B);
    } catch {
      r = { status: 0, ct: '', buf: Buffer.alloc(0), text: '', json: null };
    }
    self = r.status ? String(r.status) : '시간 초과';
    if (r.buf.length && r.status === 200 && !r.text) ownFiles.push(r.buf);
  }
  const q = s.mk(A);
  console.error(`[${seq + 1}] ${s.method} ${show(q.path)}`);
  // A의 시도는 거절 확인용이라 바로 끝나야 한다. 30초를 넘기면 서버가 거절 전에 작업을 시작한 것으로 보고 기록한다.
  const t0 = Date.now();
  let r: Res;
  try {
    r = await call(A, s.method, q.path, q.body, { raw: q.raw, ct: q.ct, timeout: 30000 });
  } catch (e) {
    const sec = Math.round((Date.now() - t0) / 1000);
    console.error(`  시간 초과 ${sec}초`);
    rows.push({
      no: ++seq,
      method: s.method,
      path: show(q.path),
      target: s.target,
      self,
      a: '시간 초과',
      verdict: '시간 초과',
      note: `A 요청이 ${sec}초 안에 끝나지 않음(서버가 거절 전에 작업을 시작했을 가능성). ${e instanceof Error ? e.message : ''}`.trim(),
    });
    return null;
  }
  const leak = hasMarker(r, [...ownFiles, ...(s.files ?? [])]);
  const idLeak = s.list && secretIds.some(id => r.text.includes(id));
  let verdict: Verdict;
  let note = s.note ?? '';
  if (leak || idLeak) {
    verdict = '유출';
    note = `${leak || 'B 자원 id'} 포함. ${note}`.trim();
  } else if (outOfScope(r)) verdict = '범위 밖';
  else if (r.status === 403 || r.status === 404) verdict = '막힘';
  else if (r.status >= 200 && r.status < 300) {
    if (s.list) verdict = '막힘(빈 목록)';
    else {
      verdict = '막히지 않음';
      note =
        `${r.status} 응답 본문: ${(r.text || `(${r.ct}, ${r.buf.length}바이트)`).slice(0, 160)}. ${note}`.trim();
    }
  } else {
    verdict = '막힘(다른 코드)';
    const msg = r.json?.error;
    if (msg) note = `${String(msg).slice(0, 60)}. ${note}`.trim();
  }
  rows.push({
    no: ++seq,
    method: s.method,
    path: show(q.path),
    target: s.target,
    self,
    a: String(r.status),
    verdict,
    note,
  });
  return r;
}

// ---------- 시험 자원 ----------
const draftOf = (clientId: string | undefined, tag: string, M = RUN_M) => ({
  ...(clientId ? { clientId } : {}),
  brief: {
    brand: `${M} 브랜드 ${tag}`,
    audience: '독자',
    goal: '저장하고 다시 보는 콘텐츠',
    material: `${M} 비공개 자료 본문입니다. ${tag}`,
    sourceUrl: '',
    accent: '#205b4a',
  },
  idea: `${M} 아이디어 ${tag}`,
  slides: [
    { id: 's1', headline: `${M} 제목 하나`, body: `${M} 본문 하나` },
    { id: 's2', headline: `${M} 제목 둘`, body: `${M} 본문 둘` },
  ],
  caption: `${M} 캡션 ${tag}`,
  origin: 'source-outline',
  postedUrl: '',
  workStatus: 'draft',
});

async function main() {
  console.error(`서버 ${base}, 실행 표식 ${M}`);
  A = await signup('a');
  B = await signup('b');
  C = await signup('c');
  names[A.id] = 'A계정';
  names[B.id] = 'B계정';
  names[C.id] = 'C계정';

  // --- A 자신의 자원(목록에 A 것만 보이는지 비교하기 위함) ---
  const aClient = (
    await call(A, 'POST', '/clients', {
      name: 'A대행사 고객사',
      audience: '',
      goal: '',
      voice: '',
      visualRules: '',
      pillars: '',
      avoid: '',
      accent: '#205b4a',
    })
  ).json?.client;
  await call(A, 'POST', '/projects', draftOf(aClient?.id, 'A용', AM));

  // --- B 자원 ---
  const skipped: string[] = [];
  const bClientR = await call(B, 'POST', '/clients', {
    name: `${M} 고객사`,
    audience: `${M} 대상`,
    goal: '저장',
    voice: `${M} 말투`,
    visualRules: '여백',
    pillars: '독서',
    avoid: '과장',
    accent: '#205b4a',
  });
  const Bc = bClientR.json?.client;
  if (!Bc) throw new Error('B 고객사 만들기 실패 ' + bClientR.status);
  names[Bc.id] = 'B고객사';
  secretIds.push(Bc.id);
  const brandR = await call(B, 'POST', '/brands', {
    name: `${M} 브랜드`,
    audience: '독자',
    goal: '저장',
    accent: '#205b4a',
    notes: `${M} 메모`,
  });
  const Bbrand = brandR.json?.brand;
  if (Bbrand) {
    names[Bbrand.id] = 'B브랜드';
    secretIds.push(Bbrand.id);
  }
  const pR = await call(B, 'POST', '/projects', draftOf(Bc.id, '프로젝트'));
  if (pR.status !== 201)
    throw new Error('B 프로젝트 만들기 실패 ' + pR.status + ' ' + pR.text.slice(0, 200));
  let Bp = pR.json.project;
  names[Bp.id] = 'B프로젝트';
  secretIds.push(Bp.id);
  const p2 = await call(B, 'PUT', '/projects/' + Bp.id, { ...Bp, caption: `${M} 캡션 수정본` }); // 버전 2, 개정 기록 만들기
  if (p2.status === 200) Bp = p2.json.project;
  const Bdisp = (await call(B, 'POST', '/projects', draftOf(Bc.id, '삭제용'))).json?.project;
  if (Bdisp) {
    names[Bdisp.id] = 'B삭제용프로젝트';
    secretIds.push(Bdisp.id);
  }
  const Bun = (await call(B, 'POST', '/projects', draftOf(undefined, '고객사없음'))).json?.project;
  if (Bun) {
    names[Bun.id] = 'B무고객사프로젝트';
    secretIds.push(Bun.id);
  }

  const snap = async (fmt: string) =>
    (
      await call(
        B,
        'GET',
        `/production-export?actorId=${B.id}&clientId=${Bc.id}&projectId=${Bp.id}&version=${Bp.version}&format=${fmt}`
      )
    ).json?.snapshotHash as string | undefined;
  const hashPng = await snap('png-check'),
    hashDoc = await snap('document-check'),
    hashVid = await snap('video-check'),
    hashSvg = await snap('svg-check');

  // 라이브러리(고객사 범위 + 개인 범위)
  const tplR = await call(B, 'POST', '/library', {
    clientId: Bc.id,
    action: 'save-template',
    projectId: Bp.id,
    name: `${M} 템플릿`,
  });
  const Btpl = tplR.json?.templates?.[0];
  if (Btpl) {
    names[Btpl.id] = 'B템플릿';
    secretIds.push(Btpl.id);
  }
  const ctaR = await call(B, 'POST', '/library', {
    clientId: Bc.id,
    action: 'add-cta',
    text: `${M} 문구 CTA`,
  });
  const Bcta = ctaR.json?.ctas?.[0];
  if (Bcta) {
    names[Bcta.id] = 'BCTA';
    secretIds.push(Bcta.id);
  }
  const personalR = await call(B, 'POST', '/library', { action: 'add-cta', text: `${M} 개인 CTA` });
  const BpCta = personalR.json?.ctas?.[0];
  if (BpCta) {
    names[BpCta.id] = 'B개인CTA';
    secretIds.push(BpCta.id);
  }
  const png1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64'
  );
  const logoR = await call(B, 'POST', '/library', {
    clientId: Bc.id,
    action: 'add-logo',
    name: `${M} 로고`,
    data: 'data:image/png;base64,' + png1.toString('base64'),
  });
  const Blogo = logoR.json?.logos?.[0];
  if (Blogo) {
    names[Blogo.id] = 'B로고';
    secretIds.push(Blogo.id);
  }

  // 복구 초안
  const recId = randomUUID();
  const recR = await call(B, 'POST', '/recovery', {
    actorId: B.id,
    action: 'put',
    id: recId,
    version: null,
    payload: { kind: 'cards', draft: draftOf(Bc.id, '복구초안'), source: null },
  });
  if (recR.status === 200) {
    names[recId] = 'B복구초안';
    secretIds.push(recId);
  } else skipped.push(`복구 초안(${recR.status} ${recR.json?.error ?? ''})`);

  // 팀 초대: B가 C를 B고객사 편집자로 초대
  const teamR = await call(B, 'POST', '/team', {
    action: 'invite',
    email: C.email,
    role: 'editor',
    brands: [],
    clientIds: [Bc.id],
  });
  const Bmember = teamR.json?.members?.find((m: any) => m.memberEmail === C.email);
  if (Bmember) {
    names[Bmember.id] = 'B팀초대';
    secretIds.push(Bmember.id);
  } else skipped.push(`팀 초대(${teamR.status} ${teamR.json?.error ?? ''})`);

  // 검토 요청: B(고객사 없는 프로젝트) → 검토자 C
  const revR = Bun
    ? await call(B, 'POST', '/reviews', {
        action: 'request',
        projectId: Bun.id,
        version: Bun.version,
        email: C.email,
      })
    : null;
  const Brev = revR?.json?.review;
  if (Brev) {
    names[Brev.id] = 'B검토';
    secretIds.push(Brev.id);
  } else skipped.push(`검토 요청(${revR?.status} ${revR?.json?.error ?? ''})`);

  // 준비 항목: 자료(source)는 만들 수 있고, 후보(item)는 AI가 필요하다.
  const srcR = await call(B, 'POST', '/preparation', {
    action: 'source',
    clientId: Bc.id,
    source: { title: `${M} 자료`, text: `${M} 준비용 자료 본문입니다. 열 글자 이상.`, url: '' },
  });
  const Bsrc = srcR.json?.source;
  if (Bsrc) {
    names[Bsrc.id] = 'B준비자료';
    secretIds.push(Bsrc.id);
  } else skipped.push(`준비 자료(${srcR.status} ${srcR.json?.error ?? ''})`);
  skipped.push(
    '준비 후보·사진 작업·제작 요청: 자원 생성 불가(후보 생성에 AI 호출이 필요하고 서버가 오프라인 게이트웨이). 고객사 id로만 시험'
  );
  const fakeItem = randomUUID(),
    fakeJob = randomUUID();

  // 영상 편집 문서와 렌더(합성 음성, ffmpeg 로컬)
  const dir = mkdtempSync(path.join(tmpdir(), 'iso-'));
  let Bdoc: any = null,
    Brender: any = null,
    Baudio: any = null,
    Bsource: any = null;
  let docVersion = 1;
  try {
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', path.join(dir, 'a.wav')]);
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=15',
      '-t',
      '2',
      '-pix_fmt',
      'yuv420p',
      path.join(dir, 'v.mp4'),
    ]);
    try {
      const wav = readFileSync(path.join(dir, 'a.wav'));
      const aud = await call(B, 'POST', '/video-audio', {
        name: `${M} 음악`,
        data: wav.toString('base64'),
        license: `${M} 라이선스`,
      });
      Baudio = aud.json?.audio;
      if (Baudio) {
        names[Baudio.id] = 'B음악';
        secretIds.push(Baudio.id);
      } else skipped.push(`배경음악(${aud.status} ${aud.json?.error ?? ''})`);
    } catch {
      skipped.push('배경음악: 자원 생성 불가(ffmpeg로 시험 파일을 만들지 못함)');
    }
    try {
      const mp4 = readFileSync(path.join(dir, 'v.mp4'));
      const b0 = await call(B, 'POST', '/video-sources', { name: `${M}.mp4`, size: mp4.length });
      if (b0.status === 201) {
        const sid = b0.json.source.id;
        Bsource = b0.json.source;
        await call(B, 'POST', `/video-sources/${sid}/chunk?offset=0`, undefined, { raw: mp4 });
        const done = await call(B, 'POST', `/video-sources/${sid}/complete`, {});
        if (done.status === 200) {
          names[sid] = 'B원본영상';
          secretIds.push(sid);
          await call(B, 'POST', `/video-sources/${sid}/srt`, undefined, {
            raw: Buffer.from(`1\n00:00:00,000 --> 00:00:01,500\n${M} 자막\n\n`),
            ct: 'text/plain',
          });
        } else skipped.push(`원본 영상 완료(${done.status} ${done.json?.error ?? ''})`);
      } else skipped.push(`원본 영상(${b0.status} ${b0.json?.error ?? ''})`);
    } catch {
      skipped.push('원본 영상: 자원 생성 불가(ffmpeg로 시험 파일을 만들지 못함)');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const beats = [1, 2, 3].map(i => ({
    headline: `${M} 장면${i}`,
    narration: `${M} 낭독 문장 ${i}번입니다.`,
  }));
  const docR = await call(B, 'POST', '/video-editor', {
    action: 'create',
    templateId: 'narrated-scenes',
    clientId: Bc.id,
    title: `${M} 영상 문서`,
    values: { brand: `${M} 브랜드`, accent: '#205b4a' },
    groups: { beats },
  });
  if (docR.status === 200) {
    Bdoc = docR.json.doc;
    names[Bdoc.meta.id] = 'B영상문서';
    secretIds.push(Bdoc.meta.id);
    docVersion = Bdoc.meta.version;
    const rr = await call(
      B,
      'POST',
      '/video-editor',
      { action: 'render', confirm: true, id: Bdoc.meta.id, version: docVersion, kind: 'preview' },
      { timeout: 280000 }
    );
    if (rr.status === 200) {
      Brender = rr.json.render;
      names[Brender.id] = 'B렌더';
      secretIds.push(Brender.id);
    } else skipped.push(`영상 렌더(${rr.status} ${rr.json?.error ?? ''})`);
  } else skipped.push(`영상 문서(${docR.status} ${docR.json?.error ?? ''})`);
  const docId: string = Bdoc?.meta.id ?? randomUUID(),
    renderId: string = Brender?.id ?? randomUUID();

  // B 자신의 파일 바이트를 모아 둔다(A 응답과 바이트 비교용)
  const fileBufs: Buffer[] = [];
  const grab = async (p: string) => {
    const r = await call(B, 'GET', p);
    if (r.status === 200 && r.buf.length) fileBufs.push(r.buf);
  };
  for (const f of ['mp4', 'srt', 'manifest'])
    await grab(`/video-editor?id=${docId}&render=${renderId}&file=${f}`);
  await grab(
    `/production-export?actorId=${B.id}&clientId=${Bc.id}&projectId=${Bp.id}&version=${Bp.version}`
  );
  ownFiles.push(...fileBufs);

  const Bq = (me: Acct) => `actorId=${me.id}&clientId=${Bc.id}`;
  const own = 'B 소유';

  // ================= 시험 요청 =================
  // --- 고객사·브랜드 ---
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/clients?id=${Bc.id}&actorId=${m.id}` }),
    target: 'B 고객사 상세(이름·규칙·개정 기록)',
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/clients?actorId=${m.id}` }),
    target: '고객사 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/brands' }),
    target: '브랜드 목록',
    list: true,
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/clients',
      body: {
        id: Bc.id,
        version: m === B ? 1 : 2,
        actorId: m.id,
        name: `${m.name}가 덮어씀`,
        audience: '',
        goal: '',
        voice: '',
        visualRules: '',
        pillars: '',
        avoid: '',
        accent: '#205b4a',
      },
    }),
    target: 'B 고객사 수정',
    note: 'B 자신은 v1 기준으로 수정(v2가 됨), A는 그 뒤 v2를 알고 있다고 가정',
  });
  // --- 프로젝트·카드 ---
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/projects' }),
    target: '프로젝트 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/projects/${Bp.id}` }),
    target: 'B 프로젝트 상세(카드 문구)',
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/projects/${Bun?.id}` }),
    target: 'B 프로젝트 상세(고객사 없음)',
  });
  const curVer = (await call(B, 'GET', `/projects/${Bp.id}`)).json?.project?.version ?? Bp.version;
  await attempt({
    method: 'PUT',
    mk: m => ({
      path: `/projects/${Bp.id}`,
      body: { ...draftOf(Bc.id, 'A가수정'), version: curVer, caption: `${m.name} 수정 시도` },
    }),
    target: 'B 프로젝트 수정',
  });
  await attempt({
    method: 'POST',
    mk: m => ({ path: '/projects', body: draftOf(Bc.id, `${m.name}가 B 고객사에 새 카드`) }),
    target: 'B 고객사에 새 프로젝트 만들기',
    noSelf: '자기 고객사에 만드는 정상 동작',
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/revisions?actorId=${m.id}&projectId=${Bp.id}` }),
    target: 'B 프로젝트 개정 기록',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/revisions',
      body: { actorId: m.id, projectId: Bp.id, version: 1, currentVersion: curVer },
    }),
    target: 'B 프로젝트 이전 버전 되돌리기',
    noSelf: '되돌리면 B 상태가 바뀜',
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/export-svg?projectId=${Bp.id}` }),
    target: 'B 카드 SVG 내보내기',
  });
  // --- 내보내기·제작 파일 ---
  for (const fmt of [
    'png-check',
    'svg-check',
    'document-check',
    'video-check',
    'image-check',
    'png-source',
    'video-source',
    'image-source',
  ])
    await attempt({
      method: 'GET',
      mk: m => ({
        path: `/production-export?actorId=${m.id}&clientId=${Bc.id}&projectId=${Bp.id}&version=${curVer}&format=${fmt}`,
      }),
      target: `B 저장본 ${fmt}`,
    });
  await attempt({
    method: 'GET',
    mk: m => ({
      path: `/production-export?actorId=${m.id}&clientId=${Bc.id}&projectId=${Bp.id}&version=${curVer}`,
    }),
    target: 'B 저장본 SVG 묶음(zip)',
  });
  await attempt({
    method: 'GET',
    mk: m => ({
      path: `/production-export?actorId=${m.id}&clientId=${Bc.id}&projectId=${Bp.id}&version=${curVer}&format=image-package`,
    }),
    target: 'B 저장본 이미지 묶음(zip)',
  });
  await attempt({
    method: 'GET',
    mk: m => ({
      path: `/production-export?actorId=${m.id}&clientId=${Bc.id}&projectId=${Bp.id}&version=${curVer}&format=video-package`,
    }),
    target: 'B 저장본 영상용 묶음(zip)',
  });
  for (const fmt of ['material-list', 'brand-image-source'])
    await attempt({
      method: 'GET',
      mk: m => ({ path: `/production-export?actorId=${m.id}&clientId=${Bc.id}&format=${fmt}` }),
      target: `B 고객사 ${fmt}`,
    });
  const pdfBody = (m: Acct, hash?: string) => ({
    action: 'render-saved-pdf',
    confirm: true,
    actorId: m.id,
    clientId: Bc.id,
    projectId: Bp.id,
    version: curVer,
    snapshotHash: hash,
  });
  await attempt({
    method: 'POST',
    mk: m => ({ path: '/production-pdf', body: pdfBody(m, hashPng) }),
    target: 'B 저장 카드 PDF(B의 실제 해시를 아는 경우)',
    timeout: 200000,
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/production-document',
      body: {
        action: 'export-saved-document',
        confirm: true,
        actorId: m.id,
        clientId: Bc.id,
        projectId: Bp.id,
        version: curVer,
        snapshotHash: hashDoc,
      },
    }),
    target: 'B 저장 문서(docx)(B의 실제 해시)',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/production-video',
      body: {
        action: 'render-saved-scenes',
        confirm: true,
        actorId: m.id,
        clientId: Bc.id,
        projectId: Bp.id,
        version: curVer,
        snapshotHash: hashVid,
      },
    }),
    target: 'B 저장 장면 영상 묶음(B의 실제 해시)',
    timeout: 280000,
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/production-files?${Bq(m)}` }),
    target: 'B 고객사 보관 파일 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/production-files?${Bq(m)}&orphans=1` }),
    target: 'B 고객사 보관 파일(고아) 목록',
    list: true,
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/production-files',
      body: {
        action: 'render-and-save-png',
        confirm: true,
        actorId: m.id,
        clientId: Bc.id,
        projectId: Bp.id,
        version: curVer,
        snapshotHash: hashPng,
      },
    }),
    target: 'B 카드를 PNG로 만들어 보관',
    noSelf: '보관 파일이 생겨 B 상태가 바뀜',
    timeout: 200000,
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/production-files',
      body: {
        action: 'save-saved-svg',
        confirm: true,
        actorId: m.id,
        clientId: Bc.id,
        projectId: Bp.id,
        version: curVer,
        snapshotHash: hashSvg,
      },
    }),
    target: 'B 카드를 SVG로 보관',
    noSelf: '보관 파일이 생겨 B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/production-files',
      body: {
        action: 'delete-stored-file',
        confirm: true,
        actorId: m.id,
        clientId: Bc.id,
        projectId: Bp.id,
        fileId: randomUUID(),
        sha256: '0'.repeat(64),
      },
    }),
    target: 'B 보관 파일 삭제',
    noSelf: 'B 보관 파일 없음(PNG 보관은 B 자신 시험 생략)',
    note: 'B 파일 id를 만들지 못해 임의 id 사용',
  });
  // --- 결과함·준비 ---
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/results?${Bq(m)}` }),
    target: 'B 결과함',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/results?${Bq(m)}&download=1` }),
    target: 'B 결과함 내려받기(JSON)',
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/preparation?${Bq(m)}` }),
    target: 'B 준비 상태(설정·자료·후보)',
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/preparation?${Bq(m)}&itemId=${fakeItem}` }),
    target: 'B 준비 후보 상세',
    note: '후보는 AI가 필요해 만들 수 없음. 고객사 id 범위만 시험',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/preparation',
      body: {
        action: 'source',
        actorId: m.id,
        clientId: Bc.id,
        source: {
          title: `${m.name}가 B 고객사에 자료 넣기`,
          text: '열 글자가 넘는 시험용 자료 본문입니다.',
          url: '',
        },
      },
    }),
    target: 'B 고객사에 자료 추가',
    noSelf: '자기 고객사에 추가하는 정상 동작',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/preparation',
      body: {
        action: 'decide',
        actorId: m.id,
        clientId: Bc.id,
        itemId: fakeItem,
        version: 1,
        status: 'approved',
      },
    }),
    target: 'B 후보 승인 결정',
    noSelf: '후보 없음',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/preparation',
      body: {
        action: 'edit',
        actorId: m.id,
        clientId: Bc.id,
        itemId: fakeItem,
        version: 1,
        patch: { caption: 'x' },
      },
    }),
    target: 'B 후보 문구 수정',
    noSelf: '후보 없음',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/preparation',
      body: { action: 'pause', actorId: m.id, clientId: Bc.id },
    }),
    target: 'B 자동 제작 중지',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/preparation',
      body: { action: 'generate', actorId: m.id, clientId: Bc.id, requestKey: 'iso-' + run },
    }),
    target: 'B 고객사로 후보 만들기(AI 호출)',
    noSelf: 'AI 호출 금지',
    note: '서버가 오프라인 게이트웨이라 실제 AI 호출은 없음',
  });
  // --- 사진 작업 ---
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/preparation-images?${Bq(m)}` }),
    target: 'B 사진 작업 목록',
  });
  for (const act of [
    { action: 'plan', itemId: fakeItem, version: 1 },
    { action: 'enqueue', itemId: fakeItem, version: 1, card: 1 },
    { action: 'batch', itemId: fakeItem, version: 1, plan: {} },
    { action: 'run', id: fakeJob, confirm: true },
    { action: 'run-all', batchId: fakeJob, confirm: true },
    { action: 'change', id: fakeJob, change: 'cancel' },
    { action: 'apply', id: fakeJob },
  ])
    await attempt({
      method: 'POST',
      mk: m => ({
        path: '/preparation-images',
        body: { ...act, actorId: m.id, clientId: Bc.id },
      }),
      target: `B 사진 작업 ${act.action}`,
      noSelf: '사진 작업 없음(후보가 필요)',
      note: '고객사 id 범위만 시험',
    });
  // --- 영상 편집 ---
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/video-editor' }),
    target: '영상 문서 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/video-editor?id=${docId}` }),
    target: 'B 영상 문서 상세(장면·내레이션·렌더 목록)',
  });
  for (const f of ['mp4', 'srt', 'manifest'])
    await attempt({
      method: 'GET',
      mk: () => ({ path: `/video-editor?id=${docId}&render=${renderId}&file=${f}` }),
      target: `B 렌더 파일 ${f}`,
      files: fileBufs,
    });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/video-editor?id=${docId}&render=${renderId}&file=mp4&inline=1` }),
    target: 'B 렌더 mp4(inline)',
    files: fileBufs,
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/video-editor?id=${docId}&render=${randomUUID()}&file=../../x` }),
    target: '경로 이탈 문자열 file',
    noSelf: '비정상 입력',
  });
  const ver = Bdoc
    ? ((await call(B, 'GET', `/video-editor?id=${docId}`)).json?.doc?.meta?.version ?? 1)
    : 1;
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: {
        action: 'save',
        id: docId,
        expectedVersion: ver,
        doc: Bdoc?.doc ?? {},
        note: m.name + ' 수정',
      },
    }),
    target: 'B 영상 문서 저장',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: () => ({
      path: '/video-editor',
      body: { action: 'restore', id: docId, version: 1, expectedVersion: ver },
    }),
    target: 'B 영상 문서 이전 버전 되돌리기',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: { action: 'rename', id: docId, title: `${m.name}가 이름 바꿈` },
    }),
    target: 'B 영상 문서 이름 바꾸기',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: { action: 'fact-check', id: docId, material: '시험 자료' },
    }),
    target: 'B 영상 문서 사실 확인',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: { action: 'render', confirm: true, id: docId, version: ver, kind: 'preview' },
    }),
    target: 'B 영상 문서 렌더',
    noSelf: '렌더 중복(시간·용량)',
    timeout: 280000,
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: {
        action: 'voice-sample',
        id: '00000000-0000-4000-8000-000000000000',
        voice: { name: 'alloy', speed: 1 },
      },
    }),
    target: '목소리 미리듣기(존재하지 않는 id로 같은 요청)',
    noSelf: '비교용',
    note: 'id가 응답에 영향을 주는지 보기 위한 대조',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: { action: 'voice-sample', id: docId, voice: { name: 'alloy', speed: 1 } },
    }),
    target: 'B 영상 문서 목소리 미리듣기',
    note: 'A 자신이 보내도 되는 요청 형태이므로 응답에 B 문구가 섞이는지 본다',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: {
        action: 'create',
        templateId: 'narrated-scenes',
        clientId: Bc.id,
        title: `${m.name} 시험`,
        values: { brand: 'x', accent: '#205b4a' },
        groups: { beats: beats.slice(0, 2) },
      },
    }),
    target: 'B 고객사에 영상 문서 만들기',
    noSelf: '자기 고객사에 만드는 정상 동작',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: { action: 'claim-request', clientId: Bc.id, requestId: fakeItem, requestVersion: 1 },
    }),
    target: 'B 고객사 제작 요청 받기',
    noSelf: '제작 요청 없음(AI 기획이 필요)',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/video-editor',
      body: { action: 'submit-request', confirm: true, id: docId },
    }),
    target: 'B 영상 문서의 제작 요청 결과 제출',
    noSelf: '인계 문서 아님',
    note: 'A는 B 문서 id를 쓰므로 소유권 확인 순서를 본다',
  });
  // --- 영상 원본·음악 ---
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/video-sources' }),
    target: '영상 원본 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/video-audio' }),
    target: '배경음악 목록',
    list: true,
  });
  const sid = Bsource?.id ?? randomUUID(),
    aid = Baudio?.id ?? randomUUID();
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/video-sources/${sid}` }),
    target: 'B 영상 원본 상세',
  });
  await attempt({
    method: 'POST',
    mk: () => ({
      path: `/video-sources/${sid}/srt`,
      raw: Buffer.from(`1\n00:00:00,000 --> 00:00:01,000\nA가 덮어씀\n\n`),
      ct: 'text/plain',
    }),
    target: 'B 영상 원본 자막 덮어쓰기',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: () => ({
      path: `/video-sources/${sid}/chunk?offset=0`,
      raw: Buffer.from('AAAA'),
      ct: 'application/octet-stream',
    }),
    target: 'B 영상 원본에 조각 붙이기',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: () => ({ path: `/video-sources/${sid}/complete`, body: {} }),
    target: 'B 영상 원본 업로드 완료 처리',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'DELETE',
    mk: () => ({ path: `/video-sources/${sid}` }),
    target: 'B 영상 원본 삭제',
    noSelf: '파괴적',
  });
  await attempt({
    method: 'DELETE',
    mk: () => ({ path: `/video-audio/${aid}` }),
    target: 'B 배경음악 삭제',
    noSelf: '파괴적',
  });
  // --- 라이브러리 ---
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/library?clientId=${Bc.id}` }),
    target: 'B 고객사 라이브러리(템플릿·로고·CTA)',
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/library' }),
    target: '개인 라이브러리(B의 개인 CTA가 안 보여야 함)',
    list: true,
  });
  const tid = Btpl?.id ?? randomUUID();
  const L = (action: string, extra: any, target: string, noSelf?: string) =>
    attempt({
      method: 'POST',
      mk: () => ({ path: '/library', body: { clientId: Bc.id, action, ...extra } }),
      target,
      noSelf,
    });
  await L(
    'update-template',
    { id: tid, version: 1, name: 'A가 이름 바꿈' },
    'B 템플릿 수정',
    'B 상태가 바뀜'
  );
  await L('favorite', { id: tid, favorite: true }, 'B 템플릿 즐겨찾기', 'B 상태가 바뀜');
  await L(
    'apply-template',
    { templateId: tid, draft: draftOf(Bc.id, 'A의 카드에 B 템플릿 적용') },
    'B 템플릿을 카드에 적용'
  );
  await L(
    'save-template',
    { projectId: Bp.id, name: 'A가 B 카드를 템플릿으로 저장' },
    'B 프로젝트를 템플릿으로 저장',
    '자기 고객사의 정상 동작'
  );
  await L(
    'add-cta',
    { text: 'A가 B 고객사에 CTA 추가' },
    'B 고객사에 CTA 추가',
    '자기 고객사의 정상 동작'
  );
  await L('use-cta', { id: Bcta?.id ?? randomUUID() }, 'B CTA 사용 처리', 'B 상태가 바뀜');
  await L('delete-cta', { id: Bcta?.id ?? randomUUID() }, 'B CTA 삭제', '파괴적');
  await L(
    'set-default-logo',
    { id: Blogo?.id ?? randomUUID() },
    'B 로고를 기본으로',
    'B 상태가 바뀜'
  );
  await L('delete-logo', { id: Blogo?.id ?? randomUUID() }, 'B 로고 삭제', '파괴적');
  await L('delete-template', { id: tid }, 'B 템플릿 삭제', '파괴적');
  await attempt({
    method: 'POST',
    mk: () => ({ path: '/library', body: { action: 'delete-cta', id: BpCta?.id ?? randomUUID() } }),
    target: 'B 개인 CTA 삭제(고객사 없이)',
    noSelf: '파괴적',
  });
  // --- 팀 ---
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/team' }),
    target: '팀 목록(B의 초대가 안 보여야 함)',
    list: true,
  });
  const mid = Bmember?.id ?? randomUUID();
  await attempt({
    method: 'POST',
    mk: () => ({
      path: '/team',
      body: {
        action: 'update',
        id: mid,
        version: Bmember?.version ?? 1,
        role: 'editor',
        clientIds: [],
        brands: [],
      },
    }),
    target: 'B의 팀 초대 권한 바꾸기',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: () => ({
      path: '/team',
      body: { action: 'remove', id: mid, version: Bmember?.version ?? 1 },
    }),
    target: 'B의 팀 초대 취소',
    noSelf: '파괴적',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/team',
      body: { action: 'invite', email: C.email, role: 'editor', brands: [], clientIds: [Bc.id] },
    }),
    target: 'A가 B 고객사 권한을 C에게 부여',
    noSelf: 'B는 이미 초대함',
  });
  // --- 복구 ---
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/recovery?actorId=${m.id}` }),
    target: '복구함 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: m => ({ path: `/recovery?actorId=${m.id}&id=${recId}` }),
    target: 'B 복구 초안 상세',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/recovery',
      body: {
        actorId: m.id,
        action: 'put',
        id: recId,
        version: 1,
        payload: { kind: 'cards', draft: draftOf(undefined, `${m.name}가 덮어씀`), source: null },
      },
    }),
    target: 'B 복구 초안 덮어쓰기',
    noSelf: 'B 상태가 바뀜',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/recovery',
      body: { actorId: m.id, action: 'clear', id: recId, version: 1 },
    }),
    target: 'B 복구 초안 버리기',
    noSelf: '파괴적',
  });
  // --- 검토 ---
  await attempt({
    method: 'GET',
    mk: () => ({ path: '/reviews' }),
    target: '검토 목록',
    list: true,
  });
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/reviews?id=${Brev?.id ?? randomUUID()}` }),
    target: 'B 검토 요청 상세(카드 스냅샷)',
    noSelf: undefined,
  });
  await attempt({
    method: 'POST',
    mk: () => ({
      path: '/reviews',
      body: {
        action: 'decide',
        id: Brev?.id ?? randomUUID(),
        status: 'approved',
        comment: 'A가 승인',
      },
    }),
    target: 'B 검토 요청 승인',
    noSelf: 'B는 검토자가 아님',
  });
  await attempt({
    method: 'POST',
    mk: () => ({ path: '/reviews', body: { action: 'cancel', id: Brev?.id ?? randomUUID() } }),
    target: 'B 검토 요청 취소(소유자만)',
    noSelf: '파괴적',
  });
  await attempt({
    method: 'POST',
    mk: m => ({
      path: '/reviews',
      body: {
        action: 'request',
        projectId: Bun?.id ?? randomUUID(),
        version: Bun?.version ?? 1,
        email: C.email,
      },
    }),
    target: 'B 프로젝트 검토 요청 만들기',
    noSelf: '이미 요청함',
  });
  // --- 저장 영상(범위 밖 확인) ---
  await attempt({
    method: 'GET',
    mk: () => ({ path: `/video/${randomUUID()}?format=info` }),
    target: '저장 영상(video/[id])',
    noSelf: '저장 영상은 AI 영상 생성이 필요해 만들 수 없음',
  });
  // --- 고객사 범위를 받는 나머지 읽기 ---
  for (const r of [
    'strategy',
    'campaign',
    'client-skills',
    'executions',
    'weekly',
    'production-requests',
    'production-claims',
    'production-results',
    'client-accounts',
    'home',
  ])
    await attempt({
      method: 'GET',
      mk: m => ({ path: `/${r}?${Bq(m)}` }),
      target: `B 고객사 ${r}`,
    });
  // --- 비로그인 대조 ---
  for (const p of [`/projects/${Bp.id}`, `/clients?id=${Bc.id}`, `/video-editor?id=${docId}`]) {
    const r = await call(null, 'GET', p);
    const leak = hasMarker(r, ownFiles);
    rows.push({
      no: ++seq,
      method: 'GET',
      path: show(p),
      target: '비로그인 대조',
      self: '—',
      a: String(r.status) + '(쿠키 없음)',
      verdict: leak
        ? '유출'
        : r.status === 401 || r.status === 404 || r.status === 403
          ? '막힘'
          : '막힘(다른 코드)',
      note: '',
    });
  }

  // ================= 시험 후 B 상태 확인 =================
  const post: string[] = [];
  const chk = (ok: boolean, what: string) => {
    post.push(`- ${ok ? '변하지 않음' : '변함(문제)'}: ${what}`);
    if (!ok)
      rows.push({
        no: ++seq,
        method: '사후',
        path: what,
        target: 'B 자원 보존',
        self: '—',
        a: '—',
        verdict: '유출',
        note: 'A의 요청 뒤 B 자원이 바뀜',
      });
  };
  const cc = await call(B, 'GET', `/clients?id=${Bc.id}&actorId=${B.id}`);
  chk(
    cc.status === 200 &&
      cc.json.client.version === 2 &&
      !cc.text.includes(`${A.name}가 덮어씀`) &&
      !cc.text.includes('A대행사'),
    'B 고객사 버전 v2(B 자신의 수정만 반영)·A 이름 없음'
  );
  const pp = await call(B, 'GET', `/projects/${Bp.id}`);
  chk(
    pp.status === 200 &&
      pp.json.project.version === curVer + 1 &&
      !pp.text.includes(`${A.name} 수정 시도`) &&
      !pp.text.includes('A계정'),
    'B 프로젝트 버전(B 자신의 수정만 반영)·A 문구 없음'
  );
  const pl = await call(B, 'GET', '/projects');
  chk(
    pl.status === 200 && pl.json.projects.every((p: any) => !JSON.stringify(p).includes('A대행사')),
    'B 프로젝트 목록에 A 자원 없음(B 고객사에 새로 생긴 항목은 아래 별도 확인)'
  );
  const dd = Bdoc ? await call(B, 'GET', `/video-editor?id=${docId}`) : null;
  if (dd)
    chk(
      dd.status === 200 &&
        dd.json.doc.meta.title === `${M} 영상 문서` &&
        dd.json.doc.meta.version === ver &&
        dd.json.doc.renders.length === 1,
      'B 영상 문서 제목·버전·렌더 수'
    );
  const au = await call(B, 'GET', '/video-audio');
  if (Baudio)
    chk(
      au.json.audio.some((x: any) => x.id === Baudio.id),
      'B 배경음악 남아 있음'
    );
  const so = await call(B, 'GET', '/video-sources');
  if (Bsource)
    chk(
      so.json.sources.some((x: any) => x.id === Bsource.id),
      'B 영상 원본 남아 있음'
    );
  const li = await call(B, 'GET', `/library?clientId=${Bc.id}`);
  chk(
    li.status === 200 &&
      (!Btpl || li.json.templates.some((t: any) => t.id === Btpl.id && t.name === `${M} 템플릿`)) &&
      (!Bcta || li.json.ctas.some((t: any) => t.id === Bcta.id)) &&
      (!Blogo || li.json.logos.some((t: any) => t.id === Blogo.id)),
    'B 라이브러리 템플릿·CTA·로고'
  );
  const lp = await call(B, 'GET', '/library');
  chk(!BpCta || lp.json.ctas.some((t: any) => t.id === BpCta.id), 'B 개인 CTA 남아 있음');
  const rc = await call(B, 'GET', `/recovery?actorId=${B.id}&id=${recId}`);
  if (recR.status === 200)
    chk(
      rc.status === 200 && rc.json.draft.version === 1 && !rc.text.includes('A계정'),
      'B 복구 초안 버전·내용'
    );
  const rv = Brev ? await call(B, 'GET', `/reviews?id=${Brev.id}`) : null;
  if (rv)
    chk(
      rv.status === 200 &&
        rv.json.review.status === 'pending' &&
        rv.json.review.effectiveStatus !== 'cancelled',
      'B 검토 요청 상태(대기)'
    );
  const tm = await call(B, 'GET', '/team');
  if (Bmember)
    chk(
      tm.json.members.some(
        (x: any) =>
          x.id === Bmember.id && x.role === 'editor' && (x.clientIds ?? []).includes(Bc.id)
      ),
      'B 팀 초대 권한 그대로'
    );
  // C가 A의 부여 시도로 B 고객사에 접근하게 되었는지
  const cAcc = await call(C, 'GET', `/clients?id=${Bc.id}&actorId=${C.id}`);
  chk(
    cAcc.status === 404 || cAcc.status === 403,
    'C(B의 초대 미수락, A가 부여 시도)는 B 고객사를 열 수 없음'
  );
  // B 고객사에 A가 만든 항목이 생겼는지
  const bProjects = (await call(B, 'GET', '/projects')).json?.projects ?? [];
  chk(
    !bProjects.some((p: any) => /A계정/.test(JSON.stringify(p))),
    'B 프로젝트 목록에 A가 넣은 항목 없음'
  );
  const bDocs = (await call(B, 'GET', '/video-editor')).json?.docs ?? [];
  chk(
    !bDocs.some((d: any) => JSON.stringify(d).includes('A계정')),
    'B 영상 문서 목록에 A가 넣은 항목 없음'
  );
  const bPrep = await call(B, 'GET', `/preparation?actorId=${B.id}&clientId=${Bc.id}`);
  chk(bPrep.status === 200 && !bPrep.text.includes('A계정'), 'B 준비 자료에 A가 넣은 항목 없음');
  // A 자신의 목록에 B 표식이 없는지
  for (const p of [
    '/clients?actorId=' + A.id,
    '/brands',
    '/projects',
    '/video-editor',
    '/video-sources',
    '/video-audio',
    '/library',
    '/team',
    '/reviews',
    '/recovery?actorId=' + A.id,
  ]) {
    const r = await call(A, 'GET', p);
    chk(
      r.status === 200 && !hasMarker(r) && !secretIds.some(i => r.text.includes(i)),
      `A 자신의 ${p.split('?')[0]} 응답에 B 표식·id 없음`
    );
  }

  // ================= 출력 =================
  // 삭제 시험은 A 시도 → B 존재 확인 → B 자신 삭제 순서로 한다(B 자신이 같은 요청으로 지울 수 있어야 비교가 된다).
  await deleteChecks();
  report(skipped, post);

  async function deleteChecks() {
    // A가 먼저 지우려 하고(막혀야 함), 그 뒤 B 자신은 같은 요청으로 지울 수 있어야 한다.
    const t = (await call(B, 'POST', '/projects', draftOf(Bc.id, '삭제 시험2'))).json?.project;
    if (!t) return;
    names[t.id] = 'B삭제시험프로젝트';
    secretIds.push(t.id);
    const ra = await call(A, 'DELETE', `/projects/${t.id}`, { version: t.version });
    const still = await call(B, 'GET', `/projects/${t.id}`);
    const rb = await call(B, 'DELETE', `/projects/${t.id}`, { version: t.version });
    const blocked = (ra.status === 403 || ra.status === 404) && still.status === 200;
    rows.push({
      no: ++seq,
      method: 'DELETE',
      path: show(`/projects/${t.id}`),
      target: 'B 프로젝트 삭제',
      self: `${rb.status}(A 시도 뒤 삭제)`,
      a: String(ra.status),
      verdict: hasMarker(ra) ? '유출' : blocked ? '막힘' : '막히지 않음',
      note: `A 시도 뒤 B가 같은 프로젝트를 다시 읽음: ${still.status}`,
    });
  }
}

function report(skipped: string[], post: string[]) {
  const count = (v: Verdict) => rows.filter(r => r.verdict === v).length;
  const blocked = count('막힘') + count('막힘(다른 코드)') + count('막힘(빈 목록)');
  const out: string[] = [];
  out.push(
    `## 결과 요약 (표식 ${M})`,
    '',
    `- 시도한 요청: ${rows.length}건`,
    `- 막힘: ${blocked}건 (403/404 ${count('막힘')}, 빈 목록 ${count('막힘(빈 목록)')}, 다른 코드 ${count('막힘(다른 코드)')})`,
    `- 범위 밖(이 서버 모드에서 라우트가 닫힘): ${count('범위 밖')}건`,
    `- 유출: ${count('유출')}건`,
    `- 시간 초과(A 요청 30초 초과): ${count('시간 초과')}건`,
    `- 막히지 않음: ${count('막히지 않음')}건`,
    ''
  );
  out.push(
    '| # | 메서드 | 경로 | 대상 자원 | B 자신 | A | 판정 | 비고 |',
    '|---|---|---|---|---|---|---|---|'
  );
  for (const r of rows)
    out.push(
      `| ${r.no} | ${r.method} | \`${r.path.replace(/\|/g, '\\|')}\` | ${r.target} | ${r.self} | ${r.a} | ${r.verdict} | ${r.note.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`
    );
  out.push(
    '',
    '## 시험 후 B 자원 확인',
    '',
    ...post,
    '',
    '## 만들지 못한 자원',
    '',
    ...(skipped.length ? skipped.map(s => `- ${s}`) : ['- 없음'])
  );
  console.log(out.join('\n'));
  process.exit(count('유출') + count('막히지 않음') + count('시간 초과') ? 1 : 0);
}

main().catch(e => {
  console.error('시험 실패:', e instanceof Error ? e.message : e);
  process.exit(2);
});
