import path from 'node:path';
/**
 * Points fontconfig (used by sharp/librsvg for server PNGs) at the bundled Korean fonts before the first
 * text render. An operator-set FONTCONFIG_FILE is kept. Must run before any SVG text is rasterized.
 */
export function useBundledFontconfig(env:Record<string,string|undefined>=process.env){
 if(!env.FONTCONFIG_FILE)env.FONTCONFIG_FILE=path.join(process.env.CORA_BUNDLED_FONT_DIR||path.join(process.cwd(),'assets','fonts'),'fonts.conf');
 return env.FONTCONFIG_FILE;
}
