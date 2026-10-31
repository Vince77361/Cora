import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief, validateDraft } from '@/features/card-editor/utils/model';
import { productionVideoSource } from '@/features/library/services/production-export';
function fixture() {
  const s = new CoraStore(':memory:'),
    o = s.signup('scene-owner@test.invalid', 'synthetic-password'),
    e = s.signup('scene-editor@test.invalid', 'synthetic-password');
  const c = s.clients.save(o.id, {
    name: '장면 편집',
    audience: '담당',
    goal: '확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '자료',
    avoid: '허위',
    accent: '#205b4a',
  });
  const d = validateDraft({
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    clientId: c.id,
    design: { ratio: '9:16', template: 'minimal', font: 'sans', textScale: 1 },
    slides: [
      {
        id: 'first',
        headline: '첫 장',
        body: '자료',
        seconds: 2,
        subtitle: '첫 자막',
        keyword: '첫',
      },
      { id: 'silent', headline: '무자막', body: '다음', seconds: 4, subtitle: '' },
    ],
  });
  const p = s.save(o.id, d)!;
  return { s, o, e, c, d, p };
}
test('explicit scene edits persist exact ratio, silent span, IDs and new SRT in a new revision', () => {
  const f = fixture();
  try {
    const before = productionVideoSource(f.s, f.o.id, f.c.id, f.p.id, 1);
    const edited = validateDraft({
      ...f.d,
      slides: f.d.slides.map((v, i) =>
        i === 0 ? { ...v, seconds: 5, subtitle: '수정한 자막', keyword: '수정' } : v
      ),
    });
    const p = f.s.saveAccessible(f.o.id, edited, f.p.id, 1)!;
    assert.equal(p.version, 2);
    assert.equal(p.design!.ratio, '9:16');
    assert.deepEqual(p.slides[1], f.d.slides[1]);
    assert.deepEqual(
      p.slides.map(v => v.id),
      f.d.slides.map(v => v.id)
    );
    assert.equal(p.clientId, f.c.id);
    const source = productionVideoSource(f.s, f.o.id, f.c.id, p.id, 2);
    assert.equal(source.totalSeconds, 9);
    assert.equal(source.height, 1920);
    assert.match(source.subtitles, /00:00:05,000/);
    assert.match(source.subtitles, /수정한 자막/);
    assert.equal(source.scenes[1].subtitle, '');
    assert.notEqual(source.snapshotHash, before.snapshotHash);
    assert.throws(() => productionVideoSource(f.s, f.o.id, f.c.id, p.id, 1), /CONFLICT/);
    assert.equal(f.s.get(f.o.id, p.id)!.version, 2);
  } finally {
    f.s.close();
  }
});
test('legacy edits preserve missing timing and captions until each scene is explicitly configured', () => {
  const f = fixture();
  try {
    const legacy = validateDraft({
      ...f.d,
      slides: f.d.slides.map(({ seconds, subtitle, keyword, ...v }) => v),
    });
    const p = f.s.save(f.o.id, legacy)!;
    const edited = validateDraft({
      ...legacy,
      slides: legacy.slides.map((v, i) => (i === 0 ? { ...v, seconds: 3, subtitle: '' } : v)),
    });
    const saved = f.s.saveAccessible(f.o.id, edited, p.id, 1)!;
    assert.equal(saved.slides[1].seconds, undefined);
    assert.equal(saved.slides[1].subtitle, undefined);
    assert.throws(
      () => productionVideoSource(f.s, f.o.id, f.c.id, p.id, 2),
      /EXPORT_TIMING_REQUIRED/
    );
    const complete = validateDraft({
      ...edited,
      slides: edited.slides.map((v, i) =>
        i === 1 ? { ...v, seconds: 7, subtitle: '직접 입력' } : v
      ),
    });
    f.s.saveAccessible(f.o.id, complete, p.id, 2);
    assert.equal(productionVideoSource(f.s, f.o.id, f.c.id, p.id, 3).totalSeconds, 10);
  } finally {
    f.s.close();
  }
});
test('invalid scene duration, subtitle and emphasis reject before changing the saved draft', () => {
  const f = fixture();
  try {
    for (const change of [
      { seconds: 0 },
      { seconds: 11 },
      { seconds: 1.5 },
      { subtitle: '가'.repeat(201) },
      { keyword: '없는 강조' },
      { keyword: '가'.repeat(31) },
    ])
      assert.throws(() =>
        validateDraft({
          ...f.d,
          slides: f.d.slides.map((v, i) => (i === 0 ? { ...v, ...change } : v)),
        })
      );
    assert.deepEqual(f.s.get(f.o.id, f.p.id)!.slides, f.d.slides);
    assert.equal(f.s.get(f.o.id, f.p.id)!.version, 1);
  } finally {
    f.s.close();
  }
});
test('scene edits use existing current editor grant and optimistic version without moving a brand', () => {
  const f = fixture();
  try {
    const invite = f.s.team.invite(f.o.id, f.e.email, 'editor', [], [f.c.id]);
    const accepted = f.s.team.respond(f.e.id, invite.id, true, invite.version);
    const edited = validateDraft({ ...f.d, slides: f.d.slides.map(v => ({ ...v, seconds: 6 })) });
    const p = f.s.saveAccessible(f.e.id, edited, f.p.id, 1)!;
    assert.equal(p.version, 2);
    assert.throws(() => f.s.saveAccessible(f.e.id, f.d, p.id, 1), /CONFLICT/);
    assert.throws(
      () => f.s.saveAccessible(f.e.id, { ...edited, clientId: undefined }, p.id, 2),
      /고객사 변경/
    );
    f.s.team.remove(f.o.id, invite.id, accepted.version);
    assert.equal(f.s.saveAccessible(f.e.id, f.d, p.id, 2), null);
    assert.equal(f.s.get(f.o.id, p.id)!.version, 2);
  } finally {
    f.s.close();
  }
});
