#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { setupStdioFiltering } from './stdio-filter.js';
import { log } from './logger.js';
import { parseConfig } from './config.js';
import { BotConnection } from './bot-connection.js';
import { ToolFactory } from './tool-factory.js';
import { MessageStore } from './message-store.js';
import { ActionQueue } from './core/queue.js';
import { MemoryStore } from './core/memory-store.js';
import { CommandService } from './capabilities/command.js';
import { AgentLoop } from './agent/loop.js';
import { registerPositionTools } from './tools/position-tools.js';
import { registerInventoryTools } from './tools/inventory-tools.js';
import { registerBlockTools } from './tools/block-tools.js';
import { registerEntityTools } from './tools/entity-tools.js';
import { registerChatTools } from './tools/chat-tools.js';
import { registerFlightTools } from './tools/flight-tools.js';
import { registerGameStateTools } from './tools/gamestate-tools.js';
import { registerCraftingTools } from './tools/crafting-tools.js';
import { registerFurnaceTools } from './tools/furnace-tools.js';
import { registerCommandTools } from './tools/command-tools.js';
import { registerBuildTools } from './tools/build-tools.js';
import { registerBlueprintTools } from './tools/blueprint-tools.js';
import { registerSurvivalTools } from './tools/survival-tools.js';
import { registerStorageTools } from './tools/storage-tools.js';
import { registerSocialTools } from './tools/social-tools.js';
import { registerAgentTools } from './tools/agent-tools.js';
import { PACKAGE_VERSION } from './version.js';

setupStdioFiltering();

process.on('unhandledRejection', (reason) => {
  log('error', `Unhandled rejection: ${reason}`);
});

process.on('uncaughtException', (error) => {
  log('error', `Uncaught exception: ${error}`);
});

async function main() {
  const config = parseConfig();
  const messageStore = new MessageStore();
  const queue = new ActionQueue();

  const memoryStore = new MemoryStore(config.batchRoot, config.username);

  // Agent is created after connection callbacks need a stable reference;
  // use a holder so death/chat can call into agent once ready.
  let agentRef: AgentLoop | null = null;

  const connection = new BotConnection(
    {
      host: config.host,
      port: config.port,
      username: config.username,
      version: config.version,
      auth: config.auth,
    },
    {
      onLog: log,
      onChatMessage: (username, message) => messageStore.addMessage(username, message),
      onDeath: () => {
        log('warn', 'Death event → recover after respawn');
        setTimeout(() => {
          const a = agentRef;
          if (!a) return;
          // Always try to recover: cancel current work then go home / rejoin
          try {
            if (a.isRunning()) a.cancel();
          } catch {
            /* ignore */
          }
          setTimeout(() => {
            // Prefer rejoin player if companion-ish death; else go home
            const snap = a.getSnapshot();
            const goal =
              snap.companionMode || /跟|护卫|陪|companion/i.test(String(snap.goal || ''))
                ? '过来'
                : '回家';
            void a
              .start(goal, {})
              .then((m) => log('info', `post-death: ${m.split('\n')[0]}`))
              .catch((e) => log('warn', `post-death start failed: ${e}`));
          }, 1200);
        }, 2000);
      },
      onHealth: (health, food) => {
        if (health <= 6 || food <= 4) {
          log('warn', `Low vitals health=${health} food=${food}`);
        }
      },
    }
  );

  connection.connect();

  const commands = new CommandService({
    queue,
    guard: {
      whitelist: config.commandWhitelist,
      blacklist: config.commandBlacklist,
    },
    actionDelayMs: config.actionDelayMs,
  });

  const agent = new AgentLoop({
    getBot: () => connection.getBot(),
    commands,
    queue,
    maxSteps: config.maxAgentSteps,
    timeoutMs: config.agentTimeoutMs,
    batchRoot: config.batchRoot,
    botUsername: config.username,
    memoryStore,
  });
  agentRef = agent;

  // In-game chat → agent goals (near-human companion)
  messageStore.addListener((username, content) => {
    const result = agent.onChatMessage(username, content);
    if (result !== 'ignored' && result !== 'ignored self' && result !== 'chat-control off') {
      log('info', `chat→agent ${username}: ${result}`);
    }
  });

  const server = new McpServer({
    name: 'minecraft-mcp-server-pro',
    version: PACKAGE_VERSION,
  });

  const factory = new ToolFactory(server, connection);
  const getBot = () => connection.getBot()!;

  // Baseline (upstream)
  if (config.capabilities.has('baseline')) {
    registerPositionTools(factory, getBot);
    registerInventoryTools(factory, getBot);
    registerBlockTools(factory, getBot);
    registerEntityTools(factory, getBot);
    registerChatTools(factory, getBot, messageStore);
    registerFlightTools(factory, getBot);
    registerGameStateTools(factory, getBot);
    registerCraftingTools(factory, getBot);
    registerFurnaceTools(factory, getBot);
  }

  if (config.capabilities.has('command')) {
    registerCommandTools(factory, getBot, commands);
  }

  if (config.capabilities.has('build')) {
    registerBuildTools(factory, getBot, {
      commands,
      queue,
      batchRoot: config.batchRoot,
      guard: {
        whitelist: config.commandWhitelist,
        blacklist: config.commandBlacklist,
      },
      actionDelayMs: config.actionDelayMs,
    });
    registerBlueprintTools(factory, getBot, commands, queue, config.batchRoot);
  }

  if (config.capabilities.has('survival')) {
    registerSurvivalTools(factory, getBot, queue);
    registerStorageTools(factory, getBot, queue);
    registerSocialTools(factory, getBot, queue);
  }

  if (config.capabilities.has('agent') && config.agentEnabled) {
    registerAgentTools(factory, agent);
  }

  log(
    'info',
    `MCP Pro ready. version=${config.version} caps=${[...config.capabilities].join(',')} batchRoot=${config.batchRoot}`
  );

  process.stdin.on('end', () => {
    agent.cancel();
    connection.cleanup();
    log('info', 'MCP Client has disconnected. Shutting down...');
    process.exit(0);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  log('error', `Fatal error in main(): ${error}`);
  process.exit(1);
});
