import type { Project } from '@/features/card-editor';
import { timeline } from '@/features/video';
import { validateSavedAudio, savedAudioBytes, savedAudioInfo } from '@/features/card-editor';
/** Read-only description of the requested snapshot. Never invent legacy timings or render. */
export function reviewMedia(project: Project) {
  const scenes = project.slides.map((slide, i) => ({
    number: i + 1,
    seconds: slide.seconds ?? null,
    subtitle: slide.subtitle ?? null,
    keyword: slide.keyword ?? '',
  }));
  let totalSeconds: number | null = null;
  try {
    if (scenes.every(s => s.seconds !== null && s.subtitle !== null))
      totalSeconds = timeline(scenes.length, project.slides).reduce((n, s) => n + s.seconds, 0);
  } catch {
    /* Show stored settings, never repair them. */
  }
  let audio = null,
    audioError = false;
  try {
    if (project.backgroundAudio) {
      const value = validateSavedAudio(project.backgroundAudio);
      audio = { ...value, ...savedAudioInfo(savedAudioBytes(value.data)) };
    }
  } catch {
    audioError = true;
  }
  return { ratio: project.design?.ratio ?? '4:5', scenes, totalSeconds, audio, audioError };
}
