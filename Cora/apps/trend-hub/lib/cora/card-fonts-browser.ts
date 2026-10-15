/** Browser-only helpers for the bundled card fonts (D04): page @font-face and fonts embedded in exported SVGs. */
export const FONT_FACES=[['Pretendard','pretendard',400],['Pretendard','pretendard',700],['Noto Sans KR','noto-sans-kr',400],['Noto Sans KR','noto-sans-kr',700]] as const;
export const fontFaceCss=()=>FONT_FACES.map(([family,id,weight])=>`@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(/api/cora/fonts/${id}-${weight}) format('opentype')}`).join('');
const cache=new Map<string,Promise<string>>();
async function dataUrl(id:string,weight:number){
 const key=`${id}-${weight}`;
 if(!cache.has(key))cache.set(key,fetch(`/api/cora/fonts/${key}`).then(async r=>{if(!r.ok)throw new Error('글꼴 파일을 불러오지 못했습니다.');const b=new Uint8Array(await r.arrayBuffer());let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return `data:font/otf;base64,${btoa(s)}`;}));
 return cache.get(key)!;
}
/** An SVG drawn into <img>/canvas cannot load page fonts, so the bundled fonts it names are embedded first. */
export async function embedCardFonts(svg:string){
 const used=FONT_FACES.filter(([family])=>svg.includes(family));if(!used.length)return svg;
 const faces=await Promise.all(used.map(async([family,id,weight])=>`@font-face{font-family:'${family}';font-weight:${weight};src:url(${await dataUrl(id,weight)}) format('opentype')}`));
 return svg.replace(/(<svg[^>]*>)/,`$1<style>${faces.join('')}</style>`);
}
