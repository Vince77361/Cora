import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { clientScope } from '@/features/brands/server';
import { LibraryStore, BUILTIN_TEMPLATES, applyTemplate } from './library';
import { captureTemplateLayout, templateLayoutChanges } from '../utils/template-layout';
import { validateDraft } from '../utils/model';

/** 라이브러리 요청 본문. 필드별 검사는 LibraryStore와 validateDraft가 한다. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;
type Result = { data: unknown; created?: boolean };

const lib = (s: CoraStore) => s.module('library', db => new LibraryStore(db));

function view(l: LibraryStore, id: string, brand?: string, personal = false) {
  return {
    ...(personal
      ? {
          personal: {
            templates: l.forClient(null).templates(id),
            logos: l.forClient(null).logos(id),
            ctas: l.forClient(null).ctas(id),
          },
        }
      : {}),
    clientId: l.clientId,
    templates: l.templates(id),
    logos: l.logos(id),
    ctas: l.ctas(id, brand),
    builtins: BUILTIN_TEMPLATES,
  };
}

export function libraryRead(
  s: CoraStore,
  userId: string,
  q: { clientId?: string; brand?: string }
) {
  const clientId = clientScope(q.clientId ?? null),
    l = lib(s).forClient(clientId);
  return s.withClientAccess(userId, clientId, owner =>
    view(l, owner, q.brand, !!clientId && owner === userId)
  );
}

/** 라이브러리 작업. freshUserId는 본문을 읽은 뒤 다시 확인한 로그인 사용자다. */
export function libraryAct(
  s: CoraStore,
  userId: string,
  b: Body,
  freshUserId: () => string | undefined
): Result {
  const clientId = clientScope(b.clientId);
  // Optional mode uses a fresh session after body await and rejects invalid requests before module DDL.
  if (b.action === 'apply-template' && b.layoutMode !== undefined) {
    const fresh = freshUserId();
    if (!fresh || fresh !== userId || b.actorId !== fresh)
      throw new ApiError('UNAUTHENTICATED', '현재 로그인으로 다시 확인해 주세요.', 401);
    if (
      !['strict', 'flexible'].includes(String(b.layoutMode)) ||
      !Number.isSafeInteger(b.templateVersion) ||
      Number(b.templateVersion) < 1
    )
      throw new Error('템플릿 모드·버전을 확인해 주세요.');
    const draft = validateDraft(b.draft);
    if (clientScope(draft.clientId) !== clientId) throw new Error('NOT_FOUND');
    return s.withClientAccess(fresh, clientId, owner => {
      if (freshUserId() !== fresh) throw new Error('NOT_FOUND');
      const l = s
          .module('template-layout-library', db => {
            if (
              !db
                .prepare(
                  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_templates'"
                )
                .get()
            )
              throw new Error('NOT_FOUND');
            return new LibraryStore(db, null, false);
          })
          .forClient(clientId),
        t = l.template(owner, typeof b.templateId === 'string' ? b.templateId.slice(0, 80) : '');
      if (!t) throw new Error('NOT_FOUND');
      if (t.version !== b.templateVersion) throw new Error('CONFLICT');
      const { templateLayout: previous, ...unbound } = draft;
      void previous;
      const applied = applyTemplate(unbound, t),
        templateLayout = captureTemplateLayout(t, b.layoutMode, draft.clientId);
      const result = validateDraft({ ...applied, templateLayout });
      if (freshUserId() !== fresh) throw new Error('NOT_FOUND');
      return {
        data: {
          draft: result,
          changes: templateLayoutChanges(result, templateLayout),
          scope: 'saved-design-and-card-settings',
        },
      };
    });
  }
  const l = lib(s).forClient(clientId);
  return s.withClientAccess(userId, clientId, owner => {
    const id = typeof b.id === 'string' ? b.id.slice(0, 80) : '',
      a = b.action,
      mine = !!clientId && owner === userId;
    if (a === 'copy-personal') {
      if (!clientId || owner !== userId) throw new Error('NOT_FOUND');
      l.copyPersonal(owner, b.kind, id, b.version);
      return { data: view(l, owner, undefined, true), created: true };
    }
    if (a === 'save-template') {
      if (typeof b.builtin === 'string') l.saveFromBuiltin(owner, b.builtin, b.name);
      else {
        if (typeof b.projectId !== 'string')
          throw new Error('템플릿으로 저장할 작업이나 기본 디자인을 골라 주세요.');
        const p = s.get(owner, b.projectId.slice(0, 80));
        if (!p || clientScope(p.clientId) !== clientId) throw new Error('NOT_FOUND');
        l.saveFromDraft(owner, p, String(b.name ?? ''), { headline: b.headline, body: b.body });
      }
      return { data: view(l, owner, undefined, mine), created: true };
    }
    if (a === 'update-template') {
      l.update(owner, id, Number(b.version), {
        name: b.name,
        design: b.design,
        styles: b.styles,
        headline: b.headline,
        body: b.body,
        slideCount: b.slideCount,
      });
      return { data: view(l, owner, undefined, mine) };
    }
    if (a === 'favorite') {
      l.setFavorite(owner, id, b.favorite !== false);
      return { data: view(l, owner, undefined, mine) };
    }
    if (a === 'delete-template') {
      if (!l.deleteTemplate(owner, id)) throw new Error('NOT_FOUND');
      return { data: view(l, owner, undefined, mine) };
    }
    if (a === 'apply-template') {
      const t = l.template(
        owner,
        typeof b.templateId === 'string' ? b.templateId.slice(0, 80) : ''
      );
      if (!t) throw new Error('NOT_FOUND');
      const raw = b.draft as { clientId?: unknown } | undefined;
      if (clientScope(raw?.clientId) !== clientId) throw new Error('NOT_FOUND');
      const draft = validateDraft(b.draft);
      return { data: { draft: validateDraft(applyTemplate(draft, t)) } };
    }
    if (a === 'add-logo') {
      l.addLogo(owner, b.name, b.data, b.brand);
      return { data: view(l, owner, undefined, mine), created: true };
    }
    if (a === 'delete-logo') {
      if (!l.deleteLogo(owner, id)) throw new Error('NOT_FOUND');
      return { data: view(l, owner, undefined, mine) };
    }
    if (a === 'set-default-logo') {
      l.setDefaultLogo(owner, id);
      return { data: view(l, owner, undefined, mine) };
    }
    if (a === 'add-cta') {
      l.addCta(owner, b.text, b.brand);
      return { data: view(l, owner, undefined, mine), created: true };
    }
    if (a === 'use-cta') {
      const c = l.useCta(owner, id);
      return { data: { ...view(l, owner, undefined, mine), used: c } };
    }
    if (a === 'delete-cta') {
      if (!l.deleteCta(owner, id)) throw new Error('NOT_FOUND');
      return { data: view(l, owner, undefined, mine) };
    }
    throw new Error('지원하지 않는 라이브러리 작업입니다.');
  });
}
