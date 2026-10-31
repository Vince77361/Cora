import { Studio } from '@/features/card-editor';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Cora · 설정' };
export default function Page() {
  return <Studio initialView="settings" />;
}
