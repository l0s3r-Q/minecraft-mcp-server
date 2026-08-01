import test from 'ava';
import { ActionQueue } from '../src/core/queue.js';

test('ActionQueue runs tasks serially in order', async (t) => {
  const q = new ActionQueue();
  const order: number[] = [];

  const p1 = q.enqueue('a', async () => {
    await new Promise((r) => setTimeout(r, 30));
    order.push(1);
    return 1;
  });
  const p2 = q.enqueue('b', async () => {
    order.push(2);
    return 2;
  });

  const results = await Promise.all([p1, p2]);
  t.deepEqual(results, [1, 2]);
  t.deepEqual(order, [1, 2]);
});

test('ActionQueue cancel rejects new tasks', async (t) => {
  const q = new ActionQueue();
  q.cancel();
  await t.throwsAsync(() => q.enqueue('x', async () => 1), { message: /cancelled/i });
});

test('ActionQueue resetCancel allows new tasks', async (t) => {
  const q = new ActionQueue();
  q.cancel();
  q.resetCancel();
  const v = await q.enqueue('ok', async () => 42);
  t.is(v, 42);
});

test('ActionQueue nested enqueue runs inline (no deadlock)', async (t) => {
  const q = new ActionQueue();
  const order: string[] = [];

  const result = await q.enqueue('outer', async () => {
    order.push('outer-start');
    const inner = await q.enqueue('inner', async () => {
      order.push('inner');
      return 7;
    });
    order.push('outer-end');
    return inner + 1;
  });

  t.is(result, 8);
  t.deepEqual(order, ['outer-start', 'inner', 'outer-end']);
  t.false(q.getStatus().running);
  t.is(q.getStatus().pending, 0);
});

test('ActionQueue nested setblock-style fill does not hang', async (t) => {
  const q = new ActionQueue();
  let ops = 0;

  // Mirrors build-blueprint holding the queue while calling command.enqueue
  await q.enqueue('build-blueprint', async () => {
    for (let i = 0; i < 5; i++) {
      await q.enqueue(`cmd:setblock`, async () => {
        ops += 1;
      });
    }
  });

  t.is(ops, 5);
});

test('ActionQueue forceReset clears cancelled and reopens chain', async (t) => {
  const q = new ActionQueue();
  q.cancel();
  q.forceReset();
  t.false(q.getStatus().cancelled);
  const v = await q.enqueue('after-reset', async () => 1);
  t.is(v, 1);
});
