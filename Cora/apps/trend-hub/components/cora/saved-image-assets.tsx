'use client';
import { useEffect, useRef, useState } from 'react';
import { savedExportKey, type SavedExportScope } from '@/lib/cora/saved-export-download';
import {
  inspectSavedImages,
  downloadSavedImages,
  type SavedImageSource,
} from '@/lib/cora/saved-image-download';
export function SavedImageAssets({
  scope,
  blocked = false,
  expectedSnapshotHash,
}: {
  scope: SavedExportScope;
  blocked?: boolean;
  expectedSnapshotHash?: string;
}) {
  const key = JSON.stringify([savedExportKey(scope), expectedSnapshotHash]),
    live = useRef({ key, blocked });
  live.current = { key, blocked };
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<{ key: string; text: string } | null>(null),
    [result, setResult] = useState<{ key: string; source: SavedImageSource } | null>(null);
  useEffect(() => {
    mounted.current = true;
    setResult(null);
    setMessage(null);
    setBusy(false);
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, [key]);
  useEffect(() => {
    if (blocked) {
      controller.current?.abort();
      controller.current = null;
      setResult(null);
      setMessage(null);
      setBusy(false);
    }
  }, [blocked]);
  async function run(download = false) {
    if (blocked || controller.current) return;
    const pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setMessage(null);
    const current = () =>
      mounted.current &&
      live.current.key === key &&
      !live.current.blocked &&
      controller.current === pending;
    try {
      if (download) {
        if (result?.key !== key) return;
        const delivered = await downloadSavedImages(scope, result.source, {
          current,
          signal: pending.signal,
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
        });
        if (current() && delivered)
          setMessage({
            key,
            text: '저장 사진·로고 ZIP을 브라우저에 전달했습니다. 다운로드 목록에서 파일을 확인하세요.',
          });
      } else {
        setResult(null);
        const source = await inspectSavedImages(scope, {
          current,
          signal: pending.signal,
          expectedSnapshotHash,
        });
        if (current() && source) setResult({ key, source });
      }
    } catch (e) {
      if (current()) {
        setResult(null);
        setMessage({
          key,
          text: e instanceof Error ? e.message : '저장 사진을 확인하지 못했습니다.',
        });
      }
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const source = result?.key === key && !blocked ? result.source : null,
    button =
      'rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:cursor-not-allowed disabled:opacity-50';
  return (
    <section
      className="mt-3 rounded border border-slate-200 bg-white p-3 text-slate-900"
      aria-label={`저장 사진·로고 v${scope.version}`}
    >
      <button
        type="button"
        className={button}
        disabled={blocked || busy}
        onClick={() => void run()}
      >
        {busy ? '저장 사진 확인 중…' : `저장본 v${scope.version} 사진·로고 확인`}
      </button>
      <p className="mt-2 text-slate-600">
        현재 콘텐츠에 저장된 사진·이미지·로고만 확인합니다. 업로드 전 원본 파일을 복구하는 기능은
        아닙니다. 숨긴 이미지 레이어도 포함됩니다.
      </p>
      {source && (
        <div className="mt-2">
          <p>
            저장본 v{scope.version} · 서로 다른 이미지 {source.assets.length}개 · 사용 위치{' '}
            {source.assets.reduce((n, a) => n + a.references.length, 0)}곳
          </p>
          {source.assets.length === 0 ? (
            <p>이 저장 버전에 포함된 사진·로고가 없습니다.</p>
          ) : (
            <>
              <ul className="my-2 space-y-1">
                {source.assets.map(a => (
                  <li key={a.name}>
                    {a.name} · {a.bytes.toLocaleString()} 바이트 ·{' '}
                    {a.references
                      .map(
                        r =>
                          `${r.slideIndex}번 ${r.slot === 'logo' ? '로고' : r.slot === 'photo' ? '사진' : '이미지'}${r.hidden ? ' (숨김)' : ''}`
                      )
                      .join(', ')}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={button}
                disabled={blocked || busy}
                onClick={() => void run(true)}
              >
                확인한 v{scope.version} 사진·로고 ZIP 받기
              </button>
              <p className="mt-1 text-slate-600">
                이미지 변환이나 새 보관은 하지 않습니다. 내려받은 파일의 모양과 사용 권한은 직접
                확인해 주세요. 이미 받은 파일은 권한 해제로 회수되지 않습니다.
              </p>
            </>
          )}
        </div>
      )}
      {message?.key === key && !blocked && (
        <p role="status" className="mt-2">
          {message.text}
        </p>
      )}
    </section>
  );
}
