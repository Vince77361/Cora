import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { savedVideoSourceData } from '@/features/library/server';
import { savedAudioBytes } from '@/features/card-editor/server';
import { zip } from '@/features/card-editor/server';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const identifier = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(v))
    throw new Error('INVALID_REVIEW_VIDEO');
  return v;
};
type Source = ReturnType<typeof savedVideoSourceData>;
type FileRow = {
  id: string;
  project_version: number;
  snapshot_hash: string;
  sha256: string;
  byte_length: number;
  filename: string;
  created: string;
  bytes: Uint8Array;
};
/** Only Cora's bounded, canonical STORED export is accepted. Rebuilding verifies every CRC and central header. */
function videoOf(bytes: Uint8Array, source: Source) {
  const b = Buffer.from(bytes),
    names = ['video.mp4', 'subtitles.srt', 'caption.txt', 'manifest.json', 'README.txt'],
    entries: { name: string; bytes: Uint8Array }[] = [];
  let offset = 0;
  try {
    for (const name of names) {
      if (offset + 30 > b.length || b.readUInt32LE(offset) !== 0x04034b50) throw new Error();
      const size = b.readUInt32LE(offset + 18),
        n = b.readUInt16LE(offset + 26),
        extra = b.readUInt16LE(offset + 28),
        start = offset + 30 + n + extra;
      if (
        start + size > b.length ||
        b.subarray(offset + 30, offset + 30 + n).toString('utf8') !== name
      )
        throw new Error();
      entries.push({ name, bytes: b.subarray(start, start + size) });
      offset = start + size;
    }
    if (!Buffer.from(zip(entries)).equals(b)) throw new Error();
    const [video, srt, caption, manifest] = entries.map(e => Buffer.from(e.bytes));
    if (
      manifest.length > 100_000 ||
      video.length < 16 ||
      video.readUInt32BE(0) < 16 ||
      video.readUInt32BE(0) > video.length ||
      video.toString('ascii', 4, 8) !== 'ftyp'
    )
      throw new Error();
    const m = JSON.parse(manifest.toString('utf8')) as ReturnType<typeof JSON.parse>;
    if (
      m.format !== 'cora-saved-mp4-export-v1' ||
      m.clientId !== source.clientId ||
      m.projectId !== source.projectId ||
      m.projectVersion !== source.projectVersion ||
      m.snapshotHash !== source.snapshotHash ||
      m.width !== source.width ||
      m.height !== source.height ||
      m.ratio !== source.ratio ||
      m.totalSeconds !== source.totalSeconds ||
      srt.toString('utf8') !== source.subtitles ||
      caption.toString('utf8') !== source.caption ||
      !Array.isArray(m.files) ||
      m.files.length !== 3 ||
      !Array.isArray(m.frames) ||
      m.frames.length !== source.scenes.length
    )
      throw new Error();
    for (let i = 0; i < 3; i++)
      if (
        m.files[i].name !== entries[i].name ||
        m.files[i].bytes !== entries[i].bytes.length ||
        m.files[i].sha256 !== sha(entries[i].bytes)
      )
        throw new Error();
    for (let i = 0; i < source.scenes.length; i++)
      if (
        m.frames[i].sceneId !== source.scenes[i].id ||
        m.frames[i].svgSha256 !== sha(source.scenes[i].svg)
      )
        throw new Error();
    if (source.audio) {
      const a = source.audio;
      if (
        !m.audio ||
        m.audio.sha256 !== sha(savedAudioBytes(a.data)) ||
        m.audio.name !== a.name ||
        m.audio.license !== a.license ||
        m.audio.volume !== a.volume ||
        m.audio.fadeOut !== Math.min(a.fadeOut, source.totalSeconds)
      )
        throw new Error();
    } else if (m.audio !== undefined) throw new Error();
    if (
      m.media?.hasVideo !== true ||
      m.media.hasAudio !== !!source.audio ||
      m.media.width !== source.width ||
      m.media.height !== source.height ||
      !Number.isFinite(m.media.duration) ||
      Math.abs(m.media.duration - source.totalSeconds) > 0.1 ||
      JSON.stringify(m.media.subtitleLanguages) !== JSON.stringify(source.subtitles ? ['kor'] : [])
    )
      throw new Error();
    return { bytes: new Uint8Array(video), sha256: sha(video) };
  } catch {
    throw new Error('FILE_CORRUPT');
  }
}

class ReviewVideos {
  constructor(readonly db: DatabaseSync) {}
  exists(name: string) {
    return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  }
  row(owner: string, source: Source) {
    if (!this.exists('saved_video_files')) return undefined;
    const kinds = (
      this.db.prepare('PRAGMA table_info(saved_video_files)').all() as { name: string }[]
    ).some(c => c.name === 'file_kind');
    const active = this.exists('saved_video_file_deletions')
      ? ' AND NOT EXISTS(SELECT 1 FROM saved_video_file_deletions d WHERE d.file_id=f.id)'
      : '';
    return this.db
      .prepare(
        'SELECT f.* FROM saved_video_files f WHERE f.user_id=? AND f.client_id=? AND f.project_id=? AND f.project_version=? AND f.snapshot_hash=?' +
          (kinds ? " AND f.file_kind='video'" : '') +
          active +
          ' ORDER BY f.created DESC,f.id DESC LIMIT 1'
      )
      .get(owner, source.clientId, source.projectId, source.projectVersion, source.snapshotHash) as
      FileRow | undefined;
  }
}
/** Explicit read of already retained output for this immutable review. No renderer, writes, DDL or public URL. */
export function reviewVideo(
  s: CoraStore,
  actor: string,
  b: Record<string, unknown>,
  currentActor: () => string | undefined
) {
  if (
    Object.keys(b).some(
      k =>
        ![
          'actorId',
          'clientId',
          'reviewId',
          'version',
          'format',
          'fileId',
          'sha256',
          'snapshotHash',
        ].includes(k)
    ) ||
    b.actorId !== actor ||
    !Number.isSafeInteger(b.version) ||
    Number(b.version) < 1 ||
    !['check', 'mp4', 'zip'].includes(String(b.format))
  )
    throw new Error('INVALID_REVIEW_VIDEO');
  const client = identifier(b.clientId),
    reviewId = identifier(b.reviewId),
    binary = b.format !== 'check';
  if (binary) {
    identifier(b.fileId);
    for (const value of [b.sha256, b.snapshotHash])
      if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
        throw new Error('INVALID_REVIEW_VIDEO');
  } else if (['fileId', 'sha256', 'snapshotHash'].some(k => b[k] !== undefined))
    throw new Error('INVALID_REVIEW_VIDEO');
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  const initial = s.review(actor, reviewId);
  if (!initial || initial.status === 'cancelled' || initial.snapshot.clientId !== client)
    throw new Error('NOT_FOUND');
  // Use the trusted review owner only inside the write-serialized access transaction; review permission is rechecked here.
  return s.withClientAccess(initial.owner_id, client, owner => {
    if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
    const r = s.review(actor, reviewId),
      p = s.get(owner, initial.project_id);
    if (
      !r ||
      r.status === 'cancelled' ||
      r.owner_id !== owner ||
      r.snapshot.clientId !== client ||
      !p ||
      p.clientId !== client
    )
      throw new Error('NOT_FOUND');
    if (
      r.version !== b.version ||
      r.snapshot.id !== r.project_id ||
      r.snapshot.version !== r.version
    )
      throw new Error('CONFLICT');
    const source = savedVideoSourceData(r.snapshot, client, r.project_id, r.version),
      row = s.module('review-videos', db => new ReviewVideos(db)).row(owner, source);
    if (!row) {
      if (binary) throw new Error('NOT_FOUND');
      if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
      return {
        format: 'cora-review-video-check-v1' as const,
        reviewId,
        clientId: client,
        projectId: r.project_id,
        projectVersion: r.version,
        currentProjectVersion: p.version,
        snapshotHash: source.snapshotHash,
        file: null,
      };
    }
    if (
      row.filename !== `cora-${r.project_id}-v${r.version}-video.zip` ||
      !row.bytes ||
      row.byte_length < 4 ||
      row.byte_length > 20_000_000 ||
      row.bytes.byteLength !== row.byte_length ||
      sha(row.bytes) !== row.sha256
    )
      throw new Error('FILE_CORRUPT');
    if (
      binary &&
      (row.id !== b.fileId || row.sha256 !== b.sha256 || source.snapshotHash !== b.snapshotHash)
    )
      throw new Error('CONFLICT');
    const video = videoOf(row.bytes, source),
      file = {
        id: row.id,
        filename: row.filename,
        bytes: row.byte_length,
        sha256: row.sha256,
        createdAt: row.created,
        videoBytes: video.bytes.length,
        videoSha256: video.sha256,
      };
    if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
    const check = {
      format: 'cora-review-video-check-v1' as const,
      reviewId,
      clientId: client,
      projectId: r.project_id,
      projectVersion: r.version,
      currentProjectVersion: p.version,
      snapshotHash: source.snapshotHash,
      file,
    };
    if (!binary) return check;
    return {
      check,
      bytes: b.format === 'mp4' ? video.bytes : new Uint8Array(row.bytes),
      filename: b.format === 'mp4' ? `cora-${r.project_id}-v${r.version}-review.mp4` : row.filename,
      sha256: b.format === 'mp4' ? video.sha256 : row.sha256,
    };
  });
}
