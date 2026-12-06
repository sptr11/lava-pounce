// node --test  (no dependencies, no package.json needed)
const test = require('node:test');
const assert = require('node:assert');
const P = require('./physics.js');
const LEVELS = require('./levels.js');

const bar = (x, y, w, h) => ({ x, y, w, h: h || 20 });

// Check all handcrafted levels plus 25 generated infinite levels.
const ALL_TESTED_LEVELS = Array.from({ length: LEVELS.length + 25 }, (_, i) => LEVELS.getLevel(i));

test('aabb overlaps only when both axes overlap', () => {
  assert.ok(P.aabb({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }));
  assert.ok(!P.aabb({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }));
  assert.ok(!P.aabb({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 20, w: 10, h: 10 }));
});

test('oscillation is deterministic and stays inside its range', () => {
  const def = { x: 100, y: 200, w: 90, h: 20, axis: 'x', range: 80, period: 3, phase: 0.25 };
  assert.deepStrictEqual(P.moverRect(def, 1.37), P.moverRect(def, 1.37));
  for (let t = 0; t < 12; t += 0.05) {
    const r = P.moverRect(def, t);
    assert.ok(r.x >= 100 - 80.001 && r.x <= 100 + 80.001, `escaped range at t=${t}`);
    assert.strictEqual(r.y, 200, 'x-axis mover must not drift vertically');
  }
});

test('a falling player lands on top of a bar instead of tunnelling through', () => {
  const solids = [bar(0, 400, 200)];
  const box = { x: 50, y: 340, w: P.PLAYER_W, h: P.STAND_H };
  const out = P.resolveY(box, 40, solids);
  assert.ok(out.grounded);
  assert.strictEqual(out.vy, 0);
  assert.strictEqual(out.y, 400 - P.STAND_H);
  assert.strictEqual(out.groundIndex, 0);
});

test('jumping into a ceiling zeroes upward velocity and does not ground the player', () => {
  const solids = [bar(0, 300, 200, 20)];
  const box = { x: 50, y: 322, w: P.PLAYER_W, h: P.STAND_H };
  const out = P.resolveY(box, -10, solids);
  assert.strictEqual(out.grounded, false);
  assert.strictEqual(out.vy, 0);
  assert.strictEqual(out.y, 320);
});

test('horizontal movement is blocked by a solid on either side', () => {
  const solids = [bar(100, 380, 40, 60)];
  const box = { x: 60, y: 390, w: P.PLAYER_W, h: P.STAND_H };
  assert.strictEqual(P.resolveX(box, 20, solids), 100 - P.PLAYER_W);
  const fromRight = { x: 145, y: 390, w: P.PLAYER_W, h: P.STAND_H };
  assert.strictEqual(P.resolveX(fromRight, -20, solids), 140);
});

test('gravity accelerates downward but clamps at terminal velocity', () => {
  assert.strictEqual(P.applyGravity(0, 0.5), 1000);
  assert.strictEqual(P.applyGravity(1150, 0.5), P.MAX_FALL);
});

test('jump fires only when coyote time and buffer are both live', () => {
  assert.ok(P.shouldJump(0.05, 0.05));
  assert.ok(!P.shouldJump(0, 0.1), 'no jump long after leaving the ground');
  assert.ok(!P.shouldJump(0.1, 0), 'no jump without a recent press');
});

test('a ducked player cannot stand up under a low ceiling', () => {
  const ducked = { x: 50, y: 400 - P.DUCK_H, w: P.PLAYER_W, h: P.DUCK_H };
  const ceiling = [bar(40, 400 - P.STAND_H - 5, 80, 20)];
  assert.strictEqual(P.canStandUp(ducked, ceiling), false);
  assert.strictEqual(P.canStandUp(ducked, []), true);
});

test('continuous eagles cruise high off-bar and swoop to duckable height on-bar', () => {
  const def = { x0: 100, x1: 600, groundY: 440, period: 8.0, phase: 0 };
  assert.ok(P.eagleIsDuckable(def));
  const atStart = P.eagleRect(def, 0); // far off-screen right
  assert.ok(atStart.x > def.x1 + 960, 'eagle must start well off-screen right');
  assert.ok(atStart.y < 440 - 170, 'eagle must cruise high outside its attack bar');
  // Mid-cycle: directly over the bar
  const mid = P.eagleRect(def, def.period * 0.5);
  assert.strictEqual(mid.y + mid.h, def.groundY - 32);
});

test('lava fireballs erupt on a deterministic arc with a warning phase', () => {
  const def = { x: 340, baseY: 488, height: 160, period: 3.0, phase: 0, r: 14 };
  const peak = P.fireballCircle(def, 3.0 * 0.275);
  assert.strictEqual(peak.active, true);
  assert.ok(Math.abs(peak.y - (488 - 160)) < 1, 'fireball should hit configured peak');
  const warn = P.fireballCircle(def, 3.0 * 0.9);
  assert.strictEqual(warn.active, false);
  assert.ok(warn.warning > 0, 'fireball should telegraph before erupting');
});

test('flame vents cycle cleanly through active, idle, and warn states', () => {
  const def = { x: 500, groundY: 440, w: 24, h: 72, period: 3.0, phase: 0 };
  assert.strictEqual(P.flameRect(def, 0.4).state, 'active');
  assert.strictEqual(P.flameRect(def, 1.5).state, 'idle');
  assert.strictEqual(P.flameRect(def, 2.7).state, 'warn');
});

test('crumbling bars shake when stepped on, drop after delay, then respawn', () => {
  let st = { state: 'solid', timer: 0 };
  st = P.stepCrumble(st, false, 0.2);
  assert.strictEqual(st.state, 'solid');
  st = P.stepCrumble(st, true, 0.01);
  assert.strictEqual(st.state, 'shaking');
  st = P.stepCrumble(st, false, P.CRUMBLE_DELAY + 0.01);
  assert.strictEqual(st.state, 'gone');
  st = P.stepCrumble(st, false, P.CRUMBLE_RESPAWN + 0.01);
  assert.strictEqual(st.state, 'solid');
});

function bridgedByMover(lvl, gapStart, gapEnd, topY) {
  return lvl.movers.some(m => {
    const lo = m.axis === 'x' ? m.x - m.range : m.x;
    const hi = (m.axis === 'x' ? m.x + m.range : m.x) + m.w;
    const highest = m.axis === 'y' ? m.y - m.range : m.y;
    return hi > gapStart && lo < gapEnd && highest > topY - 110 && highest < topY + 90;
  });
}

test('jumpReach shrinks as the landing gets higher', () => {
  assert.ok(Math.abs(P.jumpReach(0) - 182) < 1);
  assert.ok(P.jumpReach(40) < P.jumpReach(0));
  assert.ok(P.jumpReach(90) < P.jumpReach(40));
  assert.strictEqual(P.jumpReach(500), 0, 'unreachable height must report zero reach');
});

test('every gap across handcrafted and procedural levels is clearable', () => {
  const SAFETY = 0.75;
  for (const lvl of ALL_TESTED_LEVELS) {
    const platforms = lvl.bars.concat(lvl.crumbles || []).slice().sort((a, b) => a.x - b.x);
    for (let i = 1; i < platforms.length; i++) {
      const gapStart = platforms[i - 1].x + platforms[i - 1].w;
      const gap = platforms[i].x - gapStart;
      if (gap <= 0) continue;
      const step = Math.max(0, platforms[i - 1].y - platforms[i].y);
      const budget = P.jumpReach(step) * SAFETY;
      assert.ok(gap <= budget || bridgedByMover(lvl, gapStart, platforms[i].x, platforms[i - 1].y),
        `${lvl.name}: ${gap}px gap + ${step}px step up at x=${gapStart} ` +
        `needs <=${budget.toFixed(0)}px and has no mover bridging it`);
    }
  }
});

test('no hazard moves faster than the tiger can react to', () => {
  for (const lvl of ALL_TESTED_LEVELS) {
    for (const s of lvl.spikes || []) {
      const v = P.peakSpeed(s);
      assert.ok(v <= P.MOVE_SPEED * 0.55,
        `${lvl.name}: spike at x=${s.x} peaks at ${v.toFixed(0)}px/s, cap is ${(P.MOVE_SPEED * 0.55).toFixed(0)}`);
    }
    for (const m of lvl.movers) {
      const v = P.peakSpeed(m);
      assert.ok(v <= P.MOVE_SPEED * 0.75,
        `${lvl.name}: block at x=${m.x} peaks at ${v.toFixed(0)}px/s — too fast to chase`);
    }
  }
});

test('every eagle is duckable and swoops over a real standing surface', () => {
  for (const lvl of ALL_TESTED_LEVELS) {
    for (const e of lvl.eagles || []) {
      assert.ok(P.eagleIsDuckable(e),
        `${lvl.name}: eagle at groundY=${e.groundY} hits a ducking tiger`);
      const surface = lvl.bars.some(b =>
        b.y === e.groundY && b.x <= e.x0 && b.x + b.w >= e.x1);
      assert.ok(surface,
        `${lvl.name}: eagle sweeps ${e.x0}-${e.x1} with no bar to stand and duck on`);
    }
  }
});

test('no spiky ball or flame vent sits inside an eagle sweep', () => {
  for (const lvl of ALL_TESTED_LEVELS) {
    for (const e of lvl.eagles || []) {
      for (const s of lvl.spikes || []) {
        const lo = s.x - s.range - s.r;
        const hi = s.x + s.range + s.r;
        assert.ok(hi < e.x0 - 40 || lo > e.x1 + 40,
          `${lvl.name}: spike overlaps eagle run ${e.x0}-${e.x1}`);
      }
      for (const f of lvl.flames || []) {
        assert.ok(f.x + (f.w || 24) < e.x0 - 40 || f.x > e.x1 + 40,
          `${lvl.name}: flame vent overlaps eagle run ${e.x0}-${e.x1}`);
      }
    }
  }
});

test('spiky balls stay clear of the ends of the bar they patrol', () => {
  const CLEARANCE = 60;
  for (const lvl of ALL_TESTED_LEVELS) {
    for (const s of lvl.spikes || []) {
      const lo = s.x - s.range - s.r;
      const hi = s.x + s.range + s.r;
      const bar = lvl.bars.find(b => b.y === s.y + s.r && b.x <= lo && b.x + b.w >= hi);
      assert.ok(bar, `${lvl.name}: spike sweeping ${lo}-${hi} has no bar under it`);
      assert.ok(lo - bar.x >= CLEARANCE && (bar.x + bar.w) - hi >= CLEARANCE,
        `${lvl.name}: spike sweeping ${lo}-${hi} crowds the ends of bar ${bar.x}-${bar.x + bar.w}`);
    }
  }
});

test('every level spawns on solid ground and ends at a reachable goal', () => {
  for (const lvl of ALL_TESTED_LEVELS) {
    const feet = { x: lvl.spawn.x, y: lvl.spawn.y, w: P.PLAYER_W, h: P.STAND_H + 4 };
    assert.ok(lvl.bars.some(b => P.aabb(feet, b)), `${lvl.name}: spawn is over lava`);
    assert.ok(lvl.goal.x < lvl.width, `${lvl.name}: goal is past the end of the level`);
    const goalBox = { x: lvl.goal.x, y: lvl.goal.y, w: 26, h: 40 };
    assert.ok(lvl.bars.some(b => P.aabb({ ...goalBox, h: 44 }, b)),
      `${lvl.name}: goal is floating over lava`);
  }
});

test('unlimited procedural levels are deterministic and scale in length', () => {
  const lv10a = LEVELS.generateLevel(10);
  const lv10b = LEVELS.generateLevel(10);
  assert.deepStrictEqual(lv10a, lv10b, 'same level index must generate identically');
  const lv8 = LEVELS.getLevel(7);
  const lv30 = LEVELS.getLevel(29);
  assert.ok(lv30.width > lv8.width, 'higher infinite levels should grow longer and harder');
});

test('mechanics are introduced one level at a time', () => {
  assert.strictEqual(LEVELS[0].movers.length, 0, 'level 1 must be static bars only');
  assert.strictEqual((LEVELS[0].spikes || []).length, 0);
  assert.strictEqual((LEVELS[0].eagles || []).length, 0);
  assert.ok(LEVELS[0].hints.length > 0, 'level 1 must show guide arrows');
  const firstSpike = LEVELS.findIndex(l => (l.spikes || []).length);
  const firstEagle = LEVELS.findIndex(l => (l.eagles || []).length);
  const firstMover = LEVELS.findIndex(l => l.movers.length);
  assert.ok(firstMover < firstSpike, 'moving blocks come before spiky balls');
  assert.ok(firstSpike < firstEagle, 'spiky balls come before eagles');
});
