/** Shrinks a chosen photo to at most 1080px on its long side as JPEG, so a save stays under the 3MB request limit. */
export async function resizeImage(file:File,max=1080,quality=.8):Promise<string>{
 if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw new Error('PNG, JPG, WebP 사진만 넣을 수 있습니다.');
 if(file.size>20*1024*1024)throw new Error('사진은 20MB 이하여야 합니다.');
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();img.src=url;await img.decode();
  const ratio=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight)),w=Math.round(img.naturalWidth*ratio),h=Math.round(img.naturalHeight*ratio);
  const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');if(!ctx)throw new Error('이 브라우저에서는 사진을 줄일 수 없습니다.');
  ctx.drawImage(img,0,0,w,h);return c.toDataURL('image/jpeg',quality);
 }finally{URL.revokeObjectURL(url);}
}
