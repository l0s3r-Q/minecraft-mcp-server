import test from 'ava';
import sinon from 'sinon';
import { Vec3 } from 'vec3';
import { gotoNear, recoverStuck } from '../src/core/pathing.js';
import type mineflayer from 'mineflayer';

test('gotoNear succeeds when pathfinder resolves', async (t) => {
  const stop = sinon.stub();
  const goto = sinon.stub().resolves();
  const bot = {
    version: '1.20.1',
    pathfinder: { goto, stop, setMovements: sinon.stub() },
    entity: { position: new Vec3(0, 64, 0), velocity: new Vec3(0, 0, 0) },
    setControlState: sinon.stub(),
    blockAt: () => null,
  } as unknown as mineflayer.Bot;

  const r = await gotoNear(bot, 10, 64, 10, 2, { timeoutMs: 5000, retries: 0, recover: false });
  t.true(r.ok);
  t.true(goto.calledOnce);
});

test('gotoNear times out and stops pathfinder', async (t) => {
  const clock = sinon.useFakeTimers({ shouldClearNativeTimers: true });
  t.teardown(() => clock.restore());

  const stop = sinon.stub();
  const goto = sinon.stub().returns(new Promise(() => {}));
  const bot = {
    version: '1.20.1',
    pathfinder: { goto, stop, setMovements: sinon.stub() },
    entity: { position: new Vec3(0, 64, 0), velocity: new Vec3(0, 0, 0) },
    setControlState: sinon.stub(),
    blockAt: () => null,
  } as unknown as mineflayer.Bot;

  const p = gotoNear(bot, 10, 64, 10, 2, { timeoutMs: 1000, retries: 0, recover: false });
  await clock.tickAsync(1000);
  const r = await p;
  t.false(r.ok);
  t.true(r.message.includes('timed out'));
  t.true(stop.called);
});

test('recoverStuck handles missing entity', async (t) => {
  const bot = {
    pathfinder: { stop: sinon.stub() },
  } as unknown as mineflayer.Bot;
  const msg = await recoverStuck(bot);
  t.is(msg, 'no entity');
});

test('gotoNear creative vertical gap prefers fly', async (t) => {
  const flyTo = sinon.stub().resolves();
  const startFlying = sinon.stub();
  const goto = sinon.stub().resolves();
  const bot = {
    version: '1.20.1',
    game: { gameMode: 'creative' },
    pathfinder: { goto, stop: sinon.stub(), setMovements: sinon.stub() },
    entity: { position: new Vec3(0, 50, 0), velocity: new Vec3(0, 0, 0) },
    setControlState: sinon.stub(),
    blockAt: () => ({ name: 'air', boundingBox: 'empty' }),
    creative: { flyTo, startFlying, stopFlying: sinon.stub() },
    chat: sinon.stub(),
  } as unknown as mineflayer.Bot;

  const r = await gotoNear(bot, 0, 70, 0, 2, { timeoutMs: 5000, retries: 0, recover: false });
  t.true(r.ok);
  t.true(flyTo.calledOnce);
  t.false(goto.called);
});
