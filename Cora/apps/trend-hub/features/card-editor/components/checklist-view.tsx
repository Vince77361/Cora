'use client';
// D78 점검표 화면: 여섯 줄, 통과·미통과와 이유.
import React from 'react';
import type { Draft } from '@/features/card-editor/utils/model';
import { checklist } from '@/features/card-editor/utils/checklist';

export function ChecklistView({ draft, version }: { draft: Draft; version?: number }) {
  const rows = checklist(draft),
    failed = rows.filter(r => !r.pass).length;
  return (
    <div className="checklist" role="region" aria-label="점검표">
      <b>
        점검표{version ? ` · 저장본 v${version}` : ''} ·{' '}
        {failed ? `미통과 ${failed}줄` : '모두 통과'}
      </b>
      <ul>
        {rows.map(r => (
          <li key={r.id} className={r.pass ? 'pass' : 'fail'}>
            <span>{r.pass ? '통과' : '미통과'}</span> <b>{r.label}</b> · {r.detail}
          </li>
        ))}
      </ul>
      <small>저장은 막지 않아요. 미통과 줄은 게시 전에 사람이 확인해 주세요.</small>
    </div>
  );
}
