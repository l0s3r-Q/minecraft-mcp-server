import test from 'ava';
import { parseConfig } from '../src/config.js';

test('parseConfig returns default values', (t) => {
  const config = parseConfig([]);

  t.is(config.host, 'localhost');
  t.is(config.port, 25565);
  t.is(config.username, 'LLMBot');
  t.is(config.version, '1.20.1');
  t.is(config.auth, 'offline');
  t.true(config.capabilities.has('baseline'));
  t.true(config.capabilities.has('command'));
  t.true(config.capabilities.has('agent'));
});

test('parseConfig parses custom host', (t) => {
  const config = parseConfig(['--host', 'example.com']);
  t.is(config.host, 'example.com');
});

test('parseConfig parses custom port', (t) => {
  const config = parseConfig(['--port', '12345']);
  t.is(config.port, 12345);
});

test('parseConfig parses custom username', (t) => {
  const config = parseConfig(['--username', 'CustomBot']);
  t.is(config.username, 'CustomBot');
});

test('parseConfig parses version', (t) => {
  const config = parseConfig(['--version', '1.20.4']);
  t.is(config.version, '1.20.4');
});

test('parseConfig parses all custom options', (t) => {
  const config = parseConfig([
    '--host',
    'server.net',
    '--port',
    '9999',
    '--username',
    'TestBot',
    '--version',
    '1.21.1',
  ]);

  t.is(config.host, 'server.net');
  t.is(config.port, 9999);
  t.is(config.username, 'TestBot');
  t.is(config.version, '1.21.1');
});

test('parseConfig handles numeric port as number type', (t) => {
  const config = parseConfig(['--port', '30000']);
  t.is(typeof config.port, 'number');
  t.is(config.port, 30000);
});

test('parseConfig can disable agent via --no-agent', (t) => {
  const config = parseConfig(['--no-agent']);
  t.false(config.capabilities.has('agent'));
  t.false(config.agentEnabled);
});
