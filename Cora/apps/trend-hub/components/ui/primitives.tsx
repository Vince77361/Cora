// Cora 화면에서 함께 쓰는 작은 부품. 겉모습은 app/cora-theme.css 의 .ui-* 가 맡는다.
// 한 화면에 '제목·설명·동작 → 조건 → 숫자 → 목록 → 접은 안내' 순서로 쌓으면 계층이 저절로 맞는다.
export { Note } from './note';
export { Menu, MenuItem } from './menu';

type Tone = 'neutral' | 'info' | 'success' | 'warn' | 'danger';

/** 구역 카드: 제목·한 줄 설명, 오른쪽에 동작. */
export function Panel({
  title,
  description,
  actions,
  label,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  label?: string;
  children?: React.ReactNode;
}) {
  return (
    <section
      className="ui-panel"
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
    >
      <header className="ui-panel-head">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="ui-panel-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** 조건(필터)을 한 줄로. */
export function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="ui-toolbar">{children}</div>;
}

/** 이름표가 위에 붙는 입력. */
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="ui-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** 큰 숫자 묶음. */
export function Stats({
  items,
}: {
  items: { label: string; value: React.ReactNode; tone?: Tone }[];
}) {
  return (
    <dl className="ui-stats">
      {items.map(i => (
        <div
          key={i.label}
          className={'ui-stat' + (i.tone && i.tone !== 'neutral' ? ' ui-tone-' + i.tone : '')}
        >
          <dt>{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 상태 표시 알약. */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={'ui-badge ui-tone-' + tone}>{children}</span>;
}

/** 목록과 한 줄: 제목·상태 / 보조 정보 / 본문 / 오른쪽 동작. */
export function List({ children }: { children: React.ReactNode }) {
  return <div className="ui-list">{children}</div>;
}
export function ListRow({
  title,
  badge,
  meta,
  children,
  actions,
}: {
  title: React.ReactNode;
  badge?: React.ReactNode;
  meta?: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <article className="ui-row">
      <div className="ui-row-main">
        <div className="ui-row-title">
          <h3>{title}</h3>
          {badge}
        </div>
        {meta && <p className="ui-row-meta">{meta}</p>}
        {children}
      </div>
      {actions && <div className="ui-row-actions">{actions}</div>}
    </article>
  );
}

/** 비어 있을 때. */
export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="ui-empty">{children}</div>;
}

/** 한 단계 아래로 접는 묶음(제목 + 오른쪽 화살표). */
export function Disclosure({
  title,
  children,
  open,
}: {
  title: React.ReactNode;
  children: React.ReactNode;
  open?: boolean;
}) {
  return (
    <details className="ui-disclosure" open={open}>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  );
}

/** '2026-10-15T13:28:13Z' → '10월 15일 오후 10:28'. */
export function shortDateTime(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('ko-KR', {
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}
