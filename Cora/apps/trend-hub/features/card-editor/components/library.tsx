'use client';
import type { TemplateChoice } from '@/features/card-editor/utils/template-layout-request';
import { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { useSession } from '@/hooks/use-session';
import { notify } from '@/lib/notify';
import { libraryKeys, useLibrary } from '../hooks/use-library';
import { useProjects } from '../hooks/use-projects';
import { CARD_FONTS } from '@/features/card-editor/utils/model';
import { templateMatches } from '@/features/card-editor/utils/template-search';
import { toErrorMessage } from '@/lib/http/errors';
import { Select } from '@/components/ui/select';
type Design = {
  ratio: import('@/features/card-editor/utils/model').CardRatio;
  template: import('@/features/card-editor/utils/model').CardTemplate;
  font: import('@/features/card-editor/utils/model').CardFont;
  textScale: number;
};
type Tpl = {
  id: string;
  name: string;
  source: 'project' | 'builtin';
  design: Design;
  styles: unknown[];
  slideCount: number;
  favorite: boolean;
  version: number;
};
type Logo = { id: string; name: string; brand: string; data: string; isDefault: boolean };
type Cta = { id: string; text: string; brand: string; uses: number };
type Builtin = { id: string; name: string; design: Design };
type View = {
  templates: Tpl[];
  logos: Logo[];
  ctas: Cta[];
  builtins: Builtin[];
  personal?: { templates: Tpl[]; logos: Logo[]; ctas: Cta[] };
};
type Proj = { id: string; title: string; brand: string; clientId?: string };
const tplLabel = {
  reel: '사진 표지형',
  editorial: '에디토리얼',
  minimal: '미니멀',
  bold: '볼드',
  magazine: '매거진',
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const post = (data: Record<string, unknown>): Promise<View> =>
  apiFetch('/api/cora/library', { json: data });
/** Asset library: personal card templates (favorite, copy built-ins, edit), brand logos (max 5), reusable CTA phrases. */
export function LibraryDesk({
  onApply,
  clientId = '',
  blocked = false,
}: {
  clientId?: string;
  blocked?: boolean;
  onApply?: (choice: TemplateChoice) => void;
}) {
  const qc = useQueryClient();
  const userId = useSession().data?.user?.id;
  const api = (data: Record<string, unknown>) => post({ ...data, clientId });
  const [query, setQuery] = useState('');
  const libraryQuery = useLibrary<View>(userId, clientId),
    data = libraryQuery.data ?? null;
  const setData = (v: View) => qc.setQueryData(libraryKeys.view(userId ?? '', clientId), v);
  const projectsQuery = useProjects(userId);
  const projects = useMemo<Proj[]>(
    () => (projectsQuery.data ?? []).filter(p => (p.clientId ?? '') === clientId),
    [projectsQuery.data, clientId]
  );
  const [projectId, setProjectId] = useState(''),
    [name, setName] = useState(''),
    [editing, setEditing] = useState<{
      id: string;
      version: number;
      name: string;
      design: Design;
    } | null>(null),
    [logoName, setLogoName] = useState(''),
    [logoBrand, setLogoBrand] = useState(''),
    [logoData, setLogoData] = useState(''),
    [cta, setCta] = useState(''),
    [ctaBrand, setCtaBrand] = useState(''),
    [filter, setFilter] = useState(''),
    [localBusy, setBusy] = useState(false),
    [error, setError] = useState('');
  const busy = localBusy || blocked;
  useEffect(() => {
    if (libraryQuery.error) setError(toErrorMessage(libraryQuery.error));
  }, [libraryQuery.error]);
  // 브랜드를 바꾸거나 목록을 처음 받으면 첫 작업을 골라 둔다.
  useEffect(() => {
    if (projects[0]) setProjectId(projects[0].id);
  }, [projects]);
  async function run(f: () => Promise<View | void>, msg: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const v = await f();
      if (v) setData(v);
      notify.success(msg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function pick(file?: File) {
    setLogoData('');
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 300000) {
      setError('로고는 300KB 이하의 PNG, JPEG, WebP 이미지여야 합니다.');
      return;
    }
    const r = new FileReader();
    r.onload = () => setLogoData(String(r.result));
    r.readAsDataURL(file);
  }
  const shown = data?.ctas.filter(c => !filter || c.brand === filter) || [],
    brands = [...new Set((data?.ctas || []).map(c => c.brand).filter(Boolean))];
  return (
    <fieldset disabled={blocked} style={{ border: 0, padding: 0, minWidth: 0 }}>
      <div className="desk-root">
        <h1>자산 라이브러리</h1>
        <p className="desk-warning">
          {clientId
            ? '선택한 브랜드의 템플릿·로고·CTA입니다. 소유자와 현재 편집 권한이 있는 팀원만 사용합니다.'
            : '브랜드 미지정 기존 개인 자료입니다. 브랜드 자료는 브랜드를 선택한 뒤 저장하세요.'}
        </p>
        {error && <p role="alert">{error}</p>}
        {clientId && data?.personal && (
          <details className="desk-panel">
            <summary>기존 개인 자산을 이 브랜드에 복사</summary>
            <p>선택한 자료만 브랜드 편집자에게 공유됩니다. 원본은 개인 보관함에 남습니다.</p>
            {(['templates', 'logos', 'ctas'] as const).flatMap(kind =>
              data.personal![kind].map(item => (
                <article className="desk-row" key={item.id}>
                  <span>{'name' in item ? item.name : item.text}</span>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          api({
                            action: 'copy-personal',
                            kind:
                              kind === 'templates' ? 'template' : kind === 'logos' ? 'logo' : 'cta',
                            id: item.id,
                            ...('version' in item ? { version: item.version } : {}),
                          }),
                        '선택한 자료를 브랜드에 복사했습니다. 원본은 그대로 남습니다.'
                      )
                    }
                  >
                    이 브랜드에 복사
                  </button>
                </article>
              ))
            )}
          </details>
        )}
        <div className="desk-grid">
          <section className="desk-panel">
            <h2>템플릿</h2>
            <p>
              저장한 작업의 디자인과 카드별 문자·사진 설정을 템플릿으로 보관합니다. 기본 디자인
              3종은 내 템플릿으로 복사한 뒤 고칠 수 있습니다. 고정 모드는 저장 설정을 유지하고 유연
              모드는 바뀐 설정을 표시합니다. 문구·강조 단어·추가 요소·카드 수는 이 기준의 대상이
              아닙니다. 적용 후 직접 작업을 저장해 주세요.
            </p>
            <label>
              템플릿으로 저장할 작업
              <Select
                aria-label="템플릿으로 저장할 작업"
                value={projectId}
                onChange={e => setProjectId(e.target.value)}
              >
                {projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.brand} · {p.title}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              템플릿 이름
              <input
                aria-label="템플릿 이름"
                maxLength={60}
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </label>
            <button
              className="desk-primary"
              disabled={busy || !projectId || !name.trim()}
              onClick={() =>
                void run(async () => {
                  const v = await api({ action: 'save-template', projectId, name });
                  setName('');
                  return v;
                }, '템플릿으로 저장했습니다.')
              }
            >
              작업을 템플릿으로 저장
            </button>
            <h3>기본 디자인 복사</h3>
            <div className="desk-actions">
              {data?.builtins.map(b => (
                <button
                  key={b.id}
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => api({ action: 'save-template', builtin: b.id }),
                      `${b.name} 디자인을 내 템플릿으로 복사했습니다.`
                    )
                  }
                >
                  {b.name} 복사
                </button>
              ))}
            </div>
            {!!data?.templates.length && (
              <label>
                템플릿 찾기
                <input
                  aria-label="템플릿 찾기"
                  value={query}
                  maxLength={60}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="이름, 비율(4:5), 디자인 이름으로 찾기"
                />
              </label>
            )}
            {data && query.trim() && !data.templates.some(t => templateMatches(t, query)) && (
              <p>찾는 템플릿이 없습니다. 다른 낱말로 찾거나 기본 디자인을 복사해 주세요.</p>
            )}
            {data?.templates
              .filter(t => templateMatches(t, query))
              .map(t => (
                <article className="desk-row" key={t.id}>
                  <small>
                    {t.favorite ? '★ 즐겨찾기 · ' : ''}
                    {t.source === 'builtin' ? '기본 디자인 복사' : '작업에서 저장'} ·{' '}
                    {tplLabel[t.design.template]} · {t.design.ratio} ·{' '}
                    {CARD_FONTS.find(f => f.id === t.design.font)?.label ?? '기본 고딕'} · v
                    {t.version}
                  </small>
                  <h3>{t.name}</h3>
                  {editing?.id === t.id ? (
                    <div>
                      <label>
                        이름
                        <input
                          aria-label="템플릿 이름 수정"
                          maxLength={60}
                          value={editing.name}
                          onChange={e => setEditing({ ...editing, name: e.target.value })}
                        />
                      </label>
                      <label>
                        디자인
                        <Select
                          aria-label="디자인 수정"
                          value={editing.design.template}
                          onChange={e =>
                            setEditing({
                              ...editing,
                              design: {
                                ...editing.design,
                                template: e.target.value as Design['template'],
                              },
                            })
                          }
                        >
                          <option value="editorial">에디토리얼</option>
                          <option value="minimal">미니멀</option>
                          <option value="bold">볼드</option>
                        </Select>
                      </label>
                      <label>
                        글꼴
                        <Select
                          aria-label="글꼴 수정"
                          value={editing.design.font}
                          onChange={e =>
                            setEditing({
                              ...editing,
                              design: { ...editing.design, font: e.target.value as Design['font'] },
                            })
                          }
                        >
                          <option value="sans">고딕</option>
                          <option value="serif">명조</option>
                        </Select>
                      </label>
                      <div className="desk-actions">
                        <button
                          className="desk-primary"
                          disabled={busy || !editing.name.trim()}
                          onClick={() =>
                            void run(async () => {
                              const v = await api({
                                action: 'update-template',
                                id: t.id,
                                version: editing.version,
                                name: editing.name,
                                design: editing.design,
                              });
                              setEditing(null);
                              return v;
                            }, '템플릿을 수정했습니다.')
                          }
                        >
                          수정 저장
                        </button>
                        <button onClick={() => setEditing(null)}>취소</button>
                      </div>
                    </div>
                  ) : (
                    <div className="desk-actions">
                      <button
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => api({ action: 'favorite', id: t.id, favorite: !t.favorite }),
                            t.favorite ? '즐겨찾기를 해제했습니다.' : '즐겨찾기에 추가했습니다.'
                          )
                        }
                      >
                        {t.favorite ? '즐겨찾기 해제' : '즐겨찾기'}
                      </button>
                      {onApply && (
                        <>
                          <button
                            className="desk-primary"
                            style={{ minHeight: 44 }}
                            disabled={busy}
                            onClick={() =>
                              onApply({ id: t.id, version: t.version, mode: 'strict' })
                            }
                          >
                            고정 모드로 적용
                          </button>
                          <button
                            style={{ minHeight: 44 }}
                            disabled={busy}
                            onClick={() =>
                              onApply({ id: t.id, version: t.version, mode: 'flexible' })
                            }
                          >
                            유연 모드로 적용
                          </button>
                        </>
                      )}
                      <button
                        disabled={busy}
                        onClick={() =>
                          setEditing({
                            id: t.id,
                            version: t.version,
                            name: t.name,
                            design: t.design,
                          })
                        }
                      >
                        수정
                      </button>
                      <button
                        className="desk-danger"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`템플릿 "${t.name}"을 삭제할까요?`))
                            void run(
                              () => api({ action: 'delete-template', id: t.id }),
                              '템플릿을 삭제했습니다.'
                            );
                        }}
                      >
                        삭제
                      </button>
                    </div>
                  )}
                </article>
              ))}
            {!data?.templates.length && <p>보관한 템플릿이 없습니다.</p>}
          </section>
          <section className="desk-panel">
            <h2>로고</h2>
            <p>
              로고는 계정당 5개까지 보관합니다. PNG, JPEG, WebP 형식이며 브랜드마다 기본 로고를 하나
              정할 수 있습니다.
            </p>
            <label>
              로고 이름
              <input
                aria-label="로고 이름"
                maxLength={60}
                value={logoName}
                onChange={e => setLogoName(e.target.value)}
              />
            </label>
            <label>
              브랜드 이름(선택)
              <input
                aria-label="로고 브랜드"
                maxLength={80}
                value={logoBrand}
                onChange={e => setLogoBrand(e.target.value)}
              />
            </label>
            <label>
              로고 파일
              <input
                aria-label="로고 파일"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={e => pick(e.target.files?.[0])}
              />
            </label>
            <button
              className="desk-primary"
              disabled={busy || !logoName.trim() || !logoData}
              onClick={() =>
                void run(async () => {
                  const v = await api({
                    action: 'add-logo',
                    name: logoName,
                    brand: logoBrand,
                    data: logoData,
                  });
                  setLogoName('');
                  setLogoData('');
                  return v;
                }, '로고를 저장했습니다.')
              }
            >
              로고 추가
            </button>
            {data?.logos.map(l => (
              <article className="desk-row" key={l.id}>
                <small>
                  {l.brand || '브랜드 미지정'}
                  {l.isDefault ? ' · 기본 로고' : ''}
                </small>
                <h3>{l.name}</h3>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={l.data} alt={`로고 ${l.name}`} style={{ maxWidth: 120, maxHeight: 80 }} />
                <div className="desk-actions">
                  {!l.isDefault && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => api({ action: 'set-default-logo', id: l.id }),
                          '기본 로고를 바꿨습니다.'
                        )
                      }
                    >
                      기본 로고로 지정
                    </button>
                  )}
                  <button
                    className="desk-danger"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`로고 "${l.name}"을 삭제할까요?`))
                        void run(
                          () => api({ action: 'delete-logo', id: l.id }),
                          '로고를 삭제했습니다.'
                        );
                    }}
                  >
                    삭제
                  </button>
                </div>
              </article>
            ))}
            {!data?.logos.length && <p>보관한 로고가 없습니다.</p>}
          </section>
        </div>
        <div className="desk-grid">
          <section className="desk-panel">
            <h2>CTA 문구</h2>
            <p>
              행동을 안내하는 문구를 200자 이내로 보관합니다. 사용을 누르면 문구를 클립보드에
              복사하고 사용 횟수를 1 올립니다.
            </p>
            <label>
              CTA 문구
              <textarea
                aria-label="CTA 문구"
                maxLength={200}
                value={cta}
                onChange={e => setCta(e.target.value)}
              />
            </label>
            <label>
              브랜드 이름(선택)
              <input
                aria-label="CTA 브랜드"
                maxLength={80}
                value={ctaBrand}
                onChange={e => setCtaBrand(e.target.value)}
              />
            </label>
            <button
              className="desk-primary"
              disabled={busy || !cta.trim()}
              onClick={() =>
                void run(async () => {
                  const v = await api({ action: 'add-cta', text: cta, brand: ctaBrand });
                  setCta('');
                  return v;
                }, 'CTA 문구를 저장했습니다.')
              }
            >
              문구 저장
            </button>
          </section>
          <section className="desk-panel">
            <h2>저장한 CTA 문구</h2>
            <label>
              브랜드 필터
              <Select
                aria-label="CTA 브랜드 필터"
                value={filter}
                onChange={e => setFilter(e.target.value)}
              >
                <option value="">전체 브랜드</option>
                {brands.map(b => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </Select>
            </label>
            {shown.map(c => (
              <article className="desk-row" key={c.id}>
                <small>
                  {c.brand || '브랜드 미지정'} · 사용 {c.uses}회
                </small>
                <p>{c.text}</p>
                <div className="desk-actions">
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const v = await api({ action: 'use-cta', id: c.id });
                        try {
                          await navigator.clipboard.writeText(c.text);
                        } catch {}
                        return v;
                      }, '문구를 복사하고 사용 횟수를 올렸습니다.')
                    }
                  >
                    사용
                  </button>
                  <button
                    className="desk-danger"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => api({ action: 'delete-cta', id: c.id }),
                        '문구를 삭제했습니다.'
                      )
                    }
                  >
                    삭제
                  </button>
                </div>
              </article>
            ))}
            {!shown.length && <p>저장한 CTA 문구가 없습니다.</p>}
          </section>
        </div>
      </div>
    </fieldset>
  );
}
