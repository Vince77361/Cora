# Blotato 공식 n8n 원본의 게시 흐름과 Cora 적용

기록: 2026-10-09T10:20:49+09:00 · 정적 분석만 수행 · 실제 API/게시0 · n8n 설치/워크플로 활성화0.

[Blotato 공식 템플릿 안내](https://help.blotato.com/integrations-and-automation-templates/templates/5-automate-instagram-carousels-with-ai-chat.md)가 연결한 [공개 Drive 폴더](https://drive.google.com/drive/folders/1G4l_NZ0EVQAUNsuK6k6bipheKOzsgPzj)에서 JSON을 받았다. 앞선 인앱 다운로드401은 Chrome의 정상 다운로드로 해결했다. macOS의 Downloads 직접 읽기가 거절되어 Finder의 정상 복사 기능으로 이 파일 하나만 지정한 Cora 폴더에 복사했다. 원본은 삭제하지 않았다.

- 파일: `5_automate_instagram_carousels_with_ai_chat_N8N_TEMPLATE.json`
- 크기: **46,887bytes** · SHA256: `f0e23bb9cc299f6a5222300b3d61d880ab4189d1b53e0994c1272dbf5307ca6e`
- **29개 노드 = 실행 정의19 + 주석10**, 연결22. 29개 독립 제품 기능으로 집계하지 않는다.
- 원본 `active=false`; 인증 참조11개. 실제 API 키나 유효 계정 연결을 확보했다는 뜻이 아니다.
- 원본 모델은 `gpt-4.1-mini`다. Cora의 모델/비용 설정을 바꾼 것이 아니다.

## 원본이 연결한 흐름

```mermaid
flowchart TD
  Chat[대화 입력] --> Agent[AI 제작 에이전트]
  Memory[최근 대화 기억: 설정20] -.-> Agent
  Templates[캐러셀 템플릿 도구4개] -.-> Agent
  Model[모델] -.-> Agent
  Agent --> HasId[JSON에 id 속성이 있는가]
  HasId -- 아니오 --> Reply[대화 응답]
  HasId -- 예 --> Wait[대기: amount=10]
  Wait --> Get[제작 결과 조회]
  Get --> Ready[status가 done인가]
  Ready -- 아니오 --> Wait
  Ready -- 예 --> Post[5개 게시 노드]
  Post --> IG[Instagram]
  Post --> TK[TikTok]
  Post --> FB[Facebook]
  Post --> X[Twitter]
  Post --> Pin[Pinterest]
  IG -. 오류 .-> Merge[Error Report]
  TK -. 오류 .-> Merge
  FB -. 오류 .-> Merge
  X -. 오류 .-> Merge
  Pin -. 오류 .-> Merge
```

이것은 **정의된 연결**이며 다섯 플랫폼의 실제 게시 성공 증거가 아니다. 원본은 `imageUrls`와 같은 캡션을 다섯 게시 노드에 전달한다. TikTok에는 제목/자동 음악 설정, Facebook에는 페이지, Pinterest에는 보드/제목 필드가 있다. 각 계정/페이지/보드 값과 인증은 Cora에서 해당 사용자 설정으로 교체해야 한다.

도구4개는 인용문 캐러셀용 템플릿이다. 단색·종이·사진 배경·강조 스타일이며 폰트/비율/이름/사진/배지 등의 스키마가 있다. 실제 노드 값 중에는 고정 폰트·작성자·배지 설정이 있다. 스키마 선택지를 현재 대화에서 모두 수정 가능하다고 단정하지 않는다. 원본 작성자의 사진·이름·인증 배지는 Cora의 기본 브랜드 데이터로 사용하지 않는다.

## 그대로 적용하기 전에 필요한 보완

| 확인한 사실 | Cora에서 필요한 것 | 확인할 시험 |
|---|---|---|
| `id` 속성 존재만 검사한다. 빈 문자열/null/공백/음수/불리언도 참이다. | 공급사 계약에 맞는 유효 작업ID 검사 | 잘못된 ID는 조회/게시 요청0 |
| 생성 전 확인은 AI 지시문에만 있다. 완료 뒤 승인 노드는 없다. | 승인한 콘텐츠 버전·사용자·계정·플랫폼을 서버에 저장 | 생성 직후 자동 게시0, 수정 뒤 과거 승인으로 게시0 |
| `done` 이외에는 대기로 돌아간다. 실패 상태·시도 상한은 정의에 없다. | 실패/취소/만료와 제한된 조회, 복구 가능한 상태 | 실패/영구 대기가 게시로 넘어가지 않음 |
| 다섯 게시 노드로 함께 분기하고 캡션/이미지 배열을 공통 사용한다. | 플랫폼별 규격·권한·최종 미리보기와 별도 게시 작업 | 한 플랫폼 실패가 다른 성공을 재게시하지 않음 |
| Instagram 노드는 retryOnFail=true, maxTries=2, waitBetweenTries=5000이다. | 중복 방지 키와 불확실 응답의 결과 대조 | 실제 게시됐지만 응답을 잃은 경우 중복0 |
| 정상 출력의 후속 결과 대조는 없고 오류는 Merge에 모인다. | 게시ID·URL·상태 저장, 플랫폼별 부분 실패·복구 | 성공 영수증과 실제 결과 일치; 부분 실패 검수 |
| 모델 지시문의 JSON 예시는 쉼표가 빠져 파싱에 실패한다. | 유효한 예시와 출력 스키마 검증 | 잘못된 JSON이 제작/게시로 이어지지 않음 |
| 제목/캡션 길이는 지시문이며 별도 검수 노드는 없다. | 플랫폼별 텍스트·미디어 규격 검수 | 한국어·이모지·복수 이미지 경계 사례 |
| 에이전트에는 제작 도구4개만 연결돼 있다. | 소재 탐색/근거/브랜드 자료를 별도 모듈로 제공 | 연구/트렌드/추천 근거를 지어내지 않음 |

명시된 대기 값은 `amount=10`이다. 단위와 전역 실행 제한은 설치된 n8n 버전/환경에서 추가 확인해야 하므로 임의로 보충하지 않았다. 공급사 API의 실제 권한·재시도·중복 방지 동작도 정적 파일만으로 보장하지 않는다.

## 지금 수행한 검수와 다음 실행

JSON 파싱, 노드 이름 유일성, 연결 대상 존재, 게시 분기5개, `active=false`를 확인했다. 원본 ID 조건과 동등한 자체 Python 조건으로9가지 입력을 대조했다. 이는 n8n 런타임 실행이나 Cora 게시 어댑터의 계약 통과가 아니다. `18_Blotato_n8n_정적검수.json`에 결과가 있다.

재현 도구는 `Cora/scripts/audit_blotato_reference.py`다. 입력 JSON을 읽고 구조와 자체 조건만 검사한다. 원본 코드 실행·설치·API 호출·워크플로 가져오기/활성화 기능은 없다. 기존 보고서는 명시적 덮어쓰기 옵션 없이 변경하지 않는다.

Cora 적용 순서는 **소재/브리프 → 초안·템플릿 선택 → 제작 → 결과 미리보기·버전 승인 → 계정별 게시 작업 → 결과 대조·복구**다. 현재 Cora 코드와 RF072–074의 개별 대응은 아직 대조 대기다. 원본 파일 확보와 게시 기능 구현 완료를 구분한다.
