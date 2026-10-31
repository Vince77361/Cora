'use client';
import { SavedContentExport } from '@/features/library';
import { artwork } from '@/features/card-editor/services/artwork';
import styles from '@/features/card-editor/components/studio.module.css';
import { CopyButton, outlineText } from '@/components/ui/copy-button';
import {
  PostMockup,
  captionCount,
  CAPTION_FOLD,
} from '@/features/card-editor/components/post-mockup';
import {
  useStudio,
  useStudioDraft,
  useStudioUser,
} from '@/features/card-editor/components/studio/studio-context';

export function PublishTab() {
  const { dirty, setDraft, project, audioReading, showMockup, setShowMockup, busy, navigate } =
    useStudio();
  const draft = useStudioDraft();
  const user = useStudioUser();
  return (
    <>
      <section className={styles.panel}>
        <label>
          함께 올릴 캡션
          <textarea
            aria-label="함께 올릴 캡션"
            rows={5}
            maxLength={5000}
            value={draft.caption}
            disabled={busy}
            onChange={e => setDraft({ ...draft, caption: e.target.value })}
          />
        </label>
        <div className={styles.actions}>
          <span className="caption-count" data-over={captionCount(draft.caption).over || undefined}>
            {captionCount(draft.caption).text}
            {captionCount(draft.caption).over ? ' · 한도 초과' : ''} · 첫 {CAPTION_FOLD}자까지
            보이고 나머지는 접혀요
          </span>
          <CopyButton className={styles.secondary} text={draft.caption} label="캡션 복사" />
          <CopyButton
            className={styles.secondary}
            text={outlineText(draft.slides)}
            label="카드 구성표 복사"
          />
          <button
            type="button"
            className={styles.secondary}
            aria-pressed={showMockup}
            onClick={() => setShowMockup(!showMockup)}
          >
            게시물 모형 보기
          </button>
        </div>
        {showMockup && (
          <PostMockup
            image={draft.slides[0] ? artwork(draft.slides[0], draft, 0).url : undefined}
            caption={draft.caption}
            handle={draft.brief.brand}
          />
        )}
      </section>
      <section className={styles.panel}>
        <h3>게시 후에도 이어지는 작업</h3>
        <p className={styles.hint}>
          현재는 PNG와 캡션을 내려받아 직접 게시해 주세요. 실제로 게시한 주소를 저장할 수 있어요.
        </p>
        <label>
          게시물 주소
          <input
            type="url"
            maxLength={1500}
            disabled={busy}
            value={draft.postedUrl}
            onChange={e => setDraft({ ...draft, postedUrl: e.target.value })}
            placeholder="https://www.instagram.com/p/…"
          />
        </label>
        <button className={styles.textButton} onClick={() => navigate('connections')}>
          SNS 연결 준비 상태 보기 →
        </button>
      </section>
      {project && draft.clientId && (
        <section className={styles.panel}>
          <h3>현재 저장본 파일</h3>
          <SavedContentExport
            actorId={user!.id}
            clientId={draft.clientId}
            projectId={project.id}
            version={project.version}
            blocked={busy || dirty || audioReading}
          />
          {dirty && (
            <p className={styles.hint}>
              편집한 내용을 먼저 저장해 주세요. 현재 편집 내용을 저장본 파일로 표시하지 않습니다.
            </p>
          )}
        </section>
      )}
    </>
  );
}
