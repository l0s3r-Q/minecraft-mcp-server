export const DEFAULT_COMMAND_WHITELIST = [
  'fill',
  'setblock',
  'clone',
  'summon',
  'tp',
  'teleport',
  'gamemode',
  'time',
  'weather',
  'give',
  'clear',
  'difficulty',
  'effect',
  'enchant',
  'item',
  'loot',
  'place',
  'playsound',
  'particle',
  'title',
  'say',
  'tellraw',
  'kill',
  'xp',
  'experience',
  'recipe',
  'function',
  'data',
  'execute',
] as const;

export const DEFAULT_COMMAND_BLACKLIST = [
  'op',
  'deop',
  'ban',
  'ban-ip',
  'pardon',
  'pardon-ip',
  'stop',
  'restart',
  'whitelist',
  'save-all',
  'save-on',
  'save-off',
  'publish',
  'reload',
  'kick',
] as const;

export interface CommandGuardOptions {
  whitelist?: string[];
  blacklist?: string[];
  /** Reject kill/clear with @a by default */
  rejectBroadSelectors?: boolean;
}

export interface CommandCheckResult {
  allowed: boolean;
  reason?: string;
  commandName?: string;
  normalized: string;
}

export function normalizeCommand(raw: string): string {
  let s = raw.trim();
  if (!s.startsWith('/')) {
    s = `/${s}`;
  }
  return s;
}

export function extractCommandName(normalized: string): string {
  const body = normalized.startsWith('/') ? normalized.slice(1) : normalized;
  const first = body.split(/\s+/)[0] ?? '';
  return first.toLowerCase();
}

export function checkCommand(raw: string, options: CommandGuardOptions = {}): CommandCheckResult {
  const normalized = normalizeCommand(raw);
  if (normalized === '/' || normalized.length < 2) {
    return { allowed: false, reason: 'Empty command', normalized };
  }

  const commandName = extractCommandName(normalized);
  const whitelist = (options.whitelist ?? [...DEFAULT_COMMAND_WHITELIST]).map((c) => c.toLowerCase());
  const blacklist = (options.blacklist ?? [...DEFAULT_COMMAND_BLACKLIST]).map((c) => c.toLowerCase());
  const rejectBroad = options.rejectBroadSelectors !== false;

  if (blacklist.includes(commandName)) {
    return {
      allowed: false,
      reason: `Command "${commandName}" is blacklisted`,
      commandName,
      normalized,
    };
  }

  if (!whitelist.includes(commandName)) {
    return {
      allowed: false,
      reason: `Command "${commandName}" is not in the whitelist`,
      commandName,
      normalized,
    };
  }

  if (rejectBroad) {
    // Hard-deny mass-destructive patterns
    if (/\bkill\s+@a\b/i.test(normalized) || /\bclear\s+@a\b/i.test(normalized)) {
      return {
        allowed: false,
        reason: 'Broad selector @a with kill/clear is forbidden',
        commandName,
        normalized,
      };
    }
  }

  return { allowed: true, commandName, normalized };
}
