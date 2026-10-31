// D121 카드 사진 고르기: 이 브랜드 저장 콘텐츠의 사진만, 같은 사진은 한 번만, 사진 바이트를 돌려준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandPhotos, photoHash, imageBytes } from '@/features/brands/services/brand-photos';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const jpg = 'data:image/jpeg;base64,/9j/AAAA';
const proj = (id: string, clientId: string, images: (string | undefined)[]) => ({
  id,
  clientId,
  idea: id + ' 제목',
  slides: images.map((image, i) => ({
    id: 's' + i,
    headline: '',
    body: '',
    ...(image ? { image } : {}),
  })),
});
test('이 브랜드 사진만, 같은 사진은 한 번만, 위치와 해시', () => {
  const list = brandPhotos(
    [proj('a', 'c1', [png, undefined, png]), proj('b', 'c2', [jpg]), proj('c', 'c1', [jpg])],
    'c1'
  );
  assert.deepEqual(
    list.map(p => [p.projectId, p.slide]),
    [
      ['a', 0],
      ['c', 0],
    ]
  );
  assert.equal(list[0].hash, photoHash(png));
});
test('사진 바이트와 형식', () => {
  const f = imageBytes(png)!;
  assert.equal(f.type, 'image/png');
  assert.equal(f.bytes.subarray(1, 4).toString(), 'PNG');
  assert.equal(imageBytes('data:text/html;base64,AAAA'), null);
});
