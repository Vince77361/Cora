# 의존 때문에 남긴 것 (Task 2)

지우려 했지만 남기는 기능 코드가 가져다 쓰고 있어서 남긴 라이브러리. Match 설계가 나오면 그때 같이 정리한다.

| 남긴 것 | 누가 쓰나 | 이유 |
|---|---|---|
| lib/cora/preparation-*, preparation.ts, 자동 준비 화면(/prepare) | features/photo-planning(사진 계획 AI), `preparation-images` 라우트 | 사진 계획 AI는 '준비 항목'을 대상으로 한다. AI 기능은 남기기로 했으므로 그 입구까지 남김 |
| lib/cora/campaign*.ts, strategy*.ts, weekly*.ts, execution-followup-context | preparation-service, result-library, database-backup, 영상 편집기(editor-service) | 준비 항목이 확정 방향·기획 후보를 참조 |
| lib/cora/production-claims·requests·results·request-model, features/video/services/handoff.ts | 영상 편집기 | 영상 '제작 요청 받기·제출' 흐름이 편집기 안에 엮여 있음 |
| lib/cora/team.ts | store.ts(프로젝트 접근·검토 권한) | 공유 편집자·외부 검토자 접근 제어가 저장소 전체에 퍼져 있음 |
| lib/cora/ad-creative.ts, ad-draft-reference.ts | store.ts, database-backup, model.ts(Draft.adBriefReference) | 카드 모델과 저장소가 광고안 참조 열을 가짐 |
| lib/cora/ops/composer·errors·republish·time·tables | publications 라우트, 자동 게시, 성과 추적 | 게시 준비·시각 계산 도구 |
| lib/cora/platform/design-assist·reference-ideas·script-import | 편집기의 AI 디자인 제안·레퍼런스 아이디어·대본 가져오기 | 카드·영상 편집의 AI 기능 |
| features/instagram-insights(서버·서비스), features/brand-channels(서버) | 라우트·성과 추적 | UI만 지웠고 서버는 사용 중 |

## 이력에서 되살릴 수 있는 것(Match 때 필요할 수 있음)
기준선 커밋 4997595 시점에 있던 것: instagram-snapshot(계정 진단 가져오기), loop.collectInstagram(저장·공유·도달 수집), features/discovery 화면, features/analytics-reports(보고서·PDF), strategy-chat, media-store(S3/R2 업로드), ig-quota(게시 한도 확인).

## 화면 쪽 정리(Task 2 마무리)
- `/prepare`는 '자동 준비' 화면에서 '만들기'(브랜드 고르기 + 카드뉴스·영상 갈림길 + AI 비용 기록)로 바꿨다. 자동 준비 화면은 확정 방향·선택한 기획이 있어야 쓸 수 있었는데 그 화면들이 지워져서 쓸 수 없었다. 사진 계획 AI의 화면(preparation-photos)도 함께 지웠고, 서버(`preparation-images` 라우트·services)는 남아 있다.
- 메뉴: 만들기 · 결과 · 브랜드·계정 · (더보기) 설정 · 도움말. `/` 는 `/prepare`로 이동.
- 설정의 알림 종류에 지운 기능(크레딧 부족·팀 초대·오늘 점검)이 아직 남아 있다. 알림 종류 정리는 Task 11(DB) 때 같이.
