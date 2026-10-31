import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { coraSections, coraSectionLink, coraSectionFor } from '../lib/cora/navigation-model';
import {
  workspaceClientEntry,
  workspaceClientQuery,
  studioEntry,
} from '../lib/cora/workspace-links';

test('every global destination keeps the selected client and strips task and identity parameters', () => {
  const original = randomUUID(),
    selected = randomUUID();
  const query = `?clientId=${original}&planId=${randomUUID()}&projectId=${randomUUID()}&actorId=hidden&token=secret&view=reviews&tab=account`;
  for (const section of coraSections) {
    const link = coraSectionLink(section.id, query, selected),
      q = new URL(link, 'http://localhost').searchParams;
    assert.equal(q.get('clientId'), selected);
    assert.deepEqual(
      [...q.keys()].filter(k => !['clientId', 'view', 'tab'].includes(k)),
      []
    );
  }
});
test('an explicit unavailable client is retained for destination authorization without fallback', () => {
  const first = randomUUID();
  for (const requested of ['', 'bad', randomUUID()]) {
    const q = new URL(coraSectionLink('home', '?clientId=' + requested), 'http://localhost')
      .searchParams;
    assert.equal(q.get('clientId'), requested);
    assert.equal(workspaceClientEntry([{ id: first }], q.toString()).clientId, '');
  }
});
test('new-brand navigation cannot silently reopen the first saved brand', () => {
  const id = randomUUID();
  for (const section of coraSections) {
    const q = new URL(coraSectionLink(section.id, '?clientId=' + id, ''), 'http://localhost')
      .searchParams;
    assert.equal(q.has('clientId'), false);
    assert.equal(q.get('newClient'), '1');
    assert.equal(workspaceClientEntry([{ id }], q.toString()).clientId, '');
  }
  assert.equal(workspaceClientEntry([{ id }], '?clientId=' + id + '&newClient=1').clientId, id);
  assert.equal(
    new URLSearchParams(workspaceClientQuery('?newClient=1&tab=campaign', id)).has('newClient'),
    false
  );
});
test('only explicit new-brand intent is propagated without a selected client', () => {
  assert.equal(
    new URL(coraSectionLink('content', '?newClient=1'), 'http://localhost').searchParams.get(
      'newClient'
    ),
    '1'
  );
  assert.equal(coraSectionLink('content', '?actorId=hidden'), '/prepare');
  const id = randomUUID();
  assert.equal(
    studioEntry(new URL(coraSectionLink('results', '', id), 'http://localhost').search).clientId,
    id
  );
});
test('current section follows internal workflow tabs rather than the old top-level workspaces', () => {
  for (const [path, query, section] of [
    ['/workspace', '', 'home'],
    ['/workspace', '?tab=campaign', 'plan'],
    ['/workspace', '?tab=concept', 'plan'],
    ['/workspace', '?tab=knowledge', 'brand'],
    ['/workspace', '?tab=account', 'brand'],
    ['/workspace', '?tab=executions', 'settings'],
    ['/prepare', '', 'content'],
    ['/studio', '?view=reviews', 'content'],
    ['/studio', '?view=library', 'results'],
    ['/studio', '?view=publications', 'results'],
    ['/studio', '?view=performance', 'results'],
    ['/studio', '?view=settings', 'settings'],
    ['/studio', '?view=connections', 'brand'],
    ['/help', '', 'help'],
  ] as const)
    assert.equal(coraSectionFor(path, query), section);
});
test('만들기의 세 갈래는 고른 브랜드만 넘기고 영상은 템플릿 고르기로 바로 간다', async () => {
  const { contentChoices, noClientHeading } = await import('../lib/cora/navigation-model');
  const id = randomUUID(),
    links = contentChoices(id).map(c => c.href);
  assert.deepEqual(links, [
    `/studio?clientId=${id}`,
    `/video?new=1&clientId=${id}`,
    `/studio?view=weekly&clientId=${id}`,
  ]);
  assert.deepEqual(
    contentChoices('').map(c => c.href),
    ['/studio', '/video?new=1', '/studio?view=weekly']
  );
  assert.equal(contentChoices('x&token=1')[0].href, '/studio');
  assert.notEqual(noClientHeading.overview, noClientHeading.campaign);
  assert.equal(coraSectionFor('/video', '?new=1'), 'content');
});

test('화면 틀: 자동 게시·성과 추적도 Cora 메뉴, 크리에이터 연결은 메뉴 없이, 그 밖은 예전 틀', async () => {
  const { shellFor } = await import('../lib/cora/navigation-model');
  for (const p of [
    '/workspace',
    '/prepare',
    '/studio',
    '/studio/x',
    '/video',
    '/help',
    '/terms',
    '/privacy',
    '/results/autopost',
    '/results/tracking',
  ])
    assert.equal(shellFor(p), 'cora', p);
  assert.equal(shellFor('/creator/connect/abcdefghijklmnopqrstu'), 'bare');
  for (const p of ['/', '/explore', '/settings', '/library'])
    assert.equal(shellFor(p), 'legacy', p);
});
