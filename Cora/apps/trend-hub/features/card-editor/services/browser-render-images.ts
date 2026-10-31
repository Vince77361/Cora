const IMAGE_INVALID =
  '사진을 온전히 읽을 수 없어 PNG를 만들지 않았습니다. 사진을 교체하고 저장해 주세요.';
const IMAGE_LIMIT = '사진의 픽셀 수가 브라우저 변환 한도를 넘습니다. 작은 사진으로 교체해 주세요.';
export const MAX_BROWSER_IMAGE_PIXELS = 16_000_000;
type Decode = (src: string) => Promise<{ width: number; height: number }>;
async function decode(src: string) {
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    image.removeAttribute('src');
  }
}
/** Image.decode on the outer SVG can succeed even if one embedded photo is omitted.
 * Only server/editor-generated SVG is accepted here. Decode its embedded raster images individually.
 * Decoder success and selected pixels are not a guarantee of photo/font/design quality.
 */
export async function assertBrowserRenderImages(
  svgs: readonly string[],
  decodeImage: Decode = decode
) {
  const seen = new Set<string>();
  for (const svg of svgs)
    for (const tag of svg.match(/<image\b[^>]*>/g) ?? []) {
      const src = /\bhref="([^"]*)"/.exec(tag)?.[1],
        match = src && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
      if (!match || src!.length > 400000) throw new Error(IMAGE_INVALID);
      let bytes: Uint8Array;
      try {
        const binary = atob(match[2]);
        if (!binary || btoa(binary) !== match[2]) throw new Error();
        bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      } catch {
        throw new Error(IMAGE_INVALID);
      }
      const kind = match[1],
        view = new DataView(bytes.buffer);
      const text = (start: number, end: number) =>
        String.fromCharCode(...bytes.subarray(start, end));
      const valid =
        kind === 'png'
          ? bytes.length >= 24 &&
            [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v) &&
            text(12, 16) === 'IHDR'
          : kind === 'jpeg'
            ? bytes.length >= 4 &&
              bytes[0] === 255 &&
              bytes[1] === 216 &&
              bytes[bytes.length - 2] === 255 &&
              bytes[bytes.length - 1] === 217
            : bytes.length >= 12 &&
              text(0, 4) === 'RIFF' &&
              text(8, 12) === 'WEBP' &&
              view.getUint32(4, true) + 8 === bytes.length;
      if (!valid) throw new Error(IMAGE_INVALID);
      // PNG dimensions are available before decode. Other formats also check decoded dimensions below.
      if (kind === 'png' && view.getUint32(16) * view.getUint32(20) > MAX_BROWSER_IMAGE_PIXELS)
        throw new Error(IMAGE_LIMIT);
      if (seen.has(src!)) continue;
      let dimensions: { width: number; height: number };
      try {
        dimensions = await decodeImage(src!);
      } catch {
        throw new Error(IMAGE_INVALID);
      }
      if (
        !Number.isSafeInteger(dimensions.width) ||
        !Number.isSafeInteger(dimensions.height) ||
        dimensions.width < 1 ||
        dimensions.height < 1
      )
        throw new Error(IMAGE_INVALID);
      if (dimensions.width * dimensions.height > MAX_BROWSER_IMAGE_PIXELS)
        throw new Error(IMAGE_LIMIT);
      seen.add(src!);
    }
}
