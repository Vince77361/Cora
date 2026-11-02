// /video 페이지의 영상 편집기 화면 시작점.
'use client';
import { videoListHref } from '@/lib/navigation/navigation-model';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { SourcePicker } from './source-picker';
import { ShortsMaker } from './shorts-maker';
import { useCallback, useEffect, useState } from 'react';
import { NleEditor } from './nle/editor';
import type { OpenDoc, AudioItem } from './nle/types';
import { apiFetch } from '@/lib/api/client';
import { useSession } from '@/hooks/use-session';
import { useClients } from '@/features/brands';

type DocMeta = {
  id: string;
  title: string;
  templateId: string;
  version: number;
  updatedAt: string;
};
type Inbox = {
  clientId: string;
  clientName: string;
  requestId: string;
  requestVersion: number;
  title: string;
  count: number;
  slideCount: number;
};
type State = {
  docs: DocMeta[];
  inbox: Inbox[];
  doc: OpenDoc | null;
  audio: AudioItem[];
  photoLibrary?: number;
};
/** 영상 편집 화면의 서버 호출. 오류는 ApiError(.status·.message)로 던진다. */
export const api = <T,>(url: string, data?: unknown): Promise<T> =>
  apiFetch<T>(url, data === undefined ? {} : { json: data });

/** /video: AI로 만들기(영상 유형부터) 또는 내 영상 자르기 → 장면 편집 → 렌더 → 내려받기. 템플릿으로 만들기는 10/27에 없앴다. */
export function VideoEditorApp() {
  const [clientId, setClientId] = useState(''),
    [newMode, setNewMode] = useState<'ai' | 'edit'>('ai'),
    [state, setState] = useState<State | null>(null),
    [view, setView] = useState<'list' | 'new' | 'edit'>('list'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [needsLogin, setNeedsLogin] = useState(false);
  const load = useCallback(async (id?: string) => {
    try {
      const v = await api<State>(
        '/api/cora/video-editor' + (id ? `?id=${encodeURIComponent(id)}` : '')
      );
      setState(v);
      setView(id ? 'edit' : 'list');
      setError('');
    } catch (e) {
      if ((e as { status?: number }).status === 401) setNeedsLogin(true);
      else setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search),
      id = q.get('id') ?? undefined;
    setClientId(q.get('clientId') ?? '');
    void load(id).then(() => {
      if (!id && q.get('new') === '1') setView('new');
    });
  }, [load]);
  // 메뉴의 브랜드 이름·만들기 표시를 맞춘다.
  const userId = useSession().data?.user?.id;
  const clientsQuery = useClients(userId);
  const clientName = clientsQuery.data?.find(x => x.id === clientId)?.name ?? '';
  useCoraNavigationScope({
    clientId: clientId || null,
    name: clientName,
    section: 'content',
    blocked: false,
  });
  const open = (id: string) => {
    window.history.replaceState(null, '', `/video?id=${encodeURIComponent(id)}`);
    void load(id);
  };
  async function run(f: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (needsLogin)
    return (
      <main className="vedit-page">
        <div className="vedit-wrap">
          <section className="vedit-panel">
            <h1>영상 제작</h1>
            <p>먼저 Cora에 로그인해 주세요.</p>
            <a className={`vedit-btn vedit-primary`} href="/studio">
              로그인하러 가기
            </a>
          </section>
        </div>
      </main>
    );
  return (
    <main className="vedit-page">
      <div className="vedit-wrap">
        <header className="vedit-top">
          <div>
            <h1>영상 제작</h1>
            <p className="vedit-muted">
              AI로 사진 릴스나 정보 전달 영상을 만들거나, 내 영상을 잘라 편집해 MP4로 받아요.
            </p>
          </div>
          <div className="vedit-row">
            <a
              className="vedit-btn"
              href={'/prepare' + (clientId ? '?clientId=' + encodeURIComponent(clientId) : '')}
            >
              ← 만들기로
            </a>
            <a
              className="vedit-btn"
              href={'/studio' + (clientId ? '?clientId=' + encodeURIComponent(clientId) : '')}
            >
              카드뉴스 만들기
            </a>
            {view !== 'list' && (
              <button
                className="vedit-btn"
                onClick={() => {
                  window.history.replaceState(null, '', '/video');
                  void load();
                }}
              >
                내 영상 목록
              </button>
            )}
            {view !== 'new' && (
              <button className={`vedit-btn vedit-primary`} onClick={() => setView('new')}>
                새 영상 만들기
              </button>
            )}
          </div>
        </header>
        {error && (
          <p role="alert" className="vedit-error">
            {error}
          </p>
        )}
        {!state && !error && <p className="vedit-muted">불러오는 중…</p>}
        {state && view === 'list' && state.inbox.length > 0 && (
          <section className="vedit-panel" aria-label="제작 요청함">
            <h2>제작 요청함에서 받기</h2>
            <p className="vedit-muted">
              Cora에서 고정한 짧은 영상 기획입니다. 받으면 기획대로 장면을 채운 초안이 만들어지고,
              다 고친 뒤 결과로 제출합니다.
            </p>
            <div className="vedit-tableWrap">
              <table className="vedit-list">
                <thead>
                  <tr>
                    <th>브랜드</th>
                    <th>기획</th>
                    <th>영상·장면</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {state.inbox.map(r => (
                    <tr key={r.requestId}>
                      <td>{r.clientName}</td>
                      <td>{r.title}</td>
                      <td>
                        {r.count}개 · 장면 {r.slideCount}
                      </td>
                      <td>
                        <button
                          className={`vedit-btn vedit-primary`}
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              const v = await api<{ docs: { id: string }[] }>(
                                '/api/cora/video-editor',
                                {
                                  action: 'claim-request',
                                  clientId: r.clientId,
                                  requestId: r.requestId,
                                  requestVersion: r.requestVersion,
                                }
                              );
                              open(v.docs[0].id);
                            })
                          }
                        >
                          받아서 영상 만들기
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        {state && view === 'list' && (
          <section className="vedit-panel">
            <h2>내 영상</h2>
            {!state.docs.length ? (
              <p>
                아직 만든 영상이 없습니다.{' '}
                <button className="vedit-btn" onClick={() => setView('new')}>
                  새 영상 만들기
                </button>
              </p>
            ) : (
              <div className="vedit-tableWrap">
                <table className="vedit-list">
                  <thead>
                    <tr>
                      <th>제목</th>
                      <th>저장본</th>
                      <th>수정</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.docs.map(d => (
                      <tr key={d.id}>
                        <td>{d.title}</td>
                        <td>v{d.version}</td>
                        <td>{new Date(d.updatedAt).toLocaleString('ko-KR')}</td>
                        <td>
                          <button className="vedit-btn" onClick={() => open(d.id)}>
                            열기
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
        {state && view === 'new' && (
          <div className="vedit-row" role="tablist" aria-label="만드는 방법">
            <button
              type="button"
              role="tab"
              aria-selected={newMode === 'ai'}
              className={`vedit-btn vedit-tab`}
              onClick={() => setNewMode('ai')}
            >
              ✦ AI로 영상 만들기
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={newMode === 'edit'}
              className={`vedit-btn vedit-tab`}
              onClick={() => setNewMode('edit')}
            >
              내 영상 자르기·편집
            </button>
          </div>
        )}
        {state && view === 'new' && newMode === 'ai' && (
          <ShortsMaker clientId={clientId} busy={busy} onOpen={open} />
        )}
        {state && view === 'new' && newMode === 'edit' && (
          <SourcePicker clientId={clientId} busy={busy} onOpen={open} />
        )}
        {/* 편집 화면은 창 전체를 덮는다(뷰어·타임라인·속성 패널). 저장해도 다시 그리지 않도록 문서 id로만 구분한다. */}
        {state && view === 'edit' && state.doc && (
          <NleEditor
            key={state.doc.meta.id}
            open={state.doc}
            audio={state.audio}
            onChanged={() => load(state.doc!.meta.id)}
            onClose={() => {
              // 메뉴의 결과 화면(영상 탭)으로 돌아간다. 옛 '내 영상' 표는 쓰지 않는다.
              window.location.href = videoListHref(clientId);
            }}
          />
        )}
      </div>
    </main>
  );
}
