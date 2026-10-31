/** First-release surface. Only server configuration can open preserved lab modules. */
import { isCoraGuidePath } from './legacy-access';
export type ProductMode = 'focused' | 'labs';
// 예전 트렌드 작업실(labs)은 이 저장소에서 지웠다(11/1). 환경변수와 상관없이 늘 focused다.
// 'labs' 쪽 가지는 그 기능을 쓰던 예약·기획 코드와 함께 지운다(Task 2).
export function productMode(): ProductMode {
  return 'focused';
}
const methods: Record<string, string[]> = {
  // Meta 데이터 삭제 요청 콜백(11/1): Meta 서버가 로그인 없이 signed_request로 부른다. 라우트가 서명을 검증한다.
  'meta/data-deletion': ['POST'],
  'production-document': ['POST'],
  'review-video': ['GET'],
  'production-pdf': ['POST'],
  'production-files': ['GET', 'POST'],
  'production-video': ['POST'],
  'production-export': ['GET'],
  'content-feedback-history': ['GET', 'POST'],
  'campaign-content-feedback': ['GET'],
  'campaign-results': ['GET'],
  home: ['GET'],
  budget: ['GET'],
  results: ['GET'],
  executions: ['GET', 'POST'],
  'production-requests': ['GET', 'POST'],
  'production-claims': ['GET', 'POST'],
  'production-results': ['GET', 'POST'],
  campaign: ['GET', 'POST'],
  strategy: ['GET', 'POST'],
  preparation: ['GET', 'POST'],
  weekly: ['GET', 'POST'],
  recovery: ['GET', 'POST'],
  session: ['GET', 'POST', 'DELETE'],
  projects: ['GET', 'POST'],
  clients: ['GET', 'POST'],
  brands: ['GET', 'POST'],
  generate: ['POST'],
  reviews: ['GET', 'POST'],
  team: ['GET', 'POST'],
  'strategy-next': ['GET', 'POST'],
  'client-skills': ['GET', 'POST'],
  library: ['GET', 'POST'],
  ideas: ['GET', 'POST'],
  revisions: ['GET', 'POST'],
  workbench: ['GET', 'POST'],
  publications: ['GET', 'POST'],
  settings: ['GET', 'POST'],
  account: ['GET', 'POST'],
  contact: ['GET', 'POST'],
  integrations: ['GET'],
  'ad-creative': ['GET', 'POST'],
  'ops-analytics': ['GET'],
  'ops-report': ['GET'],
  'client-accounts': ['GET', 'POST'],
  'connect/instagram': ['GET', 'POST'],
  'connect/instagram/callback': ['GET'],
  'video-editor': ['GET', 'POST'],
  reports: ['GET', 'POST'],
  'video-audio': ['GET', 'POST'],
  'video-sources': ['GET', 'POST'],
  'preparation-images': ['GET', 'POST'],
  consent: ['GET', 'POST'],
  'ai-image': ['GET', 'POST'],
  'brand-channels': ['GET', 'POST'],
  discover: ['GET', 'POST'],
  autopost: ['GET', 'POST'],
  tracking: ['GET', 'POST'],
  'creator-connect': ['GET', 'POST'],
};
const actions: Record<string, string[]> = {
  'production-document': ['export-saved-document'],
  'production-pdf': ['render-saved-pdf'],
  'production-files': [
    'render-and-save-png',
    'save-saved-svg',
    'render-and-save',
    'delete-stored-file',
    'classify-stored-file',
    'delete-orphan-file',
  ],
  'production-video': ['render-saved-scenes'],
  'content-feedback-history': ['deactivate'],
  executions: ['stop', 'followup', 'proposal-followup'],
  'production-requests': ['enqueue', 'cancel'],
  'production-claims': ['claim', 'validate', 'renew', 'release'],
  'production-results': ['submit-card', 'submit-scenes'],
  campaign: ['create', 'update', 'propose', 'checkpoint'],
  strategy: [
    'save',
    'confirm',
    'propose',
    'curate',
    'checkpoint',
    'chat',
    'chat-apply',
    'chat-dismiss',
    'brand-from-dialogue',
    'brand-from-knowledge',
    'brand-propose',
    'brand-apply',
    'brand-dismiss',
    'source-preview',
    'instagram-preview',
    'instagram-accept',
  ],
  preparation: [
    'settings',
    'source',
    'generate',
    'decide',
    'classify',
    'edit',
    'feedback',
    'revise',
    'pause',
    'forget',
  ],
  weekly: ['source', 'candidates', 'plan', 'duplicate', 'draft'],
  recovery: ['put', 'clear'],
  workbench: ['discover', 'fetch', 'save', 'analyze', 'experiment', 'copy-personal'],
  reports: ['list', 'create', 'update', 'duplicate', 'delete', 'build', 'interpret'],
  'video-editor': [
    'create',
    'save',
    'restore',
    'rename',
    'fact-check',
    'render',
    'voice-sample',
    'claim-request',
    'submit-request',
    'layers',
    'ai-edit',
    'ai-review',
    'video-create',
    'render-to-source',
    'copy-ratio',
    'shorts-script',
    'shorts-create',
  ],
  'preparation-images': [
    'plan',
    'enqueue',
    'batch',
    'batch-missing',
    'run',
    'run-all',
    'change',
    'apply',
  ],
  'strategy-next': ['hold', 'reopen'],
  'client-skills': ['save', 'prepare-use'],
  'client-accounts': ['bind', 'unbind'],
  publications: ['prepare', 'cancel'],
  'connect/instagram': ['disconnect'],
  autopost: ['save-settings', 'cancel'],
  'creator-connect': ['start', 'disconnect'],
  tracking: [
    'create-group',
    'add-post',
    'remove-post',
    'refresh',
    'create-invite',
    'remove-connection',
  ],
  discover: ['save-tags', 'collect'],
};
/** null = permitted by scope only. Route authentication/ownership/CSRF checks still apply. */
export function releaseDenial(
  path: string,
  method: string,
  payload?: unknown,
  mode: ProductMode = productMode()
) {
  if (mode === 'labs') return null;
  if (isCoraGuidePath(path))
    return ['GET', 'HEAD'].includes(method) ? null : '사용 안내는 읽기만 가능합니다.';
  if (
    path === '/' ||
    path === '/studio' ||
    path === '/prepare' ||
    path === '/workspace' ||
    path === '/video' ||
    path === '/results/autopost' ||
    path === '/results/tracking' ||
    /^\/creator\/connect\/[A-Za-z0-9_-]{20,64}$/.test(path) ||
    path === '/help' ||
    path === '/terms' ||
    path === '/privacy' ||
    path === '/data-deletion' ||
    path === '/favicon.ico' ||
    path.startsWith('/_next/')
  )
    return null;
  if (!path.startsWith('/api/')) return '이 화면은 후속 기능으로 보존되어 있습니다.';
  const relative = path.replace(/^\/api\/cora\//, '');
  let allowed = Object.hasOwn(methods, relative) ? methods[relative] : undefined;
  if (/^projects\/[A-Za-z0-9-]{1,80}$/.test(relative)) allowed = ['GET', 'PUT', 'DELETE'];
  // D04: bundled Korean font files for the card editor preview and PNG export (read-only).
  if (/^fonts\/(pretendard|noto-sans-kr)-(400|700)$/.test(relative)) allowed = ['GET'];
  // Scene video upload for the video editor: chunks and completion of the user's own source file.
  if (/^video-sources\/[A-Za-z0-9-]{8,64}\/(chunk|complete)$/.test(relative)) allowed = ['POST'];
  // Editor viewer playback of the user's own scene video and background music (read-only).
  if (/^video-(sources|audio)\/[A-Za-z0-9-]{8,64}\/file$/.test(relative)) allowed = ['GET'];
  // 자동 게시용 공개 이미지(Instagram이 가져가는 JPEG, 로그인 없음, 읽기만).
  if (/^public-media\/[A-Za-z0-9_-]{43}\.jpg$/.test(relative)) allowed = ['GET'];
  if (!path.startsWith('/api/cora/') || !allowed || !allowed.includes(method))
    return '이 기능은 첫 출시 범위에서 제공하지 않습니다.';
  if (method === 'POST' && actions[relative]) {
    if (payload === undefined) return null; // middleware reads bounded JSON before the second decision
    const p = payload as Record<string, unknown> | null;
    if (!p || typeof p !== 'object' || !actions[relative].includes(String(p.action)))
      return '이 작업은 첫 출시 범위에서 제공하지 않습니다.';
    if (relative === 'workbench' && p.action === 'save' && p.kind !== 'material')
      return '첫 출시에서는 소재만 이 경로로 저장합니다.';
  }
  return null;
}
export function needsReleaseBody(path: string, method: string, mode: ProductMode = productMode()) {
  return (
    mode === 'focused' &&
    method === 'POST' &&
    Object.hasOwn(actions, path.replace(/^\/api\/cora\//, ''))
  );
}
