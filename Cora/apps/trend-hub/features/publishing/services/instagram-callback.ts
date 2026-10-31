import type { InstagramConnections } from './instagram-connect';
import { instagramOAuthConfig } from './instagram-oauth-config';
import { instagramReturnPath } from './instagram-return';

/** State-bound customer context; authorization is checked before exchange and before persistence. No automatic binding. */
export async function instagramCallback(
  ig: InstagramConnections,
  userId: string | null,
  input: { code: unknown; state: unknown; denied: boolean },
  ownsClient: (userId: string, clientId: string) => boolean,
  env: Record<string, string | undefined> = process.env
) {
  if (!userId) return instagramReturnPath('login');
  const context = ig.context(userId, input.state);
  if (!context) return instagramReturnPath('expired');
  const clientId = context.clientId;
  const owns = () => !clientId || ownsClient(userId, clientId);
  if (!owns()) {
    ig.cancel(userId, input.state);
    return instagramReturnPath('client-unavailable');
  }
  if (input.denied) {
    ig.cancel(userId, input.state);
    return instagramReturnPath('denied', clientId);
  }
  if (!instagramOAuthConfig(env).configured) return instagramReturnPath('setup', clientId);
  let lostAccess = false;
  const authorize = () => {
    if (!owns()) {
      lostAccess = true;
      throw new Error('CLIENT_UNAVAILABLE');
    }
  };
  try {
    await ig.finish(userId, input.code, input.state, authorize);
    return instagramReturnPath('connected', clientId);
  } catch {
    return instagramReturnPath(
      lostAccess ? 'client-unavailable' : 'failed',
      lostAccess ? '' : clientId
    );
  }
}
