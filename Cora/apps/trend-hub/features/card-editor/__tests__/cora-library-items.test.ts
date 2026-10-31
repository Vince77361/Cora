// 결과 한 목록: 카드뉴스와 영상을 고친 시각 순으로, 종류·고객사 필터, 상태 필터는 카드에만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  libraryItems,
  videoStatus,
  type CardSummary,
  type VideoSummary,
} from '@/features/card-editor/utils/library-items';

const card = (
  id: string,
  updatedAt: string,
  clientId?: string,
  workStatus = 'draft'
): CardSummary => ({
  id,
  title: id,
  updatedAt,
  clientId,
  version: 1,
  brand: 'b',
  count: 2,
  workStatus,
});
const video = (
  id: string,
  updatedAt: string,
  clientId: string | null,
  final: VideoSummary['final'] = null
): VideoSummary => ({
  id,
  title: id,
  updatedAt,
  clientId,
  version: 2,
  scenes: 3,
  seconds: 12,
  final,
});
const cards = [
    card('c1', '2026-10-20T01:00:00Z', 'A'),
    card('c2', '2026-10-20T03:00:00Z', undefined, 'ready'),
  ],
  videos = [video('v1', '2026-10-20T02:00:00Z', 'A'), video('v2', '2026-10-20T04:00:00Z', null)];
test('전체는 고친 시각 순으로 섞인다', () => {
  assert.deepEqual(
    libraryItems(cards, videos, { kind: 'all', client: '', status: '' }).map(
      x => x.kind + ':' + x.id
    ),
    ['video:v2', 'card:c2', 'video:v1', 'card:c1']
  );
});
test('종류·고객사·상태 필터', () => {
  assert.deepEqual(
    libraryItems(cards, videos, { kind: 'video', client: '', status: '' }).map(x => x.id),
    ['v2', 'v1']
  );
  assert.deepEqual(
    libraryItems(cards, videos, { kind: 'all', client: 'A', status: '' }).map(x => x.id),
    ['v1', 'c1']
  );
  assert.deepEqual(
    libraryItems(cards, videos, { kind: 'all', client: 'unassigned', status: '' }).map(x => x.id),
    ['v2', 'c2']
  );
  assert.deepEqual(
    libraryItems(cards, videos, { kind: 'all', client: '', status: 'ready' }).map(x => x.id),
    ['c2']
  );
});
test('영상 상태 문장', () => {
  assert.equal(videoStatus(video('x', '', null)), 'MP4 아직 없음');
  assert.equal(
    videoStatus(video('x', '', null, { id: 'r', version: 2, createdAt: '', stale: false })),
    'MP4 완성'
  );
  assert.equal(
    videoStatus(video('x', '', null, { id: 'r', version: 1, createdAt: '', stale: true })),
    'MP4는 v1 · 저장본 v2로 다시 만들기 필요'
  );
});
