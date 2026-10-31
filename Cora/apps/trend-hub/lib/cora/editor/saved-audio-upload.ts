import {
  MAX_SAVED_AUDIO_BYTES,
  savedAudioInfo,
  validateSavedAudio,
  type SavedAudio,
} from '../saved-audio';
export async function completeSavedAudioUpload(
  file: { name: string; size: number },
  license: string,
  read: () => Promise<ArrayBuffer>,
  current: () => boolean,
  settings?: Pick<SavedAudio, 'volume' | 'fadeOut'>
): Promise<SavedAudio | null> {
  if (!current()) return null;
  if (file.size <= 0 || file.size > MAX_SAVED_AUDIO_BYTES)
    throw new Error('WAV 파일은 2MiB 이하만 선택할 수 있습니다.');
  let buffer: ArrayBuffer;
  try {
    buffer = await read();
  } catch (error) {
    if (!current()) return null;
    throw error;
  }
  const bytes = new Uint8Array(buffer);
  if (!current()) return null;
  if (bytes.length !== file.size) throw new Error('선택한 파일을 모두 읽지 못했습니다.');
  savedAudioInfo(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const audio = validateSavedAudio({
    name: file.name,
    license,
    data: 'data:audio/wav;base64,' + btoa(binary),
    volume: settings?.volume ?? 0.5,
    fadeOut: settings?.fadeOut ?? 1,
  });
  return current() ? audio : null;
}
