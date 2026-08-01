import test from 'ava';
import { bestToolForBlock, resolveGatherBlocks } from '../src/core/inventory-util.js';

test('resolveGatherBlocks maps wood alias', (t) => {
  const blocks = resolveGatherBlocks('wood');
  t.true(blocks.includes('oak_log'));
});

test('resolveGatherBlocks maps iron', (t) => {
  const blocks = resolveGatherBlocks('iron');
  t.true(blocks.some((b) => b.includes('iron_ore')));
});

test('bestToolForBlock prefers axe for logs when present', (t) => {
  const bot = {
    inventory: {
      items: () => [{ name: 'wooden_axe', count: 1 }, { name: 'wooden_pickaxe', count: 1 }],
    },
  } as unknown as import('mineflayer').Bot;
  t.is(bestToolForBlock(bot, 'oak_log'), 'wooden_axe');
});

test('bestToolForBlock prefers pickaxe for stone', (t) => {
  const bot = {
    inventory: {
      items: () => [{ name: 'stone_pickaxe', count: 1 }],
    },
  } as unknown as import('mineflayer').Bot;
  t.is(bestToolForBlock(bot, 'stone'), 'stone_pickaxe');
});
