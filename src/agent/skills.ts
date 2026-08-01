import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { loadBatchFile } from '../core/batch-parser.js';
import {
  expandBlueprint,
  groupHorizontalRuns,
  loadBlueprintFile,
} from '../core/blueprint.js';
import {
  countItem,
  equipBestToolFor,
  resolveGatherBlocks,
  tryCraft,
} from '../core/inventory-util.js';
import {
  depositAllExcept,
  depositToChest,
  sleepNearby,
  withdrawFromChest,
} from '../core/world-interact.js';
import {
  countHostiles,
  findPlayerEntity,
  isNightTime,
  listHostiles,
  listItemDrops,
} from '../core/entities.js';
import { gotoNear, recoverStuck } from '../core/pathing.js';
import {
  expandStructure,
  type StructureTemplate,
} from '../core/build-templates.js';
import type { Skill, SkillContext, SkillResult } from './types.js';

async function eatIfNeeded(ctx: SkillContext, force = false): Promise<string> {
  const bot = ctx.bot;
  if (!force && bot.food >= 14) return 'food ok';

  const candidates = bot.inventory.items().filter((i) => {
    try {
      return Boolean(bot.registry.foodsByName?.[i.name]);
    } catch {
      return [
        'bread',
        'apple',
        'cooked_beef',
        'cooked_porkchop',
        'cooked_chicken',
        'carrot',
        'baked_potato',
        'cookie',
        'melon_slice',
        'dried_kelp',
      ].includes(i.name);
    }
  });

  if (candidates.length === 0) return 'no food';
  await bot.equip(candidates[0], 'hand');
  await bot.consume();
  return `ate ${candidates[0].name}`;
}

async function avoidHazardBlocks(ctx: SkillContext): Promise<string> {
  const bot = ctx.bot;
  const pos = bot.entity.position.floored();
  const notes: string[] = [];

  // Water / drowning: swim up
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ent = bot.entity as any;
    const inWater = Boolean(ent.isInWater) || bot.blockAt(bot.entity.position)?.name === 'water';
    if (inWater || (bot.oxygenLevel !== undefined && bot.oxygenLevel < 10)) {
      bot.setControlState('jump', true);
      bot.setControlState('sprint', true);
      await new Promise((r) => setTimeout(r, 800));
      bot.setControlState('jump', false);
      bot.setControlState('sprint', false);
      notes.push('swam up');
    }
  } catch {
    /* ignore */
  }

  const hazard = new Set([
    'lava',
    'flowing_lava',
    'fire',
    'soul_fire',
    'cactus',
    'sweet_berry_bush',
    'magma_block',
    'campfire',
    'soul_campfire',
  ]);
  const check = (dx: number, dy: number, dz: number) => {
    const b = bot.blockAt(pos.offset(dx, dy, dz));
    return b && hazard.has(b.name) ? b.name : null;
  };
  const hit =
    check(0, 0, 0) ||
    check(0, -1, 0) ||
    check(1, 0, 0) ||
    check(-1, 0, 0) ||
    check(0, 0, 1) ||
    check(0, 0, -1);
  if (hit) {
    const dirs = [
      [3, 0, 0],
      [-3, 0, 0],
      [0, 0, 3],
      [0, 0, -3],
      [2, 0, 2],
      [-2, 0, -2],
      [0, 3, 0],
    ];
    for (const [dx, dy, dz] of dirs) {
      const under = bot.blockAt(pos.offset(dx, -1 + dy, dz));
      const feet = bot.blockAt(pos.offset(dx, dy, dz));
      if (dy === 0 && (!under || hazard.has(under.name))) continue;
      if (feet && feet.name !== 'air' && feet.boundingBox === 'block') continue;
      const r = await gotoNear(bot, pos.x + dx, pos.y + dy, pos.z + dz, 1, {
        timeoutMs: 5_000,
        retries: 0,
      });
      if (r.ok) {
        notes.push(`fled ${hit}`);
        break;
      }
    }
    if (!notes.some((n) => n.startsWith('fled'))) notes.push(`hazard ${hit} nearby`);
  }

  // Stuck recovery via shared pathing helper
  try {
    const rec = await recoverStuck(bot);
    if (rec !== 'ok' && rec !== 'no entity') notes.push(rec);
  } catch {
    /* ignore */
  }

  return notes.length ? notes.join('; ') : 'terrain ok';
}

export const keepAliveSkill: Skill = {
  id: 'keep-alive',
  description: 'Eat food, avoid hazards, fight or flee hostiles, sleep at night if bed nearby',
  async run(ctx): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const notes: string[] = [];
    try {
      const rec = await recoverStuck(ctx.bot);
      if (rec && rec !== 'ok' && rec !== 'no entity') notes.push(rec);
    } catch {
      /* ignore */
    }
    notes.push(await eatIfNeeded(ctx));
    notes.push(await avoidHazardBlocks(ctx));

    // Creative freefall: climb back if velocity is downward hard
    try {
      const gm = ctx.bot.game?.gameMode ?? '';
      const v = ctx.bot.entity?.velocity;
      if (gm === 'creative' && v && v.y < -0.35) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (ctx.bot as any).creative?.startFlying?.();
        const p = ctx.bot.entity.position;
        await gotoNear(ctx.bot, p.x, p.y + 8, p.z, 1, {
          timeoutMs: 6_000,
          retries: 0,
          allowFly: true,
        });
        notes.push('arrest freefall');
      }
    } catch {
      /* ignore */
    }

    const hostiles = listHostiles(ctx.bot, 14);
    if (hostiles.length > 0) {
      const h = hostiles[0];
      if (h.name === 'creeper' || ctx.bot.health <= 8) {
        const pos = ctx.bot.entity.position;
        const dx = pos.x - h.position.x;
        const dz = pos.z - h.position.z;
        const len = Math.hypot(dx, dz) || 1;
        const fr = await gotoNear(
          ctx.bot,
          pos.x + (dx / len) * 12,
          pos.y,
          pos.z + (dz / len) * 12,
          2,
          { timeoutMs: 6_000, retries: 1 }
        );
        notes.push(fr.ok ? `fled from ${h.name}` : 'flee path failed');
      } else {
        try {
          const weapon =
            ctx.bot.inventory.items().find((i) => i.name.includes('sword')) ||
            ctx.bot.inventory.items().find((i) => i.name.includes('axe'));
          if (weapon) await ctx.bot.equip(weapon, 'hand');
          const dist = h.position.distanceTo(ctx.bot.entity.position);
          if (dist > 3) {
            await gotoNear(ctx.bot, h.position.x, h.position.y, h.position.z, 2, {
              timeoutMs: 4_000,
              retries: 0,
            });
          }
          await ctx.bot.lookAt(h.position.offset(0, h.height * 0.8, 0));
          await ctx.bot.attack(h);
          notes.push(`struck ${h.name}`);
        } catch {
          notes.push('attack failed');
        }
      }
    }

    // Night: try bed once per keep-alive if not creative
    const gm = ctx.bot.game?.gameMode ?? '';
    if (isNightTime(ctx.bot) && gm !== 'creative' && !ctx.facts.sleptThisNight) {
      try {
        const msg = await sleepNearby(ctx.bot, 16);
        notes.push(msg);
        ctx.facts.sleptThisNight = true;
      } catch (err) {
        notes.push(`sleep skip: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!isNightTime(ctx.bot)) {
      ctx.facts.sleptThisNight = false;
    }

    return {
      status: 'success',
      message: notes.join('; '),
      facts: { hostilesNearby: countHostiles(ctx.bot), night: isNightTime(ctx.bot) },
    };
  },
};

export const followPlayerSkill: Skill = {
  id: 'follow-player',
  description: 'Follow nearest (or named) player for a duration',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const username = params.username ? String(params.username) : undefined;
    const durationMs = Math.min(300_000, Math.max(3_000, Number(params.durationMs || 20_000)));
    const range = Math.min(8, Math.max(1, Number(params.range || 3)));
    const end = Date.now() + durationMs;
    let steps = 0;
    let last = username || 'player';

    while (Date.now() < end && !ctx.isCancelled()) {
      // interrupt if very low health
      if (ctx.bot.health <= 6) {
        try {
          ctx.bot.setControlState('sprint', false);
        } catch {
          /* ignore */
        }
        return {
          status: 'partial',
          message: `follow paused low hp; followed ${last} steps=${steps}`,
          enqueueFront: [{ skillId: 'keep-alive', params: {} }],
        };
      }
      if (countHostiles(ctx.bot, 8) > 0 && ctx.bot.health < 14) {
        try {
          ctx.bot.setControlState('sprint', false);
        } catch {
          /* ignore */
        }
        return {
          status: 'partial',
          message: `follow interrupted by hostiles; steps=${steps}`,
          enqueueFront: [
            { skillId: 'fight-hostile', params: { radius: 12, timeoutMs: 8000 } },
            { skillId: 'follow-player', params: { username, durationMs: end - Date.now(), range } },
          ],
        };
      }

      const p = findPlayerEntity(ctx.bot, username, 80);
      if (!p) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      last = p.username || p.name || last;
      const dist = p.position.distanceTo(ctx.bot.entity.position);
      try {
        ctx.bot.setControlState('sprint', dist > range + 3);
      } catch {
        /* ignore */
      }
      if (dist > range + 0.8) {
        const gr = await gotoNear(
          ctx.bot,
          p.position.x,
          p.position.y,
          p.position.z,
          range,
          { timeoutMs: 8_000, retries: 1 }
        );
        if (gr.ok) {
          steps += 1;
        } else {
          await recoverStuck(ctx.bot);
          await new Promise((r) => setTimeout(r, 250));
        }
      } else {
        try {
          await ctx.bot.lookAt(p.position.offset(0, p.height, 0));
        } catch {
          /* ignore */
        }
        await new Promise((r) => setTimeout(r, 350));
      }
    }

    try {
      ctx.bot.setControlState('sprint', false);
      ctx.bot.setControlState('jump', false);
    } catch {
      /* ignore */
    }

    return {
      status: 'success',
      message: `followed ${last} ~${durationMs}ms steps=${steps}`,
      facts: { lastFollowTarget: last },
    };
  },
};

export const goToPlayerSkill: Skill = {
  id: 'go-to-player',
  description: 'Pathfind once to a player',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const username = params.username ? String(params.username) : undefined;
    const range = Number(params.range || 2);
    const p = findPlayerEntity(ctx.bot, username, Number(params.maxDistance || 64));
    if (!p) return { status: 'failed', message: 'no player found' };
    const r = await gotoNear(
      ctx.bot,
      p.position.x,
      p.position.y,
      p.position.z,
      range,
      { timeoutMs: 18_000, retries: 2, recover: true }
    );
    if (!r.ok) {
      return { status: 'failed', message: `go-to-player: ${r.message}` };
    }
    return {
      status: 'success',
      message: `at ${p.username || p.name} dist=${p.position.distanceTo(ctx.bot.entity.position).toFixed(1)}`,
    };
  },
};

export const fightHostileSkill: Skill = {
  id: 'fight-hostile',
  description: 'Engage nearby hostile mobs',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const radius = Number(params.radius || 14);
    const timeoutMs = Number(params.timeoutMs || 15_000);
    const end = Date.now() + timeoutMs;
    let hits = 0;

    while (Date.now() < end && !ctx.isCancelled()) {
      const hostiles = listHostiles(ctx.bot, radius);
      if (hostiles.length === 0) break;
      const h = hostiles[0];
      if (h.name === 'creeper' || ctx.bot.health <= 6) {
        const pos = ctx.bot.entity.position;
        const dx = pos.x - h.position.x;
        const dz = pos.z - h.position.z;
        const len = Math.hypot(dx, dz) || 1;
        await gotoNear(
          ctx.bot,
          pos.x + (dx / len) * 14,
          pos.y,
          pos.z + (dz / len) * 14,
          2,
          { timeoutMs: 6_000, retries: 1, recover: true }
        );
        continue;
      }
      try {
        const weapon = ctx.bot.inventory
          .items()
          .find((i) => i.name.includes('sword') || i.name.includes('axe'));
        if (weapon) await ctx.bot.equip(weapon, 'hand');
        // Close distance then strike (human kite: not always standing still)
        const dist = h.position.distanceTo(ctx.bot.entity.position);
        if (dist > 3.2) {
          await gotoNear(ctx.bot, h.position.x, h.position.y, h.position.z, 2, {
            timeoutMs: 4_000,
            retries: 0,
            recover: false,
          });
        }
        await ctx.bot.lookAt(h.position.offset(0, h.height * 0.8, 0));
        await ctx.bot.attack(h);
        hits += 1;
        // Step back slightly after hit
        if (hits % 2 === 0) {
          try {
            ctx.bot.setControlState('back', true);
            await new Promise((r) => setTimeout(r, 180));
            ctx.bot.setControlState('back', false);
          } catch {
            /* ignore */
          }
        }
      } catch {
        await recoverStuck(ctx.bot);
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    const left = countHostiles(ctx.bot, radius);
    return {
      status: left === 0 || hits > 0 ? 'success' : 'failed',
      message: `fight hits=${hits} remaining=${left}`,
      facts: { hostilesNearby: left },
    };
  },
};

export const placeLightsSkill: Skill = {
  id: 'place-lights',
  description: 'Place torches/glowstone nearby via /setblock (creative) for area light',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const count = Math.min(12, Math.max(1, Number(params.count || 4)));
    const block = String(params.block || 'torch');
    // Prefer lighting around nearest player if present
    const p = findPlayerEntity(ctx.bot, undefined, 48);
    if (p) {
      const dist = p.position.distanceTo(ctx.bot.entity.position);
      if (dist > 6) {
        await gotoNear(ctx.bot, p.position.x, p.position.y, p.position.z, 3, {
          timeoutMs: 12_000,
          retries: 1,
        });
      }
    }
    const base = (p?.position ?? ctx.bot.entity.position).floored();
    let ok = 0;
    const offsets = [
      [2, 0, 0],
      [-2, 0, 0],
      [0, 0, 2],
      [0, 0, -2],
      [3, 0, 3],
      [-3, 0, -3],
      [3, 0, -3],
      [-3, 0, 3],
    ];
    for (let i = 0; i < count && i < offsets.length; i++) {
      if (ctx.isCancelled()) break;
      const [dx, , dz] = offsets[i];
      try {
        // Prefer torch on top of solid block
        const support = ctx.bot.blockAt(base.offset(dx, -1, dz));
        let y = base.y;
        if (support && support.name !== 'air' && support.boundingBox === 'block') {
          y = support.position.y + 1;
        }
        await ctx.commands.setblock(ctx.bot, base.x + dx, y, base.z + dz, block);
        ok += 1;
      } catch {
        /* skip */
      }
    }
    return {
      status: ok > 0 ? 'success' : 'failed',
      message: `placed ${ok}/${count} ${block}`,
    };
  },
};

export const treeChopSkill: Skill = {
  id: 'chop-trees',
  description: 'Find and chop nearby trees (logs), leave saplings if possible',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const count = Math.min(32, Math.max(1, Number(params.count || 12)));
    // Creative: give logs instead of wandering for trees
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      try {
        await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} oak_log ${count}`);
        await new Promise((r) => setTimeout(r, 200));
        return {
          status: 'success',
          message: `creative give oak_log x${count}`,
          facts: { choppedTrees: true, collected: count },
        };
      } catch {
        /* fall through */
      }
    }
    // Reuse gather for logs
    const r = await gatherSkill.run(ctx, { blockType: 'oak_log', count, maxDistance: 48 });
    if (r.status === 'success' || r.status === 'partial') {
      // Optional: plant saplings back
      const sapling = ctx.bot.inventory.items().find((i) => i.name.includes('sapling'));
      if (sapling) {
        try {
          await ctx.bot.equip(sapling, 'hand');
        } catch {
          /* ignore */
        }
      }
    }
    return {
      ...r,
      message: `chop-trees: ${r.message}`,
      facts: { ...(r.facts || {}), choppedTrees: true },
    };
  },
};

export const watchPlayerSkill: Skill = {
  id: 'watch-player',
  description: 'Stand near player and look at them for a duration (bodyguard idle stance)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const durationMs = Math.min(120_000, Math.max(2_000, Number(params.durationMs || 15_000)));
    const username = params.username ? String(params.username) : undefined;
    const end = Date.now() + durationMs;
    let ticks = 0;
    while (Date.now() < end && !ctx.isCancelled()) {
      if (countHostiles(ctx.bot, 10) > 0) {
        return {
          status: 'partial',
          message: `watch interrupted by hostiles after ${ticks}`,
          enqueueFront: [
            { skillId: 'fight-hostile', params: { radius: 12, timeoutMs: 8000 } },
            { skillId: 'watch-player', params: { username, durationMs: end - Date.now() } },
          ],
        };
      }
      const p = findPlayerEntity(ctx.bot, username, 48);
      if (p) {
        try {
          const dist = p.position.distanceTo(ctx.bot.entity.position);
          if (dist > 5) {
            await gotoNear(ctx.bot, p.position.x, p.position.y, p.position.z, 3, {
              timeoutMs: 6_000,
              retries: 1,
            });
          }
          await ctx.bot.lookAt(p.position.offset(0, p.height * 0.9, 0));
          ticks += 1;
        } catch {
          await recoverStuck(ctx.bot);
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return { status: 'success', message: `watched player ticks=${ticks}` };
  },
};

/** Simple human-like social reaction from a free-text phrase */
export const reactChatSkill: Skill = {
  id: 'react-chat',
  description: 'React socially: wave, greet, thank, or short ack based on phrase',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const phrase = String(params.phrase || params.message || '').toLowerCase();
    let reply = '嗯';
    if (/谢谢|thanks|thx|thank you/.test(phrase)) reply = '不客气';
    else if (/打招呼|问好|say hi|wave|挥手|你好|hello|hi |hey|早上好|晚上好/.test(phrase))
      reply = '你好！需要帮忙就说';
    else if (/再见|bye|see you|走了/.test(phrase)) reply = '再见，有事再叫我';
    else if (/在吗|在不在|you there/.test(phrase)) reply = '在的';
    else if (/厉害|牛|good job|nice/.test(phrase)) reply = '嘿嘿';
    else if (/过来|come/.test(phrase)) reply = '来了';
    else if (/待着|别动|站住|stand by|stay/.test(phrase)) reply = '好，我在这等着';
    else if (/饿|hungry|food|吃/.test(phrase)) reply = '要我给你食物吗？说「送给面包」';
    else if (/家|home|回/.test(phrase) && /哪|where|在/.test(phrase)) reply = '说「回家」我就回据点';
    else if (/帮|help|任务|做什么|能干/.test(phrase))
      reply = '可说：跟着我/护卫我/搭石屋/照明/巡逻/设家/停下';
    else if (phrase) reply = '收到';

    try {
      const p = findPlayerEntity(ctx.bot, undefined, 32);
      if (p) {
        await ctx.bot.lookAt(p.position.offset(0, p.height * 0.9, 0));
        // small jump = wave-ish
        ctx.bot.setControlState('jump', true);
        await new Promise((r) => setTimeout(r, 200));
        ctx.bot.setControlState('jump', false);
      }
      ctx.bot.chat(reply);
      return { status: 'success', message: `reacted: ${reply}` };
    } catch (err) {
      return {
        status: 'failed',
        message: `react-chat: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const handItemSkill: Skill = {
  id: 'hand-item',
  description: 'Toss/drop one stack of an item near the nearest player (gift)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const itemName = String(params.item || params.itemName || '').toLowerCase();
    if (!itemName) return { status: 'failed', message: 'hand-item needs item name' };
    const p = findPlayerEntity(
      ctx.bot,
      params.username ? String(params.username) : undefined,
      24
    );
    if (p) {
      await gotoNear(ctx.bot, p.position.x, p.position.y, p.position.z, 2, {
        timeoutMs: 10_000,
        retries: 1,
      });
    }
    let item = ctx.bot.inventory.items().find((i) => i.name.toLowerCase() === itemName);
    if (!item && (ctx.bot.game?.gameMode ?? '') === 'creative') {
      try {
        const n = Math.max(1, Number(params.count || 1));
        await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} ${itemName} ${n}`);
        await new Promise((r) => setTimeout(r, 250));
        item = ctx.bot.inventory.items().find((i) => i.name.toLowerCase() === itemName);
      } catch {
        /* fall through */
      }
    }
    if (!item) return { status: 'failed', message: `no ${itemName} in inventory` };
    try {
      const n = Math.min(item.count, Math.max(1, Number(params.count || 1)));
      // Prefer tossStack when available (mineflayer)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const anyBot = ctx.bot as any;
      if (typeof anyBot.tossStack === 'function' && n >= item.count) {
        await anyBot.tossStack(item);
      } else {
        await ctx.bot.toss(item.type, null, n);
      }
      try {
        ctx.bot.chat(`给你 ${itemName}`);
      } catch {
        /* ignore */
      }
      return { status: 'success', message: `handed ${itemName} x${n}` };
    } catch (err) {
      return {
        status: 'failed',
        message: `hand-item: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const sayChatSkill: Skill = {
  id: 'say-chat',
  description: 'Send a short chat message (ack / status)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const msg = String(params.message || 'ok').slice(0, 100);
    try {
      ctx.bot.chat(msg);
      return { status: 'success', message: `said: ${msg}` };
    } catch (err) {
      return {
        status: 'failed',
        message: `chat: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const lookAtPlayerSkill: Skill = {
  id: 'look-at-player',
  description: 'Face the nearest (or named) player',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const username = params.username ? String(params.username) : undefined;
    const p = findPlayerEntity(ctx.bot, username, Number(params.maxDistance || 64));
    if (!p) return { status: 'failed', message: 'no player to look at' };
    try {
      await ctx.bot.lookAt(p.position.offset(0, p.height * 0.9, 0));
      return {
        status: 'success',
        message: `looking at ${p.username || p.name}`,
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `look: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const equipGearSkill: Skill = {
  id: 'equip-gear',
  description: 'Equip best sword/pick and any armor in inventory; craft wooden sword if missing',
  async run(ctx): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const notes: string[] = [];
    const gm = ctx.bot.game?.gameMode ?? '';
    const creative = gm === 'creative';

    // Try to craft a basic sword if none (survival only; creative bare-hands is fine)
    const hasWeapon = ctx.bot.inventory
      .items()
      .some((i) => i.name.includes('sword') || i.name.includes('_axe'));

    // Creative: seed sword + pickaxe + basic armor once (cheats often on LAN)
    if (creative && !ctx.facts.creativeGaveSword) {
      try {
        if (!hasWeapon) {
          await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} iron_sword 1`);
          notes.push('creative give iron_sword');
        }
        const hasPick = ctx.bot.inventory
          .items()
          .some((i) => i.name.includes('pickaxe'));
        if (!hasPick) {
          await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} iron_pickaxe 1`);
          notes.push('creative give iron_pickaxe');
        }
        const armorPieces = [
          'iron_helmet',
          'iron_chestplate',
          'iron_leggings',
          'iron_boots',
        ];
        for (const piece of armorPieces) {
          const has = ctx.bot.inventory.items().some((i) => i.name === piece);
          if (!has) {
            await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} ${piece} 1`);
          }
        }
        notes.push('creative give iron armor set');
        ctx.facts.creativeGaveSword = true;
        await new Promise((r) => setTimeout(r, 250));
      } catch {
        notes.push('creative give gear skipped');
      }
    }

    if (!hasWeapon && !creative && !ctx.facts.equipGearCraftQueued) {
      const craftSword = await tryCraft(ctx.bot, 'wooden_sword', 1);
      if (craftSword.ok) {
        notes.push(craftSword.message);
      } else if (countItem(ctx.bot, 'oak_log') + countItem(ctx.bot, 'oak_planks') < 2) {
        // Queue wood→sword once only (prevents equip/gather infinite loop)
        ctx.facts.equipGearCraftQueued = true;
        return {
          status: 'partial',
          message: 'no weapon; need wood for wooden_sword',
          facts: { equipGearCraftQueued: true },
          enqueueFront: [
            { skillId: 'gather-resource', params: { blockType: 'oak_log', count: 3 } },
            { skillId: 'craft-recipe', params: { item: 'oak_planks', count: 4 } },
            { skillId: 'craft-recipe', params: { item: 'stick', count: 2 } },
            { skillId: 'craft-recipe', params: { item: 'wooden_sword', count: 1 } },
            { skillId: 'equip-gear', params: {} },
          ],
        };
      } else {
        notes.push(craftSword.message || 'craft sword failed');
      }
    } else if (!hasWeapon && creative) {
      notes.push('creative: skip craft (bare hands ok)');
    }

    const items = ctx.bot.inventory.items();
    const weapon =
      items.find((i) => i.name.includes('sword')) ||
      items.find((i) => i.name.includes('axe')) ||
      null;
    if (weapon) {
      try {
        await ctx.bot.equip(weapon, 'hand');
        notes.push(`hand=${weapon.name}`);
      } catch {
        notes.push('hand equip fail');
      }
    }
    const slots: Array<{ match: RegExp; dest: 'head' | 'torso' | 'legs' | 'feet' }> = [
      { match: /helmet|cap/, dest: 'head' },
      { match: /chestplate|tunic/, dest: 'torso' },
      { match: /leggings|pants/, dest: 'legs' },
      { match: /boots/, dest: 'feet' },
    ];
    for (const s of slots) {
      const piece = items.find((i) => s.match.test(i.name));
      if (!piece) continue;
      try {
        await ctx.bot.equip(piece, s.dest);
        notes.push(`${s.dest}=${piece.name}`);
      } catch {
        /* armor slot may be unsupported in some versions */
      }
    }
    // Always succeed-ish so guard/follow plans are not blocked
    return {
      status: 'success',
      message: notes.length ? `equipped: ${notes.join(', ')}` : 'nothing to equip',
    };
  },
};

export const setHomeSkill: Skill = {
  id: 'set-home',
  description: 'Remember current position (or near player) as home/shelter origin',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    let x = ctx.bot.entity.position.x;
    let y = ctx.bot.entity.position.y;
    let z = ctx.bot.entity.position.z;
    if (params.nearPlayer || params.usePlayer) {
      const p = findPlayerEntity(
        ctx.bot,
        params.username ? String(params.username) : undefined,
        48
      );
      if (p) {
        x = p.position.x;
        y = p.position.y;
        z = p.position.z;
      }
    }
    if (params.x !== undefined) x = Number(params.x);
    if (params.y !== undefined) y = Number(params.y);
    if (params.z !== undefined) z = Number(params.z);
    const origin = {
      x1: Math.floor(x),
      y1: Math.floor(y),
      z1: Math.floor(z),
      x: Math.floor(x),
      y: Math.floor(y),
      z: Math.floor(z),
    };
    try {
      ctx.bot.chat(`家设在 (${origin.x},${origin.y},${origin.z})`);
    } catch {
      /* ignore */
    }
    return {
      status: 'success',
      message: `home set (${origin.x},${origin.y},${origin.z})`,
      facts: { shelterOrigin: origin, hasShelter: true, homeName: 'home' },
    };
  },
};

export const markWaypointSkill: Skill = {
  id: 'mark-waypoint',
  description: 'Remember a named waypoint at current (or given) position',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const name = String(params.name || params.label || 'wp').slice(0, 24);
    // Prefer player position when marking "here with me"
    const player = findPlayerEntity(ctx.bot, undefined, 24);
    const base = player?.position ?? ctx.bot.entity.position;
    const x = Math.floor(Number(params.x ?? base.x));
    const y = Math.floor(Number(params.y ?? base.y));
    const z = Math.floor(Number(params.z ?? base.z));
    const prev =
      (ctx.facts.waypoints as Record<string, { x: number; y: number; z: number }> | undefined) ||
      {};
    const waypoints = { ...prev, [name]: { x, y, z } };
    // Visual marker (creative)
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      try {
        await ctx.commands.setblock(ctx.bot, x, y, z, 'gold_block');
        await ctx.commands.setblock(ctx.bot, x, y + 1, z, 'torch');
      } catch {
        /* optional */
      }
    }
    try {
      ctx.bot.chat(`路标 ${name}=(${x},${y},${z})`);
    } catch {
      /* ignore */
    }
    return {
      status: 'success',
      message: `waypoint ${name} @ (${x},${y},${z})`,
      facts: { waypoints },
    };
  },
};

export const goWaypointSkill: Skill = {
  id: 'go-waypoint',
  description: 'Pathfind to a named waypoint from memory facts',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const name = String(params.name || params.label || 'wp');
    const waypoints =
      (ctx.facts.waypoints as Record<string, { x: number; y: number; z: number }> | undefined) ||
      {};
    const wp = waypoints[name];
    if (!wp) {
      return {
        status: 'failed',
        message: `no waypoint "${name}" (known: ${Object.keys(waypoints).join(',') || 'none'})`,
      };
    }
    const r = await gotoNear(ctx.bot, wp.x, wp.y, wp.z, Number(params.range || 2), {
      timeoutMs: 20_000,
      retries: 2,
    });
    if (!r.ok) return { status: 'failed', message: `go-waypoint: ${r.message}` };
    return { status: 'success', message: `at waypoint ${name} (${wp.x},${wp.y},${wp.z})` };
  },
};

export const goHomeSkill: Skill = {
  id: 'go-home',
  description: 'Pathfind to remembered shelter origin (facts.shelterOrigin)',
  async run(ctx): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const origin = ctx.facts.shelterOrigin as
      | { x1?: number; y1?: number; z1?: number; x?: number; y?: number; z?: number }
      | undefined;
    if (!origin) {
      return {
        status: 'partial',
        message: 'no home remembered; building shelter first',
        enqueueFront: [
          { skillId: 'build-shelter', params: { size: 5, material: 'cobblestone' } },
          { skillId: 'go-home', params: {} },
        ],
      };
    }
    const x = Math.floor(origin.x1 ?? origin.x ?? 0) + 1;
    const y = Math.floor(origin.y1 ?? origin.y ?? ctx.bot.entity.position.y);
    const z = Math.floor(origin.z1 ?? origin.z ?? 0) + 1;
    const here = ctx.bot.entity.position;
    if (Math.hypot(here.x - x, here.y - y, here.z - z) < 3) {
      return { status: 'success', message: `already home (~${x},${y},${z})` };
    }
    const r = await gotoNear(ctx.bot, x, y, z, 2, {
      timeoutMs: 20_000,
      retries: 2,
    });
    if (!r.ok) {
      return { status: 'failed', message: `go-home: ${r.message}` };
    }
    return { status: 'success', message: `home at (${x},${y},${z})` };
  },
};

export const gatherSkill: Skill = {
  id: 'gather-resource',
  description: 'Collect nearby blocks of a type (auto equip tool)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const blockType = String(params.blockType || 'oak_log');
    const count = Number(params.count || 8);
    const maxDistance = Number(params.maxDistance || 32);
    const candidates = resolveGatherBlocks(blockType);
    const creative = (ctx.bot.game?.gameMode ?? '') === 'creative';

    // Creative shortcut: /give item form of the block (logs/ores as items)
    if (creative) {
      const giveName = candidates[0] || blockType;
      try {
        await ctx.commands.runCommand(
          ctx.bot,
          `/give ${ctx.bot.username} ${giveName} ${count}`
        );
        await new Promise((r) => setTimeout(r, 250));
        const have = countItem(ctx.bot, giveName);
        if (have >= count) {
          return {
            status: 'success',
            message: `creative give ${giveName} x${count}`,
            facts: { collected: count, blockType: giveName },
          };
        }
      } catch {
        /* fall through to dig */
      }
    }

    const mcData = minecraftData(ctx.bot.version);
    let collected = 0;
    const notes: string[] = [];

    for (const bName of candidates) {
      if (collected >= count || ctx.isCancelled()) break;
      const blockId = mcData.blocksByName[bName]?.id;
      if (blockId === undefined) continue;

      notes.push(await equipBestToolFor(ctx.bot, bName));

      while (collected < count && !ctx.isCancelled()) {
        const positions = ctx.bot.findBlocks({
          matching: blockId,
          maxDistance,
          count: 8,
        });
        if (positions.length === 0) break;
        const pos = positions[0];
        const block = ctx.bot.blockAt(pos);
        if (!block) continue;
        try {
          await gotoNear(ctx.bot, pos.x, pos.y, pos.z, 2, {
            timeoutMs: 12_000,
            retries: 1,
          });
          await equipBestToolFor(ctx.bot, bName);
          await ctx.bot.dig(block);
          collected += 1;
        } catch (err) {
          return {
            status: 'partial',
            message: `gathered ${collected}/${count} (${bName}): ${err instanceof Error ? err.message : String(err)}`,
            facts: { collected },
          };
        }
      }
    }

    return {
      status: collected > 0 ? 'success' : 'failed',
      message: `gathered ${collected}/${count} for ${blockType} [${candidates.join(',')}] ${notes.join(',')}`,
      facts: { collected, blockType },
    };
  },
};

export const craftSkill: Skill = {
  id: 'craft-recipe',
  description: 'Craft an item if possible (inventory or nearby table)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const itemName = String(params.item || params.itemName || '');
    const amount = Number(params.count || 1);
    if (!itemName) return { status: 'failed', message: 'item required' };

    // Creative: skip crafting grid entirely
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      try {
        await ctx.commands.runCommand(
          ctx.bot,
          `/give ${ctx.bot.username} ${itemName} ${amount}`
        );
        await new Promise((r) => setTimeout(r, 200));
        const have = countItem(ctx.bot, itemName);
        if (have >= amount) {
          return {
            status: 'success',
            message: `creative give ${itemName} x${amount}`,
          };
        }
      } catch {
        /* fall through */
      }
    }

    if (itemName.endsWith('_planks') || itemName === 'oak_planks') {
      const logs = ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log'];
      for (const log of logs) {
        if (countItem(ctx.bot, log) > 0) {
          const plankName = log.replace('_log', '_planks');
          const target = itemName === 'oak_planks' ? plankName : itemName;
          const r = await tryCraft(ctx.bot, target, amount);
          if (r.ok) return { status: 'success', message: r.message };
        }
      }
    }

    const r = await tryCraft(ctx.bot, itemName, amount);
    return {
      status: r.ok ? 'success' : 'failed',
      message: r.message,
    };
  },
};

export const ensureItemSkill: Skill = {
  id: 'ensure-item',
  description: 'Ensure inventory has item: check → craft → else request gather subgoal',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const itemName = String(params.item || params.itemName || '');
    const need = Number(params.count || 1);
    if (!itemName) return { status: 'failed', message: 'item required' };

    const have = countItem(ctx.bot, itemName);
    if (have >= need) {
      return { status: 'success', message: `already have ${have}x ${itemName}` };
    }

    const missing = need - have;
    const creative = (ctx.bot.game?.gameMode ?? '') === 'creative';
    if (creative) {
      try {
        await ctx.commands.runCommand(
          ctx.bot,
          `/give ${ctx.bot.username} ${itemName} ${missing}`
        );
        await new Promise((r) => setTimeout(r, 250));
        const after = countItem(ctx.bot, itemName);
        if (after >= need) {
          return {
            status: 'success',
            message: `creative give ${itemName} x${missing} (now ${after})`,
          };
        }
      } catch {
        /* fall through to craft */
      }
    }

    const craft = await tryCraft(ctx.bot, itemName, missing);
    if (craft.ok) {
      return { status: 'success', message: craft.message };
    }

    const gatherMap: Record<string, { blockType: string; count: number }> = {
      oak_planks: { blockType: 'oak_log', count: Math.ceil(missing / 4) + 1 },
      stick: { blockType: 'oak_log', count: 2 },
      crafting_table: { blockType: 'oak_log', count: 2 },
      wooden_pickaxe: { blockType: 'oak_log', count: 4 },
      wooden_axe: { blockType: 'oak_log', count: 4 },
      stone_pickaxe: { blockType: 'stone', count: 8 },
      cobblestone: { blockType: 'stone', count: missing },
      furnace: { blockType: 'stone', count: 12 },
    };

    const g = gatherMap[itemName];
    if (g) {
      return {
        status: 'partial',
        message: `need materials for ${itemName}: ${craft.message}`,
        enqueueFront: [
          { skillId: 'gather-resource', params: { blockType: g.blockType, count: g.count } },
          { skillId: 'craft-recipe', params: { item: itemName, count: missing } },
        ],
      };
    }

    return {
      status: 'failed',
      message: `cannot ensure ${itemName}: have=${have} need=${need}; ${craft.message}`,
    };
  },
};

export const buildShelterSkill: Skill = {
  id: 'build-shelter',
  description: 'Build a simple box shelter via /fill (creative) or inventory place (survival fallback)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const size = Math.min(7, Math.max(3, Number(params.size || 5)));
    const material = String(params.material || 'cobblestone');
    // Prefer near nearest player so "搭石屋" feels social, not random far from human
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    if (player) {
      const d = player.position.distanceTo(ctx.bot.entity.position);
      if (d > 8) {
        await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
          timeoutMs: 14_000,
          retries: 1,
        });
      }
    }
    const pos = (player?.position ?? ctx.bot.entity.position).floored();
    const x1 = Math.floor(pos.x + 2);
    const y1 = Math.floor(pos.y);
    const z1 = Math.floor(pos.z + 2);
    const x2 = x1 + size - 1;
    const y2 = y1 + 3;
    const z2 = z1 + size - 1;

    try {
      await ctx.commands.fillRegion(ctx.bot, { x1, y1, z1, x2, y2, z2 }, material, 'hollow');
      const doorZ = z1 + Math.floor(size / 2);
      await ctx.commands.setblock(ctx.bot, x1, y1 + 1, doorZ, 'air');
      await ctx.commands.setblock(ctx.bot, x1, y1 + 2, doorZ, 'air');
      await ctx.commands.fillRegion(ctx.bot, { x1, y1, z1, x2, y2: y1, z2 }, material, '');
      // Door + bed + chest + lights — more “lived-in”
      try {
        await ctx.commands.setblock(ctx.bot, x1, y1 + 1, doorZ, 'oak_door');
      } catch {
        /* optional */
      }
      try {
        await ctx.commands.setblock(ctx.bot, x1 + 1, y1 + 1, z1 + 1, 'red_bed');
        await ctx.commands.setblock(ctx.bot, x1 + 2, y1 + 1, z1 + 1, 'chest');
        await ctx.commands.setblock(ctx.bot, x1 + 1, y1 + 2, z1 + 1, 'torch');
        await ctx.commands.setblock(ctx.bot, x2 - 1, y1 + 2, z2 - 1, 'torch');
      } catch {
        /* optional */
      }
      return {
        status: 'success',
        message: `shelter(command) ${size}x${size} at (${x1},${y1},${z1}) material=${material} +door/bed/chest`,
        facts: { hasShelter: true, shelterOrigin: { x1, y1, z1 }, mode: 'command' },
      };
    } catch (cmdErr) {
      // Survival fallback: place a small ring with inventory blocks
      const item = ctx.bot.inventory.items().find((i) => i.name === material || i.name.includes('planks') || i.name.includes('cobble') || i.name === 'dirt');
      if (!item) {
        return {
          status: 'failed',
          message: `build-shelter command failed and no blocks in inventory: ${cmdErr instanceof Error ? cmdErr.message : String(cmdErr)}`,
        };
      }
      try {
        await ctx.bot.equip(item, 'hand');
        let placed = 0;
        const ringSize = Math.min(size, 4);
        for (let dx = 0; dx < ringSize; dx++) {
          for (let dz = 0; dz < ringSize; dz++) {
            if (ctx.isCancelled()) break;
            const edge = dx === 0 || dz === 0 || dx === ringSize - 1 || dz === ringSize - 1;
            if (!edge) continue;
            const tx = x1 + dx;
            const tz = z1 + dz;
            const ty = y1;
            try {
              await gotoNear(ctx.bot, tx, ty, tz, 2, { timeoutMs: 6_000, retries: 0 });
              const ref = ctx.bot.blockAt(ctx.bot.entity.position.offset(0, -1, 0).floored());
              if (ref) {
                await ctx.bot.placeBlock(ref, new (await import('vec3')).Vec3(0, 1, 0));
                placed += 1;
              }
            } catch {
              /* skip cell */
            }
          }
        }
        return {
          status: placed > 0 ? 'partial' : 'failed',
          message: `shelter survival fallback placed≈${placed} (command failed: ${cmdErr instanceof Error ? cmdErr.message : String(cmdErr)})`,
          facts: { hasShelter: placed > 3, mode: 'survival-place' },
        };
      } catch (err) {
        return {
          status: 'failed',
          message: `build-shelter failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  },
};

export const runBatchSkill: Skill = {
  id: 'run-build-batch',
  description: 'Run commands array or batch file under batchRoot',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    let commands = (params.commands as string[]) || [];
    const filePath = params.filePath ? String(params.filePath) : '';

    if (filePath) {
      try {
        commands = loadBatchFile(filePath, ctx.batchRoot);
      } catch (err) {
        return {
          status: 'failed',
          message: `batch file: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    if (commands.length === 0) return { status: 'failed', message: 'no commands' };
    let ok = 0;
    for (const c of commands) {
      if (ctx.isCancelled()) break;
      try {
        await ctx.commands.runCommand(ctx.bot, c);
        ok += 1;
      } catch (err) {
        return {
          status: 'partial',
          message: `ran ${ok}/${commands.length}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    return { status: 'success', message: `ran ${ok}/${commands.length} commands` };
  },
};

export const exploreSkill: Skill = {
  id: 'explore-area',
  description: 'Walk around to explore (sprint, avoid hostiles)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const radius = Number(params.radius || 16);
    if (countHostiles(ctx.bot, 10) > 0) {
      return {
        status: 'partial',
        message: 'explore deferred — hostiles nearby',
        enqueueFront: [{ skillId: 'keep-alive', params: {} }],
      };
    }
    // Prefer exploring around nearest player (companion feel)
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 14) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 4, {
        timeoutMs: 12_000,
        retries: 1,
      });
    }
    const pos = player?.position ?? ctx.bot.entity.position;
    // Prefer 2–3 short hops over one long path (more human + fewer timeouts)
    const hops = Math.min(4, Math.max(1, Number(params.hops || 2)));
    const notes: string[] = [];
    try {
      ctx.bot.setControlState('sprint', true);
    } catch {
      /* ignore */
    }
    for (let i = 0; i < hops && !ctx.isCancelled(); i++) {
      const tx = pos.x + (Math.random() * 2 - 1) * radius;
      const tz = pos.z + (Math.random() * 2 - 1) * radius;
      // Prefer standing height: sample ground under target xz
      let ty = pos.y;
      try {
        const sample = ctx.bot.blockAt(pos.offset(tx - pos.x, -1, tz - pos.z));
        if (sample && sample.name !== 'air') ty = sample.position.y + 1;
      } catch {
        /* keep pos.y */
      }
      const r = await gotoNear(ctx.bot, tx, ty, tz, 2, {
        timeoutMs: 10_000,
        retries: 1,
        recover: true,
      });
      notes.push(r.ok ? `hop→(${tx.toFixed(0)},${ty.toFixed(0)},${tz.toFixed(0)})` : `hop-fail:${r.message.slice(0, 40)}`);
      if (!r.ok) await recoverStuck(ctx.bot);
    }
    try {
      ctx.bot.setControlState('sprint', false);
    } catch {
      /* ignore */
    }
    const ok = notes.some((n) => n.startsWith('hop→'));
    return {
      status: ok ? 'success' : 'partial',
      message: `explore: ${notes.join('; ')}`,
    };
  },
};

export const minekitSkill: Skill = {
  id: 'prepare-minekit',
  description: 'Gather wood and craft wooden pickaxe chain',
  async run(ctx): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    if (
      countItem(ctx.bot, 'wooden_pickaxe') > 0 ||
      countItem(ctx.bot, 'stone_pickaxe') > 0 ||
      countItem(ctx.bot, 'iron_pickaxe') > 0 ||
      countItem(ctx.bot, 'diamond_pickaxe') > 0
    ) {
      return { status: 'success', message: 'already have a pickaxe' };
    }
    // Creative: instant tool via /give
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      try {
        await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} iron_pickaxe 1`);
        await new Promise((r) => setTimeout(r, 200));
        if (countItem(ctx.bot, 'iron_pickaxe') > 0) {
          return { status: 'success', message: 'creative give iron_pickaxe' };
        }
      } catch {
        /* fall through */
      }
    }
    return {
      status: 'partial',
      message: 'enqueue wood→planks→sticks→pickaxe',
      enqueueFront: [
        { skillId: 'gather-resource', params: { blockType: 'oak_log', count: 5 } },
        { skillId: 'craft-recipe', params: { item: 'oak_planks', count: 8 } },
        { skillId: 'craft-recipe', params: { item: 'stick', count: 4 } },
        { skillId: 'craft-recipe', params: { item: 'wooden_pickaxe', count: 1 } },
      ],
    };
  },
};

export const bridgeForwardSkill: Skill = {
  id: 'bridge-forward',
  description: 'Place blocks underfoot while moving forward (cross gaps/water)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const steps = Math.min(20, Math.max(2, Number(params.steps || 6)));
    const material = String(params.material || 'cobblestone');
    const pos = ctx.bot.entity.position;
    const yaw = ctx.bot.entity.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    let placed = 0;

    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      // Prefer bridging toward nearest player if they are far on XZ
      let dirX = fx;
      let dirZ = fz;
      const player = findPlayerEntity(ctx.bot, undefined, 64);
      if (player) {
        const dx = player.position.x - pos.x;
        const dz = player.position.z - pos.z;
        const len = Math.hypot(dx, dz) || 1;
        if (len > 3) {
          dirX = dx / len;
          dirZ = dz / len;
        }
      }
      for (let i = 1; i <= steps; i++) {
        if (ctx.isCancelled()) break;
        const x = Math.floor(pos.x + dirX * i);
        const y = Math.floor(pos.y) - 1;
        const z = Math.floor(pos.z + dirZ * i);
        try {
          await ctx.commands.setblock(ctx.bot, x, y, z, material);
          // double-wide for safer walk
          await ctx.commands.setblock(ctx.bot, x + Math.round(-dirZ), y, z + Math.round(dirX), material);
          placed += 1;
        } catch {
          /* skip */
        }
      }
      const endX = pos.x + dirX * steps;
      const endZ = pos.z + dirZ * steps;
      await gotoNear(ctx.bot, endX, pos.y, endZ, 1, { timeoutMs: 12_000, retries: 1 });
      // Rejoin player after bridge so we don't wander off
      const p2 = findPlayerEntity(ctx.bot, undefined, 64);
      if (p2) {
        await gotoNear(ctx.bot, p2.position.x, p2.position.y, p2.position.z, 3, {
          timeoutMs: 12_000,
          retries: 1,
        });
      }
      return { status: placed > 0 ? 'success' : 'failed', message: `bridge cmd placed=${placed}` };
    }

    const item =
      ctx.bot.inventory.items().find((i) => i.name === material) ||
      ctx.bot.inventory.items().find((i) => i.name.includes('planks') || i.name.includes('cobble') || i.name === 'dirt');
    if (!item) return { status: 'failed', message: 'no blocks to bridge' };
    try {
      await ctx.bot.equip(item, 'hand');
    } catch {
      return { status: 'failed', message: 'cannot equip bridge block' };
    }

    for (let i = 0; i < steps && !ctx.isCancelled(); i++) {
      try {
        const ref = ctx.bot.blockAt(ctx.bot.entity.position.offset(0, -1, 0));
        if (ref) {
          // sneak-bridge style: place at feet edge
          await ctx.bot.placeBlock(ref, new (await import('vec3')).Vec3(Math.round(fx), 0, Math.round(fz)));
          placed += 1;
        }
        ctx.bot.setControlState('forward', true);
        await new Promise((r) => setTimeout(r, 250));
        ctx.bot.setControlState('forward', false);
      } catch {
        try {
          ctx.bot.setControlState('jump', true);
          await new Promise((r) => setTimeout(r, 200));
          ctx.bot.setControlState('jump', false);
        } catch {
          /* ignore */
        }
      }
    }
    return {
      status: placed > 0 ? 'success' : 'partial',
      message: `bridge survival placed≈${placed}`,
    };
  },
};

export const smeltBasicSkill: Skill = {
  id: 'smelt-basic',
  description: 'Place/use furnace to smelt iron/food if possible (command or inventory)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const input = String(params.input || params.item || 'raw_iron');
    const fuel = String(params.fuel || 'coal');
    const count = Math.min(16, Math.max(1, Number(params.count || 4)));
    const p = ctx.bot.entity.position.floored();

    // Creative: skip furnace wait — give smelted output directly
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      const out =
        /raw_iron|iron_ore/.test(input)
          ? 'iron_ingot'
          : /raw_gold|gold_ore/.test(input)
            ? 'gold_ingot'
            : /pork|beef|chicken|mutton|cod|salmon/.test(input)
              ? input.startsWith('cooked_')
                ? input
                : `cooked_${input.replace(/^raw_/, '')}`
              : input.includes('ore')
                ? input.replace('_ore', '_ingot').replace('raw_', '')
                : input;
      try {
        await ctx.commands.setblock(ctx.bot, p.x + 1, p.y, p.z + 1, 'furnace');
        await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} ${out} ${count}`);
        return {
          status: 'success',
          message: `creative smelt → give ${out} x${count}`,
          facts: { lastSmelt: out },
        };
      } catch (err) {
        return {
          status: 'failed',
          message: `creative smelt: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // Survival/command path: place furnace
    try {
      await ctx.commands.setblock(ctx.bot, p.x + 1, p.y, p.z + 1, 'furnace');
    } catch {
      /* may already exist */
    }

    // If we have smelt-item upstream path via inventory furnace open — try open nearby furnace
    try {
      const mcData = minecraftData(ctx.bot.version);
      const fid = mcData.blocksByName.furnace?.id;
      if (fid !== undefined) {
        const furnaceBlock = ctx.bot.findBlock({ matching: fid, maxDistance: 8 });
        if (furnaceBlock) {
          const inputItem = ctx.bot.inventory.items().find((i) => i.name === input || i.name.includes(input));
          const fuelItem = ctx.bot.inventory.items().find((i) => i.name === fuel || i.name.includes(fuel));
          if (!inputItem) {
            return {
              status: 'partial',
              message: `no ${input} in inventory; furnace placed nearby`,
              enqueueFront: [
                { skillId: 'gather-resource', params: { blockType: input.includes('iron') ? 'iron_ore' : 'stone', count: count } },
              ],
            };
          }
          if (!fuelItem) {
            return {
              status: 'partial',
              message: `no fuel ${fuel}; need coal`,
              enqueueFront: [
                { skillId: 'gather-resource', params: { blockType: 'coal_ore', count: 4 } },
              ],
            };
          }
          // Use bot.openFurnace if available
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const anyBot = ctx.bot as any;
          if (typeof anyBot.openFurnace === 'function') {
            const furnace = await anyBot.openFurnace(furnaceBlock);
            try {
              await furnace.putFuel(fuelItem.type, null, Math.min(fuelItem.count, 2));
              await furnace.putInput(inputItem.type, null, Math.min(inputItem.count, count));
              // wait briefly for output
              await new Promise((r) => setTimeout(r, 3000));
              try {
                await furnace.takeOutput();
              } catch {
                /* may not be ready */
              }
              furnace.close();
              return { status: 'success', message: `smelt started/input ${input} fuel ${fuel}` };
            } catch (err) {
              try {
                furnace.close();
              } catch {
                /* ignore */
              }
              return {
                status: 'partial',
                message: `furnace interact: ${err instanceof Error ? err.message : String(err)}`,
              };
            }
          }
        }
      }
    } catch (err) {
      return {
        status: 'partial',
        message: `smelt-basic: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    return {
      status: 'partial',
      message: `furnace ready at nearby; smelt ${input} needs inventory materials`,
    };
  },
};

export const harvestNearbySkill: Skill = {
  id: 'harvest-nearby',
  description: 'Break mature crops nearby and replant if seeds available',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const maxDistance = Number(params.maxDistance || 16);
    const creative = (ctx.bot.game?.gameMode ?? '') === 'creative';
    const mcData = minecraftData(ctx.bot.version);
    const cropNames = ['wheat', 'carrots', 'potatoes', 'beetroots'];
    let harvested = 0;

    // Creative: command-harvest mature crops + give produce
    if (creative) {
      for (const name of cropNames) {
        if (ctx.isCancelled()) break;
        const id = mcData.blocksByName[name]?.id;
        if (id === undefined) continue;
        const positions = ctx.bot.findBlocks({ matching: id, maxDistance, count: 24 });
        for (const pos of positions) {
          if (ctx.isCancelled() || harvested >= 24) break;
          const block = ctx.bot.blockAt(pos);
          if (!block) continue;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const age = (block as any).getProperties?.()?.age;
          if (age !== undefined && Number(age) < 7) continue;
          try {
            await ctx.commands.setblock(ctx.bot, pos.x, pos.y, pos.z, 'air');
            await ctx.commands.setblock(ctx.bot, pos.x, pos.y, pos.z, name);
            harvested += 1;
          } catch {
            /* skip */
          }
        }
      }
      if (harvested > 0) {
        try {
          await ctx.commands.runCommand(
            ctx.bot,
            `/give ${ctx.bot.username} wheat ${Math.min(16, harvested)}`
          );
        } catch {
          /* optional */
        }
        try {
          await recoverStuck(ctx.bot);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (ctx.bot as any).creative?.startFlying?.();
        } catch {
          /* ignore */
        }
        return {
          status: 'success',
          message: `creative harvest≈${harvested}`,
          facts: { lastHarvest: harvested },
        };
      }
      // No mature crops found — still succeed soft with seeds produce
      try {
        await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} wheat 4`);
        return {
          status: 'partial',
          message: 'no mature crops nearby; creative give wheat x4',
          facts: { lastHarvest: 0 },
        };
      } catch {
        /* fall through survival */
      }
    }

    for (const name of cropNames) {
      if (ctx.isCancelled()) break;
      const id = mcData.blocksByName[name]?.id;
      if (id === undefined) continue;
      const positions = ctx.bot.findBlocks({ matching: id, maxDistance, count: 24 });
      for (const pos of positions) {
        if (ctx.isCancelled() || harvested >= 24) break;
        const block = ctx.bot.blockAt(pos);
        if (!block) continue;
        // Prefer mature: age property if present
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const age = (block as any).getProperties?.()?.age;
        if (age !== undefined && Number(age) < 7) continue;
        try {
          await gotoNear(ctx.bot, pos.x, pos.y, pos.z, 2, {
            timeoutMs: 8_000,
            retries: 1,
          });
          await ctx.bot.dig(block);
          harvested += 1;
          // simple replant wheat seeds
          const seed =
            ctx.bot.inventory.items().find((i) => i.name === 'wheat_seeds') ||
            ctx.bot.inventory.items().find((i) => i.name.includes('seeds'));
          if (seed) {
            try {
              await ctx.bot.equip(seed, 'hand');
              const dirt = ctx.bot.blockAt(pos.offset(0, -1, 0));
              if (dirt) {
                await ctx.bot.placeBlock(dirt, new (await import('vec3')).Vec3(0, 1, 0));
              }
            } catch {
              /* replant optional */
            }
          }
        } catch {
          /* skip plant */
        }
      }
    }

    return {
      status: harvested > 0 ? 'success' : 'partial',
      message: `harvested≈${harvested}`,
      facts: { lastHarvest: harvested },
    };
  },
};

export const wallRingSkill: Skill = {
  id: 'wall-ring',
  description: 'Build a defensive wall ring around bot (or given center)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const size = Math.min(21, Math.max(5, Number(params.size || 9)));
    const height = Math.min(6, Math.max(2, Number(params.height || 3)));
    const material = String(params.material || 'cobblestone');
    // Center on nearest player when present
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 8) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 12_000,
        retries: 1,
      });
    }
    const p = (player?.position ?? ctx.bot.entity.position).floored();
    const half = Math.floor(size / 2);
    const x1 = p.x - half;
    const z1 = p.z - half;
    const x2 = p.x + half;
    const z2 = p.z + half;
    const y1 = p.y;
    const y2 = p.y + height - 1;
    try {
      // outer shell hollow
      await ctx.commands.fillRegion(
        ctx.bot,
        { x1, y1, z1, x2, y2, z2 },
        material,
        'outline'
      );
      // gate
      const gx = Math.floor((x1 + x2) / 2);
      await ctx.commands.setblock(ctx.bot, gx, y1, z1, 'air');
      await ctx.commands.setblock(ctx.bot, gx, y1 + 1, z1, 'air');
      // corner lights
      for (const [x, z] of [
        [x1 + 1, z1 + 1],
        [x2 - 1, z1 + 1],
        [x1 + 1, z2 - 1],
        [x2 - 1, z2 - 1],
      ] as const) {
        try {
          await ctx.commands.setblock(ctx.bot, x, y2, z, 'torch');
        } catch {
          /* optional */
        }
      }
      return {
        status: 'success',
        message: `wall-ring ${size}x${size} h=${height} material=${material}`,
        facts: { hasWall: true, wallOrigin: { x1, y1, z1 } },
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `wall-ring: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const farmPlotSkill: Skill = {
  id: 'farm-plot',
  description: 'Create a small farm plot (farmland + water + crops) via commands or place',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const size = Math.min(9, Math.max(3, Number(params.size || 5)));
    const crop = String(params.crop || 'wheat');
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 8) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 12_000,
        retries: 1,
      });
    }
    const p = (player?.position ?? ctx.bot.entity.position).floored();
    const x1 = p.x + 2;
    const z1 = p.z + 2;
    const x2 = x1 + size - 1;
    const z2 = z1 + size - 1;
    const y = p.y;

    try {
      // dirt base + center water + farmland ring
      await ctx.commands.fillRegion(
        ctx.bot,
        { x1, y1: y - 1, z1, x2, y2: y - 1, z2 },
        'dirt',
        ''
      );
      const cx = Math.floor((x1 + x2) / 2);
      const cz = Math.floor((z1 + z2) / 2);
      await ctx.commands.setblock(ctx.bot, cx, y - 1, cz, 'water');
      await ctx.commands.fillRegion(
        ctx.bot,
        { x1, y1: y, z1, x2, y2: y, z2 },
        'farmland',
        ''
      );
      await ctx.commands.setblock(ctx.bot, cx, y, cz, 'air');
      // crop: wheat seeds become wheat crop block
      const cropBlock = crop === 'carrot' ? 'carrots' : crop === 'potato' ? 'potatoes' : 'wheat';
      for (let x = x1; x <= x2; x++) {
        for (let z = z1; z <= z2; z++) {
          if (x === cx && z === cz) continue;
          try {
            await ctx.commands.setblock(ctx.bot, x, y, z, cropBlock);
          } catch {
            /* skip */
          }
        }
      }
      await ctx.commands.setblock(ctx.bot, x1 - 1, y, z1, 'oak_fence');
      return {
        status: 'success',
        message: `farm ${size}x${size} crop=${cropBlock} at (${x1},${y},${z1})`,
        facts: { hasFarm: true, farmOrigin: { x1, y1: y, z1 } },
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `farm-plot: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const digShaftSkill: Skill = {
  id: 'dig-shaft',
  description: 'Dig a small staircase/shaft downward looking for ores (survival mining feel)',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const depth = Math.min(24, Math.max(4, Number(params.depth || 8)));
    const want = String(params.blockType || 'iron_ore');
    const candidates = resolveGatherBlocks(want);
    const mcData = minecraftData(ctx.bot.version);

    // Prefer command tunnel in creative — dig a few blocks away from player if present
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      const player = findPlayerEntity(ctx.bot, undefined, 48);
      if (player && player.position.distanceTo(ctx.bot.entity.position) > 6) {
        await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
          timeoutMs: 12_000,
          retries: 1,
        });
      }
      const p = (player?.position ?? ctx.bot.entity.position).floored();
      // Offset so we don't dig under the player's feet
      const x = p.x + 3;
      const z = p.z + 3;
      const y1 = p.y - depth;
      const y2 = p.y - 1;
      try {
        await ctx.commands.fillRegion(
          ctx.bot,
          { x1: x, y1, z1: z, x2: x + 1, y2, z2: z + 1 },
          'air',
          ''
        );
        await ctx.commands.setblock(ctx.bot, x, y1, z, 'torch');
        await ctx.commands.setblock(ctx.bot, x, p.y, z, 'ladder');
        // Seed a few target items so follow-up gather doesn't fail empty-handed
        try {
          const give = candidates[0] || want;
          await ctx.commands.runCommand(ctx.bot, `/give ${ctx.bot.username} ${give} 8`);
        } catch {
          /* optional */
        }
        // Return to player after digging
        if (player) {
          await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
            timeoutMs: 10_000,
            retries: 1,
          });
        }
        return {
          status: 'success',
          message: `creative shaft depth=${depth} at (${x},${y1},${z})`,
          facts: { lastMinePos: { x, y: y1, z } },
        };
      } catch (err) {
        return {
          status: 'failed',
          message: `dig-shaft cmd: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // Survival: dig stair steps
    let dug = 0;
    let foundOre = 0;
    const start = ctx.bot.entity.position.floored();
    for (let i = 0; i < depth && !ctx.isCancelled(); i++) {
      const tx = start.x + i;
      const ty = start.y - i;
      const tz = start.z;
      for (const [dx, dy, dz] of [
        [0, 0, 0],
        [0, 1, 0],
        [1, 0, 0],
        [1, 1, 0],
      ] as const) {
        const block = ctx.bot.blockAt(start.offset(dx + i, dy - i, dz));
        if (!block || block.name === 'air' || block.name === 'bedrock') continue;
        if (candidates.includes(block.name) || block.name.includes('ore')) foundOre += 1;
        try {
          await equipBestToolFor(ctx.bot, block.name);
          await gotoNear(ctx.bot, tx, ty, tz, 2, { timeoutMs: 6_000, retries: 0 });
          await ctx.bot.dig(block);
          dug += 1;
        } catch {
          /* skip cell */
        }
      }
      // scan nearby for target ore and dig one if found
      for (const bName of candidates) {
        const id = mcData.blocksByName[bName]?.id;
        if (id === undefined) continue;
        const hits = ctx.bot.findBlocks({ matching: id, maxDistance: 8, count: 1 });
        if (hits.length === 0) continue;
        const b = ctx.bot.blockAt(hits[0]);
        if (!b) continue;
        try {
          await equipBestToolFor(ctx.bot, bName);
          await gotoNear(ctx.bot, hits[0].x, hits[0].y, hits[0].z, 2, {
            timeoutMs: 6_000,
            retries: 0,
          });
          await ctx.bot.dig(b);
          dug += 1;
          foundOre += 1;
        } catch {
          /* ignore */
        }
      }
    }

    return {
      status: dug > 0 ? 'success' : 'failed',
      message: `dig-shaft dug≈${dug} oreHits≈${foundOre} depth=${depth} target=${want}`,
      facts: { minedBlocks: dug, foundOre },
    };
  },
};

export const sleepSkill: Skill = {
  id: 'sleep-nearby',
  description: 'Sleep in a nearby bed to skip night',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const creative = (ctx.bot.game?.gameMode ?? '') === 'creative';
    // Creative: ensure bed + skip night via time command (LAN cheats)
    if (creative) {
      try {
        const p = ctx.bot.entity.position.floored();
        await ctx.commands.setblock(ctx.bot, p.x + 1, p.y, p.z + 1, 'red_bed');
        await ctx.commands.runCommand(ctx.bot, '/time set day');
        return {
          status: 'success',
          message: 'creative: placed bed + time set day',
          facts: { sleptThisNight: true, bedPos: { x: p.x + 1, y: p.y, z: p.z + 1 } },
        };
      } catch (err) {
        return {
          status: 'failed',
          message: `creative sleep: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    try {
      const msg = await sleepNearby(ctx.bot, Number(params.maxDistance || 16));
      return { status: 'success', message: msg, facts: { sleptThisNight: true } };
    } catch (err) {
      return {
        status: 'failed',
        message: `sleep failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const chestDepositSkill: Skill = {
  id: 'chest-deposit',
  description: 'Deposit items into nearby chest',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    // Creative: ensure a chest exists near bot/player before deposit
    if ((ctx.bot.game?.gameMode ?? '') === 'creative') {
      try {
        const player = findPlayerEntity(ctx.bot, undefined, 24);
        const base = (player?.position ?? ctx.bot.entity.position).floored();
        await ctx.commands.setblock(ctx.bot, base.x + 1, base.y, base.z + 1, 'chest');
      } catch {
        /* optional */
      }
    }
    try {
      if (params.all) {
        const keep = Array.isArray(params.keep) ? (params.keep as string[]) : [];
        const msg = await depositAllExcept(ctx.bot, keep, Number(params.maxDistance || 16));
        return { status: 'success', message: msg };
      }
      const msg = await depositToChest(
        ctx.bot,
        params.itemName ? String(params.itemName) : undefined,
        params.count !== undefined ? Number(params.count) : undefined,
        Number(params.maxDistance || 16)
      );
      return { status: 'success', message: msg };
    } catch (err) {
      return {
        status: 'failed',
        message: `chest-deposit: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const chestWithdrawSkill: Skill = {
  id: 'chest-withdraw',
  description: 'Withdraw item from nearby chest',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const itemName = String(params.itemName || params.item || '');
    if (!itemName) return { status: 'failed', message: 'itemName required' };
    try {
      const msg = await withdrawFromChest(
        ctx.bot,
        itemName,
        Number(params.count || 1),
        Number(params.maxDistance || 16)
      );
      return { status: 'success', message: msg };
    } catch (err) {
      return {
        status: 'failed',
        message: `chest-withdraw: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const blueprintSkill: Skill = {
  id: 'build-blueprint',
  description: 'Build JSON blueprint via command fills',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const filePath = params.filePath ? String(params.filePath) : '';
    if (!filePath) return { status: 'failed', message: 'filePath required' };
    try {
      const bp = loadBlueprintFile(filePath, ctx.batchRoot);
      const blocks = expandBlueprint(bp);
      if (blocks.length === 0) return { status: 'failed', message: 'empty blueprint' };

      let ox: number;
      let oy: number;
      let oz: number;
      if (bp.origin) {
        ox = Math.floor(bp.origin.x);
        oy = Math.floor(bp.origin.y);
        oz = Math.floor(bp.origin.z);
      } else {
        const p = ctx.bot.entity.position.floored();
        ox = p.x + 2;
        oy = p.y;
        oz = p.z + 2;
      }

      let ok = 0;
      const runs = groupHorizontalRuns(blocks);
      for (const run of runs) {
        if (ctx.isCancelled()) break;
        const x1 = ox + run.x1;
        const x2 = ox + run.x2;
        const y = oy + run.y;
        const z = oz + run.z;
        if (x1 === x2) {
          await ctx.commands.setblock(ctx.bot, x1, y, z, run.block);
        } else {
          await ctx.commands.fillRegion(
            ctx.bot,
            { x1, y1: y, z1: z, x2, y2: y, z2: z },
            run.block,
            ''
          );
        }
        ok += run.x2 - run.x1 + 1;
      }
      return {
        status: 'success',
        message: `blueprint ${bp.name ?? filePath}: ~${ok} blocks at (${ox},${oy},${oz})`,
        facts: { lastBlueprint: filePath },
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `blueprint: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const pickUpItemsSkill: Skill = {
  id: 'pick-up-items',
  description: 'Walk over nearby dropped item entities to collect them',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const radius = Math.min(32, Math.max(4, Number(params.radius || 12)));
    const max = Math.min(16, Math.max(1, Number(params.max || 8)));
    let collected = 0;
    for (let i = 0; i < max && !ctx.isCancelled(); i++) {
      const drops = listItemDrops(ctx.bot, radius);
      if (drops.length === 0) break;
      const d = drops[0];
      const r = await gotoNear(ctx.bot, d.position.x, d.position.y, d.position.z, 1, {
        timeoutMs: 6_000,
        retries: 1,
      });
      if (r.ok) {
        collected += 1;
        await new Promise((res) => setTimeout(res, 350));
      } else {
        await recoverStuck(ctx.bot);
        break;
      }
    }
    return {
      status: collected > 0 ? 'success' : 'partial',
      message: `pick-up approaches=${collected}`,
      facts: { lastPickup: collected },
    };
  },
};

export const flattenAreaSkill: Skill = {
  id: 'flatten-area',
  description: 'Clear a flat platform (creative /fill air + floor) near bot or player',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const size = Math.min(16, Math.max(3, Number(params.size || 7)));
    const floor = String(params.floor || params.material || 'smooth_stone');
    const height = Math.min(8, Math.max(2, Number(params.height || 4)));
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 10) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 12_000,
        retries: 1,
      });
    }
    const base = (player?.position ?? ctx.bot.entity.position).floored();
    const half = Math.floor(size / 2);
    const x1 = base.x - half;
    const z1 = base.z - half;
    const x2 = base.x + half;
    const z2 = base.z + half;
    const yFloor = base.y - 1;
    try {
      await ctx.commands.fillRegion(
        ctx.bot,
        { x1, y1: yFloor + 1, z1, x2, y2: yFloor + height, z2 },
        'air',
        ''
      );
      await ctx.commands.fillRegion(
        ctx.bot,
        { x1, y1: yFloor, z1, x2, y2: yFloor, z2 },
        floor,
        ''
      );
      // Border torches for usability
      try {
        await ctx.commands.setblock(ctx.bot, x1, yFloor + 1, z1, 'torch');
        await ctx.commands.setblock(ctx.bot, x2, yFloor + 1, z2, 'torch');
      } catch {
        /* optional */
      }
      // Stand on the new platform (avoid freefall into void after clear)
      await gotoNear(ctx.bot, base.x + 0.5, yFloor + 1, base.z + 0.5, 1, {
        timeoutMs: 8_000,
        retries: 1,
      });
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (ctx.bot as any).creative?.startFlying?.();
      } catch {
        /* ignore */
      }
      return {
        status: 'success',
        message: `flattened ${size}x${size} floor=${floor} at y=${yFloor}`,
        facts: {
          lastFlat: { x1, y1: yFloor, z1, x2, z2 },
        },
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `flatten: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const patrolSkill: Skill = {
  id: 'patrol',
  description: 'Walk a small square patrol around current position or home',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const radius = Math.min(24, Math.max(4, Number(params.radius || 8)));
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    const origin =
      (ctx.facts.shelterOrigin as { x?: number; y?: number; z?: number; x1?: number; y1?: number; z1?: number } | undefined) ||
      null;
    // Prefer: player position > remembered home > self
    const ox = player?.position.x ?? origin?.x ?? origin?.x1 ?? ctx.bot.entity.position.x;
    const oy = player?.position.y ?? origin?.y ?? origin?.y1 ?? ctx.bot.entity.position.y;
    const oz = player?.position.z ?? origin?.z ?? origin?.z1 ?? ctx.bot.entity.position.z;
    const corners = [
      [ox + radius, oy, oz],
      [ox + radius, oy, oz + radius],
      [ox, oy, oz + radius],
      [ox, oy, oz],
    ];
    let ok = 0;
    for (const [x, y, z] of corners) {
      if (ctx.isCancelled()) break;
      if (countHostiles(ctx.bot, 10) > 0) {
        return {
          status: 'partial',
          message: `patrol interrupted hostiles after ${ok} corners`,
          enqueueFront: [{ skillId: 'fight-hostile', params: { radius: 14, timeoutMs: 10_000 } }],
        };
      }
      const r = await gotoNear(ctx.bot, x, y, z, 2, { timeoutMs: 10_000, retries: 1 });
      if (r.ok) ok += 1;
      else await recoverStuck(ctx.bot);
    }
    return {
      status: ok > 0 ? 'success' : 'failed',
      message: `patrol corners=${ok}/${corners.length}`,
    };
  },
};

export const placeBedSkill: Skill = {
  id: 'place-bed',
  description: 'Place a bed near home/player via setblock (creative) for night sleep',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const color = String(params.color || 'red');
    const bed = color.includes('bed') ? color : `${color}_bed`;
    const player = findPlayerEntity(ctx.bot, undefined, 32);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 6) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 10_000,
        retries: 1,
      });
    }
    const base = (player?.position ?? ctx.bot.entity.position).floored();
    // Prefer inside remembered shelter if available
    const home = ctx.facts.shelterOrigin as
      | { x1?: number; y1?: number; z1?: number; x?: number; y?: number; z?: number }
      | undefined;
    const x = home ? Math.floor(home.x1 ?? home.x ?? base.x) + 1 : base.x + 1;
    const y = home ? Math.floor(home.y1 ?? home.y ?? base.y) + 1 : base.y;
    const z = home ? Math.floor(home.z1 ?? home.z ?? base.z) + 1 : base.z + 1;
    try {
      await ctx.commands.setblock(ctx.bot, x, y, z, bed);
      return {
        status: 'success',
        message: `placed ${bed} at (${x},${y},${z})`,
        facts: { bedPos: { x, y, z } },
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `place-bed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const pillarUpSkill: Skill = {
  id: 'pillar-up',
  description: 'Build a vertical pillar (creative fill) and stand on top — human tower jump feel',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const height = Math.min(20, Math.max(2, Number(params.height || 6)));
    const material = String(params.material || 'cobblestone');
    // Build slightly beside player so we don't pillar into them
    const player = findPlayerEntity(ctx.bot, undefined, 32);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 5) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 10_000,
        retries: 1,
      });
    }
    const p = (player?.position ?? ctx.bot.entity.position).floored();
    const x = p.x + 2;
    const z = p.z;
    const y1 = p.y;
    const y2 = p.y + height - 1;
    try {
      await ctx.commands.fillRegion(
        ctx.bot,
        { x1: x, y1, z1: z, x2: x, y2, z2: z },
        material,
        ''
      );
      await gotoNear(ctx.bot, x + 0.5, y2 + 1, z + 0.5, 1, {
        timeoutMs: 10_000,
        retries: 1,
      });
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (ctx.bot as any).creative?.startFlying?.();
      } catch {
        /* ignore */
      }
      return {
        status: 'success',
        message: `pillar h=${height} ${material} top≈${y2 + 1}`,
        facts: { lastPillar: { x, y: y2, z } },
      };
    } catch (err) {
      return {
        status: 'failed',
        message: `pillar: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const buildStructureSkill: Skill = {
  id: 'build-structure',
  description:
    'Build a preset structure (tower/villa/castle/road/…) via fill templates near player',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const template = String(params.template || params.type || 'hut') as StructureTemplate;
    const player = findPlayerEntity(ctx.bot, undefined, 48);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 10) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 14_000,
        retries: 1,
      });
    }
    const base = (player?.position ?? ctx.bot.entity.position).floored();
    // Offset so we don't bury the player
    const originX = Number(params.x ?? base.x + 3);
    const originY = Number(params.y ?? base.y);
    const originZ = Number(params.z ?? base.z + 3);
    let ops;
    try {
      ops = expandStructure({
        template,
        originX,
        originY,
        originZ,
        size: params.size !== undefined ? Number(params.size) : undefined,
        height: params.height !== undefined ? Number(params.height) : undefined,
        length: params.length !== undefined ? Number(params.length) : undefined,
        material: params.material ? String(params.material) : undefined,
        accent: params.accent ? String(params.accent) : undefined,
        facing: params.facing !== undefined ? Number(params.facing) : undefined,
        style: params.style
          ? (String(params.style) as 'iron' | 'copper' | 'deepslate' | 'gold')
          : undefined,
        quality: params.quality
          ? (String(params.quality) as 'standard' | 'dense' | 'lower-hd')
          : undefined,
      });
    } catch (err) {
      return {
        status: 'failed',
        message: `build-structure: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    let ok = 0;
    let fail = 0;
    for (let i = 0; i < ops.length && !ctx.isCancelled(); i++) {
      const op = ops[i];
      try {
        if (op.kind === 'fill') {
          await ctx.commands.fillRegion(
            ctx.bot,
            { x1: op.x1, y1: op.y1, z1: op.z1, x2: op.x2, y2: op.y2, z2: op.z2 },
            op.block,
            op.mode || ''
          );
        } else {
          await ctx.commands.setblock(ctx.bot, op.x, op.y, op.z, op.block);
        }
        ok += 1;
      } catch {
        fail += 1;
        if (fail > 10) break;
      }
    }

    // Remember structure origin as home-ish if large
    const facts: Record<string, unknown> = {
      lastStructure: { template, originX, originY, originZ, ok, fail },
    };
    if (ok > 5) {
      facts.shelterOrigin = {
        x1: Math.floor(originX),
        y1: Math.floor(originY),
        z1: Math.floor(originZ),
        x: Math.floor(originX),
        y: Math.floor(originY),
        z: Math.floor(originZ),
      };
      facts.hasShelter = true;
    }

    try {
      ctx.bot.chat(`建好了 ${template} (${ok}ops)`);
    } catch {
      /* ignore */
    }

    return {
      status: ok > 0 ? 'success' : 'failed',
      message: `build-structure ${template} ops=${ops.length} ok=${ok} fail=${fail} at (${originX},${originY},${originZ})`,
      facts,
    };
  },
};

export const clearLavaSkill: Skill = {
  id: 'clear-lava',
  description: 'Replace nearby lava with air/water (creative) as hazard cleanup',
  async run(ctx, params): Promise<SkillResult> {
    if (ctx.isCancelled()) return { status: 'cancelled', message: 'cancelled' };
    const r = Math.min(6, Math.max(2, Number(params.radius || 3)));
    const fill = String(params.with || 'air');
    const player = findPlayerEntity(ctx.bot, undefined, 32);
    if (player && player.position.distanceTo(ctx.bot.entity.position) > 8) {
      await gotoNear(ctx.bot, player.position.x, player.position.y, player.position.z, 3, {
        timeoutMs: 10_000,
        retries: 1,
      });
    }
    const p = (player?.position ?? ctx.bot.entity.position).floored();
    try {
      await ctx.commands.fillRegion(
        ctx.bot,
        {
          x1: p.x - r,
          y1: p.y - 2,
          z1: p.z - r,
          x2: p.x + r,
          y2: p.y + 2,
          z2: p.z + r,
        },
        fill,
        'replace lava'
      );
      await ctx.commands.fillRegion(
        ctx.bot,
        {
          x1: p.x - r,
          y1: p.y - 2,
          z1: p.z - r,
          x2: p.x + r,
          y2: p.y + 2,
          z2: p.z + r,
        },
        fill,
        'replace flowing_lava'
      );
      // Also clear fire
      try {
        await ctx.commands.fillRegion(
          ctx.bot,
          {
            x1: p.x - r,
            y1: p.y - 1,
            z1: p.z - r,
            x2: p.x + r,
            y2: p.y + 2,
            z2: p.z + r,
          },
          'air',
          'replace fire'
        );
      } catch {
        /* optional */
      }
      return { status: 'success', message: `clear-lava r=${r} → ${fill}` };
    } catch (err) {
      return {
        status: 'failed',
        message: `clear-lava: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

export const defaultSkills: Skill[] = [
  keepAliveSkill,
  gatherSkill,
  craftSkill,
  ensureItemSkill,
  buildShelterSkill,
  runBatchSkill,
  sleepSkill,
  chestDepositSkill,
  chestWithdrawSkill,
  blueprintSkill,
  exploreSkill,
  minekitSkill,
  followPlayerSkill,
  goToPlayerSkill,
  fightHostileSkill,
  placeLightsSkill,
  sayChatSkill,
  lookAtPlayerSkill,
  equipGearSkill,
  setHomeSkill,
  goHomeSkill,
  digShaftSkill,
  bridgeForwardSkill,
  farmPlotSkill,
  wallRingSkill,
  harvestNearbySkill,
  smeltBasicSkill,
  treeChopSkill,
  watchPlayerSkill,
  reactChatSkill,
  handItemSkill,
  pickUpItemsSkill,
  flattenAreaSkill,
  patrolSkill,
  placeBedSkill,
  pillarUpSkill,
  clearLavaSkill,
  buildStructureSkill,
  markWaypointSkill,
  goWaypointSkill,
];

export function getSkillMap(skills: Skill[] = defaultSkills): Map<string, Skill> {
  return new Map(skills.map((s) => [s.id, s]));
}
