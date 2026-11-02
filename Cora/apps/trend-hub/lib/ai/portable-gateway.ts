/** Portable llmgw adapter for an explicitly selected collaborator review session.
 * Same private key location, fixed verified test model, no fallback or retries.
 * The instructor's Python llmgw path remains the default gateway.
 */
import { createHash, createHmac } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { GenerationResponseError } from './generation-receipt';
import {
  providerCostFromResponse,
  usageFromProviderResponse,
  type UsageEvidence,
} from './usage-settlement';
export const reviewModel = 'deepseek-flash';
const receipt = { provider: 'deepseek', model: reviewModel, cost: null };
const MAX = 200000;
type Env = Record<string, string | undefined>;
/** AI 답변 사본을 두는 곳(데이터 폴더/llmgw-cache). 보관 기한은 lib/db/retention.ts가 지킨다. */
export const aiCacheRoot = (env: Env = process.env) =>
  path.join(env.CORA_DATA_DIR ?? path.join(process.cwd(), 'data', 'cora-review'), 'llmgw-cache');
/** 한 사용자의 사본 폴더. 이름은 키로 만든 HMAC이라 폴더 이름에서 사용자를 알 수 없다. */
export const aiCacheDirFor = (userId: string, env: Env = process.env, key = env.DEEPSEEK_API_KEY) =>
  path.join(
    aiCacheRoot(env),
    createHmac('sha256', key ?? '')
      .update(userId)
      .digest('hex')
  );
/** 사람이 누른 새 제작(다시 쓰기·다시 만들기)의 변화 폭. 0이면 같은 입력에 늘 같은 답이 나온다. */
export const FRESH_TEMPERATURE = 1;
export async function portableGeneration(
  userId: string,
  prompt: string,
  format: 'text' | 'json',
  system: string,
  options: { fetch?: typeof fetch; key?: string; cacheDir?: string; fresh?: boolean } = {}
) {
  // fresh: 저장해 둔 답을 쓰지도 남기지도 않는다(확인 작업 캐시는 그대로).
  const fresh = options.fresh === true;
  const key = options.key ?? process.env.DEEPSEEK_API_KEY;
  if (!key || key.length > 512 || /[\s"'`$\\]/.test(key))
    throw new Error('개인 AI 키 설정이 필요합니다. npm run review:setup-ai 안내를 따르세요.');
  const payload = {
    model: reviewModel,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    temperature: fresh ? FRESH_TEMPERATURE : 0,
    max_tokens: 6000,
    thinking: { type: 'disabled' },
    ...(format === 'json' ? { response_format: { type: 'json_object' } } : {}),
  };
  const namespace = createHmac('sha256', key).update(userId).digest('hex');
  const cache = path.join(
    options.cacheDir ?? aiCacheRoot(),
    namespace,
    createHash('sha256').update(JSON.stringify(payload)).digest('hex') + '.json'
  );
  const validate = (
    value: unknown,
    usage: UsageEvidence,
    providerCost?: ReturnType<typeof providerCostFromResponse>
  ) => {
    // A received but unusable answer keeps only the provider's own usage/cost report, never the answer text.
    const evidence = { ...receipt, usage, ...(providerCost ? { providerCost } : {}) };
    if (typeof value !== 'string' || !value.trim() || value.length > MAX)
      throw new GenerationResponseError(evidence);
    if (format === 'json') {
      try {
        JSON.parse(value);
      } catch {
        throw new GenerationResponseError(evidence);
      }
    }
    return { text: value, ...evidence };
  };
  // A local cache hit made no provider request; it never repeats the original usage report.
  const cacheUsage: UsageEvidence = {
    source: 'local_cache',
    provider: receipt.provider,
    model: reviewModel,
    inputTokens: null,
    outputTokens: null,
    cacheHitInputTokens: null,
    cacheMissInputTokens: null,
    partial: false,
  };
  try {
    if (!fresh && (await stat(cache)).size <= MAX) {
      const cached = JSON.parse(await readFile(cache, 'utf8'));
      return validate(cached.text, cacheUsage);
    }
  } catch {
    /* Invalid/missing local cache is not a provider response. */
  }
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(150000),
      redirect: 'error',
    });
  } catch {
    throw new Error('AI 연결에 실패했거나 시간이 초과됐습니다. 자동 재시도하지 않았습니다.');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      'AI 요청이 거절됐습니다. 개인 키·잔액·사용 한도를 확인해 주세요. 자동 재시도하지 않았습니다.'
    );
  }
  const reader = response.body?.getReader();
  if (!reader) throw new GenerationResponseError(receipt);
  let raw = '',
    bytes = 0;
  const decoder = new TextDecoder();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX) {
        await reader.cancel();
        throw new GenerationResponseError(receipt);
      }
      raw += decoder.decode(part.value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    throw new GenerationResponseError(receipt);
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new GenerationResponseError(receipt);
  }
  const body = data as {
    model?: unknown;
    choices?: { finish_reason?: unknown; message?: { content?: unknown } }[];
  };
  // Usage from a different model than requested is not attributed to this call.
  if (body?.model !== reviewModel) throw new GenerationResponseError(receipt);
  const stopped = body.choices?.[0]?.finish_reason === 'stop',
    usage = usageFromProviderResponse(data, receipt.provider, reviewModel, !stopped),
    providerCost = providerCostFromResponse(data);
  if (!stopped)
    throw new GenerationResponseError({
      ...receipt,
      usage,
      ...(providerCost ? { providerCost } : {}),
    });
  const result = validate(body.choices?.[0]?.message?.content, usage, providerCost);
  if (fresh) return result;
  try {
    await mkdir(path.dirname(cache), { recursive: true, mode: 0o700 });
    await writeFile(cache, JSON.stringify({ text: result.text, ...receipt }), { mode: 0o600 });
  } catch {
    /* A local cache failure does not cause another paid request. */
  }
  return result;
}
