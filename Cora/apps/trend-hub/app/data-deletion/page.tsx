// 데이터 삭제 안내(11/1, Meta 앱 심사 필수): 지우는 방법과, Instagram에서 보낸 삭제 요청의 처리 상태.
import { store } from '@/lib/db/store';
import { metaDeletionOf } from '@/features/publishing/server';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Cora · 데이터 삭제',
  description: 'Cora에 저장된 내 자료와 Instagram 연결 정보를 지우는 방법을 안내해요.',
};
const page = {
  maxWidth: 760,
  margin: '0 auto',
  padding: '40px 22px 64px',
  font: '16px/1.7 var(--font-ui)',
  color: 'hsl(var(--foreground))',
} as const;
const card = {
  background: 'hsl(var(--card))',
  borderRadius: 16,
  padding: '20px 22px',
  margin: '0 0 16px',
} as const;
const muted = { color: 'hsl(var(--muted-foreground))' } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams,
    status = code ? metaDeletionOf(store()).status(code) : null;
  return (
    <main style={page}>
      <h1
        style={{
          margin: '0 0 8px',
          fontSize: 'clamp(30px,4vw,46px)',
          fontWeight: 900,
          letterSpacing: '-.035em',
          lineHeight: 1.12,
        }}
      >
        데이터 삭제
      </h1>
      <p style={{ ...muted, margin: '0 0 28px' }}>
        Cora에 저장된 내 자료와 Instagram 연결 정보는 언제든 지울 수 있어요.
      </p>
      {code && (
        <section
          style={{ ...card, border: '1px solid hsl(var(--primary-line))' }}
          aria-live="polite"
        >
          <h2 style={{ fontSize: 20, margin: '0 0 4px' }}>삭제 요청 처리 상태</h2>
          {status ? (
            <p style={{ margin: 0 }}>
              확인 코드 <b>{code}</b>:{' '}
              {new Date(status.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}에 Instagram
              연결 정보(접근 토큰)를 모두 지웠어요.
            </p>
          ) : (
            <p style={{ margin: 0 }}>
              확인 코드 <b>{code}</b>에 해당하는 요청을 찾지 못했어요. 코드를 다시 확인해 주세요.
            </p>
          )}
        </section>
      )}
      <section style={card}>
        <h2 style={{ fontSize: 20, margin: '0 0 8px' }}>Instagram 연결만 지우기</h2>
        <ol style={{ ...muted, margin: 0, paddingLeft: 20 }}>
          <li>
            Cora에서: 브랜드·계정 → 계정 연결에서 ‘연결 끊기’를 누르면 저장된 접근 토큰을 바로
            지워요.
          </li>
          <li>
            Instagram에서: 설정 → 웹사이트 권한 → 앱 및 웹사이트에서 Cora를 삭제하면, Instagram이
            Cora에 삭제 요청을 보내고 Cora는 그 계정의 연결 정보를 모든 Cora 계정에서 지워요. 처리
            후 이 페이지에서 확인 코드로 상태를 볼 수 있어요.
          </li>
        </ol>
      </section>
      <section style={card}>
        <h2 style={{ fontSize: 20, margin: '0 0 8px' }}>내 Cora 자료 전부 지우기</h2>
        <p style={{ ...muted, margin: 0 }}>
          Cora에 로그인한 뒤 설정 → 계정 자료와 탈퇴에서 내 자료를 먼저 내려받고, 비밀번호와 확인
          문구를 넣어 탈퇴하면 작업·브랜드·자산·예약·연결 정보가 지워지고 되돌릴 수 없어요. 결제
          기록은 법에 따라 정해진 기간 동안 보관해요.
        </p>
      </section>
      <p style={muted}>
        <a href="/privacy" style={{ color: 'hsl(var(--primary))' }}>
          개인정보처리방침
        </a>{' '}
        ·{' '}
        <a href="/terms" style={{ color: 'hsl(var(--primary))' }}>
          이용약관
        </a>
      </p>
    </main>
  );
}
