import {LegalPage} from '@/components/cora/legal-page';
export const metadata={title:'Cora · 개인정보처리방침',description:'Cora 개인정보처리방침(초안)'};
export default function Page(){return <LegalPage title="Cora 개인정보처리방침" sections={[
 {heading:'처리하는 개인정보',body:'계정 이메일, 암호화한 비밀번호, 이용 기록(작업 저장·생성 횟수), 이용자가 올린 브랜드 자료와 사진·영상. (확정 전 초안)'},
 {heading:'처리 목적',body:'로그인과 작업 저장, 카드·영상 제작, 사용량 한도와 비용 관리, 오류 확인.'},
 {heading:'보관 기간',body:'계정을 지우면 지체 없이 지웁니다. 법령이 보관을 정한 기록은 그 기간만 보관합니다. 자동 백업은 7일분만 둡니다.'},
 {heading:'제3자 제공과 처리 위탁',body:'AI 생성을 요청하면 요청 문장과 자료가 AI 제공사로 전송됩니다. Instagram을 연결하면 공식 API로 계정 자료를 읽습니다. 그 밖에 제3자에게 제공하지 않습니다.'},
 {heading:'이용자의 권리',body:'열람·정정·삭제·처리 정지를 요청할 수 있습니다. 설정 화면 또는 문의로 요청합니다.'},
 {heading:'문의처',body:'개인정보 보호 책임자와 연락처는 확정 후 적습니다.'},
]}/>;}
