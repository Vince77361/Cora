// 영상 편집기(뷰어·타임라인·속성 패널)가 같이 쓰는 타입.
import type { VideoDoc } from '@/features/video/utils/scene-doc';
import type { ExportSettings } from '@/features/video/utils/export-settings';

export type AudioItem = {
  id: string;
  name: string;
  ext: string;
  license: string;
  source: string;
  duration: number;
};
export type Render = {
  id: string;
  version: number;
  kind: 'preview' | 'final';
  seconds: number;
  bytes: number;
  createdAt: string;
  stale: boolean;
  export?: ExportSettings;
};
export type OpenDoc = {
  meta: {
    id: string;
    title: string;
    templateId: string;
    version: number;
    updatedAt: string;
    handoff?: { requestId: string; index: number; count: number };
  };
  doc: VideoDoc;
  versions: { version: number; note: string; createdAt: string }[];
  renders: Render[];
};
/** 타임라인·속성 패널에서 고른 것. 아무것도 안 고르면 영상 전체 설정이다. */
export type Selection =
  | { kind: 'doc' }
  | { kind: 'scene'; i: number }
  | { kind: 'caption'; i: number; k: number }
  | { kind: 'music' }
  | { kind: 'voice'; i: number }
  | { kind: 'thumb' }
  | { kind: 'layer'; i: number; id: string }
  | { kind: 'text'; i: number; field: 'headline' | 'body' }
  | { kind: 'ai'; preset?: { scene: number | 'all'; text: string; auto?: boolean } }
  | { kind: 'review' };
export type SetDoc = (next: VideoDoc, note?: string) => void;
