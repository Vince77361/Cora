import type { Project } from '@/features/card-editor';
/** Text-only revision needs facts and card copy, never editor assets or private review metadata.
 * Keep the full stored project separately for target-only changes and the final version CAS. */
export function revisionTextContext(project: Project) {
  return {
    id: project.id,
    version: project.version,
    brief: project.brief,
    idea: project.idea,
    slides: project.slides.map(({ id, headline, body }) => ({ id, headline, body })),
    caption: project.caption,
  };
}
