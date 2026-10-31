import { createHash } from 'node:crypto';
import type { Project } from './model';
import type { CoraStore } from '@/lib/db/store';
import { inspectLogoLayout } from './editor/logo-layout';

type AccessibleProject = Project & { access?: 'owner' | 'editor'; ownerEmail?: string };
/** Full saved project JSON, excluding access annotations. This is not a media-byte hash. */
export function logoLayoutProjectHash(value: AccessibleProject) {
  const { access, ownerEmail, ...project } = value;
  return createHash('sha256').update(JSON.stringify(project)).digest('hex');
}
export function savedLogoLayout(
  s: CoraStore,
  actorId: string,
  projectId: string,
  clientId: string | null,
  version: number,
  snapshotHash: string,
  authorized: () => boolean
) {
  if (!Number.isSafeInteger(version) || version < 1 || !/^[a-f0-9]{64}$/.test(snapshotHash))
    throw new Error('INVALID_LOGO_LAYOUT');
  if (!authorized()) throw new Error('UNAUTHORIZED');
  const p = s.getAccessible(actorId, projectId);
  if (!p) throw new Error('NOT_FOUND');
  if (
    (p.clientId ?? null) !== clientId ||
    p.version !== version ||
    logoLayoutProjectHash(p) !== snapshotHash
  )
    throw new Error('CONFLICT');
  const inspection = inspectLogoLayout(p);
  if (!authorized()) throw new Error('UNAUTHORIZED');
  const current = s.getAccessible(actorId, projectId);
  if (!current) throw new Error('NOT_FOUND');
  if (
    (current.clientId ?? null) !== clientId ||
    current.version !== version ||
    logoLayoutProjectHash(current) !== snapshotHash
  )
    throw new Error('CONFLICT');
  if (!authorized()) throw new Error('UNAUTHORIZED');
  return { actorId, projectId, clientId, projectVersion: version, snapshotHash, inspection };
}
