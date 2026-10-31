import type { Draft, Project } from './model';
/** Keep editable fields, including embedded audio, without project identity metadata. */
export function studioDraft(p: Project): Draft {
  return {
    ...(p.templateLayout ? { templateLayout: p.templateLayout } : {}),
    ...(p.adBriefReference ? { adBriefReference: { ...p.adBriefReference } } : {}),
    brandRules: p.brandRules,
    clientId: p.clientId,
    design: p.design,
    brief: p.brief,
    idea: p.idea,
    slides: p.slides,
    caption: p.caption,
    origin: p.origin,
    postedUrl: p.postedUrl,
    workStatus: p.workStatus ?? 'draft',
    reviewNotes: p.reviewNotes ?? '',
    ...(p.backgroundAudio ? { backgroundAudio: p.backgroundAudio } : {}),
  };
}
