import type mineflayer from 'mineflayer';
import minecraftData from 'minecraft-data';

export function countItem(bot: mineflayer.Bot, name: string): number {
  const n = name.toLowerCase();
  return bot.inventory
    .items()
    .filter((i) => i.name.toLowerCase() === n)
    .reduce((sum, i) => sum + i.count, 0);
}

export function findItem(bot: mineflayer.Bot, name: string) {
  const n = name.toLowerCase();
  return bot.inventory.items().find((i) => i.name.toLowerCase() === n) ?? null;
}

/** Prefer netherite > diamond > iron > stone > wooden > gold for the tool class */
export function bestToolForBlock(bot: mineflayer.Bot, blockName: string): string | null {
  const b = blockName.toLowerCase();
  const isLog = b.includes('log') || b.includes('stem') || b === 'bamboo';
  const isDirt =
    b.includes('dirt') || b.includes('grass') || b.includes('sand') || b.includes('gravel');
  const isOreOrStone =
    b.includes('ore') ||
    b.includes('stone') ||
    b.includes('cobble') ||
    b.includes('deepslate') ||
    b.includes('netherrack') ||
    b.includes('obsidian');

  const tiers = ['netherite', 'diamond', 'iron', 'stone', 'wooden', 'golden'];
  let kind: 'axe' | 'shovel' | 'pickaxe' | 'any' = 'any';
  if (isLog) kind = 'axe';
  else if (isDirt) kind = 'shovel';
  else if (isOreOrStone) kind = 'pickaxe';

  if (kind === 'any') return null;

  for (const tier of tiers) {
    const name = `${tier}_${kind}`;
    if (countItem(bot, name) > 0) return name;
  }
  return null;
}

export async function equipBestToolFor(bot: mineflayer.Bot, blockName: string): Promise<string> {
  const tool = bestToolForBlock(bot, blockName);
  if (!tool) return 'no suitable tool';
  const item = findItem(bot, tool);
  if (!item) return 'no suitable tool';
  await bot.equip(item, 'hand');
  return `equipped ${tool}`;
}

export function findNearbyCraftingTableBlock(bot: mineflayer.Bot) {
  try {
    const mcData = minecraftData(bot.version);
    const id = mcData.blocksByName.crafting_table?.id;
    if (id === undefined) return null;
    return bot.findBlock({ matching: id, maxDistance: 16 });
  } catch {
    return null;
  }
}

/**
 * Try inventory craft, then nearby crafting table.
 */
export async function tryCraft(
  bot: mineflayer.Bot,
  itemName: string,
  count = 1
): Promise<{ ok: boolean; message: string }> {
  const mcData = minecraftData(bot.version);
  const item = mcData.itemsByName[itemName];
  if (!item) return { ok: false, message: `unknown item ${itemName}` };

  const table = findNearbyCraftingTableBlock(bot);
  const recipesInv = bot.recipesFor(item.id, null, 1, null);
  const recipesTable = table ? bot.recipesFor(item.id, null, 1, table) : [];

  const recipe = recipesInv[0] ?? recipesTable[0];
  const useTable = recipesInv[0] ? undefined : table ?? undefined;

  if (!recipe) {
    return {
      ok: false,
      message: `no craftable recipe for ${itemName} (need materials or crafting_table nearby)`,
    };
  }

  try {
    await bot.craft(recipe, count, useTable);
    return { ok: true, message: `crafted ${count}x ${itemName}` };
  } catch (err) {
    return {
      ok: false,
      message: `craft failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Map common resources to harvestable blocks */
export const RESOURCE_BLOCKS: Record<string, string[]> = {
  oak_log: ['oak_log'],
  birch_log: ['birch_log'],
  spruce_log: ['spruce_log'],
  wood: ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log'],
  cobblestone: ['stone', 'cobblestone'],
  stone: ['stone'],
  coal: ['coal_ore', 'deepslate_coal_ore'],
  iron: ['iron_ore', 'deepslate_iron_ore'],
  dirt: ['dirt', 'grass_block'],
  sand: ['sand'],
  iron_ore: ['iron_ore', 'deepslate_iron_ore'],
  coal_ore: ['coal_ore', 'deepslate_coal_ore'],
  diamond_ore: ['diamond_ore', 'deepslate_diamond_ore'],
};

export function resolveGatherBlocks(query: string): string[] {
  const q = query.toLowerCase().replace(/^minecraft:/, '');
  if (RESOURCE_BLOCKS[q]) return RESOURCE_BLOCKS[q];
  for (const [k, v] of Object.entries(RESOURCE_BLOCKS)) {
    if (q.includes(k) || k.includes(q)) return v;
  }
  return [q];
}
