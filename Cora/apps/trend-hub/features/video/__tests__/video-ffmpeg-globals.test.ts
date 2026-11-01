// 데모 서버 ffmpeg 5.1(Debian bookworm): 전역 옵션(-filter_threads 등)은 입력·출력 옵션 앞에 둔다.
// 출력 자리에 두면 옛 버전이 거부해 '영상 소리를 만들지 못했습니다'로 MP4가 만들어지지 않았다(11/2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalAudioChain, hoistGlobalOptions } from '../render/scene-video';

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

// 데모 ffmpeg 5.1 로그(11/2): "Cannot select channel layout for the link between filters Parsed_aresample_2 and format_out_0_0".
// 이어 붙인 음성에 채널 정보가 없으면 옛 ffmpeg는 출력 채널을 정하지 못한다. 크기 맞추기 앞뒤로 48kHz 스테레오를 못 박는다.
test('최종 소리 줄은 입력을 48kHz 스테레오로 맞추고, 출력도 48kHz 스테레오로 못 박는다', () => {
  for (const loud of [true, false]) {
    const c = finalAudioChain('[0:a]', loud, -14);
    assert.match(c, /^\[0:a\]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,/);
    assert.match(c, /aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo\[aout\]$/);
    assert.equal(/loudnorm=I=-14/.test(c), loud);
  }
});
