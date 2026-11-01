// 잘 된 숏폼·롱폼의 특징(10/27)으로 다시 묶은 AI 로직: 대본(숏폼·롱폼)·그림 지시문·규칙 검수·AI 검수·챕터·음량.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUCCESS_RULES,
  rulesFor,
  ruleLines,
  ruleName,
  imageRuleLines,
} from '../utils/success-rules';
import {
  shortsPrompt,
  validateShortsRequest,
  validateShortsScript,
  sampleShortsScript,
  LONG_MAX_SCENES,
} from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';
import { chapters, chapterProblem, chapterText, clock } from '../utils/chapters';
import { reviewVideo, applyReviewFix, applyAllReviewFixes, autoFixable } from '../utils/review';
import { aiReviewPrompt, parseAiReview } from '../services/ai-review';
import { loudnessTarget } from '../render/scene-video';
import { sceneShots, LONG_SHOT_TARGET } from '../utils/playback';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import { quickImagePrompt } from '@/features/photo-planning/utils/quick-image';

const short = () =>
  shortsDoc(
    sampleShortsScript(
      validateShortsRequest({
        topic: '가을 신메뉴 라떼',
        count: 4,
        material: '라떼는 4,500원입니다. 평일 오후 2시까지 할인합니다.',
      })
    ),
    { brand: '하루카페', accent: '#205b4a' }
  );
const IMG = 'data:image/png;base64,iVBORw0KGgo=';

test('특징 목록: 20개 넘게, id가 겹치지 않고, 모두 어딘가에 쓰이며 근거가 있다', () => {
  assert.ok(SUCCESS_RULES.length >= 20);
  assert.equal(new Set(SUCCESS_RULES.map(r => r.id)).size, SUCCESS_RULES.length);
  for (const r of SUCCESS_RULES) {
    assert.ok(r.used.length && r.evidence.length, r.id);
    assert.ok(r.rule.length > 10, r.id);
  }
  assert.ok(rulesFor('short').every(r => r.scope !== 'long'));
  assert.ok(
    rulesFor('long').some(r => r.id === 'S15'),
    '공통 규칙은 둘 다'
  );
  assert.equal(ruleName('L3'), '챕터로 나누기');
  assert.equal(ruleName('X9'), undefined);
  assert.ok(ruleLines('short', 'script').some(l => l.startsWith('- S2 첫 문장이 훅')));
  assert.ok(imageRuleLines('short').some(l => /upper two thirds/.test(l)));
  assert.ok(!imageRuleLines('long').some(l => /upper two thirds/.test(l)));
});

test('대본 지시문: 숏폼은 S 특징, 롱폼은 L 특징·챕터·가로 화면, 장 수 범위가 다르다', () => {
  const s = shortsPrompt(validateShortsRequest({ topic: '가을 신메뉴 라떼', count: 5 }));
  assert.match(s, /S1 말이 바로 시작/);
  assert.match(s, /S12 끝은 행동 하나/);
  assert.doesNotMatch(s, /L1 /);
  assert.match(s, /세로 화면\(9:16\)/);
  const l = shortsPrompt(
    validateShortsRequest({ kind: 'long', topic: '원두 고르는 법', count: 10 })
  );
  assert.match(l, /롱폼 영상/);
  assert.match(l, /L1 첫 30초에 약속 지키기/);
  assert.match(l, /L3 챕터로 나누기/);
  assert.match(l, /"chapter"/);
  assert.match(l, /가로 화면\(16:9\)/);
  assert.doesNotMatch(l, /- S1 /);
  assert.throws(() => validateShortsRequest({ topic: '가을 신메뉴 라떼', count: 12 }), /3~11장/);
  assert.equal(
    validateShortsRequest({ kind: 'long', topic: '원두 고르는 법', count: LONG_MAX_SCENES }).count,
    LONG_MAX_SCENES
  );
  assert.throws(
    () => validateShortsRequest({ kind: 'long', topic: '원두 고르는 법', count: 3 }),
    /4~20장/
  );
});

test('롱폼 대본 → 16:9 문서: 챕터를 장면에 담고, 긴 낭독도 30초에 막히지 않으며 60초 상한이 없다', () => {
  const narration = Array.from(
    { length: 5 },
    (_, k) =>
      `${k + 1}번째로 산지와 품종에 따라 달라지는 맛의 차이를 차근차근 자세히 살펴보면서 직접 비교해 보는 방법을 알려 드릴게요.`
  ).join(' ');
  assert.ok(Array.from(narration).length > 250);
  assert.throws(
    () =>
      validateShortsScript(
        {
          title: 't',
          scenes: Array.from({ length: 4 }, () => ({ narration: '가'.repeat(190) })),
          facts: [],
        },
        { kind: 'long' }
      ),
    /180자가 넘는 문장/
  );
  const script = validateShortsScript(
    {
      title: '원두 / 고르는 법',
      scenes: [
        { narration: '오늘은 *원두* 고르는 법을 알려 드려요.' },
        { chapter: '산지', narration },
        { narration },
        { chapter: '볶음', narration },
        { chapter: '정리', narration: '지금 하나 골라 보세요.' },
      ],
      facts: [],
    },
    { kind: 'long' }
  );
  assert.equal(script.kind, 'long');
  assert.equal(script.scenes[0].chapter, '들어가며', '첫 장면 챕터는 0:00');
  const d = shortsDoc(script, { brand: 'b', accent: '#205b4a' });
  assert.equal(d.ratio, '16:9');
  assert.equal(d.format, undefined);
  assert.equal(d.transition, 'cut');
  assert.deepEqual(
    d.scenes.map(s => s.chapter ?? null),
    ['들어가며', '산지', null, '볶음', '정리']
  );
  assert.equal(d.scenes[1].headline, '산지');
  assert.ok(d.scenes[1].seconds > 30, `${d.scenes[1].seconds}초`);
  assert.ok(d.scenes.reduce((n, s) => n + s.seconds, 0) > 60);
  validateVideoDoc(d);
  const sample = sampleShortsScript(
    validateShortsRequest({ kind: 'long', topic: '원두 고르는 법', count: 8 })
  );
  assert.equal(sample.kind, 'long');
  assert.ok(chapters(shortsDoc(sample, { brand: 'b', accent: '#205b4a' })).list.length >= 3);
});

test('챕터 목록: 0:00부터, 3개 이상·10초 이상이어야 유튜브가 보여 준다', () => {
  assert.deepEqual([0, 65, 3723].map(clock), ['0:00', '1:05', '1:02:03']);
  const scenes = [
    { seconds: 40, chapter: '' },
    { seconds: 30, chapter: '산지' },
    { seconds: 5, chapter: '볶음' },
    { seconds: 50, chapter: '정리' },
  ].map(x => ({ ...x, chapter: x.chapter || undefined }));
  const c = chapters({ scenes } as unknown as VideoDoc);
  assert.deepEqual(c.list, [
    { start: 0, title: '들어가며' },
    { start: 40, title: '산지' },
    { start: 70, title: '볶음' },
    { start: 75, title: '정리' },
  ]);
  assert.equal(c.total, 125);
  assert.equal(chapterText(c.list), '0:00 들어가며\n0:40 산지\n1:10 볶음\n1:15 정리');
  assert.match(chapterProblem(c.list, c.total)!, /"볶음" 챕터가 5초/);
  assert.match(chapterProblem(c.list.slice(0, 2), c.total)!, /3개 이상/);
  assert.equal(
    chapterProblem(
      c.list.filter(x => x.title !== '볶음'),
      c.total
    ),
    null
  );
  assert.deepEqual(
    chapters({ scenes } as unknown as VideoDoc, [10, 10, 10, 10]).list.map(x => x.start),
    [0, 10, 20, 30],
    '렌더 길이를 주면 그걸 쓴다'
  );
});

test('규칙 검수(특징): 말 늦게 시작·45초 넘음·자막 끔·자막 아래·한 그림 6초, 항목마다 특징 id', () => {
  const d = short();
  assert.ok(
    reviewVideo(d).every(f => f.rule),
    '모든 항목에 특징 id'
  );
  d.scenes[0] = { ...d.scenes[0], lead: 1, seconds: d.scenes[0].seconds + 1, image: IMG };
  d.scenes[1] = { ...d.scenes[1], image: IMG, seconds: 8 };
  d.burnCaptions = false;
  d.captionPos = { x: 0.5, y: 0.8 };
  const f = reviewVideo(d),
    get = (id: string) => f.find(x => x.id === id);
  assert.equal(get('hook-lead')!.rule, 'S1');
  assert.equal(applyReviewFix(d, get('hook-lead')!.fix!).scenes[0].lead, undefined);
  assert.equal(get('caption-off')!.rule, 'S7');
  assert.equal(applyReviewFix(d, get('caption-off')!.fix!).burnCaptions, undefined);
  assert.equal(get('caption-low')!.rule, 'S7');
  assert.equal(applyReviewFix(d, get('caption-low')!.fix!).captionPos, undefined);
  assert.equal(get('scene-still-1')!.rule, 'S5');
  assert.ok(!get('scene-still-0'), '짧은 장면은 괜찮다');
  assert.ok(
    !autoFixable(get('caption-off')!) && !autoFixable(get('caption-low')!),
    '사람이 정한 자막 설정은 모두 고치기에서 뺀다'
  );
  const all = applyAllReviewFixes(d, f).doc;
  assert.equal(all.scenes[0].lead, undefined);
  assert.equal(all.burnCaptions, false);
  const long = { ...short(), scenes: short().scenes.map(s => ({ ...s, seconds: 12 })) };
  assert.equal(reviewVideo(long).find(x => x.id === 'length-target')?.rule, 'S11');
});

test('규칙 검수(롱폼): 1분 넘는 한 그림, 2분 넘는데 챕터가 모자라면 알린다', () => {
  const d: VideoDoc = {
    ...short(),
    format: undefined,
    ratio: '16:9',
    scenes: short().scenes.map((s, i) => ({ ...s, seconds: i === 1 ? 70 : 30, image: IMG })),
  };
  const f = reviewVideo(d);
  assert.equal(f.find(x => x.id === 'still-long-1')?.rule, 'L4');
  assert.match(f.find(x => x.id === 'chapters')!.message, /챕터가 0개/);
  const ok = {
    ...d,
    scenes: d.scenes.map((s, i) => ({ ...s, chapter: ['들어가며', '산지', '볶음', '정리'][i] })),
  };
  assert.ok(!reviewVideo(ok).some(x => x.id === 'chapters'));
});

test('AI 검수: 형식별 특징으로 보고, 의견의 특징 id는 그 형식에 있는 것만 받는다', () => {
  const p = aiReviewPrompt(short());
  assert.match(p, /잘 된 숏폼의 특징/);
  assert.match(p, /S2 첫 문장이 훅/);
  assert.match(p, /"rule":"S2"/);
  const lp = aiReviewPrompt({ ...short(), format: undefined });
  assert.match(lp, /유튜브 롱폼/);
  assert.match(lp, /L1 첫 30초/);
  const r = parseAiReview(
    JSON.stringify({
      summary: '',
      notes: [
        { scene: 0, area: 'hook', rule: 's2', message: '훅이 약해요.' },
        { scene: 0, area: 'hook', rule: 'L1', message: '롱폼 특징' },
        { scene: 0, area: 'fact', rule: '', message: '확인' },
      ],
    }),
    short()
  );
  assert.deepEqual(
    r.notes.map(n => n.rule),
    ['S2', undefined, undefined]
  );
});

test('그림 지시문: 세로 영상은 위 3분의 2·자막 자리 비우기, 가로는 16:9, 대본 화풍을 모든 장면에, 카드는 그대로', () => {
  const v = quickImagePrompt({
    description: '창가의 라떼',
    target: 'video',
    ratio: '9:16',
    style: 'soft pastel film look',
  });
  assert.match(v, /9:16 vertical/);
  assert.match(v, /upper two thirds/);
  assert.match(v, /soft pastel film look/);
  assert.doesNotMatch(v, /35mm/);
  assert.match(v, /same visual style/);
  const h = quickImagePrompt({ description: '원두 자루', target: 'video', ratio: '16:9' });
  assert.match(h, /16:9 horizontal/);
  assert.doesNotMatch(h, /upper two thirds/);
  assert.match(h, /35mm/);
  const c = quickImagePrompt({ description: '라떼', target: 'card' });
  assert.doesNotMatch(c, /vertical|horizontal/);
});

test('음량·컷: 숏폼 -14 LUFS·롱폼 -16, 롱폼도 두 번째 사진이 있으면 약 8초마다 번갈아', () => {
  assert.equal(loudnessTarget({ format: 'short' }), -14);
  assert.equal(loudnessTarget({}), -16);
  assert.equal(sceneShots({}, { seconds: 40, image: IMG }, []), null, '롱폼 사진 한 장은 컷 없음');
  const shots = sceneShots({}, { seconds: 40, image: IMG, image2: IMG }, [])!;
  assert.equal(shots.length, Math.round(40 / LONG_SHOT_TARGET));
  assert.deepEqual(
    shots.slice(0, 2).map(x => x.image),
    [0, 1]
  );
});
