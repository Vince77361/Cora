# 자기 Mac에서 사용하고 바꾸기

## 1. 설치와 시작

Node.js **22.13 이상**과 Git이 필요하다. 검수 환경은 Mac·Node24.19다. Node 다운로드: https://nodejs.org/en/download . 학교/Drive 동기화 폴더 대신 자기 Mac의 Projects에 둔다.
GitHub 권한은 이미 있다. 아래 clone 경로가 이미 있으면 새로 덮어쓰지 말고 그 폴더의 git status를 먼저 확인한다.

```sh
mkdir -p ~/Projects
git clone --branch cora/founder-work https://github.com/brhyu614/Cora.git ~/Projects/cora
```

clone 후 아래 명령으로 실행한다.

```sh
cd ~/Projects/cora
git switch -c cora/yukyung-use-improve
cd Cora/apps/trend-hub
npm ci --ignore-scripts --no-audit --no-fund
npm run review
```

브라우저에서 **http://127.0.0.1:3210/studio**를 연다. 전체 운영 화면은 **/workspace**, 자동 준비·결과함은 **/prepare**다. 종료는 터미널 Control+C. 다시 시작할 때 같은 앱 폴더에서 npm run review.
Mac에서는 `Cora/Cora_학생용_실행.command`도 실행할 수 있다. 운영체제가 막으면 보안 경고를 무시하는 대신 위 터미널 명령을 사용한다.
포트가 사용 중이면 기존 서버를 끄지 말고 `CORA_REVIEW_PORT=3213 npm run review`로 실행하고 3213 주소를 연다.
계정은 이 로컬 Cora의 계정이다. GitHub/Instagram 로그인과 별개이며 이메일 인증·비밀번호 찾기는 아직 연결되지 않았다. 로컬에서 기억할 10자 이상 비밀번호로 시작한다.

## Git 없이 실행만 해볼 다른 테스터

공유 폴더의 **Cora_로컬테스트_최신.zip**을 내려받아 자기 Mac의 Projects에 풀고 **Cora_로컬테스트/Cora/Cora_학생용_실행.command**를 실행한다. Node.js는 먼저 설치해야 한다. 터미널로 실행한다면 압축을 푼 폴더의 Cora/apps/trend-hub에서 npm ci 후 npm run review. 이 묶음에는 교수님 DB·키·node_modules가 없다. 코드 개선/PR을 할 유경·유비는 앞의 Git clone 경로를 사용한다.

## 2. 키 없이 먼저 사용

/studio에서 로컬 계정 생성 → **가상 자료로 제작해 보기** → **소재 방향 살펴보기** → 방향을 선택해 **이 방향으로 만들기**.
책방 예제의 첫 장 제목·본문·캡션·색을 직접 바꾼다 → **작업 저장** → **이번 주 제작 → 저장한 콘텐츠**에서 다시 연다 → 다시 수정하고 저장한다. 저장본 버전이 올라가고 재접속해도 내용이 남는지 본다.
예제의 **모퉁이 책방**과 행사 안내는 가상이다. 이 경로는 문단을 카드로 구성하는 편집 예제이며 AI 생성·트렌드 추천이 아니다. AI 버튼은 설정 안내를 표시하며 실제 공급사를 호출하지 않는다.
PNG 묶음·JSON 백업은 자기 파일로 내려받는다. 다운로드가 안 되면 브라우저/화면/클릭 순서와 실제 오류를 기록한다.
개인 데이터는 자기 clone의 **data/cora-review/**에 남는다. 교수님 자료와 자동 동기화되지 않는다. DB·키·data 폴더는 Git/Drive에 올리지 않는다.

## 3. 실제 AI를 쓰고 싶을 때

개인 DeepSeek 키가 필요하다. 교수님 키를 복사하지 않는다. 새 결제·가입을 이 안내가 대신 승인하지 않는다. 키 없이도 앞의 사용을 계속할 수 있다.

```sh
npm run review:setup-ai
open -e ~/.config/llmgw/.env
```

열린 개인 파일에서 **DEEPSEEK_API_KEY=""**의 따옴표 안에 본인 키를 넣고 저장한다. 키를 채팅·Drive·GitHub·피드백에 넣지 않는다. 기존 개인 설정의 다른 줄은 그대로 둔다. 파일은 개인 ~/.config/llmgw/.env에만 있고 권한600을 요구한다.
현재 서버를 Control+C로 끝낸 다음:

```sh
npm run review:ai
```

이제 자료를 입력하고 AI 버튼으로 생성한다. Python이나 교수님 전용 llmgw 패키지를 설치할 필요가 없다. Cora의 휴대형 게이트웨이가 공식 DeepSeek API의 검증된 **deepseek-flash**만 쓴다. 교수님 운영 서버의 기존 Python llmgw 경로는 그대로다.
전송되는 것은 이번 생성에 필요한 입력 자료·브랜드 규칙·선택한 기억이다. 초기에는 공개/합성 자료로 확인한다. 실제 호출 비용은 본인 공급사 계정에서 발생할 수 있다. 화면 cost:null은 무료라는 뜻이 아니다. 캐시·동일 사용자 동시 생성 차단·자동 재시도/상향 없음. 응답의 형식과 콘텐츠 사실을 확인하고 저장한다.
AI 실패·잘못된 문장·모델 정보·예산 안내를 구분해 기록한다. 키/공급사 원문 오류는 기록하지 않는다. AI를 안 쓸 때는 다시 npm run review로 실행한다.
실제 Instagram 연결은 고객용 HTTPS 주소와 앱 설정 검수가 더 필요하다. 이번 개인 리뷰 실행으로 교수님 bdm.lab 계정 연결이 복사되지는 않는다.

## 4. 실제로 만들어 볼 작업과 질문

BDM Lab 인스타그램에서 Cora를 소개하는 콘텐츠를 만든다. 목표는 ‘다음 콘텐츠를 무엇으로 정할까’를 고민하는 운영자가 쓸모 있는 판단 기준을 얻도록 하는 것이다. 확인한 사실과 참고 원문을 먼저 넣는다. 실제 성과·가격·날짜를 추측하지 않는다.

|진행|살펴볼 질문·기록|
|---|---|
|독자·목표·컨셉 입력|누가 어떤 문제 때문에 이 콘텐츠를 볼까? 보고 무엇을 하길 원하는가? 질문이 충분한가, 불필요한가?|
|자료·기획 후보|제안이 자료를 실제로 사용했는가? 서로 다른 아이디어인가? 왜 이 후보를 쓰거나 버리는가?|
|카드·캡션|첫 장이 어떤 독자에게 어떤 약속을 하는가? 다음 장을 넘길 이유가 있는가? 각 장이 중복 없이 약속에 답하는가?|
|수정·기억|제목만 바꾸려는데 다른 부분까지 바뀌는가? 이번 콘텐츠 수정과 브랜드 공통 규칙이 분리되는가?|
|저장·다시 열기·복구|저장본과 미저장 입력을 구분하는가? 재접속 후 바뀐 문장·버전·고객사가 맞는가?|
|전체 경험|어디서 멈추는가? 실제로 시간을 줄이거나 판단을 돕는가? 어떤 개선부터 하고 싶은가?|

좋은 사례가 있다면 원본 링크·화면과 ‘어떤 행동이 왜 더 좋은지’를 함께 기록한다. 모든 기능을 억지로 채울 필요는 없다. 입력한 자료, 결과 문장, 고른 이유가 핵심이다.

## 5. 피드백과 자유로운 개선

**04_피드백기록.html**을 내려받아 Chrome에서 연다. 기록은 그 브라우저에만 자동 보관된다. JSON/Markdown 다운로드 또는 복사용 JSON을 저장해서 **11_유경_제출/사용과개선_날짜/**에 캡처와 함께 넣는다.
코드도 Codex/Claude와 직접 고쳐도 된다. 자기 브랜치에서 작업하고 관련 시험·화면을 확인한 뒤 PR을 **cora/founder-work** 대상으로 올린다. PR1 main 병합 후에는 최신 시작 문서의 기준을 따른다.

```sh
git status --short
git add 변경한파일경로
git commit -m "fix(cora): 실제 개선 내용"
git push -u origin cora/yukyung-use-improve
```

관련 시험부터 수행한다. `npm run typecheck`, `npm run build`는 같은 .next에서 동시에 실행하지 않는다. 유비와 같은 편집기 파일을 바꾸려면 PR에서 서로 범위를 알려 조정한다. 교수님 Drive checkout을 함께 수정하거나 공유 SQLite를 열지 않는다.
업데이트를 받을 때는 자기 변경을 먼저 commit하고 `git fetch origin` → `git merge origin/cora/founder-work`. 충돌이 나면 force/reset으로 지우지 말고 충돌 파일과 원하는 변경을 알려 준다.
최종 제출은 실행 여부·만든 결과·핵심 피드백·바꿨다면 PR과 확인 결과다. 학생 본인 Mac에서의 첫 실행 성공은 별도로 알려 줘.
