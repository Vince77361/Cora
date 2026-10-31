import type { CampaignEntry } from '@/lib/cora/campaign-model';
import type { StrategyBrief } from '@/lib/cora/strategy-model';
import { campaignCandidateContext } from '@/lib/cora/campaign-candidate-context';
export function CampaignCandidateContext({
  entry,
  briefs,
}: {
  entry: Pick<CampaignEntry, 'briefId' | 'brandVersion' | 'plan'>;
  briefs: StrategyBrief[];
}) {
  const context = campaignCandidateContext(entry, briefs);
  return (
    <div aria-label="기획의 대상·목적·소재">
      <p className="muted">
        이 후보의 출처 브리프 {context.available ? 'v' + context.briefVersion : '확인 불가'}. 당시
        방향이며 현재 확정·사실 검증·성과 예측·게시 승인이 아닙니다.
      </p>
      {context.available ? (
        <>
          <p className="whitespace-pre-wrap">
            확정 방향의 대상: {context.audience || '당시 기록 없음'}
          </p>
          <p className="whitespace-pre-wrap">
            확정 방향의 목적: {context.goal || '당시 기록 없음'}
          </p>
          <p>
            선택 소재:{' '}
            {context.sources.map(s => s.title ?? '확인 불가 (' + s.id + ')').join(' · ') ||
              '선택 없음'}
          </p>
        </>
      ) : (
        <p>
          대상·목적·선택 소재의 원래 브리프를 확인하지 못했습니다. 현재 브랜드나 다른 브리프로
          채우지 않습니다.
        </p>
      )}
    </div>
  );
}
