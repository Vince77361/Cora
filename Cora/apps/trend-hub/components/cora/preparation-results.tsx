'use client';
import { Menu, MenuItem } from './menu';
import { useEffect, useRef, useState } from 'react';
import type { ResultLibrary as Results } from '@/lib/cora/result-library';
import { ResultOrganizationEditor } from './result-organization-editor';
import type { ResultOrganization } from '@/lib/cora/result-organization';
import { SavedContentExport } from './saved-content-export';
import { PreparationPreview } from './preparation-preview';
import { useDraftRecovery, RecoveryPanel } from './draft-recovery';
import {
  classificationBackup,
  parseClassificationBackup,
  saveClassification,
} from '@/lib/cora/classification-backup';
import type { ClassificationRecovery } from '@/lib/cora/recovery-model';
type Item = Results['items'][number];
const labels: Record<string, string> = {
  pending: '새 후보',
  selected: '선택',
  held: '보류',
  excluded: '제외',
  archived: '보관 완료',
};
const shortDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('ko-KR', {
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
};
export function PreparationResults({
  actorId,
  clientId,
  brandName,
  busy,
  dirty,
  selected,
  refreshKey,
  onChoose,
  onDecide,
  onClassify,
  onEditingChange,
}: {
  actorId: string;
  clientId: string;
  brandName: string;
  busy: boolean;
  dirty: boolean;
  selected: string;
  refreshKey: string;
  onChoose: (item: Item) => void;
  onDecide: (item: Item, status: string) => void;
  onClassify: (item: Item, organization: ResultOrganization) => Promise<void>;
  onEditingChange: (open: boolean) => void;
}) {
  const [backupText, setBackupText] = useState('');
  const [organizing, setOrganizing] = useState<Item | null>(null),
    [folder, setFolder] = useState(''),
    [tag, setTag] = useState(''),
    [filterFolder, setFilterFolder] = useState<string | undefined>(undefined),
    [filterTag, setFilterTag] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<ClassificationRecovery | null>(null),
    [currentVersion, setCurrentVersion] = useState(0),
    [restored, setRestored] = useState(false),
    [restoring, setRestoring] = useState(false),
    [saving, setSaving] = useState(false);
  const lifetime = useRef(0);
  useEffect(
    () => () => {
      lifetime.current++;
    },
    []
  );
  const draftDirty =
    !!draft &&
    !!organizing &&
    (restored ||
      draft.folder !== organizing.organization.folder ||
      draft.tagsText !== organizing.organization.tags.join('\n'));
  const recovery = useDraftRecovery(
    actorId,
    draft,
    'classification:' + clientId + ':' + (organizing?.id ?? ''),
    draftDirty,
    !draftDirty
  );
  function close() {
    setOrganizing(null);
    setDraft(null);
    setRestored(false);
  }
  function open(item: Item) {
    setCurrentVersion(item.version);
    setOrganizing(item);
    setRestored(false);
    setDraft({
      kind: 'classification',
      clientId,
      itemId: item.id,
      version: item.version,
      title: item.title,
      brand: brandName,
      folder: item.organization.folder,
      tagsText: item.organization.tags.join('\n'),
    });
  }
  async function restore(id: string) {
    if (busy || dirty || organizing || restoring) return;
    const life = lifetime.current;
    setRestoring(true);
    setError('');
    try {
      const p = await recovery.load(id);
      if (p.kind !== 'classification' || p.clientId !== clientId)
        throw new Error('현재 브랜드의 분류 초안이 아닙니다.');
      await applyClassification(p, life);
      recovery.attach('classification:' + clientId + ':' + p.itemId);
    } catch (e) {
      if (life === lifetime.current)
        setError(e instanceof Error ? e.message : '분류 초안을 복구하지 못했습니다.');
    } finally {
      if (life === lifetime.current) setRestoring(false);
    }
  }
  async function applyClassification(p: ClassificationRecovery, life: number) {
    const r = await fetch(
        '/api/cora/preparation?' + new URLSearchParams({ actorId, clientId, itemId: p.itemId }),
        { cache: 'no-store' }
      ),
      v = await r.json();
    if (!r.ok) throw new Error(v.error ?? '후보를 읽지 못했습니다.');
    const item = v.items.find((i: Item) => i.id === p.itemId) as Item | undefined;
    if (!item) throw new Error('후보를 찾을 수 없습니다.');
    if (life !== lifetime.current) return;
    setCurrentVersion(item.version);
    setOrganizing({ ...item, version: p.version, run: null });
    setDraft(p);
    setRestored(true);
  }
  async function importBackup(read: () => Promise<string>) {
    if (busy || dirty || organizing || restoring) return;
    const life = lifetime.current;
    setRestoring(true);
    setError('');
    try {
      const p = parseClassificationBackup(await read(), actorId, clientId);
      if (life !== lifetime.current) return;
      await applyClassification(p, life);
      if (life === lifetime.current) setBackupText('');
    } catch (e) {
      if (life === lifetime.current)
        setError(e instanceof Error ? e.message : '분류 백업을 불러오지 못했습니다.');
    } finally {
      if (life === lifetime.current) setRestoring(false);
    }
  }
  function exportBackup() {
    if (!draft) return;
    const url = URL.createObjectURL(
        new Blob([classificationBackup(actorId, draft)], { type: 'application/json' })
      ),
      a = document.createElement('a');
    a.href = url;
    a.download = 'cora-classification-' + draft.itemId + '.json';
    a.click();
    URL.revokeObjectURL(url);
  }
  useEffect(() => {
    onEditingChange(!!organizing || restoring);
  }, [!!organizing, restoring, onEditingChange]);
  useEffect(() => () => onEditingChange(false), [onEditingChange]);
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [status, setStatus] = useState('pending'),
    [availability, setAvailability] = useState('all'),
    [data, setData] = useState<Results | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const seq = useRef(0);
  const params = (before?: string) =>
    new URLSearchParams({
      actorId,
      clientId,
      q: search,
      status,
      availability,
      ...(filterFolder !== undefined ? { folder: filterFolder } : {}),
      ...(filterTag !== undefined ? { tag: filterTag } : {}),
      ...(before ? { before } : {}),
    });
  async function read(before?: string) {
    const turn = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/cora/results?' + params(before), { cache: 'no-store' }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '결과를 읽지 못했습니다.');
      if (turn === seq.current)
        setData(old => (before ? { ...v, items: [...(old?.items ?? []), ...v.items] } : v));
    } catch (e) {
      if (turn === seq.current)
        setError(e instanceof Error ? e.message : '결과를 읽지 못했습니다.');
    } finally {
      if (turn === seq.current) setLoading(false);
    }
  }
  useEffect(() => {
    setData(null);
    void read();
    return () => {
      seq.current++;
    };
  }, [actorId, clientId, search, status, availability, filterFolder, filterTag, refreshKey]);
  const matching = data?.counts.reduce((sum, c) => sum + c.count, 0) ?? 0;
  return (
    <section aria-label="콘텐츠 결과함">
      <div className="results-head">
        <h2>만든 초안</h2>
        <div className="results-head-actions">
          <button disabled={loading || !!organizing} onClick={() => void read()}>
            새로고침
          </button>
          <Menu align="end" label="더보기">
            <a href={'/api/cora/results?' + params() + '&download=1'}>
              <span>현재 검색 첫 페이지 JSON 내보내기</span>
            </a>
            <a href={'/workspace?' + new URLSearchParams({ clientId, tab: 'executions' })}>
              <span>실행 기록·실패 상태 확인</span>
            </a>
          </Menu>
        </div>
      </div>
      <form
        className="mb-3 flex flex-wrap items-end gap-3"
        onSubmit={e => {
          e.preventDefault();
          if (organizing) return;
          setFilterFolder(folder === '' ? undefined : folder.trim());
          setFilterTag(tag.trim() || undefined);
          if (query.trim() === search) void read();
          else setSearch(query.trim());
        }}
      >
        <label className="results-search">
          <input
            aria-label="결과함 검색어"
            placeholder="제목·카드·캡션·추천 이유 검색"
            maxLength={160}
            disabled={!!organizing}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
        <button disabled={loading || !!organizing}>검색</button>
        <label>
          <select
            aria-label="후보 필터"
            value={status}
            disabled={loading || !!organizing}
            onChange={e => setStatus(e.target.value)}
          >
            <option value="all">전체 후보</option>
            {Object.entries(labels).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <details
          open={availability !== 'all' || filterFolder !== undefined || filterTag !== undefined}
        >
          <summary>폴더·태그·접근 필터</summary>
          <label className="grid gap-1">
            콘텐츠 접근
            <select
              aria-label="콘텐츠 접근 필터"
              value={availability}
              disabled={loading || !!organizing}
              onChange={e => setAvailability(e.target.value)}
            >
              <option value="all">전체</option>
              <option value="available">열 수 있는 콘텐츠</option>
              <option value="unavailable">삭제·이동 등으로 열 수 없음</option>
            </select>
          </label>
          <label className="grid gap-1">
            폴더 이름으로 찾기
            <input
              aria-label="결과 폴더 필터"
              maxLength={80}
              value={folder}
              disabled={!!organizing}
              onChange={e => setFolder(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            태그로 찾기
            <input
              aria-label="결과 태그 필터"
              maxLength={32}
              value={tag}
              disabled={!!organizing}
              onChange={e => setTag(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={loading || !!organizing}
            onClick={() => {
              setFolder('');
              setFilterFolder('');
            }}
          >
            미분류만
          </button>
          <button
            type="button"
            disabled={loading || !!organizing}
            onClick={() => {
              setFolder('');
              setTag('');
              setFilterFolder(undefined);
              setFilterTag(undefined);
            }}
          >
            분류 필터 해제
          </button>
        </details>
      </form>
      {data && (
        <p className="results-counts">
          {matching}개 일치<span aria-hidden="true"> · </span>
          {Object.entries(labels).map(([id, label]) => (
            <span key={id} className="results-count">
              {label} {data.counts.find(c => c.status === id)?.count ?? 0}
            </span>
          ))}
        </p>
      )}
      <details className="results-help">
        <summary>결과함 안내</summary>
        {data?.notice && <p>{data.notice}</p>}
        <p>검색·접근·분류 조건 일치 수는 상태 필터 전 집계입니다.</p>
        <p>
          선택·보류·제외는 후보 정리입니다. 고객 승인·게시 성공을 뜻하지 않습니다. 제외·보관 완료는
          재고에서 빠집니다. 저장된 현재 콘텐츠로 열고 사실과 브랜드 적합성을 확인하세요.
        </p>
      </details>
      <div className="results-tools" aria-label="분류 백업·복원 도구">
        <details open={!!recovery.problem}>
          <summary>분류 백업·복원</summary>
          <div aria-label="분류 초안 복구함">
            <RecoveryPanel
              recovery={{
                ...recovery,
                drafts: recovery.drafts.filter(d => d.clientId === clientId),
              }}
              busy={busy || dirty || !!organizing || restoring || saving}
              kinds={['classification']}
              onRestore={id => void restore(id)}
            />
          </div>
          <label className="mb-4 grid gap-1 text-sm">
            분류 초안 JSON 불러오기
            <input
              aria-label="분류 초안 JSON 불러오기"
              type="file"
              accept=".json,application/json"
              disabled={busy || dirty || !!organizing || restoring || saving}
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file)
                  void importBackup(async () => {
                    if (file.size > 16000)
                      throw new Error('분류 백업 파일은 16KB 이하만 불러올 수 있습니다.');
                    return file.text();
                  });
              }}
            />
            <span>
              현재 사용자·브랜드의 분류 입력만 열며 후보를 다시 확인합니다. 정식 저장·승인·게시하지
              않습니다. 내려받은 파일에는 브랜드와 입력이 포함되므로 직접 보관해 주세요.
            </span>
          </label>
          <details className="mb-4">
            <summary>파일 선택이 어려우면 JSON 붙여넣기로 복원</summary>
            <label className="my-2 grid gap-1">
              분류 백업 JSON
              <textarea
                aria-label="분류 백업 JSON"
                maxLength={16000}
                disabled={busy || dirty || !!organizing || restoring || saving}
                value={backupText}
                onChange={e => setBackupText(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={busy || dirty || !!organizing || restoring || saving || !backupText.trim()}
              onClick={() => void importBackup(async () => backupText)}
            >
              붙여넣은 분류 백업 열기
            </button>
          </details>
        </details>
      </div>
      {restoring && <p role="status">분류 초안과 현재 후보 확인 중…</p>}
      {organizing && draft && (
        <ResultOrganizationEditor
          key={organizing.id}
          title={organizing.title}
          version={organizing.version}
          currentVersion={currentVersion}
          organization={organizing.organization}
          folder={draft.folder}
          tags={draft.tagsText}
          onChange={(folder, tagsText) => setDraft({ ...draft, folder, tagsText })}
          recoveryStatus={recovery.status}
          recoveryProblem={recovery.problem}
          onCheckpoint={recovery.checkpoint}
          onBackup={exportBackup}
          onCancel={close}
          onSave={async (value, withoutRecovery) => {
            setSaving(true);
            try {
              await saveClassification(
                recovery.checkpoint,
                () => onClassify(organizing, value),
                async () => {
                  if (draftDirty) await recovery.saved(JSON.stringify(draft));
                  await read();
                },
                withoutRecovery
              );
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">결과함 확인 중…</p>}
      {!!data?.items.length && (
        <h3 className="results-heading">
          후보 {data.items.length}개 <span>이 페이지</span>
        </h3>
      )}
      <div className="grid gap-4 sm:grid-cols-2 results-grid">
        {data?.items.map(item => (
          <article
            key={item.id}
            className={
              'rounded-xl border p-4 ' +
              (selected === item.id ? 'border-emerald-700 bg-emerald-50' : 'border-slate-200')
            }
          >
            <p className="result-meta">
              <span className="result-status">{labels[item.status]}</span>원문{' '}
              {item.sourceIds.length}개 ·{' '}
              <time dateTime={item.createdAt}>{shortDate(item.createdAt)}</time>
            </p>
            {item.project ? (
              <PreparationPreview
                key={item.project.id + ':' + item.project.version}
                project={item.project}
              />
            ) : (
              <p className="my-4 rounded-lg bg-slate-50 p-4 text-sm">
                삭제 또는 브랜드 이동 등으로 이 결과함에서 열 수 없는 콘텐츠입니다.
              </p>
            )}
            <h3 className="result-title">{item.project?.idea ?? item.title}</h3>
            {item.reason && <p className="result-reason">{item.reason}</p>}
            <p className="result-sub">
              {item.project && (
                <>
                  v{item.project.version} ·{' '}
                  {item.project.workStatus === 'ready'
                    ? '내 검토 완료'
                    : item.project.workStatus === 'review'
                      ? '검토 필요'
                      : '작성 중'}{' '}
                  ·{' '}
                </>
              )}
              {item.organization.folder || '미분류'}
              {item.organization.tags.length > 0 &&
                ' · ' + item.organization.tags.map(t => '#' + t).join(' ')}
            </p>
            {/* 주 동작은 '열기' 하나만 드러내고, 내려받기·상태·나머지는 메뉴로 접는다 */}
            <div className="result-actions">
              <button
                className="primary"
                disabled={busy || !!organizing || restoring || !item.project}
                onClick={() => onChoose(item)}
              >
                내용·편집 열기
              </button>
              {item.project && (
                <SavedContentExport
                  key={
                    actorId + ':' + clientId + ':' + item.project.id + ':' + item.project.version
                  }
                  actorId={actorId}
                  clientId={clientId}
                  projectId={item.project.id}
                  version={item.project.version}
                  blocked={busy || dirty || !!organizing || restoring || loading}
                />
              )}
              <div className="result-status-seg" role="group" aria-label="후보 상태">
                {[
                  ['selected', '선택'],
                  ['held', '보류'],
                  ['excluded', '제외'],
                  ['archived', '보관 완료'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    aria-pressed={item.status === value}
                    disabled={busy || dirty || !!organizing || restoring}
                    onClick={() => onDecide(item, value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Menu align="end" label="더보기">
                <MenuItem
                  disabled={busy || dirty || !!organizing || restoring}
                  onClick={() => open(item)}
                  title="폴더·태그 편집"
                />
                {item.run && (
                  <a
                    href={
                      '/api/cora/executions?' +
                      new URLSearchParams({ actorId, clientId, id: item.run.id, download: '1' })
                    }
                  >
                    <span>이 제작 실행 기록 JSON</span>
                  </a>
                )}
                {item.run?.campaign && (
                  <a
                    href={
                      '/workspace?' +
                      new URLSearchParams({
                        clientId,
                        tab: 'campaign',
                        planId: item.run.campaign.id,
                        planVersion: String(item.run.campaign.version),
                      })
                    }
                  >
                    <span>제작 당시 기획 v{item.run.campaign.version} 열기</span>
                  </a>
                )}
              </Menu>
            </div>
          </article>
        ))}
      </div>
      {data?.items.length === 0 && (
        <p className="py-8 text-slate-500">
          검색·상태·접근 조건에 맞는 후보가 없습니다. 검색어를 지우거나 전체 후보로 바꿔 보세요.
          저장한 후보가 없다면 사실 자료로 다음 묶음을 준비하세요.
        </p>
      )}
      {data?.next && (
        <button
          className="mt-4"
          disabled={loading || !!organizing}
          onClick={() => void read(data.next!)}
        >
          이전 콘텐츠 더 보기
        </button>
      )}
    </section>
  );
}
