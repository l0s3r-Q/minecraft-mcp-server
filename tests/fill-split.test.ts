import test from 'ava';
import { formatFillCommand, splitFillVolume, volumeOf } from '../src/core/fill-split.js';

test('volumeOf orders coordinates', (t) => {
  t.is(volumeOf({ x1: 5, y1: 0, z1: 5, x2: 1, y2: 0, z2: 1 }), 25);
});

test('splitFillVolume keeps small regions intact', (t) => {
  const chunks = splitFillVolume({ x1: 0, y1: 0, z1: 0, x2: 9, y2: 0, z2: 9 });
  t.is(chunks.length, 1);
  t.is(chunks[0].volume, 100);
});

test('splitFillVolume respects 32768 limit', (t) => {
  // 100x100x10 = 100000 > 32768
  const chunks = splitFillVolume({ x1: 0, y1: 0, z1: 0, x2: 99, y2: 9, z2: 99 });
  t.true(chunks.length > 1);
  for (const c of chunks) {
    t.true(c.volume <= 32768, `chunk volume ${c.volume}`);
  }
  const sum = chunks.reduce((a, c) => a + c.volume, 0);
  t.is(sum, 100 * 100 * 10);
});

test('formatFillCommand includes mode', (t) => {
  t.is(
    formatFillCommand({ x1: 0, y1: 1, z1: 0, x2: 2, y2: 1, z2: 2 }, 'stone', 'hollow'),
    '/fill 0 1 0 2 1 2 stone hollow'
  );
});
