// 편집기 뷰어가 사용자 본인의 영상·음악 파일을 재생하도록 내려 준다. 영상 되감기에 필요한 Range 요청을 받는다.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};
export const mediaType = (ext: string) => TYPES[ext] ?? 'application/octet-stream';

/** `bytes=a-b` 하나만 받는다(브라우저 재생기가 보내는 꼴). 범위가 틀리면 416. */
export function parseRange(
  header: string | null,
  size: number
): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return 'bad';
  let start: number, end: number;
  if (!m[1]) {
    const n = Number(m[2]);
    if (!n) return 'bad';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  return start > end || start >= size ? 'bad' : { start, end };
}

export async function mediaResponse(file: string, ext: string, range: string | null) {
  const size = (await stat(file)).size,
    r = parseRange(range, size);
  const head = {
    'Content-Type': mediaType(ext),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  };
  if (r === 'bad')
    return new Response(null, {
      status: 416,
      headers: { ...head, 'Content-Range': `bytes */${size}` },
    });
  const { start, end } = r ?? { start: 0, end: size - 1 };
  const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
  return new Response(body, {
    status: r ? 206 : 200,
    headers: {
      ...head,
      'Content-Length': String(end - start + 1),
      ...(r ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    },
  });
}
