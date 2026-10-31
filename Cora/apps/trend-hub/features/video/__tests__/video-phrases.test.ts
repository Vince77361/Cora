// 숏폼 구절 자막: 교수님 숏츠 규칙(한 줄 13자 안, 끊기 좋은 자리, 숫자 안 끊기), 시간 나누기, 테두리 자막, 뷰어 적용.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAP_CHARS, goodBreak, phrases, phraseCaptions, visualLength } from '../utils/phrases';
import { shortsCaptionSvg, magazineLayout } from '../render/magazine';
import { layersFor } from '../services/layers';
import { shortsDoc } from '../services/shorts-ai';
import { sampleShortsScript, validateShortsRequest } from '../utils/shorts-script';

test('끊는 자리: 쉼표 > 주제·연결 어미 > 격조사, 숫자·관형어 뒤는 안 끊는다', () => {
  assert.equal(goodBreak('그런데,'), 2);
  assert.equal(goodBreak('라떼는'), 1.5);
  assert.equal(goodBreak('라떼를'), 1);
  assert.equal(goodBreak('가게에서'), 1.5, '"서"로 끝나면 연결 어미로 본다(교수님 규칙 그대로)');
  assert.equal(goodBreak('3천'), -1);
  assert.equal(goodBreak('모든'), -1);
  assert.equal(goodBreak('사장님의'), -1);
  assert.equal(goodBreak('맛'), 0);
});

test('구절: 한 줄 13자 안팎으로 나누고, 단어를 잃지 않고, 짧은 꼬리는 앞에 붙인다', () => {
  const s =
    '오늘은 우리 가게에서 새로 나온 가을 한정 단호박 크림 라떼를 천천히 소개해 드리려고 합니다.';
  const p = phrases(s);
  assert.ok(p.length >= 3);
  assert.equal(p.join(' '), s);
  for (const x of p) assert.ok(visualLength(x) <= CAP_CHARS + 2, x);
  assert.equal(p[0], '오늘은 우리 가게에서');
  assert.deepEqual(phrases('짧은 문장.'), ['짧은 문장.']);
  // 한 단어가 13자를 넘어도 그대로 한 구절(글자를 자르지 않는다)
  assert.deepEqual(phrases('가나다라마바사아자차카타파하'), ['가나다라마바사아자차카타파하']);
});

test('시간: 문장 시간 안에서 음절 비율로 나누고 빈틈 없이 이어지며 장면을 넘지 않는다', () => {
  const caps = phraseCaptions(
    [
      { start: 0.1, end: 3, text: '오늘은 우리 가게에서 새로 나온 가을 라떼를 소개합니다.' },
      { start: 3.25, end: 5, text: '꼭 드셔 보세요.' },
    ],
    5.2
  );
  assert.ok(caps.length >= 3);
  assert.equal(caps[0].start, 0.1);
  for (let k = 1; k < caps.length; k++) {
    assert.equal(caps[k - 1].end, caps[k].start);
    assert.ok(caps[k].end > caps[k].start);
  }
  assert.equal(caps.at(-1)!.end, 5.15);
  assert.equal(
    phraseCaptions([{ start: 0, end: 2, text: '끝까지 봐 주세요.' }], 2).at(-1)!.end,
    2,
    '장면 길이를 넘지 않는다'
  );
});

test('숏폼 자막 그림: 한 줄, 검은 테두리 층 위에 흰 글씨, 숫자·핵심어는 노랑, 화면 61% 높이', () => {
  const doc = shortsDoc(
    sampleShortsScript(
      validateShortsRequest({
        topic: '가을 신메뉴 라떼',
        count: 3,
        material: '라떼는 4,500원입니다.',
      })
    ),
    { brand: 'b', accent: '#205b4a' }
  );
  const svg = shortsCaptionSvg('라떼 4,500원 가을 한정', doc, ['가을'], 540, 1180);
  assert.match(svg, /stroke="#000000"/);
  assert.match(svg, /fill="#ffdd00"/);
  assert.match(svg, /fill="#ffffff"/);
  assert.doesNotMatch(svg, /<rect/, '상자 없음');
  assert.equal(magazineLayout(doc.scenes[1], doc, 1).captionY, Math.round(1920 * 0.615));
});

test('편집기 뷰어도 숏폼 낭독 장면은 구절 자막으로 보여 준다', () => {
  const doc = shortsDoc(
    sampleShortsScript(
      validateShortsRequest({
        topic: '가을 신메뉴 라떼',
        count: 3,
        material:
          '오늘은 우리 가게에서 새로 나온 가을 한정 단호박 크림 라떼를 천천히 소개해 드리려고 합니다.',
      })
    ),
    { brand: 'b', accent: '#205b4a' }
  );
  const sc = doc.scenes[0];
  const withCaps = {
    ...doc,
    scenes: doc.scenes.map((s, i) =>
      i === 0
        ? {
            ...s,
            captions: [
              {
                start: 0,
                end: s.seconds,
                text: '오늘은 우리 가게에서 새로 나온 가을 한정 단호박 크림 라떼를 천천히 소개해 드리려고 합니다.',
              },
            ],
          }
        : s
    ),
  };
  const n = (d: unknown) =>
    (layersFor(d, [0]) as unknown as { layers: Record<number, { captions: unknown[] }> }).layers[0]
      .captions.length;
  const short = withCaps,
    long = { ...withCaps, format: undefined };
  assert.ok(sc.narration.trim());
  assert.ok(n(short) >= 3, `구절 ${n(short)}개`);
  assert.equal(n(long), 1);
});
