import test from 'ava';
import { HOSTILE_NAMES, isNightTime, timeOfDay } from '../src/core/entities.js';

test('hostile set includes common mobs', (t) => {
  t.true(HOSTILE_NAMES.has('zombie'));
  t.true(HOSTILE_NAMES.has('creeper'));
  t.true(HOSTILE_NAMES.has('skeleton'));
});

test('isNightTime uses timeOfDay bounds', (t) => {
  const nightBot = { time: { timeOfDay: 18000 } } as never;
  const dayBot = { time: { timeOfDay: 1000 } } as never;
  t.true(isNightTime(nightBot));
  t.false(isNightTime(dayBot));
  t.is(timeOfDay(nightBot), 18000);
});
