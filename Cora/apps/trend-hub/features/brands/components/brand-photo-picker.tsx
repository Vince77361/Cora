'use client';
// D121 카드를 고른 상태에서 이 브랜드의 사진을 한 번 누르면 그 카드 사진만 바뀐다. 이미 쓴 사진에는 '사용중'.
import React, { useEffect, useState } from 'react';
import type { Draft } from '@/features/card-editor';
import type { BrandPhoto } from '@/features/brands/services/brand-photos';
import { apiFetch } from '@/lib/api/client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/hooks/use-session';

async function sha256(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** 지금 편집본에서 쓰는 사진: 해시 → 카드 번호들. */
export async function usedPhotos(draft: Pick<Draft, 'slides'>) {
  const m = new Map<string, number[]>();
  for (const [i, s] of draft.slides.entries())
    if (s.image) {
      const h = await sha256(s.image);
      m.set(h, [...(m.get(h) ?? []), i]);
    }
  return m;
}

export function BrandPhotoPicker({
  clientId,
  draft,
  selected,
  disabled,
  onPick,
}: {
  clientId: string;
  draft: Draft;
  selected: number;
  disabled: boolean;
  onPick: (dataUri: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [used, setUsed] = useState<Map<string, number[]>>(new Map()),
    [error, setError] = useState('');
  const userId = useSession().data?.user?.id,
    photosQuery = useQuery({
      queryKey: ['brand-photos', userId ?? '', clientId],
      queryFn: () =>
        apiFetch<{ photos?: BrandPhoto[] }>(
          '/api/cora/projects?' + new URLSearchParams({ photos: '1', clientId })
        ),
      enabled: !!userId && open,
      select: d => d.photos ?? [],
    });
  const photos: BrandPhoto[] | null = photosQuery.data ?? null;
  useEffect(() => {
    if (photosQuery.error) setError('사진 목록을 불러오지 못했습니다.');
  }, [photosQuery.error]);
  useEffect(() => {
    let live = true;
    void usedPhotos(draft).then(m => {
      if (live) setUsed(m);
    });
    return () => {
      live = false;
    };
  }, [draft]);
  async function pick(p: BrandPhoto) {
    setError('');
    try {
      const r = await fetch(`/api/cora/projects/${p.projectId}?image=${p.slide}`);
      if (!r.ok) throw new Error();
      const blob = await r.blob();
      const uri = await new Promise<string>((ok, no) => {
        const f = new FileReader();
        f.onload = () => ok(String(f.result));
        f.onerror = no;
        f.readAsDataURL(blob);
      });
      onPick(uri);
    } catch {
      setError('사진을 가져오지 못했습니다.');
    }
  }
  return (
    <details
      className="brand-photo-picker"
      open={open}
      onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>브랜드 사진에서 고르기</summary>
      <p className="muted">
        {selected + 1}번 카드를 고른 상태예요. 사진을 누르면 이 카드 사진만 바뀌어요.
      </p>
      {error && <p role="alert">{error}</p>}
      {photos && !photos.length && (
        <p className="muted">
          이 브랜드의 저장 콘텐츠에 사진이 아직 없어요. 위에서 사진을 올려 주세요.
        </p>
      )}
      <div className="brand-photo-grid">
        {photos?.map(p => {
          const where = used.get(p.hash);
          return (
            <button
              key={p.hash}
              type="button"
              disabled={disabled}
              aria-label={`${p.title} ${p.slide + 1}번 사진으로 바꾸기${where ? ' · 사용중' : ''}`}
              onClick={() => void pick(p)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/cora/projects/${p.projectId}?image=${p.slide}`}
                alt=""
                loading="lazy"
              />
              {where && (
                <span className="in-use">사용중 · {where.map(i => i + 1).join(',')}번</span>
              )}
            </button>
          );
        })}
      </div>
    </details>
  );
}
