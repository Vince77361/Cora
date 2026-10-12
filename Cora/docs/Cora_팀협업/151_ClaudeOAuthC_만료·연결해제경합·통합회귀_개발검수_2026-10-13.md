# Claude OAuth C 독립 검수와 개발 통합

실제 Claude 커밋9f3d5a9를 Codex가 독립 사본에서 검수해 b6e205b로 기존 cora/founder-work에 통합했다. 정산 A 세 커밋과 진단/Rita B 두 커밋도 앞선 독립 검수를 거쳐 개발 브랜치에 통합됐다. 운영은 S111 addb541/79d4e76, 3210 session59104/runtime와 launch-production.mjs, ZIP795/app784 유지다. 이번 기록은 개발 검수이며 운영 적용·실제 외부 OAuth 연결·최종270행 완료가 아니다.

기존 토큰 갱신 요청을 유지하면서 만료기간을 기존 60일 계약 안으로 제한하고, 제공사 400/401/403 토큰 거부에서는 해당 이전 토큰에 한해 만료 처리한다. 429/503/네트워크 실패에서는 유효한 현재 연결만 반환한다. 비밀 토큰 문자열을 문서나 오류에 출력하지 않는다. 자동 재요청·새 provider 설정·권한 우회·DDL·UI 변경은 없다.

Codex가 독립적으로 재현한 추가 오류는 갱신 대기 중 연결을 해제했어도 늦게 도착한 토큰이 반환된다는 것이다. Claude에 구체 재현을 전달한 뒤, 갱신 전 암호화 토큰을 기준으로 CAS와 대기 후 현재 계정/만료 확인을 적용했다. 해제된 연결은 null, 같은 계정 재연결은 새로 유효한 현재 연결을 보존, 겹친 갱신의 늦은 거부 응답은 이미 갱신된 토큰을 만료시키지 않는다. 이미 만료된 이전 토큰을 갱신 실패 후 반환하지 않는다. 성공적으로 갱신된 유효한 새 토큰은 이전 토큰이 대기 중 만료됐다는 이유만으로 버리지 않는다. 이미 전달된 토큰 회수·다른 탭 실시간 감시·보낸 서버 요청 취소는 보장하지 않는다.

최종 독립 재현 3개는 수정 전 모두 실패, 수정 후 관련93/93에 포함돼 통과했다. 초기 독립 fixture는 재연결의 새 유효 토큰과 성공 갱신을 무조건 폐기할 것으로 기대했으나, 이 기대는 기존 계약보다 강했다. fixture를 현재 유효 연결 보존 및 만료 뒤 실패 응답으로 바로잡아 corrected-before 로그를 최종 수정 전 증거로 사용했다. 초기 엄격한 fixture 로그와 최종 corrected-before 로그를 구분해 보존하고 제품 검사를 완화하지 않았다.

S113+A+B+C 격리 사본에서 타입 검사→production build→후타입을 순차 실행해 모두 exit0을 확인했다. 3개 변경 파일은 검수 사본·실제 Claude 커밋·통합 브랜치와 바이트가 같다. 전체 회귀는 gateway offline/합성 data/scheduler·AI0/실제품LLM0으로 1402개 중1401통과·기존 제외1·실패0을 확인했다. 별도 로컬 gateway fixture 파일 8개만 Node/Python stub 환경에서 실행해8/8을 확인했다. 합계 서로 다른1410개 중1409통과/기존 제외1이며 한 번의 동일 환경 전군 실행으로 표현하지 않는다. 기존 FFmpeg 회귀는 포함됐으나 이번 새 HTTP/브라우저 영상 렌더 증거는 아니다.

Claude 자체 C 관련90/90 및 전군1405 중1400통과/4 offline gateway fixture 실패/기존 제외1은 별도 기록이다. Root의 로컬 stub8개 분리 성공과 혼합해 Claude 전군이 전부 성공했다고 표현하지 않는다. 새 C UI·브라우저 검수는0. 앞선 A/B 합성 화면 검수는 팀149/150 증거를 참조하며 C 화면 증거로 재집계하지 않는다.

근거: codex-review/integration-c-checkpoint.json, c-tested-byte-proof.json, c-await-three-before-corrected.log, integration-c-related.log/type.log/build.log/post-build-type.log, integration-abc-full-except-local-stub.log 및 integration-abc-local-gateway-stub.log. 기존93/119/58 체크·상태·완료 기준과 운영 사용자/학생/유비 원본·승인·시크릿은 보존했다. A 신규 원장2표는 앞선 격리 합성 DB에서만 초기화됐고 운영 원본에 적용하지 않았다.

Claude는 같은 Opus5.5/medium 수동 permission 세션53252에서 설정 없는 합성 OAuth HTTP 확인과 D93/119/58 사전대조를 계속한다. C 추가 HTTP와 D는 아직 인수되지 않았다. 최초 prepared만 확인됐던 실제 실행 누락을 정정한 이력을 보존한다. 전용 checkout/DB/3214·3215만 사용하며 운영/Codex writer/원본 DB/시크릿 쓰기·중복 launch·auto/bypass·사용자에게 반복 시작 요청은0. 실제 HTTPS callback/origin·제공사 OAuth·정산 청구·전체 사진글꼴소리·OS 도착byte·최종270행/MVP는 미검증이며 독립 작업이 남아 ACTIVE다.

## 추가 합성 HTTP 인수

Claude b0e179a의 설정 없는 OAuth 검수 스크립트를 독립 읽기 검수 후1e07d61로 통합했다. 첫 실행은 설정명 CORA_IG_APP_SECRET을 값 누출로 오인한 마지막 fixture 검사로 실패했다. 실제 localConfigReady/checks와 token 값 형태 검사로 정정하고 최초 합성 계정만 재사용했다. 로그인 포함8/8·exit0·합성계정 수1·해당OAuth state0을 확인했다. 미로그인401/준비false/설정없는 시작503/콜백 login·expired307/cross-origin 해제403/연결없는 해제false200은 실제 외부 OAuth 연결 증거가 아니다. 초기와 최종 로그·script는 codex-review/C-additional-HTTP-reviewed.json과 claude-c-http-initial-failed.log/claude-c-http-final.log/claude-c-http-oauth.mts로 보존했다. 위의 추가HTTP 진행 중은 당시 이력이며 현재 이 좁은 구간만 인수됐다. 제품소스 추가 변경·운영 적용0. D270행 사전대조 결과는 아직 미수신·미인수다.
