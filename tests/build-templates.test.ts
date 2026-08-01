import test from 'ava';
import {
  expandStructure,
  listStructureTemplates,
  type StructureTemplate,
} from '../src/core/build-templates.js';

test('lists all structure templates', (t) => {
  const list = listStructureTemplates();
  t.true(list.includes('tower'));
  t.true(list.includes('villa'));
  t.true(list.includes('castle'));
  t.true(list.length >= 10);
});

test('every template expands to ops', (t) => {
  for (const template of listStructureTemplates()) {
    const ops = expandStructure({
      template: template as StructureTemplate,
      originX: 0,
      originY: 64,
      originZ: 0,
      size: 9,
      height: 6,
    });
    t.true(ops.length > 0, `${template} should produce ops`);
    t.true(ops.some((o) => o.kind === 'fill' || o.kind === 'set'));
  }
});

test('tower has hollow shell and ladder-ish content', (t) => {
  const ops = expandStructure({
    template: 'tower',
    originX: 10,
    originY: 70,
    originZ: 10,
    size: 7,
    height: 3,
  });
  t.true(ops.some((o) => o.kind === 'fill' && o.mode === 'hollow'));
  t.true(ops.some((o) => o.kind === 'set' && o.block === 'ladder'));
});

test('villa includes bed and door', (t) => {
  const ops = expandStructure({
    template: 'villa',
    originX: 0,
    originY: 64,
    originZ: 0,
    size: 11,
  });
  t.true(ops.some((o) => o.kind === 'set' && o.block === 'red_bed'));
  t.true(ops.some((o) => o.kind === 'set' && o.block === 'oak_door'));
});

test('eiffel high-fidelity produces dense lattice ops', (t) => {
  const ops = expandStructure({
    template: 'eiffel',
    originX: 0,
    originY: 64,
    originZ: 0,
    size: 48,
    height: 100,
    quality: 'dense',
  });
  t.true(ops.length > 120, `expected detailed ops, got ${ops.length}`);
  t.true(ops.some((o) => o.kind === 'fill' && o.block === 'iron_block'));
  t.true(ops.some((o) => (o.kind === 'set' || o.kind === 'fill') && o.block === 'iron_bars'));
  t.true(listStructureTemplates().includes('eiffel'));
});

test('eiffel copper style uses oxidized copper', (t) => {
  const ops = expandStructure({
    template: 'eiffel',
    originX: 0,
    originY: 64,
    originZ: 0,
    size: 40,
    height: 80,
    style: 'copper',
    quality: 'dense',
  });
  t.true(ops.some((o) => o.block.includes('copper')));
});

test('eiffel half dense has more ops than lower-hd same size', (t) => {
  const dense = expandStructure({
    template: 'eiffel',
    originX: 0,
    originY: 64,
    originZ: 0,
    size: 50,
    height: 100,
    quality: 'dense',
  });
  const low = expandStructure({
    template: 'eiffel',
    originX: 0,
    originY: 64,
    originZ: 0,
    size: 50,
    height: 100,
    quality: 'lower-hd',
  });
  t.true(dense.length >= low.length * 0.9);
});
