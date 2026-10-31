// 작업 17 약관·방침 화면 틀. 조항 내용은 교수님 확정 전 초안이며, 판(버전)을 화면에 적는다.
// 조항은 문단(문자열 또는 여러 문단)·목록·표를 담을 수 있다. 내용은 features/auth/utils/legal-text.ts.
import React from 'react';
import { LEGAL_VERSION } from '@/features/auth/services/consent';
import type { LegalSection } from '@/features/auth/utils/legal-text';
const page = {
  maxWidth: 820,
  margin: '0 auto',
  padding: '36px 22px',
  font: '16px/1.8 var(--font-ui)',
  color: 'hsl(var(--primary-deep))',
} as const;
const list = { listStyle: 'disc', paddingLeft: 22 } as const;
const tableBox = { overflowX: 'auto' } as const;
const table = { borderCollapse: 'collapse', width: '100%', fontSize: 14, lineHeight: 1.6 } as const;
const td = {
  border: '1px solid hsl(var(--border))',
  padding: '6px 10px',
  verticalAlign: 'top',
  textAlign: 'left',
} as const;
export function LegalPage({
  title,
  sections,
  effective,
}: {
  title: string;
  sections: LegalSection[];
  effective?: string;
}) {
  return (
    <main style={page}>
      <p>
        <a href="/studio">← Cora로 돌아가기</a>
      </p>
      <h1>{title}</h1>
      <p style={{ padding: '10px 14px', borderRadius: 12, background: 'hsl(var(--warning-soft))' }}>
        판 {LEGAL_VERSION} · 초안입니다{effective ? ` · 시행일 ${effective}` : ''}. 조항 내용은
        교수님이 확정한 뒤 바뀝니다. 판이 바뀌면 다시 동의를 받습니다.
      </p>
      {sections.map((s, i) => (
        <section key={i}>
          <h2>
            {i + 1}. {s.heading}
          </h2>
          {(s.body == null ? [] : Array.isArray(s.body) ? s.body : [s.body]).map((p, j) => (
            <p key={j}>{p}</p>
          ))}
          {s.table && (
            <div style={tableBox}>
              <table style={table}>
                <thead>
                  <tr>
                    {s.table.head.map((h, j) => (
                      <th key={j} style={{ ...td, background: 'hsl(var(--accent))' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.table.rows.map((r, j) => (
                    <tr key={j}>
                      {r.map((c, k) => (
                        <td key={k} style={td}>
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {s.items && (
            <ul style={list}>
              {s.items.map((it, j) => (
                <li key={j}>{it}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <p>
        <a href="/terms">이용약관</a> · <a href="/privacy">개인정보처리방침</a>
      </p>
    </main>
  );
}
