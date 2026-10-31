import { LegalPage } from '@/features/auth';
import { PRIVACY } from '@/features/auth';
export const metadata = {
  title: 'Cora · 개인정보처리방침',
  description: 'Cora 개인정보처리방침(초안)',
};
export default function Page() {
  return (
    <LegalPage title={PRIVACY.title} sections={PRIVACY.sections} effective={PRIVACY.effective} />
  );
}
