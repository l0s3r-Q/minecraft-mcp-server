import type { PlanStep } from './types.js';

/**
 * Rule-based planner: maps natural language goals to skill sequences.
 * Covers Chinese + English keywords for near-human companion behavior.
 */
export function planFromGoal(goal: string): PlanStep[] {
  const g = goal.toLowerCase();
  const steps: PlanStep[] = [];

  const needsSurvival = /生存|survive|饿|吃|血|hostile|zombie|活|保命|危险/.test(g);
  // Avoid treating 搭桥/建农场 as shelter; also skip if a named structure matched
  const needsShelter =
    !/灯塔|城堡|别墅|高塔|箭塔|金字塔|竞技场|喷泉|城墙|埃菲尔|艾菲尔|eiffel|铁塔|lighthouse|castle|villa|tower|pyramid|arena|fountain/.test(
      g
    ) &&
    (/房|屋|shelter|house|窝|小屋|石屋|木屋|基地|据点/.test(g) ||
      /搭\s*(一?个?)?(石|木|小)?(屋|房)/.test(g) ||
      /建\s*(一?个?)?(石|木|小)?(屋|房|基地|据点)/.test(g) ||
      /\bbuild\s+(a\s+)?(house|shelter|base|hut)\b/.test(g));
  const needsWood = /树|wood|log|木|oak|砍/.test(g);
  const needsStone = /石|cobble|stone|圆石/.test(g);
  // Waypoints first — names like 矿洞 must not trigger mining
  const needsMarkWp =
    /记路标|标记点|mark waypoint|记点|设路标/.test(g) ||
    (/路标/.test(g) && /记|标|设|mark/.test(g) && !/去|到|go/.test(g));
  const needsGoWp = /去路标|到路标|go waypoint|回路标/.test(g);
  const isWaypointOnly = needsMarkWp || needsGoWp;

  // Pure 熔炼/smelt should not open dig-shaft just because of 铁矿 wording
  const pureSmelt =
    /熔炼|smelt|冶炼|烧矿|炼铁|炼金|烧铁|烧金|烧\s*矿/.test(g) &&
    !/挖|竖井|shaft|去挖|mine\b/.test(g);
  const isEiffelGoal = /埃菲尔|艾菲尔|eiffel|铁塔/.test(g) && !/灯塔/.test(g);
  const needsMine =
    !isWaypointOnly &&
    !pureSmelt &&
    !isEiffelGoal &&
    /矿|mine|iron|钻石|diamond|煤|coal|挖矿/.test(g);
  const needsExplore =
    !isWaypointOnly && /探索|explore|逛|走走|look around|逛逛/.test(g);
  const needsPatrol = /巡逻|巡视|patrol|守夜|转一圈|站岗巡逻/.test(g);
  const needsFlatten =
    /平整|平地|清场地|flatten|整平|铲平/.test(g) ||
    (/平台/.test(g) && !/大平台|观景台|停机坪|platform/.test(g));
  const needsPickup = /捡|拾取|pick up|loot|收掉落|捡东西|拾物/.test(g);
  const needsBed = /放床|place bed|放张床|摆床|设床/.test(g);
  const needsPillar = /搭柱|pillar|上柱|往上搭|搭高|爬高柱/.test(g);
  const needsClearLava =
    /清岩浆|灭岩浆|clear lava|lava cleanup|岩浆/.test(g) && /清|灭|clear|处理/.test(g);
  // Powerful structure templates (prefer over plain shelter when specific words present)
  type StructHit = {
    template: string;
    size?: number;
    height?: number;
    style?: string;
    quality?: string;
  };
  const structureMatch = ((): StructHit | null => {
    // Eiffel: 1:1 lower-hd / half dense / quarter dense; material style keywords
    if (/埃菲尔|艾菲尔|eiffel|铁塔/.test(g) && !/灯塔/.test(g)) {
      const half = /一半|half|0\.5|缩小|迷你|mini|小一?点|高密|精致半/.test(g);
      const quarter = /四分|0\.25|很小|袖珍/.test(g);
      const style = /铜|氧化|copper/.test(g)
        ? 'copper'
        : /深板岩|深色|deepslate|黑铁/.test(g)
          ? 'deepslate'
          : /金|gold|金色/.test(g)
            ? 'gold'
            : 'iron';
      if (quarter) return { template: 'eiffel', size: 40, height: 100, style, quality: 'dense' };
      if (half) return { template: 'eiffel', size: 72, height: 165, style, quality: 'dense' };
      // full 1:1 — lower-hd focuses detail on base/arches without 100k ops
      return { template: 'eiffel', size: 125, height: 330, style, quality: 'lower-hd' };
    }
    if (/灯塔|lighthouse/.test(g)) return { template: 'lighthouse', height: 22 };
    if (/城堡|castle|要塞|fort/.test(g)) return { template: 'castle', size: 17, height: 9 };
    if (/别墅|villa|大宅|豪宅|manor/.test(g)) return { template: 'villa', size: 13 };
    if (/高塔|箭塔|瞭望|watchtower|tower/.test(g) && !/灯塔|铁塔|eiffel|埃菲尔/.test(g))
      return { template: 'tower', size: 7, height: 5 };
    if (/金字塔|pyramid/.test(g)) return { template: 'pyramid', size: 13 };
    if (/竞技场|角斗场|arena|colosseum/.test(g)) return { template: 'arena', size: 14, height: 5 };
    if (/喷泉|fountain/.test(g)) return { template: 'fountain', size: 7 };
    if (/修路|道路|铺路|road|path\b/.test(g)) return { template: 'road', size: 20, height: 3 };
    if (/楼梯|台阶|stairs|staircase/.test(g) && !/搭柱/.test(g))
      return { template: 'stairs', height: 10 };
    if (/大平台|观景台|platform|停机坪/.test(g)) return { template: 'platform', size: 17 };
    if (/城墙|城防|castle wall/.test(g)) return { template: 'wall', size: 19, height: 5 };
    return null;
  })();
  const needsStructure = Boolean(structureMatch);
  const needsBatch =
    /batch|命令批|fill 文件|command_batches|\.txt|批处理|城市/.test(g);
  const needsCraft =
    !isWaypointOnly && /合成|craft|制作|工具|pickaxe|镐|斧|剑|sword|工作台/.test(g);
  const needsPickaxe =
    !isWaypointOnly &&
    !pureSmelt &&
    !isEiffelGoal &&
    /镐|pickaxe|挖矿|mine|铁|iron|钻石|diamond|煤/.test(g);
  const needsSleep = /睡|睡觉|sleep|过夜|skip night|晚上|上床/.test(g);
  const needsChest = /箱子|chest|存|deposit|取出|withdraw|收拾背包|整理物品/.test(g);
  const needsBlueprint = /蓝图|blueprint|\.json|schematic|按图建造/.test(g);
  // Note: bare 陪我 is companion, not a one-shot follow
  const needsFollow =
    /跟随|跟着|follow|come with|跟我|过来跟着/.test(g) ||
    (/陪我/.test(g) && !/队友|companion|自主|挂机|一直|自己玩|跟真人/.test(g));
  const needsCome = /过来|到我这|come here|come to me|到我身边|过来找我/.test(g);
  const needsFight = /打怪|杀怪|战斗|fight|攻击|清怪|打僵尸|清场/.test(g);
  const needsGuard = /护卫|defend me|guard me|保护我|保镖/.test(g);
  // Avoid 灯塔 (lighthouse) triggering place-lights via bare 灯
  const needsLight =
    !needsStructure &&
    (/照明|火把|torch|亮一点|点灯|place light/.test(g) ||
      (/\b灯\b|点灯|火把/.test(g) && !/灯塔|lighthouse/.test(g)) ||
      (/灯/.test(g) && !/灯塔|lighthouse/.test(g) && /照|亮|点/.test(g)));
  const needsCompanion =
    /陪|companion|自主|一直|挂机|idle loop|自己玩|当队友|跟真人一样/.test(g);
  const needsHome = /回家|回屋|回家了|go home|return home|回基地|回据点/.test(g);
  const needsSetHome = /设家|这里是家|记家|set home|remember home|把这里当家|定家/.test(g);
  const needsBridge = /搭桥|过河|bridge|跨河|过水|架桥/.test(g);
  const needsFarm =
    /农场|种田|farm|种菜|耕地|农田|种小麦|种胡萝卜|种土豆/.test(g) &&
    !/收割|收获|harvest/.test(g);
  // 城墙 → structure wall; 围墙 → wall-ring skill
  const needsWall =
    !needsStructure && /围墙|防护墙|圈地|防御墙|筑墙|\bwall\b/.test(g);
  const needsHarvest = /收割|收获|harvest|收菜|收小麦/.test(g);
  const needsSmelt = /熔炼|烧|smelt|冶炼|烧矿|炼铁/.test(g);
  const needsGreet = /打招呼|问好|say hi|打个招呼|wave|挥手/.test(g);
  const needsGift = /给你|送给|给点|hand me|give me|丢给我|分我/.test(g);

  // Extract optional player name: "跟随 Alice" / "follow Bob"
  const nameMatch = goal.match(/(?:跟随|跟着|follow|找)\s*([A-Za-z0-9_\u4e00-\u9fff]{2,16})/i);
  const playerName = nameMatch?.[1];
  const usernameParam = playerName && !/我|你|他|她|玩家|player/i.test(playerName)
    ? { username: playerName }
    : {};

  if (
    !isWaypointOnly &&
    (needsSurvival ||
      needsShelter ||
      needsWood ||
      needsStone ||
      needsMine ||
      needsPickaxe ||
      needsFight ||
      needsFollow)
  ) {
    steps.push({ skillId: 'keep-alive', params: {}, note: 'instinct' });
  }

  // Pure waypoint ops early so later mine/craft branches don't bloat the plan
  if (needsMarkWp) {
    const wpName =
      goal.match(/(?:路标|点|waypoint)\s*[=:：]?\s*([A-Za-z0-9_\u4e00-\u9fff]{1,16})/i)?.[1] ||
      goal.match(/记路标\s*([A-Za-z0-9_\u4e00-\u9fff]{1,16})/i)?.[1] ||
      'wp';
    steps.push({ skillId: 'mark-waypoint', params: { name: wpName } });
    steps.push({ skillId: 'say-chat', params: { message: `路标 ${wpName} 已记` } });
  }
  if (needsGoWp) {
    const wpName =
      goal.match(/(?:路标|点|waypoint)\s*[=:：]?\s*([A-Za-z0-9_\u4e00-\u9fff]{1,16})/i)?.[1] ||
      goal.match(/去路标\s*([A-Za-z0-9_\u4e00-\u9fff]{1,16})/i)?.[1] ||
      'wp';
    steps.push({ skillId: 'go-waypoint', params: { name: wpName } });
    steps.push({ skillId: 'say-chat', params: { message: `到路标 ${wpName}` } });
  }
  if (isWaypointOnly) {
    return steps;
  }

  if (needsFight) {
    steps.push({ skillId: 'equip-gear', params: {} });
    steps.push({ skillId: 'fight-hostile', params: { radius: 16, timeoutMs: 20_000 } });
  }

  if (needsGuard) {
    steps.push({ skillId: 'equip-gear', params: {} });
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 3 } });
    steps.push({ skillId: 'fight-hostile', params: { radius: 14, timeoutMs: 12_000 } });
    steps.push({
      skillId: 'watch-player',
      params: { ...usernameParam, durationMs: 10_000 },
    });
    steps.push({
      skillId: 'follow-player',
      params: { ...usernameParam, durationMs: 20_000, range: 3 },
    });
    steps.push({ skillId: 'fight-hostile', params: { radius: 14, timeoutMs: 8_000 } });
    steps.push({
      skillId: 'watch-player',
      params: { ...usernameParam, durationMs: 8_000 },
    });
    steps.push({ skillId: 'say-chat', params: { message: '护卫一轮结束，再说护卫我继续' } });
  }

  if (needsCome && !needsFollow) {
    steps.push({ skillId: 'look-at-player', params: { ...usernameParam } });
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 2 } });
    steps.push({ skillId: 'say-chat', params: { message: '到了' } });
  }

  if (needsFollow && !needsCompanion) {
    steps.push({ skillId: 'look-at-player', params: { ...usernameParam } });
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 3 } });
    steps.push({
      skillId: 'follow-player',
      params: { ...usernameParam, durationMs: 25_000, range: 3 },
    });
    steps.push({ skillId: 'say-chat', params: { message: '跟丢了就再叫我' } });
  }

  if (needsLight) {
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 4 } });
    steps.push({ skillId: 'place-lights', params: { count: 6, block: 'torch' } });
  }

  if (needsSetHome) {
    steps.push({ skillId: 'set-home', params: { nearPlayer: false } });
    steps.push({ skillId: 'say-chat', params: { message: '家记好了' } });
  }

  if (needsHome) {
    steps.push({ skillId: 'go-home', params: {} });
  }

  if (needsBridge) {
    steps.push({
      skillId: 'bridge-forward',
      params: { steps: 10, material: 'cobblestone' },
    });
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 4 } });
  }

  if (needsFarm) {
    steps.push({ skillId: 'farm-plot', params: { size: 5, crop: 'wheat' } });
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 4 } });
  }

  if (needsWall) {
    steps.push({
      skillId: 'wall-ring',
      params: { size: 11, height: 3, material: 'cobblestone' },
    });
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 4 } });
  }

  if (needsHarvest) {
    steps.push({ skillId: 'harvest-nearby', params: { maxDistance: 20 } });
  }

  if (needsSmelt) {
    const smeltIn = /gold|金/.test(g)
      ? 'raw_gold'
      : /pork|猪/.test(g)
        ? 'porkchop'
        : /beef|牛/.test(g)
          ? 'beef'
          : 'raw_iron';
    steps.push({
      skillId: 'smelt-basic',
      params: { input: smeltIn, fuel: 'coal', count: 4 },
    });
  }

  if (needsBatch) {
    steps.push({
      skillId: 'run-build-batch',
      params: {},
      note: 'pass filePath or commands via agent-start',
    });
  }

  if (needsBlueprint) {
    steps.push({
      skillId: 'build-blueprint',
      params: {},
      note: 'pass blueprint filePath via agent-start',
    });
  }

  if (needsSleep) {
    steps.push({ skillId: 'sleep-nearby', params: { maxDistance: 16 } });
  }

  if (needsChest) {
    if (/取|withdraw|拿/.test(g)) {
      steps.push({
        skillId: 'chest-withdraw',
        params: { itemName: 'cobblestone', count: 16 },
        note: 'override item via agent params if needed',
      });
    } else {
      steps.push({
        skillId: 'chest-deposit',
        params: {
          all: true,
          keep: ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'bread', 'cooked_beef'],
        },
      });
    }
  }

  if (needsPickaxe || needsMine) {
    steps.push({ skillId: 'prepare-minekit', params: {}, note: 'tool chain' });
  }

  if (needsMine) {
    if (/iron|铁/.test(g)) {
      steps.push({ skillId: 'dig-shaft', params: { depth: 12, blockType: 'iron_ore' } });
      steps.push({ skillId: 'gather-resource', params: { blockType: 'iron_ore', count: 8 } });
    } else if (/coal|煤/.test(g)) {
      steps.push({ skillId: 'dig-shaft', params: { depth: 10, blockType: 'coal_ore' } });
      steps.push({ skillId: 'gather-resource', params: { blockType: 'coal_ore', count: 8 } });
    } else if (/diamond|钻石/.test(g)) {
      steps.push({ skillId: 'dig-shaft', params: { depth: 16, blockType: 'diamond_ore' } });
      steps.push({ skillId: 'gather-resource', params: { blockType: 'diamond_ore', count: 3 } });
    } else {
      steps.push({ skillId: 'dig-shaft', params: { depth: 8, blockType: 'stone' } });
      steps.push({ skillId: 'gather-resource', params: { blockType: 'stone', count: 16 } });
    }
  }

  if (needsWood && !needsShelter && !needsPickaxe) {
    steps.push({ skillId: 'chop-trees', params: { count: 12 } });
    if (needsCraft) {
      steps.push({ skillId: 'craft-recipe', params: { item: 'oak_planks', count: 16 } });
      steps.push({ skillId: 'craft-recipe', params: { item: 'crafting_table', count: 1 } });
    }
  }

  if (needsStone && !needsShelter && !needsMine) {
    steps.push({ skillId: 'ensure-item', params: { item: 'wooden_pickaxe', count: 1 } });
    steps.push({ skillId: 'gather-resource', params: { blockType: 'stone', count: 16 } });
  }

  if (needsShelter) {
    // Prefer command/fill build-shelter (creative) — don't pre-gather/craft
    // (survival fallback inside skill still places from inventory if commands fail)
    if (needsWood || /木/.test(g)) {
      steps.push({
        skillId: 'build-shelter',
        params: { size: 5, material: 'oak_planks' },
      });
    } else if (/dirt|土/.test(g)) {
      steps.push({ skillId: 'build-shelter', params: { size: 5, material: 'dirt' } });
    } else {
      steps.push({
        skillId: 'build-shelter',
        params: {
          size: 5,
          material: /cobble|圆石/.test(g) ? 'cobblestone' : 'stone',
        },
      });
    }
    steps.push({ skillId: 'place-bed', params: { color: 'red' } });
    steps.push({ skillId: 'place-lights', params: { count: 4, block: 'torch' } });
    steps.push({ skillId: 'set-home', params: {} });
    steps.push({ skillId: 'keep-alive', params: {}, note: 'post-build check' });
  }

  if (
    needsCraft &&
    !steps.some((s) => s.skillId === 'craft-recipe' || s.skillId === 'ensure-item')
  ) {
    const item = /pickaxe|镐/.test(g)
      ? 'wooden_pickaxe'
      : /axe|斧/.test(g)
        ? 'wooden_axe'
        : /sword|剑/.test(g)
          ? 'wooden_sword'
          : /工作台|crafting/.test(g)
            ? 'crafting_table'
            : 'stick';
    steps.push({ skillId: 'ensure-item', params: { item, count: 1 } });
  }

  if (needsPatrol) {
    steps.push({ skillId: 'equip-gear', params: {} });
    steps.push({ skillId: 'patrol', params: { radius: 10 } });
    steps.push({ skillId: 'fight-hostile', params: { radius: 14, timeoutMs: 8_000 } });
    steps.push({ skillId: 'patrol', params: { radius: 10 } });
  }

  if (needsFlatten) {
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 4 } });
    steps.push({ skillId: 'flatten-area', params: { size: 9, floor: 'smooth_stone' } });
    steps.push({ skillId: 'place-lights', params: { count: 4, block: 'torch' } });
  }

  if (needsPickup) {
    steps.push({ skillId: 'pick-up-items', params: { radius: 16, max: 10 } });
  }

  if (needsBed) {
    steps.push({ skillId: 'place-bed', params: { color: 'red' } });
    steps.push({ skillId: 'say-chat', params: { message: '床放好了' } });
  }

  if (needsPillar) {
    steps.push({ skillId: 'pillar-up', params: { height: 8, material: 'cobblestone' } });
  }

  if (needsClearLava) {
    steps.push({ skillId: 'clear-lava', params: { radius: 4, with: 'air' } });
  }

  if (needsStructure && structureMatch) {
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 4 } });
    const matOverride = /木|oak|plank/.test(g)
      ? 'oak_planks'
      : /沙|sand/.test(g)
        ? 'sandstone'
        : /石砖|brick/.test(g)
          ? 'stone_bricks'
          : /圆石|cobble/.test(g)
            ? 'cobblestone'
            : undefined;
    steps.push({
      skillId: 'build-structure',
      params: {
        template: structureMatch.template,
        ...(structureMatch.size ? { size: structureMatch.size } : {}),
        ...(structureMatch.height ? { height: structureMatch.height } : {}),
        ...(structureMatch.style ? { style: structureMatch.style } : {}),
        ...(structureMatch.quality ? { quality: structureMatch.quality } : {}),
        ...(matOverride ? { material: matOverride } : {}),
      },
    });
    steps.push({ skillId: 'place-lights', params: { count: 4, block: 'torch' } });
    steps.push({ skillId: 'set-home', params: {} });
    steps.push({ skillId: 'say-chat', params: { message: `${structureMatch.template} 建好了` } });
  }

  if (needsExplore && !needsPatrol) {
    steps.push({ skillId: 'explore-area', params: { radius: 24 } });
    steps.push({ skillId: 'explore-area', params: { radius: 24 } });
  }

  if (needsGreet) {
    steps.push({ skillId: 'look-at-player', params: { ...usernameParam } });
    steps.push({ skillId: 'react-chat', params: { phrase: goal } });
  }

  // Stand-by near player without full companion loop
  if (/待着|别动|站住|stand by|stay here|原地/.test(g) && !needsCompanion && !needsFollow) {
    steps.push({ skillId: 'look-at-player', params: { ...usernameParam } });
    steps.push({
      skillId: 'watch-player',
      params: { ...usernameParam, durationMs: 25_000 },
    });
    steps.push({ skillId: 'say-chat', params: { message: '我在这等着' } });
  }

  if (needsGift) {
    // Best-effort gift item from keywords (creative hand-item can /give if missing)
    const giftItem = /种子|seed/.test(g)
      ? 'wheat_seeds'
      : /圆石|cobble/.test(g)
        ? 'cobblestone'
        : /面包|bread/.test(g)
          ? 'bread'
          : /肉|beef|牛肉/.test(g)
            ? 'cooked_beef'
            : /剑|sword/.test(g)
              ? 'iron_sword'
              : 'wheat_seeds';
    steps.push({ skillId: 'go-to-player', params: { ...usernameParam, range: 2 } });
    steps.push({ skillId: 'hand-item', params: { item: giftItem, count: 1, ...usernameParam } });
    steps.push({ skillId: 'say-chat', params: { message: '请拿好' } });
  }

  // Companion / idle: keep looping light survival + explore + re-approach player
  if (needsCompanion && steps.length < 3) {
    steps.push(...companionIdleCycle());
  }

  if (steps.length === 0) {
    // Unknown goal: approach player and ask — more human than random dirt hut
    steps.push({ skillId: 'keep-alive', params: {} });
    steps.push({ skillId: 'look-at-player', params: {} });
    steps.push({ skillId: 'go-to-player', params: { range: 3 } });
    if (/做|干|任务|goal|帮我|自主/.test(g)) {
      steps.push({
        skillId: 'say-chat',
        params: { message: '可以：跟着我/护卫我/搭石屋/照明/巡逻/设家' },
      });
      steps.push({ skillId: 'watch-player', params: { durationMs: 8_000 } });
    } else {
      steps.push({ skillId: 'react-chat', params: { phrase: goal } });
      steps.push({ skillId: 'explore-area', params: { radius: 10, hops: 1 } });
    }
  }

  return steps;
}

/** One soft cycle for continuous companion mode (re-injected when plan empties). */
export function companionIdleCycle(): PlanStep[] {
  return [
    { skillId: 'keep-alive', params: {}, note: 'companion-cycle' },
    { skillId: 'equip-gear', params: {} },
    { skillId: 'look-at-player', params: {} },
    { skillId: 'go-to-player', params: { range: 4 } },
    { skillId: 'watch-player', params: { durationMs: 5_000 } },
    { skillId: 'follow-player', params: { durationMs: 12_000, range: 3 } },
    { skillId: 'pick-up-items', params: { radius: 10, max: 4 } },
    { skillId: 'explore-area', params: { radius: 10, hops: 2 } },
  ];
}

export function isCompanionGoal(goal: string): boolean {
  return /陪|companion|自主|一直|挂机|idle|当队友|跟真人一样|陪我玩|常驻|loop forever|连续/.test(
    goal.toLowerCase()
  );
}

/**
 * Map in-game chat lines from other players into goals (when listening).
 * Returns null if message is not a bot command / request.
 */
export function goalFromChat(username: string, message: string, botName: string): string | null {
  const text = message.trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const bot = botName.toLowerCase();

  // hard stop (not "别动" stand-by — that maps below)
  if (/^(stop|取消|停下|停止|cancel)[\s!！.。]*$/i.test(text)) return '__cancel__';

  // greetings (short ok)
  if (/^(hi|hello|你好|在吗|嘿|哈喽)[\s!！.。]*$/i.test(text)) {
    return '打招呼';
  }

  // short social / utility without needing bot name
  if (/^(巡逻|巡视|巡逻一圈)[\s!！.。]*$/i.test(text)) return '巡逻一圈';
  if (/^(设家|记家|这里是家)[\s!！.。]*$/i.test(text)) return '设家';
  if (/^(回家)[\s!！.。]*$/i.test(text)) return '回家';
  if (/^(照明|点灯)[\s!！.。]*$/i.test(text)) return '照明';
  if (/^(待着|站住|别动|原地待着)[\s!！.。]*$/i.test(text)) return '待着别动';
  if (/^(捡东西|拾取)[\s!！.。]*$/i.test(text)) return '捡东西';
  if (/^(平整|平地|清场地)[\s!！.。]*$/i.test(text)) return '平整场地';
  if (/^(护卫我|保护我|保镖)[\s!！.。]*$/i.test(text)) return '护卫我';
  if (/^(打怪|清怪|清场)[\s!！.。]*$/i.test(text)) return '打怪清场';
  if (/^(搭石屋|建石屋)[\s!！.。]*$/i.test(text)) return '附近搭一个石屋';
  if (/^(搭桥|过河)[\s!！.。]*$/i.test(text)) return '搭桥过河';
  if (/^(睡觉|过夜|睡吧)[\s!！.。]*$/i.test(text)) return '睡觉';
  if (/^(砍树|去砍树)[\s!！.。]*$/i.test(text)) return '砍树';
  if (/^(建农场|农场)[\s!！.。]*$/i.test(text)) return '建个农场';
  if (/^(围墙|筑墙)[\s!！.。]*$/i.test(text)) return '筑围墙防护';
  if (/^(放床|摆床)[\s!！.。]*$/i.test(text)) return '放张床';
  if (/^(搭柱|往上搭)[\s!！.。]*$/i.test(text)) return '搭柱往上';
  if (/^(清岩浆|灭岩浆)[\s!！.。]*$/i.test(text)) return '清岩浆';
  if (/^(记路标|设路标)[\s!！.。]*$/i.test(text)) return '记路标';
  if (/^(收割|收菜)[\s!！.。]*$/i.test(text)) return '收割小麦';
  if (/^(建塔|高塔|箭塔)[\s!！.。]*$/i.test(text)) return '建一座高塔';
  if (/^(别墅|盖别墅)[\s!！.。]*$/i.test(text)) return '盖别墅';
  if (/^(城堡|修城堡)[\s!！.。]*$/i.test(text)) return '修城堡';
  if (/^(灯塔|建灯塔)[\s!！.。]*$/i.test(text)) return '建灯塔';
  if (/^(修路|铺路)[\s!！.。]*$/i.test(text)) return '修路';

  const addressed =
    lower.includes(bot) ||
    lower.startsWith('bot') ||
    lower.startsWith('trae') ||
    /^(跟|来|帮|做|搭|建|砍|挖|打|睡|存|取|走|停|过|护|巡|照|捡|平)/.test(text) ||
    /^(follow|come|build|mine|fight|sleep|stop|go|guard|patrol)/i.test(text);

  // Require address or clear action intent for short messages
  if (!addressed && text.length < 2) return null;
  if (!addressed && text.length < 4 && !/帮|请|要|去/.test(text)) return null;

  // strip bot name prefix
  let goal = text
    .replace(new RegExp(botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), '')
    .replace(/^[,:：\s@]+/, '')
    .trim();
  if (!goal) goal = text;

  if (/^(hi|hello|你好|在吗|嘿)[\s!！.。]*$/i.test(goal)) {
    return '打招呼';
  }

  return goal;
}
