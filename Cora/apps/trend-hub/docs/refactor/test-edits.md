# 고친 테스트 (지운 모듈을 쓰는 시험 블록만 걷어냄)

파일 전체를 지우지 않고, 지운 기능을 쓰는 시험 하나만 뺀 곳. 남은 시험은 그대로 돈다.

| 파일 | 사라진 모듈 | 뺀 시험 |
|---|---|---|
| tests/cora-client-content.test.ts | analytics, ops/report | analytics: scoped CSV, report and experiment metadata cannot cross cli |
| tests/cora-client-content.test.ts | analytics, ops/report | database-only restore preserves old personal assets and new client bin |
| tests/cora-client-content.test.ts | analytics, ops/report | existing unscoped library/ad/work-item rows migrate additively without |
| tests/cora-editor-read-expiry.test.ts | executions | first execution-history read only initializes the existing empty campa |
| tests/cora-editor-read-expiry.test.ts | executions | editor and owner reads without stale runs write nothing; outsiders are |
| tests/cora-gateway-receipt.test.ts | execution-stop, executions | real gateway rejection records failed batch receipt, no output and no  |
| tests/cora-gateway-receipt.test.ts | execution-stop, executions | stopped request keeps unknown state and late rejected gateway metadata |
| tests/cora-inputs.test.ts | help, linkpage | Link page: owner saves, slugs are unique across accounts, reserved and |
| tests/cora-inputs.test.ts | help, linkpage | Link page validation: https-only links, label and count limits, colour |
| tests/cora-inputs.test.ts | help, linkpage | Link page HTML: hostile user text is escaped, no script or event handl |
| tests/cora-inputs.test.ts | help, linkpage | Link page clicks: counted per link, only known links resolve, removed  |
| tests/cora-inputs.test.ts | help, linkpage | Contact: honeypot is silently not stored; field limits; per-IP rate li |
| tests/cora-instagram-connect.test.ts | loop-service | Loop daily tick: once per Korean day after the set hour, collects Inst |
| tests/cora-instagram-connect.test.ts | loop-service | Instagram connect: one Cora user can connect several accounts; daily c |
| tests/cora-media-reels.test.ts | media-store | SigV4 signer matches the AWS documented example (GET object with Range |
| tests/cora-media-reels.test.ts | media-store | Public media upload: signed PUT to the bucket, public URL returned, on |
| tests/cora-meta-data-deletion.test.ts | loop-service | 삭제 요청: 그 Instagram 계정의 연결(토큰)을 모든 Cora 계정·추적 묶음에서 지우고 확인 코드로 상태를 볼 수 있 |
| tests/cora-operations-status.test.ts | executions | pure operational snapshot preserves expired running/configuration; exe |
| tests/cora-plain-source.test.ts | weekly-service | RF017 plain URL preview is read-only; explicit fact and weekly saving  |
| tests/cora-selected-copy.test.ts | execution-stop | late valid selected response remains blocked after stop or brand chang |
| tests/cora-source-errors.test.ts | weekly-service | S132 strategy preview and weekly URL failure preserve all initialized  |
| tests/cora-workspace-settings.test.ts | blog-filter | Blog filter: derived status, brand, keyword, kind |
| tests/cora-workspace-settings.test.ts | blog-filter | Blog filter: date range uses Asia/Seoul day boundaries (inclusive from |
| tests/cora-workspace-settings.test.ts | blog-filter | Blog filter: limit clamps to 50 and cursor pages are stable under inse |

## 손으로 고친 것
- tests/cora-account.test.ts: 결제 저장소(BillingStore) 호출과 '결제 기록 보존' 단언을 뺌(결제 기능 삭제).
- tests/cora-instagram-connect.test.ts: 'Loop daily tick' 시험을 지우고, 여러 계정 연결 시험에서 loop 수집 부분만 뺌(연결·해제 단언은 유지).
- tests/cora-meta-data-deletion.test.ts: igOf를 instagram-connect에서 가져오도록 경로 수정.
- tests/cora-release.test.ts: 제품 모드 시험을 '늘 focused'로, 지운 라우트의 허용 단언을 '닫혀 있음' 단언으로 바꿈.
- tests/cora-preparation-recovery.test.ts: 지운 `view=ads`가 이제 거절되는 것을 확인하도록.
- tests/cora-shorts-human-review-request.test.ts: studio.tsx 글자 검사에서 지운 상태 이름(adDirty 등)을 뺌.
- tests/cora-source-preview.test.ts·cora-text-ai-state.test.ts: 지운 화면 파일(source-import, strategy-workspace, loop) 검사를 뺌.
- 지운 라우트(production-claims·requests·results, campaign, strategy, discover, campaign-content-feedback)에 대한 releaseDenial 단언을 해당 라이브러리 시험에서 뺌(라이브러리와 그 시험은 남김).
- cora-legacy-access: /settings를 보호 경로 예시에서 공개 경로로 옮김(새 /library·/settings 화면)
- cora-release: 라우트가 export const GET = defineRoute(...) 모양이 되어 메서드 찾는 정규식을 함수·상수 둘 다 받게 고침
- cora-draft-brand-review·shorts-human-review-request·text-ai-state: studio.tsx를 조각으로 나눠, 원문 검사는 readStudioSource(스튜디오 조각 전체를 이어 붙임)로 바꿈
- cora-store-startup: 시작 때 projects에 deleted_at 열이 더해지므로 옛 DB 비교를 원래 6개 열로 한정
- cora-instagram-connect·cora-client-access: ig_accounts에 deleted_at이 더해져 위치 인자 INSERT를 열 이름 INSERT로 고침; cora-instagram-refresh-race: 연결 해제 뒤 '살아 있는 행'만 본다(해제는 토큰을 비우고 deleted_at을 채움)
- lib/schemas/__tests__/schemas.test.ts: 가입 검사에 만 14세 확인(`ageConfirmed`)이 필수가 되어, 이메일 정리를 보는 시험의 입력에 `ageConfirmed: true`를 더함(단언은 그대로).
- features/video/__tests__/video-success-rules.test.ts: 숏폼 장 수 상한이 8 → 20이 되어(11/1 사용자 요청, 한 장면 2~3초), 상한을 넘는 예를 12장/"3~8장"에서 21장/"3~20장"으로 바꿈.
- features/video/__tests__/video-speech-text.test.ts: 숏폼 문장 사이 여백이 0.14 → 0.08초가 되어(11/1 사용자 요청, 템포 빠르게) 숫자 대신 상수로 계산하게 함.
- features/video/__tests__/video-success-rules.test.ts: 숏폼 장 수 상한 15(11/2 사용자)에 맞춰 넘는 예를 16장/"3~15장"으로.
- features/video/__tests__/video-long-edit.test.ts: 11/2 사용자 요청(디자인의 그라데이션 싹 빼기)으로 기본 디자인도 url(#shade)를 그리지 않는다고 바꿈.
- features/video/__tests__/video-reel.test.ts: 11/2 영상 장면 그라데이션 없음(표지 글자가 있는 첫 장면 포함).
- features/video/__tests__/video-viewer-timeline.test.ts: 매거진 그라데이션(id sh)을 뺀 뒤 id 겹침 막기를 필름 결 filter(id grain)로 확인.
- features/video/__tests__/cora-video-scene-render.test.ts: 'the clip moves'를 평균 밝기 대신 픽셀 비교로(testsrc는 평균 밝기가 일정해 그늘이 빠지자 같아짐).
- features/video/__tests__/video-reel.test.ts: 11/2 사용자(썸네일과 영상 내용은 별개)에 따라 사진 릴스 표지 글자가 첫 장면 요소가 아니라 문서 썸네일(thumbnail)에 들어간다고 바꿈.
