// 영상 템플릿 스키마 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateVideoTemplate,
  templateSummary,
  photoShortfall,
  fillVideoTemplate,
  type VideoTemplate,
} from '../utils/video-template';
import { STARTER_TEMPLATES } from '../utils/starter-templates';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const byId = (id: string) => clone(STARTER_TEMPLATES.find(t => t.id === id)!);

test('처음 템플릿 네 개는 스키마를 통과한다 (D91, D54)', () => {
  assert.deepEqual(
    STARTER_TEMPLATES.map(t => t.id),
    ['tutorial-carousel', 'quote-carousel', 'photo-slideshow', 'narrated-scenes']
  );
  for (const t of STARTER_TEMPLATES) assert.deepEqual(validateVideoTemplate(clone(t)), t);
});

test('필수 부분이 빠진 템플릿은 거절된다', () => {
  for (const key of [
    'id',
    'name',
    'kind',
    'ratio',
    'fields',
    'repeatGroups',
    'scenes',
    'captionStyle',
    'voice',
    'transition',
  ]) {
    const t = byId('tutorial-carousel') as unknown as Record<string, unknown>;
    delete t[key];
    assert.throws(() => validateVideoTemplate(t), Error, 'missing ' + key);
  }
});

test('유형이나 라벨이 없거나 키가 겹치는 칸은 거절된다', () => {
  const noType = byId('quote-carousel');
  delete (noType.fields[0] as Partial<(typeof noType.fields)[0]>).type;
  assert.throws(() => validateVideoTemplate(noType), /필드/);
  const noLabel = byId('quote-carousel');
  (noLabel.fields[0] as { label: string }).label = '';
  assert.throws(() => validateVideoTemplate(noLabel), /필드/);
  const dup = byId('quote-carousel');
  dup.fields.push(clone(dup.fields[0]));
  assert.throws(() => validateVideoTemplate(dup), /중복/);
});

test('장면은 정의된 칸과 그룹만 가리킬 수 있다', () => {
  const t = byId('tutorial-carousel');
  t.scenes[0].headline = '{{noSuchField}}';
  assert.throws(() => validateVideoTemplate(t), /noSuchField/);
  const g = byId('tutorial-carousel');
  g.scenes[1].repeat = 'noSuchGroup';
  assert.throws(() => validateVideoTemplate(g), /noSuchGroup/);
});

test('음성 길이에 맞춘 장면은 음성 템플릿이 필요하고 반복 제한을 확인한다', () => {
  const t = byId('photo-slideshow');
  t.scenes[0].seconds = 'voice';
  assert.throws(() => validateVideoTemplate(t), /음성/);
  const r = byId('tutorial-carousel');
  r.repeatGroups[0].min = 5;
  r.repeatGroups[0].max = 3;
  assert.throws(() => validateVideoTemplate(r), /반복/);
});

test('템플릿 카드 요약은 기본 반복 횟수 기준으로 초·장면·사진·글 개수를 센다 (D115)', () => {
  const s = templateSummary(byId('photo-slideshow'));
  assert.equal(s.scenes, s.photos + 0, 'one photo per slideshow scene');
  assert(s.seconds > 0 && s.texts > 0);
  const n = templateSummary(byId('narrated-scenes'));
  assert.equal(n.voice, true);
});

test('브랜드 라이브러리보다 사진이 더 필요한 템플릿은 부족한 만큼을 알려 준다', () => {
  const t = byId('photo-slideshow'),
    need = templateSummary(t).photos;
  assert.equal(photoShortfall(t, need), 0);
  assert.equal(photoShortfall(t, need - 2), 2);
});

test('템플릿을 채우면 칸 값과 반복 항목이 자리표시자 없는 장면이 된다', () => {
  const t = byId('tutorial-carousel');
  const scenes = fillVideoTemplate(
    t,
    {
      title: '평일 점심 5분 픽업',
      brand: '샘플카페 하루',
      cta: 'DM으로 예약하세요',
      accent: '#205b4a',
    },
    {
      steps: [
        { heading: '주문', description: 'DM으로 메뉴를 고릅니다' },
        { heading: '픽업', description: '도착 시간에 맞춰 준비합니다' },
      ],
    }
  );
  assert.equal(scenes.length, 4, 'cover + 2 steps + CTA');
  assert.equal(scenes[0].headline, '평일 점심 5분 픽업');
  assert.equal(scenes[1].headline, '주문');
  assert.equal(scenes[2].body, '도착 시간에 맞춰 준비합니다');
  assert(scenes.every(s => !/\{\{/.test(JSON.stringify(s))));
  assert.throws(
    () =>
      fillVideoTemplate(
        t,
        { title: '', brand: 'x', cta: 'y', accent: '#205b4a' },
        { steps: [{ heading: 'a', description: 'b' }] }
      ),
    /title/
  );
  assert.throws(
    () =>
      fillVideoTemplate(t, { title: 'a', brand: 'x', cta: 'y', accent: '#205b4a' }, { steps: [] }),
    /steps/
  );
});

test('템플릿 카드는 사진 수를 세고 자료함보다 많으면 모자란 장수를 적는다 (D115)', async () => {
  const { templateSummary, photoShortfall } = await import('../utils/video-template');
  const { STARTER_TEMPLATES } = await import('../utils/starter-templates');
  const { brandPhotoCount } = await import('../services/editor-service');
  const five =
    STARTER_TEMPLATES.find(t => templateSummary(t).photos === 5) ??
    STARTER_TEMPLATES.reduce((a, b) =>
      templateSummary(b).photos > templateSummary(a).photos ? b : a
    );
  const need = templateSummary(five).photos;
  const docs = [
    { scenes: [{ image: 'p1' }, { image: 'p2' }, {}] },
    { scenes: [{ image: 'p2' }, { image: 'p3' }] },
  ];
  assert.equal(brandPhotoCount(docs), 3);
  assert.equal(photoShortfall(five, 3), Math.max(0, need - 3));
});
