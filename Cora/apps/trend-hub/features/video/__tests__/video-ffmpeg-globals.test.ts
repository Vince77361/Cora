// 데모 서버 ffmpeg 5.1(Debian bookworm): 전역 옵션(-filter_threads 등)은 입력·출력 옵션 앞에 둔다.
// 출력 자리에 두면 옛 버전이 거부해 '영상 소리를 만들지 못했습니다'로 MP4가 만들어지지 않았다(11/2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hoistGlobalOptions } from '../render/scene-video';

test('전역 옵션은 값과 함께 맨 앞으로 옮기고 나머지 순서는 그대로 둔다', () => {
  const args = [
    '-i',
    'voice.wav',
    '-filter_complex',
    'x',
    '-t',
    '20',
    '-filter_complex_threads',
    '1',
    '-filter_threads',
    '1',
    '-c:a',
    'aac',
    'out.m4a',
  ];
  assert.deepEqual(hoistGlobalOptions(args), [
    '-filter_complex_threads',
    '1',
    '-filter_threads',
    '1',
    '-i',
    'voice.wav',
    '-filter_complex',
    'x',
    '-t',
    '20',
    '-c:a',
    'aac',
    'out.m4a',
  ]);
  assert.deepEqual(hoistGlobalOptions(['-i', 'a', 'b']), ['-i', 'a', 'b']);
});
