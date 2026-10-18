const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export function pngSize(buf) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(SIG)) throw new Error('PNG 가 아닙니다');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
