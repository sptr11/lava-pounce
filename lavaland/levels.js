// Level data + deterministic procedural generator for unlimited levels.
// Handcrafted levels 1-7 introduce every mechanic one at a time:
//   1-2 static bars & steps -> 3 moving blocks -> 4 spiky balls ->
//   5 continuous swooping eagles -> 6 fireballs, crumbling bars & flame vents ->
//   7 Lavaland finale -> 8+ infinite deterministic levels that keep getting harder.
//
// Every hazard is deterministic ({range, period, phase}), and procedural levels
// are seeded by level index so Level N plays identically on every attempt.
(function (root) {
  'use strict';

  var LAVA_Y = 470;

  var LEVELS = [
    {
      name: 'First Steps',
      width: 1680,
      spawn: { x: 60, y: 394 },
      goal: { x: 1470, y: 400 },
      bars: [
        { x: 0, y: 440, w: 240, h: 20 },
        { x: 340, y: 440, w: 150, h: 20 },
        { x: 590, y: 440, w: 150, h: 20 },
        { x: 840, y: 390, w: 150, h: 20 },
        { x: 1090, y: 390, w: 150, h: 20 },
        { x: 1330, y: 440, w: 290, h: 20 }
      ],
      crumbles: [],
      movers: [],
      spikes: [],
      eagles: [],
      fireballs: [],
      flames: [],
      hints: [
        { x: 120, y: 325, dir: 'right', text: 'go right' },
        { x: 280, y: 320, dir: 'up', text: 'jump' },
        { x: 800, y: 295, dir: 'up', text: 'jump higher' }
      ]
    },

    {
      name: 'Mind the Gap',
      width: 1560,
      spawn: { x: 50, y: 394 },
      goal: { x: 1400, y: 400 },
      bars: [
        { x: 0, y: 440, w: 200, h: 20 },
        { x: 320, y: 440, w: 120, h: 20 },
        { x: 550, y: 400, w: 120, h: 20 },
        { x: 780, y: 360, w: 120, h: 20 },
        { x: 1010, y: 420, w: 120, h: 20 },
        { x: 1250, y: 440, w: 280, h: 20 }
      ],
      crumbles: [],
      movers: [
        { x: 690, y: 430, w: 80, h: 18, axis: 'y', range: 40, period: 3, phase: 0 }
      ],
      spikes: [],
      eagles: [],
      fireballs: [],
      flames: [],
      hints: [
        { x: 90, y: 325, dir: 'right', text: 'keep going' },
        { x: 700, y: 285, dir: 'up', text: 'ride the lift' }
      ]
    },

    {
      name: 'Blocks on the Move',
      width: 2060,
      spawn: { x: 50, y: 394 },
      goal: { x: 1880, y: 400 },
      bars: [
        { x: 0, y: 440, w: 260, h: 20 },
        { x: 620, y: 440, w: 260, h: 20 },
        { x: 1240, y: 440, w: 260, h: 20 },
        { x: 1720, y: 440, w: 300, h: 20 }
      ],
      crumbles: [],
      movers: [
        { x: 440, y: 420, w: 120, h: 18, axis: 'x', range: 120, period: 4.0, phase: 0 },
        { x: 1000, y: 410, w: 120, h: 18, axis: 'x', range: 130, period: 4.5, phase: 0.3 },
        { x: 1560, y: 420, w: 120, h: 18, axis: 'x', range: 100, period: 3.6, phase: 0.5 }
      ],
      spikes: [],
      eagles: [],
      fireballs: [],
      flames: [],
      hints: [
        { x: 170, y: 325, dir: 'right', text: 'wait for the block' }
      ]
    },

    {
      name: 'Spiky Trouble',
      width: 2040,
      spawn: { x: 50, y: 394 },
      goal: { x: 1880, y: 400 },
      bars: [
        { x: 0, y: 440, w: 420, h: 20 },
        { x: 550, y: 440, w: 420, h: 20 },
        { x: 1100, y: 440, w: 420, h: 20 },
        { x: 1650, y: 440, w: 300, h: 20 }
      ],
      crumbles: [],
      movers: [
        { x: 1000, y: 400, w: 90, h: 18, axis: 'y', range: 45, period: 3.2, phase: 0 }
      ],
      spikes: [
        { x: 250, y: 422, r: 18, axis: 'x', range: 80, period: 4.4, phase: 0 },
        { x: 760, y: 422, r: 18, axis: 'x', range: 90, period: 4.8, phase: 0.2 },
        { x: 1310, y: 422, r: 18, axis: 'x', range: 100, period: 5.2, phase: 0.6 },
        { x: 1790, y: 422, r: 18, axis: 'x', range: 50, period: 3.0, phase: 0.1 }
      ],
      eagles: [],
      fireballs: [],
      flames: [],
      hints: [
        { x: 120, y: 325, dir: 'up', text: 'jump the spikes' }
      ]
    },

    {
      // Eagles fly continuously from off-screen right to off-screen left,
      // swooping down to ducking height over each bar and soaring away.
      name: 'Eagle Sweep',
      width: 2160,
      spawn: { x: 50, y: 394 },
      goal: { x: 2000, y: 400 },
      bars: [
        { x: 0, y: 440, w: 600, h: 20 },
        { x: 730, y: 440, w: 620, h: 20 },
        { x: 1480, y: 440, w: 600, h: 20 }
      ],
      crumbles: [],
      movers: [
        { x: 640, y: 410, w: 90, h: 18, axis: 'y', range: 35, period: 3.0, phase: 0 }
      ],
      spikes: [],
      eagles: [
        { x0: 60, x1: 560, groundY: 440, period: 8.8, phase: 0.36 },
        { x0: 780, x1: 1310, groundY: 440, period: 8.2, phase: 0.18 },
        { x0: 1520, x1: 2050, groundY: 440, period: 7.8, phase: 0.55 }
      ],
      fireballs: [],
      flames: [],
      hints: [
        { x: 140, y: 325, dir: 'down', text: 'duck!' }
      ]
    },

    {
      // Introduces the three volcanic hazards: lava fireballs in gaps,
      // crumbling gold bars, and periodic flame vents.
      name: 'Molten Hazards',
      width: 2440,
      spawn: { x: 50, y: 394 },
      goal: { x: 2260, y: 400 },
      bars: [
        { x: 0, y: 440, w: 280, h: 20 },
        { x: 400, y: 440, w: 260, h: 20 },
        { x: 780, y: 440, w: 240, h: 20 },
        { x: 1500, y: 440, w: 500, h: 20 },
        { x: 2120, y: 440, w: 280, h: 20 }
      ],
      crumbles: [
        { x: 1120, y: 440, w: 120, h: 20 },
        { x: 1320, y: 440, w: 120, h: 20 }
      ],
      movers: [],
      spikes: [],
      eagles: [],
      fireballs: [
        { x: 340, baseY: LAVA_Y + 18, height: 155, period: 3.2, phase: 0.0, r: 14 },
        { x: 720, baseY: LAVA_Y + 18, height: 165, period: 3.0, phase: 0.45, r: 14 }
      ],
      flames: [
        { x: 1640, groundY: 440, w: 24, h: 72, period: 3.4, phase: 0.0 },
        { x: 1840, groundY: 440, w: 24, h: 72, period: 3.4, phase: 0.5 }
      ],
      hints: [
        { x: 240, y: 325, dir: 'up', text: 'watch the lava!' },
        { x: 1080, y: 325, dir: 'right', text: 'keep moving!' },
        { x: 1580, y: 325, dir: 'right', text: 'time the flames' }
      ]
    },

    {
      // Classic Lavaland gauntlet combining every mechanic in clean stages.
      name: 'Lavaland',
      width: 2960,
      spawn: { x: 50, y: 394 },
      goal: { x: 2780, y: 400 },
      bars: [
        { x: 0, y: 440, w: 280, h: 20 },
        { x: 400, y: 440, w: 520, h: 20 },
        { x: 1210, y: 400, w: 140, h: 20 },
        { x: 1710, y: 440, w: 540, h: 20 },
        { x: 2380, y: 440, w: 520, h: 20 }
      ],
      crumbles: [
        { x: 1450, y: 420, w: 130, h: 20 }
      ],
      movers: [
        { x: 1030, y: 410, w: 100, h: 18, axis: 'x', range: 110, period: 4.0, phase: 0 },
        { x: 2280, y: 400, w: 90, h: 18, axis: 'y', range: 50, period: 2.8, phase: 0 }
      ],
      spikes: [
        { x: 550, y: 422, r: 18, axis: 'x', range: 60, period: 3.4, phase: 0 },
        { x: 770, y: 422, r: 18, axis: 'x', range: 60, period: 3.4, phase: 0.5 }
      ],
      eagles: [
        { x0: 1740, x1: 2220, groundY: 440, period: 8.0, phase: 0.32 },
        { x0: 1740, x1: 2220, groundY: 440, period: 8.0, phase: 0.82 }
      ],
      fireballs: [
        { x: 340, baseY: LAVA_Y + 18, height: 160, period: 2.9, phase: 0.2, r: 14 }
      ],
      flames: [
        { x: 2540, groundY: 440, w: 24, h: 74, period: 3.0, phase: 0.25 }
      ],
      hints: []
    }
  ];

  // --------------------------------------------------- procedural generator
  // Seeded PRNG (Mulberry32) so Level N is 100% deterministic across attempts.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var ADJ = [
    'Ember', 'Magma', 'Cinder', 'Scorched', 'Blazing', 'Molten',
    'Obsidian', 'Ashfall', 'Volcanic', 'Inferno', 'Pyro', 'Brimstone'
  ];
  var NOUN = [
    'Ridge', 'Crossing', 'Gauntlet', 'Run', 'Spire', 'Canyon',
    'Bridge', 'Skies', 'Reach', 'Vault', 'Path', 'Summit'
  ];

  function generateLevel(index) {
    var tier = index - LEVELS.length + 1; // 1, 2, 3, ...
    var rng = mulberry32((index + 1) * 2654435761);
    var randRange = function (lo, hi) { return lo + rng() * (hi - lo); };
    var randInt = function (lo, hi) { return Math.floor(randRange(lo, hi + 1)); };

    // Smooth difficulty ramp: grows over levels while respecting fairness caps.
    var diff = Math.min(1, tier / 18);
    var numStages = Math.min(12, 4 + Math.floor((tier + 1) / 2));

    var name = ADJ[Math.floor(rng() * ADJ.length)] + ' ' +
               NOUN[Math.floor(rng() * NOUN.length)];

    var bars = [{ x: 0, y: 440, w: 240, h: 20 }];
    var crumbles = [];
    var movers = [];
    var spikes = [];
    var eagles = [];
    var fireballs = [];
    var flames = [];

    var curX = 240;
    var curY = 440;
    var lastType = '';
    var stageTypes = ['fireball', 'crumble', 'mover', 'spike', 'eagle', 'flame', 'lift'];

    for (var s = 0; s < numStages; s++) {
      // Pick a stage type without repeating the previous one.
      var type = stageTypes[randInt(0, stageTypes.length - 1)];
      if (type === lastType) {
        type = stageTypes[(stageTypes.indexOf(type) + 1 + randInt(0, 3)) % stageTypes.length];
      }
      lastType = type;

      if (type === 'fireball') {
        var hops = tier >= 4 ? 2 : 1;
        for (var h = 0; h < hops; h++) {
          var gap = Math.round(randRange(100, 118 + diff * 12));
          var step = curY > 390 && rng() < 0.4 ? -20 : (curY < 440 && rng() < 0.5 ? 20 : 0);
          var nextY = Math.max(380, Math.min(440, curY + step));
          // Ensure gap fits jumpReach(stepUp) * 0.72 even when stepping up.
          var stepUp = Math.max(0, curY - nextY);
          if (stepUp > 0) gap = Math.min(gap, 108);
          fireballs.push({
            x: Math.round(curX + gap / 2),
            baseY: LAVA_Y + 18,
            height: Math.round(randRange(150, 190)),
            period: +(randRange(2.9 - diff * 0.7, 3.3 - diff * 0.7)).toFixed(2),
            phase: +(rng()).toFixed(2),
            r: 14
          });
          curX += gap;
          curY = nextY;
          var w = randInt(150, 210);
          bars.push({ x: curX, y: curY, w: w, h: 20 });
          curX += w;
        }
      } else if (type === 'crumble') {
        var count = tier >= 6 ? 3 : 2;
        for (var c = 0; c < count; c++) {
          var cGap = Math.round(randRange(88, 105 + diff * 12));
          curX += cGap;
          var cw = Math.round(randRange(118 - diff * 18, 134 - diff * 16));
          crumbles.push({ x: curX, y: curY, w: cw, h: 20 });
          curX += cw;
        }
        curX += Math.round(randRange(88, 108));
        var landW = randInt(180, 230);
        bars.push({ x: curX, y: curY, w: landW, h: 20 });
        curX += landW;
      } else if (type === 'mover') {
        var gapW = Math.round(randRange(320, 360 + diff * 30));
        var mW = Math.round(randRange(108 - diff * 14, 122 - diff * 12));
        var mRange = Math.round((gapW - mW) / 2 + 12);
        // Cap peak speed strictly below MOVE_SPEED * 0.72 (187 px/s).
        var minPeriod = (2 * Math.PI * mRange) / 182;
        var mPeriod = +(Math.max(minPeriod, randRange(4.2 - diff * 0.8, 4.6 - diff * 0.7))).toFixed(2);
        movers.push({
          x: Math.round(curX + gapW / 2 - mW / 2),
          y: curY - 20,
          w: mW,
          h: 18,
          axis: 'x',
          range: mRange,
          period: mPeriod,
          phase: +(rng()).toFixed(2)
        });
        curX += gapW;
        var mLand = randInt(200, 260);
        bars.push({ x: curX, y: curY, w: mLand, h: 20 });
        curX += mLand;
      } else if (type === 'spike') {
        var sGap = Math.round(randRange(95, 118));
        curX += sGap;
        var numSpikes = (tier >= 3 && rng() < 0.65) ? 2 : 1;
        var barW = numSpikes === 2 ? randInt(500, 560) : randInt(380, 440);
        bars.push({ x: curX, y: curY, w: barW, h: 20 });
        for (var k = 0; k < numSpikes; k++) {
          var segW = (barW - 140) / numSpikes;
          var cx = Math.round(curX + 70 + segW * (k + 0.5));
          var sRange = Math.min(85, Math.floor(segW / 2 - 22));
          if (sRange < 35) sRange = 35;
          // Cap spike peak speed strictly below MOVE_SPEED * 0.52 (135 px/s).
          var minSpPeriod = (2 * Math.PI * sRange) / 135;
          var sPeriod = +(Math.max(minSpPeriod, randRange(4.2 - diff * 0.9, 4.8 - diff * 0.8))).toFixed(2);
          spikes.push({
            x: cx,
            y: curY - 18,
            r: 18,
            axis: 'x',
            range: sRange,
            period: sPeriod,
            phase: +(k * 0.5 + rng() * 0.25).toFixed(2)
          });
        }
        curX += barW;
      } else if (type === 'eagle') {
        var eGap = Math.round(randRange(95, 116));
        curX += eGap;
        var eBarW = randInt(540, 620);
        bars.push({ x: curX, y: curY, w: eBarW, h: 20 });
        var numEagles = tier >= 5 ? 2 : 1;
        var ePeriod = +(randRange(8.2 - diff * 1.8, 9.0 - diff * 1.8)).toFixed(2);
        var basePhase = rng();
        for (var e = 0; e < numEagles; e++) {
          eagles.push({
            x0: curX + 80,
            x1: curX + eBarW - 80,
            groundY: curY,
            period: ePeriod,
            phase: +((basePhase + e / numEagles) % 1).toFixed(2)
          });
        }
        curX += eBarW;
      } else if (type === 'flame') {
        var fGap = Math.round(randRange(95, 116));
        curX += fGap;
        var fCount = tier >= 4 ? 3 : 2;
        var fBarW = fCount === 3 ? 560 : 440;
        bars.push({ x: curX, y: curY, w: fBarW, h: 20 });
        var fPeriod = +(randRange(3.2 - diff * 0.7, 3.6 - diff * 0.7)).toFixed(2);
        var fPhase = rng();
        for (var f = 0; f < fCount; f++) {
          flames.push({
            x: Math.round(curX + 95 + f * 170),
            groundY: curY,
            w: 24,
            h: 74,
            period: fPeriod,
            phase: +((fPhase + f * 0.35) % 1).toFixed(2)
          });
        }
        curX += fBarW;
      } else { // 'lift'
        var liftGap = 150;
        var nextLiftY = curY > 400 ? 380 : 440;
        var midY = Math.round((curY + nextLiftY) / 2);
        var lRange = 42;
        var lPeriod = +(randRange(3.1 - diff * 0.5, 3.5 - diff * 0.5)).toFixed(2);
        movers.push({
          x: curX + 30,
          y: midY,
          w: 90,
          h: 18,
          axis: 'y',
          range: lRange,
          period: lPeriod,
          phase: +(rng()).toFixed(2)
        });
        curX += liftGap;
        curY = nextLiftY;
        var lLand = randInt(190, 240);
        bars.push({ x: curX, y: curY, w: lLand, h: 20 });
        curX += lLand;
      }
    }

    // Final goal bar
    curX += 105;
    var goalBarW = 300;
    bars.push({ x: curX, y: curY, w: goalBarW, h: 20 });
    var goalX = curX + 170;
    var width = curX + goalBarW + 60;

    return {
      name: name,
      width: width,
      spawn: { x: 50, y: 394 },
      goal: { x: goalX, y: curY - 40 },
      bars: bars,
      crumbles: crumbles,
      movers: movers,
      spikes: spikes,
      eagles: eagles,
      fireballs: fireballs,
      flames: flames,
      hints: []
    };
  }

  var cache = {};
  function getLevel(index) {
    if (index < LEVELS.length) return LEVELS[index];
    if (!cache[index]) cache[index] = generateLevel(index);
    return cache[index];
  }

  LEVELS.LAVA_Y = LAVA_Y;
  LEVELS.getLevel = getLevel;
  LEVELS.generateLevel = generateLevel;

  root.LEVELS = LEVELS;
  if (typeof module !== 'undefined' && module.exports) module.exports = LEVELS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
