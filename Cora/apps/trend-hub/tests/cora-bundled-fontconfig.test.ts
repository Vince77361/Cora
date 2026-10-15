import {test} from 'node:test';
import assert from 'node:assert/strict';
import {useBundledFontconfig} from '../lib/cora/bundled-fontconfig';
// Must be set before sharp renders any text in this process.
const configured=useBundledFontconfig();
import sharp from 'sharp';

const render=async(family:string)=>(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="120"><rect width="900" height="120" fill="#fff"/><text x="10" y="90" font-size="80" font-family="${family}" fill="#000">평일 점심 4,500원</text></svg>`)).png().toBuffer());

test('server rendering finds the bundled fonts by name (D04)',async()=>{
 assert.match(configured,/assets\/fonts\/fonts\.conf$/);
 const pretendard=await render('Pretendard'),noto=await render('Noto Sans KR');
 assert.notDeepEqual(pretendard,noto,'the two bundled fonts draw differently, so both were found');
});
test('an operator FONTCONFIG_FILE is not replaced',()=>{
 const env={FONTCONFIG_FILE:'/etc/custom.conf'} as NodeJS.ProcessEnv;assert.equal(useBundledFontconfig(env),'/etc/custom.conf');
});
