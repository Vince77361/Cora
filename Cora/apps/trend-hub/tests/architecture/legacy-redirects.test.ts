import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyRedirect } from '@/lib/http/redirects';

const CLIENT = '0b8f6f0e-1111-4222-8333-444455556666';

test('옛 홈과 만들기 주소는 결과 보관함으로 간다', () => {
  assert.equal(legacyRedirect('/workspace', ''), '/library');
  assert.equal(legacyRedirect('/studio', '?view=library'), '/library');
  assert.equal(legacyRedirect('/studio', '?view=settings'), '/settings');
});

test('브랜드 선택(clientId)은 이동 뒤에도 남는다', () => {
  assert.equal(
    legacyRedirect('/studio', `?view=library&clientId=${CLIENT}`),
    `/library?clientId=${CLIENT}`
  );
  assert.equal(legacyRedirect('/workspace', `?clientId=${CLIENT}`), `/library?clientId=${CLIENT}`);
});

test('알 수 없는 주소는 건드리지 않는다', () => {
  assert.equal(legacyRedirect('/studio', ''), null);
  assert.equal(legacyRedirect('/studio', '?view=clients'), null);
  assert.equal(legacyRedirect('/studio', `?view=library&projectId=${CLIENT}`), null);
  assert.equal(legacyRedirect('/video', '?new=1'), null);
  assert.equal(legacyRedirect('/results/autopost', ''), null);
  assert.equal(legacyRedirect('/library', ''), null);
});
