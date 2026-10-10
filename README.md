# Cora

브랜드 문맥과 확인 자료로 다음 콘텐츠를 기획하고, 사람이 초안을 선택·편집·저장·검토하는 서비스. 소규모 SNS 대행사·마케팅 팀을 먼저 대상으로 한다.

**최신 시작점: [사용·개발 인계](Cora/docs/Cora_팀협업/Cora_사용과개발_최신/00_시작_먼저읽기.md)**. [서비스·기능 소개](Cora/docs/Cora_팀협업/Cora_사용과개발_최신/01_서비스와기능소개.html), [실행·사용·직접 개선](Cora/docs/Cora_팀협업/Cora_사용과개발_최신/02_사용·피드백·자유로운개선.md), [유비 개발](Cora/docs/Cora_팀협업/Cora_사용과개발_최신/03_유비_개발과통합.md).

현재 최신 코드는 **cora/founder-work**, PR1 main 병합 전이다. 학생/개발자는 이 브랜치에서 별도 작업 브랜치를 만든다. 교수님+AI=계정/진단/컨셉/기획/운영, 이유비=제작·편집, 유경=실제 사용·판단·피드백과 개선.

Node.js22.13+ · 각자 clone·개인 DB. Cora/apps/trend-hub에서:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run review
```

http://127.0.0.1:3210/studio 에서 키 없이 예제·편집·저장. 실제 AI는 `npm run review:setup-ai` 안내 후 `npm run review:ai`. 개인 키는 ~/.config/llmgw/.env에만 보관한다. 교수님 기존 Python llmgw 운영 실행은 그대로다.

GitHub=코드/PR, Drive=안내/피드백/제출. 같은 Drive checkout/SQLite를 함께 수정하지 않는다. 고객 DB·키·학생 개인 자료는 Git에 넣지 않는다. 옛 Rita-agent는 출처 이력이며 개발 저장소가 아니다.

로컬 인계와 모든 계획 기능의 출시 완료는 다르다. 실제 고객용 SNS OAuth·영상 전문 편집 통합·품질·전체 비용 한도·공동 배포는 검수/개발이 남았다. 전체93/원본119 목표는 보존한다. 자세한 최신 기술 상태: [공동 작업 상태](Cora/docs/Cora_공동작업/00_시작과_현재상태.md).
