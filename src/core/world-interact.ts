import type mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';

const BED_NAMES = new Set([
  'white_bed',
  'orange_bed',
  'magenta_bed',
  'light_blue_bed',
  'yellow_bed',
  'lime_bed',
  'pink_bed',
  'gray_bed',
  'light_gray_bed',
  'cyan_bed',
  'purple_bed',
  'blue_bed',
  'brown_bed',
  'green_bed',
  'red_bed',
  'black_bed',
  'bed',
]);

const CHEST_NAMES = new Set(['chest', 'trapped_chest', 'ender_chest', 'barrel']);

type ChestWindow = {
  close: () => void;
  deposit?: (itemType: number, metadata: number | null, count: number) => Promise<void>;
  withdraw?: (itemType: number, metadata: number | null, count: number) => Promise<void>;
  containerItems?: () => { name: string; type: number; count: number }[];
};

export async function sleepNearby(bot: mineflayer.Bot, maxDistance = 16): Promise<string> {
  const bed = bot.findBlock({
    matching: (b) => BED_NAMES.has(b.name),
    maxDistance,
  });
  if (!bed) {
    throw new Error('No bed nearby');
  }
  await bot.pathfinder.goto(
    new goals.GoalNear(bed.position.x, bed.position.y, bed.position.z, 1)
  );
  await bot.sleep(bed);
  return `slept in ${bed.name} at (${bed.position.x}, ${bed.position.y}, ${bed.position.z})`;
}

export async function openNearbyChest(bot: mineflayer.Bot, maxDistance = 16) {
  const chest = bot.findBlock({
    matching: (b) => CHEST_NAMES.has(b.name),
    maxDistance,
  });
  if (!chest) throw new Error('No chest/barrel nearby');
  await bot.pathfinder.goto(
    new goals.GoalNear(chest.position.x, chest.position.y, chest.position.z, 2)
  );
  const window = (await bot.openChest(chest)) as unknown as ChestWindow;
  return { chest, window };
}

export async function depositToChest(
  bot: mineflayer.Bot,
  itemName?: string,
  count?: number,
  maxDistance = 16
): Promise<string> {
  const { window, chest } = await openNearbyChest(bot, maxDistance);
  try {
    if (typeof window.deposit !== 'function') {
      throw new Error('Chest deposit API unavailable in this Mineflayer version');
    }
    const items = bot.inventory.items().filter((i) => (itemName ? i.name === itemName : true));
    if (items.length === 0) return 'nothing to deposit';

    let moved = 0;
    for (const item of items) {
      if (count !== undefined && moved >= count) break;
      const n = count !== undefined ? Math.min(count - moved, item.count) : item.count;
      if (n <= 0) continue;
      await window.deposit(item.type, null, n);
      moved += n;
    }
    return `deposited ${moved} items into ${chest.name}${itemName ? ` (${itemName})` : ''}`;
  } finally {
    window.close();
  }
}

export async function withdrawFromChest(
  bot: mineflayer.Bot,
  itemName: string,
  count = 1,
  maxDistance = 16
): Promise<string> {
  const { window, chest } = await openNearbyChest(bot, maxDistance);
  try {
    if (typeof window.withdraw !== 'function') {
      throw new Error('Chest withdraw API unavailable');
    }
    const containerItems = window.containerItems?.() ?? [];
    const found = containerItems.find((i) => i.name === itemName);
    if (!found) {
      return `no ${itemName} in ${chest.name}`;
    }
    const n = Math.min(count, found.count);
    await window.withdraw(found.type, null, n);
    return `withdrew ${n}x ${itemName} from ${chest.name}`;
  } finally {
    window.close();
  }
}

export async function depositAllExcept(
  bot: mineflayer.Bot,
  keep: string[] = [],
  maxDistance = 16
): Promise<string> {
  const keepSet = new Set(keep.map((k) => k.toLowerCase()));
  const { window, chest } = await openNearbyChest(bot, maxDistance);
  try {
    if (typeof window.deposit !== 'function') {
      throw new Error('Chest deposit API unavailable');
    }
    let moved = 0;
    for (const item of bot.inventory.items()) {
      if (keepSet.has(item.name.toLowerCase())) continue;
      await window.deposit(item.type, null, item.count);
      moved += item.count;
    }
    return `deposited ${moved} items (kept ${keep.join(',') || 'none'}) into ${chest.name}`;
  } finally {
    window.close();
  }
}

/** Used only to silence unused import if minecraft-data needed later */
void minecraftData;
