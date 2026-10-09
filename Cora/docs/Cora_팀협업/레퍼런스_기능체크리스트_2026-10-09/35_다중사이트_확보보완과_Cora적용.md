# 다른 사이트 확보 보완과 Cora 적용

저장 KST: 2026-10-09T13:37:36+09:00 · 대상: 공개 기능 근거와 후속 앱 검수 · 앱 구현 완료 보고가 아니다.

Predis만 가져오는 것이 아니다. Noimos·Mirr·Predis의 기존 자료를 유지하면서 Metricool·Socialinsider·Jasper·Hootsuite·OpusClip·VCAT·Blotato를 기능별로 연결했다. 새로운40행은 기존93행의 세부 검수 계약이며 모두 새로운 독립 기능40개라는 의미가 아니다. 기능을 채택한다는 것은 관찰된 흐름을 Cora에서 구현·검수한다는 뜻이다. 공급사의 비공개 모델·서버·데이터·알고리즘을 확보한 것이 아니다.

## 확보 범위

| 사이트 | 공개 자료 행 | 원문 보존 행 | 아직 확인할 것 |
|---|---:|---:|---|
| Metricool | 414 | 410 | 로그인 앱·실계정·결과 품질은 별도 검수 |
| Socialinsider | 70 | 70 | 로그인 앱·실계정·결과 품질은 별도 검수 |
| OpusClip | 250 | 250 | 로그인 앱·실계정·결과 품질은 별도 검수 |
| VCAT | 23 | 23 | 로그인 앱·실계정·결과 품질은 별도 검수 |
| Blotato | 275 | 275 | 로그인 앱·실계정·결과 품질은 별도 검수 |

건수에는 색인·분류 페이지·API 설명·FAQ가 포함된다. 같은 기능을 여러 문서가 설명할 수 있다. 조회 가능한 공식 색인 또는 내부 링크의 범위이며 사이트 전체 완결성을 증명하지 않는다. 영문 안내를 중심으로 OpusClip·Blotato·Socialinsider·Metricool을, 한국어 안내로 VCAT을 수집했다. 원문과 추출 본문·URL·HTTP·해시·수집 시각을 Drive와 Claude 원본11에 보존한다. 원문 에셋과 안내 본문은 Git에 추가하지 않는다.

Jasper는 기존 Brand IQ 공개 설명을 확보했다. help.jasper.ai의 이전403은 오늘 재요청하지 않았다. Hootsuite의 예전 도움말 경로는401, 새 검색 결과의 /s/article 경로는 Loading/CSS Error만 보여 본문 확인 대기다. 검색 결과 요약이나 마케팅 설명을 앱 실행 증거로 승격하지 않는다.

공식 안내에서 발견한 영상 링크139개를36번 표에 별도로 적었다. 모두 대본·시청 검수가 대기다. 이미 오늘 발생한 YouTube 차단 이후 자막을 반복 요청하지 않았다. 안내 이미지·GIF와 로그인 뒤 앱 화면도 이번 본문 확보 건수에 포함하지 않았다.

## 어떤 흐름을 가져올 것인가

| 맡은 모듈 | 주요 참고 | Cora에 필요한 결과 |
|---|---|---|
| 교수님+AI: 계정 연결 | Metricool | 연결 방식·계정 유형·허용 지표·만료·조회 가능한 이력의 분리 |
| 교수님+AI: 진단·좋은 사례 | Socialinsider | 비교군·주제별 성과·근거 있는 요약·다음 행동과 원시 게시물 연결 |
| 교수님+AI: 컨셉·목표 챗봇 | Jasper, Noimos | 말투·사실·시각 규칙을 나눈 확정 브리프와 사람이 수정하는 버전 |
| 유비: 카드·영상 제작 편집 | Mirr, Predis, OpusClip, VCAT | 입력 제어·부분 편집·한국어 교정·실제 반출 결과 검수 |
| 연결 모듈: 검토·게시·성과 | Blotato, Metricool, Hootsuite | 승인 버전·계정 고정·예약·접수/최종 결과·중복 방지 |

유비에게는 제작·편집 입력 계약과 시험을 전달하면 돼. 계정 연결·진단·브리프까지 새로 유비에게 넘기는 것은 아니야.33번의 담당은 현재 합의를 반영한 제안이며 개발 착수/완료 증거가 아니다.

## 반드시 가져올 정확성 기준

1. **연결 방식의 차이.** Metricool은 Facebook을 통한 Instagram 연결과 Instagram 로그인 연결의 기능·이력 차이를 설명한다. 이건 Metricool의 지원 설명이다. Cora는 실제 선택한 API·승인 권한을 확인해 기능별 지원표를 따로 채워야 한다. 일반계정과 전문계정도 같은 지원 범위로 표시하면 안 된다. [공식 안내](https://help.metricool.com/access-to-instagram-from-metricool-connection-types-and-differences-kcsrb)
2. **같은 기준의 반응률.** Socialinsider는 플랫폼별 반응 구성과 팔로워·도달·조회 분모를 구분한다. Cora는 값마다 공식·기간·출처를 보존하고 같은 기준으로 비교한다. [지표 정의](https://howto.socialinsider.io/en/articles/9329376-the-socialinsider-guide-to-engagement-engagement-rates)
3. **관측하지 않은 과거의 구분.** Socialinsider의 자료 범위 안내는 팔로워 수집 시작일을, 새 제한 안내는 추정 이력을 별도로 설명한다. 공급사 설명끼리도 버전·맥락 차이가 있다. Cora는 관측/추정/미제공 상태를 나누며 추정 모델을 검증하기 전 과거 추세를 실측처럼 그리지 않는다. [범위](https://howto.socialinsider.io/en/articles/9329407-data-coverage-in-socialinsider), [제한·추정 안내](https://howto.socialinsider.io/en/articles/12107318-app-limitations-a-complete-guide)
4. **관찰과 제안의 구분.** 내 계정 진단은 허가받은 자료에서 다음 행동을 제안하고, 경쟁 계정은 공개 근거로 관찰 내용을 설명한다. 주제 태그는 사람이 교정할 수 있어야 한다. 참고 업체가 성장 효과를 광고해도 Cora의 효과가 검증된 것은 아니다. [요약 기능](https://howto.socialinsider.io/en/articles/11478044-key-insights-summary-the-complete-guide)
5. **브랜드 문맥을 고정한 생성.** Jasper의 브랜드 문맥과 규칙 위반 교정을 참고하되 Cora에서는 제작 요청마다 확정한 규칙 버전을 고정한다. 일반 콘텐츠와 광고가 같은 브랜드 사실을 공유해야 한다. [Brand IQ](https://www.jasper.ai/brand-iq)
6. **접수와 성공의 구분.** Blotato 문서는 접수 ID·목적지·예약·최종 게시 상태를 나눈다. 지연됐다고 재게시하지 않고 예약 필드 오류를 즉시 게시로 바꾸지 않는 검수를 채택한다. 게시 지원과 분석 지원도 별도로 확인해야 한다. [게시 계약](https://help.blotato.com/start-with-an-ai-agent/llm/publishing.md), [성과 계약](https://help.blotato.com/agent-workflows/agent-workflows/analytics.md)

## 다음 검수와 폰에서 가능한 것

지금 폰으로 대화하는 것은 작업을 막지 않는다. 공개 자료·표·실행 계약은 PC 로그인 없이 확보할 수 있다. 필요한 로그인 앱 검수는32번에 남겼다. 폰에서 해당 서비스에 로그인해도 PC 브라우저의 세션이 생기는 것은 아니다. 비밀번호를 대화에 보내지 않는다. 연결 권한을 새로 부여하는 경우에는 실제 필요한 범위가 정해진 뒤 확인한다.

새 유료 체험을 시작할 필요는 없다. 다음 앱 검수 우선순위는 교수님 모듈의 Metricool·Socialinsider, 유비 모듈의 OpusClip·VCAT이다. 앱이 없거나 로그인/요금제 제한이 있으면 제한을 적고 독립 구현·계약 시험을 계속한다. 실제 한국어 결과·반출·사용성·고객 선택·성장 효과는 문서 수집으로 대체하지 않는다.

PC의 localhost 주소는 그 PC에서 여는 주소다. 폰에서 같은127.0.0.1을 열면 PC Cora 화면이 연결되지 않는다. 이번에 공개 배포·외부 노출을 설정하지 않았다. 공유 Drive에서35번 보고서·32번 상태표를 볼 수 있다.34번 HTML의 피드백은 브라우저별 저장이므로 JSON 내보내기/가져오기로 전달한다. 기존93행/PF48행의 피드백 키와 분리했다.

## 취소할 체험

**Predis 3일 체험은 아직 취소되지 않았다.** 앱에는12 Oct2026 10:50이 표시됐고 시간대는 명시되지 않았다. 등록된 취소 알림은 유지하며 새 구독·유료 전환은 하지 않았다. 취소 경고에 브랜드 설정 등이 삭제된다고 표시되어 최종 취소는 실행하지 않았다. 반출이 체험에서 차단됐다는 사실을 확보 완료로 덮지 않는다.
