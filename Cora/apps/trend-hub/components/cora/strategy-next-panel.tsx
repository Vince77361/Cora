'use client';
import { Note } from './note';
import { useEffect, useRef, useState } from 'react';
import type { NextTask } from '@/lib/cora/strategy-next';
import {
  nextSavedKey,
  requestNextTasks,
  type NextScope,
  type NextItem,
  type NextList,
  type NextSelection,
} from '@/lib/cora/strategy-next-request';

export function StrategyNextPanel({
  scope,
  tasks,
  inputKey,
  blocked,
  onOpen,
}: {
  scope: NextScope;
  tasks: NextTask[];
  inputKey: string;
  blocked: boolean;
  onOpen: (task: NextTask) => void;
}) {
  const key = JSON.stringify([
      scope.actorId,
      scope.clientId,
      nextSavedKey(scope.saved),
      inputKey,
      blocked,
    ]),
    live = useRef({ key, generation: 0 });
  if (live.current.key !== key) live.current = { key, generation: live.current.generation + 1 };
  const mounted = useRef(false),
    controller = useRef<AbortController | null>(null),
    epoch = useRef(0);
  const [busy, setBusy] = useState(false),
    [view, setView] = useState<{ key: string; list: NextList } | null>(null),
    [selection, setSelection] = useState<NextSelection | null>(null),
    [confirmed, setConfirmed] = useState(false),
    [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const clear = () => {
    epoch.current++;
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setView(null);
    setSelection(null);
    setConfirmed(false);
    setNotice(null);
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current++;
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  useEffect(clear, [key]);
  const list = view?.key === key && !blocked ? view.list : null;
  function choose(task: NextItem) {
    if (blocked || busy || !list?.canDecide || task.required) return;
    epoch.current++;
    setSelection(selection?.task.id === task.id ? null : { contextHash: list.contextHash, task });
    setConfirmed(false);
    setNotice(null);
  }
  async function run(deciding = false) {
    if (
      blocked ||
      controller.current ||
      (deciding && (!list?.canDecide || !selection || !confirmed))
    )
      return;
    const selected = deciding ? selection : null,
      pending = new AbortController(),
      generation = live.current.generation,
      attempt = ++epoch.current;
    controller.current = pending;
    setBusy(true);
    setNotice(null);
    setConfirmed(false);
    if (!deciding) {
      setView(null);
      setSelection(null);
    }
    const current = () =>
      mounted.current &&
      !pending.signal.aborted &&
      live.current.key === key &&
      live.current.generation === generation &&
      epoch.current === attempt &&
      controller.current === pending;
    try {
      const result = await requestNextTasks(scope, selected, { current, signal: pending.signal });
      if (!result || !current()) return;
      setView({ key, list: result.list });
      setSelection(null);
      if (result.kind === 'decided')
        setNotice({
          key,
          text:
            result.action === 'hold'
              ? '선택한 추천을 보류했습니다. 보류한 추천에서 다시 볼 수 있습니다.'
              : '선택한 추천을 다음 할 일에 다시 표시했습니다.',
        });
    } catch (error) {
      if (current()) {
        setView(null);
        setSelection(null);
        setNotice({
          key,
          text:
            error instanceof Error
              ? error.message
              : '추천 상태를 확인하지 못했습니다. 보류 상태를 다시 조회해 주세요.',
        });
      }
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }
  const button = 'min-h-11',
    owner = scope.saved.client.access === 'owner';
  const renderTask = (task: NextTask, index: number, held = false) => {
    const item = list ? (task as NextItem) : null;
    return (
      <details key={task.id} open={index === 0}>
        <summary>
          {held ? '보류한 추천: ' : index === 0 ? '지금 할 일: ' : '이어서 할 일: '}
          {task.title}
        </summary>
        <div className="bubble">
          <span className="tag">
            {task.required ? '제작 전 확인' : held ? '보류 중' : '선택 사항'}
          </span>
          <h3 className="mt-3">{task.title}</h3>
          <p>{task.reason}</p>
          {held ? (
            <p className="muted">
              다시 보기를 확인하면 다음 할 일에 표시됩니다. 작업을 자동 실행하지 않습니다.
            </p>
          ) : task.target === 'recovery' ? (
            <p className="muted">미저장 입력·복구 도구를 열거나 아래 저장 버튼에서 확인하세요.</p>
          ) : (
            <button
              className={(index === 0 && !held ? 'primary ' : '') + button}
              disabled={busy || !owner}
              onClick={() => onOpen(task)}
            >
              해당 작업 열기
            </button>
          )}
          {item && !item.required && list?.canDecide && (
            <button
              className={button + ' ml-2'}
              disabled={busy || blocked}
              aria-pressed={selection?.task.id === item.id}
              onClick={() => choose(item)}
            >
              {selection?.task.id === item.id
                ? '추천 선택 해제'
                : held
                  ? '다시 볼 추천 선택'
                  : '보류할 추천 선택'}
            </button>
          )}
        </div>
      </details>
    );
  };
  return (
    <section aria-label="다음으로 할 일">
      <h2>다음으로 할 일</h2>
      <Note>
        <p>
          현재 저장 상태와 필요한 입력으로 정한 순서입니다. 성장 효과를 예측하거나 자동 실행하지
          않습니다. 필수 작업은 보류할 수 없습니다.
        </p>
        <p>
          조회만으로 추천을 변경하지 않습니다. 목록에서 사라진 추천을 완료로 판정하지 않습니다. 요청
          뒤 화면을 닫아도 이미 저장된 결정은 유지됩니다.
        </p>
      </Note>
      <div className="row">
        <button className={button} disabled={blocked || busy} onClick={() => void run()}>
          {busy ? '추천 확인 중…' : '보류 상태 조회'}
        </button>
        {(view || notice || busy) && (
          <button className={button} onClick={clear}>
            보류 상태 닫기
          </button>
        )}
      </div>
      {blocked ? (
        <Note>
          <p>
            미저장 답변·자료·시리즈 또는 임시 보관본을 확인하고 저장한 뒤 보류 상태를 조회하세요.
            다른 작업을 처리하는 동안에도 조회·변경할 수 없습니다.
          </p>
        </Note>
      ) : (
        !list && (
          <p className="muted">
            아래는 입력에 따른 추천입니다. 저장된 보류 여부는 ‘보류 상태 조회’에서 확인하세요.
          </p>
        )
      )}
      {notice?.key === key && !blocked && (
        <p role="status" className="notice">
          {notice.text}
        </p>
      )}
      {(list ? list.active : tasks).map((task, index) => renderTask(task, index))}
      {list && (
        <div aria-label="보류한 추천">
          <h3 className="mt-4">보류한 추천 · {list.held.length}개</h3>
          {list.held.length ? (
            list.held.map((task, index) => renderTask(task, index, true))
          ) : (
            <p className="muted">현재 근거에 대해 보류한 추천이 없습니다.</p>
          )}
        </div>
      )}
      {list && selection && (
        <div className="notice">
          <p>선택한 추천: {selection.task.title}</p>
          <p>
            {selection.task.state === 'held'
              ? '이 추천을 다음 할 일에 다시 표시합니다.'
              : '현재 저장 근거에 대한 추천을 보류합니다. 방향이나 자료가 바뀌면 새 근거의 추천은 다시 나타납니다.'}
          </p>
          <label className="row" style={{ minHeight: 44 }}>
            <input
              style={{ width: 'auto' }}
              type="checkbox"
              checked={confirmed}
              disabled={busy || blocked}
              onChange={e => {
                epoch.current++;
                setConfirmed(e.target.checked);
                setNotice(null);
              }}
            />
            선택한 추천의 {selection.task.state === 'held' ? '다시 보기' : '보류'}를 확인했습니다.
          </label>
          <button
            className={button}
            disabled={busy || blocked || !confirmed}
            onClick={() => void run(true)}
          >
            {selection.task.state === 'held' ? '선택한 추천 다시 보기' : '선택한 추천 보류'}
          </button>
        </div>
      )}
      {!owner && <p className="muted">저장·확정·추천 보류 변경은 브랜드 소유자가 진행합니다.</p>}
    </section>
  );
}
