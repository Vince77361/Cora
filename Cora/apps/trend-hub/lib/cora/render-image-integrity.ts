import { createHash } from 'node:crypto';
import sharp from 'sharp';

/** Technical decode bound, not a design/quality limit. Saved bytes and SVG remain unchanged. */
export const MAX_RENDER_IMAGE_PIXELS = 16_000_000;
/** librsvg can silently omit an undecodable embedded image and still produce a valid PNG.
 * Validate visible images in the server-generated SVG bundle before rasterizing any card.
 * Hidden layers are absent from artwork SVG; saved-image export keeps its header-only contract.
 */
export async function assertRenderImages(svgs: readonly string[]) {
  const seen = new Set<string>();
  for (const svg of svgs)
    for (const tag of svg.match(/<image\b[^>]*>/g) ?? []) {
      const src = /\bhref="([^"]*)"/.exec(tag)?.[1],
        match = src && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
      if (!match || src!.length > 400000) throw new Error('RENDER_IMAGE_INVALID');
      const bytes = Buffer.from(match[2], 'base64');
      if (!bytes.length || bytes.toString('base64') !== match[2])
        throw new Error('RENDER_IMAGE_INVALID');
      const key = match[1] + ':' + createHash('sha256').update(bytes).digest('hex');
      if (seen.has(key)) continue;
      try {
        // Header metadata does not allocate the decoded raster; cap before the full decode below.
        const meta = await sharp(bytes, { limitInputPixels: false, failOn: 'warning' }).metadata();
        if (meta.format !== match[1] || !meta.width || !meta.height || (meta.pages ?? 1) !== 1)
          throw new Error('RENDER_IMAGE_INVALID');
        if (meta.width * meta.height > MAX_RENDER_IMAGE_PIXELS)
          throw new Error('RENDER_IMAGE_LIMIT');
        // stats forces a full decode; metadata alone cannot detect truncated pixel data.
        await sharp(bytes, {
          limitInputPixels: MAX_RENDER_IMAGE_PIXELS,
          failOn: 'warning',
        }).stats();
      } catch (e) {
        if (e instanceof Error && e.message === 'RENDER_IMAGE_LIMIT') throw e;
        throw new Error('RENDER_IMAGE_INVALID');
      }
      seen.add(key);
    }
}
