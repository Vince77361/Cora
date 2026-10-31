// 브랜드 문맥 하나로(10/31): 고른 브랜드는 브라우저 저장소가 아니라 주소(?clientId)로만 이어진다.
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** 주소의 브랜드가 내 목록에 있으면 그것, 아니면 첫 브랜드. */
export function initialClient(clients: readonly { id: string }[], search: string): string {
  const want = new URLSearchParams(search).get('clientId');
  return want && clients.some(c => c.id === want) ? want : (clients[0]?.id ?? '');
}

/** 지금 주소의 다른 값은 두고 clientId만 바꾼 query 문자열. */
export function withClient(search: string, clientId: string): string {
  const p = new URLSearchParams(search);
  if (clientId) p.set('clientId', clientId);
  else p.delete('clientId');
  const q = p.toString();
  return q ? '?' + q : '';
}

/** 다른 화면으로 가는 링크에 브랜드를 붙인다. 형식이 맞는 id만. */
export function clientLink(path: string, clientId: string | null | undefined): string {
  return clientId && UUID.test(clientId) ? `${path}?clientId=${clientId}` : path;
}
