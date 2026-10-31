import { toErrorMessage } from '@/lib/http/errors';
import { apiFetch } from '@/lib/api/client';
// 브라우저에서 사진을 줄이고 장면 영상을 올리는 코드.
/** 고른 사진을 긴 변 최대 1080px의 JPEG로 줄여, 저장 요청이 3MB 제한 아래에 머물게 한다. */
export async function resizeImage(file: File, max = 1080, quality = 0.8): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type))
    throw new Error('PNG, JPG, WebP 사진만 넣을 수 있습니다.');
  if (file.size > 20 * 1024 * 1024) throw new Error('사진은 20MB 이하여야 합니다.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)),
      w = Math.round(img.naturalWidth * ratio),
      h = Math.round(img.naturalHeight * ratio);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('이 브라우저에서는 사진을 줄일 수 없습니다.');
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 장면 영상을 조각으로 나눠 사용자의 원본 저장소에 올리고 id와 길이를 돌려준다 (F003). */
export async function uploadVideo(
  file: File,
  onProgress: (pct: number) => void
): Promise<{ id: string; duration: number }> {
  if (file.size > 200 * 1024 * 1024) throw new Error('영상은 200MB 이하여야 합니다.');
  const post = async (url: string, init: RequestInit) => {
    try {
      return await apiFetch<any>(url, { method: 'POST', ...init }); // eslint-disable-line @typescript-eslint/no-explicit-any
    } catch (e) {
      throw new Error(toErrorMessage(e, '영상을 올리지 못했습니다.'));
    }
  };
  const begin = await post('/api/cora/video-sources', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: file.name, size: file.size }),
  });
  const id = begin.source.id as string,
    chunk = Math.min(6 * 1024 * 1024, Number(begin.chunkBytes) || 6 * 1024 * 1024);
  for (let off = 0; off < file.size; off += chunk) {
    onProgress(Math.round((off / file.size) * 100));
    await post(`/api/cora/video-sources/${id}/chunk?offset=${off}`, {
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file.slice(off, off + chunk),
    });
  }
  const done = await post(`/api/cora/video-sources/${id}/complete`, {
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  onProgress(100);
  return { id, duration: Number(done.source.duration) };
}
