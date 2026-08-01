import { z } from 'zod';
import type mineflayer from 'mineflayer';
import { ToolFactory } from '../tool-factory.js';
import type { CommandService } from '../capabilities/command.js';
import type { ActionQueue } from '../core/queue.js';
import { loadBatchFile, parseBatchText } from '../core/batch-parser.js';
import { checkCommand } from '../core/command-guard.js';
import { coerceCoordinates } from './coordinate-utils.js';
import {
  expandStructure,
  listStructureTemplates,
  type StructureTemplate,
} from '../core/build-templates.js';

export interface BuildToolsContext {
  commands: CommandService;
  queue: ActionQueue;
  batchRoot: string;
  guard: { whitelist: string[]; blacklist: string[] };
  actionDelayMs: number;
}

let lastBatchSummary = 'No batch run yet';

export function registerBuildTools(
  factory: ToolFactory,
  getBot: () => mineflayer.Bot,
  ctx: BuildToolsContext
): void {
  factory.registerTool(
    'build-box',
    'Build a box (solid / hollow / outline) using /fill. Fast creative builds.',
    {
      x1: z.coerce.number(),
      y1: z.coerce.number(),
      z1: z.coerce.number(),
      x2: z.coerce.number(),
      y2: z.coerce.number(),
      z2: z.coerce.number(),
      block: z.string().min(1).optional().describe('Block id (default stone)'),
      style: z
        .enum(['solid', 'hollow', 'outline'])
        .optional()
        .describe('solid=filled, hollow=shell with air inside, outline=edges only via outline mode'),
    },
    async ({ x1, y1, z1, x2, y2, z2, block, style }) => {
      const blockName = block || 'stone';
      const boxStyle = style || 'solid';
      ({ x: x1, y: y1, z: z1 } = coerceCoordinates(x1, y1, z1));
      ({ x: x2, y: y2, z: z2 } = coerceCoordinates(x2, y2, z2));
      const bot = getBot();
      const mode = boxStyle === 'solid' ? '' : boxStyle === 'hollow' ? 'hollow' : 'outline';
      const result = await ctx.commands.fillRegion(
        bot,
        { x1, y1, z1, x2, y2, z2 },
        blockName,
        mode
      );
      const text =
        `build-box(${boxStyle}) ${blockName}: chunks=${result.chunks} ok=${result.succeeded} fail=${result.failed}` +
        (result.errors.length ? `\n${result.errors.join('\n')}` : '');
      return factory.createResponse(text);
    }
  );

  factory.registerTool(
    'clear-region',
    'Clear a region to air using /fill (auto-split).',
    {
      x1: z.coerce.number(),
      y1: z.coerce.number(),
      z1: z.coerce.number(),
      x2: z.coerce.number(),
      y2: z.coerce.number(),
      z2: z.coerce.number(),
    },
    async ({ x1, y1, z1, x2, y2, z2 }) => {
      ({ x: x1, y: y1, z: z1 } = coerceCoordinates(x1, y1, z1));
      ({ x: x2, y: y2, z: z2 } = coerceCoordinates(x2, y2, z2));
      const bot = getBot();
      const result = await ctx.commands.fillRegion(bot, { x1, y1, z1, x2, y2, z2 }, 'air');
      return factory.createResponse(
        `clear-region: chunks=${result.chunks} ok=${result.succeeded} fail=${result.failed}` +
          (result.errors.length ? `\n${result.errors.join('\n')}` : '')
      );
    }
  );

  factory.registerTool(
    'run-command-batch',
    'Run many chat commands (array or batch file under batch-root). Compatible with build_runner /fill lists. Lines starting with # are comments.',
    {
      commands: z.array(z.string()).optional().describe('Inline command list'),
      filePath: z.string().optional().describe('Path relative to batch-root'),
      continueOnError: z.boolean().optional(),
      resetCancel: z.boolean().optional().describe('Clear cancel flag before run (default true)'),
    },
    async ({ commands, filePath, continueOnError = false, resetCancel = true }) => {
      if (resetCancel) ctx.queue.resetCancel();

      let list: string[] = [];
      if (commands && commands.length > 0) {
        list = commands;
      } else if (filePath) {
        list = loadBatchFile(filePath, ctx.batchRoot);
      } else {
        return factory.createErrorResponse('Provide commands[] or filePath');
      }

      // Also accept multi-line single strings
      list = list.flatMap((c) => (c.includes('\n') ? parseBatchText(c) : [c.trim()])).filter(Boolean);

      const bot = getBot();
      let succeeded = 0;
      let failed = 0;
      const errors: string[] = [];

      for (let i = 0; i < list.length; i++) {
        if (ctx.queue.isCancelled()) {
          errors.push(`Cancelled at ${i}/${list.length}`);
          break;
        }
        const raw = list[i];
        const check = checkCommand(raw, {
          whitelist: ctx.guard.whitelist,
          blacklist: ctx.guard.blacklist,
        });
        if (!check.allowed) {
          failed += 1;
          errors.push(`[${i + 1}] ${check.reason}: ${raw}`);
          if (!continueOnError) break;
          continue;
        }
        try {
          await ctx.commands.runCommand(bot, check.normalized);
          succeeded += 1;
        } catch (err) {
          failed += 1;
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`[${i + 1}] ${msg}`);
          if (!continueOnError) break;
        }
      }

      lastBatchSummary = `batch total=${list.length} ok=${succeeded} fail=${failed}`;
      return factory.createResponse(
        `${lastBatchSummary}` + (errors.length ? `\nErrors (first 20):\n${errors.slice(0, 20).join('\n')}` : '')
      );
    }
  );

  factory.registerTool(
    'build-status',
    'Get action queue and last batch status',
    {},
    async () => {
      const q = ctx.queue.getStatus();
      return factory.createResponse(
        [
          `queue: pending=${q.pending} running=${q.running} cancelled=${q.cancelled}`,
          `lastTask=${q.lastTaskName ?? 'none'}`,
          `lastError=${q.lastError ?? 'none'}`,
          `lastBatch=${lastBatchSummary}`,
        ].join('\n')
      );
    }
  );

  factory.registerTool(
    'queue-reset',
    'Force-reset the action queue (clear cancel flag, abandon stuck chain). Use if tools hang after cancel or nested deadlock.',
    {},
    async () => {
      ctx.queue.forceReset();
      const q = ctx.queue.getStatus();
      return factory.createResponse(
        `queue-reset done: pending=${q.pending} running=${q.running} cancelled=${q.cancelled}`
      );
    }
  );

  factory.registerTool(
    'list-structures',
    'List built-in structure templates for build-structure (tower, villa, castle, …)',
    {},
    async () => {
      return factory.createResponse(
        `structures: ${listStructureTemplates().join(', ')}`
      );
    }
  );

  factory.registerTool(
    'build-structure',
    'Build a powerful preset structure near origin (creative /fill). Templates: tower, villa, road, stairs, platform, pyramid, lighthouse, arena, fountain, wall, hut, castle, eiffel (1:1 H=330 base=125).',
    {
      template: z
        .string()
        .min(1)
        .describe(
          'tower|villa|road|stairs|platform|pyramid|lighthouse|arena|fountain|wall|hut|castle|eiffel'
        ),
      x: z.coerce.number().describe('Origin X (corner / center depending on template)'),
      y: z.coerce.number().describe('Origin Y (floor level)'),
      z: z.coerce.number().describe('Origin Z'),
      size: z.coerce.number().optional().describe('Footprint / base size'),
      height: z.coerce.number().optional().describe('Height / floors / road width'),
      length: z.coerce.number().optional().describe('Road or stairs length'),
      material: z.string().optional().describe('Primary block id'),
      accent: z.string().optional().describe('Secondary block id'),
      facing: z.coerce.number().optional().describe('0=+Z 1=-X 2=-Z 3=+X'),
      style: z
        .enum(['iron', 'copper', 'deepslate', 'gold'])
        .optional()
        .describe('Eiffel material preset'),
      quality: z
        .enum(['standard', 'dense', 'lower-hd'])
        .optional()
        .describe('Eiffel detail: dense=best half-scale; lower-hd=full 1:1 base focus'),
    },
    async ({
      template,
      x,
      y,
      z,
      size,
      height,
      length,
      material,
      accent,
      facing,
      style,
      quality,
    }) => {
      ({ x, y, z } = coerceCoordinates(x, y, z));
      const bot = getBot();
      let ops;
      try {
        ops = expandStructure({
          template: template as StructureTemplate,
          originX: x,
          originY: y,
          originZ: z,
          size,
          height,
          length,
          material,
          accent,
          facing,
          style,
          quality,
        });
      } catch (err) {
        return factory.createErrorResponse(
          err instanceof Error ? err.message : String(err)
        );
      }

      let ok = 0;
      let fail = 0;
      const errors: string[] = [];
      for (let i = 0; i < ops.length; i++) {
        if (ctx.queue.isCancelled()) {
          errors.push(`cancelled at ${i}/${ops.length}`);
          break;
        }
        const op = ops[i];
        try {
          if (op.kind === 'fill') {
            await ctx.commands.fillRegion(
              bot,
              { x1: op.x1, y1: op.y1, z1: op.z1, x2: op.x2, y2: op.y2, z2: op.z2 },
              op.block,
              op.mode || ''
            );
          } else {
            await ctx.commands.setblock(bot, op.x, op.y, op.z, op.block);
          }
          ok += 1;
        } catch (err) {
          fail += 1;
          errors.push(
            `op${i + 1}: ${err instanceof Error ? err.message : String(err)}`
          );
          if (fail > 8) break;
        }
      }
      lastBatchSummary = `structure ${template} ops=${ops.length} ok=${ok} fail=${fail}`;
      return factory.createResponse(
        `${lastBatchSummary} origin=(${x},${y},${z})` +
          (errors.length ? `\n${errors.slice(0, 12).join('\n')}` : '')
      );
    }
  );
}
