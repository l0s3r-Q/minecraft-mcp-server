import { z } from 'zod';
import type mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { ToolFactory } from '../tool-factory.js';
import type { ActionQueue } from '../core/queue.js';
import {
  countItem,
  equipBestToolFor,
  resolveGatherBlocks,
  tryCraft,
} from '../core/inventory-util.js';

export function registerSurvivalTools(
  factory: ToolFactory,
  getBot: () => mineflayer.Bot,
  queue: ActionQueue
): void {
  factory.registerTool(
    'get-player-status',
    'Get bot health, food, saturation, XP, gamemode, position — foundation for autonomous survival.',
    {},
    async () => {
      const bot = getBot();
      const e = bot.entity;
      const pos = e.position;
      const gameMode = bot.game?.gameMode ?? 'unknown';
      const text = [
        `health=${bot.health}`,
        `food=${bot.food}`,
        `saturation=${bot.foodSaturation}`,
        `oxygen=${bot.oxygenLevel}`,
        `xp.level=${bot.experience.level} points=${bot.experience.points}`,
        `gamemode=${gameMode}`,
        `position=(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)})`,
        `onGround=${e.onGround}`,
      ].join('\n');
      return factory.createResponse(text);
    }
  );

  factory.registerTool(
    'eat-food',
    'Eat food from inventory if hungry. Picks a known edible item automatically.',
    {
      force: z.boolean().optional().describe('Eat even if food level is high'),
    },
    async ({ force = false }) => {
      const bot = getBot();
      return queue.enqueue('eat-food', async () => {
        if (!force && bot.food >= 18) {
          return factory.createResponse(`Not hungry (food=${bot.food}). Pass force=true to eat anyway.`);
        }

        const foods = bot.registry?.foodsByName
          ? Object.keys(bot.registry.foodsByName)
          : [
              'cooked_beef',
              'cooked_porkchop',
              'cooked_chicken',
              'cooked_mutton',
              'cooked_salmon',
              'cooked_cod',
              'bread',
              'apple',
              'golden_apple',
              'carrot',
              'baked_potato',
              'cookie',
              'melon_slice',
              'dried_kelp',
              'beef',
              'porkchop',
              'chicken',
              'mutton',
              'potato',
            ];

        let item = null as ReturnType<typeof bot.inventory.items>[number] | null;
        for (const name of foods) {
          const found = bot.inventory.items().find((i) => i.name === name);
          if (found) {
            item = found;
            break;
          }
        }

        if (!item) {
          return factory.createErrorResponse('No edible food in inventory');
        }

        await bot.equip(item, 'hand');
        await bot.consume();
        return factory.createResponse(`Ate ${item.name}. food now=${bot.food} health=${bot.health}`);
      });
    }
  );

  factory.registerTool(
    'collect-blocks',
    'Find and dig nearby blocks of a type until count is reached (survival gathering).',
    {
      blockType: z.string().min(1).describe('Block name e.g. oak_log, stone, iron_ore'),
      count: z.coerce.number().int().min(1).max(64).default(8),
      maxDistance: z.coerce.number().min(1).max(64).default(32),
    },
async ({ blockType, count = 8, maxDistance = 32 }) => {
      const bot = getBot();
      return queue.enqueue('collect-blocks', async () => {
        const mcData = minecraftData(bot.version);
        const candidates = resolveGatherBlocks(blockType);
        let collected = 0;
        const errors: string[] = [];

        for (const bName of candidates) {
          if (collected >= count) break;
          const blockId = mcData.blocksByName[bName]?.id;
          if (blockId === undefined) {
            errors.push(`Unknown block type: ${bName}`);
            continue;
          }

          await equipBestToolFor(bot, bName);

          while (collected < count) {
            if (queue.isCancelled()) {
              errors.push('Cancelled');
              break;
            }

            const positions = bot.findBlocks({
              matching: blockId,
              maxDistance,
              count: Math.min(16, count - collected),
            });

            if (positions.length === 0) {
              errors.push(`No more ${bName} within ${maxDistance}`);
              break;
            }

            const pos = positions[0];
            const block = bot.blockAt(pos);
            if (!block) {
              errors.push(`Block vanished at ${pos}`);
              continue;
            }

            try {
              if (!bot.canDigBlock(block) || !bot.canSeeBlock(block)) {
                await bot.pathfinder.goto(new goals.GoalNear(pos.x, pos.y, pos.z, 2));
              }
              await equipBestToolFor(bot, bName);
              await bot.dig(block);
              collected += 1;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              errors.push(msg);
              try {
                await bot.pathfinder.goto(new goals.GoalNear(pos.x + 1, pos.y, pos.z + 1, 1));
              } catch {
                /* ignore */
              }
              if (errors.length >= 8) break;
            }
          }
        }

        return factory.createResponse(
          `collect-blocks ${blockType}: collected=${collected}/${count} tried=[${candidates.join(',')}]` +
            (errors.length ? `\nNotes: ${errors.slice(0, 5).join('; ')}` : '')
        );
      });
    }
  );

  factory.registerTool(
    'ensure-item',
    'Ensure the bot has at least N of an item: craft if possible, else report missing materials.',
    {
      itemName: z.string().min(1),
      count: z.coerce.number().int().min(1).max(64).default(1),
    },
    async ({ itemName, count = 1 }) => {
      const bot = getBot();
      return queue.enqueue('ensure-item', async () => {
        const have = countItem(bot, itemName);
        if (have >= count) {
          return factory.createResponse(`Already have ${have}x ${itemName}`);
        }
        const need = count - have;
        const r = await tryCraft(bot, itemName, need);
        if (r.ok) {
          return factory.createResponse(r.message);
        }
        return factory.createErrorResponse(
          `ensure-item failed for ${itemName} (have=${have} need=${count}): ${r.message}`
        );
      });
    }
  );
}
