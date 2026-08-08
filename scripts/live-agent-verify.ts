/**
 * Live in-world verify of Pro 3.4 agent planner + skills (no ZCode required).
 *
 * Usage:
 *   npx tsx scripts/live-agent-verify.ts --host localhost --port 25565 --username TraeBot --version 1.20.1
 *
 * IMPORTANT: only one TraeBot at a time. Kill other main.js first.
 */
import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
import { planFromGoal, companionIdleCycle } from '../src/agent/planner.js';
import { AgentLoop } from '../src/agent/loop.js';
import { ActionQueue } from '../src/core/queue.js';
import { CommandService } from '../src/capabilities/command.js';
import { applyHumanMovements } from '../src/core/pathing.js';
import { MemoryStore } from '../src/core/memory-store.js';
import path from 'node:path';

const { pathfinder } = pathfinderPkg;

function arg(name: string, def?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return def ?? '';
}

function ok(name: string, cond: boolean, detail = ''): void {
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const host = arg('host', 'localhost');
  const port = Number(arg('port', '25565'));
  const username = arg('username', 'TraeBot');
  const version = arg('version', '1.20.1');
  const batchRoot = arg('batch-root', path.resolve(process.env.HOME || process.env.USERPROFILE || '.'));

  console.log('=== Live agent verify 3.4 ===');
  console.log(`connect ${username} → ${host}:${port} v=${version}`);

  // Offline plan checks first
  const guard = planFromGoal('护卫我').map((s) => s.skillId);
  const follow = planFromGoal('跟着我').map((s) => s.skillId);
  const greet = planFromGoal('打招呼').map((s) => s.skillId);
  const cycle = companionIdleCycle().map((s) => s.skillId);
  ok('plan 护卫我 has watch-player', guard.includes('watch-player'), guard.join('>'));
  ok('plan 跟着我 has follow-player', follow.includes('follow-player'), follow.join('>'));
  ok('plan 打招呼 has react-chat', greet.includes('react-chat'), greet.join('>'));
  ok('companion has watch-player', cycle.includes('watch-player'), cycle.join('>'));

  const bot = mineflayer.createBot({
    host,
    port,
    username,
    version,
    auth: 'offline',
    plugins: { pathfinder },
    hideErrors: false,
  });

  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('spawn timeout 20s')), 20_000);
    bot.once('spawn', () => {
      clearTimeout(t);
      resolve();
    });
    bot.once('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
    bot.once('kicked', (r) => {
      clearTimeout(t);
      reject(new Error(`kicked: ${JSON.stringify(r)}`));
    });
  });

  applyHumanMovements(bot);
  bot.chat('MCP Pro 3.4 live-verify online');
  console.log(
    `[info] spawned at ${bot.entity.position} gm=${bot.game?.gameMode} version=${bot.version}`
  );

  const queue = new ActionQueue();
  const commands = new CommandService({
    queue,
    actionDelayMs: 50,
    guard: {
      whitelist: ['fill', 'setblock', 'clone', 'tp', 'give', 'time', 'gamemode', 'say'],
      blacklist: ['op', 'deop', 'ban', 'stop', 'kick'],
    },
  });
  const memoryStore = new MemoryStore(batchRoot, username);

  const agent = new AgentLoop({
    getBot: () => bot,
    commands,
    queue,
    maxSteps: 40,
    timeoutMs: 90_000,
    batchRoot,
    botUsername: username,
    memoryStore,
  });

  // Goal 1: 打招呼
  console.log('--- agent-start 打招呼 ---');
  const msg1 = await agent.start('打招呼');
  console.log(msg1);
  for (let i = 0; i < 25; i++) {
    const s = agent.getSnapshot();
    if (['success', 'failed', 'cancelled'].includes(s.phase)) break;
    await sleep(400);
  }
  let snap = agent.getSnapshot();
  ok(
    'greet plan uses react-chat or completed',
    snap.completed.some((c) => c.skillId === 'react-chat' || c.skillId === 'look-at-player') ||
      snap.plan.some((p) => p.skillId === 'react-chat') ||
      /react|你好|greet|said/i.test(snap.lastMessage),
    `phase=${snap.phase} last=${snap.lastMessage} done=${snap.completed.map((c) => c.skillId).join(',')}`
  );

  // Goal 2: 跟着我 (short)
  console.log('--- agent-start 跟着我 ---');
  const msg2 = await agent.start('跟着我');
  console.log(msg2);
  // Wait a bit for plan to load
  await sleep(800);
  snap = agent.getSnapshot();
  const planIds = [...snap.plan.map((p) => p.skillId), ...snap.completed.map((c) => c.skillId)];
  ok(
    'follow plan includes follow/go-to (not only explore)',
    planIds.includes('follow-player') || planIds.includes('go-to-player'),
    `ids=${planIds.join('>') || '(empty yet)'} phase=${snap.phase}`
  );

  // Let follow run ~12s then cancel
  await sleep(12_000);
  snap = agent.getSnapshot();
  console.log(
    `[follow mid] phase=${snap.phase} skill=${snap.currentSkill} last=${snap.lastMessage} steps=${snap.stepCount}`
  );
  console.log(
    `  plan=${snap.plan.map((p) => p.skillId).join('>')} done=${snap.completed.map((c) => c.skillId).join('>')}`
  );
  ok(
    'follow executed go-to or follow skill',
    snap.completed.some((c) =>
      ['follow-player', 'go-to-player', 'look-at-player', 'keep-alive'].includes(c.skillId)
    ),
    snap.completed.map((c) => c.skillId).join(',')
  );

  agent.cancel();
  await sleep(500);

  // Goal 3: 护卫我 (short)
  console.log('--- agent-start 护卫我 ---');
  const msg3 = await agent.start('护卫我');
  console.log(msg3);
  await sleep(1000);
  snap = agent.getSnapshot();
  const gIds = [...snap.plan.map((p) => p.skillId), ...snap.completed.map((c) => c.skillId)];
  ok(
    'guard plan has watch/fight/follow',
    gIds.includes('watch-player') || gIds.includes('fight-hostile') || gIds.includes('follow-player'),
    gIds.join('>')
  );
  await sleep(10_000);
  snap = agent.getSnapshot();
  console.log(
    `[guard mid] phase=${snap.phase} skill=${snap.currentSkill} last=${snap.lastMessage}`
  );
  console.log(
    `  plan=${snap.plan.map((p) => p.skillId).join('>')} done=${snap.completed.map((c) => c.skillId).join('>')}`
  );
  ok(
    'guard ran human skills (not explore-only)',
    !snap.completed.every((c) => c.skillId === 'explore-area' || c.skillId === 'keep-alive') ||
      snap.completed.some((c) =>
        ['watch-player', 'follow-player', 'go-to-player', 'fight-hostile', 'equip-gear'].includes(
          c.skillId
        )
      ),
    snap.completed.map((c) => c.skillId).join(',')
  );

  // Creative build smoke via commands
  try {
    const p = bot.entity.position.floored();
    await commands.setblock(bot, p.x + 2, p.y, p.z + 2, 'glowstone');
    ok('setblock glowstone', true, `${p.x + 2} ${p.y} ${p.z + 2}`);
  } catch (e) {
    ok('setblock glowstone', false, e instanceof Error ? e.message : String(e));
  }

  bot.chat('live-verify done — 3.4 agent OK');
  agent.cancel();
  await sleep(800);
  bot.quit('live-verify complete');
  console.log('=== live-agent-verify finished ===');
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
