# Cora 디자인 시스템 (2026-11-01 새 뼈대)

작업용 앱이다(Operate 모드). 마케터가 하루에도 여러 번 열어 카드·영상을 만들고 고치고 승인한다. 눈에 띄는 것보다 **놓치지 않는 것**이 중요하다.
이 문서는 `app/globals.css`·`tailwind.config.ts`·`components/ui/*`가 따르는 규칙이다. 색 값은 여기와 `globals.css`에만 있고, 기능 코드는 이름(`bg-primary`, `text-muted-foreground`)으로만 쓴다.

## 원칙

1. **절제.** 중립색이 화면의 90%. 초록(주 색)은 '누를 수 있는 것'과 '지금 위치'에만 쓴다.
2. **한 화면에 주 버튼은 하나.** `Button variant="primary"`는 그 화면에서 가장 중요한 한 동작에만. 나머지는 `secondary`·`outline`·`ghost`.
3. **같은 일은 같은 모양.** 저장·삭제·취소·불러오기 버튼이 화면마다 달라지지 않게 `components/ui`만 쓴다.
4. **카드 그림과 영상 프레임은 앱 디자인과 별개.** 카드 템플릿(`artwork`)·영상 렌더 색과 글꼴은 사용자의 브랜드 값이다. 건드리지 않는다.
5. **밝은 화면 고정.** 다크 모드를 지원하지 않는다(카드 미리보기 색이 어긋난다). 포커스 표시도 밝은 화면 기준.

## 색 토큰 (HSL, `globals.css`의 CSS 변수)

| 역할 | 토큰 | 값 | 쓰임 / 대비 |
|---|---|---|---|
| 페이지 바탕 | `background` | #f3f4f6 | 앱 바탕 |
| 면 | `card` | #ffffff | 카드·입력 바탕 |
| 묶음 바탕 | `muted` · `secondary` | #f5f6f7 · #f2f4f6 | 카드 안 묶음, 보조 버튼 |
| 본문 글 | `foreground` | #191f28 | 흰 바탕 16:1 |
| 보조 글 | `muted-foreground` | #4e5968 | 흰 바탕 7.2:1, 바탕색 위에서도 AA |
| 흐린 글(장식·설명) | `subtle` | #6b7684 | 흰 바탕 4.8:1(AA). 바탕색 위 작은 글에는 쓰지 않는다 |
| 선 | `border` | #e5e8eb | 카드·표 구분선(글이 아니라 구분용) |
| 입력 테두리 | `input` | #8b95a1 | 흰 바탕 3:1(WCAG 1.4.11) |
| 주 색 | `primary` · `primary-hover` · `primary-deep` | #205b4a · #174536 · #18382c | 흰 글 8.7:1 |
| 주 색 옅은 면 | `accent` · `accent-strong` | #f2f8f5 · #e3f1ea | 선택·강조 배경(글은 `primary`) |
| 위험 | `destructive` · `destructive-soft` | #c4342d · #fff1f0 | 삭제·실패. 흰 글 5.9:1 |
| 주의 | `warning` · `warning-soft` | #b35c00 · #fff8e7 | 조건 안내. 글은 `warning` |
| 정보 | `info` · `info-soft` | #3182f6 · #eaf2fe | 링크 아닌 안내 배지 |
| AI | `ai` · `ai-soft` | #5b3fd1 · #efe8ff | AI가 만든 것 표시 |

상태색(성공·실패·주의)은 색만으로 전하지 않는다. 늘 글자나 아이콘을 함께 쓴다.

## 글꼴·크기

- 화면 글꼴: **Noto Sans KR**(next/font, 앱이 직접 제공). 한 가족만 쓴다.
- 크기(고정 rem 단계, 화면 폭에 따라 바뀌지 않는다): 12 · 13 · 14 · 15(본문) · 17 · 20 · 24 · 34. 간격 비율 1.15~1.25.
- 줄 높이: 본문 1.6, 제목 1.3. 장문 폭 65~75자.
- 숫자 표는 `tabular-nums`.

## 모양

- 모서리: 컨트롤 10px, 카드 16px, 팝오버 12px. 한 화면에서 섞지 않는다.
- 그림자: 카드는 거의 없음(`shadow-sm`), 팝오버·시트만 `shadow-md`. 장식 그림자·그라데이션 없음.
- 간격은 Tailwind 4px 눈금. 묶음 안은 촘촘하게(8~12px), 묶음 사이는 넓게(24~32px).
- 움직임: 150~250ms, 상태 변화에만. `prefers-reduced-motion`이면 움직임을 끈다.

## 컴포넌트 (`components/ui`)

`Button`(primary·secondary·outline·ghost·destructive·link, sm·md·lg·icon) · `Input` · `Textarea` · `Select`(브라우저 기본 select을 같은 모양으로) · `Label` · `Form*`(react-hook-form 연결) · `Card*` · `Badge` · `Alert` · `Skeleton` · `Tooltip` · `Dialog` · `Sheet` · `Tabs` · `Collapsible`.
잠깐 보이는 안내는 `notify`(react-hot-toast), 꼭 남아 있어야 하는 안내는 `Alert`·화면 글로 둔다.

## 접근성 기준

- 글 대비 AA(본문 4.5:1, 큰 글 3:1), 입력·버튼 테두리 3:1.
- 키보드 포커스는 항상 보인다(`ring` 2px, 가려지지 않게 offset).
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
