## 2026-10-13 실제 실행 확인 — 준비 이력보다 우선
Codex가 전용 Claude Code 세션을 실제 시작했다. Opus 5.5 / medium 화면과 실행 응답, 프롬프트 읽기, STATUS running 기록, 전용 브랜치의 S112 문서 HEAD 29421c3 fast-forward를 확인했다. 이전 prepared 기록은 시작 전 이력이다.
현재 담당은 정산·진단/Rita·OAuth 준비·93/119/58 독립 대조다. 아직 새 구현 커밋·검수 결과·통합 완료는 확인하지 않았다. 일반 manual permission mode로 범위 내 요청만 검토하며 bypass/자동모드 전환은 하지 않는다. 첫 background 실행은 workspace trust 거부로 모델 호출 없이 종료했고, 정상 interactive trust 흐름 뒤 실제 실행했다.
실행 session f40d889a-30d0-4abe-80f1-f8016e9a3a6a / terminal session 53252. 실행 환경은 최초 실패한 wrapper와 다르므로 테스트·서버마다 전용 synthetic-data와 제품AI offline/스케줄러 비활성을 명시해야 한다. Codex가 보완 메시지를 전달했고 Claude가 환경 변수 확인을 시작했다. 운영3210/3211·원본DB·시크릿·Codex writer는 제외한다.
운영은 S111, 개발은 S112 그대로 유지하며 이번 실행 조율은 제품 검수·배포·MVP 완료 증거가 아니다. 결과 STATUS/inbox/실제 커밋과 diff를 별도 확인한 뒤 통합한다. 이미 실행 중이므로 launch_claude.py를 다시 실행하지 않는다.

# Claude 병렬 개발 시작과 Codex 통합
이 폴더의 00_클로드_실행프롬프트.md가 그대로 전달할 전체 프롬프트다. 모델 조사 근거와 담당·경로·검수·인계 계약을 포함한다.
권장: Claude Code / Claude Opus5.5 / Medium. 비용·권한·복구 검토는 High.
설치 확인: 로컬 Claude Code2.1.287. --model/--effort 옵션 확인. 계정의 Opus5.5 사용 가능 여부와 실제 모델 실행은 아직 미확인.
공식 모델 문서: https://code.claude.com/docs/en/model-config
공식 effort 문서: https://platform.claude.com/docs/en/build-with-claude/effort
공식 Opus5.5 소개: https://www.anthropic.com/claude-opus-5-5
Anthropic은 Opus5.5 Medium을 기본으로 안내한다. Cora의 실제 속도/비용/품질을 검증한 모델 비교는 아니다. 기존 계정에서 사용하며 추가 결제·상위 모델 자동 전환은 하지 않는다.

## 시작
Claude Code에서 전용 checkout /Users/boramlim/.local/state/cora/claude-work/cora-parallel-2026-10-12을 열고 00 파일을 읽어 시작한다.
또는 다음을 터미널에서 실행한다:
```sh
python3 "/Users/boramlim/Library/CloudStorage/GoogleDrive-brlim@hanyang.ac.kr/My Drive/비즈랩_2026Fall 에이전트웍스/Prof.Lim/Cora/outputs/00_Cora_팀공유/Claude_병렬개발_2026-10-12/launch_claude.py"
```
이 launcher는 모델/effort/전용cwd/합성DB/제품AI offline 환경을 지정한다. 일반 Claude Code의 권한·계정 확인을 유지하며 우회 옵션은 사용하지 않는다. 준비 단계에서 실행하거나 Claude에 전송하지 않았다.
Claude 일반 웹채팅만으로 로컬 코드를 편집·검수할 수 있다고 가정하지 않는다.

## 역할과 결과
Codex는 사용자 화면·자료함·제작통합·운영·GitHub/Drive 원장을 관할한다. Claude는 정산/진단/Rita/OAuth 준비를 실제 코드로 진행하고 93/119/58 독립 대조를 제출한다.
진행은 교환폴더 STATUS.json, 결과는 inbox/에서 읽는다. prepared는 아직 실행 전이며 running/ready_for_integration과 다르다.
Codex는 커밋을 별도 통합검수 사본으로 가져와 diff·검수·충돌·데이터/권한 보존을 확인한 뒤 founder-work에 반영한다. STATUS보고만으로 cherry-pick/운영반영/완료체크하지 않는다.
코드당 검수는 유지하되 통합 구간에서 전체회귀·빌드·공유패키지를 묶는다. 매 작은 수정마다 제품ZIP과누적문서를 반복 생성하지 않는다.
S76 운영과 DB는 변경하지 않았다. 새 ZIP/학생Mac/클라우드수신/MVP완료/최종270행검수 완료를 주장하지 않는다.
자동 이어하기는 사용자 최신 선택인15분으로 갱신한다. 이는 새 호출 상한이나 완료 마감이 아니며 연속 실행·동시 실행 방지·4배속을 보장하는 값도 아니다. 작업 실행 중에는 계속 진행하고 다음 heartbeat를 기다리며 인위적으로 멈추지 않는다.

