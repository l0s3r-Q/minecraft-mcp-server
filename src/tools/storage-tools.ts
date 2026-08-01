import { z } from 'zod';
import type mineflayer from 'mineflayer';
import { ToolFactory } from '../tool-factory.js';
import type { ActionQueue } from '../core/queue.js';
import {
  depositAllExcept,
  depositToChest,
  sleepNearby,
  withdrawFromChest,
} from '../core/world-interact.js';

export function registerStorageTools(
  factory: ToolFactory,
  getBot: () => mineflayer.Bot,
  queue: ActionQueue
): void {
  factory.registerTool(
    'sleep-nearby',
    'Find a nearby bed and sleep (skip night). Fails if monsters nearby or not night / wrong dimension.',
    {
      maxDistance: z.coerce.number().min(1).max(32).optional(),
    },
    async ({ maxDistance = 16 }) => {
      const bot = getBot();
      return queue.enqueue('sleep-nearby', async () => {
        try {
          const msg = await sleepNearby(bot, maxDistance);
          return factory.createResponse(msg);
        } catch (err) {
          return factory.createErrorResponse(err instanceof Error ? err : String(err));
        }
      });
    }
  );

  factory.registerTool(
    'chest-deposit',
    'Deposit items into nearby chest/barrel. Omit itemName to deposit first stack types until count.',
    {
      itemName: z.string().optional(),
      count: z.coerce.number().int().min(1).max(64 * 36).optional(),
      maxDistance: z.coerce.number().optional(),
    },
    async ({ itemName, count, maxDistance = 16 }) => {
      const bot = getBot();
      return queue.enqueue('chest-deposit', async () => {
        try {
          const msg = await depositToChest(bot, itemName, count, maxDistance);
          return factory.createResponse(msg);
        } catch (err) {
          return factory.createErrorResponse(err instanceof Error ? err : String(err));
        }
      });
    }
  );

  factory.registerTool(
    'chest-withdraw',
    'Withdraw an item from nearby chest/barrel into inventory.',
    {
      itemName: z.string().min(1),
      count: z.coerce.number().int().min(1).max(64).default(1),
      maxDistance: z.coerce.number().optional(),
    },
    async ({ itemName, count = 1, maxDistance = 16 }) => {
      const bot = getBot();
      return queue.enqueue('chest-withdraw', async () => {
        try {
          const msg = await withdrawFromChest(bot, itemName, count, maxDistance);
          return factory.createResponse(msg);
        } catch (err) {
          return factory.createErrorResponse(err instanceof Error ? err : String(err));
        }
      });
    }
  );

  factory.registerTool(
    'chest-deposit-all',
    'Deposit almost all inventory into nearby chest, optionally keeping listed item names.',
    {
      keep: z.array(z.string()).optional().describe('Item names to keep in inventory'),
      maxDistance: z.coerce.number().optional(),
    },
    async ({ keep = [], maxDistance = 16 }) => {
      const bot = getBot();
      return queue.enqueue('chest-deposit-all', async () => {
        try {
          const msg = await depositAllExcept(bot, keep, maxDistance);
          return factory.createResponse(msg);
        } catch (err) {
          return factory.createErrorResponse(err instanceof Error ? err : String(err));
        }
      });
    }
  );
}
