/** Reference against the SVG canvas only; photos and overlapping layers need visual review. */
export function canvasColor(svg: string | undefined): string | null {
  return svg?.match(/^<svg\b[^>]*><rect\b[^>]*\bfill="(#[0-9a-f]{6})"/i)?.[1] ?? null;
}
function channels(color: string): number[] | null {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return null;
  return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
}
function luminance(rgb: number[]): number {
  const linear = rgb.map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
export function layerTextContrast(color: string, background: string, opacity = 1): number | null {
  const foreground = channels(color),
    base = channels(background);
  if (!foreground || !base || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) return null;
  const text = luminance(foreground.map((v, i) => v * opacity + base[i] * (1 - opacity))),
    back = luminance(base);
  return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
}
export function recommendedLayerTextColor(background: string | undefined | null): string | null {
  if (!background) return null;
  const white = layerTextContrast('#ffffff', background),
    dark = layerTextContrast('#193b32', background);
  if (white === null || dark === null) return null;
  return white > dark ? '#ffffff' : '#193b32';
}
