// 서버 렌더가 번들 글꼴을 이름으로 찾는지, 운영자 설정을 지키는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useBundledFontconfig } from '../services/bundled-fontconfig';
// 이 프로세스에서 sharp가 글자를 그리기 전에 먼저 설정해야 한다.
const configured = useBundledFontconfig();
import sharp from 'sharp';

const render = async (family: string) =>
  await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="120"><rect width="900" height="120" fill="#fff"/><text x="10" y="90" font-size="80" font-family="${family}" fill="#000">평일 점심 4,500원</text></svg>`
    )
  )
    .png()
    .toBuffer();

test('서버 렌더링이 번들 글꼴을 이름으로 찾는다 (D04)', async () => {
  assert.match(configured, /assets\/fonts\/fonts\.conf$/);
  const pretendard = await render('Pretendard'),
    noto = await render('Noto Sans KR');
  assert.notDeepEqual(pretendard, noto, '두 번들 글꼴이 다르게 그려지므로 둘 다 찾은 것이다');
});
test('운영자가 정한 FONTCONFIG_FILE은 바뀌지 않는다', () => {
  const env = { FONTCONFIG_FILE: '/etc/custom.conf' };
  assert.equal(useBundledFontconfig(env), '/etc/custom.conf');
});
