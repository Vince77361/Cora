'use client';
import { sampleBrief } from '@/features/card-editor/utils/model';
import styles from '@/features/card-editor/components/studio.module.css';
import type { AccessibleClient } from '@/features/brands/server';
import { clientKeys } from '@/features/brands';
import { ClientDesk } from '@/features/brands';
import { useStudio, useStudioUser } from '@/features/card-editor/components/studio/studio-context';

export function ClientsView() {
  const {
    qc,
    clients,
    setClientId,
    dirty,
    setDraft,
    setSaved,
    setView,
    setBrief,
    setProject,
    startClient,
  } = useStudio();
  const user = useStudioUser();
  return (
    <>
      <ClientDesk
        clients={clients}
        onSaved={c =>
          qc.setQueryData<{ workspaceId: string; clients: AccessibleClient[] }>(
            clientKeys.list(user?.id ?? ''),
            old =>
              old && {
                ...old,
                clients: [{ ...c, access: 'owner' }, ...old.clients.filter(x => x.id !== c.id)],
              }
          )
        }
        onCreate={startClient}
      />
      <div className={styles.actions}>
        {!clients.length && (
          <button
            onClick={() => {
              if (dirty && !window.confirm('저장하지 않은 변경을 두고 예시를 열까요?')) return;
              setClientId('');
              setDraft(null);
              setProject(null);
              setSaved('');
              setBrief({ ...sampleBrief });
              setView('brief');
            }}
          >
            ✦ 예시 자료로 먼저 해보기
          </button>
        )}
      </div>
    </>
  );
}
