import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeline, subtitles } from '@/features/video/utils/card-timeline';
import { outline, ideasFor, sampleBrief, validateDraft } from '@/features/card-editor/utils/model';
test('Unequal scene durations align captions including silent gaps and multiline Korean', () => {
  const scenes = timeline(3, [
    { seconds: 2, subtitle: '첫 장면\n안내' },
    { seconds: 4, subtitle: '' },
    { seconds: 7, subtitle: '마지막' },
  ]);
  assert.equal(
    subtitles(scenes),
    '1\n00:00:00,000 --> 00:00:02,000\n첫 장면\n안내\n\n2\n00:00:06,000 --> 00:00:13,000\n마지막\n\n'
  );
  assert.equal(timeline(2, undefined, 3)[0].seconds, 3);
  for (const v of [
    [],
    [
      { seconds: 0, subtitle: '' },
      { seconds: 3, subtitle: '' },
    ],
    [
      { seconds: 1.5, subtitle: '' },
      { seconds: 3, subtitle: '' },
    ],
  ])
    assert.throws(() => timeline(2, v));
});
test('Scene edits persist through draft validation and reject invalid durations or oversized subtitles', () => {
  const d = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  d.slides[0].seconds = 7;
  d.slides[0].subtitle = '한글 자막';
  assert.equal(validateDraft(d).slides[0].seconds, 7);
  assert.equal(validateDraft(d).slides[0].subtitle, '한글 자막');
  d.slides[0].seconds = 11;
  assert.throws(() => validateDraft(d));
  d.slides[0].seconds = 3;
  d.slides[0].subtitle = 'x'.repeat(201);
  assert.throws(() => validateDraft(d));
});
