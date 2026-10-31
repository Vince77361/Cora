import { redirect } from 'next/navigation';

// 홈은 만들기로 보낸다(로그인은 각 화면이 처리한다).
export default function Home() {
  redirect('/prepare');
}
