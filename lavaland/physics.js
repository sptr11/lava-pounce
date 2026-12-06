// Pure functions: no canvas, no DOM, no globals. Everything here is testable.
// Loaded as a classic script in the browser (attaches to window) and required
// by node --test. No build step, no modules — the game must open from file://.
(function (root) {
  'use strict';

  var GRAVITY = 2000;       // px/s^2
  var MOVE_SPEED = 260;     // px/s
  var DUCK_SPEED = 90;      // px/s while crouched
  var JUMP_VELOCITY = -700; // => ~122px of jump height
  var MAX_FALL = 1200;
  var COYOTE_TIME = 0.10;   // still jumpable this long after walking off
  var JUMP_BUFFER = 0.12;   // jump pressed this long before landing still fires

  var STAND_H = 46;
  var DUCK_H = 22;          // 10px of daylight under a passing eagle — 6px read
                            // as a hit even when it wasn't one
  var PLAYER_W = 34;

  function aabb(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x &&
           a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // Deterministic oscillation. Same t always yields the same offset, so a level
  // plays identically every attempt — no RNG difficulty spikes.
  function oscillate(range, period, phase, t) {
    return range * Math.sin(2 * Math.PI * (t / period + (phase || 0)));
  }

  // Peak speed of an oscillator. A spiky ball that outruns the tiger can't be
  // jumped or escaped — it just corners you.
  function peakSpeed(def) {
    return 2 * Math.PI * def.range / def.period;
  }

  function moverRect(def, t) {
    var o = oscillate(def.range, def.period, def.phase, t);
    return {
      x: def.x + (def.axis === 'y' ? 0 : o),
      y: def.y + (def.axis === 'y' ? o : 0),
      w: def.w,
      h: def.h
    };
  }

  function spikeCircle(def, t) {
    var o = oscillate(def.range, def.period, def.phase, t);
    return {
      x: def.x + (def.axis === 'y' ? 0 : o),
      y: def.y + (def.axis === 'y' ? o : 0),
      r: def.r
    };
  }

  // Eagles fly continuously from well off-screen right to well off-screen left
  // without ever popping in or out on screen. They cruise high in the sky over
  // gaps and swoop down to ducking height strictly over their target bar [x0, x1].
  var EAGLE_W = 130;
  var EAGLE_H = 46;
  var EAGLE_BOTTOM_OFFSET = 32; // above groundY during attack sweep
  var EAGLE_CRUISE_LIFT = 265;  // px higher when cruising outside [x0, x1] — safely above high-platform jumps
  var EAGLE_SWOOP_DIST = 90;    // horizontal distance to dive / climb (stays over bar)
  var EAGLE_MARGIN = 1050;      // off-screen margin past x0 and x1 (> VIEW_W)

  function smoothstep(d) {
    if (d <= 0) return 0;
    if (d >= 1) return 1;
    return d * d * (3 - 2 * d);
  }

  function eagleRect(def, t) {
    var startX = def.x1 + EAGLE_MARGIN;
    var endX = def.x0 - EAGLE_MARGIN;
    var u = (t / def.period + (def.phase || 0)) % 1;
    if (u < 0) u += 1;
    var x = startX - u * (startX - endX);
    var attackY = def.groundY - EAGLE_BOTTOM_OFFSET - EAGLE_H;
    var lift = 0;
    var pitch = 0; // negative = diving down-left, positive = climbing up-left
    if (x > def.x1) {
      var dIn = Math.min(1, (x - def.x1) / EAGLE_SWOOP_DIST);
      lift = EAGLE_CRUISE_LIFT * smoothstep(dIn);
      if (dIn < 1) pitch = -0.28 * Math.sin(dIn * Math.PI);
    } else if (x + EAGLE_W < def.x0) {
      var dOut = Math.min(1, (def.x0 - (x + EAGLE_W)) / EAGLE_SWOOP_DIST);
      lift = EAGLE_CRUISE_LIFT * smoothstep(dOut);
      if (dOut < 1) pitch = 0.28 * Math.sin(dOut * Math.PI);
    }
    return {
      x: x,
      // Bottom sits at groundY-32 during sweep: clips standing tiger by 14px,
      // clears a ducked one by 10px. eagleIsDuckable() holds this invariant.
      y: attackY - lift,
      w: EAGLE_W,
      h: EAGLE_H,
      pitch: pitch
    };
  }

  // True when a standing player at this ground line would be hit during the
  // eagle's low sweep over [x0, x1], but a ducking one would not.
  function eagleIsDuckable(def) {
    var startX = def.x1 + EAGLE_MARGIN;
    var endX = def.x0 - EAGLE_MARGIN;
    var targetX = (def.x0 + def.x1 - EAGLE_W) / 2;
    var u = (startX - targetX) / (startX - endX);
    var t = (u - (def.phase || 0)) * def.period;
    var e = eagleRect(def, t);
    var standTop = def.groundY - STAND_H;
    var duckTop = def.groundY - DUCK_H;
    return standTop < e.y + e.h && duckTop >= e.y + e.h;
  }

  // Lava fireballs erupt vertically out of the lava on a deterministic parabola.
  function fireballCircle(def, t) {
    var u = (t / def.period + (def.phase || 0)) % 1;
    if (u < 0) u += 1;
    var activeWindow = 0.55;
    if (u < activeWindow) {
      var p = u / activeWindow;
      var y = def.baseY - 4 * p * (1 - p) * def.height;
      return {
        x: def.x,
        y: y,
        r: def.r || 14,
        active: true,
        rising: p < 0.5,
        warning: 0
      };
    }
    var warnStart = 0.80;
    return {
      x: def.x,
      y: def.baseY,
      r: def.r || 14,
      active: false,
      rising: true,
      warning: u >= warnStart ? (u - warnStart) / (1 - warnStart) : 0
    };
  }

  // Flame vents embedded in a gold bar: idle -> warn -> active vertical jet.
  function flameRect(def, t) {
    var u = (t / def.period + (def.phase || 0)) % 1;
    if (u < 0) u += 1;
    var w = def.w || 24;
    var maxH = def.h || 72;
    var activeWindow = 0.30;
    if (u < activeWindow) {
      var p = u / activeWindow;
      var scale = p < 0.16 ? p / 0.16 : (p > 0.84 ? (1 - p) / 0.16 : 1);
      var h = Math.max(8, maxH * scale);
      return {
        x: def.x,
        y: def.groundY - h,
        w: w,
        h: h,
        state: 'active',
        warn: 0
      };
    }
    var warnStart = 0.76;
    if (u >= warnStart) {
      return {
        x: def.x,
        y: def.groundY,
        w: w,
        h: 0,
        state: 'warn',
        warn: (u - warnStart) / (1 - warnStart)
      };
    }
    return { x: def.x, y: def.groundY, w: w, h: 0, state: 'idle', warn: 0 };
  }

  // Crumbling gold bars shake when stepped on, then drop and respawn.
  var CRUMBLE_DELAY = 0.65;
  var CRUMBLE_RESPAWN = 2.4;

  function stepCrumble(st, standingOn, dt) {
    if (st.state === 'solid') {
      if (standingOn) return { state: 'shaking', timer: 0 };
      return st;
    }
    var nextT = st.timer + dt;
    if (st.state === 'shaking') {
      if (nextT >= CRUMBLE_DELAY) return { state: 'gone', timer: 0 };
      return { state: 'shaking', timer: nextT };
    }
    if (nextT >= CRUMBLE_RESPAWN) return { state: 'solid', timer: 0 };
    return { state: 'gone', timer: nextT };
  }

  function circleHitsRect(c, r) {
    var nx = Math.max(r.x, Math.min(c.x, r.x + r.w));
    var ny = Math.max(r.y, Math.min(c.y, r.y + r.h));
    var dx = c.x - nx;
    var dy = c.y - ny;
    return dx * dx + dy * dy < c.r * c.r;
  }

  // Axis-separated resolution. X first, then Y — resolving both at once is
  // where wall-sticking and floor-tunnelling come from.
  function resolveX(box, dx, solids) {
    var next = { x: box.x + dx, y: box.y, w: box.w, h: box.h };
    for (var i = 0; i < solids.length; i++) {
      var s = solids[i];
      if (!aabb(next, s)) continue;
      if (dx > 0) next.x = s.x - next.w;
      else if (dx < 0) next.x = s.x + s.w;
      else {
        var pushLeft = (next.x + next.w) - s.x;
        var pushRight = (s.x + s.w) - next.x;
        next.x = pushLeft < pushRight ? s.x - next.w : s.x + s.w;
      }
    }
    return next.x;
  }

  function resolveY(box, dy, solids) {
    var next = { x: box.x, y: box.y + dy, w: box.w, h: box.h };
    var out = { y: next.y, vy: null, grounded: false, groundIndex: -1 };
    for (var i = 0; i < solids.length; i++) {
      var s = solids[i];
      if (!aabb(next, s)) continue;
      if (dy > 0) {
        next.y = s.y - next.h;
        out.grounded = true;
        out.groundIndex = i;
      } else {
        next.y = s.y + s.h;
      }
      out.vy = 0;
      out.y = next.y;
    }
    out.y = next.y;
    return out;
  }

  function applyGravity(vy, dt) {
    return Math.min(vy + GRAVITY * dt, MAX_FALL);
  }

  // Coyote time + jump buffer. ~20 lines that decide whether the game feels
  // fair or feels broken to a seven-year-old.
  function shouldJump(coyoteLeft, bufferLeft) {
    return coyoteLeft > 0 && bufferLeft > 0;
  }

  // How far a running jump actually carries you when the landing is `step`
  // pixels HIGHER than the takeoff. Gap and step are not independent budgets —
  // a 140px gap is clearable flat and unclearable with a 40px step up.
  // Solves 0.5*g*t^2 + v0*t = -step for the descending root.
  function jumpReach(step) {
    var disc = JUMP_VELOCITY * JUMP_VELOCITY - 2 * GRAVITY * (step || 0);
    if (disc < 0) return 0; // that height is simply not jumpable
    var t = (-JUMP_VELOCITY + Math.sqrt(disc)) / GRAVITY;
    return MOVE_SPEED * t;
  }

  // A ducked player can only stand up if nothing occupies the extra headroom.
  function canStandUp(box, solids) {
    var tall = { x: box.x, y: box.y + box.h - STAND_H, w: box.w, h: STAND_H };
    for (var i = 0; i < solids.length; i++) {
      if (aabb(tall, solids[i])) return false;
    }
    return true;
  }

  var API = {
    GRAVITY: GRAVITY,
    MOVE_SPEED: MOVE_SPEED,
    DUCK_SPEED: DUCK_SPEED,
    JUMP_VELOCITY: JUMP_VELOCITY,
    MAX_FALL: MAX_FALL,
    COYOTE_TIME: COYOTE_TIME,
    JUMP_BUFFER: JUMP_BUFFER,
    STAND_H: STAND_H,
    DUCK_H: DUCK_H,
    PLAYER_W: PLAYER_W,
    EAGLE_W: EAGLE_W,
    EAGLE_H: EAGLE_H,
    EAGLE_CRUISE_LIFT: EAGLE_CRUISE_LIFT,
    EAGLE_SWOOP_DIST: EAGLE_SWOOP_DIST,
    EAGLE_MARGIN: EAGLE_MARGIN,
    CRUMBLE_DELAY: CRUMBLE_DELAY,
    CRUMBLE_RESPAWN: CRUMBLE_RESPAWN,
    aabb: aabb,
    oscillate: oscillate,
    peakSpeed: peakSpeed,
    moverRect: moverRect,
    spikeCircle: spikeCircle,
    eagleRect: eagleRect,
    eagleIsDuckable: eagleIsDuckable,
    fireballCircle: fireballCircle,
    flameRect: flameRect,
    stepCrumble: stepCrumble,
    circleHitsRect: circleHitsRect,
    resolveX: resolveX,
    resolveY: resolveY,
    applyGravity: applyGravity,
    shouldJump: shouldJump,
    jumpReach: jumpReach,
    canStandUp: canStandUp
  };

  root.Physics = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
