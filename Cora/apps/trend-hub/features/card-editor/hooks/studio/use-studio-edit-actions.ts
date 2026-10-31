import {
  requestTemplateLayout,
  changeTemplateMode,
  releaseTemplateLayout,
  type TemplateChoice,
} from '@/features/card-editor/utils/template-layout-request';
import {
  blankBrief,
  type Brief,
  type Draft,
  type SlideStyle,
} from '@/features/card-editor/utils/model';
import type { Client } from '@/features/brands/server';
import { useEditorStore } from '@/features/card-editor/store/editor-store';
import { type View } from '@/features/card-editor/components/studio/shared';
import type { StudioState } from './use-studio-state';

export function useStudioEditActions(c: StudioState) {
  const {
    templatePending,
    templateAbort,
    setTemplateApplying,
    shortsGuard,
    user,
    draft,
    selected,
    setDraft,
    setSelected,
    setView,
    project,
    audioReading,
    setBusy,
    busy,
    setError,
    setNotice,
    studioLive,
    templateStrict,
    templateContext,
    templateCurrent,
  } = c;

  function leaveTemplates() {
    if (!templatePending.current) return true;
    setError('템플릿 적용이 끝난 뒤 이동해 주세요.');
    return false;
  }
  function leaveShorts() {
    if (!shortsGuard) return true;
    setError('숏츠 사람 평가를 먼저 저장하거나 입력 버리고 평가 닫기를 눌러 주세요.');
    return false;
  }
  function navigate(v: View) {
    if (!leaveTemplates() || !leaveShorts()) return;
    setView(v);
  }
  function clientBrief(c: Client): Brief {
    return { ...blankBrief, brand: c.name, audience: c.audience, goal: c.goal, accent: c.accent };
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '작업을 완료하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  async function applySavedTemplate(choice: TemplateChoice) {
    if (
      templatePending.current ||
      !user ||
      !draft ||
      templateCurrent.current.blocked ||
      !leaveShorts()
    )
      return;
    const key = templateContext,
      controller = new AbortController();
    const current = () =>
      studioLive.current && templateCurrent.current.key === key && !templateCurrent.current.blocked;
    templatePending.current = true;
    templateAbort.current = controller;
    setTemplateApplying(true);
    setError('');
    setNotice('');
    try {
      const next = await requestTemplateLayout(
        user.id,
        draft,
        choice,
        project ? { id: project.id, version: project.version } : null,
        { signal: controller.signal, current }
      );
      if (next && current() && !controller.signal.aborted) {
        setDraft(next);
        setSelected(0);
        setView('edit');
        setNotice(
          (choice.mode === 'strict' ? '고정' : '유연') +
            ' 모드로 적용했습니다. 확인 후 직접 작업을 저장해 주세요.'
        );
      }
    } catch (e) {
      if (current() && !controller.signal.aborted)
        setError(e instanceof Error ? e.message : '템플릿을 적용하지 못했습니다.');
    } finally {
      if (templateAbort.current === controller) templateAbort.current = null;
      templatePending.current = false;
      if (studioLive.current) setTemplateApplying(false);
    }
  }
  function templateMode(mode: 'strict' | 'flexible') {
    if (!draft || busy || audioReading) return;
    try {
      setDraft(changeTemplateMode(draft, mode));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function templateRelease() {
    if (draft && !busy && !audioReading) {
      setDraft(releaseTemplateLayout(draft));
      setError('');
    }
  }
  // An explicit reorder/add/remove keeps the captured settings at each card position in strict mode.
  function layoutSlots(next: Draft) {
    return next.templateLayout?.mode === 'strict' ? changeTemplateMode(next, 'strict') : next;
  }
  function undo() {
    if (templatePending.current) return;
    useEditorStore.getState().undo();
  }
  function redo() {
    if (templatePending.current) return;
    useEditorStore.getState().redo();
  }
  function patchSlide(values: Partial<Draft['slides'][number]>) {
    if (draft)
      setDraft({
        ...draft,
        slides: draft.slides.map((s, i) => (i === selected ? { ...s, ...values } : s)),
      });
  }
  function patchStyle(values: SlideStyle) {
    if (templatePending.current) return;
    if (templateStrict && Object.keys(values).some(k => k !== 'emphasis')) {
      setError('고정 모드입니다. 유연 모드로 변경한 뒤 설정을 수정해 주세요.');
      return;
    }
    if (draft) patchSlide({ style: { ...draft.slides[selected].style, ...values } });
  }
  function move(delta: number) {
    if (!draft) return;
    const next = selected + delta;
    if (next < 0 || next >= draft.slides.length) return;
    const slides = [...draft.slides];
    [slides[selected], slides[next]] = [slides[next], slides[selected]];
    setDraft(layoutSlots({ ...draft, slides }));
    setSelected(next);
  }
  return {
    leaveTemplates,
    leaveShorts,
    navigate,
    clientBrief,
    run,
    applySavedTemplate,
    templateMode,
    templateRelease,
    layoutSlots,
    undo,
    redo,
    patchSlide,
    patchStyle,
    move,
  };
}
export type StudioEditActions = ReturnType<typeof useStudioEditActions>;
