import {LegalPage} from '@/components/cora/legal-page';
export const metadata={title:'Cora · 이용약관',description:'Cora 이용약관(초안)'};
export default function Page(){return <LegalPage title="Cora 이용약관" sections={[
 {heading:'목적',body:'이 약관은 Cora 서비스의 이용 조건과 절차, 이용자와 운영자의 권리·의무를 정합니다. (확정 전 초안)'},
 {heading:'서비스 내용',body:'Cora는 브랜드 자료를 바탕으로 카드뉴스·영상 초안을 만들고 사람이 고치고 확정하도록 돕습니다. AI 결과는 초안이며 게시 전 사람이 확인해야 합니다.'},
 {heading:'계정과 보안',body:'이용자는 자기 계정과 비밀번호를 관리합니다. 다른 사람의 계정이나 고객사 자료를 허락 없이 쓰지 않습니다.'},
 {heading:'이용자 자료',body:'이용자가 올린 자료와 만든 콘텐츠의 권리는 이용자에게 있습니다. 운영자는 서비스 제공에 필요한 범위에서만 처리합니다.'},
 {heading:'유료 기능과 환불',body:'요금제·무료 기간·환불은 결제 기능을 붙일 때 정해 이 약관에 적습니다. (결제 설계 제안서 참고)'},
 {heading:'책임의 한계',body:'AI가 만든 문장·숫자의 사실 여부는 이용자가 확인합니다. 운영자는 고의·중과실이 없는 한 게시 결과에 책임지지 않습니다.'},
]}/>;}
