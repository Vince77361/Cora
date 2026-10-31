import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { previewStrategySource } from '@/features/planning/services/strategy-source';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import { emptyStrategy, validateStrategy } from '@/features/planning/services/strategy-model';
import { validateStrategyRecovery } from '@/features/planning/services/strategy-recovery-model';
const brand = {
  name: '합성 브랜드',
  audience: '독자',
  goal: '설명',
  voice: '차분',
  visualRules: '여백',
  pillars: '근거',
  avoid: '과장',
  accent: '#205b4a',
};
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@source.test', 'synthetic-password'),
    other = s.signup('other@source.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  return { s, owner, other, c };
}
const file = (text: string, name = 'brand.md') => ({
  version: 0,
  name,
  base64: Buffer.from(text).toString('base64'),
});
test('UTF8/BOM TXT and MD imports preview only; provenance survives explicit save and unsaved recovery', async () => {
  const f = setup();
  try {
    const v = await previewStrategySource(
      f.s,
      f.owner.id,
      f.c.id,
      file('\uFEFF차분하게 설명하는 브랜드입니다. 검수할 원문입니다.')
    );
    assert.equal(v.origin.kind, 'text_file');
    assert.ok(!v.text.startsWith('\uFEFF'));
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    const draft = validateStrategy({
      ...emptyStrategy(),
      knowledge: [
        { id: 'source', title: v.title, text: v.text, url: v.url, origin: v.origin, enabled: true },
      ],
    });
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft });
    assert.deepEqual(
      strategyState(f.s, f.owner.id, f.c.id).profile.draft.knowledge[0].origin,
      v.origin
    );
    const r = validateStrategyRecovery({
      version: 1,
      draft,
      proposal: null,
      expectedProposal: null,
      material: { title: v.title, text: v.text, url: v.url, origin: v.origin },
      snapshotText: 'unfinished',
      updatedAt: new Date().toISOString(),
    });
    assert.deepEqual(r.material.origin, v.origin);
  } finally {
    f.s.close();
  }
});
test('public URL preview carries final source and truncation warning without autosaving facts or calling AI', async () => {
  const f = setup();
  try {
    let calls = 0;
    const v = await previewStrategySource(
      f.s,
      f.owner.id,
      f.c.id,
      { version: 0, url: 'https://example.com/' },
      async url => {
        calls++;
        return { title: '원문', text: '합성 원문입니다. '.repeat(1000), url, truncated: false };
      }
    );
    assert.equal(calls, 1);
    assert.equal(v.text.length, 6000);
    assert.equal(v.origin.truncated, true);
    assert.equal(v.origin.kind, 'url');
    assert.equal(v.url, 'https://example.com/');
    assert.ok(v.warnings.some(x => x.includes('6000')));
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.draft.knowledge.length, 0);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('private/editor import and stale version are rejected before network; newer profile during fetch rejects late result', async () => {
  const f = setup();
  try {
    let called = false;
    const fetcher = async (url: string) => {
      called = true;
      return { title: 'title', text: '충분한 합성 자료 텍스트입니다.', url };
    };
    await assert.rejects(
      previewStrategySource(
        f.s,
        f.other.id,
        f.c.id,
        { version: 0, url: 'https://example.com' },
        fetcher
      ),
      /NOT_FOUND/
    );
    const member = f.s.team.invite(f.owner.id, f.other.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.other.id, member.id, true, member.version);
    await assert.rejects(
      previewStrategySource(
        f.s,
        f.other.id,
        f.c.id,
        { version: 0, url: 'https://example.com' },
        fetcher
      ),
      /소유자/
    );
    await assert.rejects(
      previewStrategySource(
        f.s,
        f.owner.id,
        f.c.id,
        { version: 99, url: 'https://example.com' },
        fetcher
      ),
      /CONFLICT/
    );
    assert.equal(called, false);
    await assert.rejects(
      previewStrategySource(
        f.s,
        f.owner.id,
        f.c.id,
        { version: 0, url: 'https://example.com' },
        async url => {
          strategyAction(f.s, f.owner.id, f.c.id, {
            action: 'save',
            version: 0,
            draft: emptyStrategy(),
          });
          return fetcher(url);
        }
      ),
      /STALE_CONTEXT/
    );
  } finally {
    f.s.close();
  }
});
test('invalid base64, excess size, wrong UTF8, unsupported documents and incomplete source fail without storing', async () => {
  const f = setup();
  try {
    for (const input of [
      { version: 0, name: 'a.md', base64: '???' },
      file('짧음'),
      file('충분한 문서 텍스트입니다.', 'a.docx'),
      { version: 0, name: 'a.txt', base64: Buffer.from([255, 255]).toString('base64') },
      { version: 0, name: 'a.md', base64: Buffer.alloc(2_000_001).toString('base64') },
      file('not a pdf but long enough', 'a.pdf'),
    ])
      await assert.rejects(previewStrategySource(f.s, f.owner.id, f.c.id, input));
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('text PDF extraction is preview only; scanned or encrypted documents report unsupported content', async () => {
  const f = setup();
  try {
    const pdf =
      '%PDF-1.4\n1 0 obj\n<< /Length 80 >>\nstream\nBT /F1 12 Tf (Synthetic brand source says calm explanations.) Tj ET\nendstream\nendobj\n%%EOF';
    const v = await previewStrategySource(f.s, f.owner.id, f.c.id, file(pdf, 'brand.pdf'));
    assert.equal(v.origin.kind, 'pdf');
    assert.match(v.text, /Synthetic brand source/);
    assert.ok(v.warnings.some(x => x.includes('OCR')));
    await assert.rejects(
      previewStrategySource(
        f.s,
        f.owner.id,
        f.c.id,
        file('%PDF-1.4\n/Encrypt 1 0 R\n%%EOF', 'encrypted.pdf')
      )
    );
    await assert.rejects(
      previewStrategySource(f.s, f.owner.id, f.c.id, file('%PDF-1.4\n/Image\n%%EOF', 'scan.pdf'))
    );
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
  } finally {
    f.s.close();
  }
});
