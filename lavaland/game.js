// Loop, input, audio, persistence and rendering. All physics decisions live in
// physics.js so they can be unit-tested; this file drives the live experience.
(function () {
  'use strict';

  var P = window.Physics;
  var LEVELS = window.LEVELS;
  var LAVA_Y = LEVELS.LAVA_Y;

  var VIEW_W = 960;
  var VIEW_H = 540;
  var STEP = 1 / 120; // fixed physics step — decoupled from display refresh rate
  var DEATH_PAUSE = 1.0; // full 1-second pause on death so players see what hit them
  var CLEAR_LOCKOUT = 0.35; // prevent jump-mashing from skipping LEVEL CLEAR
  var MAX_FRAME_DT = 0.05; // clamp frame delta to max 6 physics steps — prevents lag teleports

  var canvas = document.getElementById('game');
  var pixiRenderer = null;
  var ctx = null;
  if (window.PIXI && window.createPixiRenderer) {
    try {
      pixiRenderer = window.createPixiRenderer(canvas, VIEW_W, VIEW_H, LAVA_Y);
    } catch (e) {
      pixiRenderer = null;
    }
  }
  if (!pixiRenderer) {
    ctx = canvas.getContext('2d');
  }

  // ------------------------------------------------------- real photo sprites
  function loadSprite(src) {
    if (typeof Image === 'undefined') return null;
    var img = new Image();
    img.src = src;
    return img;
  }
  function spriteReady(img) {
    return !!(img && img.complete && img.naturalWidth > 0);
  }
  var SPRITES = {
    tiger: loadSprite('assets/tiger.png'),
    tigerBody: loadSprite('assets/tiger-body.png'),
    tigerTail: loadSprite('assets/tiger-tail.png'),
    tigerBackFar: loadSprite('assets/tiger-back-far.png'),
    tigerBackNear: loadSprite('assets/tiger-back-near.png'),
    tigerFrontFar: loadSprite('assets/tiger-front-far.png'),
    tigerFrontNear: loadSprite('assets/tiger-front-near.png'),
    eagle: loadSprite('assets/eagle.png'),
    meat: loadSprite('assets/meat.png'),
    bgVolcano: loadSprite('assets/bg-volcano.jpg'),
    lavaTex: loadSprite('assets/lava-tex.jpg'),
    goldTex: loadSprite('assets/gold-tex.jpg')
  };
  var lavaPattern = null;
  var goldPattern = null;
  function tigerRigReady() {
    return spriteReady(SPRITES.tigerBody) && spriteReady(SPRITES.tigerTail) &&
           spriteReady(SPRITES.tigerBackFar) && spriteReady(SPRITES.tigerBackNear) &&
           spriteReady(SPRITES.tigerFrontFar) && spriteReady(SPRITES.tigerFrontNear);
  }

  function resize() {
    if (pixiRenderer) {
      pixiRenderer.resize();
      return;
    }
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = VIEW_W * dpr;
    canvas.height = VIEW_H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
  }
  resize();
  window.addEventListener('resize', resize);

  // ------------------------------------------------------------- persistence
  var STORAGE_KEY = 'lavaland_progress_v1';

  function loadProgress() {
    try {
      if (typeof localStorage === 'undefined') return { levelIndex: 0, bestLevel: 0, deaths: 0, meats: 0 };
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { levelIndex: 0, bestLevel: 0, deaths: 0, meats: 0 };
      var parsed = JSON.parse(raw);
      return {
        levelIndex: Math.max(0, Math.floor(+parsed.levelIndex || 0)),
        bestLevel: Math.max(0, Math.floor(+parsed.bestLevel || 0)),
        deaths: Math.max(0, Math.floor(+parsed.deaths || 0)),
        meats: Math.max(0, Math.floor(+parsed.meats || 0))
      };
    } catch (e) {
      return { levelIndex: 0, bestLevel: 0, deaths: 0, meats: 0 };
    }
  }

  function saveProgress() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        levelIndex: state.levelIndex,
        bestLevel: state.bestLevel,
        deaths: state.deaths,
        meats: state.meats
      }));
    } catch (e) { /* ignore storage errors */ }
  }

  // --------------------------------------------------------- Web Audio synth
  var audioCtx = null;
  var muted = false;
  function getAudio() {
    if (muted) return null;
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { audioCtx = new AC(); } catch (e) { return null; }
    return audioCtx;
  }

  function playTone(type, f0, f1, dur, gainPeak, delay) {
    var ac = getAudio();
    if (!ac) return;
    var t0 = ac.currentTime + (delay || 0);
    var osc = ac.createOscillator();
    var g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function playNoise(dur, gainPeak, freq) {
    var ac = getAudio();
    if (!ac) return;
    var len = Math.max(1, Math.floor(ac.sampleRate * dur));
    var buf = ac.createBuffer(1, len, ac.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    var src = ac.createBufferSource();
    src.buffer = buf;
    var filter = ac.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq || 900;
    var g = ac.createGain();
    var t0 = ac.currentTime;
    g.gain.setValueAtTime(gainPeak, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(ac.destination);
    src.start(t0);
  }

  var sfx = {
    jump: function () { playTone('triangle', 260, 560, 0.11, 0.12); },
    land: function () { playTone('sine', 120, 62, 0.05, 0.06); },
    crumble: function () { playNoise(0.14, 0.08, 650); },
    die: function (cause) {
      // Deep obsidian thump (clean sine, never buzzy) + eerie haunting ghost chime
      playTone('sine', 115, 36, 0.28, 0.16, 0.00);
      playTone('sine', 659.25, 648, 0.45, 0.07, 0.05);
      playTone('sine', 622.25, 610, 0.55, 0.075, 0.16);
      playTone('triangle', 493.88, 466.16, 0.72, 0.08, 0.28);
      if (cause === 'lava' || cause === 'fireball' || cause === 'flame') {
        playNoise(0.45, 0.06, 2200); // soft rising volcanic steam hiss
      } else {
        playNoise(0.35, 0.045, 1600); // ghostly wind whisper
      }
    },
    clear: function () {
      playTone('triangle', 523.25, 523.25, 0.11, 0.12, 0.00);
      playTone('triangle', 659.25, 659.25, 0.11, 0.12, 0.09);
      playTone('triangle', 783.99, 783.99, 0.12, 0.12, 0.18);
      playTone('triangle', 1046.5, 1046.5, 0.26, 0.14, 0.27);
    }
  };

  // ------------------------------------------------------------------ input
  // Gameplay is arrow keys only. Menus also accept Space/Enter/click.
  var keys = { left: false, right: false, up: false, down: false };
  var MAP = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down'
  };

  function clearKeys() {
    keys.left = false;
    keys.right = false;
    keys.up = false;
    keys.down = false;
  }

  window.addEventListener('blur', clearKeys);

  window.addEventListener('keydown', function (e) {
    if (e.key === 'm' || e.key === 'M') {
      muted = !muted;
      return;
    }
    // Optional menu shortcuts: R resets to Level 1 from title; Space/Enter advance menus.
    if (state.mode === 'title' && (e.key === 'r' || e.key === 'R')) {
      state.levelIndex = 0;
      state.deaths = 0;
      state.meats = 0;
      saveProgress();
      loadLevel(0);
      state.mode = 'play';
      return;
    }
    if (state.mode !== 'play' && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      advance();
      return;
    }
    var k = MAP[e.key];
    if (!k) return;
    e.preventDefault();
    if (k === 'up' && !keys.up) {
      state.jumpBuffer = P.JUMP_BUFFER;
      if (state.mode !== 'play') advance();
    }
    keys[k] = true;
  });

  window.addEventListener('keyup', function (e) {
    var k = MAP[e.key];
    if (!k) return;
    e.preventDefault();
    // Variable jump height: releasing Up early while rising gently trims upward velocity
    if (k === 'up' && state.mode === 'play' && state.player && state.player.vy < -260) {
      state.player.vy *= 0.58;
    }
    keys[k] = false;
  });

  canvas.addEventListener('pointerdown', function () {
    if (state.mode === 'title' || state.mode === 'cleared') advance();
  });

  // ------------------------------------------------------------------ state
  var saved = loadProgress();
  var state = {
    mode: 'title', // title | play | dead | cleared
    levelIndex: saved.levelIndex,
    bestLevel: Math.max(saved.bestLevel, saved.levelIndex),
    level: null,
    t: 0,          // level clock, drives every deterministic hazard
    modeTimer: 0,
    deaths: saved.deaths,
    meats: saved.meats,
    deathCause: null,
    camX: 0,
    jumpBuffer: 0,
    coyote: 0,
    player: null,
    solids: [],
    crumbles: [],
    particles: [],
    runAnim: 0
  };

  function spawnBurst(x, y, count, colors, speedMin, speedMax, grav) {
    for (var i = 0; i < count; i++) {
      var a = -Math.PI + Math.random() * Math.PI * 2;
      var sp = speedMin + Math.random() * (speedMax - speedMin);
      state.particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 90,
        r: 2.5 + Math.random() * 3.5,
        color: colors[i % colors.length],
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        grav: grav === undefined ? 650 : grav
      });
    }
  }

  function updateParticles(dt) {
    for (var i = state.particles.length - 1; i >= 0; i--) {
      var pt = state.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      pt.vy += pt.grav * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }
  }

  function loadLevel(i) {
    var lvl = LEVELS.getLevel(i);
    state.levelIndex = i;
    if (i > state.bestLevel) state.bestLevel = i;
    state.level = lvl;
    state.t = 0;
    state.coyote = 0;
    state.jumpBuffer = 0;
    state.runAnim = 0;
    state.deathCause = null;
    state.particles = [];
    state.crumbles = (lvl.crumbles || []).map(function () {
      return { state: 'solid', timer: 0 };
    });
    state.player = {
      x: lvl.spawn.x,
      y: lvl.spawn.y,
      w: P.PLAYER_W,
      h: P.STAND_H,
      vx: 0,
      vy: 0,
      facing: 1,
      ducking: false,
      grounded: false,
      ride: -1 // index into level.movers when standing on one, else -1
    };
    state.camX = clamp(lvl.spawn.x - VIEW_W / 2, 0, Math.max(0, lvl.width - VIEW_W));
    saveProgress();
  }

  function advance() {
    if (state.mode === 'title') {
      loadLevel(state.levelIndex);
      state.mode = 'play';
    } else if (state.mode === 'cleared') {
      if (state.modeTimer < CLEAR_LOCKOUT) return;
      loadLevel(state.levelIndex + 1);
      state.mode = 'play';
    }
    // Note: 'dead' mode intentionally waits for the full 1-second DEATH_PAUSE.
  }

  function die(cause) {
    state.deaths++;
    state.mode = 'dead';
    state.modeTimer = 0;
    state.deathCause = cause || 'hazard';
    saveProgress();
    sfx.die(state.deathCause);
    var pl = state.player;
    var cx = pl.x + pl.w / 2;
    var cy = state.deathCause === 'lava' ? LAVA_Y - 4 : pl.y + pl.h / 2;
    // Rising spectral soul embers + dark smoke wisps
    var emberCols = (state.deathCause === 'lava' || state.deathCause === 'fireball' || state.deathCause === 'flame')
      ? ['#fff3b0', '#ff9f1c', '#9d4edd', '#c7f9ff']
      : ['#c7f9ff', '#9d4edd', '#e0aaff', '#ffffff'];
    spawnBurst(cx, cy, 16, emberCols, 25, 130, -140); // negative gravity: floats upward eerily
    spawnBurst(cx, cy, 10, ['rgba(18,8,34,0.85)', 'rgba(48,16,74,0.75)'], 20, 95, -90);
  }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // ----------------------------------------------------------------- update
  function update(dt) {
    state.modeTimer += dt;
    updateParticles(dt);

    if (state.mode !== 'play') {
      // Full 1-second pause on death so the player clearly sees what hit them.
      if (state.mode === 'dead' && state.modeTimer >= DEATH_PAUSE) {
        loadLevel(state.levelIndex);
        state.mode = 'play';
      }
      return;
    }

    var lvl = state.level;
    var pl = state.player;
    var tPrev = state.t;
    state.t += dt;

    state.jumpBuffer = Math.max(0, state.jumpBuffer - dt);

    // Moving blocks carry whoever is standing on them.
    var movers = lvl.movers.map(function (m) { return P.moverRect(m, state.t); });
    if (pl.ride >= 0) {
      var was = P.moverRect(lvl.movers[pl.ride], tPrev);
      var now = movers[pl.ride];
      pl.x += now.x - was.x;
      pl.y += now.y - was.y;
    }

    // Build solids list: [bars..., movers..., active crumbles...]
    var solids = lvl.bars.concat(movers);
    var crumbleMap = []; // maps solid index -> crumble index
    var crumbleDefs = lvl.crumbles || [];
    for (var ci = 0; ci < crumbleDefs.length; ci++) {
      if (state.crumbles[ci].state !== 'gone') {
        crumbleMap[solids.length] = ci;
        solids.push(crumbleDefs[ci]);
      }
    }
    state.solids = solids;

    // duck / stand, keeping the feet planted
    var wantDuck = keys.down;
    if (wantDuck && !pl.ducking) {
      pl.y += P.STAND_H - P.DUCK_H;
      pl.h = P.DUCK_H;
      pl.ducking = true;
    } else if (!wantDuck && pl.ducking && P.canStandUp(pl, solids)) {
      pl.y -= P.STAND_H - P.DUCK_H;
      pl.h = P.STAND_H;
      pl.ducking = false;
    }

    var speed = pl.ducking ? P.DUCK_SPEED : P.MOVE_SPEED;
    pl.vx = (keys.right ? speed : 0) - (keys.left ? speed : 0);
    if (pl.vx > 0) pl.facing = 1;
    if (pl.vx < 0) pl.facing = -1;
    if (pl.vx !== 0 && pl.grounded) state.runAnim += dt * 13;

    if (P.shouldJump(state.coyote, state.jumpBuffer) && !pl.ducking) {
      pl.vy = P.JUMP_VELOCITY;
      state.coyote = 0;
      state.jumpBuffer = 0;
      pl.grounded = false;
      pl.ride = -1;
      sfx.jump();
      spawnBurst(pl.x + pl.w / 2, pl.y + pl.h, 6, ['rgba(255,235,190,0.75)', 'rgba(255,190,110,0.6)'], 25, 85, 220);
    }

    var wasGrounded = pl.grounded;
    var prevVy = pl.vy;
    pl.vy = P.applyGravity(pl.vy, dt);

    pl.x = P.resolveX(pl, pl.vx * dt, solids);
    var yr = P.resolveY(pl, pl.vy * dt, solids);
    pl.y = yr.y;
    if (yr.vy !== null) pl.vy = yr.vy;

    var stoodCrumble = -1;
    if (yr.grounded) {
      if (!wasGrounded && prevVy > 180) {
        sfx.land();
        spawnBurst(pl.x + pl.w / 2, pl.y + pl.h, 5, ['rgba(255,235,190,0.65)', 'rgba(255,180,90,0.55)'], 20, 75, 260);
      }
      pl.grounded = true;
      state.coyote = P.COYOTE_TIME;
      var mStart = lvl.bars.length;
      var mEnd = mStart + movers.length;
      if (yr.groundIndex >= mStart && yr.groundIndex < mEnd) {
        pl.ride = yr.groundIndex - mStart;
      } else {
        pl.ride = -1;
      }
      if (crumbleMap[yr.groundIndex] !== undefined) {
        stoodCrumble = crumbleMap[yr.groundIndex];
      }
    } else {
      if (pl.grounded) state.coyote = P.COYOTE_TIME; // just walked off an edge
      pl.grounded = false;
      pl.ride = -1;
      state.coyote = Math.max(0, state.coyote - dt);
    }

    // Step crumbling bars
    for (var cj = 0; cj < crumbleDefs.length; cj++) {
      var prevC = state.crumbles[cj];
      var nextC = P.stepCrumble(prevC, cj === stoodCrumble, dt);
      if (prevC.state === 'solid' && nextC.state === 'shaking') {
        sfx.crumble();
        var cb = crumbleDefs[cj];
        spawnBurst(cb.x + cb.w / 2, cb.y + cb.h, 6, ['#ffe07a', '#d98a1c'], 20, 80, 400);
      }
      state.crumbles[cj] = nextC;
    }

    pl.x = clamp(pl.x, 0, lvl.width - pl.w);

    // hazards
    if (pl.y + pl.h > LAVA_Y) return die('lava');

    for (var i = 0; i < lvl.spikes.length; i++) {
      if (P.circleHitsRect(P.spikeCircle(lvl.spikes[i], state.t), pl)) return die('spike');
    }
    for (var j = 0; j < lvl.eagles.length; j++) {
      if (P.aabb(P.eagleRect(lvl.eagles[j], state.t), pl)) return die('eagle');
    }
    var fireballs = lvl.fireballs || [];
    for (var fi = 0; fi < fireballs.length; fi++) {
      var fb = P.fireballCircle(fireballs[fi], state.t);
      if (fb.active && P.circleHitsRect(fb, pl)) return die('fireball');
    }
    var flames = lvl.flames || [];
    for (var fli = 0; fli < flames.length; fli++) {
      var fl = P.flameRect(flames[fli], state.t);
      if (fl.state === 'active' && P.aabb(fl, pl)) return die('flame');
    }

    // the flag with the meat on it
    var goal = { x: lvl.goal.x, y: lvl.goal.y, w: 30, h: 48 };
    if (P.aabb(goal, pl)) {
      state.mode = 'cleared';
      state.modeTimer = 0;
      state.meats++;
      if (state.levelIndex + 1 > state.bestLevel) state.bestLevel = state.levelIndex + 1;
      saveProgress();
      sfx.clear();
      spawnBurst(lvl.goal.x + 20, lvl.goal.y - 10, 26, ['#ffe07a', '#ff595e', '#7ee3ff', '#ffffff'], 80, 260, 480);
      return;
    }

    var targetCam = clamp(pl.x + pl.w / 2 - VIEW_W / 2, 0, Math.max(0, lvl.width - VIEW_W));
    state.camX += (targetCam - state.camX) * Math.min(1, dt * 8);
  }

  // ----------------------------------------------------------------- render
  // Realistic jagged branching volcanic lightning crackling in the distant storm
  function drawVolcanicLightning(t) {
    // Periodic dramatic double-flash cycle every ~5.2s, with a subtle lingering glow
    var cyc = t % 5.2;
    var intensity = 0;
    if (cyc < 0.14) intensity = 0.95;
    else if (cyc < 0.24) intensity = 0.25;
    else if (cyc < 0.36) intensity = 0.78;
    else if (cyc < 0.75) intensity = 0.32 * (1 - (cyc - 0.36) / 0.39);
    else intensity = 0.10 + 0.04 * Math.sin(t * 7.3); // faint distant storm glow

    var strikeIdx = Math.floor(t / 5.2);
    var baseX = ((strikeIdx * 317 + 580 - state.camX * 0.16) % (VIEW_W - 180) + (VIEW_W - 180)) % (VIEW_W - 180) + 90;

    ctx.save();
    // Distant storm cloud illumination flash
    if (intensity > 0.2) {
      var glow = ctx.createRadialGradient(baseX, 110, 10, baseX, 130, 320);
      glow.addColorStop(0, 'rgba(215, 225, 255, ' + (intensity * 0.28) + ')');
      glow.addColorStop(0.5, 'rgba(150, 140, 235, ' + (intensity * 0.12) + ')');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }

    if (intensity > 0.16) {
      // Deterministic jagged lightning path per strike
      var seed = (strikeIdx + 1) * 19937;
      function lrand() {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      }
      var pts = [{ x: baseX, y: 0 }];
      var cx = baseX, cy = 0;
      var branches = [];
      for (var seg = 0; seg < 11; seg++) {
        cy += 22 + lrand() * 14;
        cx += (lrand() - 0.5) * 44;
        pts.push({ x: cx, y: cy });
        if (seg >= 2 && seg <= 8 && lrand() < 0.45) {
          var bPts = [{ x: cx, y: cy }];
          var bx = cx, by = cy;
          var dir = lrand() < 0.5 ? -1 : 1;
          for (var bs = 0; bs < 4; bs++) {
            by += 16 + lrand() * 12;
            bx += dir * (10 + lrand() * 20);
            bPts.push({ x: bx, y: by });
          }
          branches.push(bPts);
        }
      }

      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      function strokeChain(chain, width, color) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(chain[0].x, chain[0].y);
        for (var i = 1; i < chain.length; i++) ctx.lineTo(chain[i].x, chain[i].y);
        ctx.stroke();
      }

      // Multi-pass additive glow (zero shadowBlur lag)
      strokeChain(pts, 10, 'rgba(130, 165, 255, ' + (intensity * 0.16) + ')');
      strokeChain(pts, 4.5, 'rgba(165, 195, 255, ' + (intensity * 0.45) + ')');
      strokeChain(pts, 1.8, 'rgba(255, 252, 245, ' + intensity + ')');
      for (var b = 0; b < branches.length; b++) {
        strokeChain(branches[b], 3.5, 'rgba(165, 195, 255, ' + (intensity * 0.22) + ')');
        strokeChain(branches[b], 1.1, 'rgba(220, 232, 255, ' + (intensity * 0.72) + ')');
      }
    }
    ctx.restore();
  }

  function drawBackground(t) {
    if (spriteReady(SPRITES.bgVolcano)) {
      var bg = SPRITES.bgVolcano;
      var bw = bg.naturalWidth; // 1920 seamless panorama
      var shift = Math.floor(-((state.camX * 0.14) % bw));
      if (shift > 0) shift -= bw;
      ctx.drawImage(bg, shift, 0, bw + 1, VIEW_H);
      if (shift + bw < VIEW_W) ctx.drawImage(bg, shift + bw, 0, bw + 1, VIEW_H);

      // Bright volcanic dusk-twilight wash lifts all black sky areas into rich
      // smoky violet-amber so the entire world feels vibrant and clearly visible.
      var veil = ctx.createLinearGradient(0, 0, 0, VIEW_H);
      veil.addColorStop(0, 'rgba(78, 56, 124, 0.62)');
      veil.addColorStop(0.45, 'rgba(116, 52, 86, 0.44)');
      veil.addColorStop(0.82, 'rgba(138, 56, 36, 0.32)');
      veil.addColorStop(1, 'rgba(150, 62, 20, 0.26)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    } else {
      var sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
      sky.addColorStop(0, '#120829');
      sky.addColorStop(0.55, '#351042');
      sky.addColorStop(1, '#732018');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }

    // Breathing molten horizon glow reflecting up into the volcanic ash clouds
    var heatPulse = 0.16 + 0.05 * Math.sin(t * 2.1);
    var horiz = ctx.createLinearGradient(0, LAVA_Y - 190, 0, LAVA_Y + 10);
    horiz.addColorStop(0, 'rgba(255, 90, 10, 0)');
    horiz.addColorStop(0.65, 'rgba(255, 85, 12, ' + (heatPulse * 0.65) + ')');
    horiz.addColorStop(1, 'rgba(255, 140, 30, ' + heatPulse + ')');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = horiz;
    ctx.fillRect(0, LAVA_Y - 190, VIEW_W, 200);
    ctx.restore();

    drawVolcanicLightning(t);

    // Distant slow drifting volcanic embers in the background air
    ctx.save();
    for (var i = 0; i < 24; i++) {
      var ex = ((i * 193 - state.camX * 0.28 + t * (10 + (i % 4) * 5)) % (VIEW_W + 40) + (VIEW_W + 40)) % (VIEW_W + 40) - 20;
      var ey = VIEW_H - ((i * 97 + t * (18 + (i % 5) * 6)) % VIEW_H);
      var er = 1.0 + (i % 3) * 0.6;
      var ea = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 3.5 + i));
      ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 220, 130, ' + ea + ')' : 'rgba(255, 115, 30, ' + ea + ')';
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawLava(t) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, LAVA_Y + 14);
    for (var x = 0; x <= VIEW_W; x += 12) {
      var wx = x + state.camX;
      var y = LAVA_Y + Math.sin(wx * 0.02 + t * 2.2) * 5 + Math.sin(wx * 0.007 - t * 1.3) * 4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(VIEW_W, VIEW_H);
    ctx.lineTo(0, VIEW_H);
    ctx.closePath();

    // Fill with real scrolling Kilauea molten lava photography
    if (spriteReady(SPRITES.lavaTex)) {
      if (!lavaPattern) lavaPattern = ctx.createPattern(SPRITES.lavaTex, 'repeat');
      var lw = SPRITES.lavaTex.naturalWidth || 640;
      ctx.save();
      ctx.clip();
      var scrollX = -(((state.camX + t * 18) % lw + lw) % lw);
      var scrollY = LAVA_Y - 12 + Math.sin(t * 1.2) * 3;
      ctx.translate(scrollX, scrollY);
      ctx.fillStyle = lavaPattern;
      ctx.fillRect(-scrollX - 16, -20, VIEW_W + 32, VIEW_H - LAVA_Y + 60);
      ctx.restore();

      // Warm molten depth tint over the texture
      var tint = ctx.createLinearGradient(0, LAVA_Y - 6, 0, VIEW_H);
      tint.addColorStop(0, 'rgba(255, 195, 70, 0.34)');
      tint.addColorStop(0.28, 'rgba(255, 95, 10, 0.18)');
      tint.addColorStop(1, 'rgba(65, 8, 2, 0.55)');
      ctx.fillStyle = tint;
      ctx.fill();
    } else {
      var g = ctx.createLinearGradient(0, LAVA_Y - 10, 0, VIEW_H);
      g.addColorStop(0, '#ffd166');
      g.addColorStop(0.25, '#ff7b00');
      g.addColorStop(1, '#8c1b07');
      ctx.fillStyle = g;
      ctx.fill();
    }

    // Incandescent glowing molten rim along the undulating lava crest (zero shadowBlur lag)
    ctx.beginPath();
    for (var rx = 0; rx <= VIEW_W; rx += 16) {
      var rwx = rx + state.camX;
      var ry = LAVA_Y + Math.sin(rwx * 0.02 + t * 2.2) * 5 + Math.sin(rwx * 0.007 - t * 1.3) * 4;
      if (rx === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.strokeStyle = 'rgba(255, 120, 15, 0.38)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 228, 125, 0.92)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.restore();

    // Rising foreground volcanic sparks & heat shimmer above the lava (zero shadowBlur lag)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < 16; i++) {
      var px = ((i * 157 - state.camX * 1.05 + t * (22 + (i % 3) * 11)) % (VIEW_W + 60) + (VIEW_W + 60)) % (VIEW_W + 60) - 30;
      var py = LAVA_Y + 12 - ((i * 53 + t * (26 + (i % 4) * 9)) % 170);
      var fade = clamp(1 - (LAVA_Y - py) / 170, 0, 1);
      var pr = 1.4 + (i % 3) * 0.85;
      ctx.fillStyle = 'rgba(255, 120, 20, ' + (fade * 0.28) + ')';
      ctx.beginPath();
      ctx.arc(px, py, pr * 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 215, 120, ' + (fade * 0.85) + ')';
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function goldBar(r, moving, vertical) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 4);

    if (spriteReady(SPRITES.goldTex)) {
      if (!goldPattern) goldPattern = ctx.createPattern(SPRITES.goldTex, 'repeat');
      ctx.save();
      ctx.clip();
      ctx.translate(r.x, r.y);
      ctx.fillStyle = goldPattern;
      ctx.fillRect(0, 0, r.w, r.h);
      ctx.restore();
    } else {
      var g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, moving ? '#ffe9a8' : '#ffe07a');
      g.addColorStop(0.5, moving ? '#f0a92c' : '#e8b12a');
      g.addColorStop(1, moving ? '#a86a10' : '#9c6b10');
      ctx.fillStyle = g;
      ctx.fill();
    }

    // Crisp forged-ingot bevel border + warm molten orange lava bounce light underneath
    ctx.strokeStyle = 'rgba(42, 18, 2, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 252, 230, 0.55)';
    ctx.fillRect(r.x + 3, r.y + 2, r.w - 6, 2);

    // Reflected molten lava glow on the underside of each floating gold bar
    var under = ctx.createLinearGradient(0, r.y + r.h - 6, 0, r.y + r.h);
    under.addColorStop(0, 'rgba(255, 110, 15, 0)');
    under.addColorStop(1, 'rgba(255, 125, 25, 0.55)');
    ctx.fillStyle = under;
    ctx.fillRect(r.x + 2, r.y + r.h - 6, r.w - 4, 5);

    if (moving) {
      ctx.strokeStyle = 'rgba(65, 28, 0, 0.72)';
      ctx.lineWidth = 2;
      var my = r.y + r.h / 2;
      for (var cx = r.x + 12; cx < r.x + r.w - 8; cx += 17) {
        ctx.beginPath();
        if (vertical) {
          ctx.moveTo(cx - 5, my + 3);
          ctx.lineTo(cx, my - 3);
          ctx.lineTo(cx + 5, my + 3);
        } else {
          ctx.moveTo(cx, r.y + 5);
          ctx.lineTo(cx + 5, my);
          ctx.lineTo(cx, r.y + r.h - 5);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawCrumbleBar(r, st, now) {
    if (st.state === 'gone') {
      // Faint dotted outline while regenerating so the player sees it's coming back
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 200, 100, 0.25)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.restore();
      return;
    }
    var shakeX = st.state === 'shaking' ? Math.sin(now * 58) * 3.5 : 0;
    var shakeY = st.state === 'shaking' ? Math.cos(now * 47) * 2.0 : 0;
    var bx = r.x + shakeX;
    var by = r.y + shakeY;

    ctx.save();
    var g = ctx.createLinearGradient(0, by, 0, by + r.h);
    g.addColorStop(0, st.state === 'shaking' ? '#ffcf86' : '#e6a060');
    g.addColorStop(0.5, st.state === 'shaking' ? '#e85d1a' : '#b85c24');
    g.addColorStop(1, '#6b2810');
    ctx.fillStyle = g;
    ctx.strokeStyle = st.state === 'shaking' ? '#fff3b0' : '#ff9f43';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, r.w, r.h, 4);
    ctx.fill();
    ctx.stroke();

    // Glowing magma fracture lines across the bar so it reads as fragile at a glance
    ctx.strokeStyle = st.state === 'shaking' ? '#ffffff' : '#ffe066';
    ctx.lineWidth = 2;
    for (var cx = bx + 22; cx < bx + r.w - 18; cx += 28) {
      ctx.beginPath();
      ctx.moveTo(cx, by + 1);
      ctx.lineTo(cx - 5, by + r.h * 0.48);
      ctx.lineTo(cx + 4, by + r.h * 0.72);
      ctx.lineTo(cx - 2, by + r.h - 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawFireball(def, t) {
    var fb = P.fireballCircle(def, t);
    if (fb.warning > 0) {
      // Bubbling molten warning on the lava surface right before launch
      ctx.save();
      var pulse = 0.5 + 0.5 * Math.sin(t * 28);
      ctx.fillStyle = 'rgba(255, 225, 110, ' + (0.45 + 0.45 * fb.warning) + ')';
      ctx.shadowColor = '#ff7b00';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(fb.x, LAVA_Y - 2, 7 + fb.warning * 10 + pulse * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    if (!fb.active) return;

    ctx.save();
    ctx.translate(fb.x, fb.y);
    // Flame comet tail trailing behind travel direction
    var tailDir = fb.rising ? 1 : -1;
    var tg = ctx.createLinearGradient(0, 0, 0, tailDir * fb.r * 2.5);
    tg.addColorStop(0, 'rgba(255, 190, 50, 0.92)');
    tg.addColorStop(0.5, 'rgba(255, 85, 0, 0.65)');
    tg.addColorStop(1, 'rgba(255, 40, 0, 0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(-fb.r * 0.85, 0);
    ctx.quadraticCurveTo(0, tailDir * fb.r * 2.7, fb.r * 0.85, 0);
    ctx.closePath();
    ctx.fill();

    // Molten core
    ctx.shadowColor = '#ff6d00';
    ctx.shadowBlur = 18;
    var cg = ctx.createRadialGradient(-3, -3, 2, 0, 0, fb.r);
    cg.addColorStop(0, '#ffffff');
    cg.addColorStop(0.35, '#ffe066');
    cg.addColorStop(0.75, '#ff6d00');
    cg.addColorStop(1, '#b51700');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, fb.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawFlameVent(def, t) {
    var fl = P.flameRect(def, t);
    var vx = def.x;
    var vy = def.groundY;
    var vw = def.w || 24;

    // Bright steel vent nozzle embedded in the top of the gold bar
    ctx.save();
    ctx.fillStyle = '#5c6678';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(vx - 3, vy - 6, vw + 6, 9, 3);
    ctx.fill();
    ctx.stroke();

    // Glowing coals inside the vent (always visible so players spot vents early)
    var glow = fl.state === 'active' ? 1 : (fl.state === 'warn' ? 0.55 + 0.45 * fl.warn : 0.45);
    ctx.fillStyle = 'rgba(255, 165, 40, ' + glow + ')';
    ctx.fillRect(vx + 2, vy - 5, vw - 4, 3.5);

    if (fl.state === 'warn') {
      // Hissing pre-eruption sparks
      ctx.fillStyle = 'rgba(255, 220, 100, ' + (0.5 + 0.5 * Math.sin(t * 36)) + ')';
      for (var i = 0; i < 3; i++) {
        var sx = vx + 4 + ((i * 7 + t * 25) % (vw - 8));
        var sy = vy - 7 - ((t * 60 + i * 11) % 18) * fl.warn;
        ctx.beginPath();
        ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (fl.state === 'active') {
      var cx = fl.x + fl.w / 2;
      var sway = Math.sin(t * 24) * 3;
      ctx.shadowColor = 'rgba(255, 110, 0, 0.9)';
      ctx.shadowBlur = 16;

      // Outer orange flame plume
      var fg = ctx.createLinearGradient(0, fl.y, 0, vy);
      fg.addColorStop(0, 'rgba(255, 230, 120, 0.92)');
      fg.addColorStop(0.45, 'rgba(255, 120, 10, 0.95)');
      fg.addColorStop(1, 'rgba(220, 30, 0, 0.95)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(fl.x + 1, vy - 3);
      ctx.quadraticCurveTo(fl.x - 4, fl.y + fl.h * 0.45, cx + sway, fl.y);
      ctx.quadraticCurveTo(fl.x + fl.w + 4, fl.y + fl.h * 0.45, fl.x + fl.w - 1, vy - 3);
      ctx.closePath();
      ctx.fill();

      // Inner white-hot core
      ctx.fillStyle = 'rgba(255, 250, 210, 0.9)';
      ctx.beginPath();
      ctx.moveTo(fl.x + 6, vy - 3);
      ctx.quadraticCurveTo(fl.x + 4, fl.y + fl.h * 0.55, cx + sway * 0.5, fl.y + fl.h * 0.25);
      ctx.quadraticCurveTo(fl.x + fl.w - 4, fl.y + fl.h * 0.55, fl.x + fl.w - 6, vy - 3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSpike(c, t) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(t * 2.4);
    // High-contrast gleaming chrome spikes with bright crimson danger tips
    for (var i = 0; i < 8; i++) {
      var a = (i / 8) * Math.PI * 2;
      ctx.fillStyle = '#ff4d6d';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * c.r * 1.42, Math.sin(a) * c.r * 1.42);
      ctx.lineTo(Math.cos(a + 0.36) * c.r * 0.80, Math.sin(a + 0.36) * c.r * 0.80);
      ctx.lineTo(Math.cos(a - 0.36) * c.r * 0.80, Math.sin(a - 0.36) * c.r * 0.80);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    var g = ctx.createRadialGradient(-c.r * 0.32, -c.r * 0.32, 2, 0, 0, c.r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, '#b8c4d9');
    g.addColorStop(1, '#3d4659');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#ff4d6d';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, c.r * 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Real bald eagle photo soaring and swooping across the sky.
  function drawEagle(r, t) {
    var cx = r.x + r.w / 2;
    var bottomY = r.y + r.h;
    var flap = Math.sin(t * 6.5);

    if (spriteReady(SPRITES.eagle)) {
      var img = SPRITES.eagle;
      var drawW = 148;
      var drawH = drawW * (img.naturalHeight / img.naturalWidth);
      ctx.save();
      ctx.translate(cx, bottomY - 12 + flap * 3.5);
      if (r.pitch) ctx.rotate(r.pitch);
      ctx.scale(1, 1 + flap * 0.045);
      // Soft golden-amber backlight halo (zero shadowBlur lag) so dark eagle
      // wings stand out unmistakably against the twilight volcanic sky.
      var egHalo = ctx.createRadialGradient(0, -drawH * 0.38, 8, 0, -drawH * 0.38, 82);
      egHalo.addColorStop(0, 'rgba(255, 225, 160, 0.34)');
      egHalo.addColorStop(0.55, 'rgba(255, 160, 80, 0.14)');
      egHalo.addColorStop(1, 'rgba(255, 140, 60, 0)');
      ctx.fillStyle = egHalo;
      ctx.beginPath();
      ctx.arc(0, -drawH * 0.38, 82, 0, Math.PI * 2);
      ctx.fill();
      // Align talons/belly to hitbox bottom while majestic raised wings extend upward
      ctx.drawImage(img, -drawW / 2, -drawH + 14, drawW, drawH);
      ctx.restore();
      return;
    }

    var cy = r.y + r.h * 0.56;
    var wingLift = flap * r.h * 0.52;

    ctx.save();
    ctx.translate(cx, cy);
    if (r.pitch) ctx.rotate(r.pitch);

    // Far wing (slightly darker for 3D depth)
    ctx.fillStyle = '#281a0e';
    ctx.strokeStyle = '#120b05';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-8, -6);
    ctx.bezierCurveTo(-24, -44 - wingLift * 0.6, 8, -48 - wingLift * 0.85, 36, -24 - wingLift * 0.7);
    ctx.quadraticCurveTo(18, -6, 4, -2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fanned white tail feathers
    ctx.fillStyle = '#ebe6da';
    ctx.strokeStyle = '#1a120a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(22, -4);
    ctx.lineTo(58, -10);
    ctx.lineTo(62, 0);
    ctx.lineTo(56, 10);
    ctx.lineTo(22, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Muscular dark-brown raptor torso
    var bodyGrad = ctx.createLinearGradient(0, -14, 0, 14);
    bodyGrad.addColorStop(0, '#5a3a20');
    bodyGrad.addColorStop(0.55, '#3b2412');
    bodyGrad.addColorStop(1, '#231409');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.ellipse(2, 1, 31, 13, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Near wing with chestnut coverts & notched primary feathers
    var wg = ctx.createLinearGradient(0, -44 - wingLift, 0, 10);
    wg.addColorStop(0, '#2e1d10');
    wg.addColorStop(0.55, '#59391f');
    wg.addColorStop(1, '#3d2513');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.moveTo(-14, -2);
    ctx.bezierCurveTo(-6, -42 - wingLift * 0.55, 24, -52 - wingLift * 0.95, 56, -28 - wingLift * 0.8);
    // Primary feather notches along wingtip
    ctx.lineTo(49, -18 - wingLift * 0.62);
    ctx.lineTo(53, -13 - wingLift * 0.5);
    ctx.lineTo(41, -7 - wingLift * 0.35);
    ctx.lineTo(44, -2 - wingLift * 0.25);
    ctx.quadraticCurveTo(18, 12, -10, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Subtle feather highlight lines on near wing
    ctx.strokeStyle = 'rgba(180, 135, 85, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-2, -4);
    ctx.quadraticCurveTo(20, -24 - wingLift * 0.5, 44, -18 - wingLift * 0.55);
    ctx.moveTo(2, 1);
    ctx.quadraticCurveTo(20, -14 - wingLift * 0.35, 38, -8 - wingLift * 0.3);
    ctx.stroke();

    // Snowy white head & neck ruff
    ctx.fillStyle = '#f7f4ec';
    ctx.strokeStyle = '#1a120a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-18, -10);
    ctx.quadraticCurveTo(-36, -16, -44, -5);
    ctx.quadraticCurveTo(-45, 5, -32, 8);
    ctx.quadraticCurveTo(-22, 10, -14, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Hooked golden raptor beak
    ctx.fillStyle = '#f5a600';
    ctx.beginPath();
    ctx.moveTo(-42, -7);
    ctx.quadraticCurveTo(-59, -6, -61, 3);
    ctx.quadraticCurveTo(-53, 0, -49, 4);
    ctx.lineTo(-41, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fierce golden eye with brow ridge
    ctx.fillStyle = '#ffcf33';
    ctx.beginPath();
    ctx.arc(-36, -4, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(-36.5, -4, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#2a1d12';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-40, -7);
    ctx.lineTo(-33, -6);
    ctx.stroke();

    // Curved golden talons tucked beneath the body
    ctx.strokeStyle = '#d99826';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-6, 11);
    ctx.lineTo(-10, 17);
    ctx.lineTo(-15, 19);
    ctx.moveTo(-10, 17);
    ctx.lineTo(-6, 20);
    ctx.moveTo(6, 11);
    ctx.lineTo(3, 17);
    ctx.lineTo(-2, 19);
    ctx.stroke();

    ctx.restore();
  }

  // A real piece of roasted meat hanging by twine from a pole hook.
  function drawGoal(g, t) {
    var poleX = g.x + 6;
    var topY = g.y - 54;
    var armLen = 42;
    var hookX = poleX + armLen - 4;
    var sway = Math.sin(t * 2.6) * 0.11;

    ctx.save();
    // Sturdy vertical pole + base plate
    ctx.fillStyle = '#b8c2cc';
    ctx.fillRect(poleX, topY, 6, 102);
    ctx.fillStyle = '#7d8792';
    ctx.fillRect(poleX - 7, g.y + 44, 20, 5);
    // Horizontal crossbar arm + diagonal brace
    ctx.fillStyle = '#c9d1d9';
    ctx.fillRect(poleX, topY, armLen, 5);
    ctx.strokeStyle = '#9aa4b0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(poleX + 5, topY + 18);
    ctx.lineTo(poleX + 20, topY + 4);
    ctx.stroke();
    // Finial cap + hook ring
    ctx.fillStyle = '#ffe07a';
    ctx.beginPath();
    ctx.arc(poleX + 3, topY, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d0d7de';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hookX, topY + 7, 3.5, 0, Math.PI * 2);
    ctx.stroke();

    // Hanging real meat shank swaying gently from the hook
    ctx.translate(hookX, topY + 9);
    ctx.rotate(sway);
    if (spriteReady(SPRITES.meat)) {
      var img = SPRITES.meat;
      var drawH = 74;
      var drawW = drawH * (img.naturalWidth / img.naturalHeight);
      // Soft golden halo behind the hanging meat (no expensive shadowBlur)
      var halo = ctx.createRadialGradient(0, drawH * 0.55, 4, 0, drawH * 0.55, 36);
      halo.addColorStop(0, 'rgba(255, 215, 110, 0.42)');
      halo.addColorStop(1, 'rgba(255, 215, 110, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, drawH * 0.55, 36, 0, Math.PI * 2);
      ctx.fill();
      ctx.drawImage(img, -drawW / 2, 0, drawW, drawH);
    } else {
      // Fallback before image loads (or in headless Node)
      ctx.strokeStyle = '#d9c3a3';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 14);
      ctx.stroke();
      ctx.fillStyle = '#f3e6cf';
      ctx.fillRect(-3, 12, 6, 18);
      ctx.fillStyle = '#964b25';
      ctx.beginPath();
      ctx.ellipse(0, 44, 15, 22, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Articulated real white Bengal tiger photo rig: real legs swing in a
  // quadruped walk/gallop cycle, kick back & reach forward during leaps,
  // and tuck low into a stalking crouch when ducking.
  function drawTiger(pl, t) {
    var x = pl.x, y = pl.y, w = pl.w, h = pl.h;
    var f = pl.facing;
    var duck = pl.ducking;
    var running = pl.grounded && pl.vx !== 0;
    var airborne = !pl.grounded;
    var phase = state.runAnim;

    if (tigerRigReady()) {
      var s = Math.sin(phase);
      var c = Math.cos(phase);
      var bodyPitch = 0;
      var bodyBob = 0;
      var tailAng = Math.sin(t * 2.8) * 0.09;
      var backFarAng = 0;
      var backNearAng = 0;
      var frontFarAng = 0;
      var frontNearAng = 0;

      if (airborne) {
        // Continuous mid-air pounce: nose-up launch -> stretched apex -> paws-ready landing
        var up = clamp(-pl.vy / 650, -1, 1);
        bodyPitch = -0.26 * up;
        frontNearAng = -0.34 - 0.14 * up;
        frontFarAng = -0.58 - 0.16 * up;
        backNearAng = 0.42 + 0.28 * up;
        backFarAng = 0.28 + 0.22 * up;
        tailAng = -0.24 - 0.16 * up;
      } else if (duck) {
        frontNearAng = -0.36 + (running ? -s * 0.26 : 0);
        frontFarAng = -0.48 + (running ? s * 0.26 : 0);
        backNearAng = 0.42 + (running ? s * 0.26 : 0);
        backFarAng = 0.30 + (running ? -s * 0.26 : 0);
        tailAng = Math.sin(t * 4.5) * 0.12;
        bodyBob = running ? Math.abs(c) * 1.4 : 0;
      } else if (running) {
        backNearAng = s * 0.44;
        backFarAng = -s * 0.44;
        frontNearAng = -0.18 - s * 0.42;
        frontFarAng = 0.14 + s * 0.42;
        tailAng = Math.sin(phase * 0.5) * 0.20;
        bodyBob = Math.abs(c) * 3.5;
        bodyPitch = s * 0.045;
      }

      // Uniform scale avoids diagonal limb shearing during rotation!
      var sc = duck ? 0.245 : 0.31;
      var duckDrop = duck ? 4 : 0;

      function drawPart(img, px, py, ang) {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.drawImage(img, -px, -py);
        ctx.restore();
      }

      // Soft grounded contact shadow on the gold bar beneath the tiger's paws
      if (pl.grounded && state.mode !== 'dead') {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 6, 0, 0.42)';
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h, duck ? 32 : 30, 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(x + w / 2, y + h - bodyBob + duckDrop);
      if (state.mode === 'dead') {
        var recoil = Math.sin(state.modeTimer * 35) * Math.max(0, 1 - state.modeTimer * 1.4) * 4;
        ctx.translate(recoil, 0);
      }
      ctx.scale(f * sc, sc);
      ctx.rotate(bodyPitch);
      // Anchor bottom-center of the 280x127 photo at local origin
      ctx.translate(-140, -125);

      drawPart(SPRITES.tigerTail, 60, 22, tailAng);
      drawPart(SPRITES.tigerBackFar, 72, 62, backFarAng);
      drawPart(SPRITES.tigerFrontFar, 184, 68, frontFarAng);
      ctx.drawImage(SPRITES.tigerBody, 0, 0);
      drawPart(SPRITES.tigerBackNear, 94, 58, backNearAng);
      drawPart(SPRITES.tigerFrontNear, 206, 62, frontNearAng);

      ctx.restore();
      return;
    }

    if (spriteReady(SPRITES.tiger)) {
      var img = SPRITES.tiger;
      var drawH = duck ? 24 : 48;
      var drawW = duck ? 82 : 76;
      var gallopBob = running ? Math.abs(Math.sin(phase)) * (duck ? 1.5 : 3.5) : 0;
      var gallopTilt = running ? Math.sin(phase) * (duck ? 0.03 : 0.065) : 0;
      var airTilt = airborne ? clamp(pl.vy * 0.00042, -0.26, 0.22) : 0;

      ctx.save();
      ctx.translate(x + w / 2, y + h - gallopBob);
      if (state.mode === 'dead') {
        var recoil = Math.sin(state.modeTimer * 35) * Math.max(0, 1 - state.modeTimer * 1.4) * 4;
        ctx.translate(recoil, 0);
      }
      ctx.scale(f, 1);
      ctx.rotate(airTilt + gallopTilt);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 7;
      ctx.drawImage(img, -drawW / 2, -drawH + 2, drawW, drawH);
      ctx.restore();
      return;
    }

    var stride = running ? Math.sin(phase) : 0;
    var strideOpp = running ? Math.sin(phase + Math.PI * 0.85) : 0;

    ctx.save();
    // Anchor at bottom-center of hitbox so paws plant squarely on bars
    ctx.translate(x + w / 2, y + h);
    if (state.mode === 'dead') {
      var recoil = Math.sin(state.modeTimer * 35) * Math.max(0, 1 - state.modeTimer * 1.4) * 4;
      ctx.translate(recoil, 0);
    }
    ctx.scale(f, 1);

    // Proportions in local coordinates (origin = feet center, facing +X)
    var bodyY = duck ? -11 : -21;
    var bodyRx = duck ? 22 : 20;
    var bodyRy = duck ? 7.5 : 10.5;
    var airTilt = airborne ? clamp(pl.vy * 0.00035, -0.22, 0.22) : 0;
    ctx.rotate(airTilt);

    // --- 1. Flowing striped tail ---
    var tailSway = Math.sin(t * 5.2 + phase * 0.5) * 4;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#181822';
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.moveTo(-bodyRx + 3, bodyY - 2);
    ctx.bezierCurveTo(-bodyRx - 11, bodyY - 10 + tailSway, -bodyRx - 16, bodyY + 6 + tailSway, -bodyRx - 22, bodyY - 2 + tailSway * 0.7);
    ctx.stroke();

    ctx.strokeStyle = '#f2f5fa';
    ctx.lineWidth = 3.8;
    ctx.stroke();

    // Black tail rings & tip
    ctx.strokeStyle = '#1b1d26';
    ctx.lineWidth = 3.8;
    ctx.setLineDash([3, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#1b1d26';
    ctx.beginPath();
    ctx.arc(-bodyRx - 22, bodyY - 2 + tailSway * 0.7, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // --- 2. Helper for muscular feline legs ---
    function drawLeg(hipX, hipY, swing, far) {
      var legLen = duck ? 9 : 17;
      var kneeX = hipX + swing * (duck ? 4 : 8);
      var pawX = hipX + swing * (duck ? 6 : 11);
      var pawY = airborne ? (hipY + legLen - 3 - Math.abs(swing) * 2) : -2;
      if (airborne) {
        pawX = hipX + (hipX > 0 ? 7 : -7);
      }
      ctx.save();
      ctx.strokeStyle = '#181824';
      ctx.lineWidth = 7.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, (hipY + pawY) / 2);
      ctx.lineTo(pawX, pawY);
      ctx.stroke();

      ctx.strokeStyle = far ? '#bfc9d8' : '#f4f7fc';
      ctx.lineWidth = 4.6;
      ctx.stroke();

      // Subtle dark stripe on upper leg
      ctx.strokeStyle = far ? '#2c2f3d' : '#1e202b';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(hipX - 2, hipY + 4);
      ctx.lineTo(hipX + 2.5, hipY + 5);
      ctx.stroke();

      // Padded paw
      ctx.fillStyle = far ? '#c5cfde' : '#ffffff';
      ctx.strokeStyle = '#181824';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(pawX + 2.2, pawY + 0.5, 4.2, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Far-side legs (behind torso)
    drawLeg(-12, bodyY + 4, -strideOpp, true);
    drawLeg(11, bodyY + 4, -stride, true);

    // --- 3. Muscular feline torso ---
    ctx.save();
    var torsoGrad = ctx.createLinearGradient(0, bodyY - bodyRy, 0, bodyY + bodyRy);
    torsoGrad.addColorStop(0, '#ffffff');
    torsoGrad.addColorStop(0.65, '#e8eef7');
    torsoGrad.addColorStop(1, '#c3cedf');
    ctx.fillStyle = torsoGrad;
    ctx.strokeStyle = '#181824';
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    // Sleek organic tiger torso: deeper chest, slightly tucked belly, strong haunch
    ctx.moveTo(-bodyRx, bodyY + 1);
    ctx.bezierCurveTo(-bodyRx + 2, bodyY - bodyRy - 2, -4, bodyY - bodyRy + 1, 8, bodyY - bodyRy - 1);
    ctx.bezierCurveTo(bodyRx, bodyY - bodyRy - 1, bodyRx + 2, bodyY + 2, bodyRx - 3, bodyY + bodyRy - 1);
    ctx.bezierCurveTo(6, bodyY + bodyRy + 1, -6, bodyY + bodyRy - 3, -bodyRx + 3, bodyY + bodyRy - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Organic tapered Bengal tiger stripes (clipped to torso)
    ctx.clip();
    ctx.fillStyle = '#1b1d26';
    var stripes = [
      { x: -14, top: bodyY - bodyRy - 2, len: bodyRy * 1.45, curve: -2.5 },
      { x: -7,  top: bodyY - bodyRy - 2, len: bodyRy * 1.65, curve: -1.5 },
      { x: 0,   top: bodyY - bodyRy - 1, len: bodyRy * 1.55, curve: 0.5 },
      { x: 7,   top: bodyY - bodyRy - 2, len: bodyRy * 1.35, curve: 1.8 },
      { x: 13,  top: bodyY - bodyRy - 2, len: bodyRy * 1.15, curve: 2.2 }
    ];
    for (var s = 0; s < stripes.length; s++) {
      var st = stripes[s];
      ctx.beginPath();
      ctx.moveTo(st.x - 1.8, st.top);
      ctx.quadraticCurveTo(st.x + st.curve - 1, st.top + st.len * 0.55, st.x + st.curve, st.top + st.len);
      ctx.quadraticCurveTo(st.x + st.curve + 1.8, st.top + st.len * 0.5, st.x + 1.8, st.top);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Near-side legs (in front of torso)
    drawLeg(-10, bodyY + 5, strideOpp, false);
    drawLeg(12, bodyY + 5, stride, false);

    // --- 4. Realistic white tiger head & muzzle ---
    var hx = duck ? 22 : 19;
    var hy = duck ? -14.5 : -30.5;
    var hr = duck ? 8.2 : 9.5;

    // Rounded tiger ears (dark back with white spot & pink inner ear)
    function drawEar(ex, ey, r) {
      ctx.fillStyle = '#20222d';
      ctx.strokeStyle = '#14141e';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(ex, ey, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e8b4bc';
      ctx.beginPath();
      ctx.arc(ex + 0.8, ey + 0.5, r * 0.52, 0, Math.PI * 2);
      ctx.fill();
    }
    drawEar(hx - 4.5, hy - hr + 1.2, 3.6);
    drawEar(hx + 2.5, hy - hr + 1.5, 3.4);

    // Head cranium + fluffy white cheek ruff
    var headGrad = ctx.createRadialGradient(hx - 2, hy - 3, 2, hx, hy, hr + 2);
    headGrad.addColorStop(0, '#ffffff');
    headGrad.addColorStop(0.8, '#e9eff8');
    headGrad.addColorStop(1, '#c6d1e2');
    ctx.fillStyle = headGrad;
    ctx.strokeStyle = '#181824';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(hx, hy, hr * 1.05, hr * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Protruding tiger muzzle / snout
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(hx + hr * 0.72, hy + 2.2, 5.6, 4.4, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Forehead & cheek tiger markings
    ctx.fillStyle = '#1b1d26';
    ctx.beginPath();
    ctx.moveTo(hx - 3, hy - hr + 1.5);
    ctx.lineTo(hx - 1.5, hy - 3);
    ctx.lineTo(hx, hy - hr + 1.5);
    ctx.moveTo(hx + 1, hy - hr + 1.8);
    ctx.lineTo(hx + 2.5, hy - 3.5);
    ctx.lineTo(hx + 4, hy - hr + 2);
    ctx.fill();

    // Cheek stripe
    ctx.strokeStyle = '#1b1d26';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx - 5, hy + 2.5);
    ctx.quadraticCurveTo(hx - 1, hy + 4.5, hx + 2, hy + 3.2);
    ctx.stroke();

    // Ice-blue almond feline eye with pupil & glint
    ctx.fillStyle = '#38a3ff';
    ctx.strokeStyle = '#14141e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(hx + 4.2, hy - 1.8, 2.7, 2.1, -0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0c111d';
    ctx.beginPath();
    ctx.ellipse(hx + 4.5, hy - 1.8, 1.0, 1.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx + 3.7, hy - 2.4, 0.7, 0, Math.PI * 2);
    ctx.fill();

    // Pink-terracotta triangular tiger nose
    ctx.fillStyle = '#d97387';
    ctx.beginPath();
    ctx.moveTo(hx + hr + 1.2, hy + 0.2);
    ctx.lineTo(hx + hr + 4.2, hy + 0.8);
    ctx.lineTo(hx + hr + 2.4, hy + 3.2);
    ctx.closePath();
    ctx.fill();

    // Whiskers
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(hx + hr * 0.7, hy + 2.8);
    ctx.lineTo(hx + hr + 7, hy + 1.6);
    ctx.moveTo(hx + hr * 0.7, hy + 3.8);
    ctx.lineTo(hx + hr + 6.5, hy + 4.8);
    ctx.stroke();

    ctx.restore();
  }

  function drawParticles() {
    for (var i = 0; i < state.particles.length; i++) {
      var pt = state.particles[i];
      ctx.save();
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawHint(hint, t) {
    var bob = Math.sin(t * 3 + hint.x) * 4;
    ctx.save();
    ctx.translate(hint.x, hint.y + bob);
    ctx.fillStyle = '#7ee3ff';
    ctx.shadowColor = 'rgba(126,227,255,0.8)';
    ctx.shadowBlur = 14;

    var rot = hint.dir === 'up' ? -Math.PI / 2 : hint.dir === 'down' ? Math.PI / 2 : 0;
    ctx.save();
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(-14, -6);
    ctx.lineTo(6, -6);
    ctx.lineTo(6, -13);
    ctx.lineTo(22, 0);
    ctx.lineTo(6, 13);
    ctx.lineTo(6, 6);
    ctx.lineTo(-14, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#bfeeff';
    ctx.font = '600 13px ui-rounded, "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(hint.text, 4, 34);
    ctx.restore();
  }

  function drawHud() {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '700 16px ui-rounded, "Trebuchet MS", sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText('Level ' + (state.levelIndex + 1) + ' · ' + state.level.name, 19, 31);
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fillText('Level ' + (state.levelIndex + 1) + ' · ' + state.level.name, 18, 30);

    ctx.font = '600 13px ui-rounded, "Trebuchet MS", sans-serif';
    ctx.fillStyle = 'rgba(255,230,170,0.88)';
    ctx.fillText('meat: ' + state.meats + '   ·   best: Lv ' + (state.bestLevel + 1) + '   ·   falls: ' + state.deaths, 18, 50);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText('← → move   ↑ jump   ↓ duck   ·   M: ' + (muted ? 'muted' : 'sound'), VIEW_W - 18, 30);

    // Smooth level-intro toast during the first 1.8s of a level
    if (state.mode === 'play' && state.t < 1.8) {
      var alpha = state.t < 0.25 ? state.t / 0.25 : (state.t > 1.25 ? Math.max(0, 1 - (state.t - 1.25) / 0.55) : 1);
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.font = '800 28px ui-rounded, "Trebuchet MS", sans-serif';
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText('LEVEL ' + (state.levelIndex + 1) + ' · ' + state.level.name.toUpperCase(), VIEW_W / 2 + 2, 108);
      ctx.fillStyle = '#ffe07a';
      ctx.fillText('LEVEL ' + (state.levelIndex + 1) + ' · ' + state.level.name.toUpperCase(), VIEW_W / 2, 106);
    }
    ctx.restore();
  }

  function banner(title, sub, dim) {
    ctx.fillStyle = 'rgba(8,4,20,' + (dim === undefined ? 0.42 : dim) + ')';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = 'center';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#ffe07a';
    ctx.font = '800 46px ui-rounded, "Trebuchet MS", sans-serif';
    ctx.fillText(title, VIEW_W / 2, VIEW_H / 2 - 6);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = '600 18px ui-rounded, "Trebuchet MS", sans-serif';
    ctx.fillText(sub, VIEW_W / 2, VIEW_H / 2 + 32);
    ctx.restore();
    ctx.textAlign = 'left';
  }

  // Creepy, attractive 1-second death visuals: expanding spectral shockwave,
  // ghostly tiger spirit rising into the storm, and a closing shadow vignette.
  function drawDeathSpirit(pl, tDead) {
    var cx = pl.x + pl.w / 2;
    var cy = pl.y + pl.h / 2;
    var p = clamp(tDead / DEATH_PAUSE, 0, 1);

    ctx.save();
    // Expanding eerie violet-cyan shockwave ring at the point of impact
    var ringR = 14 + p * 82;
    ctx.strokeStyle = 'rgba(185, 130, 255, ' + (0.8 * (1 - p)) + ')';
    ctx.lineWidth = 3.5 * (1 - p * 0.6);
    ctx.shadowColor = '#9d4edd';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // Inner glowing soul ring
    ctx.strokeStyle = 'rgba(165, 243, 252, ' + (0.65 * (1 - p)) + ')';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(cx, cy, 8 + p * 50, 0, Math.PI * 2);
    ctx.stroke();

    // Ghostly tiger spirit drifting upward out of the body
    var riseY = p * 74;
    var swayX = Math.sin(tDead * 9) * 6 * p;
    var ghostAlpha = Math.sin(p * Math.PI) * 0.72;
    if (ghostAlpha > 0.02) {
      ctx.save();
      ctx.translate(cx + swayX, pl.y + pl.h - riseY);
      ctx.scale(pl.facing, 1);
      ctx.globalAlpha = ghostAlpha;
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = '#7ee3ff';
      ctx.shadowBlur = 22;
      if (spriteReady(SPRITES.tiger)) {
        var img = SPRITES.tiger;
        var drawH = 44;
        var drawW = 72;
        ctx.drawImage(img, -drawW / 2, -drawH + 2, drawW, drawH);
      } else {
        ctx.fillStyle = '#a5f3fc';
        ctx.beginPath();
        ctx.ellipse(0, -18, 22, 11, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function drawDeathVignette(pl, tDead) {
    var p = clamp(tDead / DEATH_PAUSE, 0, 1);
    var sx = clamp(pl.x + pl.w / 2 - state.camX, 80, VIEW_W - 80);
    var sy = clamp(pl.y + pl.h / 2, 80, VIEW_H - 80);
    var innerR = 75 + (1 - Math.sin(p * Math.PI)) * 65;
    var outerR = 540;

    ctx.save();
    var vig = ctx.createRadialGradient(sx, sy, innerR, sx, sy, outerR);
    vig.addColorStop(0, 'rgba(12, 4, 24, 0)');
    vig.addColorStop(0.55, 'rgba(26, 6, 42, ' + (0.42 * Math.sin(p * Math.PI * 0.85)) + ')');
    vig.addColorStop(1, 'rgba(6, 2, 16, ' + (0.82 * Math.sin(p * Math.PI * 0.85)) + ')');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    // Subtle eerie purple-silver flash right on impact frame
    if (tDead < 0.14) {
      ctx.fillStyle = 'rgba(210, 180, 255, ' + (0.28 * (1 - tDead / 0.14)) + ')';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.restore();
  }

  function render(now) {
    drawBackground(now);

    if (state.mode === 'title') {
      drawLava(now);
      var sub = state.levelIndex > 0
        ? 'press ↑ to continue Level ' + (state.levelIndex + 1)
        : 'press ↑ to start';
      banner('LAVALAND', sub);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '600 15px ui-rounded, "Trebuchet MS", sans-serif';
      ctx.fillText('cross the gold bars, dodge what flies, reach the meat',
        VIEW_W / 2, VIEW_H / 2 + 66);
      if (state.levelIndex > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.font = '600 13px ui-rounded, "Trebuchet MS", sans-serif';
        ctx.fillText('press R to start over from Level 1', VIEW_W / 2, VIEW_H / 2 + 94);
      }
      ctx.textAlign = 'left';
      return;
    }

    var lvl = state.level;
    ctx.save();
    // Brief dramatic camera shake on impact
    var shakeX = 0, shakeY = 0;
    if (state.mode === 'dead' && state.modeTimer < 0.30) {
      var amp = (1 - state.modeTimer / 0.30) * 7;
      shakeX = Math.sin(state.modeTimer * 95) * amp;
      shakeY = Math.cos(state.modeTimer * 83) * amp * 0.7;
    }
    ctx.translate(-Math.round(state.camX) + shakeX, shakeY);

    for (var i = 0; i < lvl.hints.length; i++) drawHint(lvl.hints[i], now);
    drawGoal(lvl.goal, now);
    for (var b = 0; b < lvl.bars.length; b++) goldBar(lvl.bars[b], false);
    var crumbleDefs = lvl.crumbles || [];
    for (var ci = 0; ci < crumbleDefs.length; ci++) {
      drawCrumbleBar(crumbleDefs[ci], state.crumbles[ci], now);
    }
    for (var m = 0; m < lvl.movers.length; m++) {
      goldBar(P.moverRect(lvl.movers[m], state.t), true, lvl.movers[m].axis === 'y');
    }
    var flames = lvl.flames || [];
    for (var fli = 0; fli < flames.length; fli++) {
      drawFlameVent(flames[fli], state.t);
    }
    var fireballs = lvl.fireballs || [];
    for (var fi = 0; fi < fireballs.length; fi++) {
      drawFireball(fireballs[fi], state.t);
    }
    for (var s = 0; s < lvl.spikes.length; s++) {
      drawSpike(P.spikeCircle(lvl.spikes[s], state.t), state.t);
    }
    for (var e = 0; e < lvl.eagles.length; e++) {
      drawEagle(P.eagleRect(lvl.eagles[e], state.t), state.t);
    }
    // Keep the tiger visible (dimming into shadow) while its spectral spirit rises
    if (state.mode === 'dead') {
      ctx.save();
      ctx.globalAlpha = Math.max(0.22, 1 - state.modeTimer * 0.9);
      drawTiger(state.player, now);
      ctx.restore();
      drawDeathSpirit(state.player, state.modeTimer);
    } else {
      drawTiger(state.player, now);
    }
    drawParticles();
    ctx.restore();

    drawLava(now);
    if (state.mode === 'dead') {
      drawDeathVignette(state.player, state.modeTimer);
    }
    drawHud();

    if (state.mode === 'cleared') {
      banner('LEVEL CLEAR', 'press ↑ for level ' + (state.levelIndex + 2), 0.55);
    }
  }

  // ------------------------------------------------------------------- loop
  var last = performance.now();
  var acc = 0;
  var clock = 0;

  function frame(nowMs) {
    var dt = Math.min((nowMs - last) / 1000, MAX_FRAME_DT); // cap to prevent lag teleports
    last = nowMs;
    clock += dt;
    acc += dt;
    while (acc >= STEP) {
      update(STEP);
      acc -= STEP;
    }
    if (pixiRenderer) pixiRenderer.render(state, clock, muted);
    else render(clock);
    requestAnimationFrame(frame);
  }

  loadLevel(state.levelIndex);
  state.mode = 'title';
  window.__lavaland = state;
  requestAnimationFrame(frame);
})();
