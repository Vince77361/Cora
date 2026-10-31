// 계정 자료를 JSON 대신 입력 칸으로 받는다(10/20 회의: JSON·CSV를 넣으라는 화면을 빼기).
// 입력 칸 값 → AccountSnapshot(검사는 기존 validateSnapshot이 한다). 엑셀·구글 시트에서 복사한 줄도 받는다.
import { validateSnapshot, type AccountSnapshot, type Platform } from './strategy-model';

export interface PostRow {
  date: string;
  url: string;
  format: string;
  topic: string;
  likes: string;
  comments: string;
  views: string;
  shares: string;
  saves: string;
  reach: string;
}
export interface SnapshotForm {
  platform: Platform;
  handle: string;
  accountType: 'business' | 'creator' | 'personal';
  source: 'owner_export' | 'public_observation';
  start: string;
  end: string;
  theme: string;
  followers: string;
  posts: PostRow[];
}
export const FORMATS = [
  ['reels', '릴스'],
  ['carousel', '캐러셀'],
  ['image', '사진'],
  ['video', '영상'],
  ['shorts', '쇼츠'],
] as const;
export const emptyPost = (): PostRow => ({
  date: '',
  url: '',
  format: 'reels',
  topic: '',
  likes: '',
  comments: '',
  views: '',
  shares: '',
  saves: '',
  reach: '',
});
/** 시트에서 복사한 순서: 게시 날짜, 링크, 형식, 좋아요, 댓글, 조회, 공유, 저장, 도달, 주제. */
export const PASTE_COLUMNS = [
  '게시 날짜',
  '링크',
  '형식',
  '좋아요',
  '댓글',
  '조회',
  '공유',
  '저장',
  '도달',
  '주제',
];

const num = (v: string, label: string) => {
  const t = v.replace(/[,\s]/g, '');
  if (!t) return null;
  if (!/^\d+$/.test(t)) throw new Error(`${label}은 숫자로 적어 주세요(지금: ${v}).`);
  return Number(t);
};
const kstStart = (d: string) => `${d}T00:00:00+09:00`,
  kstEnd = (d: string) => `${d}T23:59:59+09:00`;
const day = (v: string, label: string) => {
  const t = v.trim().replace(/[./]/g, '-');
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (!m) throw new Error(`${label}은 2026-10-01처럼 적어 주세요.`);
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
};
const formatOf = (v: string) => {
  const t = v.trim().toLowerCase();
  const hit = FORMATS.find(([id, label]) => t === id || t === label);
  return hit ? hit[0] : t || 'reels';
};

/** 시트에서 복사해 붙여 넣은 줄(탭 구분, 쉼표 구분도 받음)을 게시물 줄로. 첫 줄이 제목이면 건너뛴다. */
export function rowsFromPaste(text: string): PostRow[] {
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  return lines
    .filter((l, i) => !(i === 0 && /날짜|date|링크|url/i.test(l)))
    .map(l => {
      const c = (l.includes('\t') ? l.split('\t') : l.split(',')).map(x => x.trim());
      return {
        date: c[0] ?? '',
        url: c[1] ?? '',
        format: formatOf(c[2] ?? ''),
        likes: c[3] ?? '',
        comments: c[4] ?? '',
        views: c[5] ?? '',
        shares: c[6] ?? '',
        saves: c[7] ?? '',
        reach: c[8] ?? '',
        topic: c[9] ?? '',
      };
    });
}

export function snapshotFromForm(f: SnapshotForm, now = new Date()): AccountSnapshot {
  if (!f.handle.trim()) throw new Error('계정 이름을 적어 주세요.');
  if (!f.theme.trim()) throw new Error('비교에 쓸 주제 태그를 적어 주세요(예: 카페 신메뉴).');
  const start = day(f.start, '분석 시작일'),
    end = day(f.end, '분석 종료일');
  const periodEnd = new Date(Math.min(Date.parse(kstEnd(end)), now.getTime() - 1000)).toISOString();
  const pub = f.source === 'public_observation';
  const posts = f.posts
    .filter(p => p.url.trim() || p.date.trim())
    .map((p, i) => {
      const n = i + 1;
      if (!p.url.trim()) throw new Error(`${n}번째 게시물 링크를 적어 주세요.`);
      const saves = num(p.saves, `${n}번째 게시물 저장`),
        reach = num(p.reach, `${n}번째 게시물 도달`);
      if (pub && (saves !== null || reach !== null))
        throw new Error(
          '남의 계정(공개 숫자)에는 저장·도달을 적을 수 없어요. 본인만 볼 수 있는 숫자예요.'
        );
      const publishedAt = new Date(
        Date.parse(kstStart(day(p.date, `${n}번째 게시 날짜`))) + 12 * 3600_000
      ).toISOString();
      return {
        id:
          p.url
            .trim()
            .replace(/[?#].*$/, '')
            .replace(/\/+$/, '')
            .split('/')
            .pop() || `post-${n}`,
        url: p.url.trim(),
        publishedAt,
        format: formatOf(p.format),
        ...(p.topic.trim() ? { topic: p.topic.trim() } : {}),
        likes: num(p.likes, `${n}번째 게시물 좋아요`),
        comments: num(p.comments, `${n}번째 게시물 댓글`),
        shares: num(p.shares, `${n}번째 게시물 공유`),
        saves,
        views: num(p.views, `${n}번째 게시물 조회`),
        reach,
      };
    });
  return validateSnapshot({
    platform: f.platform,
    handle: f.handle.trim().replace(/^@/, ''),
    accountType: f.accountType,
    source: f.source,
    observedAt: now.toISOString(),
    periodStart: new Date(Date.parse(kstStart(start))).toISOString(),
    periodEnd,
    timezone: 'Asia/Seoul',
    theme: f.theme.trim(),
    followers: num(f.followers, '팔로워'),
    posts,
  });
}
