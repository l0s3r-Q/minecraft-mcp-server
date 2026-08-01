import test from 'ava';
import { checkCommand, normalizeCommand } from '../src/core/command-guard.js';

test('normalizeCommand adds slash', (t) => {
  t.is(normalizeCommand('fill 0 0 0 1 1 1 stone'), '/fill 0 0 0 1 1 1 stone');
});

test('allows fill', (t) => {
  const r = checkCommand('/fill 0 64 0 10 64 10 stone');
  t.true(r.allowed);
  t.is(r.commandName, 'fill');
});

test('rejects op', (t) => {
  const r = checkCommand('op Steve');
  t.false(r.allowed);
});

test('rejects unknown command', (t) => {
  const r = checkCommand('/foobar');
  t.false(r.allowed);
});

test('rejects kill @a', (t) => {
  const r = checkCommand('/kill @a');
  t.false(r.allowed);
});
