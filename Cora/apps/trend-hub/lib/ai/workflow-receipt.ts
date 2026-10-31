import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import type { GenerationReceipt } from './generation-receipt';

type Kind = 'chat' | 'strategy' | 'brand_profile' | 'brand_memory';
/** Adapter metadata only. Kept apart from dialogue, proposals and their revisions. */
class WorkflowReceiptStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'workflow-response-receipts-v1', () =>
      db.exec(`CREATE TABLE IF NOT EXISTS workflow_response_receipts(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,record_id TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,
  cost REAL,response_at TEXT NOT NULL,PRIMARY KEY(user_id,client_id,kind,record_id));`)
    );
  }
  record(
    owner: string,
    client: string,
    kind: Kind,
    id: string,
    value: GenerationReceipt | undefined,
    now = Date.now()
  ) {
    if (!value) return;
    // An internal caller still must name an existing scoped AI request, never a human draft.
    const exists =
      kind === 'strategy'
        ? /^strategy-[1-9]\d*$/.test(id) &&
          this.db
            .prepare(
              "SELECT 1 FROM strategy_calls c WHERE c.user_id=? AND c.client_id=? AND 'strategy-'||c.rowid=? AND EXISTS(SELECT 1 FROM work_items w WHERE w.user_id=c.user_id AND w.client_id=c.client_id AND w.kind='run' AND json_extract(CASE WHEN json_valid(w.data) THEN w.data ELSE '{}' END,'$.strategyRequest')=c.request_key)"
            )
            .get(owner, client, id)
        : kind === 'chat'
          ? this.db
              .prepare('SELECT 1 FROM strategy_chat_turns WHERE user_id=? AND client_id=? AND id=?')
              .get(owner, client, id)
          : this.db
              .prepare(
                "SELECT 1 FROM brand_reviews WHERE user_id=? AND client_id=? AND id=? AND json_extract(body,'$.kind')=? AND coalesce(json_extract(body,'$.method'),'ai')='ai'"
              )
              .get(owner, client, id, kind === 'brand_profile' ? 'profile' : 'memory');
    if (!exists) return;
    this.db
      .prepare('INSERT OR IGNORE INTO workflow_response_receipts VALUES(?,?,?,?,?,?,?,?)')
      .run(
        owner,
        client,
        kind,
        id,
        typeof value.provider === 'string' ? value.provider.slice(0, 80) : '',
        typeof value.model === 'string' ? value.model.slice(0, 120) : '',
        typeof value.cost === 'number' && Number.isFinite(value.cost) && value.cost >= 0
          ? value.cost
          : null,
        new Date(now).toISOString()
      );
  }
}
export function workflowReceiptModule(s: CoraStore) {
  return s.module('workflow-response-receipts', db => new WorkflowReceiptStore(db));
}
