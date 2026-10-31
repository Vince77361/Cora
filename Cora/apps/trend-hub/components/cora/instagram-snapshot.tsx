'use client';
import { Note } from './note';
import { useEffect, useState } from 'react';
import type { ClientAccountBinding } from '@/lib/cora/client-accounts';
import type { InstagramPreview } from '@/lib/cora/instagram-snapshot';
import { postMetricText } from '@/features/instagram-insights';
import { GatedButton, firstGate } from './gated-button';
import { igQuotaMessage, type IgQuota } from '@/lib/cora/ig-quota';
export function InstagramSnapshotImport({
  actorId,
  clientId,
  version,
  blocked,
  owner,
  onSaved,
}: {
  actorId: string;
  clientId: string;
  version: number;
  blocked: boolean;
  owner: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const [binding, setBinding] = useState<ClientAccountBinding | null>(null),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [preview, setPreview] = useState<InstagramPreview | null>(null);
  const [quota, setQuota] = useState<IgQuota | null>(null);
  useEffect(() => {
    let live = true;
    void request('instagram-quota', {})
      .then(v => {
        if (live) setQuota(v.quota);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [clientId, actorId]);
  const [start, setStart] = useState(''),
    [end, setEnd] = useState(''),
    [theme, setTheme] = useState(''),
    [limit, setLimit] = useState(20);
  useEffect(() => {
    let live = true;
    fetch('/api/cora/client-accounts?clientId=' + encodeURIComponent(clientId), {
      cache: 'no-store',
    })
      .then(async r => {
        const v = await r.json();
        if (!r.ok) throw new Error(v.error);
        if (live) {
          setBinding(v.binding);
          setLoaded(true);
        }
      })
      .catch(e => {
        if (live) {
          setMessage(e.message);
          setLoaded(true);
        }
      });
    return () => {
      live = false;
    };
  }, [clientId, actorId]);
  useEffect(() => {
    setPreview(null);
  }, [version, start, end, theme, limit, blocked]);
  async function request(action: string, extra: Record<string, unknown>) {
    const r = await fetch('/api/cora/strategy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, actorId, clientId, version, ...extra }),
      }),
      v = await r.json();
    if (!r.ok) throw new Error(v.error ?? '요청 실패');
    return v;
  }
  async function act(run: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await run();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '자료 요청 실패');
    } finally {
      setBusy(false);
    }
  }
  const disabled = blocked || busy || !owner || !binding?.active;
  return (
    <section aria-label="연결 계정 자료 가져오기">
      <h2>연결한 Instagram에서 진단 자료 가져오기</h2>
      <p>
        {!loaded
          ? '연결 지정을 확인하고 있습니다.'
          : binding
            ? binding.username + ' · ' + (binding.active ? '연결 지정됨' : '연결 만료')
            : '먼저 연결 상태 화면에서 이 브랜드의 Instagram 계정을 지정해 주세요.'}
      </p>
      <Note>
        <p>
          계정명·팔로워·게시물·좋아요·댓글을 읽습니다. 저장·공유·조회·도달은 아직 수집하지 않습니다.
          게시나 AI 호출은 없습니다.
        </p>
      </Note>
      {blocked && <p role="status">미저장 입력 또는 임시 보관본을 먼저 확인·저장해 주세요.</p>}
      <label>
        분석 시작 (UTC)
        <input
          aria-label="Instagram 분석 시작 UTC"
          type="datetime-local"
          value={start}
          disabled={disabled}
          onChange={e => setStart(e.target.value)}
        />
      </label>
      <label>
        분석 종료 (UTC)
        <input
          aria-label="Instagram 분석 종료 UTC"
          type="datetime-local"
          value={end}
          disabled={disabled}
          onChange={e => setEnd(e.target.value)}
        />
      </label>
      <label>
        비교에 사용할 주제 태그
        <input
          aria-label="Instagram 주제 태그"
          value={theme}
          maxLength={100}
          disabled={disabled}
          onChange={e => setTheme(e.target.value)}
        />
      </label>
      <label>
        가져올 게시물 상한
        <input
          aria-label="Instagram 게시물 상한"
          type="number"
          min={1}
          max={50}
          value={limit}
          disabled={disabled}
          onChange={e => setLimit(Number(e.target.value))}
        />
      </label>
      {quota && (
        <p className="muted">
          이번 달 조회 {quota.used} / 한도 {quota.limit} · 다음 초기화 {quota.resetsOn}
        </p>
      )}
      <GatedButton
        busy={disabled}
        gate={firstGate([
          [!!quota && quota.used >= quota.limit, { reason: quota ? igQuotaMessage(quota) : '' }],
          [
            !start || !end || !theme.trim(),
            { reason: '분석 기간과 주제 태그를 먼저 넣어 주세요.' },
          ],
        ])}
        onClick={() =>
          act(async () => {
            setPreview(null);
            const result = await request('instagram-preview', {
              periodStart: new Date(start + 'Z').toISOString(),
              periodEnd: new Date(end + 'Z').toISOString(),
              timezone: 'UTC',
              theme,
              limit,
              binding: binding && { accountId: binding.accountId, version: binding.version },
            });
            setPreview(result);
            if (result.quota) setQuota(result.quota);
            setMessage('읽은 결과를 검토하세요. 아직 진단에 저장하지 않았습니다.');
          })
        }
      >
        계정 자료 읽고 미리보기
      </GatedButton>
      {preview && (
        <div className="bubble">
          <h3>
            {preview.snapshot.handle} · 읽은 게시물 {preview.snapshot.posts.length}개
          </h3>
          <p>
            팔로워 {preview.snapshot.followers ?? '자료 없음'} · API{' '}
            {preview.snapshot.origin?.apiVersion}
          </p>
          {preview.snapshot.origin?.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
          <details>
            <summary>게시물과 수치 확인</summary>
            {preview.snapshot.posts.map(p => (
              <p key={p.id}>
                <a href={p.url} target="_blank" rel="noreferrer">
                  {p.format} · {p.publishedAt}
                </a>{' '}
                · {postMetricText(p)}
              </p>
            ))}
          </details>
          <p>
            반영하면 이 관측이 첫 진단 대상이 됩니다. 기존 관측·비교 자료·목표·자료·확정 방향은
            보존합니다. 제작에 쓰려면 브리프를 따로 재확정하세요.
          </p>
          <button
            className="primary"
            disabled={disabled}
            onClick={() =>
              act(async () => {
                await request('instagram-accept', { receipt: preview.receipt });
                setPreview(null);
                await onSaved();
                setMessage('공식 수집 기록을 저장했습니다. 진단과 누락 지표를 확인해 주세요.');
              })
            }
          >
            이 수집 결과를 진단에 반영
          </button>
          <button disabled={busy} onClick={() => setPreview(null)}>
            미리보기 닫기
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
