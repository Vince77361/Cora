import { randomUUID } from 'node:crypto';
import { brandRulesPrompt, type BrandRules } from '@/lib/brand/brand-rules';
import {
  validateDraft,
  defaultDesign,
  CARD_TEXT_LIMITS,
  type Draft,
} from '@/features/card-editor/utils/model';
/** 사진 표지형(reel) 카드의 말투·길이 규칙(유비 10/30, 레퍼런스 fashion_platform·ekke·the_edit 릴스 표지). */
export const REEL_CARD_RULES = [
  '[사진 표지형 카드 — 사진 위에 짧은 글만 얹는다]',
  '- 표지(1장): kicker는 18자 이내 작은 말머리(예: "저장하고 봐야 하는 롱슬리브", "현직 MD 피셜)"). headline은 2~3줄, 줄마다 12자 이내, 줄은 \\n으로 나눈다. body는 빈 문자열.',
  '- 표지 headline은 셋 중 하나의 패턴: ① 숫자·목록("흔하지 않은 롱슬리브 11개") ② 질문("시계 12개 중 하나는 맘에 들걸?", "국내 브랜드 감도가 이정도라고?") ③ 반전·대조("남들 다 아는 경량패딩 말고").',
  '- 본문 장: headline 16자 이내(항목 이름이나 한마디), body 60자 이내 1~2문장. kicker는 필요할 때만 12자 이내(예: "01 페이크 레이어드").',
  '- 마지막 장: 저장·팔로우·방문을 권하는 한마디.',
  '- 말투: 친구에게 알려 주듯 가볍게(~임, ~함, ~걸?, ~해 봐). 설명조·광고 문구("~를 경험해 보세요", "주목하세요")를 쓰지 않는다. 이모지는 장마다 0~1개.',
  '- 숫자·가격·사실은 자료에 있는 것만 쓴다.',
].join('\n');
/** Shared orchestration accepts an injected generator for isolated contract tests; no retries. */
export async function generateCards(
  base: Draft,
  instructions: string,
  rules: BrandRules | undefined,
  extra: string,
  generate: (prompt: string) => Promise<string>
): Promise<Draft> {
  if (rules && rules.clientId !== base.clientId)
    throw new Error('브랜드 규칙과 고객사 ID가 다릅니다.');
  const language = base.design?.lang === 'en' ? '영어(English)' : '한국어',
    reel = (base.design?.template ?? defaultDesign.template) === 'reel';
  const prompt = `제공 자료로 ${language} 카드뉴스 ${base.slides.length}장을 작성하세요.${base.design?.lang === 'en' ? ' Write every headline, body and caption in English.' : ''} JSON만 출력: ${reel ? '{"slides":[{"kicker":"말머리(없으면 빈 문자열)","headline":"제목","body":"본문"}],"caption":"게시 캡션"}' : `{"slides":[{"headline":"${CARD_TEXT_LIMITS.headline}자 이내","body":"${CARD_TEXT_LIMITS.body}자 이내"}],"caption":"게시 캡션"}`}. 첫 장은 표지, 마지막 장은 CTA. 사실을 지어내지 마세요.${reel ? '\n' + REEL_CARD_RULES : ''}${
    base.slides.some(x => x.locked)
      ? ` 잠긴 본문(${base.slides
          .map((x, i) => (x.locked ? i + 1 : 0))
          .filter(Boolean)
          .join(
            ','
          )}번 카드)은 아래 문장을 그대로 두고 그 카드의 제목만 쓰세요: ${JSON.stringify(base.slides.filter(x => x.locked).map(x => x.body))}`
      : ''
  }\n브랜드:${rules?.name ?? base.brief.brand}\n대상:${base.brief.audience}\n목표:${base.brief.goal}\n사용자 제작 지시:${instructions}\n${extra}\n${brandRulesPrompt(rules)}\n<material>${JSON.stringify(base.brief.material)}</material>`;
  const raw = await generate(prompt),
    parsed = JSON.parse(
      raw
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim()
    );
  if (!Array.isArray(parsed.slides) || parsed.slides.length !== base.slides.length)
    throw new Error('AI 카드 장수가 맞지 않습니다. 기존 초안은 유지합니다.');
  return validateDraft({
    ...base,
    brandRules: rules,
    brief: { ...base.brief, ...(rules ? { brand: rules.name, accent: rules.accent } : {}) },
    origin: 'llmgw',
    slides: parsed.slides.map(
      (raw: { headline: string; body: string; kicker?: unknown }, i: number) => {
        const { kicker, ...s } = raw,
          k =
            reel && typeof kicker === 'string'
              ? Array.from(kicker.trim()).slice(0, 30).join('')
              : '';
        const x = { ...s, ...(k ? { kicker: k } : {}) };
        return base.slides[i]?.locked
          ? { ...x, body: base.slides[i].body, locked: true, id: randomUUID() }
          : { ...x, id: randomUUID() };
      }
    ),
    caption: parsed.caption,
    workStatus: 'draft',
  });
}
