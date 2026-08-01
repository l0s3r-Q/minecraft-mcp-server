import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder } = pathfinderPkg;
import { applyHumanMovements } from './core/pathing.js';
import { PACKAGE_VERSION } from './version.js';

type ConnectionState = 'connected' | 'connecting' | 'disconnected';

export interface BotConfig {
  host: string;
  port: number;
  username: string;
  version?: string;
  auth?: 'offline' | 'microsoft';
}

interface ConnectionCallbacks {
  onLog: (level: string, message: string) => void;
  onChatMessage: (username: string, message: string) => void;
  onDeath?: () => void;
  onHealth?: (health: number, food: number) => void;
}

export class BotConnection {
  private bot: mineflayer.Bot | null = null;
  private state: ConnectionState = 'disconnected';
  private config: BotConfig;
  private callbacks: ConnectionCallbacks;
  private isReconnecting = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly reconnectDelayMs: number;

  constructor(config: BotConfig, callbacks: ConnectionCallbacks, reconnectDelayMs = 2000) {
    this.config = config;
    this.callbacks = callbacks;
    this.reconnectDelayMs = reconnectDelayMs;
  }

  getBot(): mineflayer.Bot | null {
    return this.bot;
  }

  getState(): ConnectionState {
    return this.state;
  }

  getConfig(): BotConfig {
    return this.config;
  }

  isConnected(): boolean {
    return this.state === 'connected';
  }

  connect(): void {
    const version = this.config.version || '1.20.1';
    const auth = this.config.auth === 'microsoft' ? 'microsoft' : 'offline';

    const botOptions: mineflayer.BotOptions = {
      host: this.config.host,
      port: this.config.port,
      username: this.config.username,
      version,
      auth,
      plugins: { pathfinder },
      hideErrors: false,
    };

    this.callbacks.onLog(
      'info',
      `Connecting bot ${this.config.username} → ${this.config.host}:${this.config.port} (version=${version}, auth=${auth})`
    );

    this.bot = mineflayer.createBot(botOptions);
    this.state = 'connecting';
    this.isReconnecting = false;

    this.registerEventHandlers(this.bot);
  }

  private registerEventHandlers(bot: mineflayer.Bot): void {
    bot.once('spawn', async () => {
      this.state = 'connected';
      this.callbacks.onLog('info', 'Bot spawned in world');

      try {
        applyHumanMovements(bot);
      } catch (err) {
        this.callbacks.onLog('warn', `Failed to init pathfinder movements: ${this.formatError(err)}`);
      }

      bot.chat(
        `MCP Pro ${PACKAGE_VERSION} ready — chat: 跟着我 / 护卫我 / 搭石屋 / 巡逻 / 停下`
      );
      this.callbacks.onLog(
        'info',
        `Bot connected. user=${this.config.username} server=${this.config.host}:${this.config.port} negotiatedVersion=${bot.version}`
      );
    });

    bot.on('chat', (username, message) => {
      if (username === bot.username) return;
      this.callbacks.onChatMessage(username, message);
    });

    bot.on('death', () => {
      this.callbacks.onLog('warn', 'Bot died');
      try {
        // Soft auto-respawn for continuous companion play
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const anyBot = bot as any;
        if (typeof anyBot.respawn === 'function') {
          setTimeout(() => {
            try {
              anyBot.respawn();
            } catch {
              /* ignore */
            }
          }, 500);
        }
      } catch {
        /* ignore */
      }
      try {
        this.callbacks.onDeath?.();
      } catch {
        /* ignore */
      }
    });

    bot.on('health', () => {
      try {
        this.callbacks.onHealth?.(bot.health, bot.food);
      } catch {
        /* ignore */
      }
    });

    bot.on('kicked', (reason) => {
      this.callbacks.onLog('error', `Bot was kicked from server: ${this.formatError(reason)}`);
      this.state = 'disconnected';
      try {
        bot.quit();
      } catch {
        /* ignore */
      }
    });

    bot.on('error', (err) => {
      const errorCode = (err as { code?: string }).code || 'Unknown error';
      const errorMsg = err instanceof Error ? err.message : String(err);

      this.callbacks.onLog('error', `Bot error [${errorCode}]: ${errorMsg}`);

      if (errorCode === 'ECONNREFUSED' || errorCode === 'ETIMEDOUT') {
        this.state = 'disconnected';
      }
    });

    bot.on('login', () => {
      this.callbacks.onLog('info', 'Bot logged in successfully');
    });

    bot.on('end', (reason) => {
      this.callbacks.onLog('info', `Bot disconnected: ${this.formatError(reason)}`);

      if (this.state === 'connected') {
        this.state = 'disconnected';
      }

      if (this.bot === bot) {
        try {
          bot.removeAllListeners();
          this.bot = null;
          this.callbacks.onLog('info', 'Bot instance cleaned up after disconnect');
        } catch (err) {
          this.callbacks.onLog('warn', `Error cleaning up bot on end event: ${this.formatError(err)}`);
        }
      }
    });
  }

  attemptReconnect(): void {
    if (this.isReconnecting || this.state === 'connecting') {
      return;
    }

    this.isReconnecting = true;
    this.state = 'connecting';
    this.callbacks.onLog(
      'info',
      `Attempting to reconnect to Minecraft server in ${this.reconnectDelayMs}ms...`
    );

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }

    this.reconnectTimer = setTimeout(() => {
      if (this.bot) {
        try {
          this.bot.removeAllListeners();
          this.bot.quit('Reconnecting...');
          this.callbacks.onLog('info', 'Old bot instance cleaned up');
        } catch (err) {
          this.callbacks.onLog('warn', `Error while cleaning up old bot: ${this.formatError(err)}`);
        }
      }

      this.callbacks.onLog('info', 'Creating new bot instance...');
      this.connect();
    }, this.reconnectDelayMs);
  }

  async checkConnectionAndReconnect(): Promise<{ connected: boolean; message?: string }> {
    const currentState = this.state;
    const versionHint = this.config.version || '1.20.1';

    if (currentState === 'disconnected') {
      this.attemptReconnect();

      const maxWaitTime = this.reconnectDelayMs + 5000;
      const pollInterval = 100;
      const startTime = Date.now();

      while (Date.now() - startTime < maxWaitTime) {
        if (this.state === 'connected') {
          return { connected: true };
        }
        await new Promise((resolve) => setTimeout(resolve, pollInterval));
      }

      const errorMessage =
        `Cannot connect to Minecraft server at ${this.config.host}:${this.config.port}\n\n` +
        `Please ensure:\n` +
        `1. Minecraft world is open to LAN on ${this.config.host}:${this.config.port}\n` +
        `2. Version matches (configured: ${versionHint}; change with --version)\n` +
        `3. Offline/LAN mode is enabled (auth=offline)\n` +
        `4. Cheats enabled if you need /fill commands\n\n` +
        `This is Minecraft MCP Pro (fork). Version is configurable, default 1.20.1.`;

      return { connected: false, message: errorMessage };
    }

    if (currentState === 'connecting') {
      return {
        connected: false,
        message: 'Bot is connecting to the Minecraft server. Please wait a moment and try again.',
      };
    }

    return { connected: true };
  }

  cleanup(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    if (this.bot) {
      try {
        this.bot.quit('Server shutting down');
      } catch (err) {
        this.callbacks.onLog('warn', `Error during cleanup: ${this.formatError(err)}`);
      }
    }
  }

  private formatError(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
}
