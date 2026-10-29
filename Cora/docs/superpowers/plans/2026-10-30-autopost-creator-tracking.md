# 자동 게시·인플루언서 성과 추적 구현 계획

> 실행: 이 세션에서 직접(Native). 단계마다 실패하는 시험 먼저 → 구현 → 통과 → 커밋.

**목표:** 승인된 콘텐츠를 예약 시각에 Instagram(또는 시험 모드)으로 자동 게시하고, 크리에이터 게시물 성과를 평소 대비로 실시간 추적한다.

**설계:** `docs/superpowers/specs/2026-10-30-autopost-creator-tracking-design.md`

**구성:** 기존 승인·게시 준비(`ops/composer`)·대기열(`publishing/queue`)·예약 작업(`scheduler`)·Instagram 어댑터를 잇고, 새 기능은 `features/autopost`, `features/creator-tracking` 두 폴더에 둔다. 다른 기능의 내부는 부르지 않고 `server.ts`·`index.ts` 입구만 쓴다.

## 공통 규칙

- 환경 변수: `CORA_AUTOPOST=1`(게시 틱), `CORA_TRACKING=1`(추적 틱), `CORA_LIVE_PUBLISH=1`(실제 게시 허용), `CORA_TRACK_DAILY_CALLS`(기본 200). 모두 기본 꺼짐. 틱은 `CORA_SCHEDULER=1`일 때만 자동으로 돈다.
- focused 모드 공개 범위(`lib/cora/release.ts`)와 공개 경로(`legacy-access.ts`)에 새 화면·API를 등록하고, `tests/cora-release.test.ts` 목록을 맞춘다.
- 외부 응답(TikHub·Instagram)은 숫자만 꺼내 범위를 검사한다. 토큰은 암호화 저장, 화면에 내보내지 않는다.
- 이번 작업에서 실제 게시·실제 TikHub 호출을 하지 않는다. 시험은 가짜 전송(transport)으로.

## 1부. 자동 게시

### 과제 1. 공개 이미지 저장소와 주소
- 만들기: `lib/cora/publishing/public-media.ts` — `PublicMedia(db).put(user, bytes, 'image/jpeg', ttlMs)` → 토큰(32바이트 base64url), `get(token, now)` → 만료 전이면 바이트, `sweep(now)`.
- 만들기: `app/api/cora/public-media/[file]/route.ts` — `GET /api/cora/public-media/<토큰>.jpg`, 로그인 없음, `Cache-Control: public, max-age=300`, 없거나 만료면 404.
- 시험: 저장·읽기·만료 뒤 404, 다른 확장자 거부, 토큰 형식 검사.

### 과제 2. 승인 버전 카드 JPEG
- 만들기: `lib/cora/publishing/card-jpeg.ts` — `renderCardJpegs(project): Promise<Buffer[]>` (`savedPngSourceData` + sharp JPEG, 장당 8MB 이하, 최대 10장).
- 시험: JPEG 머리(0xFFD8), 장 수, 11장 이상 거부.

### 과제 3. 자동 게시 설정과 실제 게시 조건
- 만들기: `features/autopost/utils/rules.ts` — `validateSettings(v)`, `liveGate({env, scopes, allowLive})` → `{live, reasons[]}`, `postTimeFor(deadline|null, 'HH:MM', now)` → 서울 `YYYY-MM-DDTHH:MM`.
- 만들기: `features/autopost/services/store.ts` — 표 `autopost_settings(user_id, client_id, enabled, ig_user_id, time, allow_live, updated)`, `autopost_targets(queue_id PK, user_id, client_id, ig_user_id, live, created)`.
- 시험: 설정 검사, 네 조건 하나씩 빠질 때 이유, 게시 시각 규칙(마감일 있음/없음/이미 지남).

### 과제 4. 승인하면 자동 예약
- 만들기: `features/autopost/services/after-approval.ts` — `autopostAfterApproval(store, user, reviewId, now)`: 승인 유효·고객사 설정 켜짐이면 주간 계획 마감일로 시각을 정해 `createScheduledPlan(scheduleJob:true)` → `autopost_targets` 기록. 꺼져 있으면 아무것도 안 함. 같은 승인 두 번은 한 예약.
- 고치기: `app/api/cora/reviews/route.ts` — 승인 성공 뒤 위 함수를 부르고, 실패는 알림만(승인은 성공).
- 시험: 켜짐/꺼짐, 마감일 반영, 중복 승인, 실제 게시 조건 불충족이면 live=0.

### 과제 5. 게시 틱: 시험 모드와 실제 게시
- 만들기: `features/autopost/services/provider.ts` — `instagramQueueProvider({token, igUserId, media, render, origin, adapter})`: submit(snapshot) = 카드 JPEG → 공개 주소 → 어댑터 submit, status = 어댑터 status. 제출 직전에 실제 게시 조건을 다시 확인해 안 맞으면 `failed`(이유).
- 고치기: `lib/cora/scheduler-handlers.ts` — `publication_tick`이 대상 기록이 live면 위 제공자, 아니면 모의. focused 모드에서도 `autopost` 의존성이 켜져 있으면 실행.
- 고치기: `lib/cora/scheduler-runner.ts` — focused에서 `CORA_AUTOPOST=1`이면 예약 작업(`publication_tick`)도 돌린다. `startScheduler` 조건에 반영.
- 시험: 가짜 Instagram 전송으로 컨테이너 → FINISHED → 게시 주소, 조건 바뀌면 실패, 모의 기본값, focused 꺼짐 유지.

### 과제 6. 자동 게시 API와 화면
- 만들기: `app/api/cora/autopost/route.ts` — GET(고객사별 설정, 연결 계정, 예약 목록·상태·시험/실제, 자동 준비 상태), POST `save-settings`, `cancel`.
- 만들기: `features/autopost/components/autopost-page.tsx`, `app/results/autopost/page.tsx`. '결과' 화면에 링크.
- 시험: API 소유자 검사, release 목록.

## 2부. 성과 추적

### 과제 7. 추적 규칙
- 만들기: `features/creator-tracking/utils/model.ts` — `parsePostUrl(url)` → shortcode, `nextPollAt(postedAt, now)`(48h 1시간 / 7일 6시간 / 30일 24시간 / 그 뒤 null), `multipleOf(views, baselineViews)`, `summarize(posts)`.
- 시험: 링크 형태(p/reel/reels, 쿼리), 경계 시각, 배수 반올림.

### 과제 8. 추적 저장소
- 만들기: `features/creator-tracking/services/store.ts` — 표 `track_groups`, `track_posts`, `track_snapshots`, `track_calls`, `track_baselines`, `track_invites`, `creator_connections`, `creator_oauth_states`.
- 시험: 묶음·게시물 추가(중복 한 번), 소유자 격리, 하루 호출 한도.

### 과제 9. 수집 원천
- 만들기: `features/creator-tracking/services/sources.ts` — `tikhubPostInfo(key, transport)(shortcode)` → `{username, postedAt, views, likes, comments}`; 기준선은 `features/discovery/server`의 `tikhubSource().account`로 최근 릴스 → 중앙값. `connectedPostMetrics(token, transport)(shortcode)` → 크리에이터 게시물 목록에서 shortcode를 찾고 `collectMediaInsights`로 도달·저장·공유·조회.
- 시험: 가짜 응답 읽기, 깨진 값 버림, 연결 게시물 찾기 실패.

### 과제 10. 추적 틱과 새로고침
- 만들기: `features/creator-tracking/services/tick.ts` — `trackingTick(store, deps, now)`: 갱신 시각이 된 게시물 최대 20개, 연결 원천 먼저, 아니면 공개 원천(하루 한도), 시점 기록·다음 시각. `refreshPost`(10분 제한).
- 고치기: `scheduler-runner.ts` — `CORA_TRACKING=1`이면 틱마다 실행.
- 시험: 주기·한도·10분 제한·원천 선택.

### 과제 11. 크리에이터 연결 링크
- 고치기: `lib/cora/instagram-connect.ts` — 코드 교환 부분을 `exchangeCode(code)`로 분리(기존 동작 그대로).
- 만들기: `features/creator-tracking/services/invite.ts` — 초대 만들기(7일, 1회), 연결 시작(state를 `creator_oauth_states`에), 콜백 처리, 끊기.
- 고치기: 콜백 라우트 — state가 크리에이터 것이면 로그인 없이 처리하고 `/creator/connect/<초대>`로 돌려보냄.
- 만들기: `app/creator/connect/[invite]/page.tsx`(공개), `app/api/cora/creator-connect/route.ts`.
- 시험: 만료·재사용 거부, 다른 사람 state 거부, 끊기.

### 과제 12. 추적 API와 대시보드
- 만들기: `app/api/cora/tracking/route.ts` — GET(묶음·게시물·추이·합계), POST `create-group`, `add-post`, `remove-post`, `refresh`, `create-invite`.
- 만들기: `features/creator-tracking/components/tracking-page.tsx`, `app/results/tracking/page.tsx`. 60초마다 다시 읽기, 작은 추이 그래프.

## 3부. 마무리
- `render.yaml`에 새 환경 변수(꺼짐), 설계 문서 상태, 전체 시험·빌드, 커밋·푸시.
