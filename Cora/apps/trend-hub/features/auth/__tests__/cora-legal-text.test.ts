// 이용약관·개인정보처리방침 초안(유비 11/1판): 조항이 코드가 실제로 쓰는 외부 서비스·보관 기간과 맞는지,
// 코드에 없는 처리(결제, 매칭 등)를 하는 것처럼 적지 않는지, 화면이 목록·표를 그리는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegalPage } from '@/features/auth/components/legal-page';
import { TERMS, PRIVACY, legalMarkdown, type LegalDoc } from '@/features/auth/utils/legal-text';
import { LEGAL_VERSION } from '@/features/auth/services/consent';
import { PUBLIC_MEDIA_TTL } from '@/features/publishing/services/public-media';
import { INVITE_TTL } from '@/features/tracking/services/api';
import { POLL_RULES, DAY, HOUR } from '@/features/tracking/utils/model';
import { releaseDenial } from '@/lib/http/release';

const text = (doc: LegalDoc) => JSON.stringify(doc);
const section = (doc: LegalDoc, heading: string) => {
  const s = doc.sections.find(x => x.heading.includes(heading));
  assert.ok(s, `조항 없음: ${heading}`);
  return s;
};
const processorTable = () => section(PRIVACY, '처리 위탁').table!;
const retentionRow = (label: string) => {
  const row = section(PRIVACY, '보유 기간').table!.rows.find(r => r[0].includes(label));
  assert.ok(row, `보유 기간 표에 없음: ${label}`);
  return row.join(' ');
};

// ── 코드에서 외부로 나가는 주소를 모은다(시험 파일 제외). ──
const ROOTS = ['app', 'features', 'lib'];
function codeFiles(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const p = path.posix.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') codeFiles(p, out);
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}
const FILES = ROOTS.flatMap(r => codeFiles(r));
const source = (f: string) => readFileSync(f, 'utf8');

/** 주소 → 방침 처리 위탁 표에 있어야 할 업체 이름. */
const PROCESSOR_HOSTS: Record<string, string> = {
  'api.deepseek.com': 'DeepSeek',
  'api.openai.com': 'OpenAI',
  'fal.run': 'fal',
  'api.tikhub.io': 'TikHub',
  'graph.instagram.com': 'Meta',
  'api.instagram.com': 'Meta',
  'www.instagram.com': 'Meta',
  'api.resend.com': 'Resend',
};
/** 코드는 있지만 출시 범위에서 실제로 부르지 않는 주소. 이유가 여전히 맞는지 아래에서 확인한다. */
const NOT_WIRED_HOSTS: Record<string, { name: string; stillUnused: () => boolean }> = {
  // YouTube 가져오기: /api/cora/import는 첫 출시 범위 밖이다. 열면 방침 표에 Google을 더한다.
  'www.googleapis.com': {
    name: 'Google',
    stillUnused: () =>
      releaseDenial('/api/cora/import', 'POST', { action: 'youtube' }, 'focused') !== null,
  },
  // Blotato 게시 어댑터: 어떤 경로에도 연결하지 않았다.
  'backend.blotato.com': {
    name: 'Blotato',
    stillUnused: () =>
      FILES.filter(f => !f.endsWith('blotato.ts')).every(f => !/BlotatoAdapter/.test(source(f))),
  },
  // Meta 공식 탐색(graph.facebook.com): 공개 입구로만 내보내고 부르는 곳이 없다.
  'graph.facebook.com': {
    name: 'graph.facebook',
    stillUnused: () =>
      FILES.filter(f => !/discovery\/services\/sources\.ts$|tracking\/server\.ts$/.test(f)).every(
        f => !/\bmetaSource\b/.test(source(f))
      ),
  },
};
/** 처리를 맡기지 않는 주소(화면 링크·문서·XML 이름공간). `.invalid`는 연결되지 않는 자리표시라 늘 뺀다. */
const NOT_PROCESSOR_HOSTS = new Set([
  'schemas.openxmlformats.org',
  'www.youtube.com',
  'resend.com',
  'www.facebook.com',
]);

test('개인정보처리방침: 코드가 정보를 보내는 외부 업체는 모두 처리 위탁·국외 이전 표에 있다', () => {
  const hosts = new Set<string>();
  for (const f of FILES)
    for (const m of source(f).matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)) hosts.add(m[1]);
  const unknown = [...hosts].filter(
    h =>
      !h.endsWith('.invalid') &&
      !(h in PROCESSOR_HOSTS) &&
      !(h in NOT_WIRED_HOSTS) &&
      !NOT_PROCESSOR_HOSTS.has(h)
  );
  assert.deepEqual(
    unknown,
    [],
    '새 외부 주소: 처리를 맡기면 방침 표와 PROCESSOR_HOSTS에, 아니면 NOT_PROCESSOR_HOSTS에 더한다'
  );
  const vendors = processorTable().rows.map(r => r[0]);
  for (const name of new Set(Object.values(PROCESSOR_HOSTS)))
    assert.ok(
      vendors.some(v => v.includes(name)),
      `처리 위탁 표에 ${name}이(가) 없습니다`
    );
});

test('개인정보처리방침: 출시 범위에서 부르지 않는 업체는 표에 적지 않고, 그 이유가 아직 맞다', () => {
  const vendors = processorTable()
    .rows.map(r => r[0])
    .join(' ');
  for (const [host, v] of Object.entries(NOT_WIRED_HOSTS)) {
    assert.ok(v.stillUnused(), `${host}를 이제 부릅니다. 방침 표에 ${v.name}을(를) 더하세요.`);
    assert.ok(!vendors.includes(v.name), `${v.name}은(는) 부르지 않는데 표에 있습니다`);
  }
  // 결제 코드가 없으므로 결제대행사도 적지 않는다.
  assert.ok(!/토스|결제 처리/.test(vendors));
  assert.ok(FILES.every(f => !/api\.tosspayments\.com/.test(source(f))));
});

test('개인정보처리방침: 서버 위치와 오류 알림 웹훅을 적는다', () => {
  const t = text(PRIVACY);
  const blueprint = '../../../render.yaml';
  if (existsSync(blueprint) && /region:\s*singapore/.test(readFileSync(blueprint, 'utf8')))
    assert.ok(t.includes('싱가포르'), 'Render 서버 위치');
  // lib/ops/ops-alerts.ts는 CORA_ALERT_WEBHOOK(Slack·Discord)로 오류를 보낸다.
  assert.match(source('lib/ops/ops-alerts.ts'), /CORA_ALERT_WEBHOOK/);
  assert.ok(processorTable().rows.some(r => r[2].includes('오류 알림')));
});

test('개인정보처리방침: 보관 기간이 코드의 값과 같다', () => {
  assert.ok(retentionRow('공개 이미지').includes(`${PUBLIC_MEDIA_TTL / HOUR}시간`));
  assert.ok(retentionRow('연결 링크').includes(`${INVITE_TTL / DAY}일`));
  assert.ok(
    retentionRow('성과 추적').includes(`${POLL_RULES[POLL_RULES.length - 1].until / DAY}일`)
  );
  const keep = Number(/keep = o\.keep \?\? (\d+)/.exec(source('lib/db/auto-backup.ts'))?.[1]);
  assert.ok(keep > 0, '자동 백업 보관 개수를 찾지 못했습니다');
  assert.ok(retentionRow('자동 백업').includes(`최근 ${keep}개`));
  const cookieDays = Number(
    /maxAge: (\d+) \* 86400/.exec(source('app/api/cora/session/route.ts'))?.[1]
  );
  const sessionDays = Number(
    /Date\.now\(\) \+ (\d+) \* 86400000/.exec(source('lib/db/store.ts'))?.[1]
  );
  assert.equal(cookieDays, sessionDays);
  assert.ok(retentionRow('세션').includes(`${sessionDays}일`));
  assert.ok(text(PRIVACY).includes(`cora_session, ${cookieDays}일`));
});

test('개인정보처리방침: 비회원 크리에이터의 정보·출처·제3자 제공과 14세 기준을 적는다', () => {
  const t = text(PRIVACY);
  for (const must of ['크리에이터', '수집 출처', 'TikHub', '14세', '/data-deletion'])
    assert.ok(t.includes(must), must);
  const given = section(PRIVACY, '제3자 제공')
    .table!.rows.map(r => r[0])
    .join(' ');
  assert.match(given, /연결 링크를 만든 이용자/);
});

test('이용약관: 게시 전 승인, AI 초안 확인, 광고 표시, 지금은 결제 없음, 매칭은 준비 중', () => {
  const t = text(TERMS);
  for (const must of [
    '승인된 판만',
    'AI 초안',
    '광고 표시',
    '뒷광고',
    '결제를 받지 않',
    'Cora Match',
  ])
    assert.ok(t.includes(must), must);
  // 코드에 없는 유료 단위·환불 규칙을 이미 있는 것처럼 적지 않는다.
  assert.ok(!t.includes('크레딧'));
  assert.match(
    section(TERMS, '서비스 내용').items!.join(' '),
    /준비 중인 기능.*아직 서비스에 없습니다/
  );
});

test('정하지 않은 회사 정보는 대괄호 자리로 남긴다', () => {
  assert.ok(text(TERMS).includes('[회사명]'));
  assert.ok(text(TERMS).includes('[대표자]'));
  assert.deepEqual(section(PRIVACY, '보호책임자').items, [
    '성명: [이름]',
    '직책: [직책]',
    '이메일: [이메일]',
    '전화: [전화]',
  ]);
});

test('판이 바뀌어 다시 동의를 받고, 시행일 칸에 초안 날짜를 적는다', () => {
  for (const old of ['2026-10-20-draft', '2026-10-30-draft']) assert.notEqual(LEGAL_VERSION, old);
  const day = LEGAL_VERSION.slice(0, 10);
  assert.ok(TERMS.effective.includes(day) && PRIVACY.effective.includes(day));
});

test('화면: 문단·목록·표를 그리고, 예전 문자열 조항도 그대로 그린다', () => {
  const html = renderToStaticMarkup(
    createElement(LegalPage, {
      title: 't',
      sections: [
        { heading: '옛', body: '한 줄' },
        {
          heading: '새',
          body: ['첫 문단', '둘째 문단'],
          items: ['가', '나'],
          table: { head: ['수탁자', '업무'], rows: [['A', 'B']] },
        },
      ],
    })
  );
  assert.match(html, /<p>한 줄<\/p>/);
  assert.match(html, /<p>첫 문단<\/p><p>둘째 문단<\/p>/);
  assert.match(html, /<li>가<\/li><li>나<\/li>/);
  assert.match(html, /<th[^>]*>수탁자<\/th>/);
  assert.match(html, /<td[^>]*>A<\/td>/);
});

test('검토용 마크다운에 모든 조항 제목이 들어간다', () => {
  for (const doc of [TERMS, PRIVACY]) {
    const md = legalMarkdown(doc);
    for (const s of doc.sections) assert.ok(md.includes(s.heading), s.heading);
    assert.ok(md.startsWith('# ' + doc.title));
  }
});

test('보관 기한 정리 규칙(lib/db/retention.ts)의 날 수가 방침의 보유 기간과 같다', async () => {
  const { RETENTION_DAYS } = await import('@/lib/db/retention');
  const text = JSON.stringify(PRIVACY);
  for (const item of [
    '이용자가 지운 콘텐츠',
    'AI 답변 사본',
    '이전 사본',
    'Instagram 연결(이용자)',
  ])
    assert.ok(text.includes(item), item);
  assert.ok(text.includes(`${RETENTION_DAYS}일 동안 서버에 남아`));
  assert.ok(text.includes(`${RETENTION_DAYS}일이 지나면 지우고, 탈퇴하면 바로 지웁니다`));
  assert.ok(
    !/\[확인 필요: (별도 파기 기한|쓰지 않게 된 값|보관 기한과 탈퇴|전환을 확인한)/.test(text)
  );
});
