# 새 뼈대 작업 기록 (cora/yubi-match-base)

기준: `cora/yubi-integration` 끝(aecee30). 테스트 기준선: 2352개 중 통과 2350, 실패 0, 건너뜀 2
(건너뜀 2개: OCR 실행 파일 없음, 원본 관측 DB 필요). 파일별 수는 `tests/baseline/tests.txt`(파일 통과 실패 건너뜀).
기준선 화면은 `docs/refactor/baseline-shots/`(옛 앱, 시험 계정).

## 결과 요약

- 기준 `aecee30` → `cora/yubi-match-base`: 파일 1315개 변경, 줄 +23,342 / −112,427(대부분 예전 트렌드 작업실 삭제).
- 테스트: 통과 1500, 실패 0, 건너뜀 1(OCR 실행 파일 없음). tsc·prettier·`next build`·경계 검사(`tests/architecture/boundaries.test.ts`)·도달성(`node scripts/refactor/reach.mjs`: 안 닿는 파일 0) 모두 통과.

## 지운 것

- 예전 트렌드 작업실(labs) 화면·라이브러리·라우트: 목록은 `deleted-labs.txt`. 남는 기능이 의존해서 남긴 것은 `kept-by-dependency.md`.
- 지운 테스트 165개 파일(통과 885 + 지운 기능을 확인하던 5): `deleted-tests.md`. 남은 파일 안에서 지운 기능 단언만 뺀 것은 `test-edits.md`(파일·이유 한 줄씩).
- 안 쓰는 기획 흐름과 이를 가리키던 메뉴·링크, 카드 덱 변환기에 엮여 있던 예전 생성기·수집 코드.

## 옮긴 것

- `features/<기능>/{components,hooks,services,utils,__tests__}` + 공개 입구 `index.ts`(브라우저)·`server.ts`(서버). 기능: `auth · brands · card-editor · library · make · photo-planning · planning · publishing · tracking · video`.
- 공용: `lib/{ai,db,http,navigation,ops,schemas,api}`, `hooks/`, `components/{ui,layouts}`. `app/`은 라우팅만.
- 시험은 코드 옆 `__tests__`. 옛 `tests/`에는 구조 검사(`tests/architecture`), 지원 도구(`tests/support`), Python 게이트웨이 시험, Instagram 설정 점검 시험 1개만 남음.
- 옛 주소(`/workspace`·`/prepare`·`/studio?view=library|settings`)는 새 주소(`/library`·`/settings`)로 307 이동(`lib/http/redirects.ts`).

## 바뀐 규칙과 스택

| 영역 | 이전 | 지금 |
|---|---|---|
| 오류 응답 | 라우트마다 제각각(`{error:string}` 등) | `{ error: { code, message } }` 하나. `json()`이 옛 모양도 이 모양으로 바꿈 |
| 라우트 | 손으로 파싱 | `defineRoute({auth,input(zod),csrf,maxBytes,mapError,handler})`(`lib/http/route.ts`) |
| 서버 데이터 | 화면마다 `fetch`+state | TanStack Query 훅(`features/*/hooks`), 키는 사용자 id로 시작, 로그인·로그아웃 때 캐시 비움 |
| 편집 상태 | 한 파일 훅 | zustand 스토어(`features/card-editor/store`)+Studio 조각 |
| 폼·안내 | 직접 상태 | react-hook-form+zod, react-hot-toast |
| 디자인 | 큰 CSS 한 벌 | Tailwind+shadcn 토큰(`app/globals.css`, `docs/design/DESIGN.md`), 화면별 CSS는 `app/styles/` |
| DB | 코드 안 `CREATE TABLE`·`schemaStep` | 번호 붙은 SQL(`lib/db/migrations/001_core`·`002_soft_delete`)+`runMigrations`. 표·열 이름은 그대로 |
| 삭제 | 즉시 삭제 | 프로젝트·Instagram 계정만 소프트 삭제(`deleted_at`, `projects_live` 뷰). 계정 탈퇴·Meta 삭제 요청은 실제 삭제 유지 |
| 옛 데이터 | — | `bootDatabase`가 옛 DB(users 있고 schema_migrations 없음)를 감지해 `backup-*` 폴더가 있을 때만 새 파일로 옮기고 검증 뒤 바꿔 끼움, 검증 실패 시 시작 중단. 같은 일을 손으로: `npm run cora:migrate -- --dry-run` |

표 이름 대응은 `table-map.md`(이름 변경 없음, `deleted_at`·`schema_migrations`만 추가).

## 테스트 수 맞춰 보기

기준선 통과 2350 − 지운 파일 885 − 지운 파일 5(instagram-test-account) − 남은 파일에서 뺀 단언 24 + 새 시험 64 = **1500**.
뺀 단언 24개(파일별)는 `test-edits.md`에 있고, 새 시험 64개는 `route·envelope·client·schemas·legacy-redirects·route-schemas·design-tokens·editor-store·migrate·migrate-legacy·legacy-tables·boot·boundaries`다.
기준선 파일 중 이름이 같은 파일이 통과 수가 줄어든 곳은 위 24개뿐이다(파일별 대조 결과).

## 번들 크기 (`next build`, First Load JS)

| 화면 | 기준선 | 지금 | 비고 |
|---|---|---|---|
| `/` (이동) | 106 kB | 103 kB | |
| `/library` | 107 kB | 332 kB | 이제 Studio 화면(보관함·설정·편집이 한 앱) |
| `/settings` | 108 kB | 332 kB | 위와 같음 |
| `/studio` | 298 kB | 332 kB | |
| `/prepare` | 171 kB | 127 kB | |
| `/video` | 171 kB | 245 kB | |
| `/results/autopost` | 106 kB | 179 kB | |
| `/results/tracking` | 108 kB | 173 kB | |
| `/privacy` | 103 kB | 135 kB | 공통 뼈대(Query·토스트·세션)가 법적 안내 화면에도 실림 |
| 공통(shared) | 102 kB | 103 kB | |

원인과 한 일: 화면이 `features/*/index.ts` 한 입구를 쓰면서 안 쓰는 화면 코드까지 묶였다. `package.json`의 `sideEffects`(CSS와 zod 한국어 설정만 예외)로 쓰지 않는 내보내기를 걷어 내고, Studio의 화면별 조각(편집·영상·게시·가져오기 등 13개)을 `next/dynamic`으로 나눠 332 kB까지 낮췄다(처음 374 kB).
**남은 일**: 보관함·설정이 편집기 모델·템플릿 코드(약 400 kB 원본 크기 한 묶음)를 함께 받는다. `useStudioController`가 모델을 시작할 때 쓰기 때문이며, 컨트롤러를 편집 화면에서만 만들도록 가르면 줄어든다.

## 남은 일

- 보관함·설정 첫 로드 줄이기(위). 320px 폭과 전체 AA 대비 점검, `Button`·`Input` 점진 교체.
- 셀렉터 기반 구독으로 Studio 다시 그리기 줄이기(지금은 context). 알려진 도메인 오류용 `ValidationError` 클래스(지금은 400+메시지).
- 데모 MP4를 새 구조로 다시 렌더할지(소액 TTS 유료 호출) 결정.
- Meta 데이터 삭제 요청 URL 설정, `TIKHUB_KEY` 배포 환경에 넣기.
- 배포: 아래 순서를 사용자가 지켜보며 진행. PR을 `cora/founder-work`로 열지는 사용자가 정한다(충돌이 많음).

## 데모 덮어쓰기 배포 순서 (사용자가 지켜보는 상태에서)

1. Render 셸에서 디스크 백업: `mkdir /var/data/cora/backup-YYYYMMDD` 후 `node -e "new (require('node:sqlite').DatabaseSync)('/var/data/cora/studio.sqlite').exec(\"VACUUM INTO '/var/data/cora/backup-YYYYMMDD/studio.sqlite'\")"`. 파일(영상·사진)은 디스크에 그대로 있다.
2. 새 브랜치 푸시 → Render가 자동 배포. 처음 켜질 때 `bootDatabase`가 옛 DB를 새 구조로 옮기고 옛 파일은 `studio.sqlite.legacy`로 남긴다. 백업 폴더가 없거나 검증이 틀리면 서버가 시작하지 않고 로그에 이유를 남긴다(옛 DB는 그대로).
3. 헬스 확인: `/privacy` 200, 로그인, 옮긴 프로젝트 열기, 영상 한 건 렌더.
4. 되돌리기: Render에서 이전 배포로 롤백하고, 새 `studio.sqlite*`를 치운 뒤 `studio.sqlite.legacy`(와 `.legacy-wal`·`.legacy-shm`)를 이름에서 `.legacy`를 빼 되돌린다(`backup-*`에도 사본이 있다). 명령은 `README-배포.md`.
