import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BUNDLED_FONTS,missingGlyphs,assertGlyphs,layoutText,textSvg} from '../lib/cora/video/text-outline';

test('only the two bundled Korean fonts are offered (D143)',()=>{
 assert.deepEqual(BUNDLED_FONTS.map(f=>f.id),['pretendard','noto-sans-kr']);
 for(const f of BUNDLED_FONTS)assert(f.sample.includes('점심시간'),'each font shows a Korean sample line');
});

test('Korean, digits and common punctuation are all in both bundled fonts',()=>{
 for(const f of BUNDLED_FONTS)assert.deepEqual(missingGlyphs('평일 점심 11:30~14:00, 라떼 4,500원! (1인석) 「DM」',f.id),[]);
});

test('characters the font cannot draw are reported before rendering',()=>{
 const missing=missingGlyphs('점심 \u{1F600} 𠀀','pretendard');
 assert(missing.includes('\u{1F600}'));assert(missing.includes('𠀀'));
 assert.throws(()=>assertGlyphs(['평일 점심','이모지 \u{1F600}'],'pretendard'),/글꼴에 없는 글자.*\u{1F600}/u);
 assert.doesNotThrow(()=>assertGlyphs(['평일 점심 4,500원'],'noto-sans-kr'));
});

test('long Korean text wraps by character within the width, English by word',()=>{
 const ko=layoutText('샘플카페 하루의 평일 점심 세트는 샌드위치와 라떼가 함께 나옵니다',{font:'pretendard',weight:700,size:60,maxWidth:600});
 assert(ko.lines.length>1);assert(ko.lines.every(l=>l.width<=600+0.5));
 const original='샘플카페 하루의 평일 점심 세트는 샌드위치와 라떼가 함께 나옵니다';
 assert.equal(ko.lines.map(l=>l.text).join('').replace(/ /g,''),original.replace(/ /g,''),'no character is lost or added');
 const en=layoutText('Order lunch ahead by direct message',{font:'pretendard',weight:400,size:60,maxWidth:500});
 assert(en.lines.every(l=>!l.text.startsWith(' ')&&!l.text.endsWith(' ')));
 assert(en.lines.every(l=>/^(\S+ ?)+$/.test(l.text)),'words are not split');
 assert.equal(en.lines.map(l=>l.text).join(' '),'Order lunch ahead by direct message');
});

test('explicit line breaks are kept and height follows line count',()=>{
 const two=layoutText('평일 점심\n5분 픽업',{font:'noto-sans-kr',weight:400,size:50,maxWidth:1000,lineHeight:1.3});
 assert.deepEqual(two.lines.map(l=>l.text),['평일 점심','5분 픽업']);
 assert.equal(two.height,Math.round(50*1.3*2));
});

test('text becomes vector paths, so no system font is needed to draw it',()=>{
 const svg=textSvg('평일 점심 4,500원',{font:'pretendard',weight:700,size:64,maxWidth:900,x:540,y:200,align:'center',color:'#ffffff',highlight:{words:['4,500원'],color:'#ffd84d'}});
 assert(svg.includes('<path'));assert(!svg.includes('<text'));assert(!/font-family/.test(svg));
 assert(svg.includes('fill="#ffffff"'));assert(svg.includes('fill="#ffd84d"'),'highlight word gets its own color');
 assert.throws(()=>textSvg('이모지 \u{1F600}',{font:'pretendard',weight:700,size:64,maxWidth:900,x:0,y:0,align:'left',color:'#000000'}),/글꼴에 없는 글자/);
});
