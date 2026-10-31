import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, sampleBrief, ideasFor, type Layer } from '@/features/card-editor/utils/model';
import { preparationModules } from '@/features/planning/services/preparation-service';
import { resultLibrary } from '@/features/library/services/result-library';
// RF051: result search covers the stored card wording only (headline, body, scene subtitle, text-element text),
// as the notice says, not the card JSON (keys, card/element ids, photo data, colours).
const photo =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@card-search.test', 'synthetic-password');
  const input = {
      name: '합성 검색실',
      audience: '실무자',
      goal: '질문',
      voice: '담백',
      visualRules: '여백',
      pillars: '출처',
      avoid: '성과 보장',
      accent: '#205b4a',
    },
    client = s.clients.save(owner.id, input),
    second = s.clients.save(owner.id, { ...input, name: '다른 고객사' });
  const p = preparationModules(s).p;
  const text: Layer = {
    id: 'layer-note',
    type: 'text',
    x: 10,
    y: 10,
    w: 200,
    h: 40,
    z: 1,
    text: 'Omega 추가 문구',
    fontSize: 24,
    color: '#112233',
    weight: 400,
    align: 'left',
  };
  const hidden: Layer = {
    ...text,
    id: 'layer-hidden',
    z: 2,
    text: 'Kappa 숨김 문구',
    hidden: true,
  };
  const shape: Layer = {
    id: 'layer-box',
    type: 'shape',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    z: 3,
    fill: '#445566',
    radius: 4,
  };
  const project = s.save(owner.id, {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    clientId: client.id,
    idea: '현재 제목',
    caption: '캡션',
    slides: [
      {
        id: 'slide-one',
        headline: 'Gamma 카드',
        body: '본문에 "무료" 표기',
        image: photo,
        layers: [text, hidden, shape],
      },
      { id: 'slide-two', headline: '두 번째', body: '설명', subtitle: 'Sigma 자막' },
    ],
  })!;
  const other = s.save(owner.id, {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    clientId: second.id,
    idea: '다른 고객사 제목',
    caption: '다른 캡션',
    slides: [
      { id: 'x-1', headline: 'Gamma 카드', body: 'Omega 추가 문구' },
      { id: 'x-2', headline: '둘', body: '셋' },
    ],
  })!;
  const run = p.reserve(
    owner.id,
    client.id,
    'fixture',
    'batch',
    { prompt: 'PRIVATE_PROMPT' },
    Date.now()
  );
  p.finish(owner.id, run.id, 'succeeded', '', run.data, Date.now());
  p.addItem(
    owner.id,
    client.id,
    run.id,
    project.id,
    { title: '저장한 제목', reason: '추천 이유', sourceIds: ['fact'] },
    Date.now()
  );
  const run2 = p.reserve(
    owner.id,
    second.id,
    'fixture',
    'batch',
    { prompt: 'PRIVATE_PROMPT' },
    Date.now()
  );
  p.finish(owner.id, run2.id, 'succeeded', '', run2.data, Date.now());
  p.addItem(
    owner.id,
    second.id,
    run2.id,
    other.id,
    { title: '다른 저장 제목', reason: '다른 이유', sourceIds: ['fact'] },
    Date.now()
  );
  const find = (q: string, c = client.id) => resultLibrary(s, owner.id, c, { q }).items.length;
  return { s, owner, client, second, find };
}
test('result search does not match card JSON structure: keys, card/element ids, photo data, colours, element types', () => {
  const f = setup();
  try {
    // None of these strings occur in the stored wording (title, reason, idea, caption, headline, body, subtitle, element text).
    for (const q of [
      'headline',
      '"body"',
      'slide-one',
      'layer-note',
      'base64',
      'data:image',
      'iVBORw0KGgo',
      '#112233',
      '#445566',
      'radius',
      '"type":"text"',
      '{',
      '}',
      ':',
    ])
      assert.equal(f.find(q), 0, q);
  } finally {
    f.s.close();
  }
});
test('result search finds stored card wording: headline, body with ASCII quotes, scene subtitle and text elements', () => {
  const f = setup();
  try {
    // The body stores ASCII double quotes, so a single " is real wording here and must match once.
    for (const q of [
      'gamma',
      '"',
      '"무료"',
      '본문에 "무료" 표기',
      'sigma 자막',
      'omega 추가',
      'Kappa 숨김',
    ])
      assert.equal(f.find(q), 1, q);
    // Same wording stored under the other client stays in that client only.
    assert.equal(f.find('omega 추가', f.second.id), 1);
    assert.equal(f.find('sigma', f.second.id), 0);
  } finally {
    f.s.close();
  }
});
