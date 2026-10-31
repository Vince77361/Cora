'use client';
import styles from '@/features/card-editor/components/studio.module.css';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';

export function SubNav() {
  const { draft, view, navigate } = useStudio();
  return (
    <div className={styles.subnav}>
      <button
        aria-current={['edit', 'brief'].includes(view) ? 'page' : undefined}
        onClick={() => navigate(draft ? 'edit' : 'brief')}
      >
        카드·캡션 제작
      </button>
      <button
        aria-current={view === 'assets' ? 'page' : undefined}
        onClick={() => navigate('assets')}
      >
        템플릿·로고
      </button>
      <button
        aria-current={view === 'library' ? 'page' : undefined}
        onClick={() => navigate('library')}
      >
        저장한 콘텐츠
      </button>
    </div>
  );
}
