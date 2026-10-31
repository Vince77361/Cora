/** Explicit embedded PCM WAV for a saved video. No URL, file path or generated voice.
 * The byte bound is a storage/decoder limit, not a licensing or sound-quality claim. */
export interface SavedAudio {
  name: string;
  license: string;
  data: string;
  volume: number;
  fadeOut: number;
}
export const MAX_SAVED_AUDIO_BYTES = 2 * 1024 * 1024;
const invalid = () => new Error('INVALID_SAVED_AUDIO');
export function savedAudioBytes(data: unknown) {
  if (
    typeof data !== 'string' ||
    data.length > 22 + Math.ceil(MAX_SAVED_AUDIO_BYTES / 3) * 4 ||
    !/^data:audio\/wav;base64,([A-Za-z0-9+/]+={0,2})$/.test(data)
  )
    throw invalid();
  const encoded = data.slice(22);
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw invalid();
  }
  if (!binary.length || binary.length > MAX_SAVED_AUDIO_BYTES || btoa(binary) !== encoded)
    throw invalid();
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
/** Bound all RIFF chunks before reading samples. Only uncompressed 16-bit mono/stereo is accepted. */
export function savedAudioInfo(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (
    bytes.length < 44 ||
    bytes.length > MAX_SAVED_AUDIO_BYTES ||
    tag(0) !== 'RIFF' ||
    tag(8) !== 'WAVE' ||
    v.getUint32(4, true) !== bytes.length - 8
  )
    throw invalid();
  let fmt = false,
    data = false,
    channels = 0,
    sampleRate = 0,
    blockAlign = 0,
    dataBytes = 0,
    chunks = 0,
    offset = 12;
  while (offset < bytes.length) {
    if (++chunks > 128 || offset + 8 > bytes.length) throw invalid();
    const kind = tag(offset),
      size = v.getUint32(offset + 4, true),
      start = offset + 8,
      end = start + size,
      next = end + (size % 2);
    if (next > bytes.length) throw invalid();
    if (kind === 'fmt ') {
      if (
        fmt ||
        size !== 16 ||
        v.getUint16(start, true) !== 1 ||
        v.getUint16(start + 14, true) !== 16
      )
        throw invalid();
      channels = v.getUint16(start + 2, true);
      sampleRate = v.getUint32(start + 4, true);
      blockAlign = v.getUint16(start + 12, true);
      if (
        ![1, 2].includes(channels) ||
        sampleRate < 8000 ||
        sampleRate > 48000 ||
        blockAlign !== channels * 2 ||
        v.getUint32(start + 8, true) !== sampleRate * blockAlign
      )
        throw invalid();
      fmt = true;
    } else if (kind === 'data') {
      if (data || !size) throw invalid();
      data = true;
      dataBytes = size;
    } else if (!['LIST', 'JUNK', 'bext', 'fact', 'cue ', 'smpl'].includes(kind)) throw invalid();
    offset = next;
  }
  const duration = dataBytes / (sampleRate * blockAlign);
  if (
    !fmt ||
    !data ||
    dataBytes % blockAlign ||
    !Number.isFinite(duration) ||
    duration < 0.5 ||
    duration > 120
  )
    throw invalid();
  return { channels, sampleRate, duration, bytes: bytes.length };
}
export function validateSavedAudio(value: unknown): SavedAudio {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const a = value as Record<string, unknown>;
  if (Object.keys(a).some(k => !['name', 'license', 'data', 'volume', 'fadeOut'].includes(k)))
    throw invalid();
  const text = (s: unknown, max: number) => {
    if (typeof s !== 'string' || !s.trim() || s.length > max || /[\u0000-\u001f]/.test(s))
      throw invalid();
    return s.trim();
  };
  const name = text(a.name, 80),
    license = text(a.license, 200);
  if (/[\/\\]/.test(name)) throw invalid();
  if (
    typeof a.volume !== 'number' ||
    !Number.isFinite(a.volume) ||
    a.volume < 0 ||
    a.volume > 1 ||
    typeof a.fadeOut !== 'number' ||
    !Number.isFinite(a.fadeOut) ||
    a.fadeOut < 0 ||
    a.fadeOut > 10
  )
    throw invalid();
  savedAudioInfo(savedAudioBytes(a.data));
  return { name, license, data: a.data as string, volume: a.volume, fadeOut: a.fadeOut };
}
