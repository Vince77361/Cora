'use client';
import { BrandFileLibrary } from '@/features/brands';
import { BrandSavedImages } from '@/features/brands';
import { BrandSavedMaterials } from '@/features/brands';
import { ChecklistView } from '@/features/card-editor/components/checklist-view';
import { VideoLibraryRow } from '@/features/video';
import { libraryItems, LIBRARY_KINDS } from '@/features/card-editor/utils/library-items';
import { contentChoices } from '@/lib/navigation/navigation-model';
import { useStudio, useStudioUser } from '@/features/card-editor/components/studio/studio-context';
import { statusLabel } from '@/features/card-editor/components/studio/shared';
import { Select } from '@/components/ui/select';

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
    navigate,
    newWork,
    openChecklist,
    open,
    restore,
    removeResult,
  } = useStudio();
  const user = useStudioUser();
  const visible = libraryItems(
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
  );
  return (
    <div className="lib">
      <header className="lib-head">
        <div>
          <h1>결과</h1>
          <p>만든 영상과 카드뉴스를 한곳에서 다시 열고 이어서 만드세요.</p>
        </div>
        <div className="lib-actions">
          <a
            className="studio-secondary"
            href={
              contentChoices(
                clientFilter && clientFilter !== 'unassigned' ? clientFilter : undefined
              )[1].href
            }
          >
            새 영상
          </a>
          <button className="studio-primary" disabled={busy} onClick={newWork}>
            ＋ 새 콘텐츠
          </button>
        </div>
      </header>
      <div className="lib-tools">
        <div className="lib-kinds" role="tablist" aria-label="결과 종류">
          {LIBRARY_KINDS.map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={libraryKind === k}
              onClick={() => setLibraryKind(k)}
            >
              {l}
              {k === 'video'
                ? ` ${libraryVideos.length}`
                : k === 'card'
                  ? ` ${projects.length}`
                  : ''}
            </button>
          ))}
        </div>
        <label className="lib-filter">
          <span className="sr-only">브랜드 필터</span>
          <Select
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
          </Select>
        </label>
        <label className="lib-filter">
          <span className="sr-only">상태 필터</span>
          <Select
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
          </Select>
        </label>
        <details className="lib-backup">
          <summary>백업 불러오기</summary>
          <div className="lib-backup-menu">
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
            <p className="studio-hint">
              이전에 내려받은 project.json을 새 작업으로 엽니다. 기존 작업을 덮어쓰지 않습니다.
            </p>
          </div>
        </details>
      </div>
      {user &&
        (clientFilter && clientFilter !== 'unassigned' ? (
          <details className="studio-fold">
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
          <p className="lib-hint">
            보관 영상·SVG·PNG 파일을 함께 찾으려면 브랜드 필터에서 브랜드를 선택해 주세요.
          </p>
        ))}
      {projects.length === 0 && libraryVideos.length === 0 ? (
        <div className="studio-empty">
          <span>▤</span>
          <h2>첫 번째 이야기를 기다리고 있어요.</h2>
          <p>콘텐츠를 만들고 저장하면 이곳에 모입니다.</p>
          <button className="studio-secondary" onClick={() => navigate(draft ? 'edit' : 'brief')}>
            카드뉴스 만들기
          </button>
        </div>
      ) : (
        <div className="lib-grid">
          {visible.map(it =>
            it.kind === 'video' ? (
              <VideoLibraryRow
                key={'v:' + it.id}
                v={it}
                disabled={busy}
                onDelete={() => void removeResult({ kind: 'video', id: it.id, title: it.title })}
                clientName={clients.find(c => c.id === it.clientId)?.name ?? '브랜드 미지정'}
              />
            ) : (
              (p =>
                p && (
                  <article key={p.id} className="rt">
                    <button
                      disabled={busy}
                      className="rt-open"
                      aria-label={`${p.title} 열기`}
                      onClick={() => void open(p.id)}
                    >
                      <span className="rt-cover">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/cora/projects/${p.id}?thumb=1&v=${p.version}`}
                          alt=""
                          loading="lazy"
                          onError={e => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                        <span className="rt-kind">카드뉴스 · {p.count}장</span>
                      </span>
                      <span className="rt-title">{p.title}</span>
                      <span className="rt-meta">
                        <span className="rt-status" data-status={p.workStatus ?? 'draft'}>
                          {statusLabel[p.workStatus ?? 'draft']}
                        </span>
                        {p.ownerEmail ? `팀 · ${p.ownerEmail} · ` : ''}
                        {p.brand} · {new Date(p.updatedAt).toLocaleString('ko-KR')}
                      </span>
                    </button>
                    <div className="rt-foot">
                      <span className="rt-version">저장본 v{p.version}</span>
                      {/* D87 */}
                      <button
                        type="button"
                        className="rt-link"
                        aria-label={`${p.title} 점검표 보기`}
                        onClick={() => void openChecklist(p.id)}
                      >
                        점검표 보기
                      </button>
                      <button
                        type="button"
                        className="rt-link rt-delete"
                        aria-label={`${p.title} 삭제`}
                        disabled={busy}
                        onClick={() =>
                          void removeResult({
                            kind: 'card',
                            id: p.id,
                            title: p.title,
                            version: p.version,
                          })
                        }
                      >
                        삭제
                      </button>
                    </div>
                    {checkOpen?.id === p.id && (
                      <ChecklistView
                        draft={checkOpen.project}
                        version={checkOpen.project.version}
                      />
                    )}
                  </article>
                ))(projects.find(x => x.id === it.id))
            )
          )}
        </div>
      )}
    </div>
  );
}
