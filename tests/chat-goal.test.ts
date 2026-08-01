import test from 'ava';
import { goalFromChat } from '../src/agent/planner.js';

test('goalFromChat maps follow request', (t) => {
  const g = goalFromChat('Steve', '跟着我', 'TraeBot');
  t.truthy(g);
  t.not(g, '__cancel__');
});

test('goalFromChat cancel', (t) => {
  t.is(goalFromChat('Steve', '停下', 'TraeBot'), '__cancel__');
  t.is(goalFromChat('Steve', 'stop', 'TraeBot'), '__cancel__');
});

test('goalFromChat greets', (t) => {
  const g = goalFromChat('Steve', '你好', 'TraeBot');
  t.true(g === '打招呼' || Boolean(g?.startsWith('say hi')));
});

test('goalFromChat ignores self-like empty', (t) => {
  t.is(goalFromChat('Steve', '', 'TraeBot'), null);
});

test('goalFromChat short utilities', (t) => {
  t.is(goalFromChat('Steve', '别动', 'TraeBot'), '待着别动');
  t.is(goalFromChat('Steve', '巡逻', 'TraeBot'), '巡逻一圈');
  t.is(goalFromChat('Steve', '设家', 'TraeBot'), '设家');
  t.is(goalFromChat('Steve', '照明', 'TraeBot'), '照明');
  t.is(goalFromChat('Steve', '捡东西', 'TraeBot'), '捡东西');
  t.is(goalFromChat('Steve', '护卫我', 'TraeBot'), '护卫我');
  t.is(goalFromChat('Steve', '打怪', 'TraeBot'), '打怪清场');
  t.is(goalFromChat('Steve', '搭石屋', 'TraeBot'), '附近搭一个石屋');
});
