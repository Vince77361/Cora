// 도움말(10/31 다시 씀): 예전 '팀 테스트본' 내부 안내 대신, 지금 기능을 처음 쓰는 사람이 순서대로 따라 할 수 있게.
export const metadata = {
  title: 'Cora · 도움말',
  description: '브랜드 등록부터 카드뉴스·릴스 만들기, 승인과 게시까지 순서대로 안내해요.',
};
const page = {
  maxWidth: 760,
  margin: '0 auto',
  padding: '40px 22px 64px',
  font: '16px/1.7 var(--font-ui)',
  color: 'hsl(var(--foreground))',
} as const;
const card = {
  background: 'hsl(var(--card))',
  borderRadius: 16,
  padding: '20px 22px',
  margin: '0 0 16px',
} as const;
const muted = { color: 'hsl(var(--muted-foreground))' } as const;

const STEPS: { title: string; body: string; href: string; link: string }[] = [
  {
    title: '브랜드 등록',
    body: '브랜드 이름만 적으면 시작돼요. 보는 사람·목표·말투는 나중에 채워도 돼요.',
    href: '/studio?view=clients',
    link: '홈에서 브랜드 등록하기',
  },
  {
    title: '카드뉴스 만들기',
    body: '자료를 붙여 넣고 AI로 바로 만들면, 사진이 꽉 찬 표지와 짧은 제목으로 초안이 나와요. 장마다 사진을 AI로 만들거나 직접 올려요.',
    href: '/studio',
    link: '카드뉴스 만들기',
  },
  {
    title: '릴스 만들기',
    body: '주제를 적으면 AI가 장면마다 짧은 자막 대본을 써요. 대본을 고친 뒤 사진을 넣고 MP4로 받아요.',
    href: '/video',
    link: '영상 만들기',
  },
  {
    title: '고치고 승인받기',
    body: '문장·사진을 고쳐 저장한 뒤 검토를 요청해요. 승인한 판만 게시할 수 있어요.',
    href: '/library',
    link: '결과에서 만든 콘텐츠 보기',
  },
  {
    title: '게시하고 성과 보기',
    body: '자동 게시를 켜면 승인한 콘텐츠가 정한 시각에 Instagram에 올라가요. 협업한 크리에이터 게시물은 성과 추적에서 평소 대비로 봐요.',
    href: '/results/autopost',
    link: '자동 게시 설정하기',
  },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: 'AI를 쓰면 비용이 드나요?',
    a: 'AI 글쓰기와 사진 만들기는 누를 때마다 하루 한도에 들어가요. 사진은 만들기 전에 장당 최대 금액을 보여 주고 동의를 받아요.',
  },
  {
    q: 'AI가 쓴 글을 그대로 올려도 되나요?',
    a: 'AI 결과는 초안이에요. 숫자·가격·사실이 맞는지, 협찬이면 광고 표시를 했는지 확인한 뒤 올려 주세요.',
  },
  {
    q: 'Instagram에 바로 올라가나요?',
    a: '아니요. 사람이 승인한 콘텐츠만, 자동 게시를 켠 브랜드에서만 정한 시각에 올라가요. 실제 게시 전에는 시험 모드로 먼저 확인할 수 있어요.',
  },
  {
    q: '내 자료를 내려받거나 계정을 지우려면요?',
    a: '설정의 계정 항목에서 내 자료를 JSON으로 내려받고, 비밀번호를 확인한 뒤 탈퇴할 수 있어요.',
  },
];

export default function Page() {
  return (
    <main style={page}>
      <h1
        style={{
          margin: '0 0 8px',
          fontSize: 'clamp(30px,4vw,46px)',
          fontWeight: 900,
          letterSpacing: '-.035em',
          lineHeight: 1.12,
        }}
      >
        도움말
      </h1>
      <p style={{ ...muted, margin: '0 0 28px' }}>
        Cora는 브랜드 자료로 카드뉴스와 릴스 초안을 만들고, 사람이 고쳐 승인한 것만 게시해요.
      </p>
      <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>처음 시작하기</h2>
      <ol style={{ listStyle: 'none', padding: 0, margin: '0 0 32px' }}>
        {STEPS.map((s, i) => (
          <li key={s.title} style={card}>
            <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>
              <span aria-hidden="true" style={{ color: 'hsl(var(--primary))' }}>
                {i + 1}.{' '}
              </span>
              {s.title}
            </h3>
            <p style={{ ...muted, margin: '0 0 8px' }}>{s.body}</p>
            <a href={s.href} style={{ color: 'hsl(var(--primary))', fontWeight: 600 }}>
              {s.link} →
            </a>
          </li>
        ))}
      </ol>
      <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>자주 묻는 질문</h2>
      <dl style={{ margin: '0 0 32px' }}>
        {FAQ.map(f => (
          <div key={f.q} style={card}>
            <dt style={{ fontWeight: 700, margin: '0 0 4px' }}>{f.q}</dt>
            <dd style={{ ...muted, margin: 0 }}>{f.a}</dd>
          </div>
        ))}
      </dl>
      <p style={muted}>
        <a href="/terms" style={{ color: 'hsl(var(--primary))' }}>
          이용약관
        </a>{' '}
        ·{' '}
        <a href="/privacy" style={{ color: 'hsl(var(--primary))' }}>
          개인정보처리방침
        </a>
      </p>
    </main>
  );
}
