'use client';
import { useEffect, useRef, useState } from 'react';
import {
  requestOrphanFiles,
  type OrphanFile,
  type OrphanFileScope,
} from '@/features/library/services/orphan-file-request';

export function OrphanFileCleanup({
  scope,
  blocked,
}: {
  scope: OrphanFileScope;
  blocked: boolean;
}) {
  const key = JSON.stringify([scope.actorId, scope.clientId]),
    live = useRef({ key, blocked });
  live.current = { key, blocked };
  const mounted = useRef(false),
    controller = useRef<AbortController | null>(null),
    generation = useRef(0);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [items, setItems] = useState<OrphanFile[] | null>(null),
    [selected, setSelected] = useState<OrphanFile | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const clear = () => {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setItems(null);
    setSelected(null);
    setConfirmed(false);
    setMessage('');
  };
  useEffect(() => {
    mounted.current = true;
    clear();
    return () => {
      mounted.current = false;
      generation.current++;
      controller.current?.abort();
      controller.current = null;
    };
  }, [key]);
  useEffect(() => {
    if (blocked) clear();
  }, [blocked]);
  const choose = (file: OrphanFile | null) => {
    if (busy || blocked) return;
    generation.current++;
    setSelected(file);
    setConfirmed(false);
    setMessage('');
  };
  async function run(deleting = false) {
    if (blocked || controller.current || (deleting && (!selected || !confirmed))) return;
    const file = deleting ? selected : null,
      epoch = ++generation.current,
      abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setMessage('');
    setConfirmed(false);
    if (!deleting) {
      setItems(null);
      setSelected(null);
    }
    const current = () =>
      mounted.current &&
      !abort.signal.aborted &&
      live.current.key === key &&
      !live.current.blocked &&
      generation.current === epoch &&
      controller.current === abort;
    try {
      const result = await requestOrphanFiles(scope, file, { current, signal: abort.signal });
      if (!result || !current()) return;
      if (result.kind === 'list') setItems(result.items);
      else {
        setItems(null);
        setSelected(null);
        setMessage(
          '선택한 보관 파일 1개를 삭제했습니다. 남은 파일은 목록을 다시 조회해 확인하세요.'
        );
      }
    } catch (error) {
      if (current()) {
        setItems(null);
        setSelected(null);
        setMessage(
          error instanceof Error
            ? error.message
            : '파일 정리를 확인하지 못했습니다. 목록을 다시 조회해 주세요.'
        );
      }
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const button =
    'min-h-11 rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:opacity-50';
  return (
    <section
      className="mt-4 rounded border border-slate-300 p-4"
      aria-label="원본과 분리된 보관 파일 정리"
    >
      <h3 className="font-semibold">원본과 분리된 보관 파일 정리</h3>
      <p className="my-2 text-slate-600">
        원본 콘텐츠가 삭제되거나 다른 브랜드로 이동한 보관 파일입니다. 이 브랜드의 소유자만
        조회·삭제할 수 있습니다. 삭제 전까지 자료함 용량에 포함됩니다.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          disabled={blocked || busy}
          onClick={() => void run()}
        >
          {busy ? '파일 확인 중…' : '정리할 파일 조회'}
        </button>
        {(items !== null || busy || message) && (
          <button type="button" className={button} onClick={clear}>
            정리 화면 닫기
          </button>
        )}
      </div>
      {message && !blocked && (
        <p role="status" className="my-2">
          {message}
        </p>
      )}
      {items !== null && !blocked && (
        <>
          <p className="my-2">정리 대상 {items.length}개 · 삭제할 파일을 직접 선택하세요.</p>
          <ul className="space-y-2">
            {items.map(file => (
              <li key={file.id} className="rounded border border-slate-200 p-3">
                <p className="break-all">{file.filename}</p>
                <p>
                  {file.fileKind === 'video' ? '영상' : file.fileKind.toUpperCase()} · 보관 v
                  {file.projectVersion} · {file.bytes.toLocaleString()} 바이트
                </p>
                <p>
                  {file.reason === 'project-deleted'
                    ? '원본 콘텐츠 삭제'
                    : '원본 콘텐츠가 다른 브랜드로 이동'}{' '}
                  · {new Date(file.createdAt).toLocaleString()}
                </p>
                <p className="break-all text-sm text-slate-600">
                  원본 ID {file.projectId} · 파일 ID {file.id}
                </p>
                <button
                  type="button"
                  className={button + ' mt-2'}
                  disabled={busy || blocked}
                  aria-pressed={selected?.id === file.id}
                  onClick={() => choose(selected?.id === file.id ? null : file)}
                >
                  {selected?.id === file.id ? '선택 해제' : '이 파일 선택'}
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <div className="my-3 rounded border border-amber-300 bg-amber-50 p-3">
              <p className="break-all">삭제할 파일: {selected.filename}</p>
              <p>
                이 보관 파일은 복구할 수 없습니다. 원본 콘텐츠와 다른 보관 파일은 그대로 유지됩니다.
              </p>
              <label className="my-2 flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy || blocked}
                  onChange={e => {
                    generation.current++;
                    setConfirmed(e.target.checked);
                    setMessage('');
                  }}
                />
                선택한 보관 파일 1개 삭제를 확인했습니다.
              </label>
              <button
                type="button"
                className={button}
                disabled={busy || blocked || !confirmed}
                onClick={() => void run(true)}
              >
                선택한 보관 파일 삭제
              </button>
            </div>
          )}
        </>
      )}
      <p className="mt-2 text-sm text-slate-600">
        조회만으로 파일을 삭제하지 않습니다. 삭제 요청 뒤 화면을 닫아도 이미 완료된 삭제는
        되돌아가지 않습니다. 응답이 불확실하면 목록을 다시 확인하세요.
      </p>
    </section>
  );
}
