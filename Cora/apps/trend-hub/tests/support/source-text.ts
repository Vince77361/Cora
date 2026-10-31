// 원문 코드를 검사하는 시험용(11/1 prettier 도입): 줄바꿈·들여쓰기·구두점 주변 공백을 걷어 예전 압축 모양과 비교할 수 있게 한다.
// 낱말 사이 공백(예: 'type Source', 한글 문장)은 한 칸으로 남긴다.
import { readFileSync } from 'node:fs';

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
