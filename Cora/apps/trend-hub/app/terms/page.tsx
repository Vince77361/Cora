import { LegalPage } from '@/components/cora/legal-page';
import { TERMS } from '@/lib/cora/legal-text';
export const metadata = { title: 'Cora · 이용약관', description: 'Cora 이용약관(초안)' };
export default function Page() {
  return <LegalPage title={TERMS.title} sections={TERMS.sections} effective={TERMS.effective} />;
}
