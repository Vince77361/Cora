# Cora

Content Operations Run by Agents. brhyu614의 Cora 전용 비공개 개발 저장소입니다.

먼저 [팀 시작 안내](Cora/docs/Cora_팀협업/00_함께_시작하기.md)와 [현재 작업 상태](Cora/docs/Cora_공동작업/00_시작과_현재상태.md)를 읽습니다.

소규모 대행사의 다음 콘텐츠 결정→주간 제작→수정/승인→Instagram 운영과 결과 반영에 집중합니다. 소스 위치는 Cora/apps/trend-hub이며 고객 자료·키·실행DB는 저장소에 넣지 않습니다.

## 동시에 작업하기

교수/AI와 개발자는 각각 별도 clone과 작업 브랜치에서 수정합니다. 검수한 PR을 main에 통합하고 작업 전에 최신 main을 반영합니다. 같은 Drive checkout/SQLite를 동시에 수정하지 않습니다. Drive는 문서·피드백·제출물을 공유하는 용도입니다.

기존 HYU-BDML/Rita-agent/Cora는 원본 이력으로 보존합니다. 이 저장소가 이후 개발의 기준입니다. 새 저장소는 기존 main의 출시 완료를 뜻하지 않으며 권한/실연결/운영/품질 검수는 남아 있습니다. 출처 커밋은 MIGRATION.json에 기록했습니다.

## 실행

Node22.13+에서 Cora/apps/trend-hub로 이동해 node scripts/run-local.mjs를 실행하고 http://127.0.0.1:3210/studio를 엽니다. 개인 서버이며 다른 사람에게 주소를 보내는 공유 앱은 아닙니다. 별도 합성 DB/실제 키 없이 시작하는 절차는 개발자 가이드에 있습니다.
