import test from 'ava';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBatchFile, parseBatchText, resolveBatchPath } from '../src/core/batch-parser.js';

test('parseBatchText skips comments and blanks', (t) => {
  const cmds = parseBatchText('# hi\n\n/fill 0 0 0 1 1 1 stone\nsetblock 0 0 0 dirt\n');
  t.deepEqual(cmds, ['/fill 0 0 0 1 1 1 stone', 'setblock 0 0 0 dirt']);
});

test('resolveBatchPath blocks escape', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-batch-'));
  t.throws(() => resolveBatchPath('../secret.txt', root));
});

test('loadBatchFile reads allowed path', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-batch-'));
  const file = path.join(root, 'a.txt');
  fs.writeFileSync(file, '/fill 0 0 0 1 0 1 stone\n# c\n');
  const cmds = loadBatchFile('a.txt', root);
  t.deepEqual(cmds, ['/fill 0 0 0 1 0 1 stone']);
});
