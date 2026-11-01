# Cora 디자인 시스템 (2026-11-01 리디자인 2차)

작업용 앱이다(Operate 모드). 마케터가 하루에도 여러 번 열어 카드·영상을 만들고 고치고 승인한다.
주인공은 사용자가 만드는 카드와 영상이다. 앱은 흰 바탕으로 물러나 있고, 밝은 초록이 누를 것과 지금 위치를 알린다.
이 문서는 `app/globals.css`·`tailwind.config.ts`·`components/ui/*`·`app/styles/*`가 따르는 규칙이다.

## 원칙

1. **흰 바탕·밝은 초록.** 바탕과 면은 흰색, 선과 회색은 초록기 없는 중립 회색. 밝은 초록(`--primary` #00873F)은 주 버튼, 지금 위치(옅은 초록 바탕 `--accent`), 선택한 것(초록 테두리)에만.
2. **노랑은 해야 할 일에만.** `--mark`(#FFE14A)는 '검토 필요' 알약과 동의 요청 띠에만 쓴다.
3. **한 화면에 주 버튼(초록 채움)은 하나.** 나머지는 흰 바탕+선(`studio-secondary`)이나 초록 테두리, 글자 버튼.
4. **같은 일은 같은 모양.** `components/ui`와 공용 클래스만 쓴다.
5. **카드 그림과 영상 프레임은 앱 디자인과 별개.** 카드 템플릿·영상 렌더 색과 글꼴은 사용자의 브랜드 값이다.
6. **밝은 화면 고정.** 다크 모드 없음.

## 틀

- 넓은 화면: 왼쪽 메뉴(248px, `app/styles/frame.css`) — 로고, 작업 브랜드, 만들기·결과·자동 게시·성과 추적·브랜드, 아래 설정·도움말·계정. 지금 위치는 옅은 초록 바탕과 진한 초록 글자.
- 카드·영상 편집 중: 메뉴를 아이콘 폭(68px)으로 접는다. 카드 편집은 세 칸(장 순서 | 작업대 | 속성, `app/styles/editor.css`), 속성 탭과 고른 카드는 초록.
- 휴대폰(≤760px): 위 막대(로고·브랜드·더보기) + 아래 탭 막대 다섯 개.
- 결과: 표지가 주인공인 격자(`app/styles/results.css`). '검토 필요'만 노랑, '검토 완료'는 초록 테두리.

## 색 토큰 (HSL, `globals.css`의 CSS 변수)

| 역할 | 토큰 | 값 | 쓰임 |
|---|---|---|---|
| 바탕·면 | `background` · `card` | #FFFFFF | 페이지·패널·입력 |
| 작업대 | `table` | #F2F4F5 | 캔버스 뒤, 세그먼트 바탕 |
| 묶음 바탕 | `muted` · `secondary` | #F5F6F7 · #F1F3F4 | 중립 회색 면 |
| 본문 글 | `foreground` | #16171B | 흰 바탕 17.9:1 |
| 보조 글 | `muted-foreground` · `subtle` | #5B616B · #6B7179 | 흰 바탕 6.2:1 · 5:1 |
| 선 | `border` · `border-strong` | #E6E8EB · #D3D7DC | 구분선, 패널 테두리 |
| 입력 테두리 | `input` | #8E949C | 흰 바탕 3:1 |
| 주 색 | `primary` · `primary-hover` | #00873F · #00722F | 주 버튼(흰 글 4.6:1), 링크, 지금 위치 |
| 초록 글(옅은 초록 위) | `primary-deep` | #006B32 | 옅은 초록 위 6.1:1 |
| 옅은 초록 | `accent` · `accent-strong` | #EDF8F1 · #D5F0DF | 지금 위치·선택 바탕 |
| 민트 | `primary-soft` | #8FD3AA | 로고 점, 장식 |
| 노랑 | `mark` · `mark-soft` | #FFE14A · #FFF6C2 | 검토 필요·동의 요청 |
| 위험 | `destructive` · `destructive-soft` | #B22E22 · #FDEEEC | 삭제·실패 |
| 주의 | `warning` · `warning-soft` | #9E5000 · #FFF3DC | 조건 안내 |
| 정보 | `info` · `info-soft` | #2E62F0 · #ECF1FE | 안내 배지 |
| AI | `ai` · `ai-soft` | #6A4CF5 · #F1EDFF | AI 동작 |

상태색은 색만으로 전하지 않는다. 늘 글자나 아이콘을 함께 쓴다.

## 글꼴·크기

- 화면 글꼴: **Noto Sans KR**(next/font, 앱이 직접 제공). 한 가족만 쓴다. 화면 제목은 900 굵기·40px(휴대폰 30~32px)로 크게.
- 크기(고정 rem 단계, 화면 폭에 따라 바뀌지 않는다): 12 · 13 · 14 · 15(본문) · 17 · 20 · 24 · 34. 간격 비율 1.15~1.25.
- 줄 높이: 본문 1.6, 제목 1.3. 장문 폭 65~75자.
- 숫자 표는 `tabular-nums`.

## 모양

- 모서리: 컨트롤 9px, 카드·패널 14px, 표지 10px, 팝오버 12px.
- 그림자: 카드는 거의 없음(`shadow-sm`), 팝오버·시트만 `shadow-md`. 장식 그림자·그라데이션 없음.
- 간격은 Tailwind 4px 눈금. 묶음 안은 촘촘하게(8~12px), 묶음 사이는 넓게(24~32px).
- 움직임: 150~250ms, 상태 변화에만. `prefers-reduced-motion`이면 움직임을 끈다.

## 컴포넌트 (`components/ui`)

`Button`(primary·secondary·outline·ghost·destructive·link, sm·md·lg·icon) · `Input` · `Textarea` · `Select`(브라우저 기본 select을 같은 모양으로) · `Label` · `Form*`(react-hook-form 연결) · `Card*` · `Badge` · `Alert` · `Skeleton` · `Tooltip` · `Dialog` · `Sheet` · `Tabs` · `Collapsible`.
잠깐 보이는 안내는 `notify`(react-hot-toast), 꼭 남아 있어야 하는 안내는 `Alert`·화면 글로 둔다.

## 접근성 기준

- 글 대비 AA(본문 4.5:1, 큰 글 3:1), 입력·버튼 테두리 3:1.
- 키보드 포커스는 항상 보인다(초록 2px, 가려지지 않게 offset).
- 누를 곳은 최소 36px 높이(휴대폰 44px).
- 입력 칸은 라벨과 이어지고, 오류 문구는 `role="alert"`로 읽힌다.

## 구현 규칙

- 기능 코드(`features/**`, `app/**`의 tsx)에 16진수 색을 쓰지 않는다(`tests/architecture/design-tokens.test.ts`). 색은 토큰 이름으로, 카드 레이어·영상 프레임·브랜드 기본색처럼 사용자 데이터인 색은 `utils/*-colors.ts` 상수 모듈에 둔다.
- CSS 모듈(`*.module.css`)과 `!important`를 쓰지 않는다(같은 시험).
- 새 화면은 `components/ui`와 Tailwind 유틸리티로 만든다. 폼은 `Form*`(react-hook-form), 잠깐 안내는 `notify`.
- 편집기·결과·브랜드 화면처럼 겹치는 규칙이 많은 기존 화면은 11/1에 CSS 모듈과 `cora-theme.css`를 `app/styles/*.css`로 옮겨 **같은 모양을 유지한 채** 토큰과 접두어 붙은 전역 클래스(`studio-*`, `nle-*`, `desk-*` …)로 바꿨다. 화면 캡처 비교로 확인했다(데스크톱 1280·휴대폰 390).
  - 옛 `!important`는 선택자 끝에 `:not(#_)`를 붙인 짝 규칙(아이디 한 개만큼 우선)으로 바꿔 같은 겹침 결과를 낸다. 새 규칙에는 쓰지 않는다.
  - CSS 읽는 순서가 겹침 순서다: `shell` → `ui` → `tracking` → `autopost` → `studio` → `desk` → `video-editor` → `nle`(`app/layout.tsx`).
  - 이 파일들은 점점 `components/ui` + 유틸리티로 줄여 간다. 새 규칙은 여기에 더하지 않는다.
- 움직임이 있는 규칙은 파일 끝의 `prefers-reduced-motion` 블록이 끈다.
