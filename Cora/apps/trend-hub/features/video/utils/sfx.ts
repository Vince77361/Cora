// 효과음 종류와 검증.
/**
 * 장면에 얹는 효과음. 기본 소리 네 가지는 렌더 때 FFmpeg가 합성하므로 제3자 음원도, 추적할 라이선스도 없다.
 * 그 밖의 소리는 사용자가 직접 올린 오디오여야 한다.
 */
export const BUILTIN_SFX = [
  { id: 'builtin:ding', label: '띵 (알림)' },
  { id: 'builtin:pop', label: '뽁 (등장)' },
  { id: 'builtin:whoosh', label: '휙 (넘김)' },
  { id: 'builtin:click', label: '딸깍 (클릭)' },
] as const;
export const MAX_SCENE_SFX = 3;
export interface SceneSfx {
  sound: string;
  at: number;
  volume: number;
}

export const SFX_SOURCES: Record<string, { src: string; filter: string }> = {
  'builtin:ding': {
    src: 'sine=frequency=1320:sample_rate=48000:duration=0.6',
    filter: 'afade=t=in:d=0.005,afade=t=out:st=0.04:d=0.56,volume=0.5',
  },
  'builtin:pop': {
    src: 'sine=frequency=520:sample_rate=48000:duration=0.12',
    filter: 'afade=t=in:d=0.004,afade=t=out:st=0.02:d=0.1,volume=0.8',
  },
  'builtin:whoosh': {
    src: 'anoisesrc=color=pink:sample_rate=48000:duration=0.7:amplitude=0.6',
    filter: 'highpass=f=500,lowpass=f=5000,afade=t=in:d=0.3,afade=t=out:st=0.3:d=0.4',
  },
  'builtin:click': {
    src: 'sine=frequency=2400:sample_rate=48000:duration=0.04',
    filter: 'afade=t=out:st=0.005:d=0.035,volume=0.7',
  },
};
const OWN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|wav|m4a|aac|ogg)$/i;

export function validateSfx(value: unknown, where: string, seconds: number): SceneSfx[] {
  if (!Array.isArray(value) || value.length > MAX_SCENE_SFX)
    throw new Error(`${where} 효과음은 ${MAX_SCENE_SFX}개까지입니다.`);
  return value.map((raw, k) => {
    const x = raw as Record<string, unknown>,
      n = `${where} ${k + 1}번째 효과음`;
    if (!x || typeof x.sound !== 'string' || !(x.sound in SFX_SOURCES || OWN.test(x.sound)))
      throw new Error(`${n}을 목록에서 골라 주세요.`);
    if (typeof x.at !== 'number' || !(x.at >= 0 && x.at < seconds))
      throw new Error(`${n} 시작 시각은 장면 안(0~${seconds}초)이어야 합니다.`);
    if (typeof x.volume !== 'number' || !(x.volume >= 0 && x.volume <= 1.5))
      throw new Error(`${n} 볼륨을 확인해 주세요.`);
    return {
      sound: x.sound,
      at: Math.round(x.at * 100) / 100,
      volume: Math.round(x.volume * 100) / 100,
    };
  });
}
