import { copyDraftForRatio, type CardRatio } from '@/features/card-editor/utils/ratio-copy';
import { studioDraft as draftOnly } from '@/features/card-editor/utils/studio-draft';
import { blankBrief, type BrandProfile, importDraft } from '@/features/card-editor/utils/model';
import { brandProfileKeys } from '@/features/card-editor/hooks/use-brand-profiles';
import { projectKeys } from '@/features/card-editor/hooks/use-projects';
import { videoLibraryKeys } from '@/features/card-editor/hooks/use-video-library';
import { notify } from '@/lib/notify';
import { api } from '@/features/card-editor/components/studio/shared';
import type { StudioState } from './use-studio-state';
import type { StudioEditActions } from './use-studio-edit-actions';
import type { StudioWorkActions } from './use-studio-work-actions';

export function useStudioLibraryActions(c: StudioState & StudioEditActions & StudioWorkActions) {
  const {
    qc,
    user,
    logoutMutation,
    setClientId,
    draft,
    dirty,
    setDraft,
    setSaved,
    setSelected,
    setView,
    brief,
    setBrief,
    project,
    setProject,
    audioReading,
    busy,
    setNotice,
    brandNotes,
    setBrandNotes,
    setBrandFilter,
    setStatusFilter,
    setReviewEmail,
    currentBriefBaseline,
    currentDraft,
    ratioCopyPending,
    ratioCopyScope,
    studioLive,
    briefDirty,
    recovery,
    entryActor,
    leaveTemplates,
    leaveShorts,
    run,
    patchSlide,
  } = c;

  async function logout() {
    if (!leaveTemplates() || !leaveShorts()) return;
    if ((dirty || briefDirty) && !window.confirm('미저장 변경을 복구함에 보관하고 로그아웃할까요?'))
      return;
    await run(async () => {
      await recovery.checkpoint();
      await logoutMutation.mutateAsync();
      setDraft(null);
      setProject(null);
      setSaved('');
      setBrief({ ...blankBrief });
      currentBriefBaseline.current = { ...blankBrief };
      setView('clients');
      setSelected(0);
      setBrandNotes('');
      setBrandFilter('');
      setStatusFilter('');
      setReviewEmail('');
    });
  }
  async function open(id: string) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('저장하지 않은 변경이 있습니다. 저장된 작업을 열까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      const p = (await api(`/projects/${id}`)).project;
      const d = draftOnly(p);
      setProject(p);
      setClientId(d.clientId ?? '');
      setDraft(d);
      setBrief(d.brief);
      setSaved(JSON.stringify(d));
      setSelected(0);
      setView('edit');
    });
  }
  async function restore(file?: File) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (!file) return;
    if ((dirty || briefDirty) && !window.confirm('저장하지 않은 변경이 있습니다. 백업을 열까요?'))
      return;
    await run(async () => {
      await recovery.checkpoint();
      if (file.size > 3_000_000) throw new Error('3MB 이하의 Cora JSON 파일을 선택해 주세요.');
      const d = importDraft(JSON.parse(await file.text()));
      setClientId('');
      setDraft(d);
      setProject(null);
      setSaved('');
      setBrief(d.brief);
      setSelected(0);
      setView('edit');
      setNotice('백업을 새 작업으로 열었습니다. 저장해야 보관함에 남습니다.');
    });
  }
  async function copyWork() {
    if (!draft) return;
    await run(async () => {
      await recovery.checkpoint();
      const d = { ...importDraft(draft), clientId: draft.clientId };
      setDraft(d);
      setProject(null);
      setSaved('');
      setSelected(0);
      setNotice('새 사본입니다. 원래 저장본은 유지됩니다.');
    });
  }
  async function copyRatio(target: CardRatio) {
    if (!draft || busy || audioReading || ratioCopyPending.current) return;
    const submitted = draft,
      expectedActor = user?.id,
      expectedScope = ratioCopyScope.current;
    const current = () =>
      studioLive.current &&
      currentDraft.current === submitted &&
      ratioCopyScope.current === expectedScope &&
      entryActor.current === expectedActor;
    ratioCopyPending.current = true;
    try {
      await run(async () => {
        try {
          const d = copyDraftForRatio(submitted, target);
          await recovery.checkpoint();
          if (!current()) return;
          const session = await api('/session');
          if (!current()) return;
          if (session.user?.id !== expectedActor)
            throw new Error('로그인이 바뀌었습니다. 현재 계정에서 다시 열어 주세요.');
          setDraft(d);
          setProject(null);
          setSaved('');
          setSelected(0);
          setNotice(
            `${target} 저장 전 사본입니다. 원래 저장본은 유지됩니다. 확인 후 작업 저장을 눌러 주세요.`
          );
        } catch (e) {
          if (current()) throw e;
        }
      });
    } finally {
      ratioCopyPending.current = false;
    }
  }
  async function deleteWork() {
    if (
      !project ||
      !window.confirm('이 작업과 저장 이력을 삭제할까요? 필요한 파일은 먼저 백업해 주세요.')
    )
      return;
    await run(async () => {
      await api(`/projects/${project.id}`, 'DELETE', { version: project.version });
      setDraft(null);
      setProject(null);
      setSaved('');
      setClientId('');
      setBrief({ ...blankBrief });
      currentBriefBaseline.current = { ...blankBrief };
      await qc.invalidateQueries({ queryKey: projectKeys.all(user?.id ?? '') });
      setView('library');
      setNotice('작업을 삭제했습니다.');
    });
  }
  async function saveBrand() {
    await run(async () => {
      const r = await api('/brands', 'POST', {
        name: brief.brand,
        audience: brief.audience,
        goal: brief.goal,
        accent: brief.accent,
        notes: brandNotes,
      });
      qc.setQueryData<{ brands: BrandProfile[] }>(brandProfileKeys.all(user?.id ?? ''), old => ({
        brands: [r.brand, ...(old?.brands ?? [])],
      }));
      setNotice('브랜드 설정을 보관했습니다. 다음 콘텐츠에 다시 적용할 수 있어요.');
    });
  }
  async function photo(file?: File) {
    if (!file || !draft) return;
    await run(async () => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8_000_000)
        throw new Error('8MB 이하의 JPG·PNG·WebP 사진을 선택해 주세요.');
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const ratio = Math.min(1, 1000 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#f7f5ef';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let image = canvas.toDataURL('image/jpeg', 0.8);
        if (image.length > 400000) image = canvas.toDataURL('image/jpeg', 0.5);
        if (image.length > 400000)
          throw new Error('사진 용량이 큽니다. 더 작은 사진을 골라 주세요.');
        patchSlide({ image });
      } finally {
        URL.revokeObjectURL(url);
      }
    });
  }
  /** 결과 화면에서 바로 지우기(11/2): 카드뉴스·영상 모두 확인을 한 번 받고, 결과에서 바로 빠진다(30일 뒤 완전히 삭제). */
  async function removeResult(item: {
    kind: 'card' | 'video';
    id: string;
    title: string;
    version?: number;
  }) {
    if (
      !window.confirm(
        `'${item.title}'을(를) 지울까요?\n결과에서 바로 사라지고, 30일 뒤 완전히 지워져요.`
      )
    )
      return;
    await run(async () => {
      if (item.kind === 'card')
        await api(`/projects/${item.id}`, 'DELETE', { version: item.version });
      else await api('/video-editor', 'POST', { action: 'delete', id: item.id });
      if (item.kind === 'card' && project?.id === item.id) {
        setDraft(null);
        setProject(null);
        setSaved('');
      }
      await qc.invalidateQueries({
        queryKey:
          item.kind === 'card'
            ? projectKeys.all(user?.id ?? '')
            : videoLibraryKeys.all(user?.id ?? ''),
      });
      notify.success(`'${item.title}'을(를) 지웠어요.`);
    });
  }
  return {
    logout,
    open,
    restore,
    copyWork,
    copyRatio,
    deleteWork,
    removeResult,
    saveBrand,
    photo,
  };
}
export type StudioLibraryActions = ReturnType<typeof useStudioLibraryActions>;
