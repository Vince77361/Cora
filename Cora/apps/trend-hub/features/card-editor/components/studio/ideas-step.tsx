'use client';
import { outline, brandDesign, brandColors } from '@/features/card-editor/utils/model';
import { CardCountPicker } from '@/features/card-editor/components/card-editor-a';
import styles from '@/features/card-editor/components/studio.module.css';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';
import { api } from '@/features/card-editor/components/studio/shared';

export function IdeasStep() {
  const {
    outlineCards,
    setOutlineCards,
    clientId,
    setDraft,
    setSaved,
    setSelected,
    setView,
    brief,
    setProject,
    busy,
    ideas,
    navigate,
    run,
  } = useStudio();
  return (
    <>
      <button className={styles.textButton} onClick={() => navigate('brief')}>
        ← 자료 수정
      </button>
      <div className={styles.pageHeading}>
        <span className={styles.eyebrow}>2단계 · 방향 고르기</span>
        <h1>어떤 방향이 마음에 드나요?</h1>
        <p>
          {brief.brand}의 자료를 세 가지 편집 방향으로 구성했어요. 선택 후 모든 문구를 고칠 수
          있어요.
        </p>
      </div>
      <div className={styles.info}>
        입력 자료를 활용한 구성 제안입니다. 실시간 트렌드 분석이나 AI 생성 결과는 아닙니다.
      </div>
      <CardCountPicker value={outlineCards} onChange={setOutlineCards} />
      <div className={styles.ideas}>
        {ideas.map((idea, i) => (
          <article key={idea.id} className={styles.idea}>
            <span className={styles.ideaNo}>0{i + 1}</span>
            <span className={styles.smallBadge}>
              {['브랜드 소개', '저장형 정보', '경험·참여'][i]}
            </span>
            <h2>{idea.title}</h2>
            <p>{idea.description}</p>
            <div className={styles.ideaStructure}>{idea.structure}</div>
            <button
              className={styles.secondary}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const rules = clientId
                    ? (await api('/clients?' + new URLSearchParams({ id: clientId }))).rules
                    : undefined;
                  {
                    const o = outline(
                      {
                        ...brief,
                        ...(rules ? { brand: rules.name, accent: rules.accent } : {}),
                      },
                      idea,
                      outlineCards === 'auto' ? {} : { cards: outlineCards }
                    );
                    setDraft({
                      ...o,
                      design: { ...brandDesign(rules), ...o.design, ...brandColors(rules) },
                      clientId: clientId || undefined,
                      brandRules: rules,
                    });
                  }
                  setProject(null);
                  setSaved('');
                  setSelected(0);
                  setView('edit');
                })
              }
            >
              이 방향으로 만들기 <span>→</span>
            </button>
          </article>
        ))}
      </div>
      <div className={styles.sourceBox}>
        <b>이번 콘텐츠의 근거</b>
        <p>{brief.material}</p>
        {brief.sourceUrl && (
          <a href={brief.sourceUrl} target="_blank" rel="noreferrer">
            참고 링크 열기 ↗
          </a>
        )}
      </div>
    </>
  );
}
