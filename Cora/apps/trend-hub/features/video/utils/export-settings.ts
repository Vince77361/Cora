// 최종 렌더의 내보내기 설정과 검증.
/** 최종 렌더 내보내기 선택. MP4는 항상 만들고, GIF는 그것으로 만드는 더 작은 무음 추가 파일이다. */
export interface ExportSettings {
  format: 'mp4' | 'gif';
  scale: 1 | 0.75 | 0.5;
  fps: 24 | 30;
  quality: 'high' | 'standard' | 'small';
}
export const DEFAULT_EXPORT: ExportSettings = {
  format: 'mp4',
  scale: 1,
  fps: 30,
  quality: 'standard',
};
export const EXPORT_CHOICES = {
  format: [
    ['mp4', 'MP4 (소리 있음)'],
    ['gif', 'MP4 + GIF (소리 없음, 움짤)'],
  ],
  scale: [
    [1, '원본 크기'],
    [0.75, '75%'],
    [0.5, '50% (작은 파일)'],
  ],
  fps: [
    [30, '30fps'],
    [24, '24fps (영화 느낌·작은 파일)'],
  ],
  quality: [
    ['high', '높음'],
    ['standard', '보통'],
    ['small', '작게'],
  ],
} as const;
export const CRF = { high: 17, standard: 20, small: 26 } as const;
export const GIF_MAX_SECONDS = 30,
  GIF_WIDTH = 480,
  GIF_FPS = 12;

export function validateExport(value: unknown): ExportSettings {
  if (value === undefined) return DEFAULT_EXPORT;
  const v = value as Record<string, unknown>,
    pick = <K extends keyof typeof EXPORT_CHOICES>(k: K, label: string) => {
      const ok = EXPORT_CHOICES[k].map(c => c[0]) as readonly unknown[];
      if (!ok.includes(v?.[k])) throw new Error(`내보내기 ${label}을 목록에서 골라 주세요.`);
      return v[k];
    };
  return {
    format: pick('format', '형식') as ExportSettings['format'],
    scale: pick('scale', '크기') as ExportSettings['scale'],
    fps: pick('fps', '프레임') as ExportSettings['fps'],
    quality: pick('quality', '화질') as ExportSettings['quality'],
  };
}
