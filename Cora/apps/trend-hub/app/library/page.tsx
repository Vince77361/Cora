import { Studio } from '@/features/card-editor';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Cora · 결과 보관함' };
export default function Page() {
  return <Studio initialView="library" />;
}
