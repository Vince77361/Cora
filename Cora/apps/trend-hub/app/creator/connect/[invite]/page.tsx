import { CreatorConnect } from '@/features/creator-tracking';
export const metadata = { title: 'Cora · 협업 게시물 성과 연결', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ invite: string }> }) {
  const { invite } = await params;
  return <CreatorConnect invite={invite} />;
}
