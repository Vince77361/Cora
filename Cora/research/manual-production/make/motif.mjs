// 브랜드 무늬: 브리프 visual.motif 를 CSS 로만 그린다(이미지 생성 없음). 글자가 아니므로 OCR 대상이 아니다.
// onDark: 진한 바탕(표지·영상)에는 흰 선, 연한 바탕(본문 카드)에는 검은 선.
export function motifCss(motif, onDark) {
  const line = onDark ? 'rgba(255,255,255,.09)' : 'rgba(0,0,0,.06)';
  const light = onDark ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.55)';
  return {
    grid: `background-image:linear-gradient(${line} 2px,transparent 2px),linear-gradient(90deg,${line} 2px,transparent 2px);background-size:54px 54px`,
    tiles: `background-image:radial-gradient(circle at 82% 8%,${light},transparent 45%),linear-gradient(${line} 3px,transparent 3px),linear-gradient(90deg,${line} 3px,transparent 3px);background-size:100% 100%,132px 132px,132px 132px`,
    wood: `background-image:radial-gradient(ellipse at 85% 0%,rgba(255,214,150,${onDark ? '.30' : '.45'}),transparent 55%),repeating-linear-gradient(97deg,${onDark ? 'rgba(0,0,0,.07)' : 'rgba(122,62,29,.06)'} 0 5px,transparent 5px 13px,${onDark ? 'rgba(0,0,0,.035)' : 'rgba(122,62,29,.03)'} 13px 27px)`,
  }[motif];
}
