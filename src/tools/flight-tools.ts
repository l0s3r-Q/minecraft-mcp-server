import { z } from 'zod';
import mineflayer from 'mineflayer';
import { ToolFactory } from '../tool-factory.js';
import { coerceCoordinates } from './coordinate-utils.js';
import { flyToCreative } from '../core/pathing.js';

function keepFlyingIfAirborne(bot: mineflayer.Bot): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const creative = (bot as any).creative;
  if (!creative?.startFlying) return;
  try {
    const under = bot.blockAt?.(bot.entity.position.offset(0, -1, 0));
    if (!under || under.name === 'air' || under.boundingBox !== 'block') {
      creative.startFlying();
      return;
    }
    creative.stopFlying?.();
  } catch {
    try {
      creative.startFlying?.();
    } catch {
      /* ignore */
    }
  }
}

export function registerFlightTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  factory.registerTool(
    'fly-to',
    'Make the bot fly to a specific position',
    {
      x: z.coerce.number().describe('X coordinate'),
      y: z.coerce.number().describe('Y coordinate'),
      z: z.coerce.number().describe('Z coordinate'),
    },
    async ({ x, y, z }) => {
      ({ x, y, z } = coerceCoordinates(x, y, z));

      const bot = getBot();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (!(bot as any).creative?.flyTo) {
        return factory.createResponse('Creative mode is not available. Cannot fly.');
      }

      const r = await flyToCreative(bot, x, y, z, 20_000);
      keepFlyingIfAirborne(bot);
      if (!r.ok) {
        const p = bot.entity?.position;
        return factory.createErrorResponse(
          `${r.message}. Current: (${p ? `${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)}` : '?'})`
        );
      }
      const p = bot.entity?.position;
      return factory.createResponse(
        `Successfully flew to position (${x}, ${y}, ${z}). Now≈(${p ? `${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}` : '?'})`
      );
    }
  );
}
