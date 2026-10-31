import {
  validateTaskEnvelope,
  CONTRACT_VERSION,
  type AgentName,
  type TaskEnvelope,
} from './rita-contract';

/* Cora run facts -> cora.agent-task/1 envelope. Pure mapping, no I/O and no Rita runtime call.
 * The contract has no "unknown" for credits, so an unknown credit charge refuses the envelope instead of writing 0.
 * Raw provider errors, prompts and response bodies are never copied; errors carry fixed Cora codes only. */
export type CoraRunFacts = {
  taskId: string;
  agent: AgentName;
  method: 'ai' | 'human';
  state: 'queued' | 'running' | 'needs_approval' | 'succeeded' | 'failed' | 'stopped' | 'expired';
  errorCode?: string | null;
  createdAt: string;
  updatedAt: string;
  brand: string;
  instruction: string;
  refs: { kind: string; ref: string }[];
  output: { kind: string; ref: string; summary: string } | null;
  credits: number | null;
  feature: string | null;
  ledgerEntryId: string | null;
  provider: string | null;
  model: string | null;
  sources: {
    kind: 'url' | 'note' | 'file' | 'upload' | 'work-item';
    ref: string;
    fetchedAt?: string;
  }[];
  humanEdited: boolean;
  approval: {
    required: boolean;
    state: 'not_required' | 'pending' | 'approved' | 'rejected';
    approver?: string;
    decidedAt?: string;
  };
};
const errorMessages: Record<string, string> = {
  USER_STOPPED: '사용자가 결과 반영을 중지했습니다.',
  RUN_EXPIRED: '처리 시간이 지나 결과를 반영하지 않았습니다.',
  AI_OUTPUT_FORMAT: '응답 형식이 계약과 맞지 않아 저장하지 않았습니다.',
  STALE_CONTEXT: '요청 뒤 입력이 바뀌어 저장하지 않았습니다.',
  AI_FAILED: 'AI 요청이 실패했습니다.',
};
export function taskEnvelopeFromRun(
  f: CoraRunFacts
): { ok: true; envelope: TaskEnvelope } | { ok: false; reason: string; errors?: string[] } {
  if (f.credits === null) return { ok: false, reason: 'CREDITS_UNKNOWN' };
  const stopped = f.state === 'stopped',
    expired = f.state === 'expired';
  const status = stopped ? 'cancelled' : expired ? 'failed' : f.state;
  const code = stopped
    ? 'USER_STOPPED'
    : expired
      ? 'RUN_EXPIRED'
      : f.state === 'failed'
        ? f.errorCode && errorMessages[f.errorCode]
          ? f.errorCode
          : 'AI_FAILED'
        : null;
  const envelope = {
    schemaVersion: CONTRACT_VERSION,
    taskId: f.taskId,
    agent: f.agent,
    status,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    input: { brand: f.brand, instruction: f.instruction, refs: f.refs },
    // Results of stopped, expired, failed or unfinished runs are never handed over as output.
    output: status === 'succeeded' || status === 'needs_approval' ? f.output : null,
    cost: {
      credits: f.credits,
      feature: f.feature,
      ledgerEntryId: f.ledgerEntryId,
      provider: f.provider,
      model: f.model,
    },
    provenance: {
      origin: f.method === 'human' ? 'human' : 'llmgw',
      sources: f.sources,
      humanEdited: f.humanEdited,
    },
    approval: f.approval,
    ...(code ? { error: { code, message: errorMessages[code] } } : {}),
  };
  const r = validateTaskEnvelope(envelope);
  return r.ok
    ? { ok: true, envelope: r.value }
    : { ok: false, reason: 'CONTRACT_INVALID', errors: r.errors };
}
