'use client';
import {useState} from 'react';
import type {CardRatio} from '@/lib/cora/editor/ratio-copy';
export function RatioCopy({ratio,disabled,onCopy}:{ratio:CardRatio;disabled:boolean;onCopy:(ratio:CardRatio)=>Promise<void>}){
 const [target,setTarget]=useState<CardRatio>(ratio==='1:1'?'4:5':'1:1');
 return <section><h4>다른 비율로 새 사본</h4><label>사본 비율 <select aria-label="사본 비율" disabled={disabled} value={target} onChange={e=>setTarget(e.target.value as CardRatio)}><option>1:1</option><option>4:5</option><option>9:16</option></select></label> <button type="button" disabled={disabled||target===ratio} onClick={()=>void onCopy(target)}>비율 사본 만들기</button><p>현재 편집 내용으로 저장 전 사본을 엽니다. 원래 저장본은 유지됩니다. 추가 요소의 비율과 회전을 유지해 상자를 재배치하고, 잠긴 요소는 그대로 둡니다. 기본 본문 넘침이나 최소 글자 크기 오류가 있으면 사본을 열지 않습니다. 사진 가림·실제 글자 영역은 사본에서 다시 검사해 주세요.</p></section>;
}
