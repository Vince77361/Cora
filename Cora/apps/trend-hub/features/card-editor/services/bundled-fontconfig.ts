// 서버 PNG 렌더가 번들 한글 글꼴을 찾도록 fontconfig를 맞춘다.
import path from 'node:path';
/**
 * sharp/librsvg가 첫 글자를 그리기 전에 fontconfig를 번들 글꼴로 향하게 한다.
 * 운영자가 정한 FONTCONFIG_FILE은 그대로 둔다. SVG 글자를 그리기 전에 먼저 불러야 한다.
 */
export function useBundledFontconfig(env: Record<string, string | undefined> = process.env) {
  if (!env.FONTCONFIG_FILE)
    env.FONTCONFIG_FILE = path.join(
      process.env.CORA_BUNDLED_FONT_DIR || path.join(process.cwd(), 'assets', 'fonts'),
      'fonts.conf'
    );
  return env.FONTCONFIG_FILE;
}
