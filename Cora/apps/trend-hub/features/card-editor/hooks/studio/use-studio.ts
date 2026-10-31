import { useStudioState } from './use-studio-state';
import { useStudioEditActions } from './use-studio-edit-actions';
import { useStudioWorkActions } from './use-studio-work-actions';
import { useStudioLibraryActions } from './use-studio-library-actions';
import { useStudioEffects } from './use-studio-effects';

/** 카드 스튜디오의 상태·동작·효과를 한데 모은다. 화면 조각은 StudioProvider로 이 값을 받아 쓴다. */
export function useStudioController(opts: { initialView?: 'library' | 'settings' } = {}) {
  const state = useStudioState(opts);
  const edit = useStudioEditActions(state);
  const work = useStudioWorkActions({ ...state, ...edit });
  const library = useStudioLibraryActions({ ...state, ...edit, ...work });
  const effects = useStudioEffects({ ...state, ...edit, ...work, ...library });
  return { ...state, ...edit, ...work, ...library, ...effects };
}
export type StudioController = ReturnType<typeof useStudioController>;
