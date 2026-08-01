import type mineflayer from 'mineflayer';
import type { CommandService } from '../capabilities/command.js';
import type { ActionQueue } from '../core/queue.js';
import {
  countHostiles,
  findPlayerEntity,
  isNightTime,
  timeOfDay,
} from '../core/entities.js';
import type { MemoryStore } from '../core/memory-store.js';
import { log } from '../logger.js';
import { getSkillMap, defaultSkills } from './skills.js';
import {
  companionIdleCycle,
  goalFromChat,
  isCompanionGoal,
  planFromGoal,
} from './planner.js';
import type {
  AgentMemory,
  AgentObservation,
  AgentPhase,
  AgentSnapshot,
  PlanStep,
  SkillContext,
} from './types.js';

export interface AgentLoopOptions {
  getBot: () => mineflayer.Bot | null;
  commands: CommandService;
  queue: ActionQueue;
  maxSteps: number;
  timeoutMs: number;
  batchRoot: string;
  /** Bot username for chat address matching */
  botUsername?: string;
  memoryStore?: MemoryStore;
}

export class AgentLoop {
  private phase: AgentPhase = 'idle';
  private memory: AgentMemory | null = null;
  private currentSkill: string | null = null;
  private lastMessage = 'Agent idle';
  private lastObservation: AgentObservation | null = null;
  private runningPromise: Promise<void> | null = null;
  private cancelFlag = false;
  private readonly skills = getSkillMap(defaultSkills);
  /** When true, chat from other players can start/cancel goals */
  private chatControl = true;
  private lastChatGoalAt = 0;
  /** Per-run budget (companion can raise without mutating base options forever) */
  private runMaxSteps = 200;
  private runTimeoutMs = 120_000;

  constructor(private options: AgentLoopOptions) {
    this.runMaxSteps = options.maxSteps;
    this.runTimeoutMs = options.timeoutMs;
  }

  setChatControl(enabled: boolean): void {
    this.chatControl = enabled;
  }

  /**
   * Handle an in-game chat line (from MessageStore).
   * Returns a short status string for logging/tools.
   */
  onChatMessage(username: string, content: string): string {
    if (!this.chatControl) return 'chat-control off';
    const bot = this.options.getBot();
    const botName = this.options.botUsername || bot?.username || 'TraeBot';
    if (username === botName) return 'ignored self';

    const mapped = goalFromChat(username, content, botName);
    if (!mapped) return 'ignored';

    if (mapped === '__cancel__') {
      this.cancel();
      try {
        bot?.chat('好的，停下了');
      } catch {
        /* ignore */
      }
      return 'cancelled via chat';
    }

    // debounce chat goals
    if (Date.now() - this.lastChatGoalAt < 1500) return 'debounced';
    this.lastChatGoalAt = Date.now();

    // greet shortcut (fast path without full agent plan)
    if (mapped === '打招呼' || /^say hi/i.test(mapped)) {
      if (bot) {
        try {
          const p = findPlayerEntity(bot, username, 48);
          if (p) {
            void bot.lookAt(p.position.offset(0, p.height * 0.9, 0));
          }
        } catch {
          /* ignore */
        }
        try {
          bot.chat(`你好 ${username}`);
        } catch {
          /* ignore */
        }
      }
      return `greeted ${username}`;
    }

    if (this.isRunning()) {
      // Inject high-priority replan: cancel soft and start new goal after
      log('info', `Chat goal while running: ${mapped} from ${username}`);
      this.cancelFlag = true;
      this.options.queue.cancel();
      // After current loop winds down, start new goal
      void (async () => {
        try {
          await this.runningPromise;
        } catch {
          /* ignore */
        }
        this.options.queue.forceReset();
        try {
          bot?.chat(`收到，去做: ${mapped.slice(0, 40)}`);
        } catch {
          /* ignore */
        }
        try {
          await this.start(mapped, {});
        } catch (err) {
          log('error', `chat replan failed: ${err}`);
        }
      })();
      return `replanning → ${mapped}`;
    }

    void this.start(mapped, {})
      .then((msg) => {
        log('info', `Chat started goal: ${msg.split('\n')[0]}`);
        try {
          bot?.chat(`收到，开始: ${mapped.slice(0, 40)}`);
        } catch {
          /* ignore */
        }
      })
      .catch((err) => log('error', `chat start failed: ${err}`));
    return `started → ${mapped}`;
  }

  getSnapshot(): AgentSnapshot {
    const rawFacts = {
      ...(this.options.memoryStore?.getAll() ?? {}),
      ...(this.memory?.facts ?? {}),
    };
    // Only surface durable / ops-relevant keys
    const keep = [
      'shelterOrigin',
      'hasShelter',
      'homeName',
      'waypoints',
      'bedPos',
      'lastFlat',
      'lastPillar',
      'lastMinePos',
      'hasFarm',
      'farmOrigin',
      'lastFollowTarget',
    ];
    const facts: Record<string, unknown> = {};
    for (const k of keep) {
      if (rawFacts[k] !== undefined) facts[k] = rawFacts[k];
    }
    return {
      phase: this.phase,
      goal: this.memory?.goal ?? null,
      stepCount: this.memory?.stepCount ?? 0,
      maxSteps: this.runMaxSteps,
      currentSkill: this.currentSkill,
      lastMessage: this.lastMessage,
      plan: this.memory?.plan ?? [],
      completed: this.memory?.completed ?? [],
      observation: this.lastObservation,
      failures: (this.memory?.failures ?? []).map((f) => ({
        action: f.action,
        reason: f.reason,
      })),
      companionMode: Boolean(this.memory?.companionMode),
      facts,
    };
  }

  isRunning(): boolean {
    return this.phase === 'planning' || this.phase === 'executing' || this.phase === 'observing';
  }

    cancel(): string {
    this.cancelFlag = true;
    this.options.queue.cancel();
    this.options.queue.forceReset();
    // Drop companion mode so cancel is a true stop (not soft replan)
    if (this.memory) {
      this.memory.companionMode = false;
      this.memory.plan = [];
    }
    if (this.isRunning()) {
      this.phase = 'cancelled';
      this.lastMessage = 'Cancel requested';
    } else {
      this.phase = 'idle';
      this.lastMessage = 'Queue force-reset; agent idle';
    }
    this.currentSkill = null;
    return this.lastMessage;
  }

  async start(goal: string, extraParams: Record<string, unknown> = {}): Promise<string> {
    if (this.isRunning()) {
      throw new Error('Agent already running; call agent-cancel first');
    }

    const bot = this.options.getBot();
    if (!bot) throw new Error('Bot not connected');

    this.cancelFlag = false;
    this.options.queue.resetCancel();
    this.phase = 'planning';

    let plan = planFromGoal(goal);

    // Special: pure greet
    if (/^say hi/i.test(goal)) {
      plan = [{ skillId: 'say-chat', params: { message: '你好！' } }];
    }

    if (Array.isArray(extraParams.commands) || extraParams.filePath) {
      const filePath = extraParams.filePath ? String(extraParams.filePath) : '';
      const isBlueprint =
        Boolean(extraParams.blueprint) ||
        /\.json$/i.test(filePath) ||
        plan.some((s) => s.skillId === 'build-blueprint');

      if (isBlueprint && filePath) {
        const bpParams = { filePath };
        if (plan.some((s) => s.skillId === 'build-blueprint')) {
          plan = plan.map((s) =>
            s.skillId === 'build-blueprint' ? { ...s, params: { ...s.params, ...bpParams } } : s
          );
        } else {
          plan.unshift({ skillId: 'build-blueprint', params: bpParams });
        }
      } else {
        const batchParams: Record<string, unknown> = {};
        if (Array.isArray(extraParams.commands)) batchParams.commands = extraParams.commands;
        if (filePath) batchParams.filePath = filePath;

        const hasBatch = plan.some((s) => s.skillId === 'run-build-batch');
        if (hasBatch) {
          plan = plan.map((s) =>
            s.skillId === 'run-build-batch' ? { ...s, params: { ...s.params, ...batchParams } } : s
          );
        } else {
          plan.unshift({ skillId: 'run-build-batch', params: batchParams });
        }
      }
    }

    if (extraParams.material || extraParams.size) {
      plan = plan.map((s) =>
        s.skillId === 'build-shelter'
          ? {
              ...s,
              params: {
                ...s.params,
                ...(extraParams.material ? { material: extraParams.material } : {}),
                ...(extraParams.size ? { size: extraParams.size } : {}),
              },
            }
          : s
      );
    }

    if (extraParams.username) {
      plan = plan.map((s) =>
        s.skillId === 'follow-player' || s.skillId === 'go-to-player'
          ? { ...s, params: { ...s.params, username: extraParams.username } }
          : s
      );
    }

    if (extraParams.durationMs) {
      plan = plan.map((s) =>
        s.skillId === 'follow-player'
          ? { ...s, params: { ...s.params, durationMs: extraParams.durationMs } }
          : s
      );
    }

    const companionMode =
      Boolean(extraParams.companion) || isCompanionGoal(goal) || Boolean(extraParams.forever);

    // Companion runs longer by default via soft cycles; still bound by maxSteps/timeout
    if (companionMode && plan.length === 0) {
      plan = companionIdleCycle();
    }
    if (companionMode && !plan.some((s) => s.skillId === 'follow-player')) {
      plan.push(...companionIdleCycle());
    }
    // Per-run budget: companion gets longer soft cycles; normal goals reset to base
    this.runMaxSteps = companionMode
      ? Math.max(this.options.maxSteps, 400)
      : this.options.maxSteps;
    this.runTimeoutMs = companionMode
      ? Math.max(this.options.timeoutMs, 30 * 60_000)
      : this.options.timeoutMs;

    const seedFacts: Record<string, unknown> = {
      companionMode,
      ...(this.options.memoryStore?.getAll() ?? {}),
    };

    this.memory = {
      goal,
      plan,
      completed: [],
      failures: [],
      facts: seedFacts,
      startedAt: Date.now(),
      stepCount: 0,
      companionMode,
    };
    this.lastMessage = `Planned ${plan.length} steps for: ${goal}${companionMode ? ' [companion]' : ''}`;

    this.runningPromise = this.runLoop().finally(() => {
      this.runningPromise = null;
      this.options.queue.resetCancel();
    });

    return (
      this.lastMessage +
      `\nPlan:\n${plan.map((s, i) => `${i + 1}. ${s.skillId} ${JSON.stringify(s.params)}`).join('\n')}`
    );
  }

  private isInventoryNearFull(bot: mineflayer.Bot | null): boolean {
    if (!bot) return false;
    try {
      const empty = bot.inventory.emptySlotCount?.() ?? 0;
      // prismarine-windows may expose emptySlotCount as number property or method
      const emptyCount =
        typeof empty === 'number'
          ? empty
          : bot.inventory.slots.filter((s) => s === null).length;
      return emptyCount <= 2;
    } catch {
      const used = bot.inventory.items().length;
      return used >= 32;
    }
  }

  private observe(): AgentObservation {
    const bot = this.options.getBot();
    if (!bot) {
      return {
        health: 0,
        food: 0,
        x: 0,
        y: 0,
        z: 0,
        gamemode: 'unknown',
        inventorySummary: 'no bot',
        hostilesNearby: 0,
        night: false,
        timeOfDay: 0,
        nearestPlayer: null,
      };
    }
    const inv = bot.inventory
      .items()
      .slice(0, 12)
      .map((i) => `${i.name}x${i.count}`)
      .join(', ');

    const nearest = findPlayerEntity(bot, undefined, 64);

    const vel = bot.entity.velocity;
    const obs: AgentObservation = {
      health: bot.health,
      food: bot.food,
      x: bot.entity.position.x,
      y: bot.entity.position.y,
      z: bot.entity.position.z,
      gamemode: bot.game?.gameMode ?? 'unknown',
      inventorySummary: inv || '(empty)',
      hostilesNearby: countHostiles(bot, 12),
      night: isNightTime(bot),
      timeOfDay: timeOfDay(bot),
      nearestPlayer: nearest?.username || nearest?.name || null,
      onGround: Boolean(bot.entity.onGround),
      falling: Boolean(vel && vel.y < -0.35),
    };
    this.lastObservation = obs;
    return obs;
  }

  private async runLoop(): Promise<void> {
    const started = Date.now();
    try {
      while (this.memory && this.memory.plan.length > 0) {
        if (this.cancelFlag) {
          this.phase = 'cancelled';
          this.lastMessage = 'Agent cancelled';
          return;
        }
        if (Date.now() - started > this.runTimeoutMs) {
          this.phase = 'failed';
          this.lastMessage = 'Agent timeout';
          return;
        }
        if (this.memory.stepCount >= this.runMaxSteps) {
          this.phase = 'failed';
          this.lastMessage = `Max steps ${this.runMaxSteps} reached`;
          return;
        }

        const obs = this.observe();
        this.phase = 'observing';
        const liveBot = this.options.getBot();

        // Instinct interrupts (do not consume plan step permanently beyond keep-alive)
        if (
          obs.food <= 6 ||
          obs.health <= 8 ||
          obs.hostilesNearby > 0 ||
          obs.falling
        ) {
          await this.executeStep({
            skillId: 'keep-alive',
            params: {},
            note: 'instinct-interrupt',
          });
        }

        // Periodic keep-alive even when healthy (hazard / freefall / stuck)
        const nowTick = Date.now();
        const lastKa = Number(this.memory.facts.lastKeepAliveAt || 0);
        if (nowTick - lastKa > 12_000 && !this.cancelFlag) {
          this.memory.facts.lastKeepAliveAt = nowTick;
          await this.executeStep({
            skillId: 'keep-alive',
            params: {},
            note: 'periodic-keepalive',
          });
        }

        // Stay near player for companion OR social goals (follow/guard/come)
        const socialStick =
          this.memory.companionMode ||
          /跟着|跟随|护卫|保护|过来|companion|follow|guard/i.test(
            this.memory.goal || ''
          );
        if (
          socialStick &&
          obs.nearestPlayer &&
          liveBot?.entity?.position &&
          !this.cancelFlag
        ) {
          try {
            const pe = liveBot.players?.[obs.nearestPlayer]?.entity;
            if (pe?.position) {
              const d = pe.position.distanceTo(liveBot.entity.position);
              const dy = Math.abs(pe.position.y - liveBot.entity.position.y);
              if (d > 12 || dy >= 4) {
                await this.executeStep({
                  skillId: 'go-to-player',
                  params: { username: obs.nearestPlayer, range: 3 },
                  note: 'social-rejoin',
                });
              }
            }
          } catch {
            /* ignore */
          }
        }

        if (obs.night && obs.gamemode !== 'creative' && !this.memory.facts.sleptThisNight) {
          await this.executeStep({
            skillId: 'sleep-nearby',
            params: { maxDistance: 20 },
            note: 'night-instinct',
          });
        } else if (
          this.isInventoryNearFull(liveBot) &&
          obs.gamemode !== 'creative'
        ) {
          // Human-like: dump extras when nearly full (survival only)
          await this.executeStep({
            skillId: 'chest-deposit',
            params: {
              all: true,
              keep: [
                'wooden_pickaxe',
                'stone_pickaxe',
                'iron_pickaxe',
                'wooden_sword',
                'stone_sword',
                'iron_sword',
                'bread',
                'cooked_beef',
                'torch',
                'crafting_table',
              ],
            },
            note: 'inventory-full-instinct',
          });
        }

        if (this.cancelFlag) {
          this.phase = 'cancelled';
          this.lastMessage = 'Agent cancelled';
          return;
        }

        if (this.memory.plan.length === 0) {
          if (this.memory.companionMode && !this.cancelFlag) {
            // Soft replan: keep acting like a teammate until cancel/timeout/maxSteps
            const cycle = companionIdleCycle();
            this.memory.plan.push(...cycle);
            this.lastMessage = `Companion replan +${cycle.length} steps`;
            log('info', this.lastMessage);
            // small pause so we don't spin CPU
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          break;
        }
        const step = this.memory.plan.shift()!;
        await this.executeStep(step);
      }

      if (this.cancelFlag) {
        this.phase = 'cancelled';
        this.lastMessage = 'Agent cancelled';
      } else {
        this.phase = 'success';
        this.lastMessage = `Goal complete: ${this.memory?.goal}`;
        // After any goal: soft keep-alive (freefall / hazard cleanup)
        try {
          await this.executeStep({
            skillId: 'keep-alive',
            params: {},
            note: 'post-goal',
          });
        } catch {
          /* ignore */
        }
        // Social goals: rejoin player if we drifted away building/mining
        try {
          const g = this.memory?.goal || '';
          if (/跟|护卫|过来|搭|建|农场|围墙|桥|照明|挖|砍/i.test(g)) {
            const bot = this.options.getBot();
            const p = bot ? findPlayerEntity(bot, undefined, 64) : null;
            if (bot && p && p.position.distanceTo(bot.entity.position) > 8) {
              await this.executeStep({
                skillId: 'go-to-player',
                params: { range: 3 },
                note: 'post-goal-rejoin',
              });
            }
          }
        } catch {
          /* ignore */
        }
        // Human-like completion ack (skip spam for pure companion cycles)
        try {
          const bot = this.options.getBot();
          const g = this.memory?.goal || '';
          if (bot && g && !isCompanionGoal(g)) {
            bot.chat(`搞定: ${g.slice(0, 28)}`);
          }
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      this.phase = 'failed';
      this.lastMessage = err instanceof Error ? err.message : String(err);
      log('error', `Agent loop error: ${this.lastMessage}`);
      try {
        this.options.getBot()?.chat(`失败: ${this.lastMessage.slice(0, 40)}`);
      } catch {
        /* ignore */
      }
    }
  }

  private async executeStep(step: PlanStep): Promise<void> {
    if (!this.memory) return;
    const bot = this.options.getBot();
    if (!bot) throw new Error('Bot disconnected during agent run');

    const skill = this.skills.get(step.skillId);
    if (!skill) {
      this.memory.failures.push({
        action: step.skillId,
        reason: 'unknown skill',
        at: Date.now(),
      });
      this.lastMessage = `Unknown skill ${step.skillId}`;
      return;
    }

    this.phase = 'executing';
    this.currentSkill = step.skillId;
    this.memory.stepCount += 1;
    this.lastMessage = `Executing ${step.skillId}...`;
    log('info', `Agent step ${this.memory.stepCount}: ${step.skillId}`);
    // Occasional progress chat so humans see the bot "thinking out loud"
    if (this.memory.stepCount === 1 || this.memory.stepCount % 5 === 0) {
      try {
        bot.chat(`[${this.memory.stepCount}] ${step.skillId}`);
      } catch {
        /* ignore */
      }
    }

    const ctx: SkillContext = {
      bot,
      commands: this.options.commands,
      queue: this.options.queue,
      observe: () => this.observe(),
      isCancelled: () => this.cancelFlag || this.options.queue.isCancelled(),
      batchRoot: this.options.batchRoot,
      facts: this.memory.facts,
    };

    try {
      const result = await skill.run(ctx, step.params);
      this.lastMessage = result.message;
      if (result.facts) {
        Object.assign(this.memory.facts, result.facts);
        this.options.memoryStore?.merge(result.facts);
      }
      if (result.enqueueFront && result.enqueueFront.length > 0) {
        this.memory.plan.unshift(...result.enqueueFront);
        this.lastMessage += ` | enqueued ${result.enqueueFront.length} substeps`;
      }
      if (result.status === 'success' || result.status === 'partial') {
        this.memory.completed.push(step);
      } else if (result.status === 'cancelled') {
        this.cancelFlag = true;
      } else {
        this.memory.failures.push({
          action: step.skillId,
          reason: result.message,
          at: Date.now(),
        });
        const sameFails = this.memory.failures.filter((f) => f.action === step.skillId).length;
        if (sameFails < 3 && step.skillId !== 'keep-alive' && !result.enqueueFront) {
          this.memory.plan.unshift({ skillId: 'keep-alive', params: {}, note: 'after-failure' });
        }
        // Path/social skills: one creative re-approach before giving up the rest of the plan
        if (
          sameFails < 2 &&
          (step.skillId === 'go-to-player' || step.skillId === 'follow-player') &&
          /path|timed out|stopped|failed/i.test(result.message)
        ) {
          this.memory.plan.unshift({
            skillId: 'go-to-player',
            params: { ...(step.params || {}), range: Number(step.params?.range || 3) + 1 },
            note: 'path-retry',
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.memory.failures.push({ action: step.skillId, reason: msg, at: Date.now() });
      this.lastMessage = msg;
    } finally {
      this.currentSkill = null;
    }
  }
}
