'use client';
import { useEffect, useRef, useState } from 'react';
import { OrphanFileCleanup } from '@/features/library';
import {
  downloadStoredFile,
  listBrandRetainedFiles,
  storedFileScope,
  storedFileKind,
  type BrandFileScope,
  type FileReceipt,
  type StoredFileKind,
} from '@/features/library';
import { Select } from '@/components/ui/select';

export function BrandFileLibrary({
  scope,
  blocked,
  titles,
  owner = false,
}: {
  scope: BrandFileScope;
  blocked: boolean;
  titles: Record<string, string>;
  owner?: boolean;
}) {
  const [kind, setKind] = useState<StoredFileKind | 'all'>(scope.fileKind ?? 'all');
  const label = kind === 'all' ? '파일' : kind === 'png' ? 'PNG' : kind === 'svg' ? 'SVG' : '영상',
    key = JSON.stringify([scope.actorId, scope.clientId, kind]),
    live = useRef({ key, blocked });
  live.current = { key, blocked };
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [folderMode, setFolderMode] = useState('all'),
    [folder, setFolder] = useState(''),
    [tag, setTag] = useState(''),
    [search, setSearch] = useState('');
  const [list, setList] = useState<{
    key: string;
    total: number;
    items: FileReceipt[];
    filter: string;
  } | null>(null);
  useEffect(() => {
    mounted.current = true;
    setBusy(false);
    setMessage('');
    setList(null);
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, [key]);
  useEffect(() => {
    setFolderMode('all');
    setFolder('');
    setTag('');
    setSearch('');
  }, [scope.actorId, scope.clientId]);
  useEffect(() => {
    if (blocked) {
      controller.current?.abort();
      controller.current = null;
      setBusy(false);
      setMessage('');
      setList(null);
    }
  }, [blocked]);
  async function run(file?: FileReceipt) {
    if (blocked || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setMessage('');
    const current = () =>
        mounted.current &&
        live.current.key === key &&
        !live.current.blocked &&
        controller.current === abort,
      options = { current, signal: abort.signal };
    try {
      if (file) {
        const delivered = await downloadStoredFile(
          storedFileScope({ ...scope, fileKind: storedFileKind(file) }, file),
          file,
          {
            ...options,
            save: (bytes, filename) => {
              const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' })),
                a = document.createElement('a');
              a.href = url;
              a.download = filename;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            },
          }
        );
        if (delivered && current())
          setMessage(
            `보관한 v${file.projectVersion} ZIP을 브라우저에 전달했습니다. 다운로드 목록에서 확인하세요.`
          );
      } else {
        setList(null);
        const result = await listBrandRetainedFiles(
          { actorId: scope.actorId, clientId: scope.clientId },
          options,
          {
            fileKind: kind,
            ...(folderMode === 'all' ? {} : { folder: folderMode === 'empty' ? '' : folder }),
            ...(tag.trim() ? { tag } : {}),
            ...(search.trim() ? { search } : {}),
          }
        );
        if (result && current())
          setList({
            key,
            ...result,
            filter: `종류 ${label} · 폴더 ${folderMode === 'all' ? '전체' : folderMode === 'empty' ? '미분류' : folder.trim()} · 태그 ${tag.trim() || '전체'} · 검색 ${search.trim() || '없음'}`,
          });
      }
    } catch (e) {
      if (current()) {
        setList(null);
        setMessage(e instanceof Error ? e.message : '브랜드 자료함을 확인하지 못했습니다.');
      }
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const button =
    'rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:opacity-50';
  return (
    <section
      className="my-4 rounded border border-slate-300 bg-white p-4 text-slate-900"
      aria-label="브랜드 보관 파일 자료함"
    >
      <h2 className="text-lg font-semibold">이 브랜드의 보관 파일</h2>
      <p className="my-2 text-slate-600">
        보관한 영상·SVG·PNG를 한곳에서 찾습니다. 내용 수정·분류·삭제는 해당 콘텐츠를 열어
        진행하세요. 조회와 받기는 파일을 다시 만들지 않습니다.
      </p>
      <div className="my-3 flex flex-wrap items-end gap-2">
        <label>
          파일 종류
          <Select
            className="ml-2 rounded border bg-white p-2 text-slate-900"
            disabled={busy || blocked}
            value={kind}
            onChange={e => setKind(e.target.value as StoredFileKind | 'all')}
          >
            <option value="all">전체</option>
            <option value="video">영상</option>
            <option value="svg">SVG</option>
            <option value="png">PNG</option>
          </Select>
        </label>
        <label>
          보관 폴더
          <Select
            className="ml-2 rounded border bg-white p-2 text-slate-900"
            disabled={busy || blocked}
            value={folderMode}
            onChange={e => setFolderMode(e.target.value)}
          >
            <option value="all">전체</option>
            <option value="empty">미분류</option>
            <option value="folder">폴더 지정</option>
          </Select>
        </label>
        {folderMode === 'folder' && (
          <label>
            조회 폴더
            <input
              className="ml-2 rounded border bg-white p-2 text-slate-900"
              maxLength={80}
              disabled={busy || blocked}
              value={folder}
              onChange={e => setFolder(e.target.value)}
            />
          </label>
        )}
        <label>
          정확한 태그
          <input
            className="ml-2 rounded border bg-white p-2 text-slate-900"
            maxLength={32}
            disabled={busy || blocked}
            value={tag}
            onChange={e => setTag(e.target.value)}
          />
        </label>
        <label>
          콘텐츠 제목·파일명 검색
          <input
            className="ml-2 rounded border bg-white p-2 text-slate-900"
            maxLength={80}
            disabled={busy || blocked}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </label>
        <button
          className={button}
          disabled={busy || blocked || (folderMode === 'folder' && !folder.trim())}
          type="button"
          onClick={() => void run()}
        >
          {busy ? '자료함 확인 중…' : '보관 파일 조회'}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {list?.key === key && !blocked && (
        <>
          <p>
            {list.filter} · 보관 {list.total}개 · 최근 {list.items.length}개
          </p>
          {list.total > list.items.length && (
            <p className="text-slate-600">
              최근 30개까지 표시합니다. 종류·폴더·태그·검색어로 범위를 좁혀 주세요.
            </p>
          )}
          {list.items.length === 0 && <p>이 조건에 맞는 보관 {label}이 없습니다.</p>}
          <ul className="my-3 space-y-2">
            {list.items.map(file => (
              <li key={file.id} className="rounded border border-slate-200 p-3">
                <h3>{titles[file.projectId] || `콘텐츠 ${file.projectId.slice(0, 8)}`}</h3>
                <p>
                  {storedFileKind(file) === 'video' ? '영상' : storedFileKind(file).toUpperCase()} ·
                  보관 파일 v{file.projectVersion} · 현재 콘텐츠 v{file.currentProjectVersion}
                </p>
                <p className="break-all text-slate-600">
                  {file.filename} · {file.bytes.toLocaleString()} 바이트 ·{' '}
                  {new Date(file.createdAt).toLocaleString()}
                </p>
                <p className="my-2">
                  폴더: {file.organization?.folder || '미분류'} · 태그:{' '}
                  {file.organization?.tags.join(', ') || '없음'}
                </p>
                <button
                  className={button}
                  disabled={busy || blocked}
                  type="button"
                  onClick={() => void run(file)}
                >
                  보관한{' '}
                  {storedFileKind(file) === 'video' ? '영상' : storedFileKind(file).toUpperCase()} v
                  {file.projectVersion} ZIP 받기
                </button>
                {!busy && !blocked && (
                  <a
                    className={button + ' ml-2 inline-block'}
                    href={
                      '/studio?' +
                      new URLSearchParams({ clientId: scope.clientId, projectId: file.projectId })
                    }
                  >
                    콘텐츠 열기 · 파일 관리
                  </a>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-2 text-slate-600">
        현재 선택한 브랜드·로그인 범위에서만 조회합니다. 보관 버전은 현재 편집본과 다를 수 있습니다.
        검색은 현재 콘텐츠 제목 또는 파일명에 입력한 글자가 포함된 파일을 찾습니다. PNG의 서버
        글꼴은 브라우저와 다를 수 있습니다. 업로드 원본 사진·자료는 이 보관 파일 목록에 포함되지
        않습니다.
      </p>
      {owner && (
        <OrphanFileCleanup
          key={scope.actorId + ':' + scope.clientId}
          scope={scope}
          blocked={blocked || busy}
        />
      )}
    </section>
  );
}
