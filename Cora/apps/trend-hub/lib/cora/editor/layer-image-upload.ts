import type { Slide } from '../model';
import { addLayer } from './layers';

/** A delayed file read must never restore an older card or apply to another editing scope. */
export async function completeLayerImageUpload(
  slide: Slide,
  type: 'image' | 'logo',
  read: () => Promise<string>,
  isCurrent: () => boolean
): Promise<Slide | null> {
  if (!isCurrent()) return null;
  let src: string;
  try {
    src = await read();
  } catch (error) {
    if (!isCurrent()) return null;
    throw error;
  }
  if (!isCurrent()) return null;
  return addLayer(slide, type, { src });
}
