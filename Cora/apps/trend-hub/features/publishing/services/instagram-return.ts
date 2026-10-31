import { studioLink } from '@/lib/navigation/workspace-links';

export const instagramOutcomes = [
  'connected',
  'denied',
  'login',
  'expired',
  'setup',
  'client-unavailable',
  'failed',
] as const;
export type InstagramOutcome = (typeof instagramOutcomes)[number];
/** Whitelisted local path. Neither provider errors nor callback returnTo parameters reach the destination. */
export function instagramReturnPath(outcome: InstagramOutcome, clientId = '') {
  const path = studioLink({ view: 'connections', clientId }),
    url = new URL(path, 'https://local.invalid');
  url.searchParams.set('instagram', outcome);
  return url.pathname + url.search;
}
/** The query describes a return flow, not proof of authorization. Current account metadata is authoritative. */
export function instagramReturnNotice(query: string, clientId: string) {
  const p = new URLSearchParams(query),
    outcome = p.get('instagram');
  if (
    !instagramOutcomes.includes(outcome as InstagramOutcome) ||
    (p.get('clientId') ?? '') !== clientId
  )
    return null;
  const text: Record<InstagramOutcome, string> = {
    connected:
      'Instagram 승인 화면에서 돌아왔습니다. 아래 현재 계정 목록을 확인하고 사용할 계정을 고객사에 직접 지정해 주세요. 이 승인 과정에서 진단 자료를 자동 수집하지 않았습니다.',
    denied:
      'Instagram 승인을 취소하거나 거절했습니다. 기존 계정 지정은 유지됩니다. 필요한 경우 읽기 권한 연결을 다시 시작해 주세요.',
    login:
      'Cora 로그인 세션을 확인하지 못했습니다. 로그인 후 고객사를 선택하고 연결을 다시 시작해 주세요.',
    expired:
      '연결 요청이 만료됐거나 이미 사용됐습니다. 고객사를 확인하고 연결을 다시 시작해 주세요.',
    setup:
      'Instagram 연결 설정을 확인해야 합니다. 기존 계정 지정은 유지됩니다. 설정 담당자용 준비 상태를 확인해 주세요.',
    'client-unavailable':
      '승인 중 고객사 접근 권한이 변경되었습니다. 계정 연결 결과를 저장하지 않았습니다. 접근 가능한 고객사를 직접 선택해 주세요.',
    failed:
      'Instagram 연결을 완료하지 못했습니다. 자동으로 재시도하지 않았습니다. 현재 계정 목록과 준비 상태를 확인한 뒤 다시 시작해 주세요.',
  };
  return { outcome: outcome as InstagramOutcome, text: text[outcome as InstagramOutcome] };
}
