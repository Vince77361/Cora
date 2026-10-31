# 테이블 이름 표(옛 → 새)

이름은 그대로다. 11/1 이전은 **테이블·열 이름을 바꾸지 않고**(열이 이미 snake_case이고, `created`·`updated`를 `created_at`·`updated_at`으로 바꾸면 화면이 받는 JSON 필드까지 바뀐다) 다음만 더했다.

| 테이블 | 바뀐 것 |
|---|---|
| `projects` | `deleted_at TEXT`(소프트 삭제), 읽기는 뷰 `projects_live`(deleted_at IS NULL)로 |
| `ig_accounts` | `deleted_at TEXT`(연결 해제 = 토큰을 비우고 deleted_at 채움) |
| `schema_migrations` | 새로 생김: 번호 붙은 마이그레이션 적용 기록(`lib/db/migrations/NNN_*.sql`) |

- 소프트 삭제한 행을 가리키던 외래키의 ON DELETE 동작(CASCADE·SET NULL)은 `lib/db/soft-delete.ts`가 지울 때 그대로 해 준다(검토·게시 준비·버전 이력은 하드 삭제 때와 같이 사라진다).
- 계정 탈퇴(`AccountService.delete`)와 Meta 데이터 삭제 요청은 소프트가 아니라 **실제 삭제**다(개인정보).
- 옮기지 않는 테이블(지운 기능): 옛 DB에서 `lib/db/legacy-tables.ts`의 `KEPT_TABLES`에 없는 것은 옮기지 않는다.
