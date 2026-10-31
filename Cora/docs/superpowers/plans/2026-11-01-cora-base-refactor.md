# Cora 새 뼈대(리팩토링) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 지금 Cora를 새 폴더·새 브랜치로 클론해 안 쓰는 코드를 지우고, Vince_Wiki 구조와 개인 기본 스택으로 다시 짜며, SQLite 새 스키마로 데모 데이터를 옮긴다.

**Architecture:** `app/`은 얇은 라우팅, 기능 코드는 `features/<기능>/`(공개 입구 `index.ts`·`server.ts`), 공용은 `components/ui`·`lib/*`·`hooks`. 서버 라우트는 zod 검사와 `{ error: { code, message } }` 오류 envelope를 쓰는 공용 도우미 하나를 거친다. 화면은 TanStack Query(서버 데이터)·zustand(편집 상태)·react-hook-form+zod(폼)·react-hot-toast(알림)·Tailwind+shadcn/ui.

**Tech Stack:** Next.js 15.5, React 19, TypeScript strict, `node:sqlite`, `node:test`+`tsx`, 유지: FFmpeg·sharp·opentype.js·html-to-image, AI 통로(DeepSeek·OpenAI·fal). 추가(모두 2주 이상 된 정확한 버전으로 고정): @tanstack/react-query 5, zustand 5, zod 4, react-hook-form 7, @hookform/resolvers, react-hot-toast 2, tailwind-merge·clsx·cva(이미 있음).

**Spec:** `Cora/docs/superpowers/specs/2026-11-01-cora-base-refactor-design.md`

## Global Constraints

- 새 폴더 `~/Projects/cora-base`에 `cora/yubi-integration` 끝을 클론하고 브랜치 `cora/yubi-match-base`에서만 작업한다. 기존 `~/Projects/cora-merge/professor`와 데모는 마지막 배포 전까지 건드리지 않는다.
- 푸시는 `cora/yubi-*` 브랜치만(brhyu614/Cora `origin`, `vince`). `main`·`cora/founder-work` 직접 푸시·병합, 강제 푸시 금지. 비밀·DB·고객 자료·의존 폴더 커밋 금지.
- 테스트·미디어(FFmpeg·sharp·opentype·PNG·썸네일)·AI(글 통로·한도·비용·TTS·받아쓰기·FLUX·gpt-image·대본 검사)는 기능을 바꾸지 않는다. 지우는 기능의 테스트만 지운다.
- 커밋은 한국어, 접두사 `feat:`/`fix:`/`refactor:`/`test:`/`chore:`/`docs:`, 끝에 `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- 이동 커밋(동작 변경 없음)과 동작 변경 커밋을 섞지 않는다. 이동 커밋은 `.git-blame-ignore-revs`에 등록한다.
- 코드 스타일: prettier(`.prettierrc.json` 기존 설정), 이름은 JS/TS camelCase, DB는 snake_case, 주석은 한국어로 "왜"만.
- 디자인 시스템(색·글꼴·간격)은 구현자가 정해도 된다(사용자 11/1 허락). 단 한 화면에 채운 주 버튼 하나, 키보드 포커스 표시, 대비 AA, 휴대폰 폭(320px) 가로 넘침 없음은 지킨다.
- 오류 응답은 항상 `{ error: { code, message, fields? } }`. 코드: `VALIDATION_FAILED`·`NOT_FOUND`·`CONFLICT`·`UNAUTHENTICATED`·`FORBIDDEN`·`RATE_LIMITED`·`INTERNAL`과 기능별 구체 코드.
- 소프트 삭제(`deleted_at`)는 사용자가 지우는 업무 데이터 테이블에만. 세션·캐시·로그 테이블 제외.
- 검증 기준(매 단계 끝): `npx tsc --noEmit -p .` 통과, `npm test` 통과(통과 수는 `tests/baseline` 목록에서 지운 것만큼 줄어든 값과 같아야 한다), `npx prettier --check .` 통과. 단계 4·5·6은 추가로 `npx next build`.

## Review Focus

1. 옛 주소(`/workspace`, `/prepare`, `/studio?view=library` 등) 북마크 → 새 주소로 이동해야 하고, 404나 로그인 화면 반복이 없어야 한다. (Task 5)
2. 오류 응답을 읽는 화면 → 옛 `{ error: "문장" }` 때문에 "[object Object]"가 뜨면 안 된다. (Task 6)
3. 이전 스크립트를 두 번 돌리거나 중간에 끊겼다 다시 돌려도 행이 중복되지 않아야 한다. (Task 11)
4. Instagram 토큰이 이전 뒤에도 같은 `CORA_SECRET_KEY`로 복호화되고 `deleted_at` 때문에 사라진 계정으로 게시하지 않아야 한다. (Task 11)
5. 소프트 삭제한 프로젝트가 결과 목록·자동 게시 대상·성과 추적에 나타나면 안 된다. (Task 11)

---

### Task 0: 클론, 브랜치, 기준선

**Files:**
- Create: `scripts/refactor/reach.mjs`(import 그래프에서 남길 진입점으로부터 닿는 파일 집합을 계산·출력), `tests/baseline/tests.txt`(옛 `npm test` 결과의 파일별 통과 수), `docs/refactor/baseline-shots/`(편집·결과·자동 게시·영상 화면 캡처 데스크톱 1280·휴대폰 390)

**Interfaces:**
- Produces: `node scripts/refactor/reach.mjs [--entries entries.json] → 표준출력으로 "닿는 파일 n개 / 안 닿는 파일 n개"와 안 닿는 파일 목록`. 이후 Task 1·2가 이 목록으로 삭제한다. `tests/baseline/tests.txt`는 `파일경로 통과수` 줄 목록.

- [ ] **Step 1:** `git clone ~/Projects/cora-merge/professor ~/Projects/cora-base`, `git switch -c cora/yubi-match-base origin/cora/yubi-integration`(로컬 원격 이름 확인). `git remote add vince …`와 `origin`을 brhyu614/Cora로 맞춘다. `Cora/apps/trend-hub`를 저장소 최상위로 올리지 않는다(경로 유지).
- [ ] **Step 2:** `npm ci` 후 `npm test`를 돌려 파일별 통과 수를 `tests/baseline/tests.txt`로 저장한다. Expected: 통과 2351, 실패 0, 건너뜀 1.
- [ ] **Step 3:** `scripts/refactor/reach.mjs`를 쓴다. 진입점은 `entries.json`(남길 페이지·라우트 목록, 설계 문서 "화면(주소)" 표와 "남길 기능" 표 기준). 규칙: `import`·`export … from`·동적 `import()`의 `@/`·상대 경로를 따라가며 `__tests__`는 제외.
- [ ] **Step 4:** 기준선 캡처는 로컬 서버 + 시험 계정(로컬 전용)으로 `docs/refactor/baseline-shots/`에 저장한다.
- [ ] **Step 5: Commit** `chore: 새 뼈대 작업 시작 — 기준선과 도달성 분석 도구`

### Task 1: 예전 트렌드 작업실(labs) 삭제

**Files:**
- Delete: 설계 문서 "지울 것 → 예전 트렌드 작업실" 목록 전부(`lib/collect`·`lib/discoveries`·`lib/producers`·`lib/cardnews`·`lib/core`의 수집·판정·포스터 코드, 최상위 페이지·라우트, `features/discovery`, `scripts/*proof*`·`isolation-check.ts`)
- Modify: `app/layout.tsx`, `middleware.ts`, `lib/cora/release.ts`(labs 모드 분기), `lib/cora/legacy-access.ts`

**Interfaces:**
- Consumes: Task 0의 `reach.mjs`.
- Produces: 제품 모드가 `focused` 하나만 남는다(`productMode()` 제거, 호출부는 `focused`로 고정).

- [ ] **Step 1:** `reach.mjs`로 labs 쪽 진입점 없이 도달하지 않는 파일 목록을 뽑아 PR 설명용 `docs/refactor/deleted-labs.txt`에 저장한다.
- [ ] **Step 2:** 파일을 지우고 `npx tsc --noEmit -p .`가 가리키는 호출부를 고친다. labs 전용 환경변수(`CORA_MODE`·`TREND_HUB_*`·`ANTHROPIC_API_KEY`·`TIKHUB`의 수집 쪽 등)는 `render.yaml`·`.env.example`·`README-배포.md`에서 뺀다. `@anthropic-ai/sdk`가 더는 import되지 않으면 의존성에서 뺀다.
- [ ] **Step 3:** labs 전용 테스트 파일을 지운다. 지운 파일과 통과 수를 `docs/refactor/deleted-tests.md`에 `파일 통과수 이유`로 적는다. Expected: `npm test`가 기준선 − 지운 수와 같다.
- [ ] **Step 4:** `npx next build`와 `npm test` 확인 후 Commit `refactor: 예전 트렌드 작업실(labs) 코드와 테스트 삭제`

### Task 2: 기획 흐름과 안 쓰는 기능 삭제

**Files:** 설계 문서 "지울 것 → 기획 흐름" 목록, 홈(`/workspace`)의 할 일·첫 사용 안내 화면.

**Interfaces:**
- Produces: `entries.json`이 남길 진입점만 가진다. 삭제 후 `reach.mjs` 출력의 "안 닿는 파일"이 0이다(고정점).

- [ ] **Step 1:** 라우트·페이지 단위로 지운다(strategy → campaign → preparation(단, `preparation-images`가 쓰는 사진 계획 입력은 `features/photo-planning`으로 옮길 때까지 남김) → weekly → executions·production-* → loop·ops-* → platform-*·ad-creative·client-skills·linkpage·apikeys·billing·team·referral·contact·integrations·reports·workbench·ideas). 한 묶음마다 `tsc` → `npm test` → 커밋.
- [ ] **Step 2:** 지울 때마다 `reach.mjs`를 다시 돌려, 다른 기능이 의존해 못 지운 파일은 `docs/refactor/kept-by-dependency.md`에 "누가 의존하는지"와 함께 적고 해당 의존을 끊는 작은 수정(예: 사진 계획이 `preparation`의 입력 확인 함수를 쓰면 그 함수만 `features/photo-planning`으로 복사)을 한다.
- [ ] **Step 3:** 홈 `/`는 로그인 전에는 로그인 화면, 로그인 뒤에는 `/library`로 이동하게 한다(임시). 사라진 테이블의 `CREATE TABLE`은 Task 11에서 새 스키마로 대체되니 지금은 두되 `docs/refactor/deleted-tables.md`에 적는다.
- [ ] **Step 4:** 고정점 확인 `node scripts/refactor/reach.mjs` Expected: `안 닿는 파일 0`. 이어 `npm test`·`next build`.
- [ ] **Step 5: Commit** `refactor: 기획 흐름과 안 쓰는 기능 삭제`

### Task 3: 구조 뼈대와 경계 검사

**Files:**
- Create: `tests/architecture/boundaries.test.ts`, 각 기능의 빈 `index.ts`·`server.ts`
- Modify: `tsconfig.json`(별칭은 `@/*` 유지)

**Interfaces:**
- Produces: `checkBoundaries(files: {path:string; imports:string[]}[]): string[]` — 위반 문장 목록. 규칙: ① `features/A/**`는 `features/B/**`의 `index.ts`·`server.ts`만 import ② `app/**`는 `features/*`의 `index.ts`·`server.ts`, `components/ui`, `lib/*`만 import ③ `lib/*`는 `features/*`를 import하지 않는다 ④ `components/ui`는 `features`·`app`을 import하지 않는다.

- [ ] **Step 1: 실패하는 테스트** 이름: `기능은 다른 기능의 공개 입구로만 부른다`, `app은 기능 내부 파일을 직접 부르지 않는다`, `lib은 기능을 거꾸로 부르지 않는다`. 가짜 파일 목록으로 `checkBoundaries`가 위반 줄을 돌려주는지 확인하고, 마지막 테스트 `실제 저장소는 위반이 0이다`는 지금은 실패해야 한다(Task 4에서 통과시킨다). 실행: `npx tsx --test tests/architecture/boundaries.test.ts` Expected: 마지막만 FAIL.
- [ ] **Step 2:** `checkBoundaries`와 실제 파일 읽기(`readRepoImports()`)를 `tests/architecture/`에 쓴다.
- [ ] **Step 3:** 기능 폴더 이름 확정: `auth`·`brands`·`card-editor`·`video`·`photo-planning`·`publishing`·`tracking`·`library`. 공용 `lib/ai`·`lib/db`·`lib/http`·`lib/schemas`·`lib/api`.
- [ ] **Step 4: Commit** `test: 구조 경계 검사 추가(실제 저장소 위반 검사는 이동 단계에서 통과시킴)`

### Task 4: 파일 이동 (lib/cora → 기능·lib)

**Files:**
- Create: `scripts/refactor/move.mjs`, `scripts/refactor/move-map.json`
- Move: `lib/cora/*`, `components/cora/*`의 남은 파일 전부, 각 테스트를 대상 기능의 `__tests__`로

**Interfaces:**
- Consumes: Task 3의 경계 테스트.
- Produces: `node scripts/refactor/move.mjs --group <이름> [--dry-run]` — `move-map.json`의 `{ "<옛 경로 패턴>": "<새 경로>" }`대로 `git mv`하고 모든 `@/`·상대 import를 고친다. 기능 입구에서 내보낼 것은 `move-map.json`의 `"exports"`에 적는다.

- [ ] **Step 1:** `move-map.json`을 기능별 묶음(auth → brands → library → publishing → tracking → card-editor → video → photo-planning → ai·db·http 공용)으로 쓴다. 파일을 어느 기능에 둘지 애매하면 "소비자가 정한다" 규칙: 쓰는 기능이 하나면 그 기능, 둘 이상이면 `lib/*`.
- [ ] **Step 2:** 묶음마다 `--dry-run`으로 바뀔 import 수를 보고, 실제 실행 후 `tsc`·`npm test`가 통과하는지 확인한다. 통과하면 커밋 `refactor: <기능> 파일 이동(동작 변경 없음)`.
- [ ] **Step 3:** 다른 기능 내부를 부르던 import는 대상 기능의 `index.ts`/`server.ts`에서 내보내도록 고친다. `boundaries.test.ts`의 `실제 저장소는 위반이 0이다`가 통과할 때까지 반복. Expected: PASS.
- [ ] **Step 4:** 이동 커밋 해시를 `.git-blame-ignore-revs`에 모두 적는다.

### Task 5: 페이지·라우트 얇게 하고 옛 주소 이동

**Files:**
- Modify: `app/**/page.tsx`, `app/api/cora/**/route.ts`, `middleware.ts`
- Create: `lib/http/redirects.ts`

**Interfaces:**
- Produces: `legacyRedirect(path: string, search: string): string | null` — 옛 주소를 새 주소로 바꾼 값(없으면 null). 규칙 표: `/workspace`·`/prepare` → `/library`, `/studio?view=library` → `/library`, `/studio?view=settings` → `/settings`, `/video?…`·`/studio`(편집)·결과·자동 게시·성과 추적은 그대로. `clientId` 쿼리는 유지.

- [ ] **Step 1: 실패하는 테스트** `tests/architecture/legacy-redirects.test.ts` 이름: `옛 홈과 만들기 주소는 결과 보관함으로 간다`, `브랜드 선택(clientId)은 이동 뒤에도 남는다`, `알 수 없는 주소는 건드리지 않는다`.
- [ ] **Step 2:** `legacyRedirect` 구현, `middleware.ts`에서 307. 실행 Expected: PASS.
- [ ] **Step 3:** 라우트 파일은 "검사(zod) → 기능 서버 함수 호출 → 응답"만 남기고 로직은 기능의 `server.ts`로 옮긴다(라우트 한 개씩, 커밋 `refactor: <라우트> 로직을 기능으로`).
- [ ] **Step 4:** Commit `feat: 옛 주소 이동과 얇은 라우트`

### Task 6: zod 스키마와 오류 envelope

**Files:**
- Create: `lib/http/errors.ts`, `lib/http/route.ts`, `lib/schemas/common.ts`
- Modify: 모든 라우트, 화면의 fetch 호출부

**Interfaces:**
- Produces:
  - `class ApiError extends Error { constructor(code: ApiErrorCode, message: string, status: number, fields?: Record<string,string>) }`
  - `type ApiErrorBody = { error: { code: ApiErrorCode; message: string; fields?: Record<string,string> } }`
  - `defineRoute<TIn, TOut>(o: { input?: ZodType<TIn>; auth: 'required'|'none'; handler: (ctx: { input: TIn; user: User|null; req: NextRequest }) => Promise<TOut> }): (req: NextRequest) => Promise<Response>` — 세션·동일 출처(CSRF) 확인, zod 검사 실패는 `VALIDATION_FAILED`+`fields`, 알 수 없는 오류는 `INTERNAL`과 요청 id만.
  - `toErrorMessage(e: unknown): string` — 화면용. `ApiErrorBody`면 `message`, 아니면 기본 문구.

- [ ] **Step 1: 실패하는 테스트** `lib/http/__tests__/route.test.ts` 이름: `검사에 실패하면 400과 VALIDATION_FAILED와 필드별 문구를 준다`, `로그인이 없으면 401 UNAUTHENTICATED`, `다른 출처의 POST는 403 FORBIDDEN`, `예상 못한 오류는 500 INTERNAL에 내부 문구를 싣지 않는다`, `toErrorMessage는 envelope에서 message를 꺼낸다`, `toErrorMessage는 옛 문자열 모양에도 죽지 않는다`. 가짜 요청 객체 사용.
- [ ] **Step 2:** 위 시그니처대로 구현한다. 응답은 `Cache-Control: private, no-store`.
- [ ] **Step 3:** 라우트를 기능 단위로 `defineRoute`로 옮긴다. 기존 한국어 오류 문장은 `message`로 그대로 가져가고, 분기하던 상태 코드는 대응 코드로 바꾼다. 기능마다 `tests/` 중 오류 모양을 보던 테스트를 envelope에 맞춰 고친다(고친 목록을 `docs/refactor/test-edits.md`에 기록).
- [ ] **Step 4:** Commit `refactor: 라우트에 zod 검사와 오류 envelope 도입`

### Task 7: TanStack Query 계층

**Files:**
- Create: `lib/api/client.ts`, `lib/api/query-provider.tsx`, 기능별 `features/*/hooks/use*.ts`
- Modify: 화면의 `useEffect`+`fetch` 호출부

**Interfaces:**
- Produces: `apiFetch<T>(url: string, init?: RequestInit): Promise<T>`(오류면 `ApiError`로 던짐), 키 팩토리 `export const projectKeys = { all: ['projects'] as const, list: (clientId?: string) => [...] as const, detail: (id: string) => [...] as const }`처럼 기능마다 하나, 변경 훅은 성공 시 `invalidateQueries`.

- [ ] **Step 1: 실패하는 테스트** `lib/api/__tests__/client.test.ts` 이름: `성공 응답은 JSON을 돌려준다`, `envelope 오류는 ApiError로 던진다(code·message·fields)`, `네트워크 실패는 NETWORK 코드로 던진다`. 가짜 `fetch` 주입.
- [ ] **Step 2:** `apiFetch`·`QueryProvider`(전역 `staleTime`·`retry` 설정, 변경은 자동 재시도 없음) 구현.
- [ ] **Step 3:** 기능 하나씩(library → publishing → tracking → brands → card-editor 목록 → video 목록) 읽기를 훅으로 바꾼다. 쓰기 중 하루 한도·비용이 걸린 AI 호출은 자동 재시도를 끄고 훅 이름 끝에 `Mutation`을 붙인다. 기능마다 화면 캡처를 기준선과 비교한다.
- [ ] **Step 4:** Commit `refactor: 서버 데이터 읽기를 TanStack Query로`

### Task 8: 편집 상태 zustand와 studio 분해

**Files:**
- Create: `features/card-editor/store/editor-store.ts`, `features/card-editor/__tests__/editor-store.test.ts`
- Modify: `features/card-editor/components/*`(옛 `components/cora/studio.tsx`를 쪼갠 조각)

**Interfaces:**
- Produces: `useEditorStore` — 상태 `{ draft: Draft|null; selected: number; dirty: boolean; history: { past: Draft[]; future: Draft[] } }`, 동작 `setDraft(d: Draft): void`(600ms 안 연속 입력은 한 기록으로 묶음), `undo(): void`, `redo(): void`, `select(i: number): void`, `patchSlide(i: number, p: Partial<Slide>): void`. 순수 로직은 `features/card-editor/utils/history.ts`의 `pushHistory(h, prev, now, at)`로 분리(시간은 인자로 주입).

- [ ] **Step 1: 먼저 현재 동작을 고정하는 테스트** 이름: `연속 입력은 한 번의 실행 취소로 되돌아간다`, `다른 프로젝트를 열면 기록이 비워진다`, `실행 취소 뒤 새 입력은 다시 실행을 지운다`, `카드를 삭제해도 선택 번호가 범위를 넘지 않는다`. 옛 `studio.tsx`의 기록 로직(600ms 묶기, 최대 50개)을 값으로 그대로 옮긴다.
- [ ] **Step 2:** `history.ts`와 `editor-store.ts` 구현. Expected: PASS.
- [ ] **Step 3:** `studio.tsx`를 조각으로 쪼갠다: `EditorShell`(위 막대), `FilmstripPane`, `CanvasPane`, `SidePanel`(탭 5개), `BriefStep`, `IdeasStep`. 각 조각은 스토어를 읽는다. 쪼갠 뒤 파일당 400줄 이하.
- [ ] **Step 4:** 편집 화면 캡처와 `tests/`의 카드 편집 시험이 모두 통과하는지 확인. Commit `refactor: 카드 편집 상태를 zustand로, studio를 조각으로`

### Task 9: react-hook-form, zod 폼, react-hot-toast

**Files:**
- Create: `components/ui/form.tsx`(shadcn Form), `components/ui/toaster.tsx`, `lib/schemas/auth.ts`, `lib/schemas/brand.ts`
- Modify: 로그인·가입, 브랜드 등록·수정, 설정, 자동 게시·성과 추적 폼

**Interfaces:**
- Produces: `loginSchema`·`signupSchema`(이메일 형식, 비밀번호 10~128자), `brandSchema`(이름 1~80자 필수, 나머지 길이 상한은 옛 `validateBrand`와 같음). `notify.success(msg)`·`notify.error(e: unknown)`(내부에서 `toErrorMessage`).

- [ ] **Step 1: 실패하는 테스트** `lib/schemas/__tests__/schemas.test.ts` 이름: `비밀번호가 10자 미만이면 거부한다`, `브랜드 이름이 비면 거부한다`, `옛 validateBrand가 받던 값은 새 스키마도 받는다`(대표 입력 5개).
- [ ] **Step 2:** 스키마와 폼 구현. 서버 라우트는 같은 스키마를 쓴다(Task 6).
- [ ] **Step 3:** 사라지면 안 되는 안내(저장 안 됨, 조건 미충족 이유, 오류 알림 `role="alert"`)는 토스트로 바꾸지 않는다. 일시적인 성공·실패 안내만 `notify`로 바꾸고, 토스트에는 `aria-live`를 둔다.
- [ ] **Step 4:** Commit `refactor: 폼을 react-hook-form+zod로, 일시 안내를 토스트로`

### Task 10: 디자인 시스템(Tailwind + shadcn)

**Files:**
- Create: `app/globals.css`(토큰), `tailwind.config.ts`, `components/ui/*`(button·input·select·tabs·dialog·sheet·card·badge·skeleton·tooltip·sonner 대신 hot-toast), `docs/design/DESIGN.md`
- Delete: `app/cora-theme.css`, 모든 `*.module.css`

**Interfaces:**
- Produces: 색·글꼴·간격·모서리·그림자 토큰(구현자가 정함, 사용자 허락). 주 버튼은 `Button variant="primary"`, 한 화면에 하나. 기능 화면은 `components/ui`만 쓰고 색 값을 직접 쓰지 않는다.

- [ ] **Step 1:** `DESIGN.md`에 제품(작업용 앱, Operate 모드)에 맞는 토큰과 이유를 먼저 적는다. 색·글꼴 선택은 자유(현재 초록·Noto Sans KR을 유지할 의무 없음).
- [ ] **Step 2: 실패하는 테스트** `tests/architecture/design-tokens.test.ts` 이름: `기능 코드에 16진수 색 값이 없다`, `CSS 모듈과 !important가 없다`. 지금은 실패해야 한다.
- [ ] **Step 3:** 화면 단위(로그인 → 결과 → 설정 → 자동 게시·성과 추적 → 영상 편집기 → 카드 편집기 순)로 옮긴다. 화면마다 데스크톱 1280·휴대폰 390·320 캡처, 대비 AA, 키보드 포커스, `prefers-reduced-motion`을 확인한다. 위 테스트가 통과할 때까지.
- [ ] **Step 4:** 카드 그림·영상 프레임 안의 색·글꼴(artwork·템플릿)은 앱 디자인과 별개이므로 건드리지 않는다. Commit `refactor: Tailwind+shadcn 디자인 시스템으로 교체`

### Task 11: DB 마이그레이션과 소프트 삭제, 데모 데이터 이전

**Files:**
- Create: `lib/db/migrate.ts`, `lib/db/migrations/001_init.sql` 이후 번호 파일, `scripts/migrate-legacy.ts`, `lib/db/__tests__/`
- Modify: 각 기능의 저장소 클래스(SQL 이름·열)

**Interfaces:**
- Produces:
  - `runMigrations(db: DatabaseSync, dir: string): { applied: string[] }` — `schema_migrations(version, applied_at)`를 보고 번호 순으로 한 번씩만 적용, 중간에 실패하면 그 파일만 롤백하고 던진다.
  - `migrateLegacy(oldDb: DatabaseSync, newDb: DatabaseSync, o: { dryRun: boolean; filesRoot: { old: string; new: string } }): { tables: Record<string,{ old: number; migrated: number }>; problems: string[] }` — 멱등(옛 `id`를 새 행 `id`로 그대로 써서 `INSERT OR IGNORE`).
  - 열 규칙: 사용자 업무 테이블은 `id, created_at, updated_at, deleted_at`(ISO UTC 문자열), 목록·조회는 `deleted_at IS NULL`.

- [ ] **Step 1: 실패하는 테스트(Review Focus 3·4·5)** 이름: `이전을 두 번 돌려도 행 수가 같다`, `이전이 중간에 끊겨도 다시 돌리면 이어서 끝난다`, `Instagram 토큰은 같은 키로 복호화된다`, `소프트 삭제한 프로젝트는 결과 목록에 나오지 않는다`, `소프트 삭제한 계정은 자동 게시 대상에 오르지 않는다`, `옮긴 영상 문서의 렌더 파일 경로가 새 폴더에 실제로 있다`, `지우는 기능의 테이블은 옮기지 않는다`. 작은 가짜 옛 DB(실제 옛 `CREATE TABLE` 문으로 만든 것)와 임시 폴더로.
- [ ] **Step 2:** `runMigrations`와 `001_init.sql`(남는 기능의 테이블만, snake_case·수명주기 열). 테이블마다 옛 이름→새 이름 표를 `docs/refactor/table-map.md`에 둔다.
- [ ] **Step 3:** 기능별 저장소를 새 이름·소프트 삭제로 고치고(기능마다 테스트 통과 확인) `migrateLegacy`를 구현한다. `--dry-run`은 테이블별 행 수 표만 출력하고 아무것도 쓰지 않는다. 끝나면 외래키 검사(`PRAGMA foreign_key_check`)와 파일 존재 확인.
- [ ] **Step 4:** 서버 시작 시 옛 스키마를 감지하면(`users` 테이블에 `created` 열이 있고 `schema_migrations`가 없음) 백업 폴더가 있을 때만 이전하고, 검증이 실패하면 새 DB를 지우고 시작을 중단한다(`lib/db/boot.ts`의 `bootDatabase(env): DatabaseSync`).
- [ ] **Step 5:** Commit `feat: SQLite 번호 마이그레이션과 옛 데이터 이전 스크립트`

### Task 12: 마무리와 데모 덮어쓰기 배포

**Files:**
- Modify: `AGENTS.md`·`CLAUDE.md`(새 구조·규칙·스택), `README-배포.md`, `Dockerfile`, `render.yaml`
- Create: `docs/refactor/RESULT.md`(지운 것, 옮긴 것, 바뀐 규칙, 남은 일)

- [ ] **Step 1:** 전체 검증 `npx tsc --noEmit -p . && npm test && npx prettier --check . && npx next build`. 통과 수가 `tests/baseline/tests.txt − docs/refactor/deleted-tests.md`와 같은지 확인한다. 번들 크기 표(`next build` 출력)를 기준선과 함께 `RESULT.md`에 적는다.
- [ ] **Step 2:** 로컬에서 새 구조로 옛 DB 복사본 이전 → 편집·영상 렌더·결과·자동 게시(시험 모드) 화면을 시험 계정으로 확인, 캡처 비교.
- [ ] **Step 3: 사용자에게 확인을 받는 멈춤 지점.** 데모 서버 디스크 백업(`backup-YYYYMMDD/`)과 덮어쓰기 배포(푸시 → Render 자동 배포)는 사용자가 지켜본 상태에서 한다(설계 문서 "DB와 데모 데이터 → 배포" 순서). 배포 뒤 헬스 확인: `/privacy` 200, 로그인, 옮긴 프로젝트 열기, 영상 한 건 렌더.
- [ ] **Step 4:** PR을 `cora/founder-work`로 열지는 사용자가 정한다(충돌이 많아 열지 않음). Commit `docs: 새 뼈대 결과와 규칙 정리`
