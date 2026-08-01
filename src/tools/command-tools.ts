import { z } from 'zod';
import type mineflayer from 'mineflayer';
import { ToolFactory } from '../tool-factory.js';
import type { CommandService } from '../capabilities/command.js';
import { coerceCoordinates } from './coordinate-utils.js';

export function registerCommandTools(
  factory: ToolFactory,
  getBot: () => mineflayer.Bot,
  commands: CommandService
): void {
  factory.registerTool(
    'run-chat-command',
    'Run a single Minecraft chat command (auto /). Whitelisted for safety. Prefer fill-region for large builds.',
    {
      command: z.string().min(1).describe('Command with or without leading /'),
    },
    async ({ command }) => {
      const bot = getBot();
      const result = await commands.runCommand(bot, command);
      return factory.createResponse(result);
    }
  );

  factory.registerTool(
    'fill-region',
    'Fill a region with a block using /fill. Automatically splits volumes over 32768 blocks. Requires cheats/creative commands.',
    {
      x1: z.coerce.number(),
      y1: z.coerce.number(),
      z1: z.coerce.number(),
      x2: z.coerce.number(),
      y2: z.coerce.number(),
      z2: z.coerce.number(),
      block: z.string().min(1).describe('Block id, e.g. stone, white_concrete'),
      mode: z
        .string()
        .optional()
        .describe('Optional fill mode: replace, hollow, outline, keep, destroy, or "replace oldblock"'),
      continueOnError: z.boolean().optional().describe('Continue remaining chunks after a failure'),
    },
    async ({ x1, y1, z1, x2, y2, z2, block, mode = '', continueOnError = false }) => {
      ({ x: x1, y: y1, z: z1 } = coerceCoordinates(x1, y1, z1));
      ({ x: x2, y: y2, z: z2 } = coerceCoordinates(x2, y2, z2));
      const bot = getBot();
      const result = await commands.fillRegion(
        bot,
        { x1, y1, z1, x2, y2, z2 },
        block,
        mode,
        continueOnError
      );
      return factory.createResponse(
        `fill-region done: chunks=${result.chunks} ok=${result.succeeded} fail=${result.failed}` +
          (result.errors.length ? `\nErrors:\n${result.errors.join('\n')}` : '')
      );
    }
  );

  factory.registerTool(
    'setblock-at',
    'Place a block via /setblock (does not require inventory). Prefer for creative command builds.',
    {
      x: z.coerce.number(),
      y: z.coerce.number(),
      z: z.coerce.number(),
      block: z.string().min(1),
      mode: z.string().optional().describe('replace | keep | destroy'),
    },
    async ({ x, y, z, block, mode = '' }) => {
      ({ x, y, z } = coerceCoordinates(x, y, z));
      const bot = getBot();
      const result = await commands.setblock(bot, x, y, z, block, mode);
      return factory.createResponse(result);
    }
  );

  factory.registerTool(
    'clone-region',
    'Clone a region to a destination via /clone.',
    {
      x1: z.coerce.number(),
      y1: z.coerce.number(),
      z1: z.coerce.number(),
      x2: z.coerce.number(),
      y2: z.coerce.number(),
      z2: z.coerce.number(),
      destX: z.coerce.number(),
      destY: z.coerce.number(),
      destZ: z.coerce.number(),
      maskMode: z.string().optional().describe('e.g. replace, masked, filtered ...'),
    },
    async ({ x1, y1, z1, x2, y2, z2, destX, destY, destZ, maskMode = '' }) => {
      ({ x: x1, y: y1, z: z1 } = coerceCoordinates(x1, y1, z1));
      ({ x: x2, y: y2, z: z2 } = coerceCoordinates(x2, y2, z2));
      ({ x: destX, y: destY, z: destZ } = coerceCoordinates(destX, destY, destZ));
      const bot = getBot();
      const result = await commands.clone(
        bot,
        { x1, y1, z1, x2, y2, z2 },
        destX,
        destY,
        destZ,
        maskMode
      );
      return factory.createResponse(result);
    }
  );
}
