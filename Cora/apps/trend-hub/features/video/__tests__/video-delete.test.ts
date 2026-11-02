// 11/2 사용자: 결과물(영상)을 지울 수 있게. 지우면 바로 목록·열기에서 빠지고, 30일 뒤 렌더 파일까지 실제로 지운다(개인정보처리방침 보유 기간).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { VideoEditorStore } from '../services/editor-store';
import { runRetention, RETENTION_DAYS } from '@/lib/db/retention';
import { releaseDenial } from '@/lib/http/release';
import type { VideoDoc } from '../utils/scene-doc';

const doc: VideoDoc = {
  ratio: '9:16',
  font: 'pretendard',
  brand: '',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  scenes: [0, 1].map(i => ({
    id: 's' + i,
    headline: '',
    body: '',
    captions: [{ start: 0, end: 2, text: '자막' }],
    narration: '',
    motion: 'none' as const,
    seconds: 2,
  })),
};

test('영상을 지우면 열기·목록에서 바로 빠지고, 남의 영상은 지울 수 없다', () => {
  const m = new VideoEditorStore(new DatabaseSync(':memory:'));
  const a = m.create('u1', null, '가을 니트', 'narrated-scenes', doc).id,
    b = m.create('u1', null, '남길 영상', 'narrated-scenes', doc).id;
  assert.throws(() => m.remove('u2', a), /찾을 수 없/);
  m.remove('u1', a);
  assert.equal(m.get('u1', a), null);
  assert.deepEqual(
    m.list('u1').map(x => x.id),
    [b]
  );
  assert.throws(() => m.remove('u1', a), /찾을 수 없/);
});

test('지운 지 30일이 지난 영상은 기록과 렌더 파일을 실제로 지운다(30일 안은 남긴다)', () => {
  const db = new DatabaseSync(':memory:'),
    m = new VideoEditorStore(db),
    dataDir = mkdtempSync(path.join(tmpdir(), 'cora-video-delete-'));
  try {
    const mk = (title: string) => {
      const id = m.create('u1', null, title, 'narrated-scenes', doc).id,
        dir = path.join(dataDir, 'video-renders', id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'video.mp4'), 'x');
      m.addRender('u1', id, { version: 1, kind: 'final', seconds: 4, dir, bytes: 1 });
      return { id, dir };
    };
    const old = mk('오래 전에 지운 영상'),
      recent = mk('어제 지운 영상'),
      kept = mk('지우지 않은 영상');
    m.remove('u1', old.id);
    m.remove('u1', recent.id);
    const now = Date.now();
    db.prepare('UPDATE cora_video_docs SET deleted_at=? WHERE id=?').run(
      new Date(now - (RETENTION_DAYS + 1) * 86400_000).toISOString(),
      old.id
    );
    const out = runRetention(db, { now, dataDir });
    assert.equal(out.videos, 1);
    assert.equal(existsSync(old.dir), false);
    assert.equal(existsSync(recent.dir), true);
    assert.equal(existsSync(kept.dir), true);
    const ids = (db.prepare('SELECT id FROM cora_video_docs').all() as { id: string }[]).map(
      r => r.id
    );
    assert.deepEqual(ids.sort(), [recent.id, kept.id].sort());
    assert.equal(
      (
        db.prepare('SELECT count(*) n FROM cora_video_doc_renders WHERE doc_id=?').get(old.id) as {
          n: number;
        }
      ).n,
      0
    );
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('렌더 폴더가 데이터 폴더 밖을 가리키면 지우지 않는다', () => {
  const db = new DatabaseSync(':memory:'),
    m = new VideoEditorStore(db),
    dataDir = mkdtempSync(path.join(tmpdir(), 'cora-video-delete-data-')),
    outside = mkdtempSync(path.join(tmpdir(), 'cora-video-delete-outside-'));
  try {
    const id = m.create('u1', null, '밖', 'narrated-scenes', doc).id;
    m.addRender('u1', id, { version: 1, kind: 'final', seconds: 4, dir: outside, bytes: 1 });
    m.remove('u1', id);
    db.prepare('UPDATE cora_video_docs SET deleted_at=? WHERE id=?').run(
      '2000-01-01T00:00:00.000Z',
      id
    );
    runRetention(db, { now: Date.now(), dataDir });
    assert.equal(existsSync(outside), true);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('영상 삭제 요청은 출시 모드에서도 허용된다', () => {
  assert.equal(
    releaseDenial('/api/cora/video-editor', 'POST', { action: 'delete' }, 'focused'),
    null
  );
});
