// 브랜드 계정 목록의 모양(브라우저·서버 공용).
export const CHANNEL_PLATFORMS = [
  ['instagram', 'Instagram'],
  ['tiktok', 'TikTok'],
  ['youtube', 'YouTube'],
  ['threads', 'Threads'],
  ['x', 'X'],
  ['facebook', 'Facebook'],
  ['naver_blog', '네이버 블로그'],
  ['other', '기타'],
] as const;
export type ChannelPlatform = (typeof CHANNEL_PLATFORMS)[number][0];
export interface BrandChannel {
  id: string;
  platform: ChannelPlatform;
  handle: string;
  url: string;
  note: string;
  createdAt: string;
}
export const MAX_BRAND_CHANNELS = 30;
