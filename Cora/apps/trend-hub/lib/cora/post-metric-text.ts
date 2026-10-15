import type {MeasuredPost} from './strategy-model';

const number=(n:number|null)=>n===null?'자료 없음':n.toLocaleString('ko-KR');
const INSIGHTS=[['reach','도달'],['saves','저장'],['shares','공유'],['views','조회']] as const;

/** One post's numbers for list rows: likes and comments always, insight metrics only when observed. */
export function postMetricText(p:Pick<MeasuredPost,'likes'|'comments'|'shares'|'saves'|'views'|'reach'>){
 return [`좋아요 ${number(p.likes)}`,`댓글 ${number(p.comments)}`,...INSIGHTS.filter(([k])=>p[k]!==null).map(([k,label])=>`${label} ${number(p[k])}`)].join(' / ');
}
