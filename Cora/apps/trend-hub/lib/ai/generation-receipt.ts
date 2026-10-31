/** usage/providerCost: adapter evidence only when a provider response carried it; validated by usage-settlement before storage. */
export interface GenerationReceipt {
  provider: string;
  model: string;
  cost: number | null;
  usage?: unknown;
  providerCost?: unknown;
}
/** Local adapter response metadata only. No generated text or provider error payload. */
export class GenerationResponseError extends Error {
  readonly receipt: Readonly<GenerationReceipt>;
  constructor(receipt: GenerationReceipt) {
    super('AI_OUTPUT_FORMAT');
    this.name = 'GenerationResponseError';
    this.receipt = Object.freeze({
      provider: receipt.provider.slice(0, 80),
      model: receipt.model.slice(0, 120),
      cost:
        typeof receipt.cost === 'number' && Number.isFinite(receipt.cost) && receipt.cost >= 0
          ? receipt.cost
          : null,
      ...(receipt.usage === undefined ? {} : { usage: receipt.usage }),
      ...(receipt.providerCost === undefined ? {} : { providerCost: receipt.providerCost }),
    });
  }
}
export function generationReceipt(error: unknown) {
  return error instanceof GenerationResponseError ? error.receipt : undefined;
}
export function formatResponseError(value: Record<string, unknown>) {
  if (
    typeof value.provider !== 'string' ||
    !value.provider.trim() ||
    typeof value.model !== 'string' ||
    !value.model.trim()
  )
    return new Error('AI_OUTPUT_FORMAT');
  return new GenerationResponseError({
    provider: value.provider,
    model: value.model,
    cost: typeof value.cost === 'number' ? value.cost : null,
  });
}
