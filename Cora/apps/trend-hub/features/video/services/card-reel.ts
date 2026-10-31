import path from 'node:path';
import type { MediaItem } from '@/features/video/utils/manifest';
export const videoPath = (userId: string, id: string) =>
  path.join(
    process.env.CORA_DATA_DIR || path.join(process.cwd(), 'data', 'cora'),
    'videos',
    userId,
    id
  );
export interface RenderOptions {
  ratio?: unknown;
  lang?: unknown;
  track?: boolean;
  burn?: boolean;
  style?: unknown;
  bgm?: { id: string; file: string; volume: number; fadeOut: number };
  manifest?: MediaItem[];
  narrationRate?: number;
}
