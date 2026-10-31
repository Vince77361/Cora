// 원문 코드를 검사하는 시험용(11/1 prettier 도입): 줄바꿈·들여쓰기·구두점 주변 공백을 걷어 예전 압축 모양과 비교할 수 있게 한다.
// 낱말 사이 공백(예: 'type Source', 한글 문장)은 한 칸으로 남긴다.
import { readFileSync, readdirSync } from 'node:fs';

export function compactSource(text: string) {
  return (
    text
      .replace(/\s+/g, ' ')
      .replace(/ ([(){}[\],;:=<>!?&|+*/.`'"])/g, '$1')
      // JSX 속성 사이(`} name=`·`" name=`)의 한 칸은 남긴다.
      .replace(/([(){}[\],;:=<>!?&|+*/.`'"]) (?![A-Za-z_$\uAC00-\uD7A3])/g, '$1')
      .replace(/([({[,;:=<>!?&|+*/.]) /g, '$1')
      .replace(/([)\]]) /g, '$1')
      .replace(/,([)\]}])/g, '$1')
      .replace(/return\(([\s\S]*?)\);/g, (m, body: string) =>
        body.startsWith('<') ? `return ${body};` : m
      )
  );
}
export function readSource(path: string | URL) {
  return compactSource(readFileSync(path, 'utf8'));
}
/** 카드 스튜디오는 조각으로 나뉘어 있다(11/1). 화면·훅·동작 파일을 한데 이어 붙여 원문을 검사한다. */
export function readStudioSource(options: { compact?: boolean } = {}) {
  const base = 'features/card-editor';
  const files = [
    `${base}/components/studio.tsx`,
    ...readdirSync(`${base}/components/studio`).map(f => `${base}/components/studio/${f}`),
    ...readdirSync(`${base}/hooks/studio`).map(f => `${base}/hooks/studio/${f}`),
  ];
  const text = files.map(f => readFileSync(f, 'utf8')).join('\n');
  return options.compact === false ? text : compactSource(text);
}
