'use client';
import { useEffect, useMemo, useRef } from 'react';
import type { Project } from '@/features/card-editor';
import { reviewMedia } from '@/features/library/services/review-media';
export function ReviewMedia({ project, blocked }: { project: Project; blocked: boolean }) {
  const media = useMemo(() => reviewMedia(project), [project]),
    player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    p.pause();
    p.volume = media.audio?.volume ?? 0;
    return () => p.pause();
  }, [project, blocked, media.audio]);
  return (
    <section aria-label="검토 저장본 영상 설정">
      <h3>이 버전의 영상 설정</h3>
      <p>
        비율 {media.ratio} ·{' '}
        {media.totalSeconds === null ? '시간·자막 설정 확인 필요' : `전체 ${media.totalSeconds}초`}
      </p>
      <ol>
        {media.scenes.map(scene => (
          <li key={scene.number}>
            장면 {scene.number} · {scene.seconds === null ? '시간 미설정' : `${scene.seconds}초`}
            <p style={{ whiteSpace: 'pre-wrap' }}>
              자막:{' '}
              {scene.subtitle === null ? '미설정' : scene.subtitle === '' ? '없음' : scene.subtitle}
            </p>
            {scene.keyword && <p>강조 단어: {scene.keyword}</p>}
          </li>
        ))}
      </ol>
      {media.audioError ? (
        <p role="alert">저장 음원 형식을 확인할 수 없습니다. 제작자에게 다시 확인해 주세요.</p>
      ) : media.audio ? (
        <>
          <p>
            배경음악: {media.audio.name} · 원본 {media.audio.duration.toFixed(2)}초 · 음량{' '}
            {media.audio.volume} · 끝 페이드 {media.audio.fadeOut}초
          </p>
          <p>이용조건 메모: {media.audio.license}</p>
          {!blocked && (
            <audio
              ref={player}
              controls
              preload="none"
              src={media.audio.data}
              aria-label="검토 저장본 원본 음원 미리듣기"
            />
          )}
          <p>
            미리듣기는 이 버전에 저장된 원본 음원과 음량입니다. 완성 영상의 반복·끝 페이드 결과나
            음원 권리 확인을 대신하지 않습니다.
          </p>
        </>
      ) : (
        <p>배경음악 없음 · 무음</p>
      )}
      <p>
        저장 설정과 카드 미리보기입니다. 완성 MP4 재생이나 사진·글꼴·소리 품질 검증 결과는 아닙니다.
      </p>
    </section>
  );
}
