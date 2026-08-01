import test from 'ava';
import { companionIdleCycle, isCompanionGoal, planFromGoal } from '../src/agent/planner.js';

test('plans shelter goal', (t) => {
  const plan = planFromGoal('附近搭一个石屋');
  t.true(plan.some((s) => s.skillId === 'build-shelter'));
});

test('plans wood gathering', (t) => {
  const plan = planFromGoal('去砍树收集 oak log');
  t.true(
    plan.some((s) => s.skillId === 'chop-trees' || s.skillId === 'gather-resource')
  );
});

test('plans minekit for mining goals', (t) => {
  const plan = planFromGoal('准备镐子去挖矿');
  t.true(plan.some((s) => s.skillId === 'prepare-minekit'));
});

test('plans dig-shaft for mine iron', (t) => {
  const plan = planFromGoal('去挖铁矿');
  t.true(plan.some((s) => s.skillId === 'dig-shaft'));
});

test('plans farm and bridge', (t) => {
  t.true(planFromGoal('建个农场种小麦').some((s) => s.skillId === 'farm-plot'));
  t.true(planFromGoal('搭桥过河').some((s) => s.skillId === 'bridge-forward'));
  t.false(planFromGoal('建个农场').some((s) => s.skillId === 'build-shelter'));
});

test('plans wall ring', (t) => {
  t.true(planFromGoal('筑一道围墙防护').some((s) => s.skillId === 'wall-ring'));
});

test('plans batch for city/batch keywords', (t) => {
  const plan = planFromGoal('执行 command_batches 城市建造');
  t.true(plan.some((s) => s.skillId === 'run-build-batch'));
});

test('plans sleep', (t) => {
  const plan = planFromGoal('找床睡觉过夜');
  t.true(plan.some((s) => s.skillId === 'sleep-nearby'));
});

test('plans chest deposit', (t) => {
  const plan = planFromGoal('把东西存进箱子收拾背包');
  t.true(plan.some((s) => s.skillId === 'chest-deposit'));
});

test('plans blueprint', (t) => {
  const plan = planFromGoal('按蓝图 blueprint 建造');
  t.true(plan.some((s) => s.skillId === 'build-blueprint'));
});

test('always can produce some plan', (t) => {
  const plan = planFromGoal('hello world random');
  t.true(plan.length >= 1);
  // Unknown goals should socialize, not force a dirt hut
  t.true(plan.some((s) => s.skillId === 'go-to-player' || s.skillId === 'react-chat'));
  t.false(plan.some((s) => s.skillId === 'build-shelter'));
});

test('plans follow player', (t) => {
  const plan = planFromGoal('跟着我');
  t.true(plan.some((s) => s.skillId === 'follow-player' || s.skillId === 'go-to-player'));
});

test('plans fight hostiles', (t) => {
  const plan = planFromGoal('打怪清场');
  t.true(plan.some((s) => s.skillId === 'fight-hostile'));
});

test('plans guard player', (t) => {
  const plan = planFromGoal('护卫我');
  t.true(plan.some((s) => s.skillId === 'follow-player'));
  t.true(plan.some((s) => s.skillId === 'fight-hostile'));
  t.true(plan.some((s) => s.skillId === 'watch-player'));
});

test('plans lights', (t) => {
  const plan = planFromGoal('附近放点火把照明');
  t.true(plan.some((s) => s.skillId === 'place-lights'));
  t.true(plan.some((s) => s.skillId === 'go-to-player'));
});

test('plans greet react-chat', (t) => {
  const plan = planFromGoal('打招呼');
  t.true(plan.some((s) => s.skillId === 'react-chat'));
});

test('companion goal detection and idle cycle', (t) => {
  t.true(isCompanionGoal('当队友陪我自主挂机'));
  const cycle = companionIdleCycle();
  t.true(cycle.some((s) => s.skillId === 'follow-player'));
  t.true(cycle.some((s) => s.skillId === 'keep-alive'));
  t.true(cycle.some((s) => s.skillId === 'watch-player'));
});

test('plans go home', (t) => {
  const plan = planFromGoal('回家');
  t.true(plan.some((s) => s.skillId === 'go-home'));
});

test('plans stand-by near player', (t) => {
  const plan = planFromGoal('待着别动');
  t.true(plan.some((s) => s.skillId === 'watch-player'));
});

test('plans set home', (t) => {
  const plan = planFromGoal('把这里当家设家');
  t.true(plan.some((s) => s.skillId === 'set-home'));
});

test('pure smelt does not dig shaft', (t) => {
  const plan = planFromGoal('熔炼铁矿');
  t.true(plan.some((s) => s.skillId === 'smelt-basic'));
  t.false(plan.some((s) => s.skillId === 'dig-shaft'));
  t.false(plan.some((s) => s.skillId === 'prepare-minekit'));
});

test('plans structure templates', (t) => {
  for (const g of ['建一座高塔', '盖别墅', '建灯塔', '修城堡', '金字塔', '修路']) {
    const plan = planFromGoal(g);
    t.true(
      plan.some((s) => s.skillId === 'build-structure'),
      `${g} should plan build-structure`
    );
  }
  // Named structure should not also force generic shelter
  t.false(planFromGoal('建灯塔').some((s) => s.skillId === 'build-shelter'));
});

test('plans patrol flatten pickup bed', (t) => {
  t.true(planFromGoal('巡逻一圈').some((s) => s.skillId === 'patrol'));
  t.true(planFromGoal('平整场地').some((s) => s.skillId === 'flatten-area'));
  t.true(planFromGoal('捡东西拾取').some((s) => s.skillId === 'pick-up-items'));
  t.true(planFromGoal('放张床').some((s) => s.skillId === 'place-bed'));
  t.true(planFromGoal('搭柱往上').some((s) => s.skillId === 'pillar-up'));
  t.true(planFromGoal('清岩浆').some((s) => s.skillId === 'clear-lava'));
  t.true(planFromGoal('记路标矿洞').some((s) => s.skillId === 'mark-waypoint'));
  t.true(planFromGoal('去路标矿洞').some((s) => s.skillId === 'go-waypoint'));
});
