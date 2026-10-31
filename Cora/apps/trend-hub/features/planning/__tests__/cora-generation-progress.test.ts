// D40 생성 진행 패널: '적용 중' 자료 제목이 실행 기록 inputSnapshot.sources와 같고, 미리보기는 저장·호출을 하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { strategyAction } from '@/features/planning/services/strategy';
import { emptyStrategy, blankAnswers } from '@/features/planning/services/strategy-model';
import { campaignAction } from '@/features/planning/services/campaign';
import { planSeed } from '@/features/planning/services/campaign-model';
import {
  prepareBatch,
  preparationModules,
  generationPreview,
} from '@/features/planning/services/preparation-service';
import { defaults } from '@/features/planning/services/preparation-model';
import { previewLines } from '@/components/ui/generation-progress';

test('진행 패널의 자료 제목 = 실행 기록 inputSnapshot.sources, 미리보기는 기록을 남기지 않는다', async () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('progress@synthetic.test', 'synthetic-password');
  try {
    const c = s.clients.save(u.id, {
      name: '합성 책방',
      audience: '독자',
      goal: '안내',
      voice: '차분',
      visualRules: '여백',
      pillars: '자료',
      avoid: '과장',
      accent: '#205b4a',
    });
    const draft = {
      ...emptyStrategy(),
      answers: Object.fromEntries(
        Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
      ) as typeof blankAnswers,
      knowledge: [
        {
          id: 'a',
          title: '목요일 모임 안내',
          text: '모임은 매주 목요일 저녁 7시에 열립니다. 합성 자료입니다.',
          url: '',
          enabled: true,
        },
        {
          id: 'b',
          title: '예약 방법',
          text: '예약 페이지에서 신청합니다. 합성 자료입니다.',
          url: '',
          enabled: true,
        },
      ],
    };
    strategyAction(s, u.id, c.id, { action: 'save', version: 0, draft });
    const brief = strategyAction(s, u.id, c.id, {
      action: 'confirm',
      version: 1,
      brandVersion: c.version,
    }).brief!;
    const plan = {
      ...planSeed(brief),
      title: '모임 안내',
      readerQuestion: '언제 열리나?',
      outline: '질문, 사실, 행동',
      sourceIds: ['a', 'b'],
      count: 1,
      slideCount: 3,
    };
    const created = campaignAction(s, u.id, c.id, {
      action: 'create',
      requestKey: 'k',
      briefId: brief.id,
      plan,
    }).entry;
    const selected = campaignAction(s, u.id, c.id, {
      action: 'update',
      id: created.id,
      version: 1,
      plan,
      stage: 'selected',
      decision: '선택',
    }).entry;
    const { p } = preparationModules(s);
    p.saveProfile(u.id, c.id, { ...defaults, count: 1, slideCount: 3 }, 0, Date.now());
    const preview = generationPreview(s, u.id, c.id, {
      id: selected.id,
      version: selected.version,
    });
    assert.equal(preview.problem, null);
    assert.equal(preview.planVersion, selected.version);
    assert.equal(preview.brandVersion, c.version);
    const lines = previewLines(preview);
    assert.ok(lines.some(l => l === '자료 2건: 목요일 모임 안내, 예약 방법'));
    assert.ok(lines.some(l => l.startsWith('점검: 금지 표현')));
    const text = JSON.stringify({
      candidates: [
        {
          title: '목요일 모임',
          reason: '자료',
          sourceIds: ['strategy:' + brief.id + ':a'],
          slides: Array.from({ length: 3 }, (_, i) => ({
            headline: '제목 ' + i,
            body: '본문 ' + i,
          })),
          caption: '오세요.',
        },
      ],
    });
    const key = `campaign:${selected.id}:${selected.version}`;
    assert.equal(p.run(u.id, c.id, key) ?? null, null);
    assert.equal(s.generationCount(u.id), 0);
    await prepareBatch(
      s,
      u.id,
      c.id,
      key,
      { generate: async () => ({ text, provider: 'fixture', model: 'fixture', cost: 0 }) },
      false,
      { id: selected.id, version: selected.version }
    );
    const run = p.run(u.id, c.id, key)!;
    assert.deepEqual(
      preview.sources,
      (run.data as { inputSnapshot: { sources: unknown } }).inputSnapshot.sources
    );
  } finally {
    s.close();
  }
});
