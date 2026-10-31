import { redirect } from 'next/navigation';

// 홈은 임시로 작업 화면으로 보낸다(Task 2에서 로그인·결과 보관함 이동 페이지로 바뀐다).
export default function Home() {
  redirect('/workspace');
}
