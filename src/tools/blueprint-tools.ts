import { z } from 'zod';
import type mineflayer from 'mineflayer';
import { ToolFactory } from '../tool-factory.js';
import type { CommandService } from '../capabilities/command.js';
import type { ActionQueue } from '../core/queue.js';
import {
  expandBlueprint,
  groupHorizontalRuns,
  loadBlueprintFile,
  type Blueprint,
} from '../core/blueprint.js';
import { coerceCoordinates } from './coordinate-utils.js';

export function registerBlueprintTools(
  factory: ToolFactory,
  getBot: () => mineflayer.Bot,
  commands: CommandService,
  queue: ActionQueue,
  batchRoot: string
): void {
  factory.registerTool(
    'build-blueprint',
    'Build a JSON blueprint (blocks[] or palette+layers) via /setblock and /fill runs. Paths relative to batch-root.',
    {
      filePath: z.string().optional().describe('Path under batch-root'),
      blueprint: z.record(z.unknown()).optional().describe('Inline blueprint JSON object'),
      originX: z.coerce.number().optional(),
      originY: z.coerce.number().optional(),
      originZ: z.coerce.number().optional(),
      useCommands: z.boolean().optional().describe('Use /setblock (default true)'),
    },
    async ({ filePath, blueprint, originX, originY, originZ, useCommands = true }) => {
      const bot = getBot();
      // Single outer job; CommandService enqueues re-entrantly inside (see ActionQueue depth).
      return queue.enqueue('build-blueprint', async () => {
        let bp: Blueprint;
        if (blueprint) {
          bp = blueprint as Blueprint;
        } else if (filePath) {
          bp = loadBlueprintFile(filePath, batchRoot);
        } else {
          return factory.createErrorResponse('Provide filePath or blueprint');
        }

        const blocks = expandBlueprint(bp);
        if (blocks.length === 0) {
          return factory.createErrorResponse('Blueprint expanded to 0 blocks');
        }

        let ox: number;
        let oy: number;
        let oz: number;
        if (originX !== undefined && originY !== undefined && originZ !== undefined) {
          ({ x: ox, y: oy, z: oz } = coerceCoordinates(originX, originY, originZ));
        } else if (bp.origin) {
          ox = Math.floor(bp.origin.x);
          oy = Math.floor(bp.origin.y);
          oz = Math.floor(bp.origin.z);
        } else {
          const p = bot.entity.position.floored();
          ox = p.x + 2;
          oy = p.y;
          oz = p.z + 2;
        }

        if (!useCommands) {
          return factory.createErrorResponse('Non-command blueprint place not implemented; set useCommands=true');
        }

        let ok = 0;
        let fail = 0;
        const errors: string[] = [];

        // Prefer horizontal runs
        const runs = groupHorizontalRuns(blocks);
        for (const run of runs) {
          if (queue.isCancelled()) break;
          const x1 = ox + run.x1;
          const x2 = ox + run.x2;
          const y = oy + run.y;
          const z = oz + run.z;
          try {
            if (x1 === x2) {
              await commands.setblock(bot, x1, y, z, run.block);
            } else {
              await commands.fillRegion(
                bot,
                { x1, y1: y, z1: z, x2, y2: y, z2: z },
                run.block,
                ''
              );
            }
            ok += run.x2 - run.x1 + 1;
          } catch (err) {
            fail += 1;
            errors.push(err instanceof Error ? err.message : String(err));
            if (errors.length >= 10) break;
          }
        }

        // air voxels if any
        for (const b of blocks.filter((b) => b.block === 'air')) {
          try {
            await commands.setblock(bot, ox + b.dx, oy + b.dy, oz + b.dz, 'air');
            ok += 1;
          } catch {
            fail += 1;
          }
        }

        return factory.createResponse(
          `build-blueprint ${bp.name ?? filePath ?? 'inline'}: placed~${ok} failOps=${fail} origin=(${ox},${oy},${oz}) blocks=${blocks.length}` +
            (errors.length ? `\n${errors.slice(0, 5).join('\n')}` : '')
        );
      });
    }
  );
}
