'use client';
import { Note } from '@/components/ui/note';
import { useEffect, useRef, useState } from 'react';
import {
  listBrandSavedImages,
  type BrandImageScope,
  type BrandImagePage,
  type BrandImageItem,
} from '@/features/brands/services/brand-saved-images';
import { SavedImageAssets } from './saved-image-assets';
export function BrandSavedImages({ scope, blocked }: { scope: BrandImageScope; blocked: boolean }) {
  const [search, setSearch] = useState(''),
    key = JSON.stringify([scope.actorId, scope.clientId, search]),
    live = useRef({ key, blocked });
  live.current = { key, blocked };
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState<{ key: string; text: string } | null>(null),
    [result, setResult] = useState<{
      key: string;
      page: BrandImagePage;
      pageNumber: number;
    } | null>(null),
    [selected, setSelected] = useState<BrandImageItem | null>(null);
  useEffect(() => {
    mounted.current = true;
    setBusy(false);
    setMessage(null);
    setResult(null);
    setSelected(null);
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
      setSelected(null);
    }
  }, [blocked]);
  async function run(next = false) {
    if (blocked || controller.current) return;
    const previous = result?.key === key ? result : null,
      cursor = next ? previous?.page.nextCursor : undefined;
    if (next && !cursor) return;
    const pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setMessage(null);
    setSelected(null);
    setResult(null);
    const current = () =>
      mounted.current &&
      live.current.key === key &&
      !live.current.blocked &&
      controller.current === pending;
    try {
      const page = await listBrandSavedImages(
        scope,
        { current, signal: pending.signal },
        { search, ...(cursor ? { cursor } : {}) }
      );
      if (page && current())
        setResult({ key, page, pageNumber: next ? (previous?.pageNumber ?? 0) + 1 : 1 });
    } catch (e) {
      if (current())
        setMessage({
          key,
          text: e instanceof Error ? e.message : '저장 사진 목록을 확인하지 못했습니다.',
        });
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const page = result?.key === key && !blocked ? result : null,
    button =
      'rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:opacity-50';
  return (
    <section
      className="my-4 rounded border border-slate-300 bg-white p-4 text-slate-900"
      aria-label="브랜드 저장 사진 목록"
    >
      <h2 className="text-lg font-semibold">이 브랜드 콘텐츠의 사진·로고</h2>
      <p className="my-2 text-slate-600">
        현재 저장 콘텐츠 안에 포함된 사진·이미지·숨긴 로고를 찾습니다. 업로드 이전 원본 파일이나
        브랜드 자료 전체 목록은 아닙니다.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          저장 사진 콘텐츠 제목 검색
          <input
            className="ml-2 rounded border bg-white p-2 text-slate-900"
            maxLength={80}
            disabled={blocked || busy}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </label>
        <button
          className={button}
          disabled={blocked || busy}
          type="button"
          onClick={() => void run()}
        >
          {busy ? '저장 사진 목록 확인 중…' : '저장 사진 콘텐츠 조회'}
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
            검색: {page.page.search || '전체'} · 콘텐츠 {page.page.total}개 · {page.pageNumber}
            페이지 {page.page.items.length}개
          </p>
          {page.page.items.length === 0 && <p>이 조건에 맞는 저장 콘텐츠가 없습니다.</p>}
          <ul className="space-y-2">
            {page.page.items.map(item => (
              <li key={item.projectId} className="rounded border border-slate-200 p-3">
                <h3 className="font-semibold">
                  {item.title || '제목 없는 콘텐츠'} · 저장본 v{item.projectVersion}
                </h3>
                <p>
                  {item.status === 'empty'
                    ? '저장된 사진·로고 없음'
                    : item.status === 'unavailable'
                      ? item.reason === 'too_large'
                        ? '사진 크기를 줄이고 다시 저장해 주세요.'
                        : '저장 콘텐츠 또는 사진 형식을 확인하지 못했습니다. 콘텐츠를 열어 확인해 주세요.'
                      : `서로 다른 이미지 ${item.assetCount}개 · 사용 위치 ${item.referenceCount}곳 · ${item.bytes.toLocaleString()} 바이트`}
                </p>
                <p className="text-slate-600">{new Date(item.updatedAt).toLocaleString()}</p>
                {item.status === 'available' && (
                  <button
                    className={button + ' mt-2'}
                    disabled={blocked || busy}
                    type="button"
                    onClick={() => setSelected(item)}
                  >
                    이 콘텐츠 사진·로고 보기
                  </button>
                )}
                {!busy && !blocked && (
                  <a
                    className={button + ' ml-2 mt-2 inline-block'}
                    href={
                      '/studio?' +
                      new URLSearchParams({ clientId: scope.clientId, projectId: item.projectId })
                    }
                  >
                    현재 콘텐츠 열기
                  </a>
                )}
                {selected?.projectId === item.projectId && item.status === 'available' && (
                  <SavedImageAssets
                    key={key + item.projectId + item.snapshotHash}
                    scope={{ ...scope, projectId: item.projectId, version: item.projectVersion }}
                    expectedSnapshotHash={item.snapshotHash}
                    blocked={blocked || busy}
                  />
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button
              className={button}
              disabled={blocked || busy}
              type="button"
              onClick={() => void run()}
            >
              처음부터 다시 조회
            </button>
            {page.page.nextCursor && (
              <button
                className={button}
                disabled={blocked || busy}
                type="button"
                onClick={() => void run(true)}
              >
                다음 콘텐츠 10개
              </button>
            )}
          </div>
        </>
      )}
      <Note>
        <p>
          등록 순서로 10개씩 표시하며 각 조회 시점의 현재 저장본을 확인합니다. 빈 사진과 확인 불가
          콘텐츠를 구분합니다. 브랜드를 확인할 수 없는 손상 기록은 포함하지 않습니다. 콘텐츠 변경
          후에는 목록을 다시 조회하세요.
        </p>
      </Note>
    </section>
  );
}
