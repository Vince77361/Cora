'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  downloadReviewVideo,
  type ReviewVideoScope,
} from '@/features/video/services/review-video-download';
import { ReviewVideoResources } from '@/features/video/services/review-video-resources';

export function ReviewVideo({
  scope,
  blocked = false,
}: {
  scope: ReviewVideoScope;
  blocked?: boolean;
}) {
  const key = JSON.stringify([scope.actorId, scope.clientId, scope.reviewId, scope.version]);
  const live = useRef({ key, blocked }),
    mounted = useRef(false),
    player = useRef<HTMLVideoElement | null>(null);
  live.current = { key, blocked };
  const activeKey = useRef(key);
  const attachPlayer = useCallback((node: HTMLVideoElement | null) => {
    if (player.current && player.current !== node) {
      player.current.pause();
      player.current.removeAttribute('src');
      player.current.load();
    }
    player.current = node;
  }, []);
  const resources = useRef<ReviewVideoResources | null>(null);
  if (!resources.current)
    resources.current = new ReviewVideoResources(
      () => mounted.current && live.current.key === activeKey.current && !live.current.blocked,
      () => {
        const p = player.current;
        if (p) {
          p.pause();
          p.removeAttribute('src');
          p.load();
        }
      }
    );
  const [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  function close() {
    resources.current!.clear();
    setUrl('');
    setBusy(false);
    setError('');
    setMessage('');
  }
  useEffect(() => {
    close();
    activeKey.current = key;
    mounted.current = true;
    return () => {
      mounted.current = false;
      resources.current!.clear();
    };
  }, [key]);
  useEffect(() => {
    if (blocked) close();
  }, [blocked]);
  async function read(format: 'mp4' | 'zip') {
    const r = resources.current!,
      token = r.begin();
    if (!token) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await downloadReviewVideo(scope, format, {
        signal: token.signal,
        current: () => r.current(token),
        receive: (bytes, filename) => {
          if (!r.current(token)) return;
          if (format === 'mp4') {
            const next = r.preview(token, bytes);
            if (next) {
              setUrl(next);
              setMessage('보관한 검토 영상의 바이트를 확인했습니다. 재생은 직접 시작해 주세요.');
            }
          } else {
            const blob = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' })),
              a = document.createElement('a');
            a.href = blob;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(blob), 1000);
            setMessage('이 검토 버전의 보관 ZIP을 브라우저에 전달했습니다.');
          }
        },
      });
    } catch (e) {
      if (r.current(token)) {
        r.clear();
        setUrl('');
        setBusy(false);
        setError((e as Error).message);
      }
    } finally {
      if (r.finish(token)) setBusy(false);
    }
  }
  return (
    <section aria-label="검토 보관 영상">
      <h3>저장본 v{scope.version}의 보관 영상</h3>
      <p>
        이 검토 버전과 일치하는 기존 영상만 확인합니다. 없으면 새로 만들지 않습니다. 현재 원본이
        바뀌어도 검토 당시의 영상을 보여 줍니다.
      </p>
      <div>
        <button disabled={blocked || busy} onClick={() => void read('mp4')}>
          보관 영상 불러오기
        </button>
        <button disabled={blocked || busy} onClick={() => void read('zip')}>
          검토 영상 ZIP 받기
        </button>
        {(url || busy) && (
          <button disabled={blocked} onClick={close}>
            영상 닫기
          </button>
        )}
      </div>
      {busy && <p role="status">현재 검토 권한과 파일 바이트를 확인 중입니다.</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {url && !blocked && (
        <video
          ref={attachPlayer}
          src={url}
          controls
          preload="none"
          playsInline
          aria-label={`검토 저장본 v${scope.version} 보관 영상`}
          style={{ width: '100%', maxHeight: 480 }}
          onError={() => {
            close();
            setError(
              '이 브라우저에서 보관 영상을 재생하지 못했습니다. 자동으로 다시 불러오지 않습니다.'
            );
          }}
        />
      )}
      <p>
        재생 파일에는 저장한 장면·음원 설정이 반영됩니다. 자막 트랙 지원은 재생 환경에 따라
        다릅니다. 재생·청취로 확인할 수 있으며 전체 사진·글꼴·소리 품질을 보증하지 않습니다. 영상
        닫기·검토 변경·목록 새로고침 시 받은 재생 파일을 정리합니다.
      </p>
    </section>
  );
}
