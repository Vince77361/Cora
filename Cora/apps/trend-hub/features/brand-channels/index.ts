// 브랜드 SNS 계정 기능의 화면용 공개 입구. DB 코드는 server.ts로만 부른다.
export { BrandChannels } from './components/brand-channels';
export {
  CHANNEL_PLATFORMS,
  MAX_BRAND_CHANNELS,
  type BrandChannel,
  type ChannelPlatform,
} from './utils/model';
