## 2026-10-06 developer identity
Developer: 이유비 (not 정오). Google sharing email supplied by user: vince77361@hanyang.ac.kr. Preserve generic folder names/roles where useful; use 이유비 in assigned work. Identity confirmation is not a completed invitation. School Drive browser login, GitHub account identification and actual access/invitation verification remain pending.

## 2026-10-06 user capacity and staged launch allocation
User now plans ample founder/AI implementation time, developer about10h/week as an adjustable planning assumption, student5–7h/week (supersedes4–5h). Use stages and acceptance criteria, not fixed weekly dates. Read docs/Cora_팀협업/04_빠른출시_분담과운영.md: S1 blockers, S2 core creation/review/export, S3 operational verification (S2/S3 parallel), S4 first agency, S5 real Instagram operation. D15 and core workflow/quality take priority over automatic L19/L20 suggestions. Founder/AI continue main implementation; developer independently checks concrete authorization/recovery/cost/deployment risks; student evaluates outputs and repeats fixes with same inputs. Limited creation pilot versus automatic-operation release is a proposal, not an implemented/approved mode or relaxed completion criteria. Preserve source ledgers, paused automation, runtime data and independent clones.

## 사용자 재확인: 독립 Cora 저장소만 사용 (2026-10-06)

Cora는 brhyu614/Cora 비공개 독립 저장소이며 fork가 아니다. 새코드/commit/push/PR은 이 저장소에서만 관리한다. Rita-agent를 개발 대상·통합 대상·동시 저장 대상으로 사용하지 않는다. 옛 Rita 언급은 출처/이력이며 개발자가 그 저장소로 들어가 작업해야 한다는 뜻이 아니다. 작업 checkout은 work/cora-source/Cora/다.

## 2026-10-06 개인 계정 Cora 저장소로 개발 기준 전환

사용자는 brhyu614 계정에서 개발자와 함께 작업하는 형태를 요청했다. 현재 개발 기준은 **https://github.com/brhyu614/Cora (비공개)**, 통합 main·각자 작업 브랜치·main 대상PR이다. 교수/AI의 활성 checkout은 **work/cora-source/Cora/**다. HYU-BDML/Rita-agent의5b185cd Cora933개 추적 파일을 가져왔고 소스 원본은 수정하지 않았다. 기존 Rita checkout/PR5는 이력으로 보존하며 두 저장소에 동시에 개발하지 않는다. 아래 과거 Rita 브랜치/절대경로 지시보다 이 최신 지시가 우선한다. 학생 제출·원본119원장·집중출시 범위·API비용·실제 게시 승인 조건은 유지한다.

개발자는 초대를 수락한 뒤 자기 컴퓨터의 동기화되지 않는 별도clone에서 cora/dev-작업명, 교수/AI는 별도checkout에서 cora/founder-work 등 브랜치로 작업한다. 같은checkout/SQLite의 동시 쓰기는 금지한다. Drive는 문서·피드백·제출물 공유용이다. 개발자 초대와 Drive 권한·브랜치 보호는 아직 설정하지 않았다.

# Cora shared Claude / Codex entry point

Read `AGENTS.md`, then `docs/Cora_공동작업/00_시작과_현재상태.md` before editing.
Use the existing checkout and branch; changes belong in Cora only. Preserve sibling projects and uncommitted user work.
The handoff file is the shared current state; update it after each working session so either assistant can continue without chat history.
Only one assistant may write to this checkout at a time. Codex heartbeat is paused for the Claude handoff; do not resume it automatically.
Prioritize implemented/tested product functionality against the 119-feature ledger. Do not equate simulation with live integration or claim 90% complete.
Live SNS tests are allowed only on dedicated test accounts; the first live post on each platform requires explicit user confirmation (AGENTS.md, 2026-09-30). No external messages, purchases, new subscriptions or secrets in Git. Actual AI checks: at most three per run, cheap cora_test route with caching, no expensive fallback.

## User clarification: canonical path and revisable plans (2026-09-30)
Canonical project root: `/Users/boramlim/Library/CloudStorage/GoogleDrive-brlim@hanyang.ac.kr/My Drive/비즈랩_2026Fall 에이전트웍스/Prof.Lim/Cora`. Open and edit `/Users/boramlim/Library/CloudStorage/GoogleDrive-brlim@hanyang.ac.kr/My Drive/비즈랩_2026Fall 에이전트웍스/Prof.Lim/Cora/work/cora-source/Cora` directly. Use this Drive location in user-facing instructions; preserve existing symlinks. Never treat the Codex alias as the canonical project location.
Codex-authored strategy, architecture, priorities and implementation choices are revisable proposals, not authoritative constraints. Claude, the user and Codex may challenge and improve them based on evidence. Record reasons, impact and validation in the shared handoff; do not revert improvements merely to restore an earlier Codex plan. Preserve explicit user constraints; agree material business/scope changes with the user. Routine implementation improvements need no repeated permission.

## 2026-10-04 first-launch scope
Read `docs/Cora_출시집중_2026-10-04/00_읽는순서.md` after the shared handoff. The user approved focusing the first release on the client/weekly creation/review/Instagram loop. The 119-feature ledger is preserved as the long-term scope, not an all-at-once release requirement. The launch backlog and test matrix are the current implementation queue. Deferred modules stay preserved with server-side gating to be implemented. Update evidence and run `python3 scripts/render_launch_dashboard.py` after CSV changes. Plans remain revisable with reasons and validation.

## 2026-10-06 current team sharing
Team original: docs/Cora_팀협업/00_함께_시작하기.md; Drive mirror: outputs/00_Cora_팀공유/. Active source is brhyu614/Cora only; separate clones/task branches and main PRs. Developers/students submit to numbered inboxes, not the shared .git/SQLite. First parallel assignments in 03_첫병행작업.csv are proposals, not product completion. Preserve original student submissions, feature ledger, symlinks and paused automation. School browser account is logged out and collaborator identity pending; cloud sync/ACL/links and invitations remain unverified/unmodified. Below dated implementation/PR notes are historical; current personal Cora source/PR rules supersede them.
