# 정보 전달 영상(영상 유형·화면 요소·애니메이션) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI로 만드는 영상에 '영상 유형'(이번에는 정보 전달)을 두고, 장면마다 사진 대신 화면 요소(숫자 게이지·흐름·비교표 등 9종)를 흰 판 위에 그리고, 여섯 가지 애니메이션으로 나타나게 한다. 숏폼(9:16)과 롱폼(16:9) 모두에 적용하고 템플릿 탭은 없앤다.

**Architecture:**

- 새 화면 모양 `look:'board'`를 둔다. 장면의 `visual`은 서버가 **부분(part)별 SVG**로 그린다(`render/visual.ts`).
- 움직임은 공유 계산식 `utils/motion.ts` 하나로 정한다. 뷰어는 이 결과로 CSS 투명도·이동을 주고, 렌더는 같은 식을 FFmpeg overlay 식 문자열로 바꿔 쓴다.
- 지금 글자 요소·자막과 같은 방식이다: 정지 PNG에 overlay x/y·`fade=alpha`·`enable`을 건다. 카운트업은 값별 그림을 `enable` 구간으로 바꿔 끼우고, 마키는 넓은 그림에 `mod` 식을 쓴다.

**Tech Stack:** Next.js 15 + TypeScript, sharp(SVG→PNG), FFmpeg 필터, node:test + tsx(`npm test`).

**Spec:** `Cora/docs/superpowers/specs/2026-10-27-info-video-components-design.md`(유비 승인 10/29, 8-1절 플레이테스터 의견 포함)

## Global Constraints

- **요소 종류:** `number` `bars` `flow` `compare` `list` `card` `relation` `ticker` `source` 아홉 가지와, 사진 장면 표시 `photo`.
- **개수·글 길이:**
  - 개수: 막대 2~6, 흐름 상자 2~5, 비교 행 2~5, 목록 2~5, 키워드 띠 4~12
  - 글자: 상자 제목 10자, 표 칸 8자, 카드 큰 글 1줄 16자 안
- **애니메이션 기본값:**
  - 들어올 때 ease-out(cubic), 나갈 때 ease-in
  - 등장 0.4초, 사라짐 0.3초, 카운트업 0.8초, 스태거 간격 0.15초
  - 요소는 장면 시작 0.1초 뒤에 나오고 장면 끝 0.3초 전부터 사라진다. 다음 장면이 같은 종류면 사라지지 않는다.
  - 슬라이드 거리는 화면의 6%. 마키 속도는 초당 화면 폭의 12%.
- **판 모양:** 어두운 바탕(`#0b0b0d`), 둥근 흰 판(옅은 점 격자), 검은 둥근 자막 상자(흰 굵은 글씨). 강조는 브랜드 강조색 한 곳.
- **9:16 배치:** 판이 위 3분의 2, 자막은 판 아래(아래 35% 밖), 위 고정 제목 두 줄 유지. 흐름·비교는 세로로 쌓는다.
- **최소 글자:** 16:9는 판 높이의 4%, 9:16은 화면 폭의 4.5%.
- **사진 비율:** 정보 전달 영상에서 사진 장면은 30% 이하(넘으면 검수가 알림).
- **카운트업 그림 수:** 12~16장. 512MB 서버에서 렌더가 죽으면 안 된다.
- **호환:** 기존 문서(템플릿으로 만든 것 포함)는 그대로 열리고 렌더된다. `visual`이 없는 장면은 지금처럼 그린다.
- **화면 글:** "누르면 무엇이 되는지" 바로 말한다. "확인 필요"는 쓰지 않는다.
- **커밋:** 한국어, `feat:`/`fix:` 접두어. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙이고, origin과 vince 둘 다 푸시한다.

## Review Focus

1. **AI가 규칙을 어긴 요소를 보내는 경우**(종류 오타, 상자 7개, 40자 제목): 그 장면은 핵심어 카드로 바뀌고 몇 장이 바뀌었는지 보인다. Task 5 시험.
2. **숫자 표기가 이상한 값**("1,234원", "27.6%", "약 3배", 음수): 카운트업은 앞뒤 글자(단위)를 유지하고 소수 자리는 목표값을 따른다. 숫자로 읽을 수 없으면 카운트업 없이 페이드인. Task 1 시험.
3. **장면이 아주 짧은 경우**(1초 장면에 스태거 5개): 모든 부분이 장면 끝 0.3초 전까지 나타나도록 간격을 줄인다. 겹치거나 화면 밖으로 나가지 않는다. Task 1 시험.
4. **비율을 바꾼 문서**(16:9 → 9:16 '다른 비율로 만들기'): 같은 `visual`이 세로 배치로 다시 그려지고 글자가 최소 크기 아래로 내려가지 않는다. Task 2 시험.
5. **렌더 메모리**(롱폼 8장, 카운트업 2개): 렌더가 끝나고 최대 메모리가 사진 장면 렌더 대비 크게 늘지 않는다. Task 4에서 재서 기록한다.

---

## 파일 구조

| 파일 | 책임 |
|---|---|
| `features/video/utils/visual.ts` (새) | 요소 타입·검사·기본 애니메이션·한계 값. 화면·서버 공용 |
| `features/video/utils/motion.ts` (새) | 이징, 부분 상태(투명도·이동·진행률), 카운트업 값 목록, FFmpeg 식 문자열 |
| `features/video/render/visual.ts` (새) | 판 배경 SVG, 요소 → 부분 SVG(위치·지연), 판 자막 SVG, 16:9/9:16 배치 |
| `features/video/utils/scene-doc.ts` | `look:'board'`, 장면 `visual`, 글자·이미지 요소 `anim:'slide'`와 `ease` |
| `features/video/services/layers.ts` | `look:'board'` 층: 배경·부분·자막 |
| `features/video/components/nle/viewer.tsx` | board 장면 그리기(부분마다 `partState`) |
| `features/video/render/scene-video.ts` | board 장면 렌더(부분 overlay·카운트업·마키) |
| `features/video/utils/shorts-script.ts`, `services/shorts-ai.ts` | 유형·세부 모양·장면 요소가 있는 대본과 문서 만들기 |
| `features/video/components/shorts-maker.tsx`, `components/app.tsx`, `services/editor-service.ts`, `components/template-picker.tsx` | 유형 고르기, 장면별 그림 고르기·자막 자리, 템플릿 탭 지우기 |
| `features/video/components/nle/inspector.tsx` | 장면의 '화면 요소' 칸 |
| `features/video/utils/review.ts`, `services/ai-review.ts` | 사진 비율·요소 정지 검수, AI 검수 자료에 요소 |
| `features/video/__tests__/video-info-*.test.ts` (새) | 시험 |

---

### Task 1: 요소 모델과 움직임 계산식

**Files:**
- Create: `features/video/utils/visual.ts`, `features/video/utils/motion.ts`
- Test: `features/video/__tests__/video-info-motion.test.ts`

**Interfaces — Produces:**

- `export type VisualKind='number'|'bars'|'flow'|'compare'|'list'|'card'|'relation'|'ticker'|'source'|'photo'`
- `export type Ease='in'|'out'|'in-out'|'linear'`
- `export type Enter='fade'|'slide'|'stagger'|'countup'|'marquee'|'none'`
- `export interface VisualMotion {enter:Enter;ease:Ease;seconds:number;dir?:'up'|'down'|'left'|'right';gap?:number;exit:boolean}`
- 요소 타입 `SceneVisual`(아래 필드 그대로). 공통으로 `motion?:VisualMotion`을 가진다.
  - `{kind:'number';value:string;label:string;max?:number}`
  - `{kind:'bars';unit:string;items:{label:string;value:number}[]}`
  - `{kind:'flow';steps:{title:string;note?:string;pending?:boolean}[]}`
  - `{kind:'compare';columns:[string,string];rows:{label:string;left:string;right:string}[]}`
  - `{kind:'list';items:string[];numbered:boolean}`
  - `{kind:'card';title:string;note?:string;icon?:string}` (`icon`은 이미지 데이터 URI)
  - `{kind:'relation';left:string;right:string;link?:string;dashed:boolean}`
  - `{kind:'ticker';words:string[]}`
  - `{kind:'source';image:string;name:string}`
  - `{kind:'photo'}`
- `export const VISUAL_LIMITS` (Global Constraints의 개수·글자 수)
- `export const MOTION_DEFAULTS:Record<VisualKind,VisualMotion>`: number=countup, bars=stagger+countup, flow=stagger(slide), compare=stagger, list=stagger(slide), card=fade, relation=slide, ticker=marquee, source=slide(up), photo=none
- `export function validateVisual(v:unknown,where:string):SceneVisual`: 맞지 않으면 `${where} 화면 요소 …` 오류를 던진다.
- `export function cardFallback(text:string):SceneVisual`
- `export const IN=.4,OUT=.3,COUNT=.8,GAP=.15,DELAY=.1,SLIDE=.06,MARQUEE=.12`
- `export function ease(e:Ease,p:number):number`
- `export function partState(o:{index:number;count:number;motion:VisualMotion;local:number;seconds:number;exitNext:boolean}):{opacity:number;dx:number;dy:number;progress:number}|null`
  - `dx`·`dy`는 화면 비율, `progress`는 카운트업 0..1이다.
- `export function parseCount(value:string):{prefix:string;number:number;decimals:number;suffix:string}|null`
- `export function countFrames(value:string,seconds?:number):{t:number;text:string}[]`: 12~16개, 마지막은 원래 글 그대로.
- `export function ffmpegEase(e:Ease,p:string):string`: FFmpeg 식(예: out → `1-pow(1-(P),3)`)
- `export function marqueeOffset(local:number,stripWidth:number,frameWidth:number):number`

- [ ] **Step 1: 실패하는 시험 쓰기** — `video-info-motion.test.ts`
  - `ease('out',.5)===1-Math.pow(.5,3)`, `ease('linear',.3)===.3`, `ease('in',0)===0`, `ease('in-out',1)===1`
  - `parseCount('27.6%')`는 `{prefix:'',number:27.6,decimals:1,suffix:'%'}`, `parseCount('4,500원').number===4500`, `parseCount('약 3배')`는 `{prefix:'약 ',number:3,decimals:0,suffix:'배'}`, `parseCount('없음')===null`
  - `countFrames('27.6%')`는 길이 12~16, 마지막 text `'27.6%'`, 첫 text `'0.0%'`, t가 오름차순이고 마지막 t ≤ 0.8. `countFrames('4,500원')`의 중간 값은 천 단위 쉼표가 있다.
  - `partState`(stagger 5개, `seconds:1`): 마지막 부분이 `local=1-.3`에서 opacity 1. 장면 시작 0.1초 전에는 null 또는 opacity 0이다.
  - `partState`(`exitNext:false`): `local=seconds-.15`에서 0<opacity<1. `exitNext:true`이면 1이다.
  - slide `dir:'left'`: 시작할 때 `dx===-SLIDE`, 끝나면 0.
  - `ffmpegEase('out','X')==='1-pow(1-(X),3)'`
  - 같은 p에서 ffmpegEase 식을 JS로 계산한 값과 `ease`가 같다(식을 `new Function`으로 계산하는 작은 도우미를 시험 안에 둔다).
  - `validateVisual({kind:'flow',steps:[{title:'가'}]},'1번 장면')`은 `/흐름은 2~5개/`를 던진다. `{kind:'compare',…}` 칸이 9자면 `/8자/`를 던진다. `{kind:'nope'}`이면 `/종류/`를 던진다.
- [ ] **Step 2: 실행해 실패 확인** — `npx tsx --test features/video/__tests__/video-info-motion.test.ts` → 모듈 없음으로 FAIL
- [ ] **Step 3: `visual.ts`, `motion.ts` 구현**
  - stagger는 부분 i의 시작을 `DELAY+i*gap`으로 둔다.
  - `gap`은 `min(motion.gap??GAP,(seconds-OUT-DELAY-IN)/max(1,count-1))`로 줄인다(0 아래로 내려가지 않음).
  - 카운트업 진행률은 `ease(out)`를 적용한 값이다.
- [ ] **Step 4: 실행해 통과 확인**(같은 명령 PASS) + `npx tsc --noEmit -p .`
- [ ] **Step 5: 커밋** `feat: 정보 전달 영상 화면 요소 모델과 움직임 계산식(이징·스태거·카운트업·마키)`

### Task 2: 판(board) 그리기 — 요소를 부분 SVG로

**Files:**
- Create: `features/video/render/visual.ts`
- Modify: `features/video/utils/scene-doc.ts`(`look` 값에 `'board'`, 장면 `visual?:SceneVisual`, `validateVisual` 호출, 요소 `anim`에 `'slide'`와 `ease?:Ease`)
- Test: `features/video/__tests__/video-info-board.test.ts`

**Interfaces:**
- Consumes: Task 1의 `SceneVisual`, `validateVisual`, `VISUAL_LIMITS`
- Produces:
  - `export interface VisualPart {id:string;svg:string;x:number;y:number;w:number;h:number;index:number;count:number;role:'static'|'count'|'marquee';countValue?:string}` (px, 프레임 기준)
  - `export function boardBackgroundSvg(doc:VideoDoc):string`
  - `export function boardRect(doc:VideoDoc):{x:number;y:number;w:number;h:number}`
  - `export function visualParts(scene:VideoScene,doc:VideoDoc):VisualPart[]`
  - `export function countPartSvg(part:VisualPart,scene:VideoScene,doc:VideoDoc,text:string):string` (카운트업 한 단계 그림)
  - `export function boardCaptionSvg(text:string,doc:VideoDoc,keywords:string[]):string`
  - `export function minFontPx(doc:VideoDoc):number`

- [ ] **Step 1: 실패하는 시험**
  - 16:9 `flow` 3개: 부분 3개, x가 왼→오로 늘고, 모두 `boardRect` 안이다. 9:16에서는 y가 위→아래로 늘고 판이 화면 위 3분의 2 안이다(`rect.y+rect.h<=H*2/3+1`).
  - `compare` 행 4개: 부분 = 머리 1 + 행 4 = 5, `count:5`.
  - `number`: `role:'count'`, `countValue:'27.6%'`. `ticker`: `role:'marquee'`, `w` > 프레임 폭.
  - 모든 SVG의 글자 크기(`font-size` 또는 글자 윤곽 높이) ≥ `minFontPx(doc)`이다(`minFontPx`가 16:9에서 판 높이의 4%, 9:16에서 폭의 4.5%).
  - `assertGlyphs` 범위 밖 글자는 오류가 아니라 렌더 오류 메시지로 돈다(기존 글자 요소와 같은 방식).
  - `validateVideoDoc`가 `look:'board'`와 `visual`을 받아 그대로 돌려준다. 기존 문서는 바뀌지 않는다(시험 문서 하나를 넣고 나온 결과가 같은지).
- [ ] **Step 2: 실패 확인** — `npx tsx --test features/video/__tests__/video-info-board.test.ts`
- [ ] **Step 3: 구현**
  - 글자는 기존 `textSvg`/`layoutText`(`render/text-outline.ts`)로 윤곽 경로를 그린다. 번들 글꼴만 쓰고, 렌더와 뷰어가 같은 그림이 된다.
  - 색은 Global Constraints대로 한다. 강조색은 `doc.accent`를 쓴다(게이지 호, 점선 상자 테두리, 비교 오른쪽 값).
- [ ] **Step 4: 통과 확인** + tsc
- [ ] **Step 5: 커밋** `feat: 정보 전달 영상 판 모양과 화면 요소 9종 그리기(16:9·9:16 배치)`

### Task 3: 편집기 뷰어에서 움직이기

**Files:**
- Modify: `features/video/services/layers.ts`(board 층: `background`=판 SVG, `visual:{parts:(VisualPart&{svg})[];counts:Record<string,{t:number;svg:string}[]>}`, 자막=`boardCaptionSvg`), `features/video/components/nle/viewer.tsx`
- Test: `features/video/__tests__/video-info-board.test.ts`(추가)

**Interfaces:**
- Consumes: Task 1 `partState`·`countFrames`·`marqueeOffset`, Task 2 `visualParts`·`countPartSvg`·`boardCaptionSvg`
- Produces: `SceneLayers.look`에 `'board'`, `SceneLayers.visual?`

- [ ] **Step 1: 실패하는 시험** — `sceneLayers(doc,0)`이 board 장면에서 `look==='board'`, `visual.parts.length`가 `visualParts`와 같다. 카운트업 부분은 `counts[id]` 길이 12~16이고 마지막 svg는 최종값 그림이다. 자막은 board 자막 SVG이다(검은 상자 rect 포함).
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — `viewer.tsx`에 `BoardScene` 컴포넌트를 둔다.
  - 판 배경 위에 부분마다 `partState`로 `opacity`와 `transform: translate(dx*W,dy*H)`를 준다.
  - 카운트업은 `local`에 맞는 `counts` 단계를 보여 준다.
  - 마키는 `marqueeOffset`로 `translateX`를 준다.
  - 이 컴포넌트는 기존 `SceneView`와 같은 자리(전환·자막·요소)에 꽂는다.
  - 기존 글자·이미지 요소: `utils/playback.ts`의 `layerState`가 `anim:'slide'`와 `ease`를 받아 `dx`·`dy`를 돌려주게 넓힌다. 기존 `fade`·`rise` 결과는 그대로 둔다(시험: 기존 `layerState` 값이 바뀌지 않음, slide는 `ease` 적용).
- [ ] **Step 4: 통과 확인** + tsc + 미리보기 확인
  - `cora-merge` 미리보기에서 board 장면이 있는 문서를 연다(시험 문서를 저장 API로 만든다).
  - 재생 중 부분이 차례로 나타나는지, 카운트업 숫자가 오르는지 화면을 캡처한다.
- [ ] **Step 5: 커밋** `feat: 편집기 뷰어에서 정보 전달 요소 애니메이션`

### Task 4: MP4 렌더

**Files:**
- Modify: `features/video/render/scene-video.ts`(board 분기: `mag`처럼 판 배경 → 부분 overlay → 요소 → 자막)
- Test: `features/video/__tests__/video-info-render.test.ts`

**Interfaces:**
- Consumes: Task 1 `ffmpegEase`·`countFrames`·`DELAY/IN/OUT/GAP/SLIDE/MARQUEE`, Task 2 `visualParts`·`countPartSvg`·`boardBackgroundSvg`·`boardCaptionSvg`

- [ ] **Step 1: 실패하는 시험** — `renderSceneVideo`로 board 2장(16:9, `flow` 3개 + `number` '27.6%')을 `syntheticTts`·`preview:true`로 렌더한다.
  - (a) 성공하고 길이가 장면 합과 같다.
  - (b) ffmpeg로 뽑은 프레임 비교:
    - 장면 시작 0.05초: 흐름 첫 상자 자리가 판 색(흰색)이다.
    - 0.1+0.4+0.15×2초 뒤: 세 번째 상자 자리가 상자 색이다(픽셀 평균을 sharp로 읽는다).
  - (c) 둘째 장면 끝 프레임: 숫자 영역 그림이 최종값 그림과 같다. 중간 프레임은 다르다.
- [ ] **Step 2: 실패 확인** — `npx tsx --test features/video/__tests__/video-info-render.test.ts`
- [ ] **Step 3: 구현**
  - 부분: `format=rgba,loop…,fade=t=in:st=<시작>:d=<IN>:alpha=1` + `overlay=x='<x>+<dx식>':y='<y>+<dy식>':enable='between(t,<시작>,<끝>)'`
  - 식의 진행률 `P`는 `clip((t-start)/IN,0,1)`이다. 이징은 `ffmpegEase`로 만든다.
  - 사라짐은 `fade=t=out:st=<끝-OUT>:d=<OUT>:alpha=1`이다(`exitNext`면 생략).
  - 카운트업: 단계 그림마다 입력 하나를 두고 `enable` 구간으로 바꿔 끼운다(자막 단계 그림과 같은 방식).
  - 마키: 띠를 두 번 이어 붙인 PNG에 `x='<x>-mod(t*<v>,<w/2>)'`.
  - 기존 글자·이미지 요소의 `anim:'slide'`와 `ease`도 같은 식으로 overlay x/y에 반영한다. 기존 `rise` 식은 그대로 둔다.
- [ ] **Step 4: 통과 확인 + 메모리 기록**
  - 측정용 일회성 스크립트(커밋하지 않음)로 사진 장면 8장 렌더와 board 8장 렌더를 한 번씩 돌린다. ffmpeg 자식 프로세스의 최대 메모리는 `/usr/bin/time -l` 출력으로, Node의 메모리는 `process.memoryUsage().rss`로 잰다. 숫자는 계획 끝 '기록' 절에 적는다.
  - 판정: board 렌더 최대 RSS가 사진 렌더의 1.5배 이하이고 400MB를 넘지 않는다.
- [ ] **Step 5: 커밋** `feat: 정보 전달 요소 MP4 렌더(부분 overlay·카운트업·마키, 뷰어와 같은 이징 식)`

### Task 5: AI 대본 — 영상 유형·세부 모양·장면 요소

**Files:**
- Modify: `features/video/utils/shorts-script.ts`, `features/video/services/shorts-ai.ts`, `features/video/services/editor-service.ts`(라벨만)
- Test: `features/video/__tests__/video-info-script.test.ts`

**Interfaces:**
- Consumes: Task 1 `validateVisual`·`cardFallback`·`VISUAL_LIMITS`
- Produces:
  - `ShortsRequest`에 `type:'info'`, `shape?:InfoShape`
  - `export type InfoShape='why'|'compare'|'numbers'|'howto'|'list'|'news'`
  - `export const INFO_SHAPES:Record<InfoShape,{label:string;flow:string;prefer:VisualKind[]}>` (설계 3절 표 그대로)
  - `ShortsScene.visual?:SceneVisual`, `ShortsScript.shape?:InfoShape`, `ShortsScript.replaced?:number`
  - `shortsDoc`/`longDoc`는 `script.type==='info'`이면 `look:'board'`로 만든다.

- [ ] **Step 1: 실패하는 시험**
  - `validateShortsRequest({type:'ad',…})`는 `/준비 중/`을 던진다. `type` 없으면 `'info'`가 기본이다.
  - `shortsPrompt`에 세부 모양 대본 구성 문장과 요소 고르기 규칙("숫자가 핵심인 문장 → number")이 들어 있다. JSON 모양에 `"visual"`이 있다.
  - `validateShortsScript`에 맞지 않는 visual 2개(`kind:'x'`, 상자 7개)가 들어오면 두 장면이 `card`(그 장면 핵심어)로 바뀌고 `replaced===2`이다.
  - `sampleShortsScript`(자료에 "27.6%" 문장)는 그 장면에 `number`, 숫자가 없는 장면에 `card`를 둔다.
  - `shortsDoc`(info)의 결과 `look==='board'`이고 각 장면에 `visual`이 있다. 9:16은 위 고정 제목 layer가 그대로 있다.
  - `longDoc`(info)는 16:9 board다.
  - 사진 `visual:{kind:'photo'}` 장면은 기존 사진 칸을 그대로 쓴다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
  - 지시문은 설계 7절 문장을 쓴다. 기존 S·L 특징 줄(`ruleLines`)은 유지한다.
  - '사진은 장면의 30% 이하'를 지시문에 넣는다.
- [ ] **Step 4: 통과 확인** + 기존 `video-shorts-ai`·`video-success-rules` 시험 통과 + tsc
- [ ] **Step 5: 커밋** `feat: AI 대본에 영상 유형(정보 전달)·세부 모양·장면 요소`

### Task 6: 만들기 화면 — 유형 고르기, 템플릿 탭 지우기, 장면별 그림·자막 자리

**Files:**
- Modify: `features/video/components/app.tsx`(탭 두 개만), `features/video/services/editor-service.ts`(상태 응답에서 `templates` 빼기, `create`(템플릿) 동작은 인계함 초안에 쓰이면 남김), `features/video/components/shorts-maker.tsx`, `lib/cora/navigation-model.ts`(영상 안내 글에서 '템플릿' 빼기)
- Delete: `features/video/components/template-picker.tsx`(다른 곳에서 안 쓰면)
- Test: `features/video/__tests__/video-info-maker.test.ts`(서비스 응답·인계함 경로), 미리보기 확인

**Interfaces:**
- Consumes: Task 5 `INFO_SHAPES`·요청 필드
- Produces: `shorts-create` 요청에 장면별 `images:('ai'|'upload'|'none')[]`(화면 상태만, 서버는 그대로)와 `captionPos?:{x:number;y:number}`

- [ ] **Step 1: 실패하는 시험**
  - `editorAction(…,{action:'state'})`(목록 응답)에 `templates`가 없다.
  - 제작 인계함 `claim-request`는 여전히 초안을 만든다(기존 시험 통과로 확인).
  - `shorts-create`에 `captionPos:{x:.5,y:.6}`를 주면 문서 `captionPos`에 들어간다. 숏폼에서 `y>.65`는 `.65`로 잘린다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — 만들기 화면 순서는 ① 영상 유형 → ② 숏폼·롱폼 → ③ 세부 모양(비우면 AI가 고름) → ④ 주제·자료 → ⑤ 대본 확인이다.
  - **영상 유형:** 정보 전달은 고를 수 있고, 광고·홍보·후기·일상은 "준비 중"으로 눌리지 않는다.
  - **장면 요소:** 대본 확인에서 장면마다 요소 종류를 작은 이름표로 보여 주고 종류를 바꿀 수 있다.
  - **그림 고르기:** 장면마다 그림을 'AI로 만들기 / 내가 올리기 / 화면 요소만' 중에서 고른다. 비용 동의 장 수는 'AI로 만들기'만 센다.
  - **자막 자리:** '자막 자리'를 위·가운데·아래 세 칸으로 고른다.
  - **'영상만' 모양:** 이름을 '영상 위 꾸밈 없음'으로 바꾸고, 옆에 '자막 입히기' 켜기/끄기를 둔다(인스펙터의 모양 칸).
- [ ] **Step 4: 통과 확인** + 미리보기 확인
  - `/video?new=1`에서 탭이 두 개인지 본다.
  - 정보 전달 → 대본 만들기를 한다(오프라인 예시 대본: `cora-merge-full` 미리보기, `CORA_GATEWAY=offline`).
  - 장면 요소 이름표와 그림 고르기를 확인하고 캡처한다.
- [ ] **Step 5: 커밋** `feat: 영상 만들기를 유형(정보 전달)부터 고르게, 템플릿 탭 없애기, 장면별 그림 고르기·자막 자리`

### Task 7: 편집기 '화면 요소' 칸과 요소 애니메이션 고르기

**Files:**
- Modify: `features/video/components/nle/inspector.tsx`
- Test: `features/video/__tests__/video-info-board.test.ts`(문서 수정 도우미가 있으면 그 시험) + 미리보기

**Interfaces:**
- Consumes: Task 1 타입·`MOTION_DEFAULTS`·`validateVisual`
- Produces: `export function setVisual(doc:VideoDoc,i:number,v:SceneVisual|null):VideoDoc`(`utils/timeline.ts`)

- [ ] **Step 1: 실패하는 시험** — `setVisual(doc,0,{kind:'list',items:['가','나'],numbered:true})` 뒤 `validateVideoDoc`를 통과한다. `setVisual(doc,0,null)`은 `visual`을 지운다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — 인스펙터 장면 칸에 '화면 요소' 칸을 둔다.
  - 종류를 고른다.
  - 내용 입력: 목록·표는 줄마다 입력칸, 숫자는 값·이름표.
  - '움직임' 칸에서 등장(페이드인·슬라이드인·스태거·카운트업·마키), 이징(시작 느리게·끝 느리게·둘 다·일정), 길이, 방향을 고른다.
  - '사라지기' 켜기/끄기.
  - 글자 요소의 나타남 고르기에 '밀려 들어오기(slide)'와 이징을 더한다.
- [ ] **Step 4: 통과 확인** + 미리보기에서 종류를 바꾸고 움직임을 바꿨을 때 뷰어가 바로 바뀌는지 캡처
- [ ] **Step 5: 커밋** `feat: 편집기에서 화면 요소 내용·움직임(이징 포함) 고치기`

### Task 8: 검수와 AI 검수

**Files:**
- Modify: `features/video/utils/review.ts`, `features/video/services/ai-review.ts`
- Test: `features/video/__tests__/video-info-script.test.ts`(추가)

- [ ] **Step 1: 실패하는 시험**
  - board 문서에서 사진 장면이 4/10이면 `id:'info-photos'`(should, rule 'S15'·롱폼 'L4')가 나온다.
  - 요소 장면이 61초 넘게 그대로면(롱폼) `still-long-i`가 나온다.
  - `aiReviewPrompt`의 scenes JSON에 `visual` 종류와 글이 있다.
- [ ] **Step 2–4: 구현·통과**
- [ ] **Step 5: 커밋** `feat: 정보 전달 영상 검수(사진 비율·요소 정지), AI 검수 자료에 화면 요소`

### Task 9: 마무리

- [ ] `npm test` 전체 통과, `npx tsc --noEmit -p .`, 빌드 확인 worktree에서 `npx next build` 성공
- [ ] 미리보기에서 정보 전달 숏폼·롱폼을 하나씩 처음부터 끝까지 만든다: 만들기 → 편집 → MP4. 프레임 시트를 보내 사용자에게 보여 준다.
- [ ] `docs/유비_작업/2026-10-23_AI_로직_설명.md`에 정보 전달 대본·요소 한 절을 추가하고, 설계 문서 상태를 '구현됨'으로 바꾼다.
- [ ] 커밋·origin·vince 푸시

## 기록

- Task 4 메모리(2026-10-29, 맥 M 시리즈, 1080p 최종 화질, 8장×5초, 합성 음성).
  - 측정값: 사진(매거진) 렌더 최대 RSS 320MB, 판 렌더 335MB(기준 400MB 이하·사진의 1.5배 이하 통과). 렌더 시간은 사진 13.4초, 판 7.2초.
  - 처음 구현은 442MB였다. 카운트업 단계 그림 14장을 입력 14개로 열었기 때문이다.
  - concat 입력에 시작 시각을 `setpts`로 늦췄더니 여전히 420MB였다(버퍼).
  - 앞에 투명 그림을 넣는 방식으로 바꿔 335MB가 됐다.
