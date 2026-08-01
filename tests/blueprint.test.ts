import test from 'ava';
import { expandBlueprint, groupHorizontalRuns } from '../src/core/blueprint.js';

test('expandBlueprint from blocks list', (t) => {
  const blocks = expandBlueprint({
    blocks: [
      { dx: 0, dy: 0, dz: 0, block: 'stone' },
      { dx: 1, dy: 0, dz: 0, block: 'stone' },
    ],
  });
  t.is(blocks.length, 2);
});

test('expandBlueprint from palette layers string[]', (t) => {
  const blocks = expandBlueprint({
    palette: { S: 'stone', A: 'air' },
    layers: ['SSS', 'S.S', 'SSS'],
  });
  // 3+2+3 = 8 (dots skip)
  t.is(blocks.length, 8);
  t.true(blocks.every((b) => b.block === 'stone'));
});

test('expandBlueprint from multi-floor string[][]', (t) => {
  const blocks = expandBlueprint({
    palette: { W: 'oak_planks' },
    layers: [
      ['WWW', 'W.W', 'WWW'],
      ['WWW', 'W.W', 'WWW'],
    ],
  });
  t.is(blocks.length, 16);
  t.true(blocks.some((b) => b.dy === 1));
});

test('groupHorizontalRuns merges consecutive x', (t) => {
  const runs = groupHorizontalRuns([
    { dx: 0, dy: 0, dz: 0, block: 'stone' },
    { dx: 1, dy: 0, dz: 0, block: 'stone' },
    { dx: 2, dy: 0, dz: 0, block: 'stone' },
    { dx: 0, dy: 0, dz: 1, block: 'dirt' },
  ]);
  const stoneRun = runs.find((r) => r.block === 'stone');
  t.truthy(stoneRun);
  t.is(stoneRun!.x1, 0);
  t.is(stoneRun!.x2, 2);
});
