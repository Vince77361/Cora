import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCSV, parseCSV } from '../lib/cora/analytics';
import { publicIPv4 } from '../lib/cora/source';
import { CoraStore } from '../lib/cora/store';
import { artwork } from '../lib/cora/artwork';
import { outline, ideasFor, sampleBrief, defaultDesign, validateDraft } from '../lib/cora/model';
test('Cora analytics distinguishes missing values from zero and uses weighted denominators', () => {
  const r = analyzeCSV(
    'date,title,reach,saves,likes,comments\n2026-09-28,"a,b",1000,20,0,0\n2026-09-29,b,500,5,,0\n2026-09-30,c,,0,0,0'
  );
  assert.equal(r.rows[0].title, 'a,b');
  assert.equal(r.rows[1].likes, null);
  assert.equal(r.rows[0].likes, 0);
  assert.equal(r.rows[2].saveRate, null);
  assert.match(r.summary, /1.67%/);
  assert.deepEqual(parseCSV('"a\nb","c""d"'), [['a\nb', 'c"d']]);
  for (const input of [
    'date,title,reach,saves,likes,comments\n2026-02-30,a,1,1,1,1',
    'date,title,reach,saves,likes,comments\n2026-09-28,a,-1,1,1,1',
    '"unfinished',
  ])
    assert.throws(() => analyzeCSV(input));
});
test('Cora source reader rejects nonpublic IPv4 destinations', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.1.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '224.0.0.1',
    '::1',
    '999.1.1.1',
  ])
    assert.equal(publicIPv4(ip), false, ip);
  assert.equal(publicIPv4('93.184.215.14'), true);
});
test('Cora work items are isolated across read, update and delete', () => {
  const s = new CoraStore(':memory:');
  try {
    const a = s.signup('work-a@example.test', 'test-password-a'),
      b = s.signup('work-b@example.test', 'test-password-b');
    const i = s.addItem(a.id, 'material', 'title', { text: 'source' });
    assert.equal(s.items(b.id).length, 0);
    assert.equal(s.item(b.id, i.id), null);
    assert.equal(s.removeItem(b.id, i.id), false);
    s.updateItem(b.id, i.id, { text: 'attack' });
    assert.equal(s.item(a.id, i.id)?.data.text, 'source');
    s.updateItem(a.id, i.id, { text: 'edited' });
    assert.equal(s.item(a.id, i.id)?.data.text, 'edited');
    assert.equal(s.removeItem(a.id, i.id), true);
  } finally {
    s.close();
  }
});
test('Cora design survives validation and alters actual SVG geometry and typography', () => {
  const d = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  for (const [ratio, h] of [
    ['1:1', 1080],
    ['4:5', 1350],
    ['9:16', 1920],
  ] as const) {
    const v = validateDraft({
      ...d,
      design: { ...defaultDesign, ratio, font: 'serif', template: 'bold' },
    });
    const art = artwork(v.slides[0], v, 0);
    assert.ok(art.svg.includes(`height="${h}" viewBox`));
    assert.ok(art.svg.includes('AppleMyungjo'));
    assert.equal(v.design?.ratio, ratio);
  }
  assert.throws(() => validateDraft({ ...d, design: { ...defaultDesign, textScale: 99 } }));
});
