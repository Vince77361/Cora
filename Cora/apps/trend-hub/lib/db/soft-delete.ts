import type { DatabaseSync } from 'node:sqlite';

/**
 * 소프트 삭제한 행을 가리키는 다른 테이블에도 하드 삭제 때와 같은 ON DELETE 동작(CASCADE·SET NULL)을 해 준다.
 * keys는 지운 행의 키 값(예: { id } 또는 { user_id, ig_user_id }). 여러 열로 된 외래키도 처리한다.
 */
export function applyDeleteActions(db: DatabaseSync, table: string, keys: Record<string, unknown>) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  const q = (n: string) => '"' + n.replaceAll('"', '""') + '"';
  for (const { name } of tables) {
    const rows = db.prepare(`PRAGMA foreign_key_list(${q(name)})`).all() as {
      id: number;
      table: string;
      from: string;
      to: string | null;
      on_delete: string;
    }[];
    const groups = new Map<number, typeof rows>();
    for (const r of rows.filter(r => r.table === table))
      groups.set(r.id, [...(groups.get(r.id) ?? []), r]);
    for (const cols of groups.values()) {
      const parentCols = cols.map(c => c.to ?? 'id');
      if (!parentCols.every(c => c in keys)) continue;
      const where = cols.map(c => `${q(c.from)}=?`).join(' AND ');
      const args = parentCols.map(c => keys[c]) as (string | number | null)[];
      const action = cols[0].on_delete;
      if (action === 'CASCADE') db.prepare(`DELETE FROM ${q(name)} WHERE ${where}`).run(...args);
      else if (action === 'SET NULL')
        db.prepare(
          `UPDATE ${q(name)} SET ${cols.map(c => `${q(c.from)}=NULL`).join(',')} WHERE ${where}`
        ).run(...args);
    }
  }
}
