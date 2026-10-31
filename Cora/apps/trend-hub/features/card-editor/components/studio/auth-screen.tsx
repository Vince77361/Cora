'use client';
import { artwork } from '@/features/card-editor/services/artwork';
import styles from '@/features/card-editor/components/studio.module.css';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';
import { Mark, Arrow } from '@/features/card-editor/components/studio/shared';

export function AuthScreen() {
  const { mode, setMode, busy, error, setError, sample, auth } = useStudio();
  return (
    <div className={styles.authPage}>
      <div className={styles.authStory}>
        <div className={styles.wordmark}>
          <Mark />
          <b>Cora</b>
          <small>CONTENT OPERATIONS</small>
        </div>
        <div>
          <span className={styles.eyebrow}>당신의 다음 콘텐츠 파트너</span>
          <h1>
            좋은 생각이
            <br />
            콘텐츠가 되는 곳.
          </h1>
          <p>
            브랜드의 이야기를 고르고, 다듬고, 완성하세요.
            <br />
            작은 팀의 콘텐츠 작업을 한곳에서.
          </p>
        </div>
        <div className={styles.authArt}>
          <img src={artwork(sample.slides[0], sample, 0).url} alt="모퉁이 책방 카드뉴스 예시" />
          <div className={styles.authNote}>
            <span>01 — 03</span>
            <b>소재부터 완성까지</b>
            <p>
              입력한 자료로 시작해
              <br />내 손으로 마무리하는 콘텐츠.
            </p>
          </div>
        </div>
        <small>Content Operations Run by Agents · 로컬 개발 버전</small>
      </div>
      <div className={styles.authForm}>
        <div className={styles.pill}>CORA · EARLY ACCESS</div>
        <h2>{mode === 'signup' ? '첫 콘텐츠를 시작해 볼까요?' : '작업을 이어가세요.'}</h2>
        <p>계정을 만들면 작업을 저장하고 다시 열 수 있어요.</p>
        <form onSubmit={auth}>
          <fieldset disabled={busy}>
            <label>
              이메일
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
              />
            </label>
            <label>
              비밀번호
              <input
                name="password"
                type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                required
                minLength={10}
                maxLength={128}
                placeholder="10자 이상 · 영문·숫자·기호를 섞으면 더 안전해요"
              />
            </label>
            {mode === 'signup' && (
              <label className="signup-consent">
                <input
                  name="consent"
                  type="checkbox"
                  aria-label="이용약관과 개인정보처리방침에 동의"
                />{' '}
                [필수]{' '}
                <a href="/terms" target="_blank" rel="noreferrer">
                  이용약관
                </a>
                과{' '}
                <a href="/privacy" target="_blank" rel="noreferrer">
                  개인정보처리방침
                </a>
                에 동의합니다
              </label>
            )}
            <button className={styles.primary} type="submit">
              {busy ? '처리 중…' : mode === 'signup' ? 'Cora 시작하기' : '로그인'} <Arrow />
            </button>
          </fieldset>
        </form>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <button
          className={styles.textButton}
          onClick={() => {
            setMode(mode === 'signup' ? 'login' : 'signup');
            setError('');
          }}
          disabled={busy}
        >
          {mode === 'signup' ? '이미 계정이 있나요? 로그인' : '처음인가요? 계정 만들기'}
        </button>
        <div className={styles.authFoot}>
          현재는 이 컴퓨터의 개발 서버에 저장됩니다.
          <br />
          이메일 인증·비밀번호 찾기는 아직 연결되지 않았습니다.
        </div>
      </div>
    </div>
  );
}
