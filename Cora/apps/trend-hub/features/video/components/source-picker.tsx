'use client';
// 긴 영상 자르기 편집 시작(교수님 10/26): 새로 올리거나, 전에 올린 영상·Cora에서 만든 영상(MP4)을 불러와 통째로 한 장면에 깔고 편집기로 연다.
import React, { useEffect, useState } from 'react';
import s from './editor.module.css';
import { api } from './app';
import { uploadVideo } from '../utils/upload';

type Source = {
  id: string;
  name: string;
  status: string;
  duration: number;
  size: number;
  width: number;
  height: number;
  hasAudio: boolean;
  createdAt?: string;
};
type Made = {
  id: string;
  title: string;
  seconds: number;
  final: { id: string; version: number; stale: boolean } | null;
};
const time = (sec: number) => {
  const t = Math.round(sec),
    h = Math.floor(t / 3600),
    m = Math.floor((t % 3600) / 60),
    x = t % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(x).padStart(2, '0');
};
const mb = (n: number) => `${Math.round(n / 1024 / 1024)}MB`;

export function SourcePicker({
  clientId,
  busy,
  onOpen,
}: {
  clientId: string;
  busy: boolean;
  onOpen: (id: string) => void;
}) {
  const [sources, setSources] = useState<Source[] | null>(null),
    [made, setMade] = useState<Made[]>([]),
    [work, setWork] = useState(''),
    [error, setError] = useState('');
  const load = async () => {
    try {
      const v = await api<{ sources: Source[] }>('/api/cora/video-sources');
      setSources(v.sources.filter(x => x.status === 'ready'));
      const l = (await (
        await fetch('/api/cora/video-editor?library=1', { cache: 'no-store' })
      ).json()) as { videos?: Made[] };
      setMade((l.videos ?? []).filter(x => x.final && !x.final.stale));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const step = async (label: string, f: () => Promise<void>) => {
    setWork(label);
    setError('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWork('');
    }
  };
  const start = (sourceId: string, title?: string) =>
    step('편집 화면을 여는 중…', async () => {
      const v = await api<{ doc: { meta: { id: string } } }>('/api/cora/video-editor', {
        action: 'video-create',
        sourceId,
        ...(title ? { title } : {}),
        ...(clientId ? { clientId } : {}),
      });
      onOpen(v.doc.meta.id);
    });
  const disabled = busy || !!work;
  return (
    <section className={s.panel} aria-label="내 영상 자르기·편집">
      <h2>내 영상 자르기·편집</h2>
      <p className={s.muted}>
        긴 영상을 통째로 불러와 자르고 이어 붙인 뒤 MP4로 내보내요. 길이 제한이 없고(원본
        4시간·200MB까지), 원본 소리도 그대로 들어가요. 편집기에서 재생 위치를 놓고 <b>S</b> 나누기,{' '}
        <b>Q</b> 앞 자르기, <b>W</b> 뒤 자르기, <b>Delete</b> 장면 지우기.
      </p>
      <label className={s.field}>
        새 영상 올리기 (mp4·mov·webm, 200MB 이하)
        <input
          type="file"
          accept="video/mp4,video/quicktime,video/webm"
          disabled={disabled}
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void step('올리는 중 0%', async () => {
              const v = await uploadVideo(f, p => setWork(`올리는 중 ${p}%`));
              setWork('편집 화면을 여는 중…');
              const d = await api<{ doc: { meta: { id: string } } }>('/api/cora/video-editor', {
                action: 'video-create',
                sourceId: v.id,
                ...(clientId ? { clientId } : {}),
              });
              onOpen(d.doc.meta.id);
            });
          }}
        />
      </label>
      {work && (
        <p className={s.muted} role="status">
          {work}
        </p>
      )}
      {error && (
        <p role="alert" className={s.danger}>
          {error}
        </p>
      )}
      <h3>전에 올린 영상</h3>
      {!sources ? (
        <p className={s.muted}>불러오는 중…</p>
      ) : !sources.length ? (
        <p className={s.muted}>아직 올린 영상이 없어요.</p>
      ) : (
        <ul style={{ display: 'grid', gap: 8, padding: 0, listStyle: 'none' }}>
          {sources.map(x => (
            <li key={x.id} className={s.row} style={{ justifyContent: 'space-between' }}>
              <span>
                <b>{x.name}</b>{' '}
                <small className={s.muted}>
                  {time(x.duration)} · {x.width}×{x.height} · {mb(x.size)}
                  {x.hasAudio ? '' : ' · 소리 없음'}
                </small>
              </span>
              <button
                type="button"
                className={`${s.btn} ${s.primary}`}
                disabled={disabled}
                onClick={() => void start(x.id)}
              >
                이 영상으로 편집
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3>Cora에서 만든 영상</h3>
      {!made.length ? (
        <p className={s.muted}>MP4로 내보낸 영상이 여기에 나와요.</p>
      ) : (
        <ul style={{ display: 'grid', gap: 8, padding: 0, listStyle: 'none' }}>
          {made.map(x => (
            <li key={x.id} className={s.row} style={{ justifyContent: 'space-between' }}>
              <span>
                <b>{x.title}</b>{' '}
                <small className={s.muted}>
                  {time(x.seconds)} · v{x.final!.version} MP4
                </small>
              </span>
              <button
                type="button"
                className={s.btn}
                disabled={disabled}
                onClick={() =>
                  void step('영상을 원본으로 가져오는 중…', async () => {
                    const r = await api<{ source: { id: string } }>('/api/cora/video-editor', {
                      action: 'render-to-source',
                      id: x.id,
                      renderId: x.final!.id,
                    });
                    await load();
                    setWork('편집 화면을 여는 중…');
                    const d = await api<{ doc: { meta: { id: string } } }>(
                      '/api/cora/video-editor',
                      {
                        action: 'video-create',
                        sourceId: r.source.id,
                        title: `${x.title} 편집`,
                        ...(clientId ? { clientId } : {}),
                      }
                    );
                    onOpen(d.doc.meta.id);
                  })
                }
              >
                불러와 다시 편집
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
