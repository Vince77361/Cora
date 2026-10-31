'use client';
// 작업 16 첫 사용 안내 화면: 다섯 단계 체크 목록, 다음 할 일 버튼, 닫기. 완료 여부는 저장된 자료로 판단한다.
import React, { useEffect, useState } from 'react';
import {
  firstUseSteps,
  nextFirstUseStep,
  firstDownloadKey,
  firstUseHiddenKey,
  FIRST_USE_DRAFT_NOTE,
} from '@/lib/cora/first-use';

export function FirstUseGuide({
  userId,
  hasBrand,
  hasBrief,
}: {
  userId: string;
  hasBrand: boolean;
  hasBrief: boolean;
}) {
  const [projects, setProjects] = useState<{ version: number }[] | null>(null),
    [downloaded, setDownloaded] = useState(false),
    [hidden, setHidden] = useState(true);
  useEffect(() => {
    let live = true;
    try {
      setHidden(localStorage.getItem(firstUseHiddenKey(userId)) === '1');
      setDownloaded(localStorage.getItem(firstDownloadKey(userId)) === '1');
    } catch {
      setHidden(false);
    }
    fetch('/api/cora/projects', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(v => {
        if (live) setProjects(v?.projects ?? []);
      })
      .catch(() => {
        if (live) setProjects([]);
      });
    return () => {
      live = false;
    };
  }, [userId]);
  if (hidden || !projects) return null;
  const steps = firstUseSteps({
      hasBrand,
      hasBrief,
      projectCount: projects.length,
      editedProject: projects.some(p => p.version >= 2),
      downloaded,
    }),
    next = nextFirstUseStep(steps),
    done = steps.filter(s => s.done).length;
  const close = () => {
    setHidden(true);
    try {
      localStorage.setItem(firstUseHiddenKey(userId), '1');
    } catch {
      /* 이 브라우저에서만 닫힘 */
    }
  };
  return (
    <section className="first-use" aria-label="처음 사용 안내">
      <div className="first-use-head">
        <div>
          <h2>
            브랜드 등록부터 첫 카드 다운로드까지 · {done}/{steps.length}
          </h2>
        </div>
        <button type="button" onClick={close}>
          안내 닫기
        </button>
      </div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.id} className={s.done ? 'done' : next?.id === s.id ? 'next' : ''}>
            <span className="first-use-no">{s.done ? '✓' : i + 1}</span>
            <div>
              <b>{s.title}</b>
              <p>{s.hint}</p>
            </div>
            {!s.done && (
              <a href={s.href} className={next?.id === s.id ? 'primary' : ''}>
                {s.action}
              </a>
            )}
          </li>
        ))}
      </ol>
      {!next && (
        <p role="status">
          다섯 단계를 모두 마쳤어요. 이제 <a href="/video?new=1">영상</a>과{' '}
          <a href="/studio?view=weekly">주간 묶음</a>도 만들어 보세요.
        </p>
      )}
      <small className="muted">{FIRST_USE_DRAFT_NOTE}</small>
    </section>
  );
}
