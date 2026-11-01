# Cora 데모 배포 안내 (Render)

데모는 Render의 Docker 서비스 `cora-demo`(싱가포르, starter, 디스크 1GB)다. 설정은 저장소 맨 위 `render.yaml`에 있고, 이미지는 이 폴더의 `Dockerfile`로 만든다(FFmpeg·Python Pillow·fontconfig 포함, Node 22).
**키는 저장소에 없다.** `sync:false`인 값은 Render 대시보드 Environment에 직접 넣는다.

## 처음 만들기

1. Render → New → Blueprint → 이 저장소(`render.yaml`)를 고른다.
2. 서비스가 만들어지면 받은 주소를 `CORA_ORIGIN`에 넣는다(예: `https://cora-demo.onrender.com`).
3. 아래 환경변수를 채운다. 디스크는 `/var/data`에 붙고 데이터는 `CORA_DATA_DIR=/var/data/cora`에 쌓인다(DB `studio.sqlite`, 영상·사진 파일).

| 이름 | 용도 | 없으면 |
|---|---|---|
| `CORA_SECRET_KEY` | Instagram 토큰 암호화 키(Render가 만들고 **바꾸지 않는다**) | 저장된 연결 토큰을 못 읽음 |
| `CORA_GATEWAY=portable` + `DEEPSEEK_API_KEY` | 실제 AI(글·기획) | AI 기능이 꺼짐 |
| `CORA_AI_BUDGET_POLICY` | AI 비용 상한 JSON | 하루 10회 호출 한도만 걸림 |
| `CORA_TTS=openai` + `CORA_OPENAI_API_KEY` | 낭독 음성 | 영상 렌더·미리 듣기에서 키가 없다고 알림 |
| `CORA_IG_APP_ID`·`CORA_IG_APP_SECRET`·`CORA_IG_REDIRECT_URI` | Instagram 로그인(Meta 앱 심사 뒤) | 연결 버튼이 꺼짐 |
| `TIKHUB_KEY` | 참고 콘텐츠·성과 추적 공개 숫자 | 해당 기능만 내려감 |

`CORA_SCHEDULER`·`CORA_AUTOPOST`·`CORA_TRACKING`·`CORA_LIVE_PUBLISH`는 시험 기간에 `0`이다. 켜기 전에 사람이 승인 흐름을 확인한다. 헬스체크는 `/api/cora/session`(로그인 없이 200)이다.

## 새 버전으로 덮어쓰기 (옛 구조 → 새 구조, 한 번만)

새 뼈대(`cora/yubi-match-base`)는 첫 시작에 옛 DB를 새 구조로 옮긴다. 순서를 지키면 되돌릴 수 있다.

1. **디스크 백업**: 새 버전이 처음 켜질 때 옛 DB를 옮기기 전에 스스로 `backup-YYYYMMDD/`(DB 사본 + 확인서)를 만든다. 백업이 실패하면 시작하지 않는다. 미리 손으로 만들어 두고 싶으면 Render 셸에서:
   ```bash
   mkdir /var/data/cora/backup-YYYYMMDD
   node -e "new (require('node:sqlite').DatabaseSync)('/var/data/cora/studio.sqlite').exec(\"VACUUM INTO '/var/data/cora/backup-YYYYMMDD/studio.sqlite'\")"
   ```
   영상·사진 파일은 디스크에 그대로 두고 옮기지 않는다(경로가 같다).
2. **배포**: 새 브랜치를 푸시하거나 Render 서비스의 Branch를 바꾼다(Auto-Deploy가 Yes인지 확인). 처음 켜질 때:
   - `studio.sqlite`에 `users`는 있고 `schema_migrations`가 없으면 옛 DB로 보고 `studio.sqlite.new`로 옮긴다.
   - 외래키·렌더 폴더·토큰 복호화 검사를 통과하면 옛 파일을 `studio.sqlite.legacy`로 남기고 새 파일로 바꾼다.
   - 백업을 만들지 못하거나 검사가 틀리면 **서버가 시작하지 않고** 로그에 이유를 남긴다. 옛 DB는 그대로다.
3. **확인**: `/privacy`가 200인지, 로그인되는지, 옮긴 프로젝트가 열리는지, 영상 한 건이 렌더되는지 본다.
4. **되돌리기**: Render에서 이전 배포로 롤백한 뒤 셸에서 새 파일을 치우고 옛 파일을 되돌린다(`backup-*`에도 사본이 있다).
   ```bash
   cd /var/data/cora
   rm -f studio.sqlite studio.sqlite-wal studio.sqlite-shm
   for f in studio.sqlite*.legacy* ; do mv "$f" "$(echo $f | sed 's/\.legacy//')"; done
   ```

내 컴퓨터에서 미리 보려면(옛 DB 복사본 폴더에서):

```bash
npm run cora:migrate -- --dry-run --data /절대/경로   # 표별 행 수만 센다. 아무것도 쓰지 않는다
npm run cora:migrate -- --data /절대/경로             # 백업 폴더를 만들고 옮긴 뒤 검사한다
```

## 운영하면서 알아 둘 것

- 512MB 서버라 메모리가 빠듯하다(영상 최종 합치기를 소리 단계와 그림 단계로 나눈 이유). `MALLOC_ARENA_MAX=2`는 Dockerfile에 들어 있다.
- 매일 한 번 DB를 자동 백업한다(`CORA_AUTO_BACKUP=0`이면 끔, 최근 7개 유지).
- 처리되지 않은 오류는 `CORA_ALERT_WEBHOOK`이 있을 때만 알린다.
- 폴더 규칙과 이번 개편의 기록은 `docs/refactor/STRUCTURE.md`, `docs/refactor/RESULT.md`.

## 대안: 데모는 두고 새 서비스로 따로 띄우기 (2026-11-02 정리, 아직 하지 않음)

데모(`cora-demo`)를 건드리지 않고 새 버전을 따로 시험하고 싶을 때의 순서.

1. 브랜치를 두 저장소에 푸시한다(`cora/yubi-*`만).
2. Render → New → Web Service(Docker) 또는 Blueprint로 새 서비스(예: `cora-next`)를 만든다. Root Directory `Cora/apps/trend-hub`, Dockerfile `./Dockerfile`, 지역 싱가포르, starter, 디스크 1GB를 `/var/data`에 붙이고 `CORA_DATA_DIR=/var/data/cora`.
3. 환경변수: 데모가 Environment Group을 쓰면 그 그룹을 연결한다. 아니면 키(DeepSeek·OpenAI·fal)와 `CORA_SECRET_KEY`(새로 만들어도 된다. 새 서비스는 빈 DB라 옮길 토큰이 없다)를 사람이 직접 넣는다. `CORA_ORIGIN`은 새 주소로.
4. 새 서비스는 빈 DB로 시작하므로 백업·옛 데이터 이전이 필요 없다. 데모 데이터와 섞이지 않는다.
5. 확인: `/privacy` 200, 가입·로그인, 카드 만들기, 숏폼 만들기(실제 AI). 시험이 끝나면 서비스를 지운다(비용이 계속 나간다).
