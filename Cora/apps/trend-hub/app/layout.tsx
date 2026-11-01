import type { Metadata } from 'next';
import { Noto_Sans_KR } from 'next/font/google';
import './globals.css';
// 화면별 컴포넌트 CSS(편집기처럼 겹치는 규칙이 많은 화면). 순서가 겹침 순서다.
import './styles/frame.css';
import './styles/shell.css';
import './styles/ui.css';
import './styles/tracking.css';
import './styles/autopost.css';
import './styles/studio.css';
import './styles/results.css';
import './styles/editor.css';
import './styles/make.css';
import './styles/desk.css';
import './styles/video-editor.css';
import './styles/nle.css';
import './styles/fold.css';
import { LegacyShell } from '@/components/layouts/app-shell';
import { QueryProvider } from '@/lib/api/query-provider';
import { Toaster } from '@/components/ui/toaster';

// 화면 글꼴: Noto Sans KR. next/font가 빌드할 때 받아 앱이 직접 제공한다(실행 중 Google 요청 없음).
const notoSans = Noto_Sans_KR({
  weight: ['400', '500', '700', '900'],
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-noto',
});

export const metadata: Metadata = {
  title: 'Cora · 콘텐츠 제작실',
  description: '카드뉴스와 릴스를 만들고, 승인한 것만 게시합니다',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // 브라우저 확장(Grammarly 등)이 React가 붙기 전에 <html>·<body>에 속성을 끼워 넣어 개발 모드에서 hydration 경고가 뜬다.
    // 앱 코드와 무관하므로 이 두 태그에만 건다(자식 트리의 진짜 불일치는 그대로 올라온다).
    <html lang="ko" className={notoSans.variable} suppressHydrationWarning>
      <body suppressHydrationWarning>
        <QueryProvider>
          <LegacyShell>{children}</LegacyShell>
          <Toaster />
        </QueryProvider>
      </body>
    </html>
  );
}
