import { create } from 'zustand';
import type { Draft, Slide } from '../utils/model';
import { emptyHistory, pushHistory, type History } from '../utils/history';

export type EditorState = {
  /** 열려 있는 작업을 구분하는 값(사용자·저장본 ID). 바뀌면 기록을 비운다. */
  projectKey: string;
  draft: Draft | null;
  selected: number;
  /** 마지막으로 저장한 판의 JSON. draft와 다르면 dirty. */
  saved: string;
  dirty: boolean;
  history: History;
  /** 마지막 변경 시각(입력 묶기용). */
  lastEditAt: number;
  /** 다른 작업을 열거나 같은 작업을 새 값으로 연다. 작업이 바뀌면 기록을 비운다. */
  open: (key: string, draft: Draft | null, saved: string) => void;
  /** 열려 있는 작업 구분값만 바꾼다. 바뀌면 기록을 비운다. */
  setProjectKey: (key: string) => void;
  setDraft: (d: Draft | null) => void;
  select: (i: number) => void;
  patchSlide: (i: number, patch: Partial<Slide>) => void;
  markSaved: (saved: string) => void;
  undo: () => void;
  redo: () => void;
  reset: () => void;
};

const isDirty = (d: Draft | null, saved: string) => !!d && JSON.stringify(d) !== saved;
const clamp = (i: number, d: Draft | null) => Math.max(0, Math.min(i, (d?.slides.length ?? 1) - 1));

/** 카드 편집 상태. 시계는 시험에서 바꿀 수 있게 주입한다. */
export function createEditorStore(now: () => number = Date.now) {
  const initial = {
    projectKey: '',
    draft: null,
    selected: 0,
    saved: '',
    dirty: false,
    history: emptyHistory,
    lastEditAt: 0,
  };
  return create<EditorState>()((set, get) => ({
    ...initial,
    open(key, draft, saved) {
      if (key !== get().projectKey)
        set({
          projectKey: key,
          draft,
          saved,
          dirty: isDirty(draft, saved),
          selected: clamp(get().selected, draft),
          history: emptyHistory,
          lastEditAt: 0,
        });
      else {
        get().setDraft(draft);
        set({ saved, dirty: isDirty(draft, saved) });
      }
    },
    setProjectKey(key) {
      if (key !== get().projectKey) set({ projectKey: key, history: emptyHistory, lastEditAt: 0 });
    },
    setDraft(d) {
      const s = get();
      let { history, lastEditAt } = s;
      if (s.draft && d && s.draft !== d) {
        const t = now();
        history = pushHistory(history, s.draft, t, lastEditAt);
        lastEditAt = t;
      }
      set({
        draft: d,
        history,
        lastEditAt,
        selected: clamp(s.selected, d),
        dirty: isDirty(d, s.saved),
      });
    },
    select(i) {
      set({ selected: clamp(i, get().draft) });
    },
    patchSlide(i, patch) {
      const d = get().draft;
      if (!d || !d.slides[i]) return;
      get().setDraft({ ...d, slides: d.slides.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
    },
    markSaved(saved) {
      set({ saved, dirty: isDirty(get().draft, saved) });
    },
    undo() {
      const { history: h, draft } = get();
      const last = h.past.at(-1);
      if (!last || !draft) return;
      set({
        draft: last,
        history: { past: h.past.slice(0, -1), future: [draft, ...h.future] },
        lastEditAt: 0,
        selected: clamp(get().selected, last),
        dirty: isDirty(last, get().saved),
      });
    },
    redo() {
      const { history: h, draft } = get();
      const next = h.future[0];
      if (!next || !draft) return;
      set({
        draft: next,
        history: { past: [...h.past, draft], future: h.future.slice(1) },
        lastEditAt: 0,
        selected: clamp(get().selected, next),
        dirty: isDirty(next, get().saved),
      });
    },
    reset() {
      set(initial);
    },
  }));
}

/** 앱 전체가 함께 쓰는 편집 상태. */
export const useEditorStore = createEditorStore();
