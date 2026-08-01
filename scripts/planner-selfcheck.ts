/**
 * Offline planner self-check — no game required.
 * Run: npx tsx scripts/planner-selfcheck.ts
 */
import {
  companionIdleCycle,
  goalFromChat,
  isCompanionGoal,
  planFromGoal,
} from '../src/agent/planner.js';

const cases: { goal: string; expectSkill: string }[] = [
  { goal: '附近搭一个石屋', expectSkill: 'build-shelter' },
  { goal: '跟着我', expectSkill: 'follow-player' },
  { goal: '过来找我', expectSkill: 'go-to-player' },
  { goal: '打怪清场', expectSkill: 'fight-hostile' },
  { goal: '照明', expectSkill: 'place-lights' }, // may also include go-to-player first
  { goal: '回家', expectSkill: 'go-home' },
  { goal: '准备木镐去挖矿', expectSkill: 'prepare-minekit' },
  { goal: '按蓝图建造', expectSkill: 'build-blueprint' },
  { goal: '去挖铁矿', expectSkill: 'dig-shaft' },
  { goal: '建个农场', expectSkill: 'farm-plot' },
  { goal: '搭桥过河', expectSkill: 'bridge-forward' },
  { goal: '筑围墙防护', expectSkill: 'wall-ring' },
  { goal: '收割小麦', expectSkill: 'harvest-nearby' },
  { goal: '熔炼铁矿', expectSkill: 'smelt-basic' },
  { goal: '护卫我', expectSkill: 'watch-player' },
  { goal: '保护我', expectSkill: 'follow-player' },
  { goal: '打招呼', expectSkill: 'react-chat' },
  { goal: '待着别动', expectSkill: 'watch-player' },
  { goal: '把这里当家设家', expectSkill: 'set-home' },
  { goal: '巡逻一圈', expectSkill: 'patrol' },
  { goal: '平整场地', expectSkill: 'flatten-area' },
  { goal: '捡东西', expectSkill: 'pick-up-items' },
  { goal: '放张床', expectSkill: 'place-bed' },
  { goal: '搭柱往上', expectSkill: 'pillar-up' },
  { goal: '清岩浆', expectSkill: 'clear-lava' },
  { goal: '记路标矿洞', expectSkill: 'mark-waypoint' },
  { goal: '去路标矿洞', expectSkill: 'go-waypoint' },
  { goal: '建一座高塔', expectSkill: 'build-structure' },
  { goal: '盖别墅', expectSkill: 'build-structure' },
  { goal: '建灯塔', expectSkill: 'build-structure' },
  { goal: '修城堡', expectSkill: 'build-structure' },
  { goal: '建埃菲尔铁塔', expectSkill: 'build-structure' },
];

let fail = 0;

// Negative: farm/bridge must not force shelter
for (const g of ['建个农场', '搭桥过河']) {
  const plan = planFromGoal(g);
  const bad = plan.some((s) => s.skillId === 'build-shelter');
  console.log(
    `${bad ? 'FAIL' : 'OK '}  "${g}" should not plan shelter | plan=[${plan.map((s) => s.skillId).join(', ')}]`
  );
  if (bad) fail += 1;
}

for (const c of cases) {
  const plan = planFromGoal(c.goal);
  const ok = plan.some((s) => s.skillId === c.expectSkill);
  console.log(
    `${ok ? 'OK' : 'FAIL'}  "${c.goal}" → expect ${c.expectSkill} | plan=[${plan.map((s) => s.skillId).join(', ')}]`
  );
  if (!ok) fail += 1;
}

const cycle = companionIdleCycle().map((s) => s.skillId);
console.log('companion?', isCompanionGoal('当队友自主挂机'), cycle.join('>'));
if (!cycle.includes('watch-player')) {
  console.log('FAIL  companion cycle missing watch-player');
  fail += 1;
}

console.log('chat follow', goalFromChat('Steve', '跟着我', 'TraeBot'));
console.log('chat stop', goalFromChat('Steve', '停下', 'TraeBot'));

if (fail > 0) {
  console.error(`FAILED ${fail} cases`);
  process.exit(1);
}
console.log('planner-selfcheck PASS');
