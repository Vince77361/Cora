// 사진·영상의 색 보정 숫자와 FFmpeg·sharp 적용 코드.
/**
 * 장면 사진·영상(글자 제외)의 색 보정. 같은 숫자가 사진 경로(sharp, 정지 화면을 그리기 전)와
 * 영상 경로(FFmpeg 필터)를 모두 움직여서 두 곳의 모습이 같다.
 */
export const GRADE_PRESETS = [
  { id: 'none', label: '없음' },
  { id: 'warm', label: '따뜻하게' },
  { id: 'cool', label: '차갑게' },
  { id: 'mono', label: '흑백' },
  { id: 'vivid', label: '선명하게' },
  { id: 'film', label: '필름' },
] as const;
export type GradePreset = (typeof GRADE_PRESETS)[number]['id'];
/** 밝기 -0.3..0.3(더함), 대비 0.5..1.5, 채도 0..2(1은 그대로). */
export interface ColorGrade {
  preset: GradePreset;
  brightness: number;
  contrast: number;
  saturation: number;
}
export const NO_GRADE: ColorGrade = { preset: 'none', brightness: 0, contrast: 1, saturation: 1 };

const PRESET: Record<
  GradePreset,
  { sat: number; con: number; lift: number; gain: [number, number, number] }
> = {
  none: { sat: 1, con: 1, lift: 0, gain: [1, 1, 1] },
  warm: { sat: 1.05, con: 1, lift: 0, gain: [1.08, 1.01, 0.9] },
  cool: { sat: 1, con: 1, lift: 0, gain: [0.92, 1, 1.08] },
  mono: { sat: 0, con: 1.05, lift: 0, gain: [1, 1, 1] },
  vivid: { sat: 1.35, con: 1.1, lift: 0, gain: [1, 1, 1] },
  film: { sat: 0.82, con: 0.9, lift: 0.04, gain: [1.05, 1, 0.94] },
};
const num = (v: unknown, min: number, max: number, label: string) => {
  if (typeof v !== 'number' || !(v >= min && v <= max))
    throw new Error(`${label}은 ${min}~${max} 사이입니다.`);
  return Math.round(v * 100) / 100;
};
export function validateGrade(value: unknown, where: string): ColorGrade {
  const v = value as Record<string, unknown>;
  if (!v || typeof v !== 'object' || !GRADE_PRESETS.some(p => p.id === v.preset))
    throw new Error(`${where} 색 필터를 목록에서 골라 주세요.`);
  return {
    preset: v.preset as GradePreset,
    brightness: num(v.brightness, -0.3, 0.3, `${where} 밝기`),
    contrast: num(v.contrast, 0.5, 1.5, `${where} 대비`),
    saturation: num(v.saturation, 0, 2, `${where} 채도`),
  };
}
export const isNeutral = (g: ColorGrade | undefined) =>
  !g || (g.preset === 'none' && g.brightness === 0 && g.contrast === 1 && g.saturation === 1);

/** 합친 숫자: 대비·채도는 프리셋과 곱하고, 밝기는 프리셋의 올림에 더한다. */
export function gradeParams(g: ColorGrade) {
  const p = PRESET[g.preset];
  return {
    contrast: Math.round(g.contrast * p.con * 1000) / 1000,
    brightness: Math.round((g.brightness + p.lift) * 1000) / 1000,
    saturation: Math.round(g.saturation * p.sat * 1000) / 1000,
    gain: p.gain,
  };
}

/** FFmpeg 필터 체인(앞뒤 쉼표 없음). 바뀌는 것이 없으면 ''. */
export function gradeFilter(g: ColorGrade | undefined) {
  if (isNeutral(g)) return '';
  const p = gradeParams(g!),
    out = [`eq=contrast=${p.contrast}:brightness=${p.brightness}:saturation=${p.saturation}`];
  if (p.gain.some(x => x !== 1))
    out.push(`colorchannelmixer=rr=${p.gain[0]}:gg=${p.gain[1]}:bb=${p.gain[2]}`);
  return out.join(',');
}

type Sharp = import('sharp').Sharp;
/** 같은 보정을 sharp 파이프라인에서: out = 대비·(x−128)+128 + 255·밝기, 그다음 채도와 채널 이득. */
export function gradeSharp(img: Sharp, g: ColorGrade | undefined): Sharp {
  if (isNeutral(g)) return img;
  const p = gradeParams(g!);
  let out = img.linear(p.contrast, 128 - 128 * p.contrast + 255 * p.brightness);
  if (p.saturation !== 1) out = out.modulate({ saturation: p.saturation });
  if (p.gain.some(x => x !== 1))
    out = out.recomb([
      [p.gain[0], 0, 0],
      [0, p.gain[1], 0],
      [0, 0, p.gain[2]],
    ]);
  return out;
}
