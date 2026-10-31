// 계정 자료를 JSON 대신 입력 칸·시트 붙여 넣기로: 기존 검사(validateSnapshot)를 통과하는 자료가 된다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  snapshotFromForm,
  rowsFromPaste,
  emptyPost,
  type SnapshotForm,
} from '../lib/cora/account-snapshot-form';

const base = (o: Partial<SnapshotForm> = {}): SnapshotForm => ({
  platform: 'instagram',
  handle: '@cafe_haru',
  accountType: 'business',
  source: 'owner_export',
  start: '2026-09-01',
  end: '2026-09-30',
  theme: '카페 신메뉴',
  followers: '1,240',
  posts: [
    {
      ...emptyPost(),
      date: '2026-09-10',
      url: 'https://www.instagram.com/p/ABC123/',
      format: '릴스',
      likes: '120',
      comments: '8',
      views: '3,400',
      saves: '15',
      reach: '2,900',
    },
  ],
  ...o,
});
const now = new Date();
test('입력 칸 → 계정 자료: 숫자의 쉼표, 형식 이름, 한국 날짜, 게시물 id', () => {
  const s = snapshotFromForm(base(), now);
  assert.equal(s.handle, 'cafe_haru');
  assert.equal(s.followers, 1240);
  assert.equal(s.posts[0].format, 'reels');
  assert.equal(s.posts[0].views, 3400);
  assert.equal(s.posts[0].id, 'ABC123');
  assert.equal(s.timezone, 'Asia/Seoul');
});
test('남의 계정 공개 숫자에는 저장·도달을 넣을 수 없고, 숫자 아닌 값은 알려 준다', () => {
  assert.throws(
    () => snapshotFromForm(base({ source: 'public_observation' }), now),
    /저장·도달을 적을 수 없어요/
  );
  assert.throws(() => snapshotFromForm(base({ followers: '많음' }), now), /팔로워은 숫자로/);
  assert.throws(() => snapshotFromForm(base({ theme: '' }), now), /주제 태그/);
});
test('시트에서 복사한 줄(탭)을 게시물 줄로, 제목 줄은 건너뛴다', () => {
  const rows = rowsFromPaste(
    '게시 날짜\t링크\t형식\t좋아요\n2026-09-12\thttps://www.instagram.com/p/X1/\t캐러셀\t50\t3\t900\t1\t\t\t가을\n2026.09.20\thttps://www.instagram.com/p/X2/\treels\t70'
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].format, 'carousel');
  assert.equal(rows[0].topic, '가을');
  const s = snapshotFromForm(base({ posts: rows }), now);
  assert.equal(s.posts.length, 2);
  assert.equal(s.posts[1].likes, 70);
});
