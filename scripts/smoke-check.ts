/**
 * Offline + optional LAN smoke checks for Minecraft MCP Pro.
 *
 * Usage:
 *   npx tsx scripts/smoke-check.ts
 *   npx tsx scripts/smoke-check.ts --host localhost --port 25565 --version 1.20.1
 *
 * Without a running LAN world, connection checks fail soft and unit-level checks still run.
 */
import net from 'node:net';
import { expandBlueprint } from '../src/core/blueprint.js';
import { checkCommand } from '../src/core/command-guard.js';
import { splitFillVolume } from '../src/core/fill-split.js';
import { planFromGoal } from '../src/agent/planner.js';
import { parseConfig } from '../src/config.js';

function ok(name: string, cond: boolean, detail = ''): void {
  const mark = cond ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) process.exitCode = 1;
}

async function portOpen(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (v: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => done(true));
    socket.on('timeout', () => done(false));
    socket.on('error', () => done(false));
  });
}

async function main() {
  console.log('=== Minecraft MCP Pro smoke-check ===');

  const cfg = parseConfig(process.argv.slice(2));
  ok('config.version defaultable', Boolean(cfg.version), cfg.version);
  ok('config.auth offline', cfg.auth === 'offline' || cfg.auth === 'microsoft', cfg.auth);
  ok('config has command cap', cfg.capabilities.has('command'));
  ok('config has agent cap', cfg.capabilities.has('agent'));

  const fill = splitFillVolume({ x1: 0, y1: 0, z1: 0, x2: 99, y2: 9, z2: 99 });
  ok('fill-split chunks', fill.length > 1 && fill.every((c) => c.volume <= 32768), `${fill.length} chunks`);

  ok('command whitelist fill', checkCommand('/fill 0 0 0 1 1 1 stone').allowed);
  ok('command blacklist op', !checkCommand('/op Steve').allowed);

  const hut = expandBlueprint({
    palette: { C: 'cobblestone' },
    layers: ['CCC', 'C.C', 'CCC'],
  });
  ok('blueprint expand', hut.length === 8, `${hut.length} blocks`);

  const plan = planFromGoal('附近搭石屋然后睡觉');
  ok(
    'planner shelter+sleep',
    plan.some((s) => s.skillId === 'build-shelter') && plan.some((s) => s.skillId === 'sleep-nearby'),
    plan.map((s) => s.skillId).join(' > ')
  );

  const open = await portOpen(cfg.host, cfg.port);
  ok(
    `LAN port ${cfg.host}:${cfg.port}`,
    open,
    open ? 'open (start MCP and join)' : 'closed — open Minecraft LAN when ready'
  );

  console.log('=== done ===');
  if (process.exitCode) {
    console.log('Some checks failed (LAN closed is OK until you open the game).');
  } else {
    console.log('All checks passed.');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
