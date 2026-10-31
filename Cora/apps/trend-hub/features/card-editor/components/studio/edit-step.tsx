'use client';
import styles from '@/features/card-editor/components/studio.module.css';
import { GenerationProgress } from '@/components/ui/generation-progress';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';
import { EditorTopBar } from './editor-top-bar';
import { FilmstripPane } from './filmstrip-pane';
import { CanvasPane } from './canvas-pane';
import { SidePanel } from './side-panel';

export function EditStep() {
  const { rewriteSince, busy } = useStudio();
  return (
    <>
      <EditorTopBar />
      {rewriteSince && (
        <GenerationProgress
          since={rewriteSince}
          preview={undefined}
          label="AI로 카드 다시 쓰는 중 · 끝나면 새 판으로 저장돼요"
        />
      )}
      <div className={styles.workbench}>
        <fieldset disabled={busy} className={styles.editor}>
          <FilmstripPane />
          <CanvasPane />
        </fieldset>
        <SidePanel />
      </div>
    </>
  );
}
