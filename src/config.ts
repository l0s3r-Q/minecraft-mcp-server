import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import path from 'node:path';
import {
  DEFAULT_COMMAND_BLACKLIST,
  DEFAULT_COMMAND_WHITELIST,
} from './core/command-guard.js';

export type CapabilityFlag =
  | 'baseline'
  | 'command'
  | 'build'
  | 'survival'
  | 'agent';

export interface ServerConfig {
  host: string;
  port: number;
  username: string;
  /** Minecraft protocol/data version; not hard-pinned. Default 1.20.1 */
  version: string;
  /** offline for cracked/LAN; microsoft reserved */
  auth: 'offline' | 'microsoft';
  capabilities: Set<CapabilityFlag>;
  batchRoot: string;
  actionDelayMs: number;
  agentEnabled: boolean;
  commandWhitelist: string[];
  commandBlacklist: string[];
  maxAgentSteps: number;
  agentTimeoutMs: number;
}

function parseList(value: string | undefined, fallback: readonly string[]): string[] {
  if (!value || !value.trim()) return [...fallback];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseCapabilities(value: string | undefined): Set<CapabilityFlag> {
  const all: CapabilityFlag[] = ['baseline', 'command', 'build', 'survival', 'agent'];
  if (!value || value === 'all') {
    return new Set(all);
  }
  const set = new Set<CapabilityFlag>();
  for (const part of value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if ((all as string[]).includes(part)) {
      set.add(part as CapabilityFlag);
    }
  }
  if (set.size === 0) {
    return new Set(all);
  }
  // baseline always on if anything is on
  set.add('baseline');
  return set;
}

export function parseConfig(argv: string[] = hideBin(process.argv)): ServerConfig {
  const raw = yargs(argv)
    .scriptName('minecraft-mcp-server')
    .exitProcess(false)
    // Free the "version" flag for Minecraft protocol version (not npm package version)
    .version(false)
    .option('host', {
      type: 'string',
      description: 'Minecraft server host',
      default: process.env.MC_HOST || 'localhost',
    })
    .option('port', {
      type: 'number',
      description: 'Minecraft server port',
      default: Number(process.env.MC_PORT || 25565),
    })
    .option('username', {
      type: 'string',
      description: 'Bot username (offline)',
      default: process.env.MC_USERNAME || 'LLMBot',
    })
    .option('version', {
      type: 'string',
      description: 'Minecraft version for Mineflayer (configurable, not hard-pinned)',
      default: process.env.MC_VERSION || '1.20.1',
    })
    .option('auth', {
      type: 'string',
      choices: ['offline', 'microsoft'] as const,
      description: 'Authentication mode',
      default: (process.env.MC_AUTH as 'offline' | 'microsoft') || 'offline',
    })
    .option('capabilities', {
      type: 'string',
      description: 'Comma list or "all": baseline,command,build,survival,agent',
      default: process.env.MC_CAPS || 'all',
    })
    .option('batch-root', {
      type: 'string',
      description: 'Root directory allowed for run-command-batch file paths',
      default: process.env.MC_BATCH_ROOT || path.resolve(process.cwd(), '..'),
    })
    .option('action-delay-ms', {
      type: 'number',
      description: 'Delay between batched commands (ms)',
      default: Number(process.env.MC_ACTION_DELAY_MS || 50),
    })
    .option('agent', {
      type: 'boolean',
      description: 'Enable autonomous agent tools',
      default: process.env.MC_AGENT !== 'false',
    })
    .option('command-whitelist', {
      type: 'string',
      description: 'Comma-separated extra/override whitelist (replaces default if set)',
    })
    .option('command-blacklist', {
      type: 'string',
      description: 'Comma-separated extra blacklist merged with defaults',
    })
    .option('max-agent-steps', {
      type: 'number',
      // Companion loops need more headroom; cancel still works anytime
      default: Number(process.env.MC_MAX_AGENT_STEPS || 300),
    })
    .option('agent-timeout-ms', {
      type: 'number',
      default: Number(process.env.MC_AGENT_TIMEOUT_MS || 3_600_000),
    })
    .help()
    .alias('help', 'h')
    .parseSync();

  const whitelist = raw['command-whitelist']
    ? parseList(raw['command-whitelist'] as string, DEFAULT_COMMAND_WHITELIST)
    : [...DEFAULT_COMMAND_WHITELIST];

  const blacklist = [
    ...DEFAULT_COMMAND_BLACKLIST,
    ...parseList(raw['command-blacklist'] as string | undefined, []),
  ];

  const capabilities = parseCapabilities(raw.capabilities as string);
  if (raw.agent === false) {
    capabilities.delete('agent');
  }

  return {
    host: raw.host as string,
    port: raw.port as number,
    username: raw.username as string,
    version: raw.version as string,
    auth: raw.auth as 'offline' | 'microsoft',
    capabilities,
    batchRoot: path.resolve(raw['batch-root'] as string),
    actionDelayMs: raw['action-delay-ms'] as number,
    agentEnabled: capabilities.has('agent'),
    commandWhitelist: whitelist,
    commandBlacklist: [...new Set(blacklist.map((s) => s.toLowerCase()))],
    maxAgentSteps: raw['max-agent-steps'] as number,
    agentTimeoutMs: raw['agent-timeout-ms'] as number,
  };
}
