import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canvasColor,
  layerTextContrast,
  recommendedLayerTextColor,
} from '@/features/card-editor/utils/layer-text-color';
import { artwork } from '@/features/card-editor/services/artwork';
import { oldDraft } from './cora-editor-fixtures';
test('canvas reference comes from the actual artwork across templates and ratios', () => {
  for (const template of ['editorial', 'minimal', 'bold'] as const)
    for (const ratio of ['1:1', '4:5', '9:16'] as const) {
      const draft = oldDraft({ design: { template, ratio, font: 'sans', textScale: 1 } });
      for (let i = 0; i < draft.slides.length; i++) {
        const color = canvasColor(artwork(draft.slides[i], draft, i).svg);
        assert.equal(
          color,
          template === 'bold' || (i === 0 && template !== 'minimal')
            ? draft.brief.accent
            : '#f7f5ef'
        );
      }
    }
});
test('contrasting defaults choose white on dark canvas and dark on light without replacing existing layers', () => {
  assert.equal(recommendedLayerTextColor('#205b4a'), '#ffffff');
  assert.equal(recommendedLayerTextColor('#f7f5ef'), '#193b32');
  assert.equal(recommendedLayerTextColor('#ffffff'), '#193b32');
  assert.equal(recommendedLayerTextColor('#000000'), '#ffffff');
});
test('contrast includes opacity and known equal/extreme colors', () => {
  assert.equal(layerTextContrast('#000000', '#ffffff'), 21);
  assert.equal(layerTextContrast('#ffffff', '#000000'), 21);
  assert.equal(layerTextContrast('#193b32', '#193b32'), 1);
  assert.equal(layerTextContrast('#ffffff', '#205b4a', 0), 1);
  assert.ok(
    layerTextContrast('#ffffff', '#205b4a', 0.5)! < layerTextContrast('#ffffff', '#205b4a')!
  );
});
test('unknown canvas/color/opacity has no inferred reference', () => {
  for (const svg of [
    undefined,
    '<svg><image href="data:image/png"/></svg>',
    '<svg><rect fill="url(#photo)"/></svg>',
  ])
    assert.equal(canvasColor(svg), null);
  assert.equal(recommendedLayerTextColor('red'), null);
  assert.equal(layerTextContrast('#fff', '#ffffff'), null);
  for (const opacity of [-1, 2, NaN])
    assert.equal(layerTextContrast('#ffffff', '#205b4a', opacity), null);
});
