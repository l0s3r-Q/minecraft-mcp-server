import { z } from 'zod';
import { ToolFactory } from '../tool-factory.js';
import type { AgentLoop } from '../agent/loop.js';
import { PRO_TAG } from '../version.js';

export function registerAgentTools(factory: ToolFactory, agent: AgentLoop): void {
  factory.registerTool(
    'agent-start',
    'Start autonomous agent loop (near-human). Examples: "附近搭石屋", "跟着我", "护卫我", "过来", "打怪", "打招呼", "准备木镐去挖矿", "照明". In-game chat also drives goals when enabled.',
    {
      goal: z.string().min(1).describe('Natural language goal'),
      material: z.string().optional().describe('Override shelter material'),
      size: z.coerce.number().optional().describe('Override shelter size'),
      username: z.string().optional().describe('Player name for follow/go-to'),
      durationMs: z.coerce.number().optional().describe('Follow duration ms'),
      companion: z
        .boolean()
        .optional()
        .describe('Continuous teammate mode: replan idle cycles until cancel'),
      commands: z.array(z.string()).optional().describe('Optional command batch to run as a skill'),
      filePath: z
        .string()
        .optional()
        .describe('Batch file relative to batch-root for run-build-batch skill'),
    },
    async ({ goal, material, size, username, durationMs, companion, commands, filePath }) => {
      const extra: Record<string, unknown> = {};
      if (material) extra.material = material;
      if (size !== undefined) extra.size = size;
      if (username) extra.username = username;
      if (durationMs !== undefined) extra.durationMs = durationMs;
      if (companion) extra.companion = true;
      if (commands) extra.commands = commands;
      if (filePath) extra.filePath = filePath;
      try {
        const msg = await agent.start(goal, extra);
        return factory.createResponse(msg);
      } catch (err) {
        return factory.createErrorResponse(err instanceof Error ? err : String(err));
      }
    }
  );

  factory.registerTool(
    'agent-companion',
    'Start continuous near-human companion mode (follow / keep-alive / explore cycles until agent-cancel). Chat still works.',
    {
      username: z.string().optional().describe('Player to stick with'),
      goal: z.string().optional().describe('Optional flavor goal text'),
    },
    async ({ username, goal }) => {
      const g = goal || '当队友陪我 自主挂机';
      try {
        const msg = await agent.start(g, {
          companion: true,
          forever: true,
          ...(username ? { username } : {}),
        });
        return factory.createResponse(msg);
      } catch (err) {
        return factory.createErrorResponse(err instanceof Error ? err : String(err));
      }
    }
  );

  factory.registerTool(
    'agent-cancel',
    'Cancel the running autonomous agent and clear the action queue cancel flag path',
    {},
    async () => {
      const msg = agent.cancel();
      return factory.createResponse(msg);
    }
  );

  factory.registerTool(
    'agent-wait',
    'Poll agent until terminal phase (success/failed/cancelled/idle) or timeout. Useful for autonomous goals.',
    {
      timeoutMs: z.coerce.number().int().min(1000).max(3_600_000).optional(),
      pollMs: z.coerce.number().int().min(200).max(10_000).optional(),
    },
    async ({ timeoutMs = 120_000, pollMs = 1000 }) => {
      const start = Date.now();
      const terminal = new Set(['success', 'failed', 'cancelled', 'idle']);
      while (Date.now() - start < timeoutMs) {
        const s = agent.getSnapshot();
        if (terminal.has(s.phase) && s.phase !== 'idle') {
          return factory.createResponse(
            `agent-wait done phase=${s.phase} steps=${s.stepCount} last=${s.lastMessage}`
          );
        }
        if (s.phase === 'idle' && !s.goal) {
          return factory.createResponse('agent-wait: agent idle (no goal)');
        }
        await new Promise((r) => setTimeout(r, pollMs));
      }
      const s = agent.getSnapshot();
      return factory.createResponse(
        `agent-wait timeout phase=${s.phase} steps=${s.stepCount} last=${s.lastMessage}`
      );
    }
  );

  factory.registerTool(
    'agent-status',
    'Get autonomous agent phase, plan, progress, and last observation',
    {},
    async () => {
      const s = agent.getSnapshot();
      const plan = s.plan
        .map((p, i) => `  pending ${i + 1}. ${p.skillId} ${JSON.stringify(p.params)}`)
        .join('\n');
      const done = s.completed.map((p, i) => `  done ${i + 1}. ${p.skillId}`).join('\n');
      const fails = s.failures
        .slice(-5)
        .map((f) => `  ${f.action}: ${f.reason}`)
        .join('\n');
      const obs = s.observation
        ? `obs: hp=${s.observation.health} food=${s.observation.food} hostiles=${s.observation.hostilesNearby} night=${s.observation.night} time=${s.observation.timeOfDay} player=${s.observation.nearestPlayer ?? 'none'} pos=(${s.observation.x.toFixed(1)},${s.observation.y.toFixed(1)},${s.observation.z.toFixed(1)}) gm=${s.observation.gamemode} ground=${s.observation.onGround ?? '?'} fall=${s.observation.falling ?? false}\ninv: ${s.observation.inventorySummary}`
        : 'obs: none';
      return factory.createResponse(
        [
          `phase=${s.phase}`,
          `goal=${s.goal ?? 'none'}`,
          `steps=${s.stepCount}/${s.maxSteps}`,
          `currentSkill=${s.currentSkill ?? 'none'}`,
          `companion=${Boolean(s.companionMode)}`,
          `pro=${PRO_TAG}`,
          `last=${s.lastMessage}`,
          obs,
          'plan:',
          plan || '  (empty)',
          'completed:',
          done || '  (none)',
          'recentFailures:',
          fails || '  (none)',
        ].join('\n')
      );
    }
  );

  factory.registerTool(
    'agent-chat-control',
    'Enable/disable in-game chat → autonomous goals (default on).',
    {
      enabled: z.boolean().describe('true = listen to player chat as goals'),
    },
    async ({ enabled }) => {
      agent.setChatControl(enabled);
      return factory.createResponse(`chat-control=${enabled}`);
    }
  );

  factory.registerTool(
    'agent-memory',
    'Show durable agent memory (home, waypoints, last facts) from the live agent snapshot + store seed.',
    {},
    async () => {
      const s = agent.getSnapshot();
      const facts = s.facts || {};
      const lines = [
        `phase=${s.phase}`,
        `goal=${s.goal ?? 'none'}`,
        `companion=${Boolean(s.companionMode)}`,
        `pro=${PRO_TAG}`,
        `facts=${JSON.stringify(facts)}`,
        `last=${s.lastMessage}`,
      ];
      return factory.createResponse(lines.join('\n'));
    }
  );
}
