# 새 구조 (Vince_Wiki 기준, 합의 11/1)

```
app/                 라우팅만. 페이지는 기능의 index.ts 화면을, 라우트는 server.ts 함수를 부르는 얇은 파일
features/<기능>/     그 기능에서만 쓰는 components · hooks · services(I/O) · utils(순수) · __tests__
  index.ts           화면·훅 공개 입구      server.ts  서버 공개 입구
components/ui/       shadcn/ui, 토스트, 공용 틀(기능을 부르지 않음)
lib/<이름>/          여러 기능이 같이 쓰는 것(ai · db · http · schemas · api)
hooks/               여러 기능이 같이 쓰는 훅
```

기능 폴더 이름: `auth` · `brands` · `card-editor` · `library` · `make` · `photo-planning` · `planning` · `publishing` · `tracking` · `video`

규칙: 기능끼리는 공개 입구로만, lib은 기능을 부르지 않음, 어디에 둘지는 소비자가 정한다(쓰는 기능이 하나면 그 기능, 둘 이상이면 lib).
`tests/architecture/boundaries.test.ts`가 이 규칙을 검사한다.
