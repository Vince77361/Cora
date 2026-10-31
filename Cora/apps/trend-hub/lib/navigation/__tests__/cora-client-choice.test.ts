// 브랜드 문맥 하나로(10/31 impeccable 검토 P1): 화면을 옮겨도 고른 브랜드가 주소(?clientId)로 이어진다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialClient, withClient, clientLink } from '@/lib/navigation/client-choice';

const A = '11111111-1111-4111-8111-111111111111',
  B = '22222222-2222-4222-8222-222222222222';
const list = [{ id: A }, { id: B }];

test('주소에 있는 브랜드가 목록에 있으면 그 브랜드로 시작', () => {
  assert.equal(initialClient(list, '?clientId=' + B), B);
});

test('주소에 없거나 모르는 브랜드면 첫 브랜드, 목록이 비면 빈 값', () => {
  assert.equal(initialClient(list, ''), A);
  assert.equal(initialClient(list, '?clientId=33333333-3333-4333-8333-333333333333'), A);
  assert.equal(initialClient([], '?clientId=' + A), '');
});

test('브랜드를 바꾸면 다른 값은 두고 clientId만 바꾼다', () => {
  assert.equal(withClient('?tab=x&clientId=' + A, B), '?tab=x&clientId=' + B);
  assert.equal(withClient('?tab=x&clientId=' + A, ''), '?tab=x');
  assert.equal(withClient('', ''), '');
});

test('다른 화면으로 가는 링크에 올바른 브랜드만 붙인다', () => {
  assert.equal(clientLink('/results/autopost', A), '/results/autopost?clientId=' + A);
  assert.equal(clientLink('/results/autopost', ''), '/results/autopost');
  assert.equal(clientLink('/results/autopost', 'x"><script>'), '/results/autopost');
});
