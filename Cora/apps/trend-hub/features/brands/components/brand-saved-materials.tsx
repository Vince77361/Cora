'use client';
import { Note } from '@/components/ui/note';
import { useEffect, useRef, useState } from 'react';
import {
  listSavedMaterials,
  inspectSavedMaterial,
  downloadSavedMaterial,
  type MaterialScope,
  type MaterialPage,
  type MaterialSource,
} from '@/features/library';
import { sourceOriginLabel } from '@/features/brands/services/source-preview';
import type { MaterialAsset } from '@/features/brands/services/saved-material-assets';
export function BrandSavedMaterials({
  scope,
  blocked,
}: {
  scope: MaterialScope;
  blocked: boolean;
}) {
  const [search, setSearch] = useState(''),
    key = JSON.stringify([scope.actorId, scope.clientId, search]),
    live = useRef({ key, blocked });
  live.current = { key, blocked };
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState<{ key: string; text: string } | null>(null),
    [result, setResult] = useState<{ key: string; page: MaterialPage; number: number } | null>(
      null
    ),
    [source, setSource] = useState<{ key: string; value: MaterialSource } | null>(null);
  useEffect(() => {
    mounted.current = true;
    setBusy(false);
    setMessage(null);
    setResult(null);
    setSource(null);
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, [key]);
  useEffect(() => {
    setSearch('');
  }, [scope.actorId, scope.clientId]);
  useEffect(() => {
    if (blocked) {
      controller.current?.abort();
      controller.current = null;
      setBusy(false);
      setMessage(null);
      setResult(null);
      setSource(null);
    }
  }, [blocked]);
  async function run(action: 'list' | 'next' | 'inspect' | 'download', item?: MaterialAsset) {
    if (blocked || controller.current) return;
    const previous = result?.key === key ? result : null,
      cursor = action === 'next' ? previous?.page.nextCursor : undefined;
    if (action === 'next' && !cursor) return;
    const pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setMessage(null);
    const current = () =>
        mounted.current &&
        live.current.key === key &&
        !live.current.blocked &&
        controller.current === pending,
      options = { current, signal: pending.signal };
    try {
      if (action === 'list' || action === 'next') {
        setResult(null);
        setSource(null);
        const page = await listSavedMaterials(scope, options, {
          search,
          ...(cursor ? { cursor } : {}),
        });
        if (page && current())
          setResult({ key, page, number: action === 'next' ? (previous?.number ?? 0) + 1 : 1 });
      } else if (action === 'inspect' && item) {
        setSource(null);
        const value = await inspectSavedMaterial(scope, item, options);
        if (value && current()) setSource({ key, value });
      } else if (action === 'download' && source?.key === key) {
        const sent = await downloadSavedMaterial(scope, source.value, {
          ...options,
          save: (bytes, filename) => {
            const url = URL.createObjectURL(
                new Blob([bytes], { type: 'text/plain;charset=utf-8' })
              ),
              a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          },
        });
        if (sent && current())
          setMessage({
            key,
            text: '저장 원문 텍스트를 브라우저에 전달했습니다. 다운로드 목록에서 확인하세요.',
          });
      }
    } catch (e) {
      if (current()) {
        setSource(null);
        setResult(null);
        setMessage({
          key,
          text: e instanceof Error ? e.message : '저장 자료를 확인하지 못했습니다.',
        });
      }
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const page = result?.key === key && !blocked ? result : null,
    detail = source?.key === key && !blocked ? source.value : null,
    button =
      'rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:opacity-50',
    kind = (i: MaterialAsset) => (i.kind === 'knowledge' ? '브랜드 사실 자료' : '주간 소재');
  return (
    <details
      className="my-4 rounded border border-slate-300 bg-white p-4 text-slate-900"
      aria-label="브랜드 저장 자료"
    >
      <summary className="cursor-pointer text-lg font-semibold">이 브랜드의 저장 자료·원문</summary>
      <p className="my-2 text-slate-600">
        브랜드 사실 자료와 주간 소재에 저장한 텍스트를 찾습니다. 업로드 이전 PDF·문서 파일을
        복구하거나 사실을 검증하는 기능은 아닙니다.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          저장 자료 제목 검색
          <input
            className="ml-2 rounded border bg-white p-2 text-slate-900"
            maxLength={80}
            value={search}
            disabled={blocked || busy}
            onChange={e => setSearch(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={button}
          disabled={blocked || busy}
          onClick={() => void run('list')}
        >
          {busy ? '저장 자료 확인 중…' : '저장 자료 조회'}
        </button>
      </div>
      {message?.key === key && !blocked && (
        <p role="status" className="mt-2">
          {message.text}
        </p>
      )}
      {page && (
        <>
          <p className="my-2">
            검색: {page.page.search || '전체'} · 자료 {page.page.total}개 · {page.number}페이지{' '}
            {page.page.items.length}개
          </p>
          {page.page.unavailableModules.length > 0 && (
            <p role="status">
              브랜드 사실 자료의 저장 기록을 확인하지 못했습니다. 빈 자료 목록과 다릅니다. 브랜드
              설정에서 원래 자료를 확인해 주세요.
            </p>
          )}
          {page.page.items.length === 0 && <p>이 조건에 맞는 정상 저장 자료가 없습니다.</p>}
          <ul className="space-y-2">
            {page.page.items.map(item => (
              <li key={item.kind + item.id} className="rounded border border-slate-200 p-3">
                <h3 className="font-semibold">
                  {item.title} · {kind(item)}
                </h3>
                {item.status === 'unavailable' ? (
                  <p>저장 자료를 읽을 수 없습니다. 원래 자료를 확인해 주세요.</p>
                ) : (
                  <>
                    <p>
                      {item.profileVersion !== null ? `자료 설정 v${item.profileVersion} · ` : ''}
                      {item.textBytes?.toLocaleString()} 바이트 ·{' '}
                      {item.enabled === null
                        ? '주간 저장 소재'
                        : item.enabled
                          ? '현재 제작 자료로 선택'
                          : '현재 제작 자료로 미선택'}
                    </p>
                    <p className="text-slate-600">
                      {item.origin
                        ? `${item.origin.name} · ${sourceOriginLabel(item.origin.kind)} · ${new Date(item.origin.importedAt).toLocaleString()}`
                        : `저장 시각 ${new Date(item.updatedAt!).toLocaleString()}`}{' '}
                      ·{' '}
                      {item.truncated === true
                        ? '가져올 때 잘린 일부 원문'
                        : item.truncated === false
                          ? '잘림 기록 없음'
                          : '가져오기/잘림 기록 없음'}
                    </p>
                    {item.url && (
                      <a
                        className="inline-block break-all text-emerald-800 underline"
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        출처 열기
                      </a>
                    )}
                    <div className="mt-2">
                      <button
                        type="button"
                        className={button}
                        disabled={blocked || busy}
                        onClick={() => void run('inspect', item)}
                      >
                        이 자료 원문 확인
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className={button}
              disabled={blocked || busy}
              onClick={() => void run('list')}
            >
              자료 처음부터 다시 조회
            </button>
            {page.page.nextCursor && (
              <button
                type="button"
                className={button}
                disabled={blocked || busy}
                onClick={() => void run('next')}
              >
                다음 자료 20개
              </button>
            )}
          </div>
        </>
      )}
      {detail && (
        <section
          className="mt-3 rounded border border-slate-200 p-3"
          aria-label="확인한 저장 자료 원문"
        >
          <h3 className="font-semibold">{detail.title} · 현재 저장 원문</h3>
          <pre className="my-2 max-h-80 overflow-auto whitespace-pre-wrap break-words font-sans">
            {detail.text}
          </pre>
          <button
            type="button"
            className={button}
            disabled={blocked || busy}
            onClick={() => void run('download')}
          >
            확인한 원문 텍스트 받기
          </button>
          <p className="mt-2 text-slate-600">
            선택 여부·잘림·출처 기록은 위 목록에서 확인하세요. 저장 텍스트만 받으며 원래 PDF
            파일이나 사실 확인·게시 승인 결과가 아닙니다.
          </p>
        </section>
      )}
      <Note>
        <p>
          조회 사이 자료가 바뀌면 처음부터 다시 조회하세요. 자료를 읽어도 제작 선택·확정 방향·생성
          예약은 바뀌지 않습니다.
        </p>
      </Note>
    </details>
  );
}
