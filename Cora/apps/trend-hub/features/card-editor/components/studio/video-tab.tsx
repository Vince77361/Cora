'use client';
import { SavedAudioEditor } from '@/features/video';
import { SavedSceneTiming } from '@/features/video';
import {
  useStudio,
  useStudioDraft,
  useStudioUser,
} from '@/features/card-editor/components/studio/studio-context';

export function VideoTab() {
  const { selected, setDraft, project, setAudioReading, busy, activeClientId, patchSlide } =
    useStudio();
  const draft = useStudioDraft();
  const user = useStudioUser();
  return (
    <>
      <>
        <SavedAudioEditor
          key={`${user!.id}:${project?.id ?? draft.slides[0]?.id}:${activeClientId}`}
          draft={draft}
          scopeKey={`${user!.id}:${project?.id ?? draft.slides[0]?.id}:${activeClientId}`}
          disabled={busy}
          onReading={setAudioReading}
          onChange={setDraft}
        />
        <SavedSceneTiming draft={draft} selected={selected} disabled={busy} onPatch={patchSlide} />
      </>
    </>
  );
}
