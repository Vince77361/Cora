'use client';
import { BrandFileLibrary } from '@/features/brands';
import { BrandSavedImages } from '@/features/brands';
import { BrandSavedMaterials } from '@/features/brands';
import styles from '@/features/card-editor/components/studio.module.css';
import { ChecklistView } from '@/features/card-editor/components/checklist-view';
import { VideoLibraryRow } from '@/features/video';
import { libraryItems, LIBRARY_KINDS } from '@/features/card-editor/utils/library-items';
import { contentChoices } from '@/lib/navigation/navigation-model';
import { clientLink } from '@/lib/navigation/client-choice';
import { useStudio, useStudioUser } from '@/features/card-editor/components/studio/studio-context';
import { statusLabel, Arrow } from '@/features/card-editor/components/studio/shared';

export function LibraryView() {
  const {
    clients,
    projects,
    clientFilter,
    setClientFilter,
    draft,
    dirty,
    libraryVideos,
    libraryKind,
    setLibraryKind,
    checkOpen,
    busy,
    statusFilter,
    setStatusFilter,
    briefDirty,
    navigationClientId,
    navigate,
    newWork,
    openChecklist,
    open,
    restore,
  } = useStudio();
  const user = useStudioUser();
  return (
    <>
      <div className={styles.libraryHeading}>
        <div className={styles.pageHeading}>
          <h1>결과</h1>
          <p>만든 영상과 카드뉴스를 한곳에서 다시 열고 이어서 만드세요.</p>
        </div>
        <div className="library-actions">
          <a
            className={styles.secondary}
            href={clientLink('/results/autopost', navigationClientId)}
          >
            자동 게시
          </a>
          <a
            className={styles.secondary}
            href={clientLink('/results/tracking', navigationClientId)}
          >
            성과 추적
          </a>
          <a
            className={styles.secondary}
            href={
              contentChoices(
                clientFilter && clientFilter !== 'unassigned' ? clientFilter : undefined
              )[1].href
            }
          >
            ▶ 새 영상
          </a>
          <button className={styles.primary} disabled={busy} onClick={newWork}>
            ＋ 새 콘텐츠
          </button>
        </div>
      </div>
      <section className={[styles.panel, styles.filterBar].join(' ')}>
        <label>
          브랜드 필터
          <select
            aria-label="브랜드 필터"
            value={clientFilter}
            onChange={e => setClientFilter(e.target.value)}
          >
            <option value="">모든 브랜드</option>
            <option value="unassigned">브랜드 미지정</option>
            {clients.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          상태 필터
          <select
            aria-label="상태 필터"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
          >
            <option value="">모든 상태</option>
            {Object.entries(statusLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <details className={styles.inlineFold}>
          <summary>백업 불러오기</summary>
          <label>
            JSON 백업 불러오기
            <input
              aria-label="JSON 백업 불러오기"
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={e => {
                void restore(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <p className={styles.hint}>
            이전에 내려받은 project.json을 새 작업으로 엽니다. 기존 작업을 덮어쓰지 않습니다.
          </p>
        </details>
      </section>
      {user &&
        (clientFilter && clientFilter !== 'unassigned' ? (
          <details className={styles.fold}>
            <summary>보관 파일·사진·자료</summary>
            <BrandFileLibrary
              owner={clients.find(c => c.id === clientFilter)?.access === 'owner'}
              key={`brand-files:${user.id}:${clientFilter}`}
              scope={{ actorId: user.id, clientId: clientFilter }}
              blocked={busy || dirty || briefDirty}
              titles={Object.fromEntries(
                projects.filter(p => p.clientId === clientFilter).map(p => [p.id, p.title])
              )}
            />
            <BrandSavedImages
              key={`brand-images:${user.id}:${clientFilter}`}
              scope={{ actorId: user.id, clientId: clientFilter }}
              blocked={busy || dirty || briefDirty}
            />
            <BrandSavedMaterials
              key={`brand-materials:${user.id}:${clientFilter}`}
              scope={{ actorId: user.id, clientId: clientFilter }}
              blocked={busy || dirty || briefDirty}
            />
          </details>
        ) : (
          <p className={styles.hint}>
            보관 영상·SVG·PNG 파일을 함께 찾으려면 브랜드 필터에서 브랜드를 선택해 주세요.
          </p>
        ))}
      <div className="library-kinds" role="tablist" aria-label="결과 종류">
        {LIBRARY_KINDS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={libraryKind === k}
            className={libraryKind === k ? 'active' : ''}
            onClick={() => setLibraryKind(k)}
          >
            {l}
            {k === 'video' ? ` ${libraryVideos.length}` : k === 'card' ? ` ${projects.length}` : ''}
          </button>
        ))}
      </div>
      {projects.length === 0 && libraryVideos.length === 0 ? (
        <div className={styles.empty}>
          <span>▤</span>
          <h2>첫 번째 이야기를 기다리고 있어요.</h2>
          <p>콘텐츠를 만들고 저장하면 이곳에 모입니다.</p>
          <button className={styles.secondary} onClick={() => navigate(draft ? 'edit' : 'brief')}>
            카드뉴스 만들기
          </button>
        </div>
      ) : (
        <div className={[styles.projectList, 'library-grid'].join(' ')}>
          {libraryItems(
            projects.filter(
              p =>
                (!clientFilter ||
                  (clientFilter === 'unassigned' ? !p.clientId : p.clientId === clientFilter)) &&
                (!statusFilter || (p.workStatus ?? 'draft') === statusFilter)
            ),
            statusFilter
              ? []
              : libraryVideos.filter(
                  v =>
                    !clientFilter ||
                    (clientFilter === 'unassigned' ? !v.clientId : v.clientId === clientFilter)
                ),
            { kind: libraryKind, client: '', status: '' }
          ).map(it =>
            it.kind === 'video' ? (
              <VideoLibraryRow
                key={'v:' + it.id}
                v={it}
                clientName={clients.find(c => c.id === it.clientId)?.name ?? '브랜드 미지정'}
                classes={{
                  row: styles.projectRow,
                  icon: styles.fileIcon,
                  badge: styles.draftBadge,
                  text: styles.textButton,
                }}
              />
            ) : (
              (p =>
                p && (
                  <div key={p.id} className="library-row">
                    <button
                      disabled={busy}
                      className={styles.projectRow}
                      onClick={() => void open(p.id)}
                    >
                      <span className={[styles.fileIcon, 'library-thumb'].join(' ')}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/cora/projects/${p.id}?thumb=1&v=${p.version}`}
                          alt=""
                          loading="lazy"
                          onError={e => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                        ▤
                      </span>
                      <span>
                        <b>{p.title}</b>
                        <small>
                          {p.ownerEmail ? `팀 · ${p.ownerEmail} · ` : ''}
                          {p.brand} · {statusLabel[p.workStatus ?? 'draft']} · {p.count}장 ·{' '}
                          {new Date(p.updatedAt).toLocaleString('ko-KR')}
                        </small>
                      </span>
                      <span className={styles.draftBadge}>저장본 v{p.version}</span>
                      <Arrow />
                    </button>
                    {/* D87 */}
                    <button
                      type="button"
                      className={styles.textButton}
                      aria-label={`${p.title} 점검표 보기`}
                      onClick={() => void openChecklist(p.id)}
                    >
                      점검표 보기
                    </button>
                    {checkOpen?.id === p.id && (
                      <ChecklistView
                        draft={checkOpen.project}
                        version={checkOpen.project.version}
                      />
                    )}
                  </div>
                ))(projects.find(x => x.id === it.id))
            )
          )}
        </div>
      )}
    </>
  );
}
