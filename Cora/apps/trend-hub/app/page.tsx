import { redirect } from 'next/navigation';

// 홈은 결과 보관함으로 임시 연결한다(Match 화면이 들어올 때까지)(로그인은 각 화면이 처리한다).
export default function Home() {
  redirect('/library');
}
