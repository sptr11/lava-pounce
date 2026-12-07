// GPU-accelerated PixiJS v7 WebGL renderer for Lavaland.
// Plugs cleanly under physics.js + levels.js + game.js without touching any
// game logic. Uses TilingSprites, pre-baked procedural textures, sprite pools,
// and hardware container hierarchies for locked 60-120 FPS with zero GC churn.
(function (root) {
  'use strict';

  function createPixiRenderer(canvas, VIEW_W, VIEW_H, LAVA_Y) {
    var PIXI = root.PIXI;
    var P = root.Physics;
    var ASSETS = root.LAVALAND_ASSETS || {};

    var app = new PIXI.Application({
      view: canvas,
      width: VIEW_W,
      height: VIEW_H,
      resolution: Math.min(root.devicePixelRatio || 1, 2),
      autoDensity: false,
      antialias: true,
      powerPreference: 'high-performance',
      backgroundColor: 0x140a2e,
      autoStart: false
    });

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    function texFrom(key, fallbackPath) {
      var src = ASSETS[key] || fallbackPath;
      return PIXI.Texture.from(src);
    }

    var T = {
      bgVolcano: texFrom('bgVolcano', 'assets/bg-volcano.jpg'),
      lavaTex: texFrom('lavaTex', 'assets/lava-tex.jpg'),
      goldTex: texFrom('goldTex', 'assets/gold-tex.jpg'),
      eagle: texFrom('eagle', 'assets/eagle.png'),
      meat: texFrom('meat', 'assets/meat.png'),
      tiger: texFrom('tiger', 'assets/tiger.png'),
      tigerBody: texFrom('tigerBody', 'assets/tiger-body.png'),
      tigerTail: texFrom('tigerTail', 'assets/tiger-tail.png'),
      tigerBackFar: texFrom('tigerBackFar', 'assets/tiger-back-far.png'),
      tigerBackNear: texFrom('tigerBackNear', 'assets/tiger-back-near.png'),
      tigerFrontFar: texFrom('tigerFrontFar', 'assets/tiger-front-far.png'),
      tigerFrontNear: texFrom('tigerFrontNear', 'assets/tiger-front-near.png')
    };

    // ----------------------------------------- pre-baked procedural textures
    function makeCanvasTex(w, h, drawFn) {
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      drawFn(c.getContext('2d'), w, h);
      return PIXI.Texture.from(c);
    }

    var glowTex = makeCanvasTex(128, 128, function (g, w, h) {
      var rg = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.35, 'rgba(255,255,255,0.45)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    });

    var dotTex = makeCanvasTex(24, 24, function (g, w, h) {
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(w / 2, h / 2, w / 2 - 1, 0, Math.PI * 2);
      g.fill();
    });

    // 8 distinct volcanic biome themes — every level shifts the sky, mist,
    // horizon glow, lightning, and embers so each stage feels like a new place.
    var BIOMES = [
      { name: 'Twilight Caldera', bgTint: 0xffffff, top: 'rgba(78, 56, 124, 0.58)', mid: 'rgba(116, 52, 86, 0.42)', bot: 'rgba(150, 62, 20, 0.28)', horiz: 0xff8c1e, bolt: 0xbfd0ff, ember: 0xffdc82 },
      { name: 'Sulfur Springs',   bgTint: 0x99f0e4, top: 'rgba(22, 88, 96, 0.62)',  mid: 'rgba(34, 118, 108, 0.44)', bot: 'rgba(128, 92, 28, 0.30)', horiz: 0x4de8c2, bolt: 0xa6fff0, ember: 0x9effe0 },
      { name: 'Amber Ashstorm',   bgTint: 0xffd6a5, top: 'rgba(124, 68, 28, 0.56)', mid: 'rgba(164, 86, 32, 0.42)', bot: 'rgba(190, 96, 24, 0.30)', horiz: 0xffb703, bolt: 0xfff0b3, ember: 0xffe699 },
      { name: 'Crimson Rift',     bgTint: 0xffb3c6, top: 'rgba(112, 24, 58, 0.58)', mid: 'rgba(148, 30, 64, 0.44)', bot: 'rgba(170, 48, 24, 0.30)', horiz: 0xff4d6d, bolt: 0xffccd5, ember: 0xff9eb5 },
      { name: 'Sapphire Storm',   bgTint: 0x9ec5ff, top: 'rgba(32, 64, 138, 0.62)', mid: 'rgba(52, 82, 152, 0.46)', bot: 'rgba(130, 66, 48, 0.30)', horiz: 0x64b5f6, bolt: 0xc2e7ff, ember: 0x9ee0ff },
      { name: 'Amethyst Crater',  bgTint: 0xd8b4ff, top: 'rgba(84, 34, 134, 0.60)', mid: 'rgba(124, 42, 148, 0.44)', bot: 'rgba(154, 56, 56, 0.30)', horiz: 0xc77dff, bolt: 0xe9d5ff, ember: 0xf0c2ff },
      { name: 'Inferno Summit',   bgTint: 0xffe0b2, top: 'rgba(138, 42, 18, 0.54)', mid: 'rgba(176, 68, 22, 0.40)', bot: 'rgba(204, 108, 20, 0.28)', horiz: 0xff9f1c, bolt: 0xfff7cc, ember: 0xfff0a0 },
      { name: 'Volcanic Aurora',  bgTint: 0xb8f2c8, top: 'rgba(36, 92, 74, 0.58)',  mid: 'rgba(72, 58, 128, 0.44)', bot: 'rgba(142, 62, 34, 0.30)', horiz: 0x80ed99, bolt: 0xc7ffd8, ember: 0xb8ffd0 }
    ];

    var biomeVeils = BIOMES.map(function (b) {
      return makeCanvasTex(4, VIEW_H, function (g, w, h) {
        var lg = g.createLinearGradient(0, 0, 0, h);
        lg.addColorStop(0, b.top);
        lg.addColorStop(0.48, b.mid);
        lg.addColorStop(1, b.bot);
        g.fillStyle = lg;
        g.fillRect(0, 0, w, h);
      });
    });

    var veilTex = biomeVeils[0];

    var horizTex = makeCanvasTex(4, 200, function (g, w, h) {
      var lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, 'rgba(255, 90, 10, 0)');
      lg.addColorStop(0.65, 'rgba(255, 85, 12, 0.65)');
      lg.addColorStop(1, 'rgba(255, 140, 30, 1)');
      g.fillStyle = lg;
      g.fillRect(0, 0, w, h);
    });

    var lavaTintTex = makeCanvasTex(4, VIEW_H - LAVA_Y + 20, function (g, w, h) {
      var lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, 'rgba(255, 195, 70, 0.34)');
      lg.addColorStop(0.28, 'rgba(255, 95, 10, 0.18)');
      lg.addColorStop(1, 'rgba(65, 8, 2, 0.55)');
      g.fillStyle = lg;
      g.fillRect(0, 0, w, h);
    });

    var vignetteTex = makeCanvasTex(512, 512, function (g, w, h) {
      var rg = g.createRadialGradient(w / 2, h / 2, 52, w / 2, h / 2, w / 2);
      rg.addColorStop(0, 'rgba(12, 4, 24, 0)');
      rg.addColorStop(0.55, 'rgba(26, 6, 42, 0.50)');
      rg.addColorStop(1, 'rgba(6, 2, 16, 0.92)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    });

    // High-contrast chrome + crimson spiky ball baked once into a GPU texture
    var spikeTex = makeCanvasTex(76, 76, function (g, w, h) {
      var r = 18;
      g.translate(w / 2, h / 2);
      for (var i = 0; i < 8; i++) {
        var a = (i / 8) * Math.PI * 2;
        g.fillStyle = '#ff4d6d';
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(Math.cos(a) * r * 1.42, Math.sin(a) * r * 1.42);
        g.lineTo(Math.cos(a + 0.36) * r * 0.80, Math.sin(a + 0.36) * r * 0.80);
        g.lineTo(Math.cos(a - 0.36) * r * 0.80, Math.sin(a - 0.36) * r * 0.80);
        g.closePath();
        g.fill();
        g.stroke();
      }
      var rg = g.createRadialGradient(-r * 0.32, -r * 0.32, 2, 0, 0, r);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.45, '#b8c4d9');
      rg.addColorStop(1, '#3d4659');
      g.fillStyle = rg;
      g.strokeStyle = '#ff4d6d';
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(0, 0, r * 0.92, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    });

    // High-visibility molten fireball + blazing gold-white comet tail baked once
    var fireballTex = makeCanvasTex(96, 128, function (g) {
      var r = 17;
      g.translate(48, 42);
      // Wide bright golden-white aura so it stands out unmistakably against red clouds
      var halo = g.createRadialGradient(0, 0, 4, 0, 0, 40);
      halo.addColorStop(0, 'rgba(255, 255, 220, 0.88)');
      halo.addColorStop(0.42, 'rgba(255, 200, 50, 0.55)');
      halo.addColorStop(1, 'rgba(255, 110, 0, 0)');
      g.fillStyle = halo;
      g.beginPath();
      g.arc(0, 0, 40, 0, Math.PI * 2);
      g.fill();

      // Blazing comet tail
      var tg = g.createLinearGradient(0, 0, 0, r * 3.8);
      tg.addColorStop(0, 'rgba(255, 252, 200, 0.98)');
      tg.addColorStop(0.4, 'rgba(255, 175, 25, 0.82)');
      tg.addColorStop(0.75, 'rgba(255, 75, 0, 0.45)');
      tg.addColorStop(1, 'rgba(255, 40, 0, 0)');
      g.fillStyle = tg;
      g.beginPath();
      g.moveTo(-r * 0.95, 0);
      g.quadraticCurveTo(0, r * 4.1, r * 0.95, 0);
      g.closePath();
      g.fill();

      // Crisp dark volcanic rim + incandescent white-hot core
      g.fillStyle = '#2b0a00';
      g.beginPath();
      g.arc(0, 0, r + 2.2, 0, Math.PI * 2);
      g.fill();

      var cg = g.createRadialGradient(-3, -3, 2, 0, 0, r);
      cg.addColorStop(0, '#ffffff');
      cg.addColorStop(0.48, '#fff7a8');
      cg.addColorStop(0.82, '#ffae00');
      cg.addColorStop(1, '#ff4800');
      g.fillStyle = cg;
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.fill();
    });

    // Glowing cyan hint arrow baked once
    var arrowTex = makeCanvasTex(56, 44, function (g) {
      g.translate(28, 22);
      g.fillStyle = 'rgba(126, 227, 255, 0.25)';
      g.beginPath();
      g.arc(2, 0, 20, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#7ee3ff';
      g.beginPath();
      g.moveTo(-14, -6);
      g.lineTo(6, -6);
      g.lineTo(6, -13);
      g.lineTo(22, 0);
      g.lineTo(6, 13);
      g.lineTo(6, 6);
      g.lineTo(-14, 6);
      g.closePath();
      g.fill();
    });

    // --------------------------------------------------- scene graph layers
    var bgLayer = new PIXI.Container();
    var worldLayer = new PIXI.Container();
    var lavaLayer = new PIXI.Container();
    var deathVignetteLayer = new PIXI.Container();
    var hudLayer = new PIXI.Container();
    app.stage.addChild(bgLayer, worldLayer, lavaLayer, deathVignetteLayer, hudLayer);

    // --- 1. Background layer ---
    var bgTiling = new PIXI.TilingSprite(T.bgVolcano, VIEW_W, VIEW_H);
    var veilSprite = new PIXI.Sprite(veilTex);
    veilSprite.width = VIEW_W;
    veilSprite.height = VIEW_H;
    var horizSprite = new PIXI.Sprite(horizTex);
    horizSprite.y = LAVA_Y - 190;
    horizSprite.width = VIEW_W;
    horizSprite.height = 200;
    horizSprite.blendMode = PIXI.BLEND_MODES.ADD;

    var lightningGlow = new PIXI.Sprite(glowTex);
    lightningGlow.anchor.set(0.5);
    lightningGlow.width = 620;
    lightningGlow.height = 460;
    lightningGlow.tint = 0xbfd0ff;
    lightningGlow.blendMode = PIXI.BLEND_MODES.ADD;
    lightningGlow.alpha = 0;

    var lightningGfx = new PIXI.Graphics();
    bgLayer.addChild(bgTiling, veilSprite, horizSprite, lightningGlow, lightningGfx);

    var bgEmbers = [];
    for (var be = 0; be < 24; be++) {
      var es = new PIXI.Sprite(dotTex);
      es.anchor.set(0.5);
      es.tint = be % 3 === 0 ? 0xffdc82 : 0xff731e;
      es.blendMode = PIXI.BLEND_MODES.ADD;
      var er = 1.0 + (be % 3) * 0.6;
      es.width = er * 2.2;
      es.height = er * 2.2;
      bgLayer.addChild(es);
      bgEmbers.push(es);
    }

    // --- 2. World layer ---
    var levelContainer = new PIXI.Container();
    var flameGfx = new PIXI.Graphics();
    var dynamicContainer = new PIXI.Container();
    worldLayer.addChild(levelContainer, flameGfx, dynamicContainer);

    // Tiger contact shadow + articulated GPU rig
    var tigerShadow = new PIXI.Sprite(dotTex);
    tigerShadow.anchor.set(0.5);
    tigerShadow.tint = 0x0f0600;
    tigerShadow.alpha = 0.42;
    tigerShadow.width = 60;
    tigerShadow.height = 8;

    var tigerRig = new PIXI.Container();
    function makeRigPart(tex, px, py) {
      var sp = new PIXI.Sprite(tex);
      sp.pivot.set(px, py);
      sp.position.set(px - 140, py - 125);
      return sp;
    }
    var rigParts = {
      tail: makeRigPart(T.tigerTail, 60, 22),
      backFar: makeRigPart(T.tigerBackFar, 72, 62),
      frontFar: makeRigPart(T.tigerFrontFar, 184, 68),
      body: makeRigPart(T.tigerBody, 140, 64),
      backNear: makeRigPart(T.tigerBackNear, 94, 58),
      frontNear: makeRigPart(T.tigerFrontNear, 206, 62)
    };
    tigerRig.addChild(
      rigParts.tail,
      rigParts.backFar,
      rigParts.frontFar,
      rigParts.body,
      rigParts.backNear,
      rigParts.frontNear
    );

    // Spectral death spirit + shockwave rings
    var deathSpiritGfx = new PIXI.Graphics();
    var deathSpiritSprite = new PIXI.Sprite(T.tiger);
    deathSpiritSprite.anchor.set(0.5, 1);
    deathSpiritSprite.blendMode = PIXI.BLEND_MODES.ADD;
    deathSpiritSprite.tint = 0x9ef0ff;
    deathSpiritSprite.visible = false;

    // Pre-allocated particle sprite pool (zero GC!)
    var particlePool = [];
    for (var pp = 0; pp < 80; pp++) {
      var ps = new PIXI.Sprite(dotTex);
      ps.anchor.set(0.5);
      ps.visible = false;
      dynamicContainer.addChild(ps);
      particlePool.push(ps);
    }
    dynamicContainer.addChild(tigerShadow, tigerRig, deathSpiritGfx, deathSpiritSprite);

    // --- 3. Lava layer ---
    var lavaTiling = new PIXI.TilingSprite(T.lavaTex, VIEW_W, VIEW_H - LAVA_Y + 30);
    lavaTiling.y = LAVA_Y - 12;
    var lavaTint = new PIXI.Sprite(lavaTintTex);
    lavaTint.y = LAVA_Y - 12;
    lavaTint.width = VIEW_W;
    lavaTint.height = VIEW_H - LAVA_Y + 30;
    var lavaMaskGfx = new PIXI.Graphics();
    lavaTiling.mask = lavaMaskGfx;
    lavaTint.mask = lavaMaskGfx;
    var lavaRimGfx = new PIXI.Graphics();
    lavaLayer.addChild(lavaTiling, lavaTint, lavaMaskGfx, lavaRimGfx);

    var fgSparks = [];
    for (var fs = 0; fs < 16; fs++) {
      var spk = new PIXI.Sprite(glowTex);
      spk.anchor.set(0.5);
      spk.tint = 0xffb84d;
      spk.blendMode = PIXI.BLEND_MODES.ADD;
      var sr = (1.4 + (fs % 3) * 0.85) * 5.5;
      spk.width = sr;
      spk.height = sr;
      lavaLayer.addChild(spk);
      fgSparks.push(spk);
    }

    // --- 4. Death vignette layer ---
    var deathVigSprite = new PIXI.Sprite(vignetteTex);
    deathVigSprite.anchor.set(0.5);
    deathVigSprite.width = VIEW_W * 2.2;
    deathVigSprite.height = VIEW_H * 2.2;
    deathVigSprite.visible = false;
    var deathFlash = new PIXI.Graphics();
    deathFlash.beginFill(0xd2b4ff);
    deathFlash.drawRect(0, 0, VIEW_W, VIEW_H);
    deathFlash.endFill();
    deathFlash.visible = false;
    deathVignetteLayer.addChild(deathVigSprite, deathFlash);

    // --- 5. HUD & Banner layer ---
    var FONT = 'ui-rounded, "Trebuchet MS", system-ui, sans-serif';
    var hudLevel = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 16, fontWeight: '700', fill: 0xf7fafc,
      dropShadow: true, dropShadowColor: 0x000000, dropShadowBlur: 4, dropShadowDistance: 1
    });
    hudLevel.position.set(18, 14);

    var hudStats = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 13, fontWeight: '600', fill: 0xffe6aa,
      dropShadow: true, dropShadowColor: 0x000000, dropShadowBlur: 3, dropShadowDistance: 1
    });
    hudStats.position.set(18, 36);

    var hudControls = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 13, fontWeight: '600', fill: 0xd8e0ec,
      dropShadow: true, dropShadowColor: 0x000000, dropShadowBlur: 3, dropShadowDistance: 1
    });
    hudControls.anchor.set(1, 0);
    hudControls.position.set(VIEW_W - 18, 16);

    var levelToast = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 28, fontWeight: '800', fill: 0xffe07a,
      dropShadow: true, dropShadowColor: 0x000000, dropShadowBlur: 6, dropShadowDistance: 2
    });
    levelToast.anchor.set(0.5, 0.5);
    levelToast.position.set(VIEW_W / 2, 98);
    levelToast.visible = false;

    var bannerContainer = new PIXI.Container();
    var bannerScrim = new PIXI.Graphics();
    bannerScrim.beginFill(0x080414);
    bannerScrim.drawRect(0, 0, VIEW_W, VIEW_H);
    bannerScrim.endFill();
    var bannerTitle = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 46, fontWeight: '800', fill: 0xffe07a,
      dropShadow: true, dropShadowColor: 0x000000, dropShadowBlur: 12, dropShadowDistance: 2
    });
    bannerTitle.anchor.set(0.5);
    bannerTitle.position.set(VIEW_W / 2, VIEW_H / 2 - 20);

    var bannerSub = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 18, fontWeight: '600', fill: 0xf0f4f8,
      dropShadow: true, dropShadowColor: 0x000000, dropShadowBlur: 8, dropShadowDistance: 1
    });
    bannerSub.anchor.set(0.5);
    bannerSub.position.set(VIEW_W / 2, VIEW_H / 2 + 24);

    var bannerExtra = new PIXI.Text('', {
      fontFamily: FONT, fontSize: 15, fontWeight: '600', fill: 0xcbd5e1
    });
    bannerExtra.anchor.set(0.5);
    bannerExtra.position.set(VIEW_W / 2, VIEW_H / 2 + 60);

    var bannerReset = new PIXI.Text('press R to start over from Level 1', {
      fontFamily: FONT, fontSize: 13, fontWeight: '600', fill: 0x94a3b8
    });
    bannerReset.anchor.set(0.5);
    bannerReset.position.set(VIEW_W / 2, VIEW_H / 2 + 88);

    bannerContainer.addChild(bannerScrim, bannerTitle, bannerSub, bannerExtra, bannerReset);
    hudLayer.addChild(hudLevel, hudStats, hudControls, levelToast, bannerContainer);

    // ----------------------------------------- per-level scene graph builder
    var builtLevelRef = null;
    var currentBiomeIndex = -1;
    function applyBiome(levelIndex) {
      var bi = ((levelIndex || 0) % BIOMES.length + BIOMES.length) % BIOMES.length;
      if (bi === currentBiomeIndex) return;
      currentBiomeIndex = bi;
      var b = BIOMES[bi];
      bgTiling.tint = b.bgTint;
      veilSprite.texture = biomeVeils[bi];
      horizSprite.tint = b.horiz;
      lightningGlow.tint = b.bolt;
      for (var i = 0; i < bgEmbers.length; i++) {
        bgEmbers[i].tint = i % 3 === 0 ? b.ember : b.horiz;
      }
    }
    applyBiome(0);
    var levelNodes = {
      hints: [],
      goalMeatPivot: null,
      crumbles: [],
      movers: [],
      fireballs: [],
      spikes: [],
      eagles: []
    };

    function makeGoldBarNode(w, h, moving, vertical) {
      var c = new PIXI.Container();
      var ts = new PIXI.TilingSprite(T.goldTex, w, h);
      var ov = new PIXI.Graphics();
      // Bevel border + top highlight + warm molten orange lava bounce underneath
      ov.lineStyle(2, 0x2a1202, 0.85);
      ov.drawRoundedRect(0, 0, w, h, 4);
      ov.lineStyle(0);
      ov.beginFill(0xfffce6, 0.55);
      ov.drawRect(3, 2, w - 6, 2);
      ov.endFill();
      ov.beginFill(0xff7d19, 0.42);
      ov.drawRect(2, h - 4, w - 4, 3);
      ov.endFill();
      if (moving) {
        ov.lineStyle(2, 0x411c00, 0.78);
        var my = h / 2;
        for (var cx = 12; cx < w - 8; cx += 17) {
          if (vertical) {
            ov.moveTo(cx - 5, my + 3);
            ov.lineTo(cx, my - 3);
            ov.lineTo(cx + 5, my + 3);
          } else {
            ov.moveTo(cx, 5);
            ov.lineTo(cx + 5, my);
            ov.lineTo(cx, h - 5);
          }
        }
      }
      c.addChild(ts, ov);
      return c;
    }

    function makeCrumbleNode(def) {
      var wrap = new PIXI.Container();
      wrap.position.set(def.x, def.y);

      var solid = new PIXI.Graphics();
      solid.lineStyle(2, 0xff9f43, 1);
      solid.beginFill(0xc96424);
      solid.drawRoundedRect(0, 0, def.w, def.h, 4);
      solid.endFill();
      solid.lineStyle(2, 0xffe066, 1);
      for (var cx = 22; cx < def.w - 18; cx += 28) {
        solid.moveTo(cx, 2);
        solid.lineTo(cx - 5, def.h * 0.48);
        solid.lineTo(cx + 4, def.h * 0.72);
        solid.lineTo(cx - 2, def.h - 2);
      }

      var ghost = new PIXI.Graphics();
      ghost.lineStyle(2, 0xffc864, 0.30);
      ghost.drawRoundedRect(1, 1, def.w - 2, def.h - 2, 4);
      ghost.visible = false;

      wrap.addChild(solid, ghost);
      return { wrap: wrap, solid: solid, ghost: ghost, def: def };
    }

    function rebuildLevel(lvl) {
      levelContainer.removeChildren();
      levelNodes.hints = [];
      levelNodes.crumbles = [];
      levelNodes.movers = [];
      levelNodes.fireballs = [];
      levelNodes.spikes = [];
      levelNodes.eagles = [];
      levelNodes.goalMeatPivot = null;
      builtLevelRef = lvl;

      // 1. Guide hints
      for (var hi = 0; hi < (lvl.hints || []).length; hi++) {
        var h = lvl.hints[hi];
        var hc = new PIXI.Container();
        hc.position.set(h.x, h.y);
        var arr = new PIXI.Sprite(arrowTex);
        arr.anchor.set(0.5);
        arr.rotation = h.dir === 'up' ? -Math.PI / 2 : (h.dir === 'down' ? Math.PI / 2 : 0);
        var ht = new PIXI.Text(h.text, {
          fontFamily: FONT, fontSize: 13, fontWeight: '600', fill: 0xbfeeff
        });
        ht.anchor.set(0.5, 0);
        ht.position.set(4, 20);
        hc.addChild(arr, ht);
        levelContainer.addChild(hc);
        levelNodes.hints.push({ node: hc, def: h });
      }

      // 2. Goal pole + hanging real meat shank
      var g = lvl.goal;
      var poleX = g.x + 6;
      var topY = g.y - 54;
      var armLen = 42;
      var hookX = poleX + armLen - 4;
      var poleGfx = new PIXI.Graphics();
      poleGfx.beginFill(0xb8c2cc);
      poleGfx.drawRect(poleX, topY, 6, 102);
      poleGfx.endFill();
      poleGfx.beginFill(0x7d8792);
      poleGfx.drawRect(poleX - 7, g.y + 44, 20, 5);
      poleGfx.endFill();
      poleGfx.beginFill(0xc9d1d9);
      poleGfx.drawRect(poleX, topY, armLen, 5);
      poleGfx.endFill();
      poleGfx.lineStyle(3, 0x9aa4b0);
      poleGfx.moveTo(poleX + 5, topY + 18);
      poleGfx.lineTo(poleX + 20, topY + 4);
      poleGfx.lineStyle(0);
      poleGfx.beginFill(0xffe07a);
      poleGfx.drawCircle(poleX + 3, topY, 4.5);
      poleGfx.endFill();
      poleGfx.lineStyle(2, 0xd0d7de);
      poleGfx.drawCircle(hookX, topY + 7, 3.5);
      levelContainer.addChild(poleGfx);

      var meatPivot = new PIXI.Container();
      meatPivot.position.set(hookX, topY + 9);
      var meatHalo = new PIXI.Sprite(glowTex);
      meatHalo.anchor.set(0.5);
      meatHalo.position.set(0, 40);
      meatHalo.width = 74;
      meatHalo.height = 74;
      meatHalo.tint = 0xffd76e;
      meatHalo.alpha = 0.45;
      meatHalo.blendMode = PIXI.BLEND_MODES.ADD;
      var meatSp = new PIXI.Sprite(T.meat);
      meatSp.anchor.set(0.5, 0);
      meatSp.width = 34;
      meatSp.height = 74;
      meatPivot.addChild(meatHalo, meatSp);
      levelContainer.addChild(meatPivot);
      levelNodes.goalMeatPivot = meatPivot;

      // 3. Static gold bars
      for (var bi = 0; bi < lvl.bars.length; bi++) {
        var b = lvl.bars[bi];
        var bn = makeGoldBarNode(b.w, b.h, false, false);
        bn.position.set(b.x, b.y);
        levelContainer.addChild(bn);
      }

      // 4. Crumbling gold bars
      var crumbles = lvl.crumbles || [];
      for (var ci = 0; ci < crumbles.length; ci++) {
        var cn = makeCrumbleNode(crumbles[ci]);
        levelContainer.addChild(cn.wrap);
        levelNodes.crumbles.push(cn);
      }

      // 5. Moving gold bars
      for (var mi = 0; mi < lvl.movers.length; mi++) {
        var m = lvl.movers[mi];
        var mn = makeGoldBarNode(m.w, m.h, true, m.axis === 'y');
        levelContainer.addChild(mn);
        levelNodes.movers.push({ node: mn, def: m });
      }

      // 6. Lava fireballs
      var fireballs = lvl.fireballs || [];
      for (var fi = 0; fi < fireballs.length; fi++) {
        var fbSp = new PIXI.Sprite(fireballTex);
        fbSp.anchor.set(0.5, 0.33);
        fbSp.visible = false;
        var fbWarn = new PIXI.Sprite(glowTex);
        fbWarn.anchor.set(0.5);
        fbWarn.tint = 0xffcc4d;
        fbWarn.blendMode = PIXI.BLEND_MODES.ADD;
        fbWarn.visible = false;
        levelContainer.addChild(fbWarn, fbSp);
        levelNodes.fireballs.push({ sp: fbSp, warn: fbWarn, def: fireballs[fi] });
      }

      // 7. Spiky balls
      for (var si = 0; si < lvl.spikes.length; si++) {
        var sp = new PIXI.Sprite(spikeTex);
        sp.anchor.set(0.5);
        levelContainer.addChild(sp);
        levelNodes.spikes.push({ sp: sp, def: lvl.spikes[si] });
      }

      // 8. Real soaring bald eagles
      for (var ei = 0; ei < lvl.eagles.length; ei++) {
        var ec = new PIXI.Container();
        var eh = new PIXI.Sprite(glowTex);
        eh.anchor.set(0.5);
        eh.position.set(0, -46);
        eh.width = 160;
        eh.height = 160;
        eh.tint = 0xffc878;
        eh.alpha = 0.34;
        eh.blendMode = PIXI.BLEND_MODES.ADD;
        var esp = new PIXI.Sprite(T.eagle);
        esp.anchor.set(0.5, 1);
        esp.position.set(0, 14);
        esp.width = 148;
        esp.height = 122;
        ec.addChild(eh, esp);
        levelContainer.addChild(ec);
        levelNodes.eagles.push({ node: ec, def: lvl.eagles[ei] });
      }
    }

    // Cached HUD strings so PIXI.Text only re-rasterizes when text changes
    var lastHud = { level: '', stats: '', controls: '', bTitle: '', bSub: '', bExtra: '' };
    function setText(node, key, val) {
      if (lastHud[key] !== val) {
        lastHud[key] = val;
        node.text = val;
      }
    }

    function updateLightning(t, camX) {
      var cyc = t % 5.2;
      var intensity = 0;
      if (cyc < 0.14) intensity = 0.95;
      else if (cyc < 0.24) intensity = 0.25;
      else if (cyc < 0.36) intensity = 0.78;
      else if (cyc < 0.75) intensity = 0.32 * (1 - (cyc - 0.36) / 0.39);
      else intensity = 0.08;

      var strikeIdx = Math.floor(t / 5.2);
      var baseX = ((strikeIdx * 317 + 580 - camX * 0.16) % (VIEW_W - 180) + (VIEW_W - 180)) % (VIEW_W - 180) + 90;

      if (intensity > 0.2) {
        lightningGlow.position.set(baseX, 115);
        lightningGlow.alpha = intensity * 0.28;
      } else {
        lightningGlow.alpha = 0;
      }

      lightningGfx.clear();
      if (intensity <= 0.16) return;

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

      function drawChain(chain, w, col, alpha) {
        lightningGfx.lineStyle(w, col, alpha);
        lightningGfx.moveTo(chain[0].x, chain[0].y);
        for (var i = 1; i < chain.length; i++) lightningGfx.lineTo(chain[i].x, chain[i].y);
      }
      drawChain(pts, 9, 0x82a5ff, intensity * 0.18);
      drawChain(pts, 4, 0xa5c3ff, intensity * 0.45);
      drawChain(pts, 1.8, 0xfffcf5, intensity);
      for (var b = 0; b < branches.length; b++) {
        drawChain(branches[b], 3, 0xa5c3ff, intensity * 0.22);
        drawChain(branches[b], 1.1, 0xdce8ff, intensity * 0.72);
      }
    }

    function updateLava(t, camX) {
      var lw = (T.lavaTex.width > 1) ? T.lavaTex.width : 640;
      lavaTiling.tilePosition.x = -(((camX + t * 18) % lw + lw) % lw);
      lavaTiling.tilePosition.y = Math.sin(t * 1.2) * 3;

      lavaMaskGfx.clear();
      lavaMaskGfx.beginFill(0xffffff);
      lavaMaskGfx.moveTo(0, LAVA_Y + 14);
      for (var x = 0; x <= VIEW_W; x += 20) {
        var wx = x + camX;
        var y = LAVA_Y + Math.sin(wx * 0.02 + t * 2.2) * 5 + Math.sin(wx * 0.007 - t * 1.3) * 4;
        lavaMaskGfx.lineTo(x, y);
      }
      lavaMaskGfx.lineTo(VIEW_W, VIEW_H);
      lavaMaskGfx.lineTo(0, VIEW_H);
      lavaMaskGfx.endFill();

      lavaRimGfx.clear();
      lavaRimGfx.lineStyle(9, 0xff780f, 0.32);
      for (var rx = 0; rx <= VIEW_W; rx += 20) {
        var rwx = rx + camX;
        var ry = LAVA_Y + Math.sin(rwx * 0.02 + t * 2.2) * 5 + Math.sin(rwx * 0.007 - t * 1.3) * 4;
        if (rx === 0) lavaRimGfx.moveTo(rx, ry);
        else lavaRimGfx.lineTo(rx, ry);
      }
      lavaRimGfx.lineStyle(2.5, 0xffe47d, 0.92);
      for (var rx2 = 0; rx2 <= VIEW_W; rx2 += 20) {
        var rwx2 = rx2 + camX;
        var ry2 = LAVA_Y + Math.sin(rwx2 * 0.02 + t * 2.2) * 5 + Math.sin(rwx2 * 0.007 - t * 1.3) * 4;
        if (rx2 === 0) lavaRimGfx.moveTo(rx2, ry2);
        else lavaRimGfx.lineTo(rx2, ry2);
      }

      for (var i = 0; i < fgSparks.length; i++) {
        var spk = fgSparks[i];
        var px = ((i * 157 - camX * 1.05 + t * (22 + (i % 3) * 11)) % (VIEW_W + 60) + (VIEW_W + 60)) % (VIEW_W + 60) - 30;
        var py = LAVA_Y + 12 - ((i * 53 + t * (26 + (i % 4) * 9)) % 170);
        var fade = clamp(1 - (LAVA_Y - py) / 170, 0, 1);
        spk.position.set(px, py);
        spk.alpha = fade * 0.78;
      }
    }

    function updateTiger(state, now) {
      var pl = state.player;
      var duck = pl.ducking;
      var running = pl.grounded && pl.vx !== 0;
      var airborne = !pl.grounded;
      var phase = state.runAnim;
      var s = Math.sin(phase);
      var c = Math.cos(phase);

      var bodyPitch = 0;
      var bodyBob = 0;
      var bodyDropY = 0;
      var tailAng = Math.sin(now * 2.8) * 0.09;
      var backFarAng = 0, backNearAng = 0, frontFarAng = 0, frontNearAng = 0;

      if (airborne) {
        var up = clamp(-pl.vy / 650, -1, 1);
        bodyPitch = -0.26 * up;
        frontNearAng = -0.34 - 0.14 * up;
        frontFarAng = -0.58 - 0.16 * up;
        backNearAng = 0.42 + 0.28 * up;
        backFarAng = 0.28 + 0.22 * up;
        tailAng = -0.24 - 0.16 * up;
      } else if (duck) {
        // Keep the tiger at FULL size (no shrinking!) and bend all 4 legs
        // underneath while dropping the torso low into a real stalking crouch.
        bodyDropY = 44; // photo-space pixels (~13.5px lower on screen)
        bodyPitch = 0.06;
        frontNearAng = -0.92 + (running ? -s * 0.24 : 0);
        frontFarAng = -1.16 + (running ? s * 0.24 : 0);
        backNearAng = 1.02 + (running ? s * 0.24 : 0);
        backFarAng = 0.86 + (running ? -s * 0.24 : 0);
        tailAng = -0.22 + Math.sin(now * 4.5) * 0.10;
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

      var sc = 0.31; // always full-size real white tiger!
      var recoil = state.mode === 'dead'
        ? Math.sin(state.modeTimer * 35) * Math.max(0, 1 - state.modeTimer * 1.4) * 4
        : 0;

      tigerShadow.visible = pl.grounded && state.mode !== 'dead';
      if (tigerShadow.visible) {
        tigerShadow.position.set(pl.x + pl.w / 2, pl.y + pl.h);
        tigerShadow.width = duck ? 74 : 60;
      }

      tigerRig.position.set(pl.x + pl.w / 2 + recoil, pl.y + pl.h - bodyBob);
      tigerRig.scale.set(pl.facing * sc, sc);
      tigerRig.rotation = bodyPitch;
      tigerRig.alpha = state.mode === 'dead' ? Math.max(0.22, 1 - state.modeTimer * 0.9) : 1;

      // Move torso, tail, and hip/shoulder joints down together when crouching
      // so the bent legs stay seamlessly attached to the body with zero gaps.
      rigParts.body.position.set(0, 64 - 125 + bodyDropY);
      rigParts.tail.position.set(60 - 140, 22 - 125 + bodyDropY);
      rigParts.backFar.position.set(72 - 140, 62 - 125 + bodyDropY);
      rigParts.frontFar.position.set(184 - 140, 68 - 125 + bodyDropY);
      rigParts.backNear.position.set(94 - 140, 58 - 125 + bodyDropY);
      rigParts.frontNear.position.set(206 - 140, 62 - 125 + bodyDropY);

      rigParts.tail.rotation = tailAng;
      rigParts.backFar.rotation = backFarAng;
      rigParts.frontFar.rotation = frontFarAng;
      rigParts.backNear.rotation = backNearAng;
      rigParts.frontNear.rotation = frontNearAng;
    }

    function render(state, now, muted) {
      applyBiome(state.levelIndex);
      // 1. Background
      bgTiling.tilePosition.x = Math.floor(-(state.camX * 0.14));
      horizSprite.alpha = 0.16 + 0.05 * Math.sin(now * 2.1);
      updateLightning(now, state.camX);

      for (var be = 0; be < bgEmbers.length; be++) {
        var es = bgEmbers[be];
        es.x = ((be * 193 - state.camX * 0.28 + now * (10 + (be % 4) * 5)) % (VIEW_W + 40) + (VIEW_W + 40)) % (VIEW_W + 40) - 20;
        es.y = VIEW_H - ((be * 97 + now * (18 + (be % 5) * 6)) % VIEW_H);
        es.alpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(now * 3.5 + be));
      }

      updateLava(now, state.camX);

      // Title mode
      if (state.mode === 'title') {
        worldLayer.visible = false;
        deathVignetteLayer.visible = false;
        hudLevel.visible = false;
        hudStats.visible = false;
        hudControls.visible = false;
        levelToast.visible = false;
        bannerContainer.visible = true;
        bannerScrim.alpha = 0.42;
        setText(bannerTitle, 'bTitle', 'LAVALAND');
        setText(bannerSub, 'bSub', state.levelIndex > 0
          ? 'press ↑ to continue Level ' + (state.levelIndex + 1)
          : 'press ↑ to start');
        setText(bannerExtra, 'bExtra', 'cross the gold bars, dodge what flies, reach the meat');
        bannerExtra.visible = true;
        bannerReset.visible = state.levelIndex > 0;
        app.render();
        return;
      }

      worldLayer.visible = true;
      hudLevel.visible = true;
      hudStats.visible = true;
      hudControls.visible = true;

      var lvl = state.level;
      if (builtLevelRef !== lvl) rebuildLevel(lvl);

      // Camera + impact shake
      var shakeX = 0, shakeY = 0;
      if (state.mode === 'dead' && state.modeTimer < 0.30) {
        var amp = (1 - state.modeTimer / 0.30) * 7;
        shakeX = Math.sin(state.modeTimer * 95) * amp;
        shakeY = Math.cos(state.modeTimer * 83) * amp * 0.7;
      }
      worldLayer.position.set(-Math.round(state.camX) + shakeX, shakeY);

      // Hints bob
      for (var hi = 0; hi < levelNodes.hints.length; hi++) {
        var hn = levelNodes.hints[hi];
        hn.node.y = hn.def.y + Math.sin(now * 3 + hn.def.x) * 4;
      }

      // Hanging meat sway
      if (levelNodes.goalMeatPivot) {
        levelNodes.goalMeatPivot.rotation = Math.sin(now * 2.6) * 0.11;
      }

      // Crumbling bars
      for (var ci = 0; ci < levelNodes.crumbles.length; ci++) {
        var cn = levelNodes.crumbles[ci];
        var cst = state.crumbles[ci];
        if (cst.state === 'gone') {
          cn.solid.visible = false;
          cn.ghost.visible = true;
          cn.wrap.position.set(cn.def.x, cn.def.y);
        } else {
          cn.solid.visible = true;
          cn.ghost.visible = false;
          if (cst.state === 'shaking') {
            cn.wrap.position.set(cn.def.x + Math.sin(now * 58) * 3.5, cn.def.y + Math.cos(now * 47) * 2.0);
          } else {
            cn.wrap.position.set(cn.def.x, cn.def.y);
          }
        }
      }

      // Moving gold bars
      for (var mi = 0; mi < levelNodes.movers.length; mi++) {
        var mn = levelNodes.movers[mi];
        var mr = P.moverRect(mn.def, state.t);
        mn.node.position.set(mr.x, mr.y);
      }

      // Flame vents
      flameGfx.clear();
      var flames = lvl.flames || [];
      for (var fli = 0; fli < flames.length; fli++) {
        var fdef = flames[fli];
        var fl = P.flameRect(fdef, state.t);
        var vx = fdef.x, vy = fdef.groundY, vw = fdef.w || 24;
        flameGfx.lineStyle(1.5, 0xe2e8f0);
        flameGfx.beginFill(0x5c6678);
        flameGfx.drawRoundedRect(vx - 3, vy - 6, vw + 6, 9, 3);
        flameGfx.endFill();
        flameGfx.lineStyle(0);
        var coalA = fl.state === 'active' ? 1 : (fl.state === 'warn' ? 0.55 + 0.45 * fl.warn : 0.45);
        flameGfx.beginFill(0xffa528, coalA);
        flameGfx.drawRect(vx + 2, vy - 5, vw - 4, 3.5);
        flameGfx.endFill();

        if (fl.state === 'warn') {
          flameGfx.beginFill(0xffdc64, 0.5 + 0.5 * Math.sin(state.t * 36));
          for (var si2 = 0; si2 < 3; si2++) {
            var spx = vx + 4 + ((si2 * 7 + state.t * 25) % (vw - 8));
            var spy = vy - 7 - ((state.t * 60 + si2 * 11) % 18) * fl.warn;
            flameGfx.drawCircle(spx, spy, 2.2);
          }
          flameGfx.endFill();
        } else if (fl.state === 'active') {
          var fcx = fl.x + fl.w / 2;
          var sway = Math.sin(state.t * 24) * 3;
          flameGfx.beginFill(0xff780a, 0.92);
          flameGfx.moveTo(fl.x + 1, vy - 3);
          flameGfx.quadraticCurveTo(fl.x - 4, fl.y + fl.h * 0.45, fcx + sway, fl.y);
          flameGfx.quadraticCurveTo(fl.x + fl.w + 4, fl.y + fl.h * 0.45, fl.x + fl.w - 1, vy - 3);
          flameGfx.closePath();
          flameGfx.endFill();

          flameGfx.beginFill(0xfffad2, 0.92);
          flameGfx.moveTo(fl.x + 6, vy - 3);
          flameGfx.quadraticCurveTo(fl.x + 4, fl.y + fl.h * 0.55, fcx + sway * 0.5, fl.y + fl.h * 0.25);
          flameGfx.quadraticCurveTo(fl.x + fl.w - 4, fl.y + fl.h * 0.55, fl.x + fl.w - 6, vy - 3);
          flameGfx.closePath();
          flameGfx.endFill();
        }
      }

      // Lava fireballs
      for (var fi = 0; fi < levelNodes.fireballs.length; fi++) {
        var fbn = levelNodes.fireballs[fi];
        var fb = P.fireballCircle(fbn.def, state.t);
        if (fb.warning > 0) {
          fbn.warn.visible = true;
          fbn.warn.position.set(fb.x, LAVA_Y - 6);
          var wr = (16 + fb.warning * 20) * 3.0;
          fbn.warn.width = wr;
          fbn.warn.height = wr;
          fbn.warn.tint = 0xfff3a0;
          fbn.warn.alpha = 0.65 + 0.35 * fb.warning;
        } else {
          fbn.warn.visible = false;
        }
        if (fb.active) {
          fbn.sp.visible = true;
          fbn.sp.position.set(fb.x, fb.y);
          fbn.sp.scale.y = fb.rising ? 1 : -1;
        } else {
          fbn.sp.visible = false;
        }
      }

      // Spiky balls
      for (var si = 0; si < levelNodes.spikes.length; si++) {
        var sn = levelNodes.spikes[si];
        var sc2 = P.spikeCircle(sn.def, state.t);
        sn.sp.position.set(sc2.x, sc2.y);
        sn.sp.rotation = state.t * 2.4;
      }

      // Eagles
      var flap = Math.sin(state.t * 6.5);
      for (var ei = 0; ei < levelNodes.eagles.length; ei++) {
        var en = levelNodes.eagles[ei];
        var er = P.eagleRect(en.def, state.t);
        en.node.position.set(er.x + er.w / 2, er.y + er.h - 12 + flap * 3.5);
        en.node.rotation = er.pitch || 0;
        en.node.scale.y = 1 + flap * 0.045;
      }

      // Tiger
      updateTiger(state, now);

      // Spectral death spirit & vignette
      deathSpiritGfx.clear();
      if (state.mode === 'dead') {
        var pl = state.player;
        var p = clamp(state.modeTimer / 1.0, 0, 1);
        var dcx = pl.x + pl.w / 2;
        var dcy = pl.y + pl.h / 2;

        deathSpiritGfx.lineStyle(3.5 * (1 - p * 0.6), 0xb982ff, 0.85 * (1 - p));
        deathSpiritGfx.drawCircle(dcx, dcy, 14 + p * 82);
        deathSpiritGfx.lineStyle(1.8, 0xa5f3fc, 0.7 * (1 - p));
        deathSpiritGfx.drawCircle(dcx, dcy, 8 + p * 50);

        var ghostA = Math.sin(p * Math.PI) * 0.75;
        deathSpiritSprite.visible = ghostA > 0.02;
        if (deathSpiritSprite.visible) {
          deathSpiritSprite.position.set(dcx + Math.sin(state.modeTimer * 9) * 6 * p, pl.y + pl.h - p * 74);
          deathSpiritSprite.width = 72;
          deathSpiritSprite.height = 44;
          deathSpiritSprite.scale.x = Math.abs(deathSpiritSprite.scale.x) * pl.facing;
          deathSpiritSprite.alpha = ghostA;
        }

        deathVignetteLayer.visible = true;
        deathVigSprite.visible = true;
        deathVigSprite.position.set(
          clamp(dcx - state.camX, 80, VIEW_W - 80),
          clamp(dcy, 80, VIEW_H - 80)
        );
        deathVigSprite.alpha = Math.sin(p * Math.PI * 0.85);
        deathFlash.visible = state.modeTimer < 0.14;
        if (deathFlash.visible) deathFlash.alpha = 0.28 * (1 - state.modeTimer / 0.14);
      } else {
        deathSpiritSprite.visible = false;
        deathVignetteLayer.visible = false;
      }

      // Particle pool
      var pts = state.particles;
      for (var pi = 0; pi < particlePool.length; pi++) {
        var psNode = particlePool[pi];
        if (pi < pts.length) {
          var pt = pts[pi];
          psNode.visible = true;
          psNode.position.set(pt.x, pt.y);
          psNode.width = pt.r * 2;
          psNode.height = pt.r * 2;
          psNode.alpha = clamp(pt.life / pt.maxLife, 0, 1);
          // Parse hex tint when available, else warm white
          if (typeof pt.color === 'string' && pt.color.charAt(0) === '#') {
            psNode.tint = parseInt(pt.color.slice(1), 16);
          } else {
            psNode.tint = 0xffe6b8;
          }
        } else {
          psNode.visible = false;
        }
      }

      // HUD
      setText(hudLevel, 'level', 'Level ' + (state.levelIndex + 1) + ' · ' + lvl.name);
      setText(hudStats, 'stats', 'meat: ' + state.meats + '   ·   best: Lv ' + (state.bestLevel + 1) + '   ·   falls: ' + state.deaths);
      setText(hudControls, 'controls', '← → move   ↑ jump   ↓ duck   ·   M: ' + (muted ? 'muted' : 'sound'));

      if (state.mode === 'play' && state.t < 1.8) {
        levelToast.visible = true;
        levelToast.text = 'LEVEL ' + (state.levelIndex + 1) + ' · ' + lvl.name.toUpperCase();
        levelToast.alpha = state.t < 0.25 ? state.t / 0.25 : (state.t > 1.25 ? Math.max(0, 1 - (state.t - 1.25) / 0.55) : 1);
      } else {
        levelToast.visible = false;
      }

      // Level Clear banner
      if (state.mode === 'cleared') {
        bannerContainer.visible = true;
        bannerScrim.alpha = 0.55;
        setText(bannerTitle, 'bTitle', 'LEVEL CLEAR');
        setText(bannerSub, 'bSub', 'press ↑ for level ' + (state.levelIndex + 2));
        bannerExtra.visible = false;
        bannerReset.visible = false;
      } else {
        bannerContainer.visible = false;
      }

      app.render();
    }

    return {
      render: render,
      resize: function () { /* Pixi manages backing store resolution at init */ }
    };
  }

  root.createPixiRenderer = createPixiRenderer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
