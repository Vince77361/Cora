// 글자 수 표시(장면 글 입력칸 옆). 템플릿 화면에서 옮겨 왔다(템플릿으로 만들기는 10/27에 없앴다).
import s from './editor.module.css';
import { textLimit } from '@/features/video/utils/editing';
export function Counter({ value, max }: { value: string; max?: number }) {
  const l = textLimit(value, max);
  return (
    <span className={`${s.count} ${l.over ? s.over : ''}`}>
      {l.max ? `${l.count}/${l.max}자` : `${l.count}자`}
      {l.over ? ' · 길면 글자가 작아질 수 있어요' : ''}
    </span>
  );
}
