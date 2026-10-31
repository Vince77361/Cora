import { validatePostTopicNotes, type PostTopicNote } from './post-topic-notes';
/** Browser-safe contracts. Imported measurements are not an OAuth connection or a causal diagnosis. */
export const platforms = ['instagram', 'youtube', 'tiktok'] as const;
export type Platform = (typeof platforms)[number];
export const questions = [
  {
    key: 'audience',
    title: '누구의 어떤 문제를 해결하고 싶나요?',
    hint: '구체적인 독자와 그 사람이 겪는 상황을 적어 주세요.',
  },
  {
    key: 'promise',
    title: '이 계정을 계속 볼 이유는 무엇인가요?',
    hint: '독자가 반복해서 얻을 정보·경험과 다른 계정과의 차이를 적어 주세요.',
  },
  {
    key: 'goal',
    title: '콘텐츠를 통해 무엇을 달성하고 싶나요?',
    hint: '인지도·커뮤니티·문의·판매 중 우선순위와 기간을 직접 정해 주세요.',
  },
  {
    key: 'kpi',
    title: '무엇을 보고 다음 콘텐츠를 바꿀까요?',
    hint: '예: 저장 수, 댓글에 달린 질문, 프로필 방문, 링크 클릭. 하나만 골라도 돼요. Cora가 숫자를 가져올 수 없는 것은 따로 적어 둬요.',
  },
  {
    key: 'capacity',
    title: '실제로 만들 수 있는 콘텐츠는 어떤 것인가요?',
    hint: '촬영 가능 여부, 사용 가능한 자료, 형식, 원하는 제작량을 적어 주세요.',
  },
  {
    key: 'boundaries',
    title: '지켜야 할 사실과 피해야 할 표현은 무엇인가요?',
    hint: '제품·서비스의 확인된 사실, 금지 표현, 브랜드의 말투를 적어 주세요.',
  },
] as const;
export type Answers = Record<(typeof questions)[number]['key'], string>;
export const blankAnswers: Answers = {
  audience: '',
  promise: '',
  goal: '',
  kpi: '',
  capacity: '',
  boundaries: '',
};
export type SourceOrigin = {
  kind: 'url' | 'text_file' | 'pdf' | 'docx' | 'pptx';
  name: string;
  importedAt: string;
  truncated: boolean;
};
export interface Knowledge {
  id: string;
  title: string;
  text: string;
  url: string;
  enabled: boolean;
  origin?: SourceOrigin;
}
export interface MeasuredPost {
  id: string;
  url: string;
  publishedAt: string;
  format: string;
  topic?: string;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  views: number | null;
  reach: number | null;
}
export interface AccountSnapshot {
  platform: Platform;
  handle: string;
  accountType: 'business' | 'creator' | 'personal' | 'professional';
  source: 'owner_export' | 'public_observation' | 'official_api';
  origin?: {
    kind: 'instagram_api';
    accountId: string;
    apiVersion: string;
    pages: number;
    examined: number;
    partial: boolean;
    warnings: string[];
  };
  observedAt: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  theme: string;
  followers: number | null;
  posts: MeasuredPost[];
}
export interface StrategyDraft {
  channels?: Platform[];
  answers: Answers;
  knowledge: Knowledge[];
  snapshots: AccountSnapshot[];
  postTopicNotes?: PostTopicNote[];
}
export interface StrategyProfile {
  version: number;
  draft: StrategyDraft;
  updatedAt: string;
}
export interface StrategyBrief {
  channels?: Platform[];
  id: string;
  version: number;
  profileVersion: number;
  brandVersion: number;
  createdAt: string;
  answers: Answers;
  knowledge: Knowledge[];
  snapshot: AccountSnapshot | null;
  postTopicNotes?: PostTopicNote[];
  proposal: Proposal | null;
}
export interface Proposal {
  summary: string;
  series: { title: string; format: string; reason: string; sourceIds: string[]; observe: string }[];
  questions: string[];
}
export const emptyStrategy = (): StrategyDraft => ({
  answers: { ...blankAnswers },
  knowledge: [],
  snapshots: [],
});
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
function text(v: unknown, max: number, required = false) {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim()))
    throw new Error('입력 길이와 필수 내용을 확인해 주세요.');
  return v.trim();
}
function metric(v: unknown) {
  if (v === null) return null;
  if (!Number.isSafeInteger(v) || Number(v) < 0)
    throw new Error(
      '지표는 음수가 아닌 정수 또는 null이어야 합니다. 누락된 값을 0으로 바꾸지 마세요.'
    );
  return Number(v);
}
function date(v: unknown) {
  const value = text(v, 40, true);
  if (
    !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error('날짜는 시간대가 포함된 ISO 형식이어야 합니다.');
  return value;
}
export function webUrl(v: unknown, required = false) {
  const value = text(v, 1000, required);
  if (!value) return '';
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error('자료 URL을 확인해 주세요.');
  }
  if (u.protocol !== 'https:' || u.username || u.password)
    throw new Error('자료 URL은 계정 정보 없는 HTTPS 주소여야 합니다.');
  return value;
}
export function validateSnapshot(v: unknown): AccountSnapshot {
  if (
    !object(v) ||
    !platforms.includes(v.platform as Platform) ||
    !['business', 'creator', 'personal', 'professional'].includes(String(v.accountType)) ||
    !['owner_export', 'public_observation', 'official_api'].includes(String(v.source))
  )
    throw new Error('플랫폼·계정 유형·자료 출처를 확인해 주세요.');
  let origin: AccountSnapshot['origin'];
  if (v.source === 'official_api') {
    const o = v.origin;
    if (
      v.platform !== 'instagram' ||
      !object(o) ||
      o.kind !== 'instagram_api' ||
      typeof o.accountId !== 'string' ||
      !/^\d{1,40}$/.test(o.accountId) ||
      typeof o.apiVersion !== 'string' ||
      !/^v\d+\.\d+$/.test(o.apiVersion) ||
      !Number.isSafeInteger(o.pages) ||
      Number(o.pages) < 1 ||
      Number(o.pages) > 5 ||
      !Number.isSafeInteger(o.examined) ||
      Number(o.examined) < 0 ||
      Number(o.examined) > 500 ||
      typeof o.partial !== 'boolean' ||
      !Array.isArray(o.warnings) ||
      o.warnings.length > 10
    )
      throw new Error('공식 API 수집 기록을 확인해 주세요.');
    origin = {
      kind: 'instagram_api',
      accountId: o.accountId,
      apiVersion: o.apiVersion,
      pages: Number(o.pages),
      examined: Number(o.examined),
      partial: o.partial,
      warnings: o.warnings.map(w => text(w, 500, true)),
    };
  }
  if (v.accountType === 'professional' && v.source !== 'official_api')
    throw new Error('미확인 프로페셔널 유형은 공식 수집 기록에만 사용합니다.');
  const observedAt = date(v.observedAt),
    periodStart = date(v.periodStart),
    periodEnd = date(v.periodEnd);
  if (
    Date.parse(periodStart) > Date.parse(periodEnd) ||
    Date.parse(periodEnd) > Date.parse(observedAt) ||
    Date.parse(observedAt) > Date.now() + 300000
  )
    throw new Error('관측 시각과 분석 기간의 순서를 확인해 주세요.');
  const timezone = text(v.timezone, 80, true);
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new Error('유효한 시간대를 입력해 주세요.');
  }
  if (!Array.isArray(v.posts) || v.posts.length > 500)
    throw new Error('게시물은 한 번에 500개 이내입니다.');
  const posts = v.posts.map((p): MeasuredPost => {
    if (!object(p)) throw new Error('게시물 형식을 확인해 주세요.');
    const publishedAt = date(p.publishedAt);
    if (
      Date.parse(publishedAt) < Date.parse(periodStart) ||
      Date.parse(publishedAt) > Date.parse(periodEnd)
    )
      throw new Error('분석 기간 밖의 게시물입니다.');
    const privateMetrics = v.source === 'public_observation';
    if (privateMetrics && (p.saves !== null || p.reach !== null))
      throw new Error('공개 관찰에 저장·도달 같은 비공개 지표를 넣을 수 없습니다.');
    const topic = p.topic === undefined ? '' : text(p.topic, 80);
    if (/[\r\n\u0000-\u001f\u007f]/.test(topic))
      throw new Error('게시물 주제는 80자 이내의 한 줄로 입력해 주세요.');
    return {
      id: text(p.id, 100, true),
      url: webUrl(p.url, true),
      publishedAt,
      format: text(p.format, 80, true),
      ...(topic ? { topic } : {}),
      likes: metric(p.likes),
      comments: metric(p.comments),
      shares: metric(p.shares),
      saves: metric(p.saves),
      views: metric(p.views),
      reach: metric(p.reach),
    };
  });
  if (
    new Set(posts.map(p => p.id)).size !== posts.length ||
    new Set(posts.map(p => p.url)).size !== posts.length
  )
    throw new Error('동일 게시물이 중복되어 있습니다.');
  return {
    platform: v.platform as Platform,
    handle: text(v.handle, 100, true),
    accountType: v.accountType as AccountSnapshot['accountType'],
    source: v.source as AccountSnapshot['source'],
    observedAt,
    periodStart,
    periodEnd,
    timezone,
    theme: text(v.theme, 100, true),
    followers: metric(v.followers),
    posts,
    ...(origin ? { origin } : {}),
  };
}
export function validateSourceOrigin(v: unknown): SourceOrigin {
  if (
    !object(v) ||
    !['url', 'text_file', 'pdf', 'docx', 'pptx'].includes(String(v.kind)) ||
    typeof v.truncated !== 'boolean'
  )
    throw new Error('자료 가져오기 정보를 확인해 주세요.');
  return {
    kind: v.kind as SourceOrigin['kind'],
    name: text(v.name, 160),
    importedAt: date(v.importedAt),
    truncated: v.truncated,
  };
}
/** Explicit editorial channels only; absence is legacy/unspecified, [] is an explicit clear. */
export function validateProductionChannels(value: unknown): Platform[] {
  if (
    !Array.isArray(value) ||
    value.length > platforms.length ||
    value.some(v => !platforms.includes(v as Platform)) ||
    new Set(value).size !== value.length
  )
    throw new Error('제작 채널은 Instagram·YouTube·TikTok 중 중복 없이 선택해 주세요.');
  return [...value] as Platform[];
}
export const productionChannelSelection = (source: {
  channels?: unknown;
}): { channels?: Platform[] } =>
  source.channels === undefined ? {} : { channels: validateProductionChannels(source.channels) };
export function validateStrategy(v: unknown): StrategyDraft {
  if (
    !object(v) ||
    !object(v.answers) ||
    !Array.isArray(v.knowledge) ||
    !Array.isArray(v.snapshots) ||
    v.knowledge.length > 20 ||
    v.snapshots.length > 20
  )
    throw new Error('설정 형식과 자료 한도를 확인해 주세요.');
  const answers = { ...blankAnswers };
  for (const q of questions) answers[q.key] = text(v.answers[q.key], 2000);
  const knowledge = v.knowledge.map((k): Knowledge => {
    if (!object(k) || typeof k.enabled !== 'boolean') throw new Error('자료 선택을 확인해 주세요.');
    return {
      id: text(k.id, 80, true),
      title: text(k.title, 160, true),
      text: text(k.text, 6000, true),
      url: webUrl(k.url),
      enabled: k.enabled,
      ...(k.origin ? { origin: validateSourceOrigin(k.origin) } : {}),
    };
  });
  if (
    new Set(knowledge.map(k => k.id)).size !== knowledge.length ||
    knowledge.filter(k => k.enabled).length > 5 ||
    knowledge.filter(k => k.enabled).reduce((n, k) => n + k.text.length + k.title.length, 0) > 12000
  )
    throw new Error('제작에 쓸 자료는 중복 없이 5개·12000자 이내로 선택해 주세요.');
  const snapshots = v.snapshots.map(validateSnapshot);
  if (
    new Set(snapshots.map(s => s.platform + ':' + s.handle.toLowerCase() + ':' + s.observedAt))
      .size !== snapshots.length
  )
    throw new Error('같은 계정·관측 시각 자료가 중복되었습니다.');
  const postTopicNotes =
    v.postTopicNotes === undefined
      ? undefined
      : validatePostTopicNotes(v.postTopicNotes, snapshots);
  return {
    answers,
    knowledge,
    snapshots,
    ...productionChannelSelection(v),
    ...(postTopicNotes?.length ? { postTopicNotes } : {}),
  };
}
/** Comparable public formula only; missing numerators never become zeros. */
export function diagnose(s: AccountSnapshot) {
  const measured = s.posts.filter(p => p.likes !== null && p.comments !== null),
    denominator = s.followers;
  const er =
    denominator && measured.length
      ? (100 * measured.reduce((n, p) => n + p.likes! + p.comments!, 0)) /
        measured.length /
        denominator
      : null;
  const views = s.posts.filter(p => p.views !== null);
  const averageViews = views.length ? views.reduce((n, p) => n + p.views!, 0) / views.length : null;
  return {
    postCount: s.posts.length,
    measuredCount: measured.length,
    followers: s.followers,
    engagementRate: er,
    averageViews,
    viewCount: views.length,
    formula: '게시물별 (좋아요 + 댓글) / 관측 시점 팔로워 × 100의 평균',
    warnings: [
      ...(!denominator ? ['팔로워 값이 없거나 0이므로 참여율을 계산할 수 없습니다.'] : []),
      ...(measured.length < s.posts.length
        ? ['좋아요·댓글이 누락된 게시물은 참여율에서 제외했습니다.']
        : []),
      '관측 시점의 누적 반응입니다. 게시 경과일과 수집 범위 차이가 결과에 영향을 줍니다.',
      '팔로워 증가·성장 원인·전체 모집단 내 순위는 이 자료만으로 판정하지 않습니다.',
    ],
  };
}
export const snapshotFormats = (s: AccountSnapshot) =>
  [...new Set(s.posts.map(p => p.format.trim().toLowerCase()))].sort();
export function snapshotForFormat(s: AccountSnapshot, format?: string): AccountSnapshot {
  return format
    ? { ...s, posts: s.posts.filter(p => p.format.trim().toLowerCase() === format) }
    : s;
}
export function comparisonFormat(s: AccountSnapshot, value?: string) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !snapshotFormats(s).includes(value))
    throw new Error('진단 대상에 존재하는 게시물 형식을 선택해 주세요.');
  return value;
}
export function comparePeers(s: AccountSnapshot, peers: AccountSnapshot[], format?: string) {
  comparisonFormat(s, format);
  const own = diagnose(snapshotForFormat(s, format)),
    identity = (p: AccountSnapshot) =>
      p.platform + ':' + p.handle.trim().replace(/^@/, '').toLowerCase();
  const seen = new Set<string>(),
    eligible: AccountSnapshot[] = [],
    audit: {
      handle: string;
      platform: Platform;
      accountType: AccountSnapshot['accountType'];
      source: AccountSnapshot['source'];
      observedAt: string;
      eligible: boolean;
      reasons: string[];
      measuredCount: number;
    }[] = [];
  // Use the latest supplied observation, never pick an older high-performing row to improve the cohort.
  const ordered = [...peers].sort(
    (a, b) =>
      Date.parse(b.observedAt) - Date.parse(a.observedAt) ||
      JSON.stringify(a).localeCompare(JSON.stringify(b))
  );
  for (const p of ordered) {
    const reasons: string[] = [],
      key = identity(p),
      scoped = snapshotForFormat(p, format),
      d = diagnose(scoped);
    if (seen.has(key)) reasons.push('같은 계정의 이전 또는 중복 관측');
    seen.add(key);
    if (key === identity(s)) reasons.push('진단 대상과 같은 계정');
    if (p.platform !== s.platform) reasons.push('플랫폼 불일치');
    // The official API currently identifies only an unclassified professional account.
    // Never infer business/creator from its metrics, handle or source, including for the target.
    if (s.accountType === 'professional' || p.accountType === 'professional')
      reasons.push('비즈니스·크리에이터 등 세부 계정 유형 미확인');
    else if (p.accountType !== s.accountType) reasons.push('계정 유형 불일치');
    if (p.theme !== s.theme) reasons.push('주제 태그 불일치');
    if (
      Date.parse(p.periodStart) !== Date.parse(s.periodStart) ||
      Date.parse(p.periodEnd) !== Date.parse(s.periodEnd)
    )
      reasons.push('분석 기간 불일치');
    if (p.timezone !== s.timezone) reasons.push('시간대 불일치');
    const ratio = s.followers && p.followers ? p.followers / s.followers : null;
    if (ratio === null) reasons.push('팔로워 분모 없음');
    else if (ratio < 0.5 || ratio > 2) reasons.push('팔로워 규모 0.5–2배 범위 밖');
    if (format && !scoped.posts.length) reasons.push('선택한 형식의 게시물 없음');
    if (!format && JSON.stringify(snapshotFormats(s)) !== JSON.stringify(snapshotFormats(p)))
      reasons.push('게시물 형식 종류 불일치');
    if (d.measuredCount < 3 || d.engagementRate === null)
      reasons.push('참여율 유효 게시물 3개 미만 또는 분모 없음');
    audit.push({
      handle: p.handle,
      platform: p.platform,
      accountType: p.accountType,
      source: p.source,
      observedAt: p.observedAt,
      eligible: !reasons.length,
      reasons,
      measuredCount: d.measuredCount,
    });
    if (!reasons.length) eligible.push(scoped);
  }
  const values = eligible.map(p => diagnose(p).engagementRate!).sort((a, b) => a - b),
    median = values.length
      ? (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
      : null;
  const warnings = [
    '등록된 계정 표본만 비교합니다. 무작위 모집단 표본이 아니며 전체 플랫폼 순위·성장 원인을 뜻하지 않습니다.',
    '유효 게시물 3개·다른 계정 5개는 표시 제한 규칙이며 통계적 신뢰도를 보증하는 표본 크기가 아닙니다.',
  ];
  warnings.push(
    '계정 유형은 등록 자료의 분류입니다. 유형 일치는 실제 소유권·업종·독자·광고 여부의 검증이 아닙니다.'
  );
  if (s.accountType === 'professional')
    warnings.push(
      '대상의 세부 계정 유형이 미확인이라 동급 중앙값·백분위·레퍼런스를 표시하지 않습니다. 대상의 등록 지표와 주제별 관측은 계속 볼 수 있습니다.'
    );
  if (!format && snapshotFormats(s).length > 1)
    warnings.push('형식 종류는 같아도 형식별 비중은 다를 수 있습니다. 형식별로 다시 비교하세요.');
  const observationGapDays = eligible.length
    ? Math.max(
        ...eligible.map(
          p => Math.abs(Date.parse(p.observedAt) - Date.parse(s.observedAt)) / 86400000
        )
      )
    : null;
  if (observationGapDays)
    warnings.push(
      '관측 시각이 다릅니다. 누적 반응의 게시 경과일·수집 시점 차이는 보정하지 않았습니다.'
    );
  if (eligible.some(p => p.source !== s.source))
    warnings.push(
      '소유자 내보내기와 공개 관찰이 섞인 자료입니다. 좋아요·댓글의 공통 정의만 비교하며 비공개 지표는 비교하지 않습니다.'
    );
  return {
    methodVersion: 'account-type-cohort-v1' as const,
    targetAccountType: s.accountType,
    targetAccountTypeClassified: s.accountType !== 'professional',
    eligible,
    median,
    percentile:
      values.length >= 5 && own.measuredCount >= 3 && own.engagementRate !== null
        ? (100 * values.filter(v => v <= own.engagementRate!).length) / values.length
        : null,
    audit,
    format: format ?? null,
    observationGapDays,
    warnings,
    method:
      '동일 플랫폼·분류된 계정 유형·주제·기간·시간대, 팔로워 0.5–2배, 같은 형식 종류 또는 선택한 단일 형식, 유효 게시물 3개 이상. 미분류 프로페셔널 계정은 비교에서 제외. 계정별 최신 관측만 사용. 백분위는 다른 계정 5개 이상이며 대상 유효 게시물 3개 이상일 때만 표시하고 가져온 표본에 한정합니다.',
  };
}
export function validateProposal(v: unknown, knowledge: Knowledge[]): Proposal {
  if (
    !object(v) ||
    !Array.isArray(v.series) ||
    v.series.length < 1 ||
    v.series.length > 5 ||
    !Array.isArray(v.questions) ||
    v.questions.length > 5
  )
    throw new Error('AI 제안 형식을 확인해 주세요.');
  const series = v.series.map(p => {
    if (
      !object(p) ||
      !Array.isArray(p.sourceIds) ||
      !p.sourceIds.length ||
      p.sourceIds.some(id => !knowledge.some(k => k.enabled && k.id === id))
    )
      throw new Error('AI가 존재하지 않는 자료를 근거로 제시했습니다.');
    return {
      title: text(p.title, 160, true),
      format: text(p.format, 80, true),
      reason: text(p.reason, 1000, true),
      sourceIds: p.sourceIds as string[],
      observe: text(p.observe, 500, true),
    };
  });
  return {
    summary: text(v.summary, 2000, true),
    series,
    questions: v.questions.map(q => text(q, 500, true)),
  };
}

/** Only new AI proposals without primary-account post observations. Human goals/history stay untouched. */
export function validateStartupProposal(proposal: Proposal, draft: StrategyDraft): Proposal {
  // The proposal prompt receives only the primary account's aggregate diagnosis, not peer history.
  if (draft.snapshots[0]?.posts.length) return proposal;
  const quantity = String.raw`\d[\d,]*(?:\.\d+)?\s*(?:(?:천만|백만|억|만|천)\s*)?`;
  const metric = String.raw`(?:조회수|도달|팔로워|구독자|저장\s*수|댓글\s*수|참여율)`;
  const gap = String.raw`[^.\r\n!?]{0,24}`;
  const patterns = [
    /(?:반드시|무조건)\s*(?:성공|바이럴)(?:합니다|됩니다|할\s*것|한다|된다|$)|(?:성공|바이럴)(?:을|를)?\s*보장(?:합니다|됩니다|함|$)/,
    new RegExp(String.raw`(?:성공|바이럴)\s*(?:확률|가능성|률|율)${gap}${quantity}\s*%`, 'i'),
    new RegExp(String.raw`(?:계정|플랫폼)\s*(?:순위|랭킹)${gap}${quantity}\s*(?:위|등)`, 'i'),
    new RegExp(
      String.raw`(?:예상|예측|보장)${gap}${metric}${gap}${quantity}\s*(?:회|명|개|건|%|배)`,
      'i'
    ),
    new RegExp(
      String.raw`${metric}${gap}${quantity}\s*(?:회|명|개|건|%|배)${gap}(?:예상|예측|보장)`,
      'i'
    ),
  ];
  const content = [
    proposal.summary,
    ...proposal.series.flatMap(p => [p.title, p.format, p.reason, p.observe]),
  ];
  if (content.some(value => patterns.some(pattern => pattern.test(value))))
    throw new Error(
      '게시물 관측 없이 성공 확률·계정 순위·수치 성과 예측을 제시할 수 없습니다. 첫 묶음 가설과 관찰할 지표로 작성해 주세요.'
    );
  return proposal;
}

export const snapshotSourceLabel = (s: Pick<AccountSnapshot, 'source'>) =>
  s.source === 'official_api'
    ? '공식 Instagram API 수집 기록'
    : s.source === 'owner_export'
      ? '사용자가 소유자 내보내기로 등록한 자료'
      : '사용자가 공개 관찰로 등록한 자료';
export const snapshotAccountTypeLabel = (type: AccountSnapshot['accountType']) =>
  ({
    business: '비즈니스',
    creator: '크리에이터',
    personal: '개인',
    professional: '프로페셔널 · 세부 유형 미확인',
  })[type];
export function protectOfficialSnapshots(before: StrategyDraft, after: StrategyDraft) {
  for (const s of after.snapshots.filter(s => s.source === 'official_api'))
    if (
      !before.snapshots.some(
        p => p.source === 'official_api' && JSON.stringify(p) === JSON.stringify(s)
      )
    )
      throw new Error(
        '공식 수집 자료는 연결 계정 가져오기에서 등록합니다. 수치를 바꾼 사본은 별도 출처로 등록해 주세요.'
      );
}
