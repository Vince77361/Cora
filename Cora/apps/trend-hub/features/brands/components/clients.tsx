'use client';
import { useEffect, useState } from 'react';
import type {
  Client,
  ClientInput,
  AccessibleClient,
  ClientRevision,
} from '@/features/brands/services/clients';
import { toErrorMessage } from '@/lib/http/errors';
import { useSession } from '@/hooks/use-session';
import { useClientHistory, useClientSave } from '../hooks/use-clients';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { clientSchema, type ClientValues } from '@/lib/schemas/brand';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { notify } from '@/lib/notify';
import { Select } from '@/components/ui/select';
import { shortDateTime } from '@/components/ui/primitives';
import {
  BRAND_ACCENT_DEFAULT,
  BRAND_BACKGROUND_DEFAULT,
  BRAND_TEXT_DEFAULT,
} from '@/features/brands/utils/brand-defaults';

/** 수정 이력에 보이는 항목 이름(저장 이름 대신 입력란 이름). */
const FIELD_LABELS: Record<string, string> = {
  name: '브랜드 이름',
  audience: '주요 고객',
  goal: '콘텐츠 목표',
  voice: '말투와 문장 예시',
  visualRules: '시각 규칙',
  pillars: '반복할 주제',
  avoid: '피할 표현',
  ruleEvidence: '규칙의 근거',
  changeNote: '수정 메모',
  font: '브랜드 글꼴',
  background: '바탕색',
  textColor: '글자색',
  accent: '강조색',
};
const fieldLabel = (k: string) => FIELD_LABELS[k] ?? k;
const empty: ClientInput = {
  name: '',
  audience: '',
  goal: '',
  voice: '',
  visualRules: '',
  pillars: '',
  avoid: '',
  accent: BRAND_ACCENT_DEFAULT,
};
/** 서버가 준 브랜드를 입력 칸 값으로 바꾼다(수정 메모는 늘 비운 채로 시작). */
const formOf = (c: ClientInput): ClientValues => ({
  name: c.name,
  audience: c.audience,
  goal: c.goal,
  voice: c.voice,
  visualRules: c.visualRules,
  pillars: c.pillars,
  avoid: c.avoid,
  accent: c.accent,
  ruleEvidence: c.ruleEvidence ?? '',
  changeNote: '',
  font: c.font ?? '',
  background: c.background ?? '',
  textColor: c.textColor ?? '',
});
export function ClientDesk({
  clients,
  onSaved,
  onCreate,
}: {
  clients: AccessibleClient[];
  onSaved: (client: Client) => void;
  onCreate: (client: Client) => void;
}) {
  const userId = useSession().data?.user?.id,
    saveMutation = useClientSave(userId);
  const [editing, setEditing] = useState<Client | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const form = useForm<ClientValues>({
    resolver: zodResolver(clientSchema),
    defaultValues: formOf(empty),
  });
  const historyQuery = useClientHistory(userId, editing?.id, editing?.version),
    history: ClientRevision[] = (editing && historyQuery.data) || [];
  const readOnly = !!editing && clients.find(c => c.id === editing.id)?.access === 'editor';
  useEffect(() => {
    if (historyQuery.error) setError(toErrorMessage(historyQuery.error));
  }, [historyQuery.error]);
  async function save(values: ClientValues) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const v = await saveMutation.mutateAsync({
        ...values,
        ...(editing ? { id: editing.id, version: editing.version } : {}),
      });
      onSaved(v.client);
      setEditing(v.client);
      form.reset(formOf(v.client));
      notify.success('브랜드 맥락을 저장했습니다.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="desk-root">
      <h1>브랜드부터 시작하기</h1>
      <p>
        먼저 이름을 저장하고 독자·목표·자료를 정합니다. 브랜드 규칙은 필요할 때 펼쳐 수정하세요.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="desk-grid desk-grid-list">
        <section className="desk-panel">
          <h2>관리 중인 브랜드</h2>
          <button
            onClick={() => {
              setEditing(null);
              form.reset(formOf(empty));
              setNotice('');
            }}
          >
            새 브랜드
          </button>
          {clients.map(c => (
            <article className="desk-row" key={c.id}>
              <h3>{c.name}</h3>
              <p>
                {c.audience} · {c.goal}
              </p>
              {c.access === 'editor' ? (
                <>
                  <p>팀 브랜드 · {c.ownerEmail} · 맥락 수정은 소유자만 가능합니다.</p>
                  <button
                    onClick={() => {
                      setEditing(c);
                      form.reset(formOf(c));
                    }}
                  >
                    규칙 이력 보기
                  </button>
                </>
              ) : (
                <button
                  onClick={() => {
                    setEditing(c);
                    form.reset(formOf(c));
                    setNotice('');
                  }}
                >
                  맥락 수정
                </button>
              )}
              <button onClick={() => onCreate(c)}>이 브랜드 콘텐츠 만들기</button>
            </article>
          ))}
          {!clients.length && <p>첫 브랜드를 등록해 주세요.</p>}
        </section>
        <section className="desk-panel">
          <h2>{editing ? '브랜드 맥락 수정' : '브랜드 등록'}</h2>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(save)} noValidate>
              <fieldset disabled={busy || readOnly}>
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem className="contents">
                      <label>
                        브랜드 이름
                        <FormControl>
                          <input {...field} aria-label="브랜드 이름" maxLength={80} />
                        </FormControl>
                      </label>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <details open={readOnly}>
                  <summary>독자·말투·시각 규칙 상세 설정</summary>
                  {(
                    [
                      ['audience', '주요 고객', 160],
                      ['goal', '콘텐츠 목표', 200],
                      ['voice', '말투와 문장 예시', 2000],
                      ['visualRules', '시각 규칙', 2000],
                      ['pillars', '반복할 주제', 2000],
                      ['avoid', '피할 표현', 2000],
                      ['ruleEvidence', '규칙의 근거·참고 자료', 1000],
                      ['changeNote', '이번 수정 이유·다음 제작에 반영할 메모', 500],
                    ] as const
                  ).map(([key, label, max]) => (
                    <FormField
                      key={key}
                      control={form.control}
                      name={key}
                      render={({ field }) => (
                        <FormItem className="contents">
                          <label>
                            {label}
                            <FormControl>
                              <textarea
                                {...field}
                                value={field.value ?? ''}
                                aria-label={label}
                                rows={2}
                                maxLength={max}
                              />
                            </FormControl>
                          </label>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ))}
                  <fieldset className="brand-visual">
                    <legend>브랜드 글꼴과 색 3가지 · 새 카드의 기본값이 돼요</legend>
                    <FormField
                      control={form.control}
                      name="font"
                      render={({ field }) => (
                        <FormItem className="contents">
                          <label>
                            브랜드 글꼴
                            <FormControl>
                              <Select {...field} value={field.value ?? ''} aria-label="브랜드 글꼴">
                                <option value="">템플릿 기본</option>
                                <option value="pretendard">프리텐다드</option>
                                <option value="noto-sans-kr">Noto Sans KR</option>
                              </Select>
                            </FormControl>
                          </label>
                        </FormItem>
                      )}
                    />
                    {(
                      [
                        ['background', '바탕색', '브랜드 바탕색', BRAND_BACKGROUND_DEFAULT],
                        ['textColor', '글자색', '브랜드 글자색', BRAND_TEXT_DEFAULT],
                        ['accent', '강조색', '브랜드 색상', BRAND_ACCENT_DEFAULT],
                      ] as const
                    ).map(([key, label, aria, fallback]) => (
                      <FormField
                        key={key}
                        control={form.control}
                        name={key}
                        render={({ field }) => (
                          <FormItem className="contents">
                            <label>
                              {label}
                              <FormControl>
                                <input
                                  {...field}
                                  value={field.value || fallback}
                                  aria-label={aria}
                                  type="color"
                                />
                              </FormControl>
                            </label>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    ))}
                  </fieldset>
                </details>
                <button
                  className="desk-primary"
                  type="submit"
                  disabled={!form.watch('name')?.trim()}
                >
                  {busy ? '저장 중…' : editing ? '브랜드 규칙 저장' : '브랜드 등록'}
                </button>
              </fieldset>
            </form>
          </Form>
          <details>
            <summary>이 규칙이 제작에 쓰이는 방식</summary>
            <p>
              말투·시각 규칙·주제·피할 표현은 일반 콘텐츠와 광고 제작이 함께 참조합니다. 수정 메모는
              최근 5개를 다음 AI 제작 지시에 반영합니다. 근거는 사용자가 확인한 자료 메모입니다.
            </p>
          </details>
          {editing && (
            <section>
              <h3>브랜드 규칙 수정 이력</h3>
              <p>
                최근 100개 버전을 표시합니다. 과거 규칙을 불러와 저장하면 새 버전이며 기존 콘텐츠는
                바뀌지 않습니다.
              </p>
              {history.map(r => (
                <details key={r.version}>
                  <summary>
                    v{r.version} · {shortDateTime(r.confirmedAt)}
                    {r.imported ? ' · 기존 자료 이전' : ''}
                  </summary>
                  <p>
                    바뀐 항목:{' '}
                    {r.changedFields.map(fieldLabel).join(', ') || '당시 변경 항목 기록 없음'}
                  </p>
                  <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    근거: {r.client.ruleEvidence || '미기록'}
                    <br />
                    수정 메모: {r.client.changeNote || '미기록'}
                  </p>
                  <dl className="brand-history">
                    {Object.entries(r.client)
                      .filter(
                        ([k]) => k in FIELD_LABELS && k !== 'ruleEvidence' && k !== 'changeNote'
                      )
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt>{fieldLabel(k)}</dt>
                          <dd>{String(v ?? '') || '—'}</dd>
                        </div>
                      ))}
                  </dl>
                  {!readOnly && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        form.reset({
                          ...formOf(r.client),
                          changeNote: `v${r.version} 규칙을 검토하여 다시 적용`,
                        });
                        setNotice(
                          '과거 규칙을 입력란으로 가져왔습니다. 검토 후 저장하면 새 버전입니다.'
                        );
                      }}
                    >
                      이 규칙을 불러와 새 버전으로 수정
                    </button>
                  )}
                </details>
              ))}
            </section>
          )}
        </section>
      </div>
    </div>
  );
}
