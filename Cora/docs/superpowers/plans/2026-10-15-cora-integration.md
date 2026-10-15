# 교수님 Cora·유비 Cora 통합 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 교수님 `cora/founder-work`에 내 기능(인사이트·영상 편집기·카드 편집 확장·사진 계획)을 합치고, 겹치는 영상 렌더는 내 렌더러 하나로 바꾸며, 내 코드는 `features/` 구조와 위키 원칙에 맞춘다.

**Architecture:** 교수님 클론의 `cora/yubi-integration` 브랜치에서 내 브랜치 둘을 합친 뒤, 내 코드를 `apps/trend-hub/features/<기능>/`으로 옮긴다. 다른 코드는 각 기능의 `index.ts`만 부른다. 교수님 카드→MP4·제작 결과 영상·글자 모션은 `features/video`의 카드 영상 어댑터로 바꾸고 교수님 렌더 함수는 지운다.

**Tech Stack:** Next.js 15, TypeScript strict, node:sqlite(CoraStore 모듈), sharp, FFmpeg, opentype.js, `tsx --test`.

**Spec:** `Cora/docs/superpowers/specs/2026-10-15-cora-integration-design.md`

## Global Constraints

- 작업 폴더: `~/Projects/cora-merge/professor`(브랜치 `cora/yubi-integration`). 사진 계획 원본: `~/Projects/cora-merge/mine`(`task/prepare-photo-planning`).
- 앱 루트: `Cora/apps/trend-hub`. 아래 경로는 따로 적지 않으면 앱 루트 기준.
- 명령은 앱 루트에서: `npx tsc --noEmit -p .`, `npm test`.
- `npm test` 허용 실패: Pillow 의존 4건(`FFmpeg: 1:1 scene render…`, `FFmpeg: motion graphic 4:5…`, `FFmpeg: owned video upload…`, `Shorts render: long video…`). 그 밖의 실패는 0.
- push·PR 금지(마지막 작업에서 사용자에게 묻는다). `main`·`cora/founder-work`에 직접 쓰지 않는다. force-push 금지.
- 비밀값·DB·생성 결과물 커밋 금지. 유료 AI는 기본 꺼짐(합성 이미지·무음 음성).
- 내 코드: 주석·문서 한국어(왜를 짧게, 파일 첫 줄 한 줄 설명), 시험 이름 한국어 문장, `function` 컴포넌트, `@/` 경로, `any` 없음, 제품 화면 이모지 없음.
- 교수님 코드(`lib/cora/**`, `components/cora/**`, `tests/**`)의 주석·구조는 바꾸지 않는다. 내 기능을 부르는 줄과 지워지는 렌더 함수만 고친다.
- 커밋: `feat:`/`refactor:`/`fix:`/`test:`/`docs:` + 한국어 본문, 한 커밋 한 목적, 마지막 줄 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 클라이언트 화면이 import하는 파일(`features/*/utils`, `features/*/components`)에는 `node:` 모듈·FFmpeg·sharp를 두지 않는다.

## Review Focus

1. 교수님 카드→MP4를 기본 설정으로 다시 만들면 예전과 같은 결과(길이·크기·자막 트랙 `kor`·움직임 없음)가 나와야 한다 → Task 7 시험 "기본 설정 카드 영상은 예전과 같은 규격".
2. `burn:false`이고 자막 트랙만 켠 카드 영상은 화면에 자막이 없어야 한다 → Task 6 시험 "입히기를 끄면 화면에 자막이 없다".
3. 자막이 하나도 없는 카드 영상에서 트랙·입히기를 켜도 실패하지 않고 경고만 낸다 → Task 7 시험 "자막 없는 카드 영상은 경고만".
4. 다른 사용자의 사진 작업·영상 문서를 id로 열 수 없어야 한다 → Task 5 시험 "남의 사진 작업은 보이지 않는다".
5. `features/` 이동 뒤 브라우저 화면이 노드 모듈을 불러 빌드가 깨지면 안 된다 → Task 2·3 끝의 `npx next build` 확인.

---

### Task 1: 내 브랜치 둘을 통합 브랜치에 합치기

**Files:** 합치기만 한다(충돌 시 아래 규칙으로 해결).

- [ ] **Step 1: 합치기**

```bash
cd ~/Projects/cora-merge/professor
git switch cora/yubi-integration
git merge --no-ff origin/cora/yubi-card-editor -m "feat: 카드 편집기 확장과 영상 편집기를 통합 브랜치에 합침"
git merge --no-ff origin/cora/yubi-instagram-insights -m "feat: 인스타 인사이트 수집을 통합 브랜치에 합침"
```

충돌 규칙: 두 브랜치가 같은 파일(`lib/cora/release.ts`, `tests/cora-release.test.ts`)을 고쳤으면 양쪽 추가 항목을 모두 남긴다.

- [ ] **Step 2: 의존성·형식·시험**

```bash
cd Cora/apps/trend-hub && npm ci && npx tsc --noEmit -p . && npm test 2>&1 | grep -E "^# (pass|fail)|^not ok"
```

Expected: tsc 출력 없음, `# fail 4`(허용 4건만).

- [ ] **Step 3: 설계·계획 문서 커밋**

```bash
git add ../../docs/superpowers && git commit -m "docs: 교수님·유비 Cora 통합 설계와 구현 계획

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: 영상 기능을 `features/video`로 옮기기

**Files (이동 표, 왼쪽 → 오른쪽):**

| 지금 | 옮길 곳 |
|---|---|
| `lib/cora/video/{scene-video,scene-frame,text-outline,tts,grade,sfx-file,export-gif,font-sample}.ts` | `features/video/render/` |
| `lib/cora/video/{editor-service,editor-store,handoff,fact-check}.ts` | `features/video/services/` |
| `lib/cora/video/{scene-doc,editing,video-template,starter-templates,voices,sfx,export-settings}.ts` | `features/video/utils/` |
| `components/cora/video-editor/{app,template-picker,scene-editor,pro-controls}.tsx`, `editor.module.css` | `features/video/components/` |
| `components/cora/video-editor/image.ts` | `features/video/utils/upload.ts` |
| `tests/cora-video-{scene-render,editor-service,editor-store,editing,pro-edit,text-outline,template,fact-check,tts}*.test.ts` 중 내가 만든 것 | `features/video/__tests__/` |
| `lib/cora/video/template.ts`의 내 re-export 줄 | 지운다(교수님 `template.ts`는 교수님 내용만) |

새로 만들 파일: `features/video/index.ts`(공개 입구), `features/video/server.ts`(서버 전용 공개 입구).

**Interfaces:**
- Produces(`features/video/index.ts`, 브라우저 가능): `VideoEditorApp`, `type VideoDoc`, `type VideoScene`, `validateVideoDoc`, `CAPTION_STYLES`.
- Produces(`features/video/server.ts`, 서버 전용): `editorState`, `editorAction`, `editorFile`, `fontSamplePng`, `renderSceneVideo`, `ttsFromEnv`, `assertGlyphs`, `BUNDLED_FONTS`.

- [ ] **Step 1: 내가 만든 영상 파일 목록 확정**

```bash
git diff --name-only origin/cora/founder-work...HEAD -- Cora/apps/trend-hub | grep -E "video|fonts|assets" | sort
```

이 목록에 있고 founder-work에 없던 파일만 옮긴다(`git cat-file -e origin/cora/founder-work:<path>`가 실패하는 파일). founder-work에도 있던 파일(예: `geometry.ts`, `ffmpeg.ts`, `db.ts`, `audio.ts`, `clips.ts`, `paths.ts`, `lock.ts`, `release.ts`)은 그 자리에 둔다.

- [ ] **Step 2: `git mv`로 옮기기**

```bash
mkdir -p features/video/{render,services,utils,components,__tests__}
git mv lib/cora/video/scene-video.ts lib/cora/video/scene-frame.ts lib/cora/video/text-outline.ts lib/cora/video/tts.ts lib/cora/video/grade.ts lib/cora/video/sfx-file.ts lib/cora/video/export-gif.ts lib/cora/video/font-sample.ts features/video/render/
git mv lib/cora/video/editor-service.ts lib/cora/video/editor-store.ts lib/cora/video/handoff.ts lib/cora/video/fact-check.ts features/video/services/
git mv lib/cora/video/scene-doc.ts lib/cora/video/editing.ts lib/cora/video/video-template.ts lib/cora/video/starter-templates.ts lib/cora/video/voices.ts lib/cora/video/sfx.ts lib/cora/video/export-settings.ts features/video/utils/
git mv components/cora/video-editor/app.tsx components/cora/video-editor/template-picker.tsx components/cora/video-editor/scene-editor.tsx components/cora/video-editor/pro-controls.tsx components/cora/video-editor/editor.module.css features/video/components/
git mv components/cora/video-editor/image.ts features/video/utils/upload.ts
```

(Step 1 목록에서 이름이 다른 파일이 나오면 같은 규칙으로 옮긴다: 노드·FFmpeg를 쓰면 `render/` 또는 `services/`, 아니면 `utils/`.)

- [ ] **Step 3: import 경로 고치기**

옮긴 파일 안의 상대 경로(`'./ffmpeg'` 등 교수님 파일)는 `@/lib/cora/video/ffmpeg`처럼 `@/` 절대 경로로, 옮긴 파일끼리는 `@/features/video/...`로 바꾼다. 앱 라우트는 공개 입구만 부른다.

```ts
// app/api/cora/video-editor/route.ts (바뀐 import)
import {editorAction,editorFile,editorState,fontSamplePng,ttsFromEnv} from '@/features/video/server';
// app/video/page.tsx
import {VideoEditorApp} from '@/features/video';
```

```ts
// features/video/index.ts
// 영상 기능의 브라우저용 공개 입구. 다른 기능은 이 파일만 부른다.
export {VideoEditorApp} from './components/app';
export {validateVideoDoc,type VideoDoc,type VideoScene} from './utils/scene-doc';
```

```ts
// features/video/server.ts
// 영상 기능의 서버 전용 공개 입구(FFmpeg·sharp·DB를 쓴다). 화면 코드에서 부르지 않는다.
export {editorState,editorAction,editorFile} from './services/editor-service';
export {fontSamplePng} from './render/font-sample';
export {renderSceneVideo} from './render/scene-video';
export {ttsFromEnv} from './render/tts';
export {assertGlyphs,BUNDLED_FONTS} from './render/text-outline';
```

Run: `npx tsc --noEmit -p .` → 오류가 나는 import를 위 규칙으로 고친다. 출력 없음이 될 때까지.

- [ ] **Step 4: 시험 이동과 `npm test` 범위**

```bash
for f in $(git diff --name-only --diff-filter=A origin/cora/founder-work...HEAD -- tests | grep cora-video); do git mv "$f" features/video/__tests__/; done
```

`package.json`:

```json
"test": "tsx --test tests/*.test.ts features/*/__tests__/*.test.ts"
```

옮긴 시험의 import를 `'../../../lib/...'`가 아니라 `@/` 없이 상대 경로(`'../render/scene-video'`)로 고친다(tsx는 `@/` 별칭을 tsconfig로 해석하지만 시험 파일은 기능 안 상대 경로가 더 짧다).

- [ ] **Step 5: 위키 원칙 맞추기(동작 변경 없음)**

옮긴 파일마다: 영어 주석을 같은 뜻의 한국어로 바꾸고, 파일 첫 줄에 한국어 한 줄 설명을 둔다. 시험 이름을 한국어 문장으로 바꾼다. 예:

```ts
// 전: test('a preview render is 540px wide, as long as the scenes, has sound and a matching SRT (D144)',...)
// 후:
test('미리 보기 렌더는 폭 540px, 장면 길이만큼이고 소리와 맞는 SRT가 있다 (D144)',...)
```

- [ ] **Step 6: 확인**

```bash
npx tsc --noEmit -p . && npm test 2>&1 | grep -E "^# (pass|fail)|^not ok" && npx next build 2>&1 | tail -5
```

Expected: tsc 없음, `# fail 4`, build 성공(노드 모듈이 화면에 섞이면 여기서 깨진다).

- [ ] **Step 7: 커밋**

```bash
git add -A features lib components app tests package.json
git commit -m "refactor: 영상 기능을 features/video로 옮기고 한국어 주석·시험 이름으로 맞춤

동작은 바꾸지 않았다. 다른 코드는 features/video/index.ts(화면)와 server.ts(서버)만 부른다.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: 카드 편집 확장을 `features/card-editor`로 옮기기

**Files:**

| 지금 | 옮길 곳 |
|---|---|
| `components/cora/card-editor-a.tsx` | `features/card-editor/components/card-editor-a.tsx` |
| `lib/cora/card-fonts-browser.ts` | `features/card-editor/utils/card-fonts-browser.ts` |
| `lib/cora/template-search.ts` | `features/card-editor/utils/template-search.ts` |
| `lib/cora/bundled-fontconfig.ts` | `features/card-editor/services/bundled-fontconfig.ts` |
| `app/api/cora/fonts/[name]/route.ts` | 그 자리(라우팅). 안의 로직을 `features/card-editor/services/font-file.ts`의 `fontFileResponse(name)`로 빼고 라우트는 그것만 부른다 |
| `tests/cora-card-editor-a.test.ts`, `tests/cora-bundled-fontconfig.test.ts` | `features/card-editor/__tests__/` |
| `features/card-editor/index.ts` | 새로: `CardFontFaces, CharCount, CardFontPicker, CardCountPicker, CardCanvas, templateMatches, embedCardFonts` |
| `features/card-editor/server.ts` | 새로: `useBundledFontconfig, fontFileResponse` |

교수님 파일 안의 내 수정(`model.ts`, `artwork.ts`, `editor/layers.ts`, `studio.tsx`, `editor-layers.tsx`, `library.tsx`, `production-png.ts`, `ratio-copy.ts` 등)은 그대로 두고, 이 파일들이 옮긴 내 파일을 부르는 import만 `@/features/card-editor`(화면) 또는 `@/features/card-editor/server`(서버)로 바꾼다.

- [ ] **Step 1: 옮기기**

```bash
mkdir -p features/card-editor/{components,utils,services,__tests__}
git mv components/cora/card-editor-a.tsx features/card-editor/components/
git mv lib/cora/card-fonts-browser.ts lib/cora/template-search.ts features/card-editor/utils/
git mv lib/cora/bundled-fontconfig.ts features/card-editor/services/
git mv tests/cora-card-editor-a.test.ts tests/cora-bundled-fontconfig.test.ts features/card-editor/__tests__/
```

- [ ] **Step 2: 글꼴 라우트 로직 빼기**

```ts
// features/card-editor/services/font-file.ts
// 번들 카드 글꼴 파일을 내려준다. 이름은 정해진 4개만 받아 경로 조작을 막는다.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const FILES={'pretendard-400':'Pretendard-Regular.otf','pretendard-700':'Pretendard-Bold.otf','noto-sans-kr-400':'NotoSansKR-Regular.otf','noto-sans-kr-700':'NotoSansKR-Bold.otf'} as const;
export async function fontFileResponse(name:string){
 const file=FILES[name as keyof typeof FILES];if(!file)return new Response('글꼴을 찾을 수 없습니다.',{status:404});
 const bytes=await readFile(path.join(process.cwd(),'assets','fonts',file));
 return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'font/otf','Cache-Control':'public, max-age=31536000, immutable'}});
}
```

(지금 라우트의 파일 이름 표가 위와 다르면 라우트 쪽 표를 그대로 옮긴다.)

```ts
// app/api/cora/fonts/[name]/route.ts
import {fontFileResponse} from '@/features/card-editor/server';
export async function GET(_req:Request,{params}:{params:Promise<{name:string}>}){return fontFileResponse((await params).name);}
```

- [ ] **Step 3: import·시험 이름·주석 맞추기** — Task 2 Step 3·5와 같은 규칙. 시험 이름 예: `'카드 비율 다섯 가지와 높이, 새 비율도 저장·렌더된다 (F017)'`.

- [ ] **Step 4: 확인** — `npx tsc --noEmit -p . && npm test ... && npx next build`. Expected: 앞과 같음.

- [ ] **Step 5: 커밋** — `refactor: 카드 편집 확장을 features/card-editor로 옮김` + 한국어 본문.

---

### Task 4: 인스타 인사이트를 `features/instagram-insights`로 빼기

**Files:**
- Create: `features/instagram-insights/services/insights.ts` — `INSIGHT_METRICS`, `insightsGranted`, `readInsights`, `collectMediaInsights`를 `lib/cora/instagram-snapshot.ts`에서 옮긴다.
- Move: `lib/cora/post-metric-text.ts` → `features/instagram-insights/utils/post-metric-text.ts`
- Create: `features/instagram-insights/index.ts`(`postMetricText`), `features/instagram-insights/server.ts`(`collectMediaInsights, insightsGranted, INSIGHT_METRICS`)
- Modify: `lib/cora/instagram-snapshot.ts` — 옮긴 함수 정의를 지우고 `import {collectMediaInsights,insightsGranted} from '@/features/instagram-insights/server';`
- Modify: `components/cora/account-diagnosis.tsx`, `components/cora/instagram-snapshot.tsx` — `postMetricText` import를 `@/features/instagram-insights`로.
- Move tests: `tests/cora-instagram-insights.test.ts`, `tests/cora-post-metric-text.test.ts` → `features/instagram-insights/__tests__/`

- [ ] **Step 1~3:** 옮기기 → import 고치기 → 한국어 주석·시험 이름(예: `'인사이트 권한이 없으면 지표를 묻지 않는다'`).
- [ ] **Step 4: 확인** — tsc, `npm test`(교수님 `cora-instagram-snapshot*` 시험이 그대로 통과해야 한다).
- [ ] **Step 5: 커밋** — `refactor: 인스타 인사이트 수집을 features/instagram-insights로 뺌`.

---

### Task 5: 사진 계획을 `features/photo-planning`으로 옮겨 교수님 `/prepare`에 붙이기

10/8 계열 원본(`~/Projects/cora-merge/mine/Cora/apps/trend-hub`)의 모듈 중 교수님 쪽에 없는 것은 교수님 모듈로 바꿔 쓴다.

| 원본이 쓰던 것(교수님 쪽에 없음) | 교수님 쪽에서 쓸 것 |
|---|---|
| `ai-budget.ts`의 `meteredGenerate`, `AiBudgetError` | `store.reserveGeneration(owner,client,title,data)` + `generateText` + 실패 시 `moneyBudgetFailure(e)` |
| `photo-assets.ts`의 사진 보관함(`photoModules`, `normalizePhoto`, `photoProvenance`) | 생성 사진은 내 `PreparedImageStore` 표에 두고, 적용은 교수님 `Slide.image`(data URI, 400KB 이하)에 직접 쓴다. 출처는 내 표에 남긴다 |
| `production-request.ts`의 `requestPrompt` | 교수님 `preparationModules(s)`의 준비 항목(`brief`)과 `brandRulesPrompt` |
| `http.ts`의 `actorConflict` | 교수님 `lib/cora/http.ts`에 있는 같은 역할 함수(없으면 `user(req)`만으로 본인 확인, 고객사 접근은 `s.withClientAccess`) |

**Files:**
- Create: `features/photo-planning/utils/photo-plan.ts`(원본 `photo-plan.ts` 그대로, 브라우저 가능)
- Create: `features/photo-planning/services/image-text-check.ts`(원본 그대로)
- Create: `features/photo-planning/services/photo-plan-service.ts`(위 표대로 `reserveGeneration`·`generateText` 사용)
- Create: `features/photo-planning/services/prepared-images.ts`(원본 `preparation-images.ts`에서 `PreparedImageStore`·`enqueueImage`·`enqueueBatch`·`runImage`·`changeImage`·`applyImage`·`imageCapabilities`·`falImageGenerator`·`providerImageBytes`를 옮기고, 사진 보관함 대신 `Slide.image`에 적용)
- Create: `features/photo-planning/components/preparation-photos.tsx`(원본 화면, 교수님 `preparation-workspace.tsx`의 props에 맞춤)
- Create: `app/api/cora/preparation-images/route.ts`(얇게: `features/photo-planning/server.ts`의 `photoAction`, `photoState`만 부름)
- Create: `features/photo-planning/index.ts`, `features/photo-planning/server.ts`
- Modify: `components/cora/preparation-workspace.tsx` — 결과 영역 아래에 `<PreparationPhotos …/>` 한 줄(편집 중인 준비 항목이 있을 때만).
- Modify: `lib/cora/release.ts` — `preparation-images` 경로를 `methods`·`actions`에 추가(`GET`; `POST` 작업 `plan, enqueue, batch, run, run-all, change, apply`). `tests/cora-release.test.ts` 분류에 추가.
- Test: `features/photo-planning/__tests__/{photo-plan,photo-batch,preparation-photos-ui}.test.ts` — 원본 시험 3개를 옮겨 교수님 모듈에 맞춘다.

**Interfaces:**
- Produces: `photoState(s,actor,client,deps?) => {jobs:ImageJob[];capabilities:ImageCapabilities}`, `photoAction(s,actor,body,deps) => Promise<{jobs:ImageJob[]}|{plan:PhotoPlan}>`.
- `ImageDeps = {generate?: (prompt:string)=>Promise<Buffer>; ocr?: OcrRunner|null; now?: ()=>number}` — 시험은 합성 생성기·가짜 OCR을 넣는다.

- [ ] **Step 1: 실패하는 시험 옮기기** — 원본 `tests/cora-photo-plan.test.ts`, `tests/cora-photo-batch.test.ts`, `tests/cora-preparation-photos-ui.test.ts`를 `features/photo-planning/__tests__/`에 복사하고 import를 새 경로로 바꾼다. 시험 이름을 한국어 문장으로.

Run: `npx tsx --test features/photo-planning/__tests__/*.test.ts` → Expected: 모듈 없음으로 FAIL.

- [ ] **Step 2: 순수 모듈 옮기기** — `photo-plan.ts`, `image-text-check.ts`를 그대로 복사(주석 한국어). `photo-plan` 시험 통과.

- [ ] **Step 3: 교수님 모듈로 바꾼 서비스 쓰기** — `photo-plan-service.ts`의 계획 AI 호출:

```ts
// features/photo-planning/services/photo-plan-service.ts (핵심 부분)
// 사진 계획 AI 호출. 교수님 store의 호출 예약(하루 10회·월 예산)을 먼저 잡고, 실패하면 예약이 정산되도록 교수님 흐름을 그대로 따른다.
export async function planPhotos(s:CoraStore,owner:string,client:string,itemId:string,version:number,generate:(prompt:string)=>Promise<string>){
 const {project,rules}=planContext(s,owner,client,itemId,version);
 s.reserveGeneration(owner,client,'카드 사진 계획',{itemId,version});
 const text=await generate(planPrompt(project.draft.slides,rules));
 return parsePlan(text,project.draft.slides.length,rules);
}
```

`planContext`는 교수님 `preparationModules(s)`에서 준비 항목과 브랜드 규칙을 읽는다(원본과 같은 함수 이름·반환형). `photo-batch` 시험 중 비용 관련 기대(예약이 잡히는지, 한도면 거절되는지)는 `reserveGeneration`·`moneyBudgetFailure` 기준으로 바꾼다.

- [ ] **Step 4: 사진 작업 저장·적용** — `prepared-images.ts`의 `applyImage`가 교수님 프로젝트의 해당 카드 `slide.image`에 생성 사진(1080px JPEG, 400KB 이하로 줄임)을 쓰고 버전을 올린다. 글자가 보이는 사진(`status:'text'`)은 적용 거절, OCR이 없으면(`unchecked`) 소유자 확인(`confirmNoText:true`)이 있어야 적용. 시험:

```ts
test('글자가 찍힌 생성 사진은 카드에 적용되지 않는다',async()=>{ /* 원본 photo-batch 시험의 같은 경우를 교수님 store로 */ });
test('남의 사진 작업은 보이지 않는다',()=>{ /* 다른 사용자로 photoState를 부르면 jobs가 비어 있다 */ });
```

- [ ] **Step 5: 라우트·release·화면** — 위 Files대로. 화면은 교수님 `preparation-workspace.tsx`에 한 줄로 붙인다.

- [ ] **Step 6: 확인** — tsc, `npm test`, `npx next build`. 개발 서버(`cora-founder-video` 설정을 이 클론 경로로 바꾼 것)에서 `/prepare` → 준비 항목 열기 → 사진 계획 → 묶음 요청 → 합성 사진 적용을 브라우저로 확인.

- [ ] **Step 7: 커밋** — `feat: 사진 계획·묶음 생성·사진 속 글자 검사를 /prepare에 붙임` + 한국어 본문(교수님 모듈로 바꾼 표 요약).

---

### Task 6: 내 렌더러에 교수님 카드 영상 기능 더하기

**Files:**
- Modify: `features/video/utils/scene-doc.ts` — `VideoDoc`에 `subtitleTrack?:{lang:'kor'|'eng'}`, `burnCaptions?:false`, `captionStyle`에 `'custom'` 추가와 `customCaption?:{size:number;color:string;highlight:string;position:'bottom'|'middle'}`, `VideoScene`에 `card?:true`(카드 PNG를 덧그림 없이 배경으로).
- Modify: `features/video/render/scene-frame.ts` — `card` 장면은 사진을 그대로 깔고 그림자·브랜드·제목·본문을 그리지 않는다. `captionPng`가 `custom` 스타일을 그린다(크기·색·강조색, 위치 bottom=74%·middle=50%).
- Modify: `features/video/render/scene-video.ts` — `burnCaptions===false`면 자막 오버레이를 만들지 않는다. `subtitleTrack`이면 SRT를 `mov_text` 트랙으로 넣고 `language=<lang>`.
- Test: `features/video/__tests__/card-features.test.ts`

- [ ] **Step 1: 실패하는 시험**

```ts
test('입히기를 끄면 화면에 자막이 없고 MP4 안에 kor 자막 트랙이 있다',async()=>{
 const d={...base(),burnCaptions:false as const,subtitleTrack:{lang:'kor' as const}};
 const r=await renderSceneVideo(d,{dir,tts:syntheticTts(),preview:true});
 const {stdout}=await run(ffprobeBin(),['-v','error','-select_streams','s','-show_entries','stream=codec_name:stream_tags=language','-of','csv=p=0',r.file],{failMessage:'probe'});
 assert.match(String(stdout),/mov_text,kor/);
 assert.equal(await whitePixelsInCaptionBand(r.file,1),0);
});
test('직접 지정 자막 스타일은 크기·색·위치를 따른다',async()=>{
 const doc={...base(),captionStyle:'custom' as const,customCaption:{size:80,color:'#ff0000',highlight:'#00ff00',position:'middle' as const}};
 const png=await captionPng('빨간 자막','custom',doc,[]);
 // 가운데(세로 50%) 줄에 빨간 픽셀이 있고, 74% 줄에는 없다
});
test('카드 장면은 카드 그림을 덧그림 없이 그대로 쓴다',async()=>{
 const card=await solidPng('#123456',1080,1920);
 const png=await sceneFramePng({...base().scenes[0],headline:'',body:'',image:card,card:true},base());
 // 화면 전체가 #123456(브랜드 줄·그림자 없음)
});
```

(`whitePixelsInCaptionBand`, `solidPng`는 이 시험 파일 안에 함수로 둔다: 앞은 프레임 하나를 뽑아 세로 66~82% 구간의 흰 픽셀 수를 세고, 뒤는 sharp로 단색 PNG data URI를 만든다.)

- [ ] **Step 2: FAIL 확인** → **Step 3: 구현** → **Step 4: PASS 확인**(`npx tsx --test features/video/__tests__/card-features.test.ts`)
- [ ] **Step 5: 커밋** — `feat: 장면 렌더러에 자막 트랙·입히기 끄기·직접 지정 자막·카드 장면을 더함`.

---

### Task 7: 카드→MP4와 제작 결과 영상을 내 렌더러로 바꾸고 교수님 `renderVideo` 지우기

**Files:**
- Create: `features/video/services/card-video.ts`
- Modify: `features/video/server.ts` — `renderCardVideo` 공개
- Modify: `app/api/cora/video/route.ts`, `lib/cora/production-video.ts` — `renderVideo` 대신 `renderCardVideo`
- Modify: `lib/cora/video.ts` — `renderVideo`, `bgmFilter` 삭제. `videoPath`, `RenderOptions` 타입은 남긴다(다른 곳이 씀).
- Modify: 교수님 시험 중 `renderVideo`를 직접 부르는 것(`grep -rln renderVideo tests`) — 부르는 함수만 `renderCardVideo`로, 기대값은 그대로.
- Test: `features/video/__tests__/card-video.test.ts`

**Interfaces:**

```ts
// features/video/services/card-video.ts
// 교수님 카드→MP4 입력(카드 PNG + 장면 시간·자막)을 내 장면 렌더러로 그린다. 저장 위치·결과 모양은 교수님 renderVideo와 같다.
export async function renderCardVideo(userId:string,id:string,frames:string[],seconds:number,sceneInput?:unknown,opts:RenderOptions={}):Promise<CardVideoResult>
```

`CardVideoResult`는 교수님 `renderVideo`의 반환형과 같은 키를 가진다: `status, seconds, frames, width, height, ratio, audio, subtitles, subtitleTrack, burned, lang, scenes, warnings, narration, manifest, settings`. 파일은 `videoPath(userId,id)/video.mp4`와 `subtitles.srt`.

변환 규칙:

```ts
const scenes=timeline(frames.length,sceneInput,seconds);            // 교수님 함수 그대로
const geo=ratioGeometry(opts.ratio),lang=parseLang(opts.lang),style=validateStyle(opts.style);
const doc:VideoDoc={ratio:geo.ratio,font:'pretendard',brand:'',accent:'#000000',captionStyle:'custom',customCaption:style,
 transition:'cut',subtitleTrack:track?{lang}:undefined,burnCaptions:burn?undefined:false,
 bgm:opts.bgm?{file:path.basename(opts.bgm.file),title:opts.bgm.id,author:'',source:'저장한 음악',license:'사용자 제공',start:0,volume:opts.bgm.volume,fadeIn:0,fadeOut:opts.bgm.fadeOut,duck:false}:undefined,
 scenes:scenes.map((s,i)=>({id:`card-${i+1}`,headline:'',body:'',image:frames[i],card:true,captions:s.subtitle?[{start:0,end:s.seconds,text:s.subtitle}]:[],narration:'',motion:'none',seconds:s.seconds,keywords:s.keyword?[s.keyword]:undefined}))};
```

PNG 검사(형식·크기·`assertRenderImages`)·`enforceManifest`·잠금은 교수님 호출부가 하던 그대로 둔다. `checkNarration(scenes,opts.narrationRate)`를 결과 `narration`에 싣는다. 자막이 없는데 `burn`이면 교수님과 같은 경고 문구(`'자막이 있는 장면이 없어 자막 입히기는 건너뛰었습니다.'`).

- [ ] **Step 1: 실패하는 시험**

```ts
test('기본 설정 카드 영상은 예전과 같은 규격이다',async()=>{
 const r=await renderCardVideo('u1','v1',[png1,png2],3,[{seconds:2,subtitle:'첫 장'},{seconds:3,subtitle:'둘째 장'}],{ratio:'9:16',lang:'kor',track:true,burn:false});
 assert.deepEqual([r.width,r.height,r.seconds,r.subtitleTrack,r.burned,r.lang],[1080,1920,5,true,false,'kor']);
 const p=await probe(path.join(videoPath('u1','v1'),'video.mp4'));assert(Math.abs(p.duration-5)<.2);
 assert.match(await readFile(path.join(videoPath('u1','v1'),'subtitles.srt'),'utf8'),/첫 장/);
});
test('자막 없는 카드 영상은 경고만 내고 만들어진다',async()=>{
 const r=await renderCardVideo('u1','v2',[png1,png2],3,[{seconds:2,subtitle:''},{seconds:2,subtitle:''}],{burn:true});
 assert.equal(r.burned,false);assert.match(r.warnings.join(' '),/자막 입히기는 건너뛰었습니다/);
});
```

- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 호출부 교체와 삭제** — 두 호출부를 바꾸고 `renderVideo`·`bgmFilter`를 지운다. `grep -rn "renderVideo\|bgmFilter" app lib components tests`가 `renderCardVideo`만 남을 때까지.
- [ ] **Step 6: 확인** — tsc, `npm test`(교수님 `cora-production-video*`, `cora-saved-video*`, `cora-review-video*`, `cora-video-features` 통과), 브라우저 `/studio`에서 카드→MP4 만들기·받기.
- [ ] **Step 7: 커밋** — `feat: 카드→MP4·제작 결과 영상을 장면 렌더러로 바꾸고 renderVideo를 지움`.

---

### Task 8: 글자 모션을 내 렌더러로 바꾸고 `renderMotion` 지우기

**Files:**
- Create: `features/video/services/motion-video.ts` — `renderMotionVideo(userId,id,input:MotionInput,bgm?)`: 교수님 `parseMotion`·`motionSchedule`을 그대로 쓰고, 장면 하나(배경 `input.background`, 제목 `input.title`)에 줄마다 `motionSchedule` 시각의 자막을 넣어 렌더. 결과 파일 위치·반환 모양은 `renderMotion`과 같다.
- Modify: `lib/cora/video/motion.ts` — `renderMotion` 삭제(`parseMotion`, `motionSchedule`, `FADE_IN`, `FADE_OUT`, `MotionInput`은 남김).
- Modify: `motion`을 부르는 라우트(`grep -rln renderMotion app`) — `renderMotionVideo`로.
- Test: 교수님 글자 모션 시험의 기대(길이·크기·시간에 따라 화면이 바뀜)를 `renderMotionVideo`로 확인.

- [ ] **Step 1~4:** 시험(FAIL) → 구현 → PASS. 허용 실패 4건 중 `FFmpeg: motion graphic 4:5…`는 Pillow 때문이라 그대로 실패할 수 있다(원인이 Pillow인지 출력으로 확인).
- [ ] **Step 5: 커밋** — `feat: 글자 모션을 장면 렌더러로 바꾸고 renderMotion을 지움`.

---

### Task 9: 마무리

- [ ] **Step 1:** `docs/유비_작업/2026-10-16_영상편집_재현대조표.md`에 통합 결과(카드→MP4도 장면 렌더러, features 구조) 반영. 설계 문서 상태를 "구현 완료"로.
- [ ] **Step 2:** 전체 확인 `npx tsc --noEmit -p . && npm test && npx next build`. 브라우저: `/video`(만들기·미리 보기·MP4), `/studio`(카드 편집·카드→MP4), `/prepare`(사진 계획).
- [ ] **Step 3:** 커밋 `docs: 통합 결과를 재현대조표와 설계 문서에 반영`.
- [ ] **Step 4:** 사용자에게 push·PR 여부를 묻는다(브랜치 `cora/yubi-integration` → `cora/founder-work`).
