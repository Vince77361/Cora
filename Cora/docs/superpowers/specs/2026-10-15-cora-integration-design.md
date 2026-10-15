# 교수님 Cora와 유비 Cora 통합 설계

- 작성: 2026-10-15
- 상태: 구현 완료(리뷰 대기)
- 작업 브랜치: `cora/yubi-integration` (brhyu614/Cora `cora/founder-work` 59a8d47에서 시작)
- 작업 위치: `~/Projects/cora-merge/professor`(교수님 저장소 클론), `~/Projects/cora-merge/mine`(내 `task/prepare-photo-planning` 클론, 사진 계획 원본)

## 1. 목표

교수님 Cora(`cora/founder-work`)에 내가 만든 기능을 모두 넣는다. 같은 일을 하는 코드가 겹치면 내 코드를 쓴다. 내 코드는 개인 위키의 코딩 원칙에 맞춰 `features/` 구조로 둔다.

완료 기준

- 아래 2절의 기능이 한 브랜치에서 모두 동작한다.
- 겹치는 영상 렌더는 내 렌더러 하나만 남는다(교수님 `renderVideo`·`renderMotion` 제거).
- `npm run typecheck` 통과, `npm test`는 이 Mac에서 원래 실패하던 Pillow 의존 4건 말고 모두 통과.
- 화면은 브라우저로 직접 확인: `/video`, `/studio`(카드 편집·카드→MP4), `/prepare`(사진 계획).
- push와 PR은 끝난 뒤 따로 확인을 받고 한다(위키 권한 정책).

## 2. 합칠 기능

| 기능 | 출처 | 교수님 코드와 겹침 |
|---|---|---|
| 인스타 인사이트(도달·저장·공유·조회) | `cora/yubi-instagram-insights` | 없음. 교수님 `instagram-snapshot.ts` 안에 덧붙인 것 |
| 영상 편집기 `/video` 전체(장면 렌더, 음성, 자막, 전환, 차트, 색 보정, 효과음, 내보내기 등) | `cora/yubi-video-editor` | **있음**: 카드→MP4 렌더(`lib/cora/video.ts`), 글자 모션(`lib/cora/video/motion.ts`) |
| 카드 편집기 확장(글꼴, 비율·언어, 장수, 템플릿 찾기, 캔버스 끌기, 레이어 묶기 등) | `cora/yubi-card-editor` | 없음. 교수님 편집기 위에 덧붙인 것 |
| 사진 계획·묶음 생성·사진 속 글자 검사 | 내 저장소 `task/prepare-photo-planning`(10/8 사본 계열) | 없음. 교수님 저장소에는 사진 생성 모듈이 한 번도 없었음. 교수님 `/prepare`에 새로 붙인다 |

넣지 않는 것: `research/manual-production`(3층 평가기 등 macOS 전용 연구 도구). 서버용으로 바꿀 때 따로 옮긴다.

그대로 두는 교수님 코드: 쇼츠 만들기(`lib/cora/video/shorts.ts`, 긴 영상 자르기)는 내 코드에 같은 기능이 없어 겹치지 않는다. 낭독 길이 추정(`lib/cora/video/narration.ts`)은 내 무료 가짜 음성이 이미 이 추정을 쓰므로 그대로 둔다.

## 3. 겹치는 영상 렌더를 내 것으로 바꾸기

교수님 `renderVideo(userId, id, frames, seconds, scenes, opts)`는 카드 PNG를 이어 붙이고 자막(트랙·입히기)과 배경음악을 넣는다. 이걸 쓰는 곳은 두 군데다.

- `app/api/cora/video/route.ts`: 스튜디오의 카드→MP4
- `lib/cora/production-video.ts`: 제작 결과 영상

바꾸는 방법

1. `features/video`에 **카드 영상 어댑터** `renderCardVideo`를 둔다. 카드 PNG 한 장을 장면 하나로 바꿔 내 장면 렌더러로 그린다.
   - 장면 배경 = 카드 PNG 그대로(그림자·브랜드 줄·제목을 덧그리지 않는 `card` 장면).
   - 장면 시간·자막 한 줄·강조 단어는 교수님 장면 입력(`timeline`)에서 그대로 옮긴다.
   - 교수님 카드 영상에는 장면 움직임이 없다(카드를 이어 붙이기만 함). 바꾼 뒤 기본값은 움직임 없음·바로 넘김으로 두어 지금과 같은 결과를 내고, 움직임·전환은 고를 수 있게만 연다.
   - 배경음악 볼륨·끝 페이드는 내 `bgm` 형식으로 옮긴다.
2. 교수님 기능 중 내 렌더러에 없는 것을 내 렌더러에 더한다. 기능이 줄면 안 되기 때문이다.
   - 자막 트랙(MP4 안의 끌 수 있는 자막, `mov_text`)과 언어 표시(`kor`·`eng`).
   - 자막 입히기 끄기(`burn:false`이면 화면에 자막을 그리지 않고 트랙만).
   - 교수님 자막 스타일(글자 크기·색·강조색·위치)을 내 자막 그리기에 "직접 지정" 스타일로 더한다. 내 프리셋 4종은 그대로 둔다.
   - 낭독 길이 경고(`checkNarration`)를 결과에 그대로 싣는다.
3. 저장 위치(`videoPath`), 버전 충돌(F052), 사용자 잠금, 매니페스트 검사(`enforceManifest`)는 교수님 경로를 그대로 쓴다. 바뀌는 건 "그리는 함수" 하나다.
4. 글자 모션(`renderMotion`, 숨김 기능)은 내 렌더러로 같은 결과를 만든다: 제목 장면 하나 + 줄마다 자막이 차례로 나타나는 장면.
5. 교수님 `renderVideo`·`bgmFilter`·`renderMotion`을 지우고, 그 시험은 같은 기대(길이·크기·자막 트랙·소리)를 새 어댑터로 확인하도록 고친다. 기대를 낮추지 않는다.

롱폼: 내 렌더러는 16:9와 장면 20개 × 30초(최대 10분)를 지원한다. 연구 도구에 있던 "장 제목 계속 표시"는 이번 범위가 아니다.

## 4. 폴더 구조(`features/`)

위키 원칙: 기능 단위로 모으고, `app/`은 라우팅만, 어디에 둘지는 쓰는 쪽이 정하고, 기능끼리는 서로의 내부를 직접 부르지 않는다(공개 입구 `index.ts`만 쓴다).

```text
apps/trend-hub/
├── app/                         # 라우팅만. route.ts·page.tsx는 features의 공개 입구를 부르는 얇은 파일
├── features/
│   ├── video/                   # 영상 편집기 + 장면 렌더러 + 카드 영상 어댑터
│   │   ├── components/          # app.tsx, template-picker.tsx, scene-editor.tsx, pro-controls.tsx, editor.module.css
│   │   ├── services/            # editor-service, editor-store, handoff, fact-check, card-video(어댑터)
│   │   ├── render/              # scene-video, scene-frame, text-outline, tts, grade, sfx-file, export-gif, font-sample
│   │   ├── utils/               # scene-doc, editing, video-template, starter-templates, voices, sfx, export-settings, image
│   │   ├── __tests__/
│   │   └── index.ts             # 다른 곳이 쓰는 공개 입구
│   ├── card-editor/             # 내가 더한 카드 편집 코드(글꼴 제공, 캔버스, 장수, 템플릿 찾기, 번들 fontconfig)
│   ├── instagram-insights/      # 인사이트 수집과 게시물 지표 문구
│   └── photo-planning/          # 사진 계획·묶음 생성·사진 속 글자 검사·사진 화면
├── lib/cora/                    # 교수님 코드(그대로). 내 기능이 필요하면 features/*/index.ts만 부른다
└── tests/                       # 교수님 시험(그대로)
```

- 클라이언트 화면이 부르는 파일에는 노드 전용 코드(fs·FFmpeg)를 두지 않는다. 그래서 `utils/`(브라우저에서도 쓰는 순수 코드)와 `render/`·`services/`(서버 전용)를 나눈다.
- 교수님 파일 안에 덧붙인 내 수정(카드 편집기의 `model.ts`·`artwork.ts`·`studio.tsx`·`editor-layers.tsx`·`library.tsx`, 인사이트의 `instagram-snapshot.ts`, `release.ts`)은 그 파일에 남긴다. 덧붙인 덩어리가 크면 함수로 빼서 `features/*`로 옮기고 교수님 파일은 그 함수를 부르기만 한다.
- `npm test`가 `features/*/__tests__/*.test.ts`도 돌리도록 `package.json`을 고친다.

## 5. 위키 원칙을 내 코드에 맞추기

- 주석·문서는 한국어. 무엇이 아니라 왜를 짧게. 파일 첫 줄에 한 줄 설명.
- 시험 이름은 한국어 문장.
- 컴포넌트는 `function` 선언, 앱 코드는 `@/` 경로, `any` 없음, 타입 단언은 외부 응답에만.
- 제품 화면에 이모지 없음.
- 커밋은 `feat:`·`refactor:`·`fix:`·`test:`·`docs:` + 한국어 본문, 한 커밋에 한 목적.
- 교수님 코드의 주석·구조는 바꾸지 않는다(협업 프로젝트는 팀 규칙이 우선이라는 위키 결정).

## 6. 순서

1. `cora/yubi-integration`에 `cora/yubi-card-editor`(영상 포함)와 `cora/yubi-instagram-insights`를 합친다. 시험.
2. 내 코드를 `features/`로 옮기고 위키 원칙(한국어 주석·시험 이름)에 맞춘다. 동작은 바꾸지 않는다. 시험.
3. 사진 계획을 `features/photo-planning`으로 옮겨 교수님 `/prepare`에 붙인다. 시험과 화면 확인.
4. 카드 영상 어댑터와 자막 트랙·입히기 끄기를 넣고, 카드→MP4·제작 결과 영상·글자 모션을 내 렌더러로 바꾼 뒤 교수님 렌더 코드를 지운다. 시험과 화면 확인.
5. 문서 정리, 전체 시험, 그다음 push·PR 여부를 묻는다.

## 7. 위험과 대응

- **교수님 영상 시험이 깨질 수 있음**: 기대값(길이·크기·자막 트랙·소리)은 그대로 두고 부르는 함수만 바꾼다. 기대를 바꿔야 하면 이유를 커밋에 적는다.
- **사진 계획은 10/8 사본 계열 코드**: 교수님 `/prepare`·저장소 구조와 다를 수 있다. 화면에 붙이는 부분은 교수님 `/prepare` 구조에 맞춰 새로 쓴다. 유료 사진 생성은 기본이 합성 이미지이고 실제 호출은 비용 상한 안에서만.
- **이 Mac의 Pillow 의존 시험 4건**은 원래 실패. 새로 늘어나는 실패는 0이어야 한다.

## 구현 중 정한 것

- `features/video/index.ts`에서 CAPTION_STYLES는 제외한다(그런 심볼이 없고 CAPTION_PRESETS는 sharp 의존이라 브라우저 입구에 못 둠).
- `features/video`에 세 번째 공개 입구 `fonts.ts`(BUNDLED_FONTS·FontId만)를 둔다(index.ts가 CSS 모듈을 끌어와 node 시험이 깨짐).
- 합성 사진은 운영(NODE_ENV=production)에서 `CORA_IMAGE_TEST_ONLY=1`일 때만 켜고, fal 설정이 빠졌으면 합성으로 바꾸지 않고 꺼짐+이유를 보인다.
- `renderVideo`만 먼저 지우고 `bgmFilter`는 motion.ts가 쓰므로 모션 전환 때 지웠다.
- 입히는 자막에 번들 글꼴에 없는 글자(이모지 등)는 거절(400)한다(교수님 결정 D143·D68).
- (사전 판정 1) 계획에 주석으로만 적힌 시험(사진 계획·카드 기능)은 실제 단언으로 작성한다.
- (사전 판정 2) 사진 계획의 AI 호출 예약·정산·실패 처리는 교수님 `campaign.ts` 흐름(`reserveGeneration` → `recordRunUsage`/`recordRunFailureUsage`)을 따른다.
- 배경음악만 있는 영상(카드·글자 모션 어댑터)에는 소리 크기 맞춤(loudnorm)을 걸지 않는다: 걸면 교수님이 정한 음악 볼륨(0~1)이 모두 같은 크기(약 -16 LUFS)로 뭉개진다. 실제 음성이나 효과음이 있을 때(/video 편집기)는 예전처럼 맞춘다. 별도 옵션 대신 렌더러 조건으로 처리했다.
