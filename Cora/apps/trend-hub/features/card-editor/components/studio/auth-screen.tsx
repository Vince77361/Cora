'use client';
import { artwork } from '@/features/card-editor/services/artwork';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginFormSchema, signupSchema, type SignupValues } from '@/lib/schemas/auth';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { Mark, Arrow } from '@/features/card-editor/components/studio/shared';

export function AuthScreen() {
  const { mode, setMode, busy, error, setError, sample, auth } = useStudio();
  // 가입과 로그인은 입력 검사가 다르므로(약관 칸) 모드에 맞는 스키마를 쓴다.
  const form = useForm<SignupValues>({
    resolver: zodResolver(mode === 'signup' ? signupSchema : loginFormSchema),
    defaultValues: { email: '', password: '', consent: false, ageConfirmed: false },
  });
  return (
    <div className="studio-authPage">
      <section className="studio-authStory">
        <div className="studio-wordmark">
          <Mark />
          <b>Cora</b>
        </div>
        <div className="studio-authHero">
          <h1>
            좋은 생각이
            <br />
            콘텐츠가 되는 곳
          </h1>
          <p>
            브랜드 자료를 넣으면 카드뉴스와 릴스 초안이 나오고,
            <br />
            내가 고치고 승인한 것만 게시돼요.
          </p>
        </div>
        <div className="studio-authArt" aria-hidden="true">
          {sample.slides.slice(0, 3).map((slide, i) => (
            <img key={i} src={artwork(slide, sample, i).url} alt="" />
          ))}
        </div>
        <small>로컬 개발 버전</small>
      </section>
      <div className="studio-authForm">
        <h2>{mode === 'signup' ? '첫 콘텐츠를 시작해 볼까요?' : '작업을 이어가세요.'}</h2>
        <p>계정을 만들면 작업을 저장하고 다시 열 수 있어요.</p>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(auth)} noValidate>
            <fieldset disabled={busy}>
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem className="contents">
                    <label>
                      이메일
                      <FormControl>
                        <input
                          {...field}
                          type="email"
                          autoComplete="email"
                          placeholder="you@example.com"
                        />
                      </FormControl>
                    </label>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem className="contents">
                    <label>
                      비밀번호
                      <FormControl>
                        <input
                          {...field}
                          type="password"
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          maxLength={128}
                          placeholder="10자 이상 · 영문·숫자·기호를 섞으면 더 안전해요"
                        />
                      </FormControl>
                    </label>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {mode === 'signup' && (
                <FormField
                  control={form.control}
                  name="consent"
                  render={({ field }) => (
                    <FormItem className="contents">
                      <label className="signup-consent">
                        <FormControl>
                          <input
                            type="checkbox"
                            aria-label="이용약관과 개인정보처리방침에 동의"
                            checked={!!field.value}
                            onChange={e => field.onChange(e.target.checked)}
                            onBlur={field.onBlur}
                            ref={field.ref}
                          />
                        </FormControl>{' '}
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
                    </FormItem>
                  )}
                />
              )}
              {mode === 'signup' && (
                <FormField
                  control={form.control}
                  name="ageConfirmed"
                  render={({ field }) => (
                    <FormItem className="contents">
                      <label className="signup-consent">
                        <FormControl>
                          <input
                            type="checkbox"
                            aria-label="만 14세 이상입니다"
                            checked={!!field.value}
                            onChange={e => field.onChange(e.target.checked)}
                            onBlur={field.onBlur}
                            ref={field.ref}
                          />
                        </FormControl>{' '}
                        [필수] 만 14세 이상입니다
                      </label>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              <button className="studio-primary" type="submit">
                {busy ? '처리 중…' : mode === 'signup' ? 'Cora 시작하기' : '로그인'} <Arrow />
              </button>
            </fieldset>
          </form>
        </Form>
        {error && (
          <p role="alert" className="studio-error">
            {error}
          </p>
        )}
        <button
          className="studio-textButton"
          onClick={() => {
            setMode(mode === 'signup' ? 'login' : 'signup');
            setError('');
          }}
          disabled={busy}
        >
          {mode === 'signup' ? '이미 계정이 있나요? 로그인' : '처음인가요? 계정 만들기'}
        </button>
        <div className="studio-authFoot">
          현재는 이 컴퓨터의 개발 서버에 저장됩니다.
          <br />
          이메일 인증·비밀번호 찾기는 아직 연결되지 않았습니다.
        </div>
      </div>
    </div>
  );
}
