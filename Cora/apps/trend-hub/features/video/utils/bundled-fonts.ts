// 번들 글꼴 목록과 타입. 서버·브라우저 어디서나 쓰도록 node 모듈을 쓰지 않는다.
export type FontId = 'pretendard' | 'noto-sans-kr';
export type Weight = 400 | 700;
export const BUNDLED_FONTS: {
  id: FontId;
  label: string;
  sample: string;
  files: Record<Weight, string>;
}[] = [
  {
    id: 'pretendard',
    label: '프리텐다드',
    sample: '점심시간, 오늘도 짧죠',
    files: { 400: 'Pretendard-Regular.otf', 700: 'Pretendard-Bold.otf' },
  },
  {
    id: 'noto-sans-kr',
    label: 'Noto Sans KR',
    sample: '점심시간, 오늘도 짧죠',
    files: { 400: 'NotoSansKR-Regular.otf', 700: 'NotoSansKR-Bold.otf' },
  },
];
