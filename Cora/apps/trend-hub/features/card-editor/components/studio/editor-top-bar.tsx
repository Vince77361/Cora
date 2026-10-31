'use client';
import { Menu, MenuItem } from '@/components/ui/menu';
import { exportPack, exportJson } from '@/features/card-editor/services/export';
import styles from '@/features/card-editor/components/studio.module.css';
import { VersionNav } from '@/features/card-editor/components/version-nav';
import { saveStatus } from '@/features/card-editor/utils/save-status';
import { useStudio, useStudioDraft } from '@/features/card-editor/components/studio/studio-context';

export function EditorTopBar() {
  const {
    aiOff,
    templatePending,
    setClientId,
    saved,
    dirty,
    editorHistory,
    setDraft,
    setSelected,
    project,
    sharedFrom,
    audioReading,
    viewingVersion,
    setViewingVersion,
    busy,
    setNotice,
    recovery,
    undo,
    redo,
    run,
    save,
    rewrite,
  } = useStudio();
  const draft = useStudioDraft();
  return (
    <div className={styles.editorTop}>
      <div>
        <h1>{draft.brief.brand}의 콘텐츠</h1>
        {sharedFrom && (
          <p role="note" className={styles.info}>
            팀 편집자로 {sharedFrom}의 작업을 편집하고 있습니다. 저장하면 소유자의 작업에
            반영됩니다. 검토 요청·사본·삭제·게시 준비는 소유자만 할 수 있습니다.
          </p>
        )}
        <p>
          {draft.slides.length}장의 카드 ·{' '}
          <span className={dirty ? 'save-state dirty' : 'save-state'} role="status">
            {saveStatus(draft, saved, project).text}
          </span>{' '}
          · {draft.origin === 'llmgw' ? 'AI 생성 초안' : '자료 기반 구성 초안'}
        </p>
        {project && !sharedFrom && (
          <VersionNav
            projectId={project.id}
            currentVersion={project.version}
            viewing={viewingVersion}
            draft={draft}
            disabled={busy || templatePending.current}
            onOpen={(d, v) => {
              if (
                dirty &&
                !window.confirm(
                  '저장하지 않은 변경이 있습니다. 다른 판을 열까요? 지금 변경은 복구함에 남습니다.'
                )
              )
                return;
              void recovery.checkpoint().catch(() => {});
              setClientId(d.clientId ?? '');
              setDraft(d);
              setSelected(i => Math.min(i, d.slides.length - 1));
              setViewingVersion(v === project.version ? null : v);
              setNotice(
                v === project.version
                  ? `최신 판 v${v}을 열었습니다.`
                  : `v${v}을 열었습니다. 저장하면 이 내용이 새 판 v${project.version + 1}이 됩니다.`
              );
            }}
          />
        )}
      </div>
      <div className={styles.actions}>
        <button
          className={[styles.secondary, styles.iconButton].join(' ')}
          disabled={busy || !editorHistory.past.length}
          aria-label="실행 취소"
          title="실행 취소"
          onClick={undo}
        >
          ↶
        </button>
        <button
          className={[styles.secondary, styles.iconButton].join(' ')}
          disabled={busy || !editorHistory.future.length}
          aria-label="다시 실행"
          title="다시 실행"
          onClick={redo}
        >
          ↷
        </button>
        <button
          className={styles.secondary}
          disabled={busy || !!aiOff}
          title={aiOff ?? 'AI로 카드 다시 쓰기'}
          onClick={() => void rewrite()}
        >
          AI로 카드 다시 쓰기
        </button>
        <Menu align="end" label="더보기">
          <MenuItem
            disabled={busy}
            onClick={() => exportJson(draft)}
            title="JSON 백업"
            detail="project.json 으로 내려받기"
          />
        </Menu>
        <button
          className={styles.secondary}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await exportPack(draft);
              setNotice('PNG 카드·캡션·프로젝트 파일을 ZIP으로 내려받았습니다.');
            })
          }
        >
          PNG 묶음 내보내기
        </button>
        <button
          className={styles.primary}
          disabled={busy || audioReading}
          onClick={() => void save()}
        >
          {busy ? '처리 중…' : '작업 저장'}
        </button>
      </div>
    </div>
  );
}
