import { uuid, validateRecovery, type ClassificationRecovery } from './recovery-model';
const MAX_FILE = 16_000;
export function classificationBackup(
  actorId: string,
  payload: ClassificationRecovery,
  now = new Date()
): string {
  if (!uuid(actorId)) throw new Error('로그인 사용자를 확인해 주세요.');
  const p = validateRecovery(payload);
  if (p.kind !== 'classification') throw new Error('분류 초안만 백업할 수 있습니다.');
  return JSON.stringify(
    {
      format: 'cora-classification',
      schema: 1,
      actorId,
      exportedAt: now.toISOString(),
      payload: p,
    },
    null,
    2
  );
}
/** Local file identity is a scope guard, never authentication. Restore must read the candidate through the authenticated API. */
export function parseClassificationBackup(
  raw: string,
  actorId: string,
  clientId: string
): ClassificationRecovery {
  if (raw.length > MAX_FILE) throw new Error('분류 백업 파일은 16KB 이하만 불러올 수 있습니다.');
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new Error('JSON 백업 파일을 확인해 주세요.');
  }
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).some(
      k => !['format', 'schema', 'actorId', 'exportedAt', 'payload'].includes(k)
    ) ||
    v.format !== 'cora-classification' ||
    v.schema !== 1 ||
    !uuid(v.actorId) ||
    v.actorId !== actorId ||
    typeof v.exportedAt !== 'string' ||
    !Number.isFinite(Date.parse(v.exportedAt))
  )
    throw new Error('현재 사용자용 Cora 분류 백업 파일이 아닙니다.');
  const p = validateRecovery(v.payload);
  if (p.kind !== 'classification' || p.clientId !== clientId)
    throw new Error('현재 고객사의 분류 백업이 아닙니다.');
  return p;
}
export class ClassificationCheckpointError extends Error {
  constructor() {
    super(
      '복구용 사본을 보관하지 못했습니다. 입력을 JSON으로 내려받거나 임시 보관본 없이 정식 저장을 선택해 주세요.'
    );
    this.name = 'ClassificationCheckpointError';
  }
}
/** Only the explicit fallback skips recovery. Permissions and candidate CAS are always checked by classify. */
export async function saveClassification(
  checkpoint: () => Promise<void>,
  classify: () => Promise<void>,
  afterSave: () => Promise<void>,
  withoutRecovery = false
) {
  if (!withoutRecovery) {
    try {
      await checkpoint();
    } catch {
      throw new ClassificationCheckpointError();
    }
  }
  await classify();
  await afterSave();
}
