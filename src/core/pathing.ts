import type mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';

const { goals, Movements } = pathfinderPkg;

/** Creative fly helper — used when ground pathfinding cannot climb tall cliffs. */
export async function flyToCreative(
  bot: mineflayer.Bot,
  x: number,
  y: number,
  z: number,
  timeoutMs = 15_000
): Promise<{ ok: boolean; message: string }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const creative = (bot as any).creative;
  if (!creative || typeof creative.flyTo !== 'function') {
    return { ok: false, message: 'creative flight unavailable' };
  }
  // Already close enough — assert flight and succeed
  try {
    const p = bot.entity?.position;
    if (p && Math.hypot(p.x - x, p.y - y, p.z - z) < 1.5) {
      try {
        creative.startFlying?.();
      } catch {
        /* ignore */
      }
      return { ok: true, message: `already at (${x.toFixed(0)},${y.toFixed(0)},${z.toFixed(0)})` };
    }
  } catch {
    /* ignore */
  }
  try {
    bot.pathfinder?.stop?.();
  } catch {
    /* ignore */
  }
  try {
    creative.startFlying?.();
  } catch {
    /* ignore */
  }
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    const dest = new Vec3(x, y, z);
    const flyPromise = creative.flyTo(dest) as Promise<unknown>;
    await Promise.race([
      flyPromise,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          reject(new Error(`fly timeout ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
    // Always re-assert flight after flyTo — mineflayer often clears flying state
    // and freefalls when landing mid-air or on thin platforms.
    try {
      creative.startFlying?.();
    } catch {
      /* ignore */
    }
    try {
      const under = bot.blockAt?.(bot.entity.position.offset(0, -1, 0));
      if (under && under.name !== 'air' && under.boundingBox === 'block') {
        // solid underfoot: optional rest, but keep flight available next tick
        creative.startFlying?.();
      }
    } catch {
      /* ignore */
    }
    return { ok: true, message: `flew to (${x.toFixed(0)},${y.toFixed(0)},${z.toFixed(0)})` };
  } catch (err) {
    if (timedOut) {
      return { ok: false, message: `fly timeout ${timeoutMs}ms` };
    }
    return {
      ok: false,
      message: `fly failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function isCreative(bot: mineflayer.Bot): boolean {
  return (bot.game?.gameMode ?? '') === 'creative';
}

/** Last-resort LAN creative warp (requires cheats). */
export async function creativeWarp(
  bot: mineflayer.Bot,
  x: number,
  y: number,
  z: number
): Promise<{ ok: boolean; message: string }> {
  if (!isCreative(bot)) return { ok: false, message: 'not creative' };
  try {
    bot.pathfinder?.stop?.();
  } catch {
    /* ignore */
  }
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  const tz = Math.floor(z);
  try {
    bot.chat(`/tp ${bot.username} ${tx} ${ty} ${tz}`);
    await sleep(350);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (bot as any).creative?.startFlying?.();
    const p = bot.entity?.position;
    if (p && Math.hypot(p.x - x, p.y - y, p.z - z) < 4) {
      return { ok: true, message: `warped to (${tx},${ty},${tz})` };
    }
    return { ok: true, message: `tp sent (${tx},${ty},${tz})` };
  } catch (err) {
    return {
      ok: false,
      message: `tp failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Configure pathfinder Movements for near-human navigation.
 * Fields vary slightly across mineflayer-pathfinder versions — use soft assignment.
 */
export function applyHumanMovements(bot: mineflayer.Bot): void {
  try {
    const mcData = minecraftData(bot.version);
    const m = new Movements(bot, mcData) as unknown as Record<string, unknown>;
    m.canDig = true;
    m.allowSprinting = true;
    m.allow1by1towers = true;
    m.canOpenDoors = true;
    bot.pathfinder.setMovements(m as never);
  } catch {
    /* ignore — bot may still path with defaults */
  }
}

export async function recoverStuck(bot: mineflayer.Bot): Promise<string> {
  const notes: string[] = [];
  try {
    bot.pathfinder?.stop?.();
  } catch {
    /* ignore */
  }
  if (!bot.entity) return 'no entity';

  // Freefall / void: creative restart flight or emergency warp up
  try {
    const v = bot.entity.velocity;
    const falling = Boolean(v && v.y < -0.4);
    const airborne =
      !bot.entity.onGround &&
      (() => {
        try {
          const under = bot.blockAt?.(bot.entity.position.offset(0, -1, 0));
          return !under || under.name === 'air' || under.boundingBox !== 'block';
        } catch {
          return true;
        }
      })();
    if ((falling || airborne) && isCreative(bot)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const creative = (bot as any).creative;
      try {
        creative?.startFlying?.();
        notes.push('restart flight');
      } catch {
        /* ignore */
      }
      if (falling && bot.entity.position.y < -40) {
        const p = bot.entity.position;
        const wr = await creativeWarp(bot, p.x, Math.max(p.y + 20, 64), p.z);
        if (wr.ok) notes.push('void warp up');
      }
    }
  } catch {
    /* ignore */
  }

  // If feet are inside a solid block, jump / step out
  try {
    const feet = bot.blockAt?.(bot.entity.position);
    const head = bot.blockAt?.(bot.entity.position.offset(0, 1, 0));
    if (
      (feet && feet.name !== 'air' && feet.boundingBox === 'block') ||
      (head && head.name !== 'air' && head.boundingBox === 'block')
    ) {
      try {
        bot.setControlState('jump', true);
        bot.setControlState('forward', true);
      } catch {
        /* ignore */
      }
      await sleep(400);
      try {
        bot.setControlState('jump', false);
        bot.setControlState('forward', false);
      } catch {
        /* ignore */
      }
      notes.push('escaped solid');
    }
  } catch {
    /* ignore */
  }

  // Horizontal collision / zero velocity
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ent = bot.entity as any;
    const v = bot.entity?.velocity;
    if (
      (v && Math.hypot(v.x, v.z) < 0.02) ||
      Boolean(ent?.isCollidedHorizontally)
    ) {
      try {
        bot.setControlState('jump', true);
        bot.setControlState('back', true);
      } catch {
        /* ignore */
      }
      await sleep(250);
      try {
        bot.setControlState('back', false);
        bot.setControlState('left', true);
      } catch {
        /* ignore */
      }
      await sleep(200);
      try {
        bot.setControlState('left', false);
        bot.setControlState('jump', false);
      } catch {
        /* ignore */
      }
      notes.push('unstuck wiggle');
    }
  } catch {
    /* ignore */
  }

  return notes.length ? notes.join('; ') : 'ok';
}

export async function gotoNear(
  bot: mineflayer.Bot,
  x: number,
  y: number,
  z: number,
  range = 2,
  opts?: { timeoutMs?: number; retries?: number; recover?: boolean; allowFly?: boolean }
): Promise<{ ok: boolean; message: string }> {
  // timeoutMs undefined → wait forever (legacy tool contract)
  const timeoutMs = opts?.timeoutMs;
  const retries = opts?.retries ?? 0;
  const doRecover = opts?.recover !== false;
  const allowFly = opts?.allowFly !== false;
  applyHumanMovements(bot);

  // Creative + large vertical gap: fly first, warp if still hopeless
  try {
    const pos = bot.entity?.position;
    if (pos && allowFly && isCreative(bot)) {
      const dy = Math.abs(pos.y - y);
      const horiz = Math.hypot(pos.x - x, pos.z - z);
      if (dy >= 3 || (dy >= 2 && horiz > 4)) {
        const fr = await flyToCreative(bot, x, y, z, Math.min(timeoutMs ?? 15_000, 18_000));
        if (fr.ok) return fr;
        if (dy >= 5) {
          const wr = await creativeWarp(bot, x, y, z);
          if (wr.ok) return wr;
        }
      }
    }
  } catch {
    /* ignore pre-fly */
  }

  let lastErr = 'unknown';
  let rangeUse = range;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const goal = new goals.GoalNear(x, y, z, rangeUse);
    const gotoPromise = bot.pathfinder.goto(goal);
    try {
      if (timeoutMs !== undefined && timeoutMs > 0) {
        await Promise.race([
          gotoPromise,
          new Promise<never>((_, reject) => {
            timeoutId = setTimeout(() => {
              timedOut = true;
              reject(new Error(`Move timed out after ${timeoutMs}ms`));
            }, timeoutMs);
          }),
        ]);
      } else {
        await gotoPromise;
      }
      return { ok: true, message: `arrived near (${x},${y},${z}) r=${rangeUse}` };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      if (timedOut) {
        try {
          bot.pathfinder.stop();
        } catch {
          /* ignore */
        }
        gotoPromise.catch(() => {});
        // Ensure stop was called for timeout contract
        if (attempt >= retries) {
          // Creative fallback on final timeout: fly then warp
          if (allowFly && isCreative(bot)) {
            const fr = await flyToCreative(bot, x, y, z, 12_000);
            if (fr.ok) return fr;
            const wr = await creativeWarp(bot, x, y, z);
            if (wr.ok) return wr;
          }
          return { ok: false, message: `Move timed out after ${timeoutMs}ms` };
        }
      }
      // Only recover between retries (not after final attempt) to keep timeouts snappy
      if (doRecover && attempt < retries) {
        await recoverStuck(bot);
        rangeUse = Math.min(8, rangeUse + 1);
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      try {
        bot.setControlState?.('sprint', false);
        bot.setControlState?.('jump', false);
      } catch {
        /* ignore */
      }
    }
  }

  // Final creative fly / warp salvage after path exhausted
  if (allowFly && isCreative(bot)) {
    const fr = await flyToCreative(bot, x, y, z, 12_000);
    if (fr.ok) return fr;
    const wr = await creativeWarp(bot, x, y, z);
    if (wr.ok) return wr;
    lastErr = `${lastErr}; ${fr.message}; ${wr.message}`;
  }
  return { ok: false, message: lastErr };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
