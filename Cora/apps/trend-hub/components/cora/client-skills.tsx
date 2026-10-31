'use client';
import { useEffect, useRef, useState } from 'react';
import type { ClientSkill, SkillFields } from '@/lib/cora/client-skills';
import {
  requestClientSkill,
  SkillIdentityError,
  type SkillRequest,
  type SkillResult,
} from '@/lib/cora/client-skill-request';
import { requestSkillCards } from '@/lib/cora/skill-card-request';
import type { SkillCardResult } from '@/lib/cora/skill-card-request';
import type { Draft } from '@/lib/cora/model';
import s from './studio.module.css';
const empty: SkillFields = {
  name: '',
  procedure: '',
  template: '',
  prohibited: '',
  checklist: '',
  enabled: true,
};
const pick = (v: ClientSkill): SkillFields => ({
  name: v.name,
  procedure: v.procedure,
  template: v.template,
  prohibited: v.prohibited,
  checklist: v.checklist,
  enabled: v.enabled,
});
type Detail = Extract<SkillResult, { kind: 'read' }>;
type UseView = Extract<SkillResult, { kind: 'read-use' }>;
export function ClientSkillDesk({
  actorId,
  clientId,
  isOwner,
  projectId,
  projectVersion,
  projectDirty,
  blocked,
  onDirtyChange,
  draft,
  instructions,
  onGenerated,
  onBusyChange,
}: {
  actorId: string;
  clientId: string;
  isOwner: boolean;
  projectId?: string;
  projectVersion?: number;
  projectDirty: boolean;
  blocked: boolean;
  onDirtyChange: (v: boolean) => void;
  draft: Draft | null;
  instructions: string;
  onGenerated: (v: SkillCardResult) => void;
  onBusyChange: (v: boolean) => void;
}) {
  const [items, setItems] = useState<ClientSkill[]>([]),
    [selectedId, setSelectedId] = useState(''),
    [selectedVersion, setSelectedVersion] = useState('latest'),
    [detail, setDetail] = useState<Detail | null>(null);
  const [form, setForm] = useState<SkillFields>({ ...empty }),
    [baseline, setBaseline] = useState(JSON.stringify(empty)),
    [useId, setUseId] = useState(''),
    [useView, setUseView] = useState<UseView | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const live = useRef(true),
    pending = useRef(false),
    controller = useRef<AbortController | null>(null),
    generation = useRef(0),
    scope = useRef('');
  const dirty = JSON.stringify(form) !== baseline;
  const key = JSON.stringify({
    actorId,
    clientId,
    isOwner,
    projectId,
    projectVersion,
    projectDirty,
    blocked,
    selectedId,
    selectedVersion,
    form,
    useId,
    draft,
    instructions,
  });
  if (scope.current !== key) {
    scope.current = key;
    generation.current++;
  }
  const context = useRef({
    actorId,
    clientId,
    isOwner,
    projectId,
    projectVersion,
    projectDirty,
    blocked,
  });
  context.current = {
    actorId,
    clientId,
    isOwner,
    projectId,
    projectVersion,
    projectDirty,
    blocked,
  };
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      controller.current?.abort();
      onDirtyChange(false);
      onBusyChange(false);
    };
  }, [onDirtyChange, onBusyChange]);
  useEffect(() => {
    controller.current?.abort();
    setUseView(null);
    setError('');
    setNotice('');
  }, [actorId, clientId, projectId, projectVersion, projectDirty, blocked, draft, instructions]);
  function reset() {
    generation.current++;
    controller.current?.abort();
    setDetail(null);
    setSelectedId('');
    setSelectedVersion('latest');
    setForm({ ...empty });
    setBaseline(JSON.stringify(empty));
    setError('');
    setNotice('새 스킬 입력란입니다. 저장 전에는 브랜드 규칙이 바뀌지 않습니다.');
  }
  async function perform(operation: SkillRequest) {
    if (pending.current || context.current.blocked) return;
    if (
      operation.kind === 'prepare' &&
      (dirty ||
        context.current.projectDirty ||
        !context.current.projectId ||
        !context.current.projectVersion)
    )
      return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const expected = generation.current,
      c = new AbortController();
    controller.current = c;
    const current = () =>
      live.current &&
      !context.current.blocked &&
      generation.current === expected &&
      (operation.kind !== 'prepare' || !context.current.projectDirty);
    try {
      const result = await requestClientSkill(actorId, clientId, operation, {
        current,
        signal: c.signal,
      });
      if (!result || !current()) return;
      if (result.kind === 'list') {
        setItems(result.skills);
        setNotice('저장한 스킬 목록을 읽었습니다. 스킬 선택만으로 실행하지 않습니다.');
      }
      if (result.kind === 'read' || result.kind === 'save') {
        const v = result.skill,
          f = pick(v);
        setForm(f);
        setBaseline(JSON.stringify(f));
        setSelectedId(v.id);
        setSelectedVersion(String(v.version));
        setDetail(
          result.kind === 'read'
            ? result
            : { kind: 'read', skill: v, currentVersion: v.version, current: true }
        );
        setItems(old =>
          result.kind === 'save' || result.current ? [v, ...old.filter(x => x.id !== v.id)] : old
        );
        setUseView(null);
        setNotice(
          result.kind === 'save'
            ? '스킬 v' + v.version + '를 저장했습니다. 기존 작업과 호출 사본은 그대로입니다.'
            : '스킬 v' +
                v.version +
                '를 읽었습니다.' +
                (result.current ? '' : ' 이전 버전이며 호출하려면 새 버전으로 저장하세요.')
        );
      }
      if (result.kind === 'prepare') {
        setUseId(result.use.id);
        setUseView({ kind: 'read-use', use: result.use, skillCurrent: true, projectCurrent: true });
        setNotice(
          '현재 저장 작업의 호출 사본을 남겼습니다. 콘텐츠 생성·수정·승인은 실행하지 않았습니다.'
        );
      }
      if (result.kind === 'read-use') {
        setUseView(result);
        setNotice('당시 호출 사본을 읽었습니다. 현재 입력란이나 콘텐츠는 바뀌지 않습니다.');
      }
    } catch (e) {
      if (current() && !c.signal.aborted) {
        if (e instanceof SkillIdentityError) {
          setItems([]);
          setDetail(null);
          setSelectedId('');
          setForm({ ...empty });
          setBaseline(JSON.stringify(empty));
          setUseId('');
          setUseView(null);
        }
        setError(
          e instanceof Error
            ? e.message
            : '응답을 확인하지 못했습니다. 자동 재요청 없이 저장 목록을 확인해 주세요.'
        );
      }
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }
  useEffect(() => {
    void perform({ kind: 'list' });
  }, []);
  function edit(values: Partial<SkillFields>) {
    generation.current++;
    setForm(old => ({ ...old, ...values }));
    setUseView(null);
    setError('');
    setNotice('');
  }
  async function generate() {
    if (
      pending.current ||
      blocked ||
      dirty ||
      projectDirty ||
      !draft ||
      !useView ||
      !useView.skillCurrent ||
      !useView.projectCurrent ||
      useView.use.requestedBy !== actorId ||
      useView.use.projectId !== projectId ||
      useView.use.projectVersion !== projectVersion ||
      !useView.use.skill.enabled
    )
      return;
    const expected = generation.current,
      c = new AbortController(),
      snapshot = useView.use;
    controller.current = c;
    pending.current = true;
    setBusy(true);
    onBusyChange(true);
    setError('');
    setNotice('');
    const current = () =>
      live.current &&
      !context.current.blocked &&
      !context.current.projectDirty &&
      generation.current === expected;
    try {
      const result = await requestSkillCards(actorId, snapshot, draft, instructions, {
        current,
        signal: c.signal,
      });
      if (result && current()) {
        setUseView(null);
        onGenerated(result);
      }
    } catch (e) {
      if (current() && !c.signal.aborted) {
        if (e instanceof SkillIdentityError) {
          setUseId('');
          setUseView(null);
        }
        setError(
          e instanceof Error ? e.message : '생성을 완료하지 못했습니다. 현재 문안을 유지합니다.'
        );
      }
    } finally {
      pending.current = false;
      onBusyChange(false);
      if (live.current) setBusy(false);
    }
  }
  const canSave =
    isOwner &&
    form.name.trim() &&
    form.procedure.trim() &&
    form.checklist.trim() &&
    (!selectedId || !!detail) &&
    (dirty || !detail?.current);
  const canPrepare =
    !!detail &&
    detail.current &&
    detail.skill.enabled &&
    !dirty &&
    !projectDirty &&
    !!projectId &&
    !!projectVersion;
  return (
    <section className={s.panel} aria-label="브랜드 작업 스킬">
      <h2>브랜드 작업 스킬</h2>
      <p className={s.hint}>
        반복할 절차·문안 틀·금지사항·검수 기준을 저장합니다. 스킬을 읽거나 선택해도 콘텐츠를
        생성하지 않습니다.
      </p>
      {error && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={s.success}>
          {notice}
        </p>
      )}
      <div className={s.actions}>
        <button
          className={s.secondary}
          type="button"
          disabled={busy || blocked}
          onClick={() => void perform({ kind: 'list' })}
        >
          스킬 목록 다시 읽기
        </button>
        {isOwner && (
          <button className={s.secondary} type="button" disabled={busy || blocked} onClick={reset}>
            입력 비우고 새 스킬
          </button>
        )}
      </div>
      <label>
        저장한 스킬
        <select
          aria-label="저장한 작업 스킬"
          disabled={busy || blocked || dirty}
          value={selectedId}
          onChange={e => {
            generation.current++;
            setSelectedId(e.target.value);
            setSelectedVersion('latest');
            setDetail(null);
            setForm({ ...empty });
            setBaseline(JSON.stringify(empty));
            setUseView(null);
            setNotice('선택한 스킬 읽기를 눌러 내용을 확인하세요.');
          }}
        >
          <option value="">새 스킬 또는 저장 스킬 선택</option>
          {items.map(x => (
            <option key={x.id} value={x.id}>
              {x.name} · v{x.version}
              {x.enabled ? '' : ' · 사용 중지'}
            </option>
          ))}
        </select>
      </label>
      {selectedId && (
        <>
          <label>
            읽을 버전
            <select
              aria-label="작업 스킬 버전"
              disabled={busy || blocked || dirty}
              value={selectedVersion}
              onChange={e => {
                generation.current++;
                setSelectedVersion(e.target.value);
                setDetail(null);
                setForm({ ...empty });
                setBaseline(JSON.stringify(empty));
                setUseView(null);
              }}
            >
              <option value="latest">현재 저장 버전</option>
              {Array.from(
                {
                  length: Math.max(
                    items.find(x => x.id === selectedId)?.version ?? 0,
                    detail?.currentVersion ?? 0
                  ),
                },
                (_, i) => i + 1
              )
                .reverse()
                .map(v => (
                  <option key={v} value={v}>
                    v{v}
                  </option>
                ))}
            </select>
          </label>
          <button
            className={s.secondary}
            type="button"
            disabled={busy || blocked || dirty}
            onClick={() =>
              void perform({
                kind: 'read',
                id: selectedId,
                ...(selectedVersion === 'latest' ? {} : { version: Number(selectedVersion) }),
              })
            }
          >
            선택한 스킬 읽기
          </button>
        </>
      )}
      {detail && (
        <p className={s.hint}>
          표시한 내용 v{detail.skill.version} · 마지막 확인한 현재 버전 v{detail.currentVersion}
          {detail.current ? '' : ' · 이전 버전'}. 새로 저장하면 다음 버전이 되며 과거 호출 사본은
          유지됩니다.
        </p>
      )}
      {!isOwner && (
        <p className={s.hint}>
          팀 편집자는 읽기와 호출 사본 준비를 할 수 있습니다. 스킬 수정은 브랜드 소유자만
          가능합니다.
        </p>
      )}
      <fieldset
        disabled={busy || blocked || !isOwner}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        {(
          [
            ['name', '스킬 이름', 80, 1],
            ['procedure', '작업 절차', 2000, 4],
            ['template', '문안 틀·템플릿', 2000, 3],
            ['prohibited', '금지사항', 2000, 3],
            ['checklist', '검수 기준', 2000, 4],
          ] as const
        ).map(([k, label, max, rows]) => (
          <label key={k}>
            {label}
            <textarea
              aria-label={label}
              rows={rows}
              maxLength={max}
              value={form[k]}
              onChange={e => edit({ [k]: e.target.value })}
            />
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            aria-label="스킬 사용 가능"
            style={{ width: 'auto', marginRight: 8 }}
            checked={form.enabled}
            onChange={e => edit({ enabled: e.target.checked })}
          />
          새 작업에서 사용 가능
        </label>
        <button
          className={s.secondary}
          type="button"
          disabled={!canSave}
          onClick={() =>
            void perform({
              kind: 'save',
              fields: form,
              ...(detail ? { id: detail.skill.id, expectedVersion: detail.currentVersion } : {}),
            })
          }
        >
          {detail ? '선택 내용 새 버전 저장' : '새 스킬 저장'}
        </button>
      </fieldset>
      <h3>현재 저장 작업에 호출 사본 남기기</h3>
      <p className={s.hint}>
        {projectId && projectVersion
          ? '현재 작업 ' + projectId.slice(0, 8) + ' · v' + projectVersion
          : '브랜드를 지정한 콘텐츠를 저장하고 열어 주세요.'}
        {projectDirty ? ' · 콘텐츠 편집을 먼저 저장하세요.' : ''}
        {dirty ? ' · 스킬 입력도 먼저 저장하세요.' : ''}
      </p>
      <button
        className={s.secondary}
        type="button"
        disabled={busy || blocked || !canPrepare}
        onClick={() => {
          if (detail && projectId && projectVersion)
            void perform({ kind: 'prepare', skill: detail.skill, projectId, projectVersion });
        }}
      >
        현재 작업의 스킬 호출 사본 남기기
      </button>
      <p className={s.hint}>
        선택한 절차와 검수 기준의 사본만 남깁니다. 생성은 아래의 별도 버튼을 눌러야 실행됩니다. 검수
        완료나 승인으로 표시하지 않습니다.
      </p>
      <label>
        호출 사본 ID
        <input
          aria-label="스킬 호출 사본 ID"
          value={useId}
          disabled={busy || blocked}
          onChange={e => {
            generation.current++;
            setUseId(e.target.value);
            setUseView(null);
          }}
        />
      </label>
      <button
        className={s.secondary}
        type="button"
        disabled={busy || blocked || !useId}
        onClick={() => void perform({ kind: 'read-use', id: useId })}
      >
        저장한 호출 사본 읽기
      </button>
      {useView && (
        <article aria-label="저장한 스킬 호출 사본">
          <button
            className={s.secondary}
            type="button"
            disabled={
              busy ||
              blocked ||
              dirty ||
              projectDirty ||
              !draft ||
              !useView.skillCurrent ||
              !useView.projectCurrent ||
              !useView.use.skill.enabled ||
              useView.use.requestedBy !== actorId ||
              useView.use.projectId !== projectId ||
              useView.use.projectVersion !== projectVersion
            }
            onClick={() => void generate()}
          >
            이 호출 사본으로 AI 카드 다시 쓰기
          </button>
          <p className={s.hint}>
            표시한 절차·문안 틀·금지사항·검수 기준을 생성 요청에 적용합니다. 새 초안은 직접 검토하고
            저장하세요. 생성 실패 시 현재 문안을 유지합니다.
          </p>
          <h3>
            {useView.use.skill.name} · 당시 스킬 v{useView.use.skillVersion}
          </h3>
          <p>
            당시 작업 {useView.use.projectId.slice(0, 8)} · v{useView.use.projectVersion} ·{' '}
            {useView.use.createdAt}
          </p>
          <p>
            {useView.skillCurrent
              ? '현재 저장 스킬과 같은 버전'
              : '현재 스킬과 다른 이전 호출 기록'}{' '}
            ·{' '}
            {useView.projectCurrent
              ? '당시 작업이 같은 저장 버전을 유지함'
              : '당시 작업 버전이 바뀌었거나 현재 확인 불가'}
            {projectId !== useView.use.projectId ? ' · 현재 열어둔 작업과 다름' : ''}
          </p>
          {(['procedure', 'template', 'prohibited', 'checklist'] as const).map(k => (
            <p key={k} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              <b>
                {
                  {
                    procedure: '작업 절차',
                    template: '문안 틀·템플릿',
                    prohibited: '금지사항',
                    checklist: '검수 기준',
                  }[k]
                }
              </b>
              <br />
              {useView.use.skill[k] || '미지정'}
            </p>
          ))}
        </article>
      )}
    </section>
  );
}
