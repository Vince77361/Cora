import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import {
  prepareBatch,
  preparationAction,
  preparationState,
  revisePrepared,
  type PrepGenerator,
} from '@/features/planning/services/preparation-service';
import { defaults } from '@/features/planning/services/preparation-model';
import { validateDraft, type Project } from '@/features/card-editor/utils/model';
import { MAX_SAVED_AUDIO_BYTES, type SavedAudio } from '@/features/card-editor/utils/saved-audio';
import { restoreRevision } from '@/features/card-editor/utils/revisions';
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
function audio(size = 96044): SavedAudio {
  const b = Buffer.alloc(size);
  b.write('RIFF', 0);
  b.writeUInt32LE(size - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(48000, 24);
  b.writeUInt32LE(96000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(size - 44, 40);
  return {
    name: 'private-synthetic.wav',
    license: 'private-rights-note',
    data: 'data:audio/wav;base64,' + b.toString('base64'),
    volume: 0.3,
    fadeOut: 2,
  };
}
async function setup(size = 96044) {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@revision-media.test', 'synthetic-password'),
    client = s.clients.save(owner.id, {
      name: '합성 브랜드',
      audience: '실무자',
      goal: '원문 안내',
      voice: '담백',
      visualRules: '여백',
      pillars: '독서',
      avoid: '성장 보장',
      accent: '#205b4a',
    });
  preparationAction(s, owner.id, {
    action: 'settings',
    clientId: client.id,
    version: 0,
    settings: {
      ...defaults,
      material: '합성 브랜드의 제공 사실을 저장합니다.',
      count: 1,
      slideCount: 2,
      dailyCallLimit: 10,
    },
  });
  const generate: PrepGenerator = async () => ({
    text: JSON.stringify({
      candidates: [
        {
          title: '합성 기획',
          reason: '합성 자료',
          sourceIds: ['brief'],
          slides: [
            { headline: '첫 제목', body: '첫 본문' },
            { headline: '둘째 제목', body: '둘째 본문' },
          ],
          caption: '기존 캡션',
        },
      ],
    }),
    provider: 'fixture',
    model: 'fixture',
    cost: null,
  });
  await prepareBatch(s, owner.id, client.id, 'seed', { generate });
  const item = preparationState(s, owner.id, client.id).items[0],
    p = item.project!;
  const draft = validateDraft({
    ...p,
    backgroundAudio: audio(size),
    reviewNotes: 'private-review-note',
    workStatus: 'ready',
    design: { ...p.design, ratio: '9:16' },
    slides: p.slides.map((x, i) => ({
      ...x,
      image,
      seconds: i + 2,
      subtitle: i ? '' : '저장 자막',
      style: { align: 'right' },
      layers: [
        {
          id: 'hidden-logo-' + i,
          type: 'logo',
          x: 0,
          y: 0,
          w: 30,
          h: 30,
          z: 0,
          src: image,
          hidden: true,
        },
        {
          id: 'layer-text-' + i,
          type: 'text',
          x: 0,
          y: 30,
          w: 50,
          h: 50,
          z: 1,
          text: 'private-layer-text',
          fontSize: 20,
          color: '#ffffff',
          weight: 400,
          align: 'left',
        },
      ],
    })),
  });
  s.save(owner.id, draft, p.id, p.version);
  return { s, owner, client, item, project: s.get(owner.id, p.id)! };
}
const revision = (
  f: Awaited<ReturnType<typeof setup>>,
  target: string,
  key: string,
  generate: PrepGenerator
) =>
  revisePrepared(
    f.s,
    f.owner.id,
    f.client.id,
    {
      itemId: f.item.id,
      version: f.s.get(f.owner.id, f.project.id)!.version,
      target,
      note: '지정한 문안만 수정',
      requestKey: key,
    },
    { generate }
  );
const result = (text: object) => ({
  text: JSON.stringify(text),
  provider: 'fixture',
  model: 'fixture',
  cost: 0,
});
function assertMedia(a: Project, b: Project) {
  assert.deepEqual(a.backgroundAudio, b.backgroundAudio);
  assert.deepEqual(a.design, b.design);
  for (let i = 0; i < a.slides.length; i++) {
    const { headline, body, ...x } = a.slides[i],
      { headline: h, body: y, ...z } = b.slides[i];
    void headline;
    void body;
    void h;
    void y;
    assert.deepEqual(x, z);
  }
}
test('text revision sends only text context, independent of maximal PCM and hidden image bytes', async () => {
  const f = await setup(MAX_SAVED_AUDIO_BYTES);
  try {
    let prompt = '';
    await revision(f, 'headline', 'bounded', async (_u, p) => {
      prompt = p;
      return result({ headline: '수정 제목' });
    });
    assert.ok(prompt.length < 12000, 'media must not inflate text prompt');
    for (const marker of [
      'data:image/',
      'data:audio/',
      'private-rights-note',
      'private-review-note',
      'private-layer-text',
      'private-synthetic.wav',
      'hidden-logo-',
    ])
      assert.ok(!prompt.includes(marker), marker);
    const content = JSON.parse(prompt.split('<content>')[1].split('</content>')[0]);
    assert.deepEqual(Object.keys(content).sort(), [
      'brief',
      'caption',
      'id',
      'idea',
      'slides',
      'version',
    ]);
    assert.deepEqual(
      content.slides,
      f.project.slides.map(({ id, headline, body }) => ({ id, headline, body }))
    );
    assert.deepEqual(content.brief, f.project.brief);
    assertMedia(f.s.get(f.owner.id, f.project.id)!, f.project);
  } finally {
    f.s.close();
  }
});
test('all named revision targets retain exact music, scenes, hidden logos and layers; provider extras never apply', async () => {
  for (const target of ['headline', 'first', 'body', 'caption']) {
    const f = await setup();
    try {
      const v =
        target === 'caption'
          ? { caption: '새 캡션' }
          : target === 'body'
            ? { bodies: ['새 둘째 본문'] }
            : target === 'first'
              ? { headline: '새 첫 제목', body: '새 첫 본문' }
              : { headline: '새 첫 제목' };
      await revision(f, target, target, async () =>
        result({ ...v, backgroundAudio: null, seconds: 10, layers: [], image: 'foreign' })
      );
      const out = f.s.get(f.owner.id, f.project.id)!;
      assertMedia(out, f.project);
      assert.equal(out.workStatus, 'draft');
      assert.equal(
        out.slides[0].body,
        target === 'first' ? '새 첫 본문' : f.project.slides[0].body
      );
      assert.equal(
        out.slides[1].body,
        target === 'body' ? '새 둘째 본문' : f.project.slides[1].body
      );
      assert.equal(out.caption, target === 'caption' ? '새 캡션' : f.project.caption);
    } finally {
      f.s.close();
    }
  }
});
test('manual text edits and historical restore retain saved media without copying approval', async () => {
  const f = await setup();
  try {
    const out = preparationAction(f.s, f.owner.id, {
      action: 'edit',
      clientId: f.client.id,
      itemId: f.item.id,
      version: f.project.version,
      patch: { caption: '사람 캡션' },
    }) as { project: Project };
    assertMedia(out.project, f.project);
    const r = restoreRevision(
      f.s,
      f.owner.id,
      f.project.id,
      f.project.version,
      out.project.version
    );
    assert.deepEqual(r.draft.backgroundAudio, f.project.backgroundAudio);
    assert.deepEqual(r.draft.slides, f.project.slides);
    assert.equal(r.draft.workStatus, 'draft');
    assert.throws(
      () => restoreRevision(f.s, f.owner.id, f.project.id, f.project.version, f.project.version),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('late revision cannot overwrite newer audio settings; failed request lookup calls no provider', async () => {
  const f = await setup();
  try {
    let calls = 0;
    const generate: PrepGenerator = async () => {
      calls++;
      f.s.save(
        f.owner.id,
        {
          ...f.project,
          backgroundAudio: { ...f.project.backgroundAudio!, volume: 0.8 },
          caption: '사람의 최신 입력',
          workStatus: 'draft',
        },
        f.project.id,
        f.project.version
      );
      return result({ caption: '늦은 AI' });
    };
    await assert.rejects(revision(f, 'caption', 'late', generate), /CONFLICT/);
    assert.equal(f.s.get(f.owner.id, f.project.id)!.backgroundAudio!.volume, 0.8);
    assert.equal(f.s.get(f.owner.id, f.project.id)!.caption, '사람의 최신 입력');
    const r = await revision(f, 'caption', 'late', generate);
    assert.equal(r.reused, true);
    assert.equal(calls, 1);
    const state = preparationState(f.s, f.owner.id, f.client.id);
    assert.equal(state.memory.length, 0);
    assert.equal(state.runs.find(x => x.key === 'late')!.data.cost, 0);
  } finally {
    f.s.close();
  }
});
test('changing, adding or removing music invalidates ready state while preserving old ready revision', async () => {
  for (const kind of ['volume', 'fade', 'bytes', 'license', 'remove', 'add']) {
    const f = await setup();
    try {
      let p = f.project;
      if (kind === 'add') {
        const { backgroundAudio, ...silent } = p;
        void backgroundAudio;
        f.s.save(f.owner.id, { ...silent, workStatus: 'ready' }, p.id, p.version);
        p = f.s.get(f.owner.id, p.id)!;
        f.s.save(f.owner.id, { ...p, workStatus: 'ready' }, p.id, p.version);
        p = f.s.get(f.owner.id, p.id)!;
      }
      const a = p.backgroundAudio;
      let next =
        kind === 'remove'
          ? undefined
          : kind === 'add'
            ? audio()
            : {
                ...a!,
                ...(kind === 'volume'
                  ? { volume: 0.7 }
                  : kind === 'fade'
                    ? { fadeOut: 3 }
                    : kind === 'bytes'
                      ? { data: audio(192044).data }
                      : { license: '새 이용조건' }),
              };
      const changed = { ...p, backgroundAudio: next, workStatus: 'ready' as const };
      f.s.save(f.owner.id, changed, p.id, p.version);
      const out = f.s.get(f.owner.id, p.id)!;
      assert.equal(out.workStatus, 'draft', kind);
      assert.deepEqual(out.backgroundAudio, next);
      const old = restoreRevision(f.s, f.owner.id, p.id, p.version, out.version);
      assert.deepEqual(old.draft.backgroundAudio, p.backgroundAudio);
    } finally {
      f.s.close();
    }
  }
});
test('unchanged audio and legacy silent content retain ready status on metadata-only save', async () => {
  const f = await setup();
  try {
    f.s.save(
      f.owner.id,
      {
        ...f.project,
        backgroundAudio: { ...f.project.backgroundAudio! },
        reviewNotes: '사람 검토 메모',
      },
      f.project.id,
      f.project.version
    );
    assert.equal(f.s.get(f.owner.id, f.project.id)!.workStatus, 'ready');
    const p = f.s.get(f.owner.id, f.project.id)!,
      { backgroundAudio, ...silent } = p;
    void backgroundAudio;
    f.s.save(f.owner.id, { ...silent, workStatus: 'draft' }, p.id, p.version);
    const d = f.s.get(f.owner.id, p.id)!;
    f.s.save(f.owner.id, { ...d, workStatus: 'ready' }, d.id, d.version);
    assert.equal(f.s.get(f.owner.id, p.id)!.workStatus, 'ready');
  } finally {
    f.s.close();
  }
});
