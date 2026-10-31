// 로그아웃 한 곳(10/31): 위 메뉴에서 로그아웃하면 열린 화면이 끼어들어 취소하거나(미저장 확인) 끝날 때까지 기다리게(복구함 보관) 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestLogout, onLogout } from '@/lib/navigation/logout-event';

test('듣는 화면이 없으면 바로 진행', async () => {
  assert.equal(await requestLogout(), true);
});

test('한 화면이 취소하면 진행하지 않는다', async () => {
  const off = onLogout(r => r.cancel());
  try {
    assert.equal(await requestLogout(), false);
  } finally {
    off();
  }
  assert.equal(await requestLogout(), true, '해제하면 다시 진행');
});

test('기다릴 일을 모두 끝낸 뒤 진행, 하나라도 실패하면 진행하지 않는다', async () => {
  const done: string[] = [];
  const a = onLogout(r =>
    r.waitFor(
      new Promise(res =>
        setTimeout(() => {
          done.push('a');
          res(null);
        }, 20)
      )
    )
  );
  const b = onLogout(r => r.waitFor(Promise.resolve().then(() => done.push('b'))));
  try {
    assert.equal(await requestLogout(), true);
    assert.deepEqual(done.sort(), ['a', 'b']);
  } finally {
    a();
    b();
  }
  const c = onLogout(r => r.waitFor(Promise.reject(new Error('보관 실패'))));
  try {
    assert.equal(await requestLogout(), false);
  } finally {
    c();
  }
});
