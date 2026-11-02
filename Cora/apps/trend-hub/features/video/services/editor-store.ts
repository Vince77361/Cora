// 영상 문서(버전)와 렌더 기록을 SQLite에 저장하는 서버 전용 코드.
import type { DatabaseSync } from 'node:sqlite';
import type { ExportSettings } from '@/features/video/utils/export-settings';
import { randomUUID } from 'node:crypto';
import { VersionConflict } from './db';
import {
  fillVideoTemplate,
  VOICE_SCENE_ESTIMATE,
  type VideoTemplate,
} from '@/features/video/utils/video-template';
import {
  validateVideoDoc,
  captionsFromText,
  type VideoDoc,
  type VideoScene,
} from '@/features/video/utils/scene-doc';
import { estimateNarrationSeconds } from '@/features/video/utils/narration';

/** 템플릿별 표지 작은 라벨(에트매거진의 "AI TIPS | GENERAL" 같은 자리). */
const TEMPLATE_TAGS: Record<string, string> = {
  'tutorial-carousel': 'HOW TO | 따라 하기',
  'quote-carousel': 'VOICE | 고객 이야기',
  'photo-slideshow': 'PHOTO | 오늘의 장면',
  'narrated-scenes': 'STORY | 이야기',
};

/** 템플릿과 값으로 편집 가능한 문서를 만든다(D91 → D93/D98). 음성 장면은 렌더 전까지 예상 길이를 갖는다. */
export function docFromTemplate(
  t: VideoTemplate,
  values: Record<string, string>,
  groups: Record<string, Record<string, string>[]>
): VideoDoc {
  const filled = fillVideoTemplate(t, values, groups),
    colorField = t.fields.find(f => f.type === 'color');
  const accent = (colorField && values[colorField.key]?.trim()) || colorField?.default || '#205b4a';
  const scenes: VideoScene[] = filled.map(f => {
    const narration = t.voice ? f.narration : '';
    const seconds =
      f.seconds === 'voice'
        ? Math.min(
            30,
            Math.max(VOICE_SCENE_ESTIMATE, Math.ceil(estimateNarrationSeconds(narration) + 1))
          )
        : f.seconds;
    const scene: VideoScene = {
      id: f.id,
      headline: f.headline,
      body: f.body,
      captions: captionsFromText(f.caption, seconds),
      narration,
      motion: f.motion,
      seconds,
    };
    if (f.image) scene.image = f.image;
    if (!f.image) scene.background = f.background ?? accent;
    return scene;
  });
  const brand = values.brand?.trim() || t.name;
  // 새 영상은 매거진 모양: 표지에 작은 라벨, 배경은 천천히 확대(밀기는 그대로), 장면 사이는 겹쳐서 바뀜.
  if (scenes[0]) scenes[0].tag = TEMPLATE_TAGS[t.id] ?? 'STORY';
  for (const sc of scenes) if (sc.motion !== 'slide') sc.motion = 'zoom';
  return validateVideoDoc({
    ratio: t.ratio,
    font: 'pretendard',
    brand,
    accent,
    captionStyle: t.captionStyle,
    transition: 'crossfade',
    look: 'magazine',
    scenes,
  });
}

export interface Handoff {
  clientId: string;
  requestId: string;
  requestVersion: number;
  leaseId: string;
  leaseVersion: number;
  index: number;
  count: number;
}
export interface VideoDocMeta {
  id: string;
  clientId: string | null;
  title: string;
  templateId: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  handoff?: Handoff;
}
export interface RenderRow {
  id: string;
  version: number;
  kind: 'preview' | 'final';
  seconds: number;
  dir: string;
  bytes: number;
  createdAt: string;
  stale: boolean;
  export?: ExportSettings;
}
const MAX_DOC_BYTES = 30 * 1024 * 1024;

/** D57 버전 있는 영상 문서와 D70 렌더 기록. 읽기·쓰기는 모두 사용자별로 나뉜다. */
export class VideoEditorStore {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS cora_video_docs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT,title TEXT NOT NULL,template_id TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,handoff TEXT);
   CREATE TABLE IF NOT EXISTS cora_video_doc_versions(doc_id TEXT NOT NULL REFERENCES cora_video_docs(id) ON DELETE CASCADE,version INTEGER NOT NULL,doc TEXT NOT NULL,note TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(doc_id,version));
   CREATE TABLE IF NOT EXISTS cora_video_doc_renders(id TEXT PRIMARY KEY,doc_id TEXT NOT NULL REFERENCES cora_video_docs(id) ON DELETE CASCADE,user_id TEXT NOT NULL,version INTEGER NOT NULL,kind TEXT NOT NULL,seconds REAL NOT NULL,dir TEXT NOT NULL,bytes INTEGER NOT NULL,created TEXT NOT NULL);`);
    // 제작 요청 연결이 생기기 전에 만든 테이블에는 그 자리에서 열을 추가한다.
    if (
      !(db.prepare('PRAGMA table_info(cora_video_docs)').all() as { name: string }[]).some(
        c => c.name === 'handoff'
      )
    )
      db.exec('ALTER TABLE cora_video_docs ADD COLUMN handoff TEXT');
    if (
      !(db.prepare('PRAGMA table_info(cora_video_doc_renders)').all() as { name: string }[]).some(
        c => c.name === 'export'
      )
    )
      db.exec('ALTER TABLE cora_video_doc_renders ADD COLUMN export TEXT');
    // 지운 영상(11/2): 바로 목록·열기에서 빠지고, 30일 뒤 lib/db/retention.ts가 기록과 렌더 파일을 지운다.
    if (
      !(db.prepare('PRAGMA table_info(cora_video_docs)').all() as { name: string }[]).some(
        c => c.name === 'deleted_at'
      )
    )
      db.exec('ALTER TABLE cora_video_docs ADD COLUMN deleted_at TEXT');
  }
  private meta(user: string, id: string) {
    const r = this.db
      .prepare(
        'SELECT id,client_id,title,template_id,version,created,updated,handoff FROM cora_video_docs WHERE id=? AND user_id=? AND deleted_at IS NULL'
      )
      .get(id, user) as
      | {
          id: string;
          client_id: string | null;
          title: string;
          template_id: string;
          version: number;
          created: string;
          updated: string;
          handoff: string | null;
        }
      | undefined;
    if (!r) return null;
    const m: VideoDocMeta = {
      id: r.id,
      clientId: r.client_id,
      title: r.title,
      templateId: r.template_id,
      version: r.version,
      createdAt: r.created,
      updatedAt: r.updated,
    };
    if (r.handoff) m.handoff = JSON.parse(r.handoff);
    return m;
  }
  private must(user: string, id: string) {
    const m = this.meta(user, id);
    if (!m) throw new Error('영상 문서를 찾을 수 없습니다.');
    return m;
  }
  private text(doc: VideoDoc) {
    const t = JSON.stringify(validateVideoDoc(doc));
    if (Buffer.byteLength(t) > MAX_DOC_BYTES)
      throw new Error('영상 문서가 너무 큽니다. 사진 크기를 줄여 주세요.');
    return t;
  }
  create(
    user: string,
    clientId: string | null,
    title: string,
    templateId: string,
    doc: VideoDoc,
    handoff?: Handoff
  ) {
    if (!title.trim() || title.length > 80) throw new Error('영상 제목은 1~80자입니다.');
    const id = randomUUID(),
      now = new Date().toISOString(),
      body = this.text(doc);
    this.db
      .prepare(
        'INSERT INTO cora_video_docs(id,user_id,client_id,title,template_id,version,created,updated,handoff) VALUES (?,?,?,?,?,1,?,?,?)'
      )
      .run(
        id,
        user,
        clientId,
        title.trim(),
        templateId,
        now,
        now,
        handoff ? JSON.stringify(handoff) : null
      );
    this.db
      .prepare('INSERT INTO cora_video_doc_versions VALUES (?,1,?,?,?)')
      .run(id, body, '템플릿으로 만듦', now);
    return { id, version: 1 };
  }
  get(user: string, id: string) {
    const m = this.meta(user, id);
    if (!m) return null;
    return { meta: m, doc: this.version(user, id, m.version) };
  }
  version(user: string, id: string, version: number): VideoDoc {
    this.must(user, id);
    const r = this.db
      .prepare('SELECT doc FROM cora_video_doc_versions WHERE doc_id=? AND version=?')
      .get(id, version) as { doc: string } | undefined;
    if (!r) throw new Error('그 버전을 찾을 수 없습니다.');
    return JSON.parse(r.doc);
  }
  versions(user: string, id: string) {
    this.must(user, id);
    return (
      this.db
        .prepare(
          'SELECT version,note,created FROM cora_video_doc_versions WHERE doc_id=? ORDER BY version DESC'
        )
        .all(id) as { version: number; note: string; created: string }[]
    ).map(v => ({ version: v.version, note: v.note, createdAt: v.created }));
  }
  list(user: string, clientId?: string | null) {
    return (
      this.db
        .prepare(
          'SELECT id FROM cora_video_docs WHERE user_id=? AND deleted_at IS NULL ORDER BY updated DESC'
        )
        .all(user) as { id: string }[]
    )
      .map(r => this.meta(user, r.id)!)
      .filter(m => clientId === undefined || m.clientId === clientId);
  }
  save(user: string, id: string, expected: number, doc: VideoDoc, note: string) {
    const m = this.must(user, id);
    if (m.version !== expected) throw new VersionConflict(m.version);
    const body = this.text(doc),
      now = new Date().toISOString(),
      version = m.version + 1;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO cora_video_doc_versions VALUES (?,?,?,?,?)')
        .run(id, version, body, note.slice(0, 40) || '편집', now);
      const r = this.db
        .prepare(
          'UPDATE cora_video_docs SET version=?,updated=? WHERE id=? AND user_id=? AND version=?'
        )
        .run(version, now, id, user, expected);
      if (r.changes !== 1) throw new VersionConflict(this.must(user, id).version);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return { version };
  }
  /** 한 요청에 연결된 이 사용자의 문서를 요청 순서대로. */
  linked(user: string, requestId: string) {
    return this.list(user)
      .filter(m => m.handoff?.requestId === requestId)
      .sort((a, b) => a.handoff!.index - b.handoff!.index);
  }
  setLease(user: string, id: string, leaseId: string, leaseVersion: number) {
    const m = this.must(user, id);
    if (!m.handoff) throw new Error('제작 요청과 연결되지 않은 영상입니다.');
    this.db
      .prepare('UPDATE cora_video_docs SET handoff=? WHERE id=? AND user_id=?')
      .run(JSON.stringify({ ...m.handoff, leaseId, leaseVersion }), id, user);
  }
  restore(user: string, id: string, target: number, expected: number) {
    return this.save(user, id, expected, this.version(user, id, target), `v${target}로 되돌림`);
  }
  /** 지우기: 바로 보이지 않게만 하고, 실제 기록·파일은 보관 기한(30일) 뒤 지운다. */
  remove(user: string, id: string) {
    this.must(user, id);
    this.db
      .prepare('UPDATE cora_video_docs SET deleted_at=? WHERE id=? AND user_id=?')
      .run(new Date().toISOString(), id, user);
  }
  rename(user: string, id: string, title: string) {
    this.must(user, id);
    if (!title.trim() || title.length > 80) throw new Error('영상 제목은 1~80자입니다.');
    this.db
      .prepare('UPDATE cora_video_docs SET title=? WHERE id=? AND user_id=?')
      .run(title.trim(), id, user);
  }
  addRender(
    user: string,
    id: string,
    r: {
      version: number;
      kind: 'preview' | 'final';
      seconds: number;
      dir: string;
      bytes: number;
      export?: ExportSettings;
    }
  ) {
    this.must(user, id);
    const rid = randomUUID();
    this.db
      .prepare(
        'INSERT INTO cora_video_doc_renders(id,doc_id,user_id,version,kind,seconds,dir,bytes,created,export) VALUES (?,?,?,?,?,?,?,?,?,?)'
      )
      .run(
        rid,
        id,
        user,
        r.version,
        r.kind,
        r.seconds,
        r.dir,
        r.bytes,
        new Date().toISOString(),
        r.export ? JSON.stringify(r.export) : null
      );
    return rid;
  }
  renders(user: string, id: string): RenderRow[] {
    const m = this.meta(user, id);
    if (!m) return [];
    return (
      this.db
        .prepare(
          'SELECT id,version,kind,seconds,dir,bytes,created,export FROM cora_video_doc_renders WHERE doc_id=? AND user_id=? ORDER BY created DESC'
        )
        .all(id, user) as {
        id: string;
        version: number;
        kind: 'preview' | 'final';
        seconds: number;
        dir: string;
        bytes: number;
        created: string;
        export: string | null;
      }[]
    ).map(r => ({
      id: r.id,
      version: r.version,
      kind: r.kind,
      seconds: r.seconds,
      dir: r.dir,
      bytes: r.bytes,
      createdAt: r.created,
      stale: r.version !== m.version,
      ...(r.export ? { export: JSON.parse(r.export) as ExportSettings } : {}),
    }));
  }
  render(user: string, id: string, renderId: string) {
    return this.renders(user, id).find(r => r.id === renderId) ?? null;
  }
}
