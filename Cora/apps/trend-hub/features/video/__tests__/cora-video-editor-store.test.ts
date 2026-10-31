// 영상 문서 저장소(버전·렌더 기록) 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { VideoEditorStore, docFromTemplate } from '../services/editor-store';
import { VersionConflict } from '@/features/video/services/db';
import { STARTER_TEMPLATES } from '../utils/starter-templates';
import { validateVideoDoc } from '../utils/scene-doc';

const tpl = (id: string) => STARTER_TEMPLATES.find(t => t.id === id)!;
const make = () => new VideoEditorStore(new DatabaseSync(':memory:'));
const narrated = () =>
  docFromTemplate(
    tpl('narrated-scenes'),
    { brand: '샘플카페 하루' },
    {
      beats: [
        { narration: '평일 점심은 짧죠. 5분이면 받아 가요.', headline: '5분 픽업' },
        { narration: '라떼는 4,500원입니다.' },
      ],
    }
  );

test('템플릿은 올바른 영상 문서가 되고, 음성 장면은 예상 길이와 글에서 만든 자막을 갖는다', () => {
  const d = narrated();
  assert.deepEqual(validateVideoDoc(d), d);
  assert.equal(d.ratio, '9:16');
  assert.equal(d.captionStyle, 'brand-box');
  assert.equal(d.accent, '#205b4a');
  assert.equal(d.scenes[0].headline, '5분 픽업');
  assert.equal(d.scenes[1].background, '#205b4a', 'no photo → brand card');
  assert.equal(d.scenes[0].captions.length, 2);
  assert(d.scenes[0].seconds >= 1);
  const card = docFromTemplate(
    tpl('tutorial-carousel'),
    { title: '평일 점심', brand: '샘플카페 하루', cta: 'DM 주세요' },
    { steps: [{ heading: '주문', description: 'DM으로 메뉴를 고릅니다' }] }
  );
  assert.equal(card.scenes.length, 3);
  assert.equal(card.ratio, '4:5');
  assert.equal(card.transition, 'crossfade');
  assert.equal(card.look, 'magazine');
  assert.equal(card.scenes[0].tag, 'HOW TO | 따라 하기');
});

test('저장할 때마다 새 버전이 생기고 이전 버전은 그대로 남는다 (D57)', () => {
  const s = make(),
    { id, version } = s.create('u1', null, '평일 점심 영상', 'narrated-scenes', narrated());
  assert.equal(version, 1);
  const changed = structuredClone(narrated());
  changed.scenes[0].headline = '3분 픽업';
  assert.equal(s.save('u1', id, 1, changed, '편집').version, 2);
  const third = structuredClone(changed);
  third.scenes[1].headline = '라떼';
  assert.equal(s.save('u1', id, 2, third, 'AI 다시 쓰기').version, 3);
  assert.deepEqual(
    s.versions('u1', id).map(v => [v.version, v.note]),
    [
      [3, 'AI 다시 쓰기'],
      [2, '편집'],
      [1, '템플릿으로 만듦'],
    ]
  );
  assert.equal(
    JSON.stringify(s.version('u1', id, 1)),
    JSON.stringify(narrated()),
    'v1 is byte-for-byte the original'
  );
  assert.throws(() => s.save('u1', id, 2, third, '편집'), VersionConflict);
});

test('이전 버전을 복원하면 그와 같은 새 버전이 추가된다 (D60)', () => {
  const s = make(),
    { id } = s.create('u1', null, '영상', 'narrated-scenes', narrated());
  const changed = structuredClone(narrated());
  changed.scenes[0].headline = '바뀜';
  s.save('u1', id, 1, changed, '편집');
  const r = s.restore('u1', id, 1, 2);
  assert.equal(r.version, 3);
  assert.deepEqual(s.get('u1', id)!.doc, narrated());
  assert.equal(s.versions('u1', id)[0].note, 'v1로 되돌림');
});

test('문서와 렌더는 주인에게만 보인다', () => {
  const s = make(),
    { id } = s.create('u1', null, '영상', 'narrated-scenes', narrated());
  assert.equal(s.get('u2', id), null);
  assert.deepEqual(s.list('u2'), []);
  assert.throws(() => s.save('u2', id, 1, narrated(), '편집'), /찾을 수 없/);
  s.addRender('u1', id, { version: 1, kind: 'preview', seconds: 6.2, dir: '/tmp/x', bytes: 100 });
  assert.equal(s.renders('u1', id).length, 1);
  assert.deepEqual(s.renders('u2', id), []);
});

test('렌더 기록은 형식·버전·시각을 남겨 오래된 파일을 알아볼 수 있다 (D70, D73)', () => {
  const s = make(),
    { id } = s.create('u1', null, '영상', 'narrated-scenes', narrated());
  s.addRender('u1', id, { version: 1, kind: 'final', seconds: 8, dir: '/tmp/a', bytes: 2048 });
  const changed = structuredClone(narrated());
  changed.scenes[0].headline = '바뀜';
  s.save('u1', id, 1, changed, '편집');
  const [r] = s.renders('u1', id);
  assert.equal(r.version, 1);
  assert.equal(r.kind, 'final');
  assert.equal(r.stale, true, 'file v1, document v2');
});

test('인계 열이 생기기 전의 문서 테이블은 그 자리에서 올려 쓴다', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE cora_video_docs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT,title TEXT NOT NULL,template_id TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL)'
  );
  const s = new VideoEditorStore(db),
    { id } = s.create('u1', null, '영상', 'narrated-scenes', narrated());
  assert.equal(s.get('u1', id)!.meta.title, '영상');
  new VideoEditorStore(db);
});
