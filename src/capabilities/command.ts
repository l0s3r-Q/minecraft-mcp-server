import type mineflayer from 'mineflayer';
import { checkCommand, type CommandGuardOptions } from '../core/command-guard.js';
import {
  formatFillCommand,
  splitFillVolume,
  type BlockVolume,
} from '../core/fill-split.js';
import type { ActionQueue } from '../core/queue.js';

export interface CommandServiceOptions {
  queue: ActionQueue;
  guard: CommandGuardOptions;
  actionDelayMs: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CommandService {
  constructor(private options: CommandServiceOptions) {}

  async runCommand(bot: mineflayer.Bot, raw: string): Promise<string> {
    const check = checkCommand(raw, this.options.guard);
    if (!check.allowed) {
      throw new Error(check.reason || 'Command not allowed');
    }

    return this.options.queue.enqueue(`cmd:${check.commandName}`, async () => {
      if (this.options.queue.isCancelled()) {
        throw new Error('Queue cancelled');
      }
      bot.chat(check.normalized);
      if (this.options.actionDelayMs > 0) {
        await sleep(this.options.actionDelayMs);
      }
      return `Executed: ${check.normalized}`;
    });
  }

  async fillRegion(
    bot: mineflayer.Bot,
    region: BlockVolume,
    block: string,
    mode = '',
    continueOnError = false
  ): Promise<{ chunks: number; succeeded: number; failed: number; errors: string[] }> {
    const chunks = splitFillVolume(region);
    let succeeded = 0;
    let failed = 0;
    const errors: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      if (this.options.queue.isCancelled()) {
        errors.push('Cancelled');
        break;
      }
      const chunk = chunks[i];
      const cmd = formatFillCommand(chunk, block, mode);
      try {
        await this.runCommand(bot, cmd);
        succeeded += 1;
      } catch (err) {
        failed += 1;
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`chunk ${i + 1}/${chunks.length}: ${msg}`);
        if (!continueOnError) break;
      }
    }

    return { chunks: chunks.length, succeeded, failed, errors };
  }

  async setblock(bot: mineflayer.Bot, x: number, y: number, z: number, block: string, mode = ''): Promise<string> {
    const base = `/setblock ${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)} ${block}`;
    const cmd = mode.trim() ? `${base} ${mode.trim()}` : base;
    return this.runCommand(bot, cmd);
  }

  async clone(
    bot: mineflayer.Bot,
    region: BlockVolume,
    destX: number,
    destY: number,
    destZ: number,
    maskMode = ''
  ): Promise<string> {
    const x1 = Math.min(region.x1, region.x2);
    const y1 = Math.min(region.y1, region.y2);
    const z1 = Math.min(region.z1, region.z2);
    const x2 = Math.max(region.x1, region.x2);
    const y2 = Math.max(region.y1, region.y2);
    const z2 = Math.max(region.z1, region.z2);
    const base = `/clone ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${Math.floor(destX)} ${Math.floor(destY)} ${Math.floor(destZ)}`;
    const cmd = maskMode.trim() ? `${base} ${maskMode.trim()}` : base;
    return this.runCommand(bot, cmd);
  }
}
