'use client';
// 홈 첫 화면: 최근 만든 카드뉴스를 실제 디자인 그대로 크게 보여 주고, '새로 만들기' 하나만 앞에 둔다.
import { useEffect, useState } from 'react';
import type { Project } from '@/lib/cora/model';
import { artwork } from '@/lib/cora/artwork';
import { studioLink } from '@/lib/cora/workspace-links';

type Item = { id: string; status: string; title: string; project: Project | null };
const statusLabel: Record<string, string> = {
  pending: '새 초안',
  selected: '선택',
  held: '보류',
  excluded: '제외',
  archived: '보관',
};

export function HomeGallery({
  actorId,
  clientId,
  blocked,
}: {
  actorId: string;
  clientId: string;
  blocked: boolean;
}) {
  const [items, setItems] = useState<Item[] | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void fetch(
      '/api/cora/results?' +
        new URLSearchParams({ actorId, clientId, q: '', status: 'all', availability: 'available' }),
      { cache: 'no-store' }
    )
      .then(async r => {
        const v = await r.json();
        if (!r.ok) throw new Error(v.error ?? '최근 콘텐츠를 읽지 못했습니다.');
        if (live)
          setItems(
            (v.items as Item[]).filter(i => i.project && i.status !== 'excluded').slice(0, 8)
          );
      })
      .catch(e => {
        if (live) setError(e instanceof Error ? e.message : '최근 콘텐츠를 읽지 못했습니다.');
      });
    return () => {
      live = false;
    };
  }, [actorId, clientId]);
  const make = '/prepare?' + new URLSearchParams({ clientId });
  const guard = (e: React.MouseEvent) => {
    if (blocked) e.preventDefault();
  };
  return (
    <section className="home-gallery" aria-label="최근 만든 콘텐츠">
      <div className="row section-head">
        <h2>최근 만든 콘텐츠</h2>
        <a className="cta" aria-disabled={blocked} onClick={guard} href={make}>
          새로 만들기
        </a>
      </div>
      {error && <p role="alert">{error}</p>}
      {items === null && !error && (
        <p role="status" className="muted">
          불러오는 중…
        </p>
      )}
      {items?.length === 0 && (
        <div className="gallery-empty">
          <p>아직 만든 카드뉴스가 없어요.</p>
          <p className="muted">브랜드 자료를 넣으면 몇 분 안에 첫 초안이 만들어져요.</p>
          <a className="cta" aria-disabled={blocked} onClick={guard} href={make}>
            첫 콘텐츠 만들기
          </a>
        </div>
      )}
      {!!items?.length && (
        <ul className="gallery">
          {items.map(item => {
            const p = item.project!,
              cover = artwork(p.slides[0], p, 0);
            return (
              <li key={item.id}>
                <a
                  aria-disabled={blocked}
                  onClick={guard}
                  href={studioLink({ clientId, projectId: p.id })}
                >
                  <img src={cover.url} alt={p.slides[0]?.headline ?? ''} loading="lazy" />
                  <span className="gallery-meta">
                    <span className="gallery-status">
                      {statusLabel[item.status] ?? item.status}
                    </span>
                    <span>{p.slides.length}장</span>
                  </span>
                  <b>{p.idea || item.title}</b>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
