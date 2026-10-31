'use client';
// '더보기' 서랍: 내보낸 파일, 저장본 기록, 브랜드 자료 대조, 결과함 제출. 편집 화면 밖의 일을 한곳에 접어 둔다.
import { useState } from 'react';
import type { OpenDoc, Render } from './types';
import {
  chapters,
  chapterProblem,
  chapterText,
  type Chapter,
} from '@/features/video/utils/chapters';

export type DrawerKind = 'files' | 'versions' | 'facts' | 'submit';
type Finding = { scene: number; where: string; value: string; expected?: string; message: string };
const TITLES: Record<DrawerKind, string> = {
  files: '내보낸 파일',
  versions: '저장본 기록',
  facts: '브랜드 자료와 대조',
  submit: '제작 요청에 결과 제출',
};
const QUALITY = { high: '높음', standard: '보통', small: '작게' } as const;

export function Drawer({
  kind,
  open,
  dirty,
  busy,
  onClose,
  act,
  post,
  fileUrl,
  onPickScene,
  onChanged,
}: {
  kind: DrawerKind;
  open: OpenDoc;
  dirty: number;
  busy: string;
  onClose: () => void;
  act: (label: string, f: () => Promise<void>) => Promise<void>;
  post: (d: Record<string, unknown>) => Promise<Record<string, unknown>>;
  fileUrl: (r: Render, kind: 'mp4' | 'srt' | 'manifest' | 'gif', inline?: boolean) => string;
  onPickScene: (i: number) => void;
  onChanged: () => Promise<void> | void;
}) {
  const [material, setMaterial] = useState(''),
    [findings, setFindings] = useState<Finding[] | null>(null);
  const preview = open.renders.find(r => r.kind === 'preview');
  // 롱폼 챕터(잘 된 영상의 특징 L3): 최근 MP4 기록의 실제 시각을 쓰고, 없으면 저장본 장면 길이로 어림한다.
  const est = chapters(open.doc),
    [copied, setCopied] = useState('');
  const copyChapters = async () => {
    let list: Chapter[] = est.list,
      exact = false;
    const last = open.renders.find(r => r.kind === 'final' && !r.stale);
    if (last)
      try {
        const m = (await (await fetch(fileUrl(last, 'manifest', true))).json()) as {
          chapters?: Chapter[];
        };
        if (Array.isArray(m.chapters) && m.chapters.length) {
          list = m.chapters;
          exact = true;
        }
      } catch {}
    try {
      await navigator.clipboard.writeText(chapterText(list));
      setCopied(
        exact
          ? 'MP4 시각으로 복사했어요. 유튜브 설명란에 붙여 넣으세요.'
          : '저장본 길이로 어림해 복사했어요. MP4를 만든 뒤 다시 복사하면 정확해요.'
      );
    } catch {
      setCopied('복사하지 못했어요. 아래 글을 직접 골라 복사해 주세요.');
    }
  };
  const saveFirst = dirty > 0 && (
    <p className="nle-warn">저장하지 않은 변경 {dirty}곳이 있어요. 저장한 뒤에 할 수 있어요.</p>
  );
  return (
    <div
      className="nle-drawerScrim"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="nle-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={TITLES[kind]}
        onKeyDown={e => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <header>
          <h2>{TITLES[kind]}</h2>
          <button
            type="button"
            className="nle-iconBtn"
            aria-label="닫기"
            onClick={onClose}
            autoFocus
          >
            ✕
          </button>
        </header>
        {kind === 'files' && (
          <>
            {!open.renders.length ? (
              <p className="nle-note">
                아직 만든 파일이 없어요. 위쪽 &lsquo;MP4 내보내기&rsquo;에서 만들 수 있어요.
              </p>
            ) : (
              <ul className="nle-files">
                {open.renders.map(r => (
                  <li key={r.id}>
                    <div>
                      <b>
                        {r.kind === 'final' ? 'MP4' : '미리 보기'}
                        {r.export &&
                        (r.export.scale !== 1 ||
                          r.export.fps !== 30 ||
                          r.export.quality !== 'standard')
                          ? ` · ${Math.round(r.export.scale * 100)}% · ${r.export.fps}fps · ${QUALITY[r.export.quality]}`
                          : ''}
                      </b>
                      <small>
                        저장본 v{r.version} · {r.seconds}초 ·{' '}
                        {new Date(r.createdAt).toLocaleString('ko-KR', {
                          month: 'long',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {r.stale ? ' · 지금 저장본과 다름' : ''}
                      </small>
                    </div>
                    <div className="nle-row">
                      <a className="nle-btn" href={fileUrl(r, 'mp4')}>
                        MP4
                      </a>
                      <a className="nle-btn" href={fileUrl(r, 'srt')}>
                        자막
                      </a>
                      <a className="nle-btn" href={fileUrl(r, 'manifest')}>
                        기록
                      </a>
                      {r.export?.format === 'gif' && (
                        <a className="nle-btn" href={fileUrl(r, 'gif')}>
                          GIF
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <h3>서버에서 미리 렌더</h3>
            <p className="nle-note">
              뷰어는 브라우저에서 그린 모습입니다. 음성·효과음·정확한 색까지 들어간 화면을
              확인하려면 540px로 미리 렌더하세요.
            </p>
            {saveFirst}
            <button
              type="button"
              className="nle-btn"
              disabled={!!busy || dirty > 0}
              onClick={() =>
                act('preview', async () => {
                  await post({
                    action: 'render',
                    version: open.meta.version,
                    kind: 'preview',
                    confirm: true,
                  });
                  await onChanged();
                })
              }
            >
              {busy === 'preview' ? '미리 렌더 중…' : '미리 보기 렌더(540px)'}
            </button>
            {preview && (
              <video
                className="nle-drawerVideo"
                controls
                src={fileUrl(preview, 'mp4', true)}
                key={preview.id}
              />
            )}
            {open.doc.format !== 'short' && (
              <>
                <h3>유튜브 챕터</h3>
                {!est.list.length ? (
                  <p className="nle-note">
                    장면 설정에서 &lsquo;챕터 제목&rsquo;을 달면 유튜브 설명란에 붙여 넣을 챕터
                    목록을 만들어요(0:00부터, 3개 이상, 챕터마다 10초 이상).
                  </p>
                ) : (
                  <>
                    <pre className="nle-note" style={{ whiteSpace: 'pre-wrap' }}>
                      {chapterText(est.list)}
                    </pre>
                    {chapterProblem(est.list, est.total) && (
                      <p className="nle-warn">{chapterProblem(est.list, est.total)}</p>
                    )}
                    <button type="button" className="nle-btn" onClick={() => void copyChapters()}>
                      챕터 목록 복사
                    </button>
                    {copied && (
                      <p className="nle-note" role="status">
                        {copied}
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        {kind === 'versions' && (
          <>
            {saveFirst}
            <ul className="nle-files">
              {open.versions.map(v => (
                <li key={v.version}>
                  <div>
                    <b>
                      v{v.version}
                      {v.version === open.meta.version ? ' (지금)' : ''}
                    </b>
                    <small>
                      {v.note} ·{' '}
                      {new Date(v.createdAt).toLocaleString('ko-KR', {
                        month: 'long',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </small>
                  </div>
                  {v.version !== open.meta.version && (
                    <button
                      type="button"
                      className="nle-btn"
                      disabled={!!busy || dirty > 0}
                      onClick={() =>
                        act('restore', async () => {
                          await post({
                            action: 'restore',
                            version: v.version,
                            expectedVersion: open.meta.version,
                          });
                          await onChanged();
                        })
                      }
                    >
                      되돌리기
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {kind === 'facts' && (
          <>
            <p className="nle-note">
              가격·시간·날짜·단위가 브랜드 자료와 다르면 알려 줍니다. 브랜드 지식이 있으면 비워 둬도
              됩니다.
            </p>
            <label className="nle-field">
              <span>대조할 자료 (선택)</span>
              <textarea
                rows={4}
                value={material}
                onChange={e => setMaterial(e.target.value)}
                placeholder="예: 라떼 4,500원. 평일 11:30~14:00."
              />
            </label>
            {saveFirst}
            <button
              type="button"
              className="nle-btn"
              disabled={!!busy || dirty > 0}
              onClick={() =>
                act('facts', async () => {
                  const r = await post({ action: 'fact-check', material });
                  setFindings(r.findings as Finding[]);
                })
              }
            >
              저장본 대조하기
            </button>
            {findings &&
              (findings.length ? (
                <ul className="nle-files">
                  {findings.map((f, i) => (
                    <li key={i}>
                      <div>
                        <b>
                          {f.value}
                          {f.expected ? ` → ${f.expected}` : ''}
                        </b>
                        <small>{f.message}</small>
                      </div>
                      <button
                        type="button"
                        className="nle-btn"
                        onClick={() => onPickScene(f.scene)}
                      >
                        장면 {f.scene + 1}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="nle-ok">다른 값을 찾지 못했습니다.</p>
              ))}
          </>
        )}
        {kind === 'submit' && open.meta.handoff && (
          <>
            <p className="nle-note">
              이 영상은 제작 요청함 요청의 {open.meta.handoff.index + 1}/{open.meta.handoff.count}
              번째 영상입니다. 제출하면 저장본의 장면·자막이 Cora 결과함에 편집 초안으로 들어갑니다.
              렌더한 파일이나 게시 승인이 아닙니다.
            </p>
            {saveFirst}
            <button
              type="button"
              className={`nle-btn nle-primary`}
              disabled={!!busy || dirty > 0}
              onClick={() =>
                act('submit', async () => {
                  await post({ action: 'submit-request', confirm: true });
                  await onChanged();
                  onClose();
                })
              }
            >
              {busy === 'submit' ? '제출 중…' : '결과함에 제출'}
            </button>
          </>
        )}
      </aside>
    </div>
  );
}
