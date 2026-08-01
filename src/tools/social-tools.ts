import { z } from 'zod';
import type mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import { ToolFactory } from '../tool-factory.js';
import type { ActionQueue } from '../core/queue.js';
import {
  findPlayerEntity,
  listHostiles,
  countHostiles,
  isNightTime,
  timeOfDay,
} from '../core/entities.js';
import { gotoNear, recoverStuck } from '../core/pathing.js';

export function registerSocialTools(
  factory: ToolFactory,
  getBot: () => mineflayer.Bot,
  queue: ActionQueue
): void {
  factory.registerTool(
    'find-player',
    'Find nearest player (or by username). Returns position and distance.',
    {
      username: z.string().optional().describe('Player name; omit for nearest'),
      maxDistance: z.coerce.number().min(1).max(128).optional(),
    },
    async ({ username, maxDistance = 64 }) => {
      const bot = getBot();
      const p = findPlayerEntity(bot, username, maxDistance);
      if (!p) {
        return factory.createErrorResponse(
          username ? `Player ${username} not found within ${maxDistance}` : `No player within ${maxDistance}`
        );
      }
      const d = p.position.distanceTo(bot.entity.position);
      return factory.createResponse(
        `player=${p.username || p.name} pos=(${p.position.x.toFixed(1)},${p.position.y.toFixed(1)},${p.position.z.toFixed(1)}) dist=${d.toFixed(1)}`
      );
    }
  );

  factory.registerTool(
    'go-to-player',
    'Pathfind to a player (nearest or named).',
    {
      username: z.string().optional(),
      range: z.coerce.number().min(1).max(8).optional().describe('Stop within this range (default 2)'),
      maxDistance: z.coerce.number().min(1).max(128).optional(),
    },
    async ({ username, range = 2, maxDistance = 64 }) => {
      const bot = getBot();
      return queue.enqueue('go-to-player', async () => {
        const p = findPlayerEntity(bot, username, maxDistance);
        if (!p) {
          return factory.createErrorResponse('No target player found');
        }
        const r = await gotoNear(bot, p.position.x, p.position.y, p.position.z, range, {
          timeoutMs: 18_000,
          retries: 2,
        });
        if (!r.ok) {
          return factory.createErrorResponse(`go-to-player failed: ${r.message}`);
        }
        const d = p.position.distanceTo(bot.entity.position);
        return factory.createResponse(
          `Reached near ${p.username || p.name} dist=${d.toFixed(1)}`
        );
      });
    }
  );

  factory.registerTool(
    'follow-player',
    'Follow a player for a duration (re-path periodically). Cancel via queue-reset or agent-cancel.',
    {
      username: z.string().optional(),
      durationMs: z.coerce.number().int().min(1000).max(600_000).optional(),
      range: z.coerce.number().min(1).max(8).optional(),
      maxDistance: z.coerce.number().min(1).max(128).optional(),
    },
    async ({ username, durationMs = 30_000, range = 3, maxDistance = 64 }) => {
      const bot = getBot();
      return queue.enqueue('follow-player', async () => {
        const end = Date.now() + durationMs;
        let steps = 0;
        let lastName = username || '?';
        while (Date.now() < end) {
          if (queue.isCancelled()) {
            return factory.createResponse(`follow cancelled after ${steps} steps target=${lastName}`);
          }
          const p = findPlayerEntity(bot, username, maxDistance);
          if (!p) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          lastName = p.username || p.name || lastName;
          const dist = p.position.distanceTo(bot.entity.position);
          if (dist > range + 0.5) {
            const gr = await gotoNear(bot, p.position.x, p.position.y, p.position.z, range, {
              timeoutMs: 8_000,
              retries: 1,
            });
            if (gr.ok) steps += 1;
            else await recoverStuck(bot);
          } else {
            try {
              await bot.lookAt(p.position.offset(0, p.height, 0));
            } catch {
              /* ignore */
            }
            await new Promise((r) => setTimeout(r, 400));
          }
        }
        return factory.createResponse(
          `followed ${lastName} for ${durationMs}ms steps≈${steps}`
        );
      });
    }
  );

  factory.registerTool(
    'fight-nearby',
    'Attack nearest hostile mobs until clear, timeout, or cancel. Creeps: prefer flee.',
    {
      radius: z.coerce.number().min(4).max(32).optional(),
      timeoutMs: z.coerce.number().int().min(1000).max(120_000).optional(),
      maxHits: z.coerce.number().int().min(1).max(100).optional(),
    },
    async ({ radius = 12, timeoutMs = 20_000, maxHits = 20 }) => {
      const bot = getBot();
      return queue.enqueue('fight-nearby', async () => {
        const end = Date.now() + timeoutMs;
        let hits = 0;
        const notes: string[] = [];
        while (Date.now() < end && hits < maxHits) {
          if (queue.isCancelled()) break;
          const hostiles = listHostiles(bot, radius);
          if (hostiles.length === 0) break;
          const h = hostiles[0];
          if (h.name === 'creeper') {
            const pos = bot.entity.position;
            const dx = pos.x - h.position.x;
            const dz = pos.z - h.position.z;
            const len = Math.hypot(dx, dz) || 1;
            try {
              await bot.pathfinder.goto(
                new goals.GoalNear(pos.x + (dx / len) * 12, pos.y, pos.z + (dz / len) * 12, 2)
              );
              notes.push('fled creeper');
            } catch {
              notes.push('creeper flee fail');
            }
            continue;
          }
          try {
            const sword = bot.inventory
              .items()
              .find((i) => i.name.includes('sword') || i.name.includes('axe'));
            if (sword) await bot.equip(sword, 'hand');
            await bot.lookAt(h.position.offset(0, h.height * 0.8, 0));
            await bot.attack(h);
            hits += 1;
          } catch (err) {
            notes.push(err instanceof Error ? err.message : String(err));
            if (notes.length > 6) break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
        return factory.createResponse(
          `fight-nearby hits=${hits} remaining=${countHostiles(bot, radius)}` +
            (notes.length ? ` notes=${notes.slice(0, 4).join(';')}` : '')
        );
      });
    }
  );

  factory.registerTool(
    'world-time-status',
    'Get time of day and whether it is night (for sleep instincts).',
    {},
    async () => {
      const bot = getBot();
      const t = timeOfDay(bot);
      return factory.createResponse(
        `timeOfDay=${t} night=${isNightTime(bot)} day=${bot.time?.day ?? '?'} hostiles=${countHostiles(bot, 16)}`
      );
    }
  );
}
