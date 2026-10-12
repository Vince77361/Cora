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

