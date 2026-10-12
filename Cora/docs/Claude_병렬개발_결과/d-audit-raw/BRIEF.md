# D 독립 대조 작업 지시 (읽기 전용 감사)

저장소(읽기만): /Users/boramlim/.local/state/cora/claude-work/cora-parallel-2026-10-12/Cora
앱 코드: apps/trend-hub (lib/cora, app/api/cora, components/cora, tests)
기준 HEAD: b0e179a (Codex 29421c3 + Claude A/B/C 커밋 f9ff136,41ef146,e6e5da4,75f83d4,85969d1,9f3d5a9,b0e179a)

## 금지
- 저장소 파일 수정·생성·삭제, git 명령 중 쓰기(commit/checkout/reset/stash), 서버 실행, npm install, 테스트 실행, 네트워크, 운영 DB·secrets 열기 전부 금지.
- 출력은 지정된 JSONL 파일 하나에만 쓴다.
- 증거 없이 "완료" 금지. 원장의 원래 체크·상태를 덮어쓰는 판정이 아니라 독립 대조다.

## 행마다 할 일
1. 원장 행의 기능·완료 기준(acceptance)을 읽는다.
2. 실제 코드에서 그 기능을 구현한 경로를 grep/Read로 찾는다(파일이 실제로 있는지 확인). 관련 tests/*.test.ts 를 찾아 어떤 동작을 단언하는지 확인한다.
3. 원장 증거 칸·docs/Cora_팀협업/ 의 검수 문서 이름을 evidence_paths 로 적되, 실제 존재하는 경로만 적는다.
4. status 를 아래 네 값 중 하나로 정한다.
   - 완료: 완료 기준 전체가 코드와 자동 시험(또는 기록된 실제 동작 증거)으로 확인되고 외부 조건이 남지 않은 경우만.
   - 부분 구현: 코드가 있고 일부 기준만 시험/증거로 확인됨.
   - 미검증: 코드는 있으나 기준을 확인할 시험·증거를 찾지 못했거나, 코드 자체를 찾지 못함(이 경우 remaining_independent_work 에 "코드 경로 미발견" 명시).
   - 외부 입력 대기: 남은 조건이 실제 계정·OAuth·HTTPS·게시·결제·공급사 계약·사람 품질 평가 등 Cora 코드만으로 닫을 수 없는 것뿐인 경우.
5. evidence_kind 는 다음 중 해당하는 것을 ; 로: 합성(합성 fixture 단위/HTTP 시험), 계약(스키마/검증기), 실제파일(실제 파일 바이트 검수 기록), 실계정(실제 SNS/공급사 계정 기록), 사람품질(사람 평가), 없음.
6. remaining_independent_work: Cora 코드로 더 할 수 있는 일 한 문장(없으면 빈칸). external_input: 외부 조건 한 문장(없으면 빈칸).
7. owner: 원장의 담당 칸 또는 영역으로 "Claude(A정산/B진단·Rita/C OAuth)", "Codex(파일·자료함·유비 제작편집·통합)", "외부" 중 하나로 제안.
8. behavior_checked: 실제로 읽어서 확인한 동작을 한 문장(예: "tests/cora-x.test.ts 가 다른 계정 404를 단언함"). 읽지 않은 것을 적지 않는다.

## 출력 형식 (JSON Lines, 한 행에 객체 하나, 원장 행 순서 유지)
{"ledger":"93|119|58","original_id":"...","feature":"...","acceptance":"(원장 원문, 300자 이내로 자름)","scope":"원장 영역/area","code_paths":"a.ts;b.ts","behavior_checked":"...","evidence_paths":"...","evidence_kind":"...","status":"완료|부분 구현|미검증|외부 입력 대기","remaining_independent_work":"...","external_input":"...","owner":"...","source_commit":"b0e179a"}

한국어 문장은 주어·서술어를 갖춘 짧은 문장으로 쓴다. 마지막에 처리한 행 수와 status 분포를 최종 답변으로 보고한다.
