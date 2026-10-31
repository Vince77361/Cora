'use client';
import {
  sampleBrief,
  validateDraft,
  brandDesign,
  seedInstructions,
  type Design,
} from '@/features/card-editor/utils/model';
import styles from '@/features/card-editor/components/studio.module.css';
import { GatedButton, firstGate } from '@/components/ui/gated-button';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';
import { api, Arrow } from '@/features/card-editor/components/studio/shared';

export function BriefStep() {
  const {
    aiOff,
    projects,
    clientId,
    setClientId,
    setDraft,
    setSaved,
    setSelected,
    setView,
    brief,
    setBrief,
    setProject,
    aiRequest,
    setAiRequest,
    seedDesign,
    setSeedDesign,
    seedCta,
    setSeedCta,
    busy,
    setError,
    setNotice,
    brandNotes,
    cardCount,
    setCardCount,
    navigate,
    run,
    open,
  } = useStudio();
  return (
    <>
      <div className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>카드뉴스 만들기</span>
          <h1>
            다음 콘텐츠,
            <br />
            <em>여기서 완성하세요.</em>
          </h1>
          <p>
            브랜드의 자료를 넣으면 소재와 카드 구성을 제안해요.
            <br />
            마음에 드는 방향을 골라 나만의 콘텐츠로 다듬으세요.
          </p>
          <button
            className={styles.sampleButton}
            onClick={() => {
              setClientId('');
              setBrief({ ...sampleBrief });
              setNotice('모퉁이 책방의 가상 예시를 불러왔습니다. 내용을 바꿔도 좋아요.');
            }}
          >
            ✦ 예시로 먼저 해보기 <span>→</span>
          </button>
        </div>
        <div className={styles.heroArt} aria-hidden="true">
          <div className={styles.paperBack} />
          <div className={styles.paper}>
            <span>CORA STUDIO</span>
            <b>
              당신의 이야기,
              <br />
              다음 한 장.
            </b>
            <div className={styles.paperGraphic}>
              <i />
              <i />
              <i />
            </div>
            <small>
              MADE FOR YOUR BRAND <span>↗</span>
            </small>
          </div>
          <span className={styles.artLabel}>아이디어에서 콘텐츠로 ↗</span>
        </div>
      </div>
      <div className={styles.sectionTitle}>
        <div>
          <span className={styles.stepTag}>1단계</span>
          <h2>어떤 이야기를 전할까요?</h2>
        </div>
        <span>먼저, 브랜드와 자료를 알려 주세요.</span>
      </div>

      <form
        onSubmit={e => {
          e.preventDefault();
          setError('');
          setNotice('');
          setView('ideas');
        }}
      >
        <fieldset disabled={busy} className={styles.briefGrid}>
          <section className={styles.panel}>
            <div className={styles.panelTitle}>
              <span>01</span>
              <h3>브랜드의 방향</h3>
            </div>
            <label>
              브랜드 이름 <small>필수</small>
              <input
                value={brief.brand}
                onChange={e => setBrief({ ...brief, brand: e.target.value })}
                maxLength={80}
                required
                placeholder="예: 모퉁이 책방"
              />
            </label>
            <label>
              누구에게 전하나요?
              <input
                value={brief.audience}
                onChange={e => setBrief({ ...brief, audience: e.target.value })}
                maxLength={160}
                placeholder="예: 퇴근 후 조용한 시간을 찾는 직장인"
              />
            </label>
            <label>
              이번 콘텐츠의 목표
              <input
                value={brief.goal}
                onChange={e => setBrief({ ...brief, goal: e.target.value })}
                maxLength={200}
                placeholder="예: 새 프로그램을 알리고 참여 안내하기"
              />
            </label>
            <label className={styles.colorRow}>
              브랜드 색상
              <input
                type="color"
                value={brief.accent}
                onChange={e => setBrief({ ...brief, accent: e.target.value })}
              />
              <span>{brief.accent}</span>
            </label>
          </section>
          <section className={styles.panel}>
            <div className={styles.panelTitle}>
              <span>02</span>
              <h3>이야기의 재료</h3>
            </div>
            <label>
              소개 자료 또는 전달할 내용 <small>필수</small>
              <textarea
                value={brief.material}
                onChange={e => setBrief({ ...brief, material: e.target.value })}
                required
                minLength={10}
                maxLength={20000}
                rows={7}
                placeholder="브랜드 소개, 행사 안내, 상품의 특징 등 사실을 담은 자료를 붙여 넣어 주세요. 문단마다 카드 한 장의 재료가 됩니다."
              />
            </label>
            <div className={styles.count}>{brief.material.length} / 20,000</div>
            <label>
              참고 링크 <small>선택</small>
              <input
                type="url"
                value={brief.sourceUrl}
                onChange={e => setBrief({ ...brief, sourceUrl: e.target.value })}
                maxLength={1500}
                placeholder="https://…"
              />
            </label>
            <p className={styles.hint}>
              링크는 출처로 보관해요. 내용을 자동으로 읽지는 않으니 필요한 본문을 위에 붙여 넣어
              주세요.
            </p>
          </section>
        </fieldset>
        <section className={styles.panel}>
          <h3>자료를 바로 AI 카드뉴스로</h3>
          <label>
            요청 한 줄
            <input
              aria-label="AI 요청 한 줄"
              maxLength={200}
              value={aiRequest}
              onChange={e => setAiRequest(e.target.value)}
              placeholder={brief.goal || '예: 이번 주 모임을 짧고 다정하게 알려 주세요'}
            />
          </label>
          <details className="seed-details">
            <summary>
              세부 설정 펼치기 · 장수 {cardCount}장 · {seedDesign.ratio ?? '브랜드 기본 비율'}
            </summary>
            <label>
              AI 카드 장수
              <select
                aria-label="AI 카드 장수"
                value={cardCount}
                onChange={e => setCardCount(Number(e.target.value))}
              >
                {Array.from({ length: 11 }, (_, i) => i + 2).map(n => (
                  <option key={n} value={n}>
                    {n}장
                  </option>
                ))}
              </select>
            </label>
            <label>
              카드 비율
              <select
                aria-label="새 카드 비율"
                value={seedDesign.ratio ?? ''}
                onChange={e =>
                  setSeedDesign({
                    ...seedDesign,
                    ratio: (e.target.value || undefined) as Design['ratio'] | undefined,
                  })
                }
              >
                <option value="">브랜드 기본(4:5)</option>
                <option>4:5</option>
                <option>1:1</option>
                <option>9:16</option>
                <option>3:4</option>
                <option>16:9</option>
              </select>
            </label>
            <label>
              글꼴
              <select
                aria-label="새 카드 글꼴"
                value={seedDesign.font ?? ''}
                onChange={e =>
                  setSeedDesign({
                    ...seedDesign,
                    font: (e.target.value || undefined) as Design['font'] | undefined,
                  })
                }
              >
                <option value="">브랜드 기본</option>
                <option value="pretendard">프리텐다드</option>
                <option value="noto-sans-kr">Noto Sans KR</option>
              </select>
            </label>
            <label>
              강조색
              <input
                aria-label="새 카드 강조색"
                type="color"
                value={brief.accent}
                onChange={e => setBrief({ ...brief, accent: e.target.value })}
              />
            </label>
            <label>
              마지막 카드 행동 안내(CTA)
              <input
                aria-label="CTA 문구"
                maxLength={60}
                value={seedCta}
                onChange={e => setSeedCta(e.target.value)}
                placeholder="예: 예약 페이지에서 신청하기"
              />
            </label>
          </details>
          <GatedButton
            className={styles.primary}
            busy={busy}
            gate={firstGate([
              [!!aiOff, { reason: aiOff ?? '' }],
              [!brief.brand.trim(), { reason: '브랜드 이름을 먼저 적어 주세요.' }],
              [brief.material.trim().length < 10, { reason: '자료를 10자 이상 붙여 넣어 주세요.' }],
            ])}
            onClick={() =>
              void run(async () => {
                const rules = clientId
                  ? (await api('/clients?' + new URLSearchParams({ id: clientId }))).rules
                  : undefined;
                const seed = validateDraft({
                  clientId: clientId || undefined,
                  design: {
                    ...brandDesign(rules),
                    ...Object.fromEntries(
                      Object.entries(seedDesign).filter(([, v]) => v !== undefined)
                    ),
                  },
                  brief,
                  idea: brief.goal,
                  slides: Array.from({ length: cardCount }, () => ({
                    id: crypto.randomUUID(),
                    headline: '',
                    body: '',
                  })),
                  caption: '',
                  postedUrl: '',
                  origin: 'source-outline',
                });
                const r = await api('/generate', 'POST', {
                  draft: seed,
                  instructions: seedInstructions(brandNotes, aiRequest, seedCta),
                });
                setDraft(r.draft);
                setProject(null);
                setSaved('');
                setSelected(0);
                setView('edit');
                setNotice(
                  `${r.brandRulesChanged ? '제작 중 공통 규칙이 변경되었습니다. 사용한 버전을 확인하세요. ' : ''}실제 AI 생성 완료 · ${r.model}. 내용을 검토한 뒤 저장해 주세요.`
                );
              })
            }
          >
            AI로 바로 만들기
          </GatedButton>
          <p className={styles.hint}>
            입력 자료와 브랜드 말투·시각 규칙·주제·피할 표현·최근 수정 메모를 AI에 보내 생성합니다.
            날짜·가격·주장은 검토 후 사용하세요.
          </p>
        </section>
        <div className={styles.formFoot}>
          <p>
            <span className={styles.smallBadge}>자료 기반 구성</span> 입력한 내용을 바탕으로
            구성합니다. 추가 비용 없이 원문 문단으로 초안을 만듭니다.
          </p>
          <button type="submit" className={aiOff ? styles.primary : styles.secondary}>
            소재 방향 살펴보기 <span>→</span>
          </button>
        </div>
      </form>
      {projects.length > 0 && (
        <section className={styles.recent}>
          <div className={styles.sectionTitle}>
            <h2>이어서 만들기</h2>
            <button className={styles.textButton} onClick={() => navigate('library')}>
              모두 보기 →
            </button>
          </div>
          {projects
            .filter(p => !clientId || p.clientId === clientId)
            .slice(0, 2)
            .map(p => (
              <button key={p.id} className={styles.projectRow} onClick={() => void open(p.id)}>
                <span className={styles.fileIcon}>▤</span>
                <span>
                  <b>{p.title}</b>
                  <small>
                    {p.brand} · 카드 {p.count}장
                  </small>
                </span>
                <span className={styles.draftBadge}>저장본 v{p.version}</span>
                <Arrow />
              </button>
            ))}
        </section>
      )}
    </>
  );
}
