import { studioDraft as draftOnly } from '@/features/card-editor/utils/studio-draft';
import { type FormEvent } from 'react';
import {
  blankBrief,
  validateDraft,
  type Draft,
  type Project,
  importDraft,
} from '@/features/card-editor/utils/model';
import type { Client } from '@/features/brands/server';
import { projectKeys } from '@/features/card-editor/hooks/use-projects';
import { LEGAL_VERSION } from '@/features/auth';
import { studioLink } from '@/lib/navigation/workspace-links';
import { api } from '@/features/card-editor/components/studio/shared';
import type { StudioState } from './use-studio-state';
import type { StudioEditActions } from './use-studio-edit-actions';

export function useStudioWorkActions(c: StudioState & StudioEditActions) {
  const {
    qc,
    user,
    clients,
    loginMutation,
    setClientId,
    setClientFilter,
    draft,
    dirty,
    setDraft,
    setSaved,
    setSelected,
    mode,
    view,
    setView,
    brief,
    setBrief,
    project,
    setProject,
    setViewingVersion,
    setRewriteSince,
    checkOpen,
    setCheckOpen,
    setError,
    setNotice,
    brandNotes,
    currentBriefBaseline,
    currentDraft,
    briefDirty,
    recoveryPayload,
    recovery,
    entryAttempt,
    entryActor,
    activeClientId,
    currentClient,
    leaveTemplates,
    leaveShorts,
    clientBrief,
    run,
  } = c;

  async function startClient(c: Client) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('저장하지 않은 변경이 있습니다. 브랜드 새 작업을 시작할까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      setClientId(c.id);
      currentBriefBaseline.current = clientBrief(c);
      setBrief(clientBrief(c));
      setDraft(null);
      setProject(null);
      setSaved('');
      setView('brief');
      setNotice('브랜드 맥락을 불러왔습니다. 이번 콘텐츠 자료를 넣어 주세요.');
    });
  }
  function assignClient(id: string) {
    if (!leaveTemplates() || !leaveShorts()) return;
    setClientId(id);
    if (view === 'library') setClientFilter(id || 'unassigned');
    if (draft)
      setDraft({
        ...draft,
        clientId: id || undefined,
        brandRules: id === draft.clientId ? draft.brandRules : undefined,
        adBriefReference: id === draft.clientId ? draft.adBriefReference : undefined,
        templateLayout: id === draft.clientId ? draft.templateLayout : undefined,
      });
    else {
      const c = clients.find(x => x.id === id);
      if (c)
        setBrief({
          ...brief,
          ...clientBrief(c),
          material: brief.material,
          sourceUrl: brief.sourceUrl,
        });
    }
  }
  async function newWork() {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('저장하지 않은 변경이 있습니다. 새 작업을 시작할까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      setDraft(null);
      setProject(null);
      setSaved('');
      setClientId(activeClientId);
      currentBriefBaseline.current = currentClient ? clientBrief(currentClient) : { ...blankBrief };
      setBrief(currentBriefBaseline.current);
      setView('brief');
      setError('');
      setNotice('');
    });
  }
  async function auth(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await run(async () => {
      await loginMutation.mutateAsync({
        mode,
        ref: new URLSearchParams(window.location.search).get('ref') ?? undefined,
        email: String(data.get('email') ?? ''),
        password: String(data.get('password') ?? ''),
        ...(mode === 'signup' && data.get('consent') ? { consent: LEGAL_VERSION } : {}),
      });
    });
  }
  async function save(override?: Draft, okNote?: (v: number) => string, base?: Project | null) {
    const target = override ?? draft;
    if (!target) return null;
    const snapshot = JSON.stringify(recoveryPayload),
      submitted = draft,
      p = base === undefined ? project : base;
    let savedProject: Project | null = null;
    await run(async () => {
      await recovery.checkpoint().catch(() => {});
      const checked = validateDraft(target);
      const r = await api(p ? `/projects/${p.id}` : '/projects', p ? 'PUT' : 'POST', {
        ...checked,
        ...(p ? { version: p.version } : {}),
      });
      savedProject = r.project;
      const next = draftOnly(r.project);
      await recovery.saved(snapshot);
      if (currentDraft.current === submitted || override) {
        setDraft(next);
        if (!p && entryActor.current === user?.id) {
          const link = studioLink({ clientId: next.clientId, projectId: r.project.id });
          window.history.replaceState(window.history.state, '', link);
          entryAttempt.current =
            (user?.id ?? '') + ':' + new URL(link, window.location.href).search;
        }
      }
      setProject(r.project);
      setSaved(JSON.stringify(next));
      await qc.invalidateQueries({ queryKey: projectKeys.all(user?.id ?? '') });
      setViewingVersion(null);
      setNotice(okNote ? okNote(r.project.version) : `버전 ${r.project.version} 저장 완료`);
    });
    return savedProject as Project | null;
  }
  // D57: 다시 쓰기는 늘 새 판. 고치던 내용이 있으면 먼저 그 판을 저장해 두고, AI 결과를 다음 판으로 저장한다(이전 판은 ‹ 로 다시 열 수 있다).
  async function openChecklist(id: string) {
    if (checkOpen?.id === id) {
      setCheckOpen(null);
      return;
    }
    await run(async () => {
      const r = await api(`/projects/${id}`);
      setCheckOpen({ id, project: r.project });
    });
  }
  async function rewrite() {
    if (!draft) return;
    let generated: { draft: Draft; model: string; brandRulesChanged?: boolean } | null = null;
    setRewriteSince(Date.now());
    try {
      await run(async () => {
        generated = await api('/generate', 'POST', { draft, instructions: brandNotes });
      });
    } finally {
      setRewriteSince(null);
    }
    const g = generated as { draft: Draft; model: string; brandRulesChanged?: boolean } | null;
    if (!g) return;
    let base: Project | null = project;
    if (dirty || !project) {
      base = await save();
      if (!base) return;
    }
    await save(
      g.draft,
      v =>
        `${g.brandRulesChanged ? '제작 중 공통 규칙이 변경되었습니다. 사용한 버전을 확인하세요. ' : ''}AI 다시 쓰기 결과를 새 판 v${v}로 저장했습니다 · ${g.model}. ‹ 로 이전 판을 열고 '이전 판과 비교'로 차이를 볼 수 있어요.`,
      base
    );
  }
  async function recoverDraft(id: string, asNew: boolean) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('현재 변경은 복구함에 보관하고 선택한 초안을 열까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      const p = await recovery.load(id);
      if (p.kind === 'brief') {
        recovery.attach('brief:' + (p.clientId ?? ''));
        setDraft(null);
        setProject(null);
        setSaved('');
        setClientId(p.clientId ?? '');
        currentBriefBaseline.current = { ...blankBrief };
        setBrief(p.brief);
        setView('brief');
        setNotice('제작 자료를 복구했습니다.');
        return;
      }
      if (p.kind === 'preparation' || p.kind === 'classification')
        throw new Error('브랜드·자동 제작·분류 입력은 자동 준비 화면에서 복구해 주세요.');
      let d: Draft = { ...p.draft, workStatus: 'draft' },
        source: null | (Project & { access?: 'owner' | 'editor'; ownerEmail?: string }) = null;
      if (p.source && !asNew) {
        const original = (await api(`/projects/${p.source.projectId}`)).project as Project & {
          access?: 'owner' | 'editor';
          ownerEmail?: string;
        };
        source = original;
        if (original.version !== p.source.version)
          setNotice(
            '저장본이 다른 창에서 바뀌었습니다. 복구 내용은 보존되며 덮어쓰기는 차단됩니다. 새 사본으로 복구할 수 있습니다.'
          );
        else setNotice('초안을 복구했습니다. 확인 후 작업 저장을 눌러 주세요.');
        source = { ...source, version: p.source.version };
      } else {
        d = { ...importDraft(d), clientId: d.clientId };
        setNotice('초안을 새 사본으로 복구했습니다. 저장본과 승인 이력은 유지됩니다.');
      }
      recovery.attach(source?.id ?? d.slides[0].id);
      setProject(source);
      setDraft(d);
      setClientId(d.clientId ?? '');
      setBrief(d.brief);
      setSaved('');
      setSelected(0);
      setView('edit');
    });
  }
  return { startClient, assignClient, newWork, auth, save, openChecklist, rewrite, recoverDraft };
}
export type StudioWorkActions = ReturnType<typeof useStudioWorkActions>;
