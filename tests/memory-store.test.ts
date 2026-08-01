import test from 'ava';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MemoryStore } from '../src/core/memory-store.js';

test('MemoryStore persists shelterOrigin', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcmem-'));
  const a = new MemoryStore(dir, 'TraeBot');
  a.merge({ shelterOrigin: { x1: 1, y1: 2, z1: 3 }, hasShelter: true });
  const b = new MemoryStore(dir, 'TraeBot');
  t.deepEqual(b.getAll().shelterOrigin, { x1: 1, y1: 2, z1: 3 });
  t.true(Boolean(b.getAll().hasShelter));
});
