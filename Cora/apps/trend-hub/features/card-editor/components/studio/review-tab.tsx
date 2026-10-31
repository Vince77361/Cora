'use client';
import { type WorkStatus } from '@/features/card-editor/utils/model';
import styles from '@/features/card-editor/components/studio.module.css';
import { BrandReference } from '@/features/brands';
import { HistoryPanel } from '@/features/card-editor/components/editor-history';
import { compareDrafts } from '@/features/card-editor/components/version-nav';
import { ChecklistView } from '@/features/card-editor/components/checklist-view';
import { GatedButton, firstGate } from '@/components/ui/gated-button';
import { useStudio, useStudioDraft } from '@/features/card-editor/components/studio/studio-context';
import { api, statusLabel } from '@/features/card-editor/components/studio/shared';

export function ReviewTab() {
  const {
    templatePending,
    setClientId,
    dirty,
    setDraft,
    setSelected,
    project,
    sharedFrom,
    restoredFrom,
    setRestoredFrom,
    busy,
    setNotice,
    reviewEmail,
    setReviewEmail,
    currentClient,
    run,
    save,
    copyWork,
    deleteWork,
  } = useStudio();
  const draft = useStudioDraft();
  return (
    <>
      <section className={styles.panel}>
        <h3>제작 상태와 검토 기록</h3>
        {project && <ChecklistView draft={project} version={project.version} />}
        <BrandReference
          rules={draft.brandRules}
          currentVersion={currentClient?.version}
          draft={draft}
        />
        <p className={styles.hint}>
          내 작업 정리를 위한 상태입니다. 고객 승인이나 실제 게시 완료를 뜻하지 않습니다. 검토 완료
          후 콘텐츠를 수정하고 저장하면 작성 중으로 돌아갑니다.
        </p>
        <label>
          작업 상태
          <select
            aria-label="작업 상태"
            disabled={busy}
            value={draft.workStatus ?? 'draft'}
            onChange={e => setDraft({ ...draft, workStatus: e.target.value as WorkStatus })}
          >
            {Object.entries(statusLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          검토 메모
          <textarea
            aria-label="검토 메모"
            rows={3}
            maxLength={3000}
            disabled={busy}
            value={draft.reviewNotes ?? ''}
            onChange={e => setDraft({ ...draft, reviewNotes: e.target.value })}
            placeholder="확인할 사실, 받은 수정 의견, 다음 작업에서 반영할 내용"
          />
        </label>
        <div className={styles.actions}>
          {!sharedFrom && (
            <button className={styles.secondary} disabled={busy} onClick={() => void copyWork()}>
              새 사본 만들기
            </button>
          )}
          {project && !sharedFrom && (
            <button className={styles.secondary} disabled={busy} onClick={() => void deleteWork()}>
              작업 삭제
            </button>
          )}
        </div>
      </section>
      {!sharedFrom && (
        <section className={styles.panel}>
          <h3>다른 사람에게 이 버전 검토 요청</h3>
          <p className={styles.hint}>
            저장한 카드·캡션·브랜드 원문 자료를 지정한 Cora 계정에 공유합니다. 브랜드를 지정한
            작업은 해당 브랜드의 초대를 수락한 팀원에게만 요청할 수 있습니다. 상대는 이 저장 버전만
            검토합니다. 먼저 변경을 저장하세요. 이메일은 발송하지 않습니다.
          </p>
          <label>
            검토자 이메일
            <input
              aria-label="검토자 이메일"
              type="email"
              maxLength={254}
              value={reviewEmail}
              onChange={e => setReviewEmail(e.target.value)}
            />
          </label>
          <GatedButton
            className={styles.secondary}
            busy={busy}
            gate={firstGate([
              [
                !project,
                {
                  reason: '먼저 작업을 저장해 주세요.',
                  next: { label: '작업 저장', onClick: () => void save() },
                },
              ],
              [
                dirty,
                {
                  reason: '저장하지 않은 변경이 있어요. 저장한 버전만 검토를 요청할 수 있어요.',
                  next: { label: '작업 저장', onClick: () => void save() },
                },
              ],
              [!reviewEmail.trim(), { reason: '검토자 이메일을 적어 주세요.' }],
            ])}
            onClick={() =>
              void run(async () => {
                await api('/reviews', 'POST', {
                  action: 'request',
                  projectId: project!.id,
                  version: project!.version,
                  email: reviewEmail,
                });
                setNotice(
                  `저장본 v${project!.version} 검토를 요청했습니다. 검토함에서 결과를 확인하세요.`
                );
              })
            }
          >
            저장한 버전 검토 요청
          </GatedButton>
        </section>
      )}
      {project && !sharedFrom && (
        <section className={styles.panel}>
          <h3>버전 이력</h3>
          <HistoryPanel
            projectId={project.id}
            currentVersion={project.version}
            onRestore={d => {
              if (templatePending.current) return;
              setClientId(d.clientId ?? '');
              setDraft(d);
              setSelected(i => Math.min(i, d.slides.length - 1));
              setRestoredFrom(draft);
              setNotice(
                '이전 버전으로 되돌렸습니다. 아래에서 차이를 확인하고, 저장하면 새 버전이 됩니다.'
              );
            }}
          />
          {restoredFrom && draft && (
            <div className="restore-compare">
              <b>되돌리기 전과 비교</b>
              <ul>
                {compareDrafts(restoredFrom, draft)
                  .filter(r => r.changed)
                  .map(r => (
                    <li key={r.index}>
                      {r.index < 0 ? '캡션' : `${r.index + 1}번 카드`}:{' '}
                      {r.index < 0
                        ? '바뀜'
                        : `${r.prev ? r.prev.headline : '(없음)'} → ${r.cur ? r.cur.headline : '(없음)'}`}
                    </li>
                  ))}
              </ul>
              <button type="button" onClick={() => setRestoredFrom(null)}>
                비교 닫기
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
