import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { defaults } from '@/features/planning/services/preparation-model';
import {
  preparationAction,
  preparationState,
  prepareBatch,
} from '@/features/planning/services/preparation-service';
test('different labels or punctuation cannot disguise a copied batch; failure is atomic with no retry', async () => {
  const s = new CoraStore(':memory:');
  try {
    const owner = s.signup('duplicate@synthetic.test', 'synthetic-password'),
      c = s.clients.save(owner.id, { name: '합성 독서', accent: '#205b4a' });
    preparationAction(s, owner.id, {
      action: 'settings',
      clientId: c.id,
      version: 0,
      settings: {
        ...defaults,
        material: '제공 자료로만 서로 다른 읽기 질문을 만들고 소개합니다.',
        count: 2,
        slideCount: 2,
        dailyCallLimit: 5,
      },
    });
    const a = {
      title: '질문 한 가지',
      reason: '합성 원문',
      sourceIds: ['brief'],
      slides: [
        { headline: '누구를 위한 모임인가', body: '실무 독자를 위한 읽기 모임입니다.' },
        { headline: '참여 방법', body: '독서 자료를 함께 나눕니다.' },
      ],
      caption: '합성 안내',
    };
    let calls = 0;
    const run = (key: string, b: typeof a) =>
      prepareBatch(s, owner.id, c.id, key, {
        generate: async () => {
          calls++;
          return {
            text: JSON.stringify({ candidates: [a, b] }),
            provider: 'contract',
            model: 'fixture',
            cost: null,
          };
        },
      });
    const unique = {
      ...a,
      title: '준비할 것은 무엇인가',
      slides: [
        { headline: '준비할 자료', body: '각자 읽은 자료를 가져옵니다.' },
        { headline: '토론할 질문', body: '실무에 쓸 질문을 나눕니다.' },
      ],
    };
    await run('valid', unique);
    assert.equal(s.list(owner.id).length, 2);
    await assert.rejects(run('same-title', { ...unique, title: '질문, 한 가지!' }), /반복/);
    await assert.rejects(
      run('same-deck', {
        ...a,
        title: '다른 이름',
        slides: a.slides.map(x => ({ ...x, headline: ' ' + x.headline + '! ' })),
      }),
      /반복/
    );
    assert.equal(s.list(owner.id).length, 2);
    assert.equal(
      preparationState(s, owner.id, c.id).runs.filter(x => x.state === 'failed').length,
      2
    );
    assert.equal(calls, 3);
    const repeated = await run('same-deck', a);
    assert.equal(repeated.reused, true);
    assert.equal(calls, 3);
  } finally {
    s.close();
  }
});
