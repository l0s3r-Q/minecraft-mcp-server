import type mineflayer from 'mineflayer';
import type { Entity } from 'prismarine-entity';

export const HOSTILE_NAMES = new Set([
  'zombie',
  'zombie_villager',
  'skeleton',
  'creeper',
  'spider',
  'cave_spider',
  'enderman',
  'witch',
  'drowned',
  'husk',
  'stray',
  'phantom',
  'pillager',
  'vindicator',
  'evoker',
  'ravager',
  'slime',
  'magma_cube',
  'blaze',
  'ghast',
  'silverfish',
  'endermite',
  'warden',
  'hoglin',
  'zoglin',
  'piglin_brute',
]);

export function isHostileEntity(e: Entity | null | undefined, bot: mineflayer.Bot): boolean {
  if (!e || e === bot.entity) return false;
  const name = e.name || '';
  return HOSTILE_NAMES.has(name);
}

export function listHostiles(bot: mineflayer.Bot, radius = 16): Entity[] {
  return Object.values(bot.entities)
    .filter((e) => isHostileEntity(e, bot) && e.position.distanceTo(bot.entity.position) <= radius)
    .sort(
      (a, b) =>
        a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position)
    );
}

export function countHostiles(bot: mineflayer.Bot, radius = 12): number {
  return listHostiles(bot, radius).length;
}

/** Nearby item entities (dropped stacks). */
export function listItemDrops(bot: mineflayer.Bot, radius = 16): Entity[] {
  return Object.values(bot.entities)
    .filter((e) => {
      if (!e || e === bot.entity) return false;
      const n = (e.name || '').toLowerCase();
      // mineflayer: name is usually 'item'
      if (n !== 'item' && n !== 'item_stack' && !n.includes('item')) return false;
      try {
        return e.position.distanceTo(bot.entity.position) <= radius;
      } catch {
        return false;
      }
    })
    .sort(
      (a, b) =>
        a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position)
    );
}

export function findPlayerEntity(
  bot: mineflayer.Bot,
  username?: string,
  maxDistance = 64
): Entity | null {
  const players = Object.values(bot.entities).filter((e) => {
    if (!e || e === bot.entity) return false;
    if (e.type !== 'player') return false;
    if (e.position.distanceTo(bot.entity.position) > maxDistance) return false;
    return true;
  });

  if (username) {
    const target = players.find((e) => e.username === username || e.name === username);
    return target ?? null;
  }

  // Prefer nearest other player
  players.sort(
    (a, b) =>
      a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position)
  );
  return players[0] ?? null;
}

/** Minecraft day time 0-24000; night roughly 13000-23000 */
export function isNightTime(bot: mineflayer.Bot): boolean {
  const t = bot.time?.timeOfDay;
  if (t === undefined || t === null) return false;
  return t >= 12542 && t <= 23460;
}

export function timeOfDay(bot: mineflayer.Bot): number {
  return bot.time?.timeOfDay ?? 0;
}
