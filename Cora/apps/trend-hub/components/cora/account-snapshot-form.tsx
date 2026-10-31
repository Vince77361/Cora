'use client';
// 계정 자료 입력(JSON 대신): 계정 정보 칸 + 게시물 줄(직접 입력 또는 시트에서 복사해 붙여 넣기).
import React, { useState } from 'react';
import { platforms, type AccountSnapshot } from '@/lib/cora/strategy-model';
import {
  FORMATS,
  PASTE_COLUMNS,
  emptyPost,
  rowsFromPaste,
  snapshotFromForm,
  type PostRow,
  type SnapshotForm,
} from '@/lib/cora/account-snapshot-form';

const PLATFORM_LABEL: Record<string, string> = {
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
};
const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const monthAgo = () =>
  new Date(Date.now() + 9 * 3600_000 - 30 * 86400_000).toISOString().slice(0, 10);

export function AccountSnapshotForm({
  disabled,
  onSave,
}: {
  disabled: boolean;
  onSave: (s: AccountSnapshot) => Promise<void>;
}) {
  const [f, setF] = useState<SnapshotForm>({
    platform: 'instagram',
    handle: '',
    accountType: 'business',
    source: 'owner_export',
    start: monthAgo(),
    end: today(),
    theme: '',
    followers: '',
    posts: [emptyPost()],
  });
  const [paste, setPaste] = useState(''),
    [error, setError] = useState('');
  const pub = f.source === 'public_observation';
  const setPost = (i: number, p: Partial<PostRow>) =>
    setF({ ...f, posts: f.posts.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  const cols: [keyof PostRow, string, string][] = [
    ['date', '게시 날짜', '2026-10-01'],
    ['url', '링크', 'https://…'],
    ['likes', '좋아요', ''],
    ['comments', '댓글', ''],
    ['views', '조회', ''],
    ['shares', '공유', ''],
    ...(pub
      ? []
      : ([
          ['saves', '저장', ''],
          ['reach', '도달', ''],
        ] as [keyof PostRow, string, string][])),
    ['topic', '주제(선택)', ''],
  ];
  async function save() {
    setError('');
    try {
      await onSave(snapshotFromForm(f));
      setF({ ...f, posts: [emptyPost()] });
      setPaste('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section aria-label="계정 자료 입력">
      <h2>계정 자료 넣기</h2>
      <p className="muted">
        숫자를 칸에 적거나, 엑셀·구글 시트에서 게시물 줄을 복사해 붙여 넣으세요. 공식 연결을 하면 이
        작업 없이 자동으로 가져와요.
      </p>
      <div className="snapshot-grid">
        <label>
          플랫폼
          <select
            value={f.platform}
            disabled={disabled}
            onChange={e => setF({ ...f, platform: e.target.value as SnapshotForm['platform'] })}
          >
            {platforms.map(p => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label>
          계정 이름
          <input
            value={f.handle}
            maxLength={100}
            disabled={disabled}
            placeholder="@cafe_haru"
            onChange={e => setF({ ...f, handle: e.target.value })}
          />
        </label>
        <label>
          계정 종류
          <select
            value={f.accountType}
            disabled={disabled}
            onChange={e =>
              setF({ ...f, accountType: e.target.value as SnapshotForm['accountType'] })
            }
          >
            <option value="business">비즈니스</option>
            <option value="creator">크리에이터</option>
            <option value="personal">개인</option>
          </select>
        </label>
        <label>
          자료 출처
          <select
            value={f.source}
            disabled={disabled}
            onChange={e => setF({ ...f, source: e.target.value as SnapshotForm['source'] })}
          >
            <option value="owner_export">내 계정 통계(앱의 인사이트에서 봄)</option>
            <option value="public_observation">남의 계정 공개 숫자(화면에서 보고 적음)</option>
          </select>
        </label>
        <label>
          분석 시작일
          <input
            type="date"
            value={f.start}
            disabled={disabled}
            onChange={e => setF({ ...f, start: e.target.value })}
          />
        </label>
        <label>
          분석 종료일
          <input
            type="date"
            value={f.end}
            disabled={disabled}
            onChange={e => setF({ ...f, end: e.target.value })}
          />
        </label>
        <label>
          비교에 쓸 주제 태그
          <input
            value={f.theme}
            maxLength={100}
            disabled={disabled}
            placeholder="예: 카페 신메뉴"
            onChange={e => setF({ ...f, theme: e.target.value })}
          />
        </label>
        <label>
          팔로워(선택)
          <input
            inputMode="numeric"
            value={f.followers}
            disabled={disabled}
            placeholder="예: 1,240"
            onChange={e => setF({ ...f, followers: e.target.value })}
          />
        </label>
      </div>
      <h3>게시물 {f.posts.filter(p => p.url.trim()).length}개</h3>
      <div className="snapshot-posts">
        {f.posts.map((p, i) => (
          <div key={i} className="snapshot-post" role="group" aria-label={`${i + 1}번째 게시물`}>
            {cols.map(([k, label, ph]) => (
              <label key={k}>
                {label}
                <input
                  value={p[k]}
                  disabled={disabled}
                  placeholder={ph}
                  inputMode={
                    ['likes', 'comments', 'views', 'shares', 'saves', 'reach'].includes(k)
                      ? 'numeric'
                      : undefined
                  }
                  onChange={e => setPost(i, { [k]: e.target.value })}
                />
              </label>
            ))}
            <label>
              형식
              <select
                value={p.format}
                disabled={disabled}
                onChange={e => setPost(i, { format: e.target.value })}
              >
                {FORMATS.map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={disabled || f.posts.length <= 1}
              onClick={() => setF({ ...f, posts: f.posts.filter((_, k) => k !== i) })}
            >
              빼기
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        disabled={disabled || f.posts.length >= 500}
        onClick={() => setF({ ...f, posts: [...f.posts, emptyPost()] })}
      >
        ＋ 게시물 줄 추가
      </button>
      <details>
        <summary>시트에서 한꺼번에 붙여 넣기</summary>
        <p className="muted">
          열 순서: {PASTE_COLUMNS.join(' · ')}. 엑셀·구글 시트에서 칸을 골라 복사한 뒤 붙여
          넣으세요.
        </p>
        <textarea
          aria-label="시트에서 복사한 게시물 줄"
          rows={4}
          value={paste}
          disabled={disabled}
          onChange={e => setPaste(e.target.value)}
        />
        <button
          type="button"
          disabled={disabled || !paste.trim()}
          onClick={() => {
            const rows = rowsFromPaste(paste);
            setF({
              ...f,
              posts: [...f.posts.filter(p => p.url.trim() || p.date.trim()), ...rows],
            });
            setPaste('');
          }}
        >
          게시물 줄로 넣기
        </button>
      </details>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <button
        className="primary"
        disabled={disabled || !f.handle.trim()}
        onClick={() => void save()}
      >
        계정 자료 확인·저장
      </button>
    </section>
  );
}
