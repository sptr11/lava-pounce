// Headless playthrough:  node playtest.js
//
// Loads the REAL game.js against a stubbed canvas and plays it with synthetic
// arrow keys across all handcrafted levels (1-7) AND the first 5 infinite
// procedural levels (8-12). Also verifies the 1-second death pause and
// localStorage progress persistence.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('node:assert');

const DIR = __dirname;
const TARGET_LEVELS = 12;
const texts = [];
const noop = () => {};
const grad = { addColorStop: noop };

const ctx = new Proxy({}, {
  get(t, p) {
    if (p === 'fillText' || p === 'strokeText') {
      return (s) => { texts.push(String(s)); };
    }
    if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => grad;
    if (p === 'canvas') return canvasEl;
    if (p in t) return t[p];
    return noop;
  },
  set(t, p, v) { t[p] = v; return true; }
});

const canvasEl = { width: 960, height: 540, getContext: () => ctx, addEventListener: noop };
const listeners = {};
const store = {};
let rafQueue = [];
let nowMs = 0;

const sandbox = {
  devicePixelRatio: 1,
  addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
  requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
  performance: { now: () => nowMs },
  document: { getElementById: () => canvasEl },
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  },
  Math, Date, console, JSON,
  CanvasRenderingContext2D: { prototype: {} },
  module: undefined
};
vm.createContext(sandbox);
vm.runInContext('window = globalThis;', sandbox);

for (const f of ['physics.js', 'levels.js', 'game.js']) {
  vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f });
}

function key(type, k) {
  for (const fn of listeners[type] || []) fn({ key: k, preventDefault: noop });
}

function tick(ms) {
  nowMs += ms;
  const q = rafQueue;
  rafQueue = [];
  for (const fn of q) fn(nowMs);
}

const FRAME = 1000 / 60;
tick(FRAME);

// --- Quick check: 1-second death pause holds for a full 1.0s ---
key('keydown', 'ArrowUp');
key('keyup', 'ArrowUp');
const stCheck = sandbox.__lavaland;
stCheck.player.y = 500; // drop into lava
tick(FRAME);
assert.strictEqual(stCheck.mode, 'dead', 'falling in lava must trigger dead mode');
// Pressing ArrowUp during the 1s pause must NOT skip it
for (let i = 0; i < 45; i++) { // 0.75s
  if (i === 15) { key('keydown', 'ArrowUp'); key('keyup', 'ArrowUp'); }
  tick(FRAME);
}
assert.strictEqual(stCheck.mode, 'dead', 'game must still be paused at 0.75s after death');
for (let i = 0; i < 20; i++) tick(FRAME); // pass 1.0s
assert.strictEqual(stCheck.mode, 'play', 'game must respawn after 1.0s death pause');

// Reset deaths counter cleanly for the full playthrough
stCheck.deaths = 0;

let cleared = 0;
let holdRight = false;
const results = [];

holdRight = true;
key('keydown', 'ArrowRight');

let levelFrames = 0;
let clearWaitFrames = 0;
const MAX_FRAMES = 60 * 90;
const P = sandbox.Physics;
let ducking = false;

function bot() {
  const st = sandbox.__lavaland;
  if (st.mode !== 'play') return;
  const p = st.player;
  const feet = p.y + p.h;
  const solids = st.solids.length ? st.solids : st.level.bars;

  let wantJump = false;
  let wantRight = true;

  const under = solids.find(s =>
    p.x + p.w > s.x && p.x < s.x + s.w && Math.abs(s.y - feet) < 12);

  if (p.grounded && under) {
    const edgeX = under.x + under.w;
    const takeoff = edgeX - p.w;
    const future = st.level.bars
      .concat(st.level.movers.map(m => P.moverRect(m, st.t + 0.6)))
      .concat((st.level.crumbles || []).filter((_, ci) => st.crumbles[ci].state !== 'gone'));

    const landable = future.some((s, i) => {
      if (solids[i] === under) return false;
      const step = feet - s.y;
      if (step > 100) return false;
      const reach = P.jumpReach(Math.max(0, step)) * 0.85;
      return s.x - 18 < takeoff + reach && s.x + s.w - 16 > takeoff + 24;
    });

    // Check if a fireball is active or about to erupt in the gap right ahead
    let fireballBlocking = false;
    for (const fbDef of st.level.fireballs || []) {
      const dist = fbDef.x - edgeX;
      if (dist > -10 && dist < 130) {
        const fbNow = P.fireballCircle(fbDef, st.t);
        const fbSoon = P.fireballCircle(fbDef, st.t + 0.35);
        if (fbNow.active || fbNow.warning > 0.2 || fbSoon.active) {
          fireballBlocking = true;
        }
      }
    }

    // Check if an eagle is swooping through the takeoff or landing zone ahead
    let eagleBlocking = false;
    for (const egDef of st.level.eagles || []) {
      const eSoon = P.eagleRect(egDef, st.t + 0.35);
      const eNow = P.eagleRect(egDef, st.t);
      if ((eNow.y + eNow.h > feet - 140 && eNow.x < edgeX + 300 && eNow.x + eNow.w > edgeX - 40) ||
          (eSoon.y + eSoon.h > feet - 140 && eSoon.x < edgeX + 300 && eSoon.x + eSoon.w > edgeX - 40)) {
        eagleBlocking = true;
      }
    }

    if (p.x + p.w >= edgeX - 8) {
      if (fireballBlocking || eagleBlocking) {
        wantRight = false;
      } else if (landable) {
        wantJump = true;
      } else {
        wantRight = false;
      }
    }
  }

  // Wait before active or warning flame vents
  for (const flDef of st.level.flames || []) {
    const gap = flDef.x - (p.x + p.w);
    if (gap > -4 && gap < 56 && p.grounded) {
      const flNow = P.flameRect(flDef, st.t);
      const flSoon = P.flameRect(flDef, st.t + 0.25);
      if (flNow.state !== 'idle' || flSoon.state !== 'idle') {
        wantRight = false;
      }
    }
  }

  for (const sp of st.level.spikes) {
    const c = P.spikeCircle(sp, st.t);
    const gap = c.x - (p.x + p.w);
    if (gap > 0 && gap < 74 && Math.abs(c.y - feet) < 70 && p.grounded) wantJump = true;
  }

  let wantDuck = false;
  for (const eg of st.level.eagles) {
    const e = P.eagleRect(eg, st.t);
    // Only duck if the eagle is swooping low (near tiger height) and approaching
    if (e.y + e.h > feet - P.STAND_H - 18 && e.x + e.w > p.x - 26 && e.x < p.x + p.w + 150) {
      wantDuck = true;
    }
  }
  if (wantDuck) wantJump = false;

  if (wantDuck !== ducking) {
    key(wantDuck ? 'keydown' : 'keyup', 'ArrowDown');
    ducking = wantDuck;
  }
  if (wantRight !== holdRight) {
    key(wantRight ? 'keydown' : 'keyup', 'ArrowRight');
    holdRight = wantRight;
  }
  if (wantJump) {
    key('keyup', 'ArrowUp');
    key('keydown', 'ArrowUp');
  }
}

for (let frame = 0; frame < 60 * 1200; frame++) {
  bot();
  texts.length = 0;
  tick(FRAME);
  levelFrames++;

  const st = sandbox.__lavaland;
  if (st.mode === 'cleared') {
    clearWaitFrames++;
    if (clearWaitFrames === 1) {
      results.push(`level ${cleared + 1} (${st.level.name}) cleared in ${(levelFrames / 60).toFixed(1)}s`);
      cleared++;
    }
    if (cleared >= TARGET_LEVELS) break;
    // Wait past the 0.35s CLEAR_LOCKOUT before pressing ArrowUp to advance
    if (clearWaitFrames > 24) {
      levelFrames = 0;
      clearWaitFrames = 0;
      key('keyup', 'ArrowUp');
      key('keydown', 'ArrowUp');
      key('keyup', 'ArrowUp');
    }
  } else {
    clearWaitFrames = 0;
  }

  if (levelFrames > MAX_FRAMES) {
    results.push(`level ${cleared + 1} (${st.level.name}) NOT cleared (90s) — x=${st.player.x.toFixed(0)}/${st.level.width}, falls=${st.deaths}`);
    break;
  }
}

console.log('loop ran without throwing; 1s death pause verified');
console.log(results.join('\n'));
console.log(`${cleared}/${TARGET_LEVELS} levels beaten (including ${Math.max(0, cleared - sandbox.LEVELS.length)} procedural infinite levels)`);

const saved = JSON.parse(store['lavaland_progress_v1'] || '{}');
assert.ok(saved.bestLevel >= TARGET_LEVELS, `expected saved bestLevel >= ${TARGET_LEVELS}, got ${saved.bestLevel}`);
console.log(`localStorage persistence verified (bestLevel=${saved.bestLevel})`);
process.exit(cleared >= TARGET_LEVELS ? 0 : 1);
