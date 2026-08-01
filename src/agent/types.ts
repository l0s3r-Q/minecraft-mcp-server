export type AgentPhase =
  | 'idle'
  | 'planning'
  | 'executing'
  | 'observing'
  | 'success'
  | 'failed'
  | 'cancelled';

export interface AgentObservation {
  health: number;
  food: number;
  x: number;
  y: number;
  z: number;
  gamemode: string;
  inventorySummary: string;
  hostilesNearby: number;
  night: boolean;
  timeOfDay: number;
  nearestPlayer: string | null;
  onGround?: boolean;
  falling?: boolean;
}

export interface SkillResult {
  status: 'success' | 'failed' | 'partial' | 'cancelled';
  message: string;
  facts?: Record<string, unknown>;
  /** Optional steps to inject at front of plan (subgoals) */
  enqueueFront?: PlanStep[];
}

export interface SkillContext {
  bot: import('mineflayer').Bot;
  commands: import('../capabilities/command.js').CommandService;
  queue: import('../core/queue.js').ActionQueue;
  observe: () => AgentObservation;
  isCancelled: () => boolean;
  batchRoot: string;
  /** Read/write shared agent facts */
  facts: Record<string, unknown>;
}

export interface Skill {
  id: string;
  description: string;
  run: (ctx: SkillContext, params: Record<string, unknown>) => Promise<SkillResult>;
}

export interface PlanStep {
  skillId: string;
  params: Record<string, unknown>;
  note?: string;
}

export interface AgentMemory {
  goal: string;
  plan: PlanStep[];
  completed: PlanStep[];
  failures: { action: string; reason: string; at: number }[];
  facts: Record<string, unknown>;
  startedAt: number;
  stepCount: number;
  /** When true, replan companion idle cycle instead of exiting on empty plan */
  companionMode?: boolean;
}

export interface AgentSnapshot {
  phase: AgentPhase;
  goal: string | null;
  stepCount: number;
  maxSteps: number;
  currentSkill: string | null;
  lastMessage: string;
  plan: PlanStep[];
  completed: PlanStep[];
  observation: AgentObservation | null;
  failures: { action: string; reason: string }[];
  companionMode?: boolean;
  /** Durable-ish facts subset for ops (home, waypoints, …) */
  facts?: Record<string, unknown>;
}
