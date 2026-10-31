# Cora 새 뼈대(리팩토링) 설계

작성 2026-11-01 · 배포 방식 확정(덮어쓰기), 계획 단계로 진행 · 기준: Vince_Wiki 규칙, Cora Match 사업기획서(2026-10-29)

## 왜 하는가
- 피벗해서 "브랜드 혼자 기획하는 Cora"가 아니라 "Cora Match(크리에이터–브랜드 매칭) 안의 제작 도구"가 된다. 편집 도구(카드뉴스·영상·사진·음성)는 그대로 쓰고, 기획 쪽은 Match 흐름으로 갈아엎는다.
- 지금 코드는 `lib/cora` 197개·`components/cora` 110개가 한 폴더에 섞여 있고, 상태·검사·오류 방식이 파일마다 다르다. Match 기능을 얹기 전에 뼈대를 먼저 정리한다.
- 성공: 남는 기능이 지금과 똑같이 동작하고(테스트·화면), 폴더만 보고 기능 경계가 보이며, `features/match/`가 들어올 빈자리가 있다.

## 목표
1. 기존 코드를 새 폴더에 클론해 새 브랜치에서만 작업한다. 기존 폴더와 데모는 그대로 돈다.
2. 안 쓰는 코드를 과감히 지운다(아래 삭제 목록).
3. Vince_Wiki 구조로 재배치: `app/`은 라우팅만, 기능 코드는 `features/<기능>/`, 공용은 `components/ui`·`lib`·`hooks`.
4. 개인 기본 스택으로 교체: TanStack Query, zustand, zod, react-hook-form, react-hot-toast, Tailwind + shadcn/ui, 오류 응답 `{ error: { code, message } }`.
5. DB는 SQLite 유지. 테이블 규칙(snake_case, `created_at`·`updated_at`·`deleted_at`)으로 새 스키마를 만들고, 데모 데이터를 옮긴다.

## 하지 않는 것
- 기능 추가, AI 로직 개선(이 뒤에 하는 별도 작업 1~5번), Match 화면 구현.
- 테스트·미디어·AI의 기능 변경. 위치와 호출 방식만 바뀐다.
- 교수님 브랜치(`cora/founder-work`)와 합치기. 충돌이 많아 이 브랜치는 따로 간다(합칠지는 나중 결정).

## 꼭 지킬 제약
- **남긴다(기능 그대로):** `node:test` + 가짜 객체 테스트 전부(삭제 기능의 것만 제외), FFmpeg 렌더·자막·소리 합치기, sharp, opentype 카드 그리기, PNG 내보내기, 썸네일, 글 AI 통로·하루 한도·비용 기록, TTS·받아쓰기, FLUX·gpt-image, 대본 검사.
- AGENTS.md: 푸시는 `cora/yubi-*` 브랜치만(brhyu614/Cora와 vince), `main`·`cora/founder-work`에는 직접 푸시·병합 금지, 강제 푸시 금지. 비밀·DB·고객 자료는 커밋하지 않는다.
- 새 브랜치 이름(내 결정): `cora/yubi-match-base`, `cora/yubi-integration`의 현재 끝에서 딴다.
- 커밋은 한국어 + `feat:`/`fix:`/`refactor:`/`test:`/`chore:`.

## 남길 기능 → 새 자리
| 새 자리 | 가져오는 것 |
|---|---|
| `features/auth` | 가입·로그인·세션, 동의, 약관·개인정보·데이터 삭제 페이지, 계정 내려받기·탈퇴, 설정(언어·알림) |
| `features/brands` | 브랜드(고객사) 등록·규칙, 브랜드 채널, 브랜드 자산·사진 보관 |
| `features/card-editor` | 카드 모델·검사, artwork, 글꼴, 레이어, 비율 사본, 버전 이력, PNG·SVG 내보내기, 문장 다시 쓰기 |
| `features/video` | 지금 `features/video` 그대로 + 카드→영상, 영상 템플릿·소스·오디오 |
| `features/photo-planning` | 지금 것 그대로 |
| `features/publishing` | 자동 게시, 예약 실행기, Instagram 연결(OAuth·토큰), Meta 데이터 삭제 콜백, 공개 이미지 |
| `features/tracking` | 성과 추적, 크리에이터 연결 초대, 인사이트, 평소 대비 배수 |
| `features/library` | 결과 보관함, 검토·승인(자동 게시가 승인한 것만 올리므로 남김) |
| `lib/ai` | 글 AI 통로, 하루 한도, 비용 예산·정산, 생성 기록 |
| `lib/db`, `lib/http`, `lib/schemas` | SQLite 열기·마이그레이션, 오류 envelope·라우트 도우미, zod 공용 스키마 |
| `components/ui` | shadcn/ui, 토스트, 공용 레이아웃(상단 메뉴) |

기능끼리는 `features/<기능>/index.ts`(화면·훅)와 `server.ts`(서버)로만 서로 부른다. 내부 파일을 직접 import하면 테스트가 실패하도록 경계 검사 테스트를 둔다.

## 지울 것
- **예전 트렌드 작업실(labs):** `lib/collect`·`discoveries`·`producers`·`cardnews`·`core`의 수집·판정·포스터 코드, 페이지 `candidates`·`characters`·`explore`·`grammars`·`issues`·`library`(최상위)·`memes`·`runs`, 라우트 `archive`·`attach`·`brief`·`discover`·`produce`·`renormalize`·`review`·`schedule`·`tracking`(최상위)·`v1/*`·`cron/discover`, 스크립트 `isolation-check`·proof류.
- **기획 흐름:** strategy, campaign, preparation, weekly, executions, production-*(제작 요청함), loop, ops-*, ideas, workbench, platform-*(지식·말투·레퍼런스·추천), ad-creative, client-skills, linkpage, apikeys, api-docs, billing, team, referral, contact, integrations, reports(AI 해석 포함), 첫 사용 안내·홈의 할 일 화면.
- 이에 딸린 테이블과 테스트. 지울 테스트 파일 목록과 개수는 계획 단계 0번에서 파일별로 확정해 기록한다(전체 2351개 중 남는 수 = 통과해야 하는 수).
- **내가 지운다고 가정한 것(틀리면 알려 주세요):** 팀·공유 편집자, 결제 시험, 광고안, 링크 페이지, 보고서, 소재 찾기.

## 화면(주소)
- 남는 주소: `/`(로그인), `/studio`(카드뉴스), `/video`, `/library`(결과), `/results/autopost`, `/results/tracking`, `/settings`, `/help`, `/terms`, `/privacy`, `/data-deletion`, `/creator/connect/[invite]`. 홈은 결과 보관함으로 임시 연결한다(Match가 들어올 때까지).
- 기존 주소는 새 주소로 307 이동을 달아 북마크가 깨지지 않게 한다.
- 화면 모양은 지금 리뉴얼(Noto Sans KR, #205b4a, 편집 사이드바 탭)을 유지한다. 구현은 Tailwind + shadcn로 옮긴다.

## DB와 데모 데이터
- SQLite(`node:sqlite`) 유지. 테이블 이름·열 이름 snake_case, 수정 가능한 업무 테이블에 `created_at`·`updated_at`·`deleted_at`(소프트 삭제), JS에서는 camelCase로 변환.
- 새 스키마는 `lib/db/migrations/NNN_*.sql` 번호 파일로 만들고 시작할 때 순서대로 적용한다(지금의 "각 모듈이 CREATE TABLE IF NOT EXISTS"를 대체).
- **옮길 데이터:** 사용자·세션 제외 로그인 정보(해시)·동의, 브랜드와 규칙, 카드 프로젝트·버전, 영상 문서·버전·소스·오디오·렌더 파일, 보관한 사진, Instagram 연결(토큰은 지금 암호화 그대로, 같은 `CORA_SECRET_KEY`), 자동 게시 설정·예약, 성과 추적 묶음·게시물·기록, 검토·승인, 알림 설정, Meta 삭제 요청 기록.
- 이전은 `scripts/migrate-legacy.ts` 한 번 실행 스크립트: ① 옛 DB를 백업 복사 ② `--dry-run`으로 테이블별 행 수 비교 ③ 실행 ④ 행 수·외래키·파일 존재 확인. 여러 번 돌려도 같은 결과(멱등).
- 지우는 기능의 데이터(기획·전략 등)는 옮기지 않고, 옛 DB 백업에 남는다.
- **배포(사용자 결정 11/1): 기존 데모(cora-demo.onrender.com)에 덮어 배포한다.** 되돌릴 수 있게: ① 배포 직전 서버 디스크의 옛 DB와 영상 파일 폴더를 같은 디스크 안 `backup-YYYYMMDD/`로 복사 ② 새 서버는 시작할 때 옛 스키마를 감지하면 ①의 백업이 있을 때만 이전을 실행 ③ 이전 검증(행 수·외래키·파일 존재)이 실패하면 새 DB를 버리고 시작을 중단 ④ 옛 커밋(`cora/yubi-integration` 끝)을 그대로 두어 Render에서 그 커밋으로 되돌리면 백업이 옛 코드와 맞는다. 덮어쓰기는 모든 단계의 검증이 끝난 뒤 한 번만 한다.

## 단계
0. 새 폴더 클론·브랜치, 기준선 기록(테스트 수, 파일별 기능 분류, 편집 화면 캡처).
1. 삭제: labs → 기획 순서로 지우고, 매번 타입 검사·남는 테스트 통과 확인.
2. 재배치: 기능별로 파일을 옮기고 import를 고친다(이동만, 동작 변경 없음). 경계 검사 테스트 추가. 이동 단위로 커밋.
3. 스택 교체(기능별, 한 기능씩): zod 스키마와 오류 envelope → TanStack Query 훅 → zustand(편집 상태) → react-hook-form 폼 → 토스트 → Tailwind·shadcn 스타일. 기능마다 캡처 비교.
4. DB: 마이그레이션 체계, 새 스키마, 이전 스크립트와 검증.
5. 마무리: 문서(`AGENTS.md`·`CLAUDE.md` 갱신, 구조 설명), 데모 배포 확인.
검증 기준: 남는 테스트 전부 통과, 빌드 통과, 편집 화면·결과·자동 게시 화면 캡처가 지금과 같음, 영상 렌더 테스트 통과.

## 내가 정한 것(확인해 주세요)
- 폴더 루트는 지금처럼 `app/`·`features/`·`lib/`(src 폴더 없음).
- 검토·승인과 결과 보관함은 남긴다.
- zod 4, TanStack Query 5, zustand 5 등 2주 이상 된 버전을 쓴다.
- 오류 코드는 `VALIDATION_FAILED`·`NOT_FOUND`·`CONFLICT`·`UNAUTHENTICATED`·`FORBIDDEN`·`RATE_LIMITED`·`INTERNAL`과 기능별 구체 코드.
- 소프트 삭제는 사용자가 지우는 업무 데이터에만 적용(세션·캐시·로그 테이블은 제외).

## 위험
- 한 번에 파일 1,000개 넘게 움직인다: 이동 커밋은 동작 변경과 분리하고, 단계마다 전체 테스트를 돌린다.
- `studio.tsx`(약 9만 자)를 상태 저장소로 쪼개는 일이 가장 위험하다: 카드 편집 흐름(저장·실행 취소·템플릿 적용)을 테스트로 먼저 고정한 뒤 쪼갠다.
- 데모 서버 메모리 512MB: 새 라이브러리로 번들이 커지지 않는지 빌드 크기를 단계마다 확인한다.
- 옛 DB와 새 스키마 불일치: 이전은 항상 백업 복사본에서 하고, 원본은 건드리지 않는다.
