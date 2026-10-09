# 공개 레퍼런스 확보 도구

제품 실행 코드와 별개인 자료 확보·검수 도구다. 공개 안내의 보존은 실제 앱 실행·기능 동등성·품질 통과를 의미하지 않는다. 브랜드·계정 자료나 비공개 토큰을 입력하지 않는다.

`public_guides.py`는 현재 공식 색인과 같은 호스트의 공개 내부 링크를 읽는다. 호스트별 robots 규칙·요청 간격을 지키고403/429 이후 그 UTC 날짜에는 중단한다. 실패를 자동 재시도하지 않는다. 색인과 본문을 HTTP·URL·해시·UTC 시각과 함께 기록하며 다른 호스트로 자동 리다이렉트하지 않는다. robots의 같은 호스트 정상 리다이렉트만 처리한다. 원문은 지정 Cora/outputs 아래에만 저장하며 Git checkout 안의 출력은 거절한다. `body_candidate`는 자동 판정 후보이며 사람 검수가 아니다.

현재 활성 checkout의 루트에서 실행하는 공개 수집 명령:

```sh
python3 Cora/scripts/reference_capture/public_guides.py \
  --output '../../outputs/00_Cora_팀공유/레퍼런스_기능체크리스트_2026-10-09/다중사이트_공식도움말_2026-10-09' \
  --prior-csv 'Cora/docs/Cora_팀협업/레퍼런스_기능체크리스트_2026-10-09/07_공식자료_출처상태.csv' \
  --prior-root '../../outputs/00_Cora_팀공유/레퍼런스_기능체크리스트_2026-10-09'
```

기존 index.json이 있으면 성공 자료를 읽고 실패를 재요청하지 않는다. 변경된 공급사 문서를 새로 수집하려면 원본을 보존한 별도 날짜 폴더와 실제 실행 범위를 먼저 정한다. 로그인·API 사용·외부 게시·결제·YouTube 전사는 이 도구가 실행하지 않는다.

오프라인 보호 시험:

```sh
python3 Cora/scripts/reference_capture/test_public_guides.py
```

자료 일치 검수는 지정 Drive 출력과 Claude 원본11 폴더가 있는 현재 환경에서 실행한다. 개발자의 일반 앱 실행에 이 파일들이 필요하지 않다.

```sh
python3 Cora/scripts/reference_capture/verify_bundle.py \
  --baseline 1c4438ac58ac2b2f7bf8e0ab02993276d60df1fb
```

역사 기준점의93개 기능·119원장·Mirr35·Predis48·기존 Excel 셀을 보존했는지 확인한다. 최신 추가확인 표의 설명 변경은 허용하며 새로운 자료/세부표/HTML/Excel·Drive·Claude 원문 해시를 검수한다. 기능 개발·실계정 검증의 완료 상태를 바꾸지 않는다.

현재 근거는 레퍼런스 번들31–37번 파일이다. 기록된 수집/브라우저 검수와 새 CLI 실행 결과를 구분한다.
