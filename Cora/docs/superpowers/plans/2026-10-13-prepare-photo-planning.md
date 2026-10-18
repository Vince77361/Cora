# /prepare 사진 계획·묶음 생성 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/prepare` 카드뉴스에 Rita식 사진 계획(카드 3~4장·장면·화풍·인물)을 붙이고, 계획된 카드마다 이미지를 묶음으로 생성·검사·적용한다.

**Architecture:** 순수 모듈 `photo-plan.ts`(계획 지시문·검증·장면 정리·그림 지시문 조립)와 `image-text-check.ts`(그림 속 글자 검사)를 새로 두고, 서비스 `photo-plan-service.ts`(계획 AI 호출·L23 정산·합성 계획기)를 더한다. 기존 `preparation-images.ts` 는 작업 표를 묶음 단위로 이전(UNIQUE 제약 변경)하고 묶음 예약·글자 검사·모델 선택을 더한다. API·화면은 기존 경로에 동작을 추가한다.

**Tech Stack:** Next 15 / TypeScript, node:sqlite, sharp, tsx --test, fal(기존 `lib/core/fal.ts`), macOS Vision OCR 실행 파일(`Cora/research/manual-production/bin/ocr`, 있을 때만).

**Spec:** `docs/superpowers/specs/2026-10-13-prepare-photo-planning-design.md`

## Global Constraints

- 작업 경로: `Cora/apps/trend-hub` (이하 모든 경로는 이 기준). 브랜치 `task/prepare-photo-planning`.
- 유료 API 호출 금지. 시험은 주입한 가짜 생성기와 합성 모드(`CORA_IMAGE_TEST_ONLY=1` + 루프백 `CORA_ORIGIN`)만.
- 세트당 사진 3~4장(`PLAN_MIN=3`, `PLAN_MAX=4`), 표지(카드 1) 필수.
- 장면 ≤ 200자, 인물 생김새 ≤ 200자. 장면에 숫자·가격·날짜·시각 표현·따옴표 글귀·브랜드 피할 표현이 있으면 그 장면 제거. 남은 장면 < 2 이거나 표지가 빠지면 계획 전체 폐기 → 기존 1장 방식.
- 고정 안전 규칙 문장: `반드시: 한 장면만, 그림 안에 글자·숫자·간판·로고를 넣지 않는다, 실존 인물이나 실제 제품 사진처럼 만들지 않는다.`
- 묶음 예약: `unitCap × 장 수 ≤ photos.maxCostKRW`, 하루 상한·하루 장 수 안. 하나라도 넘으면 0건.
- 글자 검사: 정규화한 글자·숫자 2자 이상이면 `text`(적용 불가), OCR 없음·실패는 `unchecked`(적용 시 확인 체크 필요).
- 모델: `CORA_IMAGE_MODEL` ∈ { `fal-ai/flux/dev`(기본), `openai/gpt-image-2.5` }, 모델별 상한 `CORA_IMAGE_UNIT_CAP_KRW__FLUX_DEV` / `__GPT_IMAGE`(FLUX 는 기존 `CORA_IMAGE_UNIT_CAP_KRW` 도 인정).
- 기존 안전장치 유지: 소유자만 계획·예약·실행, 명시 동의, 버전·브랜드 변경 시 미적용, 권리 확인 후 적용.
- 시험 명령: 파일 단위 `npx tsx --test tests/<파일>.test.ts`, 전체 `npm test`(가져온 기준선부터 Pillow 없는 FFmpeg·Shorts 4개 실패는 기존 실패).
- 커밋: 작성자 `Vince77361 <130560043+Vince77361@users.noreply.github.com>`, 메시지 끝 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. 계획을 받은 뒤 소유자가 카드를 저장해 버전이 바뀌면 묶음 예약은 거절되어야 한다(CONFLICT) — Task 6 시험.
2. 하루 예산이 일부 쓰여 묶음 합계가 남은 한도를 넘으면 한 장도 예약되지 않아야 한다 — Task 6 시험.
3. 묶음 중 한 장이 글자 검사에 걸려도 나머지 장은 적용할 수 있어야 한다 — Task 6 시험.
4. 기존 1장 작업·비용 시도 기록이 있는 DB 를 열면 이전 후에도 작업·시도가 그대로 남아야 한다(외래 키 연쇄 삭제 없음) — Task 3 시험.
5. 소유자가 고친 계획(장면 수정·카드 제외)도 서버에서 다시 검증되어야 한다(숫자 넣은 장면, 표지 제외) — Task 6 시험.

---

## 파일 구조

| 파일 | 책임 |
|---|---|
| `lib/cora/photo-plan.ts` (신규) | 화풍 목록, 계획 지시문, 계획 검증·장면 정리, 그림 지시문 조립 (순수 함수) |
| `lib/cora/image-text-check.ts` (신규) | 생성 이미지 글자 검사(주입 가능한 OCR 실행기) |
| `lib/cora/photo-plan-service.ts` (신규) | 계획 AI 호출(L23 meteredGenerate), 합성 계획기, 입력 수집 |
| `lib/cora/preparation-images.ts` (수정) | 작업 표 v2 이전, 묶음 예약 `enqueueBatch`, 글자 검사 저장, 적용 조건, 모델 선택 |
| `app/api/cora/preparation-images/route.ts` (수정) | `plan`, `enqueueBatch` 동작, `apply` 의 `confirmNoText` |
| `components/cora/preparation-photos.tsx` (수정) | 계획 만들기·편집, 묶음 실행, 카드별 상태·검사·적용 |
| `tests/cora-photo-plan.test.ts` (신규) | Task 1·2 |
| `tests/cora-photo-batch.test.ts` (신규) | Task 3~6 |

---

### Task 1: 사진 계획 순수 모듈

**Files:**
- Create: `lib/cora/photo-plan.ts`
- Test: `tests/cora-photo-plan.test.ts`

**Interfaces:**
- Produces:
  - `PHOTO_STYLES: { id: string; name: string; description: string }[]`
  - `interface PlanSlot { card: number; scene: string }`, `interface PhotoPlan { style: string; characters: string; slots: PlanSlot[] }`
  - `PLAN_MIN = 3`, `PLAN_MAX = 4`
  - `planPrompt(slides: { headline: string; body: string }[], rules: BrandRules): string`
  - `sceneProblem(scene: string, rules: BrandRules): string | null`
  - `validatePlan(value: unknown, slideCount: number, rules: BrandRules): PlanCheck` where `interface PlanCheck { plan: PhotoPlan | null; dropped: { card: number; reason: string }[]; reason: string }`
  - `parsePlan(text: string, slideCount: number, rules: BrandRules): PlanCheck`
  - `imagePrompt(plan: PhotoPlan, slot: PlanSlot, rules: BrandRules): string`
  - `SAFETY_RULE: string`

- [ ] **Step 1: 실패하는 시험 작성** — `tests/cora-photo-plan.test.ts`

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import type { BrandRules } from '../lib/cora/brand-rules';
import { PHOTO_STYLES, planPrompt, sceneProblem, validatePlan, parsePlan, imagePrompt, SAFETY_RULE } from '../lib/cora/photo-plan';

const rules = { clientId: 'c', version: 1, name: '합성 천문 교실', audience: '초등 학부모', goal: '관측 교실 소개', voice: '차분한 존댓말',
  visualRules: '밤하늘 남색과 따뜻한 노랑, 여백 많은 구성', pillars: '', avoid: '관측 보장\n최고', accent: '#1f4e79', evidence: '', confirmedBy: '', confirmedAt: '', changes: [] } as BrandRules;
const slides = Array.from({ length: 7 }, (_, i) => ({ headline: `제목 ${i + 1}`, body: `본문 ${i + 1}` }));
const style = PHOTO_STYLES[1].id;
const good = { style, characters: '초등 남자아이: 파란 패딩, 노란 목도리', slots: [{ card: 1, scene: '눈 내리는 밤 창가에서 망원경을 보는 아이' }, { card: 3, scene: '책상 위 별자리 지도와 손전등' }, { card: 5, scene: '운동장에 모인 아이들이 하늘을 가리키는 모습' }] };

test('화풍 목록은 8개이고 id 가 겹치지 않는다', () => {
  assert.equal(PHOTO_STYLES.length, 8);
  assert.equal(new Set(PHOTO_STYLES.map(s => s.id)).size, 8);
});

test('계획 지시문에 카드·브랜드·화풍·출력 형식이 들어간다', () => {
  const p = planPrompt(slides, rules);
  for (const s of ['1. [표지] 제목 1', '7. [마무리] 제목 7', '밤하늘 남색', '관측 보장', PHOTO_STYLES[0].id, '"slots"', '3~4'])
    assert.ok(p.includes(s), s);
});

test('정상 계획은 그대로 통과한다', () => {
  const r = validatePlan(good, 7, rules);
  assert.deepEqual(r.plan, good);
  assert.deepEqual(r.dropped, []);
});

test('형식이 틀리면 계획 전체를 버린다', () => {
  for (const [bad, why] of [
    [{ ...good, style: 'unknown' }, '화풍'],
    [{ ...good, slots: good.slots.slice(0, 2) }, '3~4'],
    [{ ...good, slots: [...good.slots, { card: 6, scene: 'a' }, { card: 7, scene: 'b' }] }, '3~4'],
    [{ ...good, slots: good.slots.map(s => (s.card === 1 ? { ...s, card: 2 } : s)) }, '표지'],
    [{ ...good, slots: [good.slots[0], good.slots[1], { card: 3, scene: 'x' }] }, '중복'],
    [{ ...good, slots: [good.slots[0], good.slots[1], { card: 9, scene: 'x' }] }, '범위'],
    [{ ...good, characters: 'x'.repeat(201) }, '인물'],
  ] as const) {
    const r = validatePlan(bad, 7, rules);
    assert.equal(r.plan, null, why);
    assert.match(r.reason, new RegExp(why));
  }
});

test('문제 장면은 빼고, 남은 장면이 부족하면 전체를 버린다', () => {
  assert.match(sceneProblem('달력에 25일 표시', rules)!, /숫자/);
  assert.match(sceneProblem('십이월 밤하늘', rules)!, /날짜|가격|시각/);
  assert.match(sceneProblem('간판에 "별 교실"이라고 쓴 건물', rules)!, /따옴표/);
  assert.match(sceneProblem('관측 보장 문구가 있는 포스터', rules)!, /피할/);
  assert.match(sceneProblem('가'.repeat(201), rules)!, /200/);
  assert.equal(sceneProblem('별을 보는 아이', rules), null);
  const one = validatePlan({ ...good, slots: [good.slots[0], { card: 3, scene: '시계가 9시' }, good.slots[2]] }, 7, rules);
  assert.deepEqual(one.plan?.slots.map(s => s.card), [1, 5]);
  assert.deepEqual(one.dropped.map(d => d.card), [3]);
  const cover = validatePlan({ ...good, slots: [{ card: 1, scene: '1등 학원' }, good.slots[1], good.slots[2]] }, 7, rules);
  assert.equal(cover.plan, null);
  assert.match(cover.reason, /표지/);
});

test('AI 답에서 JSON 을 꺼내고, 깨지면 이유를 돌려준다', () => {
  assert.deepEqual(parsePlan('설명\n```json\n' + JSON.stringify(good) + '\n```', 7, rules).plan, good);
  assert.match(parsePlan('계획을 못 짰습니다', 7, rules).reason, /JSON/);
});

test('그림 지시문에 장면·화풍·분위기·색·인물·안전 규칙이 들어간다', () => {
  const p = imagePrompt(good, good.slots[0], rules);
  for (const s of [good.slots[0].scene, PHOTO_STYLES[1].description, '밤하늘 남색', '#1f4e79', '파란 패딩', SAFETY_RULE]) assert.ok(p.includes(s), s);
  assert.ok(!imagePrompt({ ...good, characters: '' }, good.slots[0], rules).includes('등장인물'));
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx tsx --test tests/cora-photo-plan.test.ts`
Expected: FAIL — `Cannot find module '../lib/cora/photo-plan'`

- [ ] **Step 3: 구현** — `lib/cora/photo-plan.ts`

```ts
import type { BrandRules } from './brand-rules';

/** Rita 화풍 목록 중 상업 콘텐츠용 8개. 설명은 그림 지시문에 그대로 들어간다. */
export const PHOTO_STYLES = [
  { id: 'flat-vector', name: '미니멀 플랫 벡터', description: '단순한 도형과 평면 색면의 미니멀 벡터 일러스트' },
  { id: 'ink-watercolor', name: '잉크 선 + 수채화', description: '가는 잉크 선 위에 맑은 수채화 채색' },
  { id: 'photo-bg-drawn-people', name: '실사 배경 + 손그림 인물', description: '실사 느낌의 배경에 손그림 인물을 얹은 혼합 기법' },
  { id: 'film-snap', name: '필름 스냅 실사', description: '자연광 필름 사진 느낌의 실사, 사람 얼굴이 드러나지 않는 장면' },
  { id: 'paper-layers', name: '겹종이 입체', description: '종이를 여러 겹 오려 붙인 입체 페이퍼 아트' },
  { id: 'storybook', name: '동화책 손그림', description: '부드러운 색연필 질감의 동화책 삽화' },
  { id: 'mono-watercolor', name: '단색 수채화 + 잉크 선', description: '한 가지 색 계열 수채화와 잉크 선' },
  { id: 'paper-craft', name: '귀여운 종이공예', description: '둥근 형태의 귀여운 종이공예 미니어처' },
];
export const PLAN_MIN = 3, PLAN_MAX = 4;
const SCENE_MAX = 200, CHARACTERS_MAX = 200;
export const SAFETY_RULE = '반드시: 한 장면만, 그림 안에 글자·숫자·간판·로고를 넣지 않는다, 실존 인물이나 실제 제품 사진처럼 만들지 않는다.';

export interface PlanSlot { card: number; scene: string }
export interface PhotoPlan { style: string; characters: string; slots: PlanSlot[] }
export interface PlanCheck { plan: PhotoPlan | null; dropped: { card: number; reason: string }[]; reason: string }

const avoidTerms = (r: BrandRules) => r.avoid.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
const kind = (i: number, n: number) => (i === 0 ? '표지' : i === n - 1 ? '마무리' : '본문');

export function planPrompt(slides: { headline: string; body: string }[], rules: BrandRules) {
  return [
    '너는 카드뉴스에 들어갈 사진을 기획한다. 아래 카드 중 사진이 가장 필요한 카드 3~4장을 고르고(1번 표지는 반드시 포함), 카드마다 그림 AI 가 그릴 장면을 한 줄로 정해라.',
    '그림 AI 는 카드 글을 못 본다. 한 줄만 읽어도 무엇을 그릴지 알게 써라.',
    '지킬 것: 한 장에 한 장면. 장면에 숫자·가격·날짜·시각·따옴표 글귀를 쓰지 않는다(그림 속 글자가 생긴다). 간판·포스터·화면 속 글자처럼 글자가 보이는 사물을 고르지 않는다. 상표 로고·실존 인물 금지.',
    '등장인물이 있으면 생김새(옷·색·소품)를 한 줄로 정한다. 모든 장면에서 같은 모습으로 그리기 위해서다. 없으면 빈 문자열.',
    `브랜드: ${rules.name} / 대상: ${rules.audience} / 말투: ${rules.voice}`,
    `시각 규칙: ${rules.visualRules}`,
    `피할 표현: ${avoidTerms(rules).join(', ') || '없음'}`,
    '화풍(하나를 id 로 고른다):',
    ...PHOTO_STYLES.map(s => `- ${s.id}: ${s.name} — ${s.description}`),
    '카드:',
    ...slides.map((s, i) => `${i + 1}. [${kind(i, slides.length)}] ${s.headline} — ${s.body}`),
    '출력은 JSON 하나만: {"style":"<화풍 id>","characters":"<인물 생김새 또는 빈 문자열>","slots":[{"card":1,"scene":"<장면 한 줄>"}]}',
  ].join('\n');
}

export function sceneProblem(scene: string, rules: BrandRules): string | null {
  if (!scene.trim()) return '빈 장면';
  if (Array.from(scene).length > SCENE_MAX) return `장면이 ${SCENE_MAX}자를 넘음`;
  if (/[0-9]/.test(scene)) return '숫자 포함(그림 속 글자 위험)';
  if (/[일이삼사오육칠팔구십백천만]+\s*(원|월|일|시)(?![가-힣])|[일이삼사오육칠팔구십백천만]+(월|시)\s/.test(scene)) return '날짜·가격·시각 표현';
  if (/["“”'‘’「」『』]/.test(scene)) return '따옴표 글귀(그림 속 글자 위험)';
  const hit = avoidTerms(rules).find(t => scene.includes(t));
  if (hit) return `피할 표현 포함: ${hit}`;
  return null;
}

const none = (reason: string): PlanCheck => ({ plan: null, dropped: [], reason });

export function validatePlan(value: unknown, slideCount: number, rules: BrandRules): PlanCheck {
  const v = value as Partial<PhotoPlan> | null;
  if (!v || typeof v !== 'object') return none('계획 형식 오류');
  if (!PHOTO_STYLES.some(s => s.id === v.style)) return none('화풍이 목록에 없음');
  if (typeof v.characters !== 'string' || Array.from(v.characters).length > CHARACTERS_MAX) return none(`인물 생김새 형식 오류(${CHARACTERS_MAX}자 이하)`);
  if (!Array.isArray(v.slots) || v.slots.length < PLAN_MIN || v.slots.length > PLAN_MAX) return none(`사진 카드는 ${PLAN_MIN}~${PLAN_MAX}장이어야 함`);
  const cards = v.slots.map(s => s?.card);
  if (cards.some(c => !Number.isInteger(c) || c < 1 || c > slideCount)) return none('카드 번호가 범위를 벗어남');
  if (new Set(cards).size !== cards.length) return none('카드 번호 중복');
  if (!cards.includes(1)) return none('표지(1번 카드)가 빠짐');
  const dropped: PlanCheck['dropped'] = [], slots: PlanSlot[] = [];
  for (const s of v.slots) {
    const scene = typeof s.scene === 'string' ? s.scene.trim() : '';
    const why = sceneProblem(scene, rules);
    if (why) dropped.push({ card: s.card, reason: why });
    else slots.push({ card: s.card, scene });
  }
  if (!slots.some(s => s.card === 1)) return { plan: null, dropped, reason: '표지 장면이 규칙에 걸려 계획을 쓰지 않음' };
  if (slots.length < 2) return { plan: null, dropped, reason: '쓸 수 있는 장면이 2개 미만' };
  return { plan: { style: v.style!, characters: v.characters.trim(), slots: slots.sort((a, b) => a.card - b.card) }, dropped, reason: '' };
}

export function parsePlan(text: string, slideCount: number, rules: BrandRules): PlanCheck {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return none('계획 JSON 을 찾지 못함');
  try {
    return validatePlan(JSON.parse(text.slice(start, end + 1)), slideCount, rules);
  } catch {
    return none('계획 JSON 형식 오류');
  }
}

export function imagePrompt(plan: PhotoPlan, slot: PlanSlot, rules: BrandRules) {
  const style = PHOTO_STYLES.find(s => s.id === plan.style)!;
  return [
    `${slot.scene}.`,
    `화풍: ${style.description}.`,
    `분위기: ${Array.from(rules.visualRules).slice(0, 200).join('')}.`,
    `주요 색: ${rules.accent}.`,
    ...(plan.characters ? [`등장인물: ${plan.characters}.`] : []),
    SAFETY_RULE,
  ].join(' ');
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx tsx --test tests/cora-photo-plan.test.ts`
Expected: PASS 7/7. `'십이월 밤하늘'` 이 걸리지 않으면 `sceneProblem` 날짜 정규식(`월\s` 뒤 공백)을 확인한다.

- [ ] **Step 5: 커밋**

```bash
git add lib/cora/photo-plan.ts tests/cora-photo-plan.test.ts
git commit -m "Add photo plan prompt, validation, scene cleanup and image prompt assembly"
```

---

### Task 2: 그림 속 글자 검사

**Files:**
- Create: `lib/cora/image-text-check.ts`
- Modify (append): `tests/cora-photo-plan.test.ts`

**Interfaces:**
- Produces:
  - `type TextCheck = { status: 'clean' | 'text' | 'unchecked'; text?: string }`
  - `type OcrRunner = (file: string) => Promise<string[]>`
  - `defaultOcrRunner(): OcrRunner | null` (실행 파일: `CORA_OCR_BIN` 또는 `../../research/manual-production/bin/ocr`, 없으면 null)
  - `checkImageText(dataUrl: string, run?: OcrRunner | null): Promise<TextCheck>`

- [ ] **Step 1: 실패하는 시험 추가** — `tests/cora-photo-plan.test.ts` 끝에

```ts
import sharp from 'sharp';
import { checkImageText, defaultOcrRunner } from '../lib/cora/image-text-check';
const png = async (svg: string) => 'data:image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
const plain = () => png('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#7a3e1d"/><circle cx="200" cy="150" r="80" fill="#f3e3c3"/></svg>');

test('글자 검사: 주입한 OCR 결과로 판정한다', async () => {
  const img = await plain();
  assert.deepEqual(await checkImageText(img, async () => ['SALE 50%']), { status: 'text', text: 'SALE 50%' });
  assert.deepEqual(await checkImageText(img, async () => []), { status: 'clean' });
  assert.deepEqual(await checkImageText(img, async () => ['•', 'A']), { status: 'clean' });
  assert.deepEqual(await checkImageText(img, async () => { throw new Error('ocr down'); }), { status: 'unchecked' });
  assert.deepEqual(await checkImageText(img, null), { status: 'unchecked' });
});

test('글자 검사: 실제 OCR 실행 파일이 있으면 그림 속 글자를 찾는다', { skip: defaultOcrRunner() ? false : 'OCR 실행 파일 없음(리눅스 등)' }, async () => {
  const withText = await png('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#ffffff"/><text x="40" y="180" font-size="96" font-family="Helvetica" fill="#111">SALE 50%</text></svg>');
  assert.equal((await checkImageText(withText)).status, 'text');
  assert.equal((await checkImageText(await plain())).status, 'clean');
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx tsx --test tests/cora-photo-plan.test.ts`
Expected: FAIL — `Cannot find module '../lib/cora/image-text-check'`

- [ ] **Step 3: 구현** — `lib/cora/image-text-check.ts`

```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type TextCheck = { status: 'clean' | 'text' | 'unchecked'; text?: string };
export type OcrRunner = (file: string) => Promise<string[]>;
const run = promisify(execFile);

/** macOS Vision OCR 실행 파일(수동 제작 실험 도구). 서버(리눅스)에는 없으므로 null → unchecked. */
export function defaultOcrRunner(): OcrRunner | null {
  const bin = process.env.CORA_OCR_BIN || path.join(process.cwd(), '../../research/manual-production/bin/ocr');
  if (!existsSync(bin)) return null;
  return async file => {
    const { stdout } = await run(bin, [file], { timeout: 60000, maxBuffer: 16 << 20 });
    const out = JSON.parse(stdout) as Record<string, { text: string }[]>;
    return (out[file] ?? []).map(b => b.text);
  };
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** 생성 이미지에 읽히는 글자·숫자가 2자 이상이면 text. OCR 을 못 쓰면 unchecked(사람 확인 필요). */
export async function checkImageText(dataUrl: string, runner: OcrRunner | null = defaultOcrRunner()): Promise<TextCheck> {
  if (!runner) return { status: 'unchecked' };
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(dataUrl);
  if (!m || !EXT[m[1]]) return { status: 'unchecked' };
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-ocr-'));
  try {
    const file = path.join(dir, 'image.' + EXT[m[1]]);
    await writeFile(file, Buffer.from(m[2], 'base64'));
    const texts = await runner(file);
    const joined = texts.join(' ').trim();
    const chars = Array.from(joined.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, ''));
    return chars.length >= 2 ? { status: 'text', text: joined.slice(0, 200) } : { status: 'clean' };
  } catch {
    return { status: 'unchecked' };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx tsx --test tests/cora-photo-plan.test.ts`
Expected: PASS 9/9 (이 Mac 은 OCR 실행 파일이 있어 실제 OCR 시험도 돈다. 없으면 `cd ../../research/manual-production && node -e "import('./lib/ocr.mjs').then(m=>m.ocr([]))"` 로 빌드되는지 확인하거나, skip 표시를 확인).

- [ ] **Step 5: 커밋**

```bash
git add lib/cora/image-text-check.ts tests/cora-photo-plan.test.ts
git commit -m "Add generated-image text check with injectable OCR runner"
```

---

### Task 3: 이미지 작업 표 v2 이전(묶음·카드별)

**Files:**
- Modify: `lib/cora/preparation-images.ts` (`ImageJob` 타입, `PreparedImageStore` 생성자·`reserve`·새 `batch`)
- Test: `tests/cora-photo-batch.test.ts` (신규)

**Interfaces:**
- Consumes: `TextCheck`(Task 2)
- Produces:
  - `ImageJob` 추가 필드: `batchId?: string; plan?: { style: string; scene: string; characters: string }; textCheck?: TextCheck`
  - `PreparedImageStore.batch(owner, client, projectId, version): ImageJob[]`
  - 표: `preparation_image_jobs(id, user_id, client_id, project_id, source_version, slide_id, batch_id, body, UNIQUE(user_id,client_id,project_id,source_version,slide_id))`

- [ ] **Step 1: 실패하는 시험 작성** — `tests/cora-photo-batch.test.ts`

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { prepareBatch, preparationAction, preparationState, preparationModules } from '../lib/cora/preparation-service';
import { defaults } from '../lib/cora/preparation-model';
import { requestDefaults } from '../lib/cora/production-request';
import { imageModules, imageState, enqueueImage, runImage, type ImageCapabilities, type ImageResult } from '../lib/cora/preparation-images';

export const cap: ImageCapabilities = { enabled: true, simulation: true, provider: 'synthetic', model: 'test', unitCapKRW: 100, dailyCapKRW: 600, dailyImages: 6, reason: 'fixture' };
export async function result(): Promise<ImageResult> {
  return { data: 'data:image/png;base64,' + (await sharp({ create: { width: 100, height: 80, channels: 3, background: '#c184a5' } }).png().toBuffer()).toString('base64'), provider: 'synthetic', model: 'test', actualCostKRW: 60 };
}
export async function setup(file = ':memory:', budget = 400, slideCount = 5) {
  const s = new CoraStore(file), u = s.signup('batch-owner@images.test', 'synthetic-password'), editor = s.signup('batch-editor@images.test', 'synthetic-password');
  const c = s.clients.save(u.id, { name: '합성 천문 교실', audience: '초등 학부모', goal: '관측 교실 소개', voice: '차분한 존댓말', visualRules: '밤하늘 남색과 따뜻한 노랑', pillars: '별', avoid: '관측 보장', accent: '#1f4e79' });
  preparationModules(s);
  preparationAction(s, u.id, { action: 'settings', clientId: c.id, version: 0, settings: { ...defaults, material: '합성 천문 교실은 별자리와 관측 도구를 소개합니다.' } });
  const slides = Array.from({ length: slideCount }, (_, i) => ({ headline: `카드 ${i + 1}`, body: `합성 안내 ${i + 1}` }));
  await prepareBatch(s, u.id, c.id, 'generation', { generate: async () => ({ text: JSON.stringify({ candidates: [{ title: '별 관측 안내', reason: '합성', sourceIds: ['brief'], slides, caption: '별 관측 안내' }] }), provider: 'synthetic', model: 'test', cost: null }) }, false,
    { ...requestDefaults, topic: '별 관측', tone: '차분한 안내', count: 1, slideCount, photos: { ...requestDefaults.photos, mode: 'generate', prompt: '문자 없는 별 관측', maxCostKRW: budget } });
  const item = preparationState(s, u.id, c.id).items[0];
  return { s, u, editor, c, item };
}

test('v1 작업·비용 시도가 있는 DB 를 열면 v2 로 이전되고 기록이 그대로 남는다', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-image-v2-')), file = path.join(dir, 'db.sqlite');
  try {
    const f = await setup(file);
    const job = enqueueImage(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version).job;
    await runImage(f.s, f.u.id, f.c.id, job.id, true, { capabilities: cap, generate: result, checkText: async () => ({ status: 'clean' }) });
    f.s.close();
    // v1 표 모양으로 되돌린다(이전 단계 기록 삭제 + UNIQUE(project,version) 표)
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA foreign_keys=OFF;
      CREATE TABLE old_jobs AS SELECT id,user_id,client_id,project_id,source_version,body FROM preparation_image_jobs;
      DROP TABLE preparation_image_jobs;
      CREATE TABLE preparation_image_jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,source_version INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(user_id,client_id,project_id,source_version));
      INSERT INTO preparation_image_jobs SELECT * FROM old_jobs; DROP TABLE old_jobs;
      DELETE FROM cora_schema_steps WHERE id='preparation-images-v2';`);
    db.close();
    const s2 = new CoraStore(file);
    try {
      const state = imageState(s2, f.u.id, f.c.id);
      assert.equal(state.jobs.length, 1);
      assert.equal(state.jobs[0].id, job.id);
      assert.equal(state.attempts.length, 1);
      const raw = new DatabaseSync(file);
      assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(), []);
      const cols = (raw.prepare('PRAGMA table_info(preparation_image_jobs)').all() as { name: string }[]).map(c => c.name);
      assert.ok(cols.includes('slide_id') && cols.includes('batch_id'));
      raw.close();
      const batch = imageModules(s2).batch(f.u.id, f.c.id, job.projectId, job.version);
      assert.equal(batch.length, 1);
    } finally { s2.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts`
Expected: FAIL — `checkText` 미지원은 무시되지만 `batch` 가 없어 `imageModules(...).batch is not a function`, 또는 열 확인 실패.

- [ ] **Step 3: 구현** — `lib/cora/preparation-images.ts`

1) import 추가(파일 맨 위 import 들 아래):
```ts
import type { TextCheck } from './image-text-check';
```
2) `ImageJob` 인터페이스 끝(`appliedVersion?: number;` 아래)에:
```ts
  batchId?: string;
  plan?: { style: string; scene: string; characters: string };
  textCheck?: TextCheck;
```
3) `PreparedImageStore` 생성자에서 기존 `schemaStep(db, 'preparation-images-v1', ...)` 호출 바로 뒤에:
```ts
    // v2: 저장본당 1장 → 카드별 작업(묶음). UNIQUE 제약을 바꾸려면 표를 다시 만든다.
    // 외래 키를 끈 채 옮겨야 DROP 이 비용 시도(preparation_image_attempts)를 연쇄 삭제하지 않는다.
    const done = db.prepare("SELECT 1 FROM cora_schema_steps WHERE id='preparation-images-v2'").get();
    if (!done) {
      db.exec('PRAGMA foreign_keys=OFF');
      try {
        schemaStep(db, 'preparation-images-v2', () => {
          const cols = (db.prepare('PRAGMA table_info(preparation_image_jobs)').all() as { name: string }[]).map(c => c.name);
          if (cols.includes('slide_id')) return;
          db.exec(`
 CREATE TABLE preparation_image_jobs_v2(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,source_version INTEGER NOT NULL,slide_id TEXT NOT NULL,batch_id TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(user_id,client_id,project_id,source_version,slide_id));
 INSERT INTO preparation_image_jobs_v2 SELECT id,user_id,client_id,project_id,source_version,COALESCE(json_extract(body,'$.slideId'),''),COALESCE(json_extract(body,'$.batchId'),id),body FROM preparation_image_jobs;
 DROP TABLE preparation_image_jobs;
 ALTER TABLE preparation_image_jobs_v2 RENAME TO preparation_image_jobs;`);
          if ((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length) throw new Error('이미지 작업 이전 후 외래 키 불일치');
        });
      } finally {
        db.exec('PRAGMA foreign_keys=ON');
      }
    }
```
4) `reserve` 의 INSERT 를 열 이름 지정으로:
```ts
  reserve(owner: string, j: ImageJob) {
    this.db
      .prepare('INSERT INTO preparation_image_jobs(id,user_id,client_id,project_id,source_version,slide_id,batch_id,body) VALUES(?,?,?,?,?,?,?,?)')
      .run(j.id, owner, j.clientId, j.projectId, j.version, j.slideId, j.batchId ?? j.id, JSON.stringify(j));
    return j;
  }
```
5) `version` 메서드 아래에:
```ts
  batch(owner: string, client: string, projectId: string, version: number): ImageJob[] {
    return (
      this.db
        .prepare('SELECT body FROM preparation_image_jobs WHERE user_id=? AND client_id=? AND project_id=? AND source_version=? ORDER BY rowid')
        .all(owner, client, projectId, version) as { body: string }[]
    ).map(r => JSON.parse(r.body));
  }
```
6) `runImage` 의 `deps` 에서 `checkText` 를 받을 수 있게 `ImageDeps` 에 추가(이 Task 에서는 저장만, 판정 사용은 Task 6):
```ts
  checkText?: (data: string) => Promise<TextCheck>;
```

- [ ] **Step 4: 통과 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts tests/cora-preparation-images.test.ts`
Expected: 새 시험 PASS, 기존 이미지 시험 전부 PASS(백업·복원·계정 삭제 시험 포함).

- [ ] **Step 5: 커밋**

```bash
git add lib/cora/preparation-images.ts tests/cora-photo-batch.test.ts
git commit -m "Migrate image jobs to per-card rows (batch_id, slide_id) without cascading attempts"
```

---

### Task 4: 그림 모델 선택과 모델별 비용 상한

**Files:**
- Modify: `lib/cora/preparation-images.ts` (`imageCapabilities`, `falImageGenerator`, `runImage` 생성기 호출)
- Modify (append): `tests/cora-photo-batch.test.ts`

**Interfaces:**
- Produces: `IMAGE_MODELS: Record<string, { key: string; label: string }>`; `imageCapabilities(env)` 가 `model` 에 선택 모델을 담음; `falImageGenerator(prompt, signal, transport?, model = FLUX_DEV)`

- [ ] **Step 1: 실패하는 시험 추가**

```ts
import { imageCapabilities, falImageGenerator } from '../lib/cora/preparation-images';
const live = { CORA_IMAGE_ENABLED: '1', FAL_KEY: 'k', CORA_IMAGE_COST_VERIFIED: '1', CORA_IMAGE_QUOTE_REFERENCE: '운영자 견적 2026-10', CORA_IMAGE_DAILY_CAP_KRW: '1000' };

test('모델 선택: 기본 FLUX, 허용 목록 밖은 꺼짐, 모델별 상한이 있어야 켜짐', () => {
  assert.equal(imageCapabilities({ ...live, CORA_IMAGE_UNIT_CAP_KRW: '50' }).model, 'fal-ai/flux/dev');
  assert.equal(imageCapabilities({ ...live, CORA_IMAGE_UNIT_CAP_KRW: '50' }).enabled, true);
  assert.equal(imageCapabilities({ ...live, CORA_IMAGE_UNIT_CAP_KRW__FLUX_DEV: '40' }).unitCapKRW, 40);
  const gpt = { ...live, CORA_IMAGE_MODEL: 'openai/gpt-image-2.5' };
  assert.equal(imageCapabilities({ ...gpt, CORA_IMAGE_UNIT_CAP_KRW: '50' }).enabled, false, '공통 상한만으로는 gpt 를 켜지 않는다');
  const on = imageCapabilities({ ...gpt, CORA_IMAGE_UNIT_CAP_KRW__GPT_IMAGE: '120', CORA_IMAGE_DAILY_CAP_KRW: '1000' });
  assert.equal(on.enabled, true); assert.equal(on.model, 'openai/gpt-image-2.5'); assert.equal(on.unitCapKRW, 120);
  const bad = imageCapabilities({ ...live, CORA_IMAGE_MODEL: 'some/other', CORA_IMAGE_UNIT_CAP_KRW: '50' });
  assert.equal(bad.enabled, false); assert.match(bad.reason, /허용/);
});

test('fal 생성기는 선택한 모델 경로로 호출한다', async () => {
  const prior = process.env.FAL_KEY; process.env.FAL_KEY = 'synthetic-key';
  try {
    const seen: string[] = [];
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#112233' } }).png().toBuffer();
    const transport: typeof fetch = async (url, opts) => { seen.push(String(url)); if (String(url).startsWith('https://fal.run/')) return Response.json({ images: [{ url: 'https://v3.fal.media/x.png' }], has_nsfw_concepts: [false] }); return new Response(png, { headers: { 'content-type': 'image/png' } }); };
    const out = await falImageGenerator('합성', new AbortController().signal, transport, 'openai/gpt-image-2.5');
    assert.ok(seen[0].includes('openai/gpt-image-2.5'), seen[0]);
    assert.equal(out.model, 'openai/gpt-image-2.5');
  } finally { if (prior === undefined) delete process.env.FAL_KEY; else process.env.FAL_KEY = prior; }
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts`
Expected: FAIL — `bad.enabled` 가 true, 또는 모델 경로 불일치.

- [ ] **Step 3: 구현**

1) `imageCapabilities` 위에:
```ts
/** 허용 모델과 모델별 상한 환경변수 키. 실제 호출 전 운영자가 모델별 견적을 확인해야 켜진다. */
export const IMAGE_MODELS: Record<string, { key: string; label: string }> = {
  [FLUX_DEV]: { key: 'FLUX_DEV', label: 'FLUX dev' },
  'openai/gpt-image-2.5': { key: 'GPT_IMAGE', label: 'gpt-image' },
};
```
2) `imageCapabilities` 의 시뮬레이션 분기 뒤 부분을 다음으로 교체:
```ts
  const model = env.CORA_IMAGE_MODEL?.trim() || FLUX_DEV, info = IMAGE_MODELS[model];
  if (!info)
    return { enabled: false, simulation: false, provider: 'fal', model, unitCapKRW: null, dailyCapKRW: 0, dailyImages: 3,
      reason: `허용되지 않은 이미지 모델입니다(${model}). 허용: ${Object.keys(IMAGE_MODELS).join(', ')}` };
  const quote = Number(env[`CORA_IMAGE_UNIT_CAP_KRW__${info.key}`] ?? (model === FLUX_DEV ? env.CORA_IMAGE_UNIT_CAP_KRW : undefined)),
    daily = Number(env.CORA_IMAGE_DAILY_CAP_KRW),
    verified = env.CORA_IMAGE_COST_VERIFIED === '1' && !!env.CORA_IMAGE_QUOTE_REFERENCE?.trim();
  const enabled = env.CORA_IMAGE_ENABLED === '1' && !!env.FAL_KEY?.trim() && verified &&
    Number.isSafeInteger(quote) && quote > 0 && Number.isSafeInteger(daily) && daily >= quote;
  return {
    enabled, simulation: false, provider: 'fal', model,
    unitCapKRW: enabled ? quote : null, dailyCapKRW: enabled ? daily : 0, dailyImages: 3,
    reason: enabled
      ? `${info.label} · 운영자가 확인한 비용 상한으로 예약합니다. 실제 청구액이 없으면 예약을 유지합니다.`
      : '외부 이미지 생성 비활성 · 공급사 비용 상한·권한 설정 확인 전에는 호출하지 않습니다.',
  };
```
(기존 반환 구조와 문구 형식을 유지. 기존 시험의 `reason` 비교가 있으면 그 시험이 기대하는 문구를 확인하고 비활성 문구는 그대로 둔다.)
3) `falImageGenerator` 시그니처와 호출:
```ts
export async function falImageGenerator(prompt: string, signal: AbortSignal, transport?: typeof fetch, model: string = FLUX_DEV): Promise<ImageResult> {
  const result = await textToImage({ prompt, imageSize: 'square_hd', numImages: 1 }, { model, signal, transport });
  const index = result.images.findIndex((_, i) => result.nsfw[i] === false);
  if (index < 0) throw new Error('공급사 안전 확인을 통과한 이미지가 없습니다.');
  const image = await providerImageBytes(result.images[index].url, transport, signal);
  return { data: `data:${image.type};base64,${image.bytes.toString('base64')}`, provider: 'fal', model, actualCostKRW: null };
}
```
4) `runImage` 의 생성기 선택을:
```ts
    const result = await (deps.generate ?? (cap.simulation ? syntheticGenerator : (p: string, sig: AbortSignal) => falImageGenerator(p, sig, undefined, cap.model)))(
```

- [ ] **Step 4: 통과 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts tests/cora-preparation-images.test.ts`
Expected: 전부 PASS. `lib/core/fal.ts` 의 `textToImage` 가 `opts.model` 로 `https://fal.run/<model>` 을 만드는지 확인(아니면 그 함수의 모델 사용부를 읽고 맞춘다).

- [ ] **Step 5: 커밋**

```bash
git add lib/cora/preparation-images.ts tests/cora-photo-batch.test.ts
git commit -m "Allow image model selection with per-model operator cost caps"
```

---

### Task 5: 사진 계획 서비스(계획 AI 호출·합성 계획기)

**Files:**
- Create: `lib/cora/photo-plan-service.ts`
- Modify (append): `tests/cora-photo-batch.test.ts`

**Interfaces:**
- Consumes: `planPrompt`, `parsePlan`, `PlanCheck`(Task 1); `meteredGenerate`, `AiResult`(lib/cora/ai-budget); `imageCapabilities`(Task 4)
- Produces:
  - `planPhotos(s: CoraStore, actor: string, client: string, itemId: string, version: number, deps: { generate: (owner: string, prompt: string) => Promise<AiResult> }): Promise<PlanCheck>`
  - `syntheticPlanner(slideCount: number): (owner: string, prompt: string) => Promise<AiResult>` (루프백 합성 모드 전용)
  - `planContext(s, owner, client, itemId, version): { project: Project; rules: BrandRules }` (Task 6 공유)

- [ ] **Step 1: 실패하는 시험 추가**

```ts
import { planPhotos, syntheticPlanner } from '../lib/cora/photo-plan-service';
import { AiCallError } from '../lib/cora/ai-budget';
const planJson = (cards: number[]) => JSON.stringify({ style: 'ink-watercolor', characters: '', slots: cards.map(card => ({ card, scene: `별을 보는 장면 카드 ${['일', '이', '삼', '사', '오'][card - 1]}` })) });

test('계획: 소유자만, AI 1회 정산, 정상 계획 반환', async () => {
  const f = await setup();
  try {
    const before = f.s.generationCount(f.u.id);
    const r = await planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version, { generate: async () => ({ text: planJson([1, 3, 5]), provider: 'synthetic', model: 'test', cost: null }) });
    assert.deepEqual(r.plan?.slots.map(s => s.card), [1, 3, 5]);
    assert.equal(f.s.generationCount(f.u.id), before + 1);
    await assert.rejects(planPhotos(f.s, f.editor.id, f.c.id, f.item.id, f.item.project!.version, { generate: async () => { throw new Error('no'); } }), /소유자|NOT_FOUND/);
  } finally { f.s.close(); }
});

test('계획: 깨진 답은 계획 없음과 이유, 보내지 않은 호출은 한도를 쓰지 않음, 버전이 다르면 CONFLICT', async () => {
  const f = await setup();
  try {
    const bad = await planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version, { generate: async () => ({ text: '못 짰습니다', provider: 'synthetic', model: 'test', cost: null }) });
    assert.equal(bad.plan, null); assert.match(bad.reason, /JSON/);
    const before = f.s.generationCount(f.u.id);
    await assert.rejects(planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version, { generate: async () => { throw new AiCallError('busy', false); } }));
    assert.equal(f.s.generationCount(f.u.id), before);
    await assert.rejects(planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version + 1, { generate: async () => ({ text: planJson([1, 2, 3]), provider: 's', model: 't', cost: null }) }), /CONFLICT/);
  } finally { f.s.close(); }
});

test('합성 계획기는 표지 포함 3장, 숫자 없는 장면을 만든다', async () => {
  const r = await syntheticPlanner(5)('owner', 'prompt');
  const p = JSON.parse(r.text);
  assert.equal(p.slots.length, 3); assert.equal(p.slots[0].card, 1);
  assert.ok(p.slots.every((s: { scene: string }) => !/[0-9]/.test(s.scene)));
  assert.equal(r.provider, 'synthetic');
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts`
Expected: FAIL — `Cannot find module '../lib/cora/photo-plan-service'`

- [ ] **Step 3: 구현** — `lib/cora/photo-plan-service.ts`

```ts
import type { CoraStore } from './store';
import type { Project } from './model';
import type { BrandRules } from './brand-rules';
import { preparationModules } from './preparation-service';
import { meteredGenerate, type AiResult } from './ai-budget';
import { planPrompt, parsePlan, PHOTO_STYLES, type PlanCheck } from './photo-plan';

/** 계획·묶음 예약이 공유하는 입력 확인. 소유자·저장본 버전·AI 사진 방식을 확인한다. */
export function planContext(s: CoraStore, owner: string, client: string, itemId: string, version: number): { project: Project; rules: BrandRules } {
  const { p } = preparationModules(s);
  const item = p.item(owner, client, itemId), project = item?.projectId ? s.get(owner, item.projectId) : null;
  if (!project || project.clientId !== client) throw new Error('NOT_FOUND');
  if (!Number.isSafeInteger(version) || project.version !== version) throw new Error('CONFLICT');
  if (project.productionRequest?.photos.mode !== 'generate') throw new Error('저장한 이번 제작 요청에서 AI 생성 방식을 선택해 주세요.');
  return { project, rules: s.clients.rules(owner, client) };
}

export async function planPhotos(
  s: CoraStore, actor: string, client: string, itemId: string, version: number,
  deps: { generate: (owner: string, prompt: string) => Promise<AiResult> },
): Promise<PlanCheck> {
  const ctx = s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('소유자만 사진 계획을 만들 수 있습니다.');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    return { owner, project, rules };
  });
  const prompt = planPrompt(ctx.project.slides, ctx.rules);
  const r = await meteredGenerate(s, ctx.owner, { title: '사진 계획', clientId: client, data: { projectId: ctx.project.id, version } },
    () => deps.generate(ctx.owner, prompt));
  return parsePlan(r.text, ctx.project.slides.length, ctx.rules);
}

/** 루프백 합성 검수 전용. 외부 호출 없이 표지·가운데·마지막 앞 카드에 숫자 없는 장면을 둔다. */
export function syntheticPlanner(slideCount: number) {
  return async (_owner: string, _prompt: string): Promise<AiResult> => {
    const cards = [...new Set([1, Math.max(2, Math.ceil(slideCount / 2)), Math.max(3, slideCount - 1)])].filter(c => c <= slideCount);
    while (cards.length < 3) cards.push(cards.length + 1);
    return {
      text: JSON.stringify({ style: PHOTO_STYLES[1].id, characters: '합성 인물: 남색 외투, 노란 목도리',
        slots: cards.slice(0, 3).map(card => ({ card, scene: '합성 검수용 장면, 밤하늘 아래 조용한 공원' })) }),
      provider: 'synthetic', model: 'local-plan-fixture', cost: 0,
    };
  };
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts`
Expected: PASS. `s.generationCount` 가 없다는 오류면 `lib/cora/store.ts` 에서 하루 생성 횟수를 세는 메서드 이름을 찾아(`grep -n "generationCount" lib/cora/store.ts`) 시험을 그 이름으로 맞춘다.

- [ ] **Step 5: 커밋**

```bash
git add lib/cora/photo-plan-service.ts tests/cora-photo-batch.test.ts
git commit -m "Add metered photo planning service and loopback synthetic planner"
```

---

### Task 6: 묶음 예약·글자 검사 저장·적용 조건

**Files:**
- Modify: `lib/cora/preparation-images.ts` (`enqueueBatch` 신규, `runImage` 글자 검사, `applyImage` 조건)
- Modify (append): `tests/cora-photo-batch.test.ts`

**Interfaces:**
- Consumes: `planContext`(Task 5), `validatePlan`, `imagePrompt`, `PhotoPlan`(Task 1), `checkImageText`, `TextCheck`(Task 2), `PreparedImageStore.batch`, `cost`(Task 3)
- Produces:
  - `enqueueBatch(s, actor, client, itemId, version, plan: PhotoPlan, deps?: { capabilities?: ImageCapabilities; env?: Record<string,string|undefined>; now?: () => number }): { jobs: ImageJob[]; reused: boolean; dropped: { card: number; reason: string }[] }`
  - `applyImage(s, actor, client, id, confirmNoText = false)`

- [ ] **Step 1: 실패하는 시험 추가**

```ts
import { enqueueBatch, applyImage } from '../lib/cora/preparation-images';
import { photoModules } from '../lib/cora/photo-assets';
const plan = (cards: number[], scene = '밤하늘 아래 망원경') => ({ style: 'ink-watercolor', characters: '', slots: cards.map(card => ({ card, scene })) });
const allow = (f: Awaited<ReturnType<typeof setup>>, assetId: string) => { const a = photoModules(f.s).get(f.u.id, f.c.id, assetId)!; photoModules(f.s).rights(f.u.id, f.c.id, a.id, a.version, 'allowed', '합성 검수 이미지', f.u.id); };

test('묶음 예약: 카드마다 작업, 지시문에 계획 장면, 같은 저장본 재요청은 재사용', async () => {
  const f = await setup();
  try {
    const v = f.item.project!.version, r = enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, v, plan([1, 3, 5]), { capabilities: cap });
    assert.equal(r.jobs.length, 3);
    assert.equal(new Set(r.jobs.map(j => j.batchId)).size, 1);
    assert.deepEqual(r.jobs.map(j => j.slideId), [0, 2, 4].map(i => f.item.project!.slides[i].id));
    assert.ok(r.jobs.every(j => j.prompt.includes('밤하늘 아래 망원경') && j.plan?.style === 'ink-watercolor'));
    assert.equal(enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, v, plan([1, 2, 3]), { capabilities: cap }).reused, true);
  } finally { f.s.close(); }
});

test('묶음 예약: 고친 계획도 다시 검증(숫자 장면 제거, 표지 제외 거절), 버전 다르면 CONFLICT', async () => {
  const f = await setup();
  try {
    const v = f.item.project!.version;
    const mixed = { ...plan([1, 3, 5]), slots: [{ card: 1, scene: '밤하늘' }, { card: 3, scene: '달력 25일' }, { card: 5, scene: '공원' }] };
    const r = enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, v, mixed, { capabilities: cap });
    assert.equal(r.jobs.length, 2); assert.deepEqual(r.dropped.map(d => d.card), [3]);
    const g = await setup();
    try {
      assert.throws(() => enqueueBatch(g.s, g.u.id, g.c.id, g.item.id, g.item.project!.version, plan([2, 3, 4]), { capabilities: cap }), /표지/);
      assert.throws(() => enqueueBatch(g.s, g.u.id, g.c.id, g.item.id, g.item.project!.version + 1, plan([1, 2, 3]), { capabilities: cap }), /CONFLICT/);
      assert.throws(() => enqueueBatch(g.s, g.editor.id, g.c.id, g.item.id, g.item.project!.version, plan([1, 2, 3]), { capabilities: cap }), /소유자|NOT_FOUND/);
    } finally { g.s.close(); }
  } finally { f.s.close(); }
});

test('묶음 예약: 요청 예산·하루 한도를 넘으면 한 장도 예약하지 않는다', async () => {
  const small = await setup(':memory:', 250);
  try {
    assert.throws(() => enqueueBatch(small.s, small.u.id, small.c.id, small.item.id, small.item.project!.version, plan([1, 3, 5]), { capabilities: cap }), /IMAGE_BUDGET/);
    assert.equal(imageState(small.s, small.u.id, small.c.id).jobs.length, 0);
  } finally { small.s.close(); }
  const f = await setup();
  try {
    const one = enqueueImage(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version).job;
    await runImage(f.s, f.u.id, f.c.id, one.id, true, { capabilities: { ...cap, dailyCapKRW: 300 }, generate: result, checkText: async () => ({ status: 'clean' }) });
    // 같은 소유자의 다른 저장본: 하루 300원 중 60원 사용(실청구), 남은 240 < 100×3
    preparationAction(f.s, f.u.id, { action: 'edit', clientId: f.c.id, itemId: f.item.id, version: f.item.project!.version, patch: { caption: '새 저장본' } });
    const v2 = preparationState(f.s, f.u.id, f.c.id).items[0].project!.version;
    assert.throws(() => enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, v2, plan([1, 3, 5]), { capabilities: { ...cap, dailyCapKRW: 300 } }), /IMAGE_BUDGET/);
  } finally { f.s.close(); }
});

test('글자 검사: text 는 적용 불가, 나머지 장은 적용 가능, unchecked 는 확인 체크 필요', async () => {
  const f = await setup();
  try {
    const jobs = enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version, plan([1, 3, 5]), { capabilities: cap }).jobs;
    const checks = [{ status: 'text', text: 'SALE 50%' }, { status: 'clean' }, { status: 'unchecked' }] as const;
    const done = [];
    for (const [i, j] of jobs.entries()) done.push((await runImage(f.s, f.u.id, f.c.id, j.id, true, { capabilities: cap, generate: result, checkText: async () => checks[i] })).job);
    assert.deepEqual(done.map(j => j.textCheck?.status), ['text', 'clean', 'unchecked']);
    for (const j of done) allow(f, j.assetId);
    assert.throws(() => applyImage(f.s, f.u.id, f.c.id, done[0].id), /글자/);
    const second = applyImage(f.s, f.u.id, f.c.id, done[1].id);
    assert.ok('project' in second && second.project);
    assert.throws(() => applyImage(f.s, f.u.id, f.c.id, done[2].id), /확인/);
  } finally { f.s.close(); }
});
```

> 세 번째 장은 두 번째 장 적용으로 저장본 버전이 올라가 `STALE_IMAGE` 가 먼저 날 수 있다. 그 경우 시험 마지막 줄은 `/확인|STALE/` 로 기대하고, `unchecked` + `confirmNoText` 적용 성공은 별도 시험(아래)으로 확인한다.

```ts
test('unchecked 는 확인 체크로 적용된다', async () => {
  const f = await setup();
  try {
    const [j] = enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, f.item.project!.version, plan([1, 3, 5]), { capabilities: cap }).jobs;
    const done = (await runImage(f.s, f.u.id, f.c.id, j.id, true, { capabilities: cap, generate: result, checkText: async () => ({ status: 'unchecked' }) })).job;
    allow(f, done.assetId);
    assert.throws(() => applyImage(f.s, f.u.id, f.c.id, done.id), /확인/);
    assert.ok('project' in applyImage(f.s, f.u.id, f.c.id, done.id, true));
  } finally { f.s.close(); }
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts`
Expected: FAIL — `enqueueBatch` 없음.

- [ ] **Step 3: 구현** — `lib/cora/preparation-images.ts`

1) import 추가:
```ts
import { checkImageText } from './image-text-check';
import { validatePlan, imagePrompt, type PhotoPlan } from './photo-plan';
import { planContext } from './photo-plan-service';
```
(순환 import 주의: `photo-plan-service.ts` 는 `preparation-images.ts` 를 import 하지 않는다 — Task 5 코드 확인.)

2) `enqueueImage` 아래에 `enqueueBatch`:
```ts
export function enqueueBatch(
  s: CoraStore, actor: string, client: string, itemId: string, version: number, plan: PhotoPlan,
  deps: { capabilities?: ImageCapabilities; env?: Record<string, string | undefined>; now?: () => number } = {},
) {
  const images = imageModules(s), { p } = preparationModules(s), now = (deps.now ?? Date.now)();
  const cap = deps.capabilities ?? imageCapabilities(deps.env);
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('소유자만 이미지 생성 요청을 만들 수 있습니다.');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    const prior = images.batch(owner, client, project.id, version);
    if (prior.length) return { jobs: prior, reused: true, dropped: [] };
    const checked = validatePlan(plan, project.slides.length, rules);
    if (!checked.plan) throw new Error('사진 계획을 확인해 주세요: ' + checked.reason);
    if (!cap.enabled || cap.unitCapKRW === null) throw new Error('IMAGE_DISABLED');
    const r = project.productionRequest!, n = checked.plan.slots.length, need = cap.unitCapKRW * n;
    const day = images.cost(owner, undefined, now - 86400000), item = p.item(owner, client, itemId)!;
    const run = images.cost(owner, item.runId, 0);
    if (need + run.cost > r.photos.maxCostKRW || day.cost + need > cap.dailyCapKRW || day.calls + n > cap.dailyImages) throw new Error('IMAGE_BUDGET');
    const batchId = randomUUID();
    const jobs = checked.plan.slots.map(slot => images.reserve(owner, {
      id: randomUUID(), clientId: client, itemId, projectId: project.id, version, brandVersion: rules.version, runId: item.runId,
      actorId: actor, requestHash: requestHash(project), slideId: project.slides[slot.card - 1].id,
      prompt: imagePrompt(checked.plan!, slot, rules), budgetKRW: r.photos.maxCostKRW, state: 'queued', attempt: 0,
      started: 0, created: now, assetId: '', error: '', batchId,
      plan: { style: checked.plan!.style, scene: slot.scene, characters: checked.plan!.characters },
    }));
    return { jobs, reused: false, dropped: checked.dropped };
  });
}
```
(`brandVersion` 은 기존 `enqueueImage` 와 같이 `s.clients.rules(owner, client).version` — `planContext` 가 돌려준 `rules.version` — 을 쓴다.)

3) `runImage` 에서 `data = await normalizePhoto(result.data);` 다음 줄에:
```ts
    const textCheck = await (deps.checkText ?? checkImageText)(data);
```
그리고 `images.put(owner, { ...j, state: 'ready', assetId: asset.id, error: ... })` 를:
```ts
        job: images.put(owner, {
          ...j,
          state: 'ready',
          assetId: asset.id,
          textCheck,
          error: textCheck.status === 'text'
            ? '그림 안에 글자·숫자가 보여 적용할 수 없습니다. 다시 시도해 주세요.'
            : '사용 권리와 사실 적합성을 확인한 뒤 지정 카드에 적용하세요.',
        }),
```
4) `applyImage` 시그니처와 조건:
```ts
export function applyImage(s: CoraStore, actor: string, client: string, id: string, confirmNoText = false) {
```
그리고 `if (j.state !== 'ready') throw ...` 다음에:
```ts
    if (j.textCheck?.status === 'text') throw new Error('그림 속 글자가 있어 적용할 수 없습니다. 다시 시도해 주세요.');
    if ((j.textCheck?.status ?? 'unchecked') === 'unchecked' && !confirmNoText)
      throw new Error('그림 속 글자 없음 확인이 필요합니다(자동 글자 검사를 하지 못했습니다).');
```
5) `changeImage` 의 retry 에서 `textCheck` 를 지운다: `{ ...j, state: 'queued', error: '', assetId: '', actorId: actor, textCheck: undefined }`.

- [ ] **Step 4: 통과 확인**

Run: `npx tsx --test tests/cora-photo-batch.test.ts tests/cora-preparation-images.test.ts tests/cora-preparation-photos-ui.test.ts`
Expected: 전부 PASS. 기존 시험의 `applyImage(...)` 가 "확인" 오류로 실패하면, 그 시험이 `runImage` 에 `checkText` 없이 실제 OCR 을 탄 결과(`clean`)인지 확인한다. OCR 실행 파일이 없는 환경이면 `unchecked` 라 실패하므로, 해당 기존 시험 호출에 `checkText: async () => ({ status: 'clean' })` 를 넣는다(기존 동작 의미 유지).

- [ ] **Step 5: 커밋**

```bash
git add lib/cora/preparation-images.ts tests/cora-photo-batch.test.ts tests/cora-preparation-images.test.ts
git commit -m "Batch image reservation per planned card, text check on results, apply gating"
```

---

### Task 7: API 동작 추가

**Files:**
- Modify: `app/api/cora/preparation-images/route.ts`

**Interfaces:**
- Consumes: `planPhotos`, `syntheticPlanner`(Task 5), `enqueueBatch`, `applyImage`(Task 6), `generateText`(lib/cora/gateway), `imageCapabilities`
- Produces: POST `action: 'plan'` → `PlanCheck`; `action: 'enqueueBatch'` (`plan`) → `{ jobs, reused, dropped }`; `action: 'apply'` 에 `confirmNoText`

- [ ] **Step 1: 구현**

import 줄을:
```ts
import { imageState, enqueueImage, enqueueBatch, runImage, changeImage, applyImage, imageCapabilities } from '@/lib/cora/preparation-images';
import { planPhotos, syntheticPlanner } from '@/lib/cora/photo-plan-service';
import { generateText } from '@/lib/cora/gateway';
import { AiBudgetError } from '@/lib/cora/ai-budget';
```
POST 분기에 (`enqueue` 분기 앞):
```ts
    if (b.action === 'plan') {
      const simulation = imageCapabilities().simulation;
      const project = s.get(u.id, String(b.projectId ?? ''));
      const generate = simulation ? syntheticPlanner(project?.slides.length ?? 5) : (owner: string, prompt: string) => generateText(owner, prompt, 'json');
      return json(await planPhotos(s, u.id, b.clientId, b.itemId, b.version, { generate }));
    }
    if (b.action === 'enqueueBatch') return json(enqueueBatch(s, u.id, b.clientId, b.itemId, b.version, b.plan));
```
`apply` 분기를:
```ts
    if (b.action === 'apply') return json(applyImage(s, u.id, b.clientId, b.id, b.confirmNoText === true));
```
`fail()` 에 `AiBudgetError` 처리(맨 앞):
```ts
  if (e instanceof AiBudgetError) return json({ error: e.message }, e.status);
```
(`AiBudgetError` 에 `status` 필드가 있는지 `lib/cora/ai-budget.ts` 27행 클래스에서 확인. 없으면 429.)

- [ ] **Step 2: 타입 검사**

Run: `npx tsc --noEmit`
Expected: 오류 없음.

- [ ] **Step 3: 관련 시험**

Run: `npx tsx --test tests/cora-photo-batch.test.ts tests/cora-preparation-images.test.ts tests/cora-preparation-photos-ui.test.ts`
Expected: PASS.

- [ ] **Step 4: 커밋**

```bash
git add app/api/cora/preparation-images/route.ts
git commit -m "Image API: plan and enqueueBatch actions, apply confirmNoText"
```

---

### Task 8: 화면(계획·묶음·검사·적용)

**Files:**
- Modify: `components/cora/preparation-photos.tsx`

**Interfaces:**
- Consumes: API 동작(Task 7), `ImageJob.batchId/plan/textCheck`, `PHOTO_STYLES`(Task 1)

- [ ] **Step 1: 파일을 읽고 아래를 추가한다** (기존 줄 스타일 — 한 줄 JSX — 를 따른다)

1) import:
```tsx
import {PHOTO_STYLES,type PhotoPlan} from '@/lib/cora/photo-plan';
```
2) 상태(기존 `useState` 선언 줄 아래 새 줄):
```tsx
 const [plan,setPlan]=useState<PhotoPlan|null>(null),[planNote,setPlanNote]=useState(''),[noText,setNoText]=useState<Record<string,boolean>>({});
 useEffect(()=>{setPlan(null);setPlanNote('');},[project?.id,project?.version]);
```
3) "이번 이미지 생성 요청" 블록(`aria-label="이번 이미지 생성 작업"`) 안, 동의 체크박스 바로 앞에 계획 영역:
```tsx
 {owner&&itemId&&project&&!images?.jobs.some(j=>j.projectId===project.id&&j.version===project.version)&&<div aria-label="사진 계획" className="grid gap-2 rounded border p-3">
  <button disabled={busy||dirty} onClick={()=>void act(async current=>{const v=await imageCall({action:'plan',itemId,version:project.version,projectId:project.id});if(!current())return;setPlan(v.plan);setPlanNote(v.plan?(v.dropped?.length?'규칙에 걸려 뺀 카드: '+v.dropped.map((d:{card:number;reason:string})=>d.card+'번('+d.reason+')').join(', '):''):'계획을 쓰지 못했습니다: '+v.reason+' · 계획 없이 1장 생성할 수 있습니다.');})}>사진 계획 만들기</button>
  {planNote&&<p className="text-xs">{planNote}</p>}
  {plan&&<><p className="text-sm">화풍: {PHOTO_STYLES.find(s=>s.id===plan.style)?.name}{plan.characters&&' · 등장인물: '+plan.characters}</p>
   {plan.slots.map((sl,i)=><label key={sl.card} className="grid gap-1 text-sm">카드 {sl.card} 장면<textarea aria-label={'카드 '+sl.card+' 장면'} value={sl.scene} disabled={busy} onChange={e=>setPlan({...plan,slots:plan.slots.map((x,k)=>k===i?{...x,scene:e.target.value}:x)})}/>{sl.card!==1&&<button disabled={busy||plan.slots.length<=2} onClick={()=>setPlan({...plan,slots:plan.slots.filter((_,k)=>k!==i)})}>이 카드 빼기</button>}</label>)}
   <p className="text-xs">예상 예약 비용 {images?.capabilities.unitCapKRW!=null?(images.capabilities.unitCapKRW*plan.slots.length).toLocaleString()+'원':'설정 확인 필요'} · {plan.slots.length}장</p>
   <button disabled={busy||dirty||!images?.capabilities.enabled} onClick={()=>void act(async current=>{const v=await imageCall({action:'enqueueBatch',itemId,version:project.version,plan});if(!current())return;setPlan(null);setPlanNote(v.dropped?.length?'규칙에 걸려 뺀 카드: '+v.dropped.map((d:{card:number})=>d.card+'번').join(', '):'');await loadImages();})}>묶음 이미지 요청 만들기</button></>}
 </div>}
```
4) 작업 카드(`images?.jobs.filter(j=>j.projectId===project.id).map(j=><article ...`) 의 첫 `<p>` 안 맨 앞에 카드 번호를 붙인다:
```tsx
{'카드 '+(project.slides.findIndex(s=>s.id===j.slideId)+1)+' · '}
```
그리고 그 `<p>` 다음에 검사 결과:
```tsx
{j.plan&&<p className="text-xs">장면: {j.plan.scene}</p>}{j.textCheck&&<p className="text-xs">그림 속 글자 검사: {({clean:'글자 없음',text:'글자 있음 · 적용 불가'+(j.textCheck.text?' ('+j.textCheck.text+')':''),unchecked:'자동 검사 못 함 · 적용 전 직접 확인'} as Record<string,string>)[j.textCheck.status]}</p>}
{j.state==='ready'&&j.textCheck?.status!=='clean'&&j.textCheck?.status!=='text'&&<label className="flex items-start gap-2 text-xs"><input type="checkbox" aria-label={'카드 '+(project.slides.findIndex(s=>s.id===j.slideId)+1)+' 그림 속 글자 없음 확인'} checked={!!noText[j.id]} onChange={e=>setNoText({...noText,[j.id]:e.target.checked})}/>그림 안에 글자·숫자가 없음을 확인했습니다.</label>}
```
5) 적용 버튼의 호출을 `imageCall({action:'apply',id:j.id,confirmNoText:!!noText[j.id]})` 로 바꾸고, `disabled` 조건에 `||j.textCheck?.status==='text'` 를 더한다.
6) 대기 작업 실행 버튼(`j.state==='queued'`)은 그대로 둔다 — 묶음은 카드별 버튼으로 한 장씩 실행(기존 `IMAGE_BUSY` 로 동시 실행 차단).

- [ ] **Step 2: 타입 검사와 기존 UI 시험**

Run: `npx tsc --noEmit && npx tsx --test tests/cora-preparation-photos-ui.test.ts`
Expected: 오류 없음, PASS. UI 시험이 버튼 문구·순서에 의존해 실패하면 기존 문구를 바꾸지 않았는지 확인한다(새 요소는 추가만).

- [ ] **Step 3: 커밋**

```bash
git add components/cora/preparation-photos.tsx
git commit -m "Prepare photos UI: plan, edit, batch request, per-card text check and apply"
```

---

### Task 9: 합성 모드 실제 화면 확인과 전체 검증

**Files:** 없음(검증). 필요 시 `.claude/launch.json`(이 Mac 전용, 커밋하지 않음)

- [ ] **Step 1: 빌드와 합성 모드 서버**

```bash
cd Cora/apps/trend-hub && npm run build
CORA_PRODUCT_MODE=focused CORA_SCHEDULER=0 CORA_SCHEDULER_AI=0 CORA_PYTHON=/usr/bin/false CORA_IMAGE_TEST_ONLY=1 CORA_ORIGIN=http://127.0.0.1:3212 CORA_DATA_DIR=/private/tmp/claude-501/cora-run/photo-demo NEXT_TELEMETRY_DISABLED=1 npx next start -H 127.0.0.1 -p 3212
```
Expected: `/prepare` 열림. (`CORA_IMAGE_TEST_ONLY=1` + 루프백 `CORA_ORIGIN` 에서만 합성 이미지·합성 계획기가 쓰인다 — 외부 호출 없음.)

- [ ] **Step 2: 브라우저에서 흐름 확인** (앱 브라우저 창)

합성 계정(이 로컬 데이터 폴더 전용)으로 가입 → 고객사 등록(브랜드 규칙 입력) → 소재 입력 → 제작 요청에서 사진 "AI 생성" 선택·최대 비용 400 → 후보 만들기(계획 AI 가 아닌 기존 준비 생성은 `CORA_PYTHON=/usr/bin/false` 라 실패할 수 있다 — 그 경우 준비 단계는 기존 시험 fixture 처럼 합성 생성이 필요하므로, `CORA_IMAGE_TEST_ONLY` 와 같은 조건의 기존 합성 준비 경로가 있는지 `grep -n "TEST_ONLY" lib/cora/preparation-service.ts` 로 확인하고, 없으면 이 단계를 `tests/cora-preparation-photos-ui.test.ts` 의 JSDOM 흐름에 "사진 계획 만들기 → 묶음 요청 → 카드별 실행 → 글자 검사 표시 → 적용" 시험을 추가하는 것으로 대신한다).
확인할 것: 계획(카드 3장·화풍·장면) 표시, 장면 수정·카드 빼기, 묶음 요청 후 카드별 작업 3개, 실행 후 글자 검사 표시, 권리 허용 후 적용 시 카드 그림에 사진 칸 표시.

- [ ] **Step 3: 전체 검증**

Run: `npx tsc --noEmit && npm test 2>&1 | tail -5`
Expected: 타입 오류 없음. 실패는 기존 Pillow 의존 4개(FFmpeg·Shorts)뿐.

- [ ] **Step 4: 기록 커밋** (시험 추가가 있었으면)

```bash
git add tests
git commit -m "Prepare photo planning: UI flow regression"
```

- [ ] **Step 5: 실제 호출은 하지 않는다**

완성 보고에 "실제 유료 호출 1회(한 브랜드 3~4장) 비교는 비용 고지·동의 후" 를 다음 단계로 적는다.
