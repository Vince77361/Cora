import { validateDraft, type Draft } from './model';
import {
  captureTemplateLayout,
  checkedTemplateLayout,
  templateLayoutChanges,
  type TemplateLayout,
} from './template-layout';
import type { Template } from '@/features/card-editor/services/library';
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
export type TemplateChoice = { id: string; version: number; mode: TemplateLayout['mode'] };
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function changeTemplateMode(draft: Draft, mode: TemplateLayout['mode']): Draft {
  if (!draft.templateLayout) throw new Error('먼저 저장 템플릿을 명시 선택해 주세요.');
  const ref = { ...draft.templateLayout, mode };
  // Clicking strict explicitly restores only the captured settings; text, emphasis and custom layers remain.
  const next =
    mode === 'strict'
      ? {
          ...draft,
          design: { ...ref.design },
          slides: draft.slides.map((s, i) => {
            const style = ref.styles.length ? ref.styles[Math.min(i, ref.styles.length - 1)] : {};
            const emphasis = s.style?.emphasis;
            return { ...s, style: { ...style, ...(emphasis ? { emphasis } : {}) } };
          }),
        }
      : draft;
  return validateDraft({ ...next, templateLayout: ref, workStatus: 'draft' });
}
export function releaseTemplateLayout(draft: Draft): Draft {
  const { templateLayout: ignored, ...rest } = draft;
  void ignored;
  return validateDraft({ ...rest, workStatus: 'draft' });
}
/** Explicit apply only. No automatic save, source substitution, retry or generation. */
export async function requestTemplateLayout(
  actorId: string,
  draft: Draft,
  choice: TemplateChoice,
  project: { id: string; version: number } | null,
  options: Options
): Promise<Draft | null> {
  const { signal, current, fetcher = fetch } = options,
    valid = () => !signal.aborted && current();
  async function read(url: string, body?: unknown) {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!valid()) return null;
    const value: unknown = await r.json();
    if (!valid()) return null;
    if (!record(value)) throw new Error('템플릿 응답 형식을 확인해 주세요.');
    return { ok: r.ok, value };
  }
  async function session() {
    const r = await read('/api/cora/session');
    if (!r) return false;
    if (!r.ok || !record(r.value.user) || r.value.user.id !== actorId)
      throw new Error('로그인이 바뀌었습니다. 현재 계정에서 다시 열어 주세요.');
    return true;
  }
  const clientId = draft.clientId ?? '';
  async function source() {
    const r = await read('/api/cora/library?' + new URLSearchParams({ clientId }));
    if (!r) return null;
    if (!r.ok || r.value.clientId !== (clientId || null) || !Array.isArray(r.value.templates))
      throw new Error('현재 고객사의 템플릿을 읽지 못했습니다.');
    const list = r.value.templates.filter(t => record(t) && t.id === choice.id);
    if (list.length !== 1) throw new Error('선택한 저장 템플릿을 찾을 수 없습니다.');
    const t = list[0] as unknown as Template;
    if (
      t.version !== choice.version ||
      typeof t.headline !== 'string' ||
      typeof t.body !== 'string'
    )
      throw new Error('템플릿 버전이 바뀌었습니다. 다시 명시 선택해 주세요.');
    captureTemplateLayout(t, choice.mode, draft.clientId);
    return t;
  }
  async function work() {
    if (!project) return undefined;
    const r = await read('/api/cora/projects/' + encodeURIComponent(project.id));
    if (!r) return null;
    const p = r.value.project;
    if (
      !r.ok ||
      !record(p) ||
      p.id !== project.id ||
      p.version !== project.version ||
      (p.clientId ?? '') !== clientId
    )
      throw new Error('저장 작업이 바뀌었습니다. 현재 버전을 다시 열어 주세요.');
    validateDraft(p);
    return p;
  }
  try {
    if (!valid()) return null;
    if (
      !actorId ||
      !choice.id ||
      !Number.isSafeInteger(choice.version) ||
      choice.version < 1 ||
      !['strict', 'flexible'].includes(choice.mode)
    )
      throw new Error('템플릿 모드·버전을 직접 선택해 주세요.');
    const input = validateDraft(draft);
    if (!(await session())) return null;
    const before = await source();
    if (!before) return null;
    const beforeWork = await work();
    if (beforeWork === null || !valid()) return null;
    if (!(await session())) return null;
    let response: Awaited<ReturnType<typeof read>> = null,
      failure: unknown;
    try {
      response = await read('/api/cora/library', {
        action: 'apply-template',
        actorId,
        clientId,
        templateId: choice.id,
        templateVersion: choice.version,
        layoutMode: choice.mode,
        draft: input,
      });
    } catch (e) {
      failure = e;
    }
    if (!valid() || (!response && !failure)) return null;
    const after = await source();
    if (!after) return null;
    const afterWork = await work();
    if (afterWork === null) return null;
    if (!same(before, after) || !same(beforeWork, afterWork))
      throw new Error('적용 중 템플릿 또는 저장 작업이 바뀌어 결과를 적용하지 않았습니다.');
    if (!(await session()) || !valid()) return null;
    if (failure) throw failure;
    if (!response) return null;
    if (!response.ok)
      throw new Error(
        typeof response.value.error === 'string'
          ? response.value.error
          : '템플릿을 적용하지 못했습니다. 입력은 유지합니다.'
      );
    const ref = captureTemplateLayout(before, choice.mode, input.clientId),
      { templateLayout: old, ...unbound } = input;
    void old;
    const expected = validateDraft({
      ...unbound,
      design: before.design,
      templateLayout: ref,
      slides: input.slides.map((s, i) => {
        const style = before.styles.length
          ? before.styles[Math.min(i, before.styles.length - 1)]
          : undefined;
        const { style: ignored, ...rest } = s;
        void ignored;
        return {
          ...rest,
          headline: s.headline || before.headline,
          body: s.body || before.body,
          ...(style && Object.keys(style).length ? { style } : {}),
        };
      }),
    });
    const result = validateDraft(response.value.draft);
    if (
      response.value.scope !== 'saved-design-and-card-settings' ||
      !same(result, expected) ||
      !same(response.value.changes, []) ||
      templateLayoutChanges(result, checkedTemplateLayout(result.templateLayout, result)).length
    )
      throw new Error('선택한 템플릿과 적용 결과가 다릅니다.');
    return valid() ? result : null;
  } catch (e) {
    if (!valid()) return null;
    if (!(await session()) || !valid()) return null;
    throw e;
  }
}
