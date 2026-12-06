# Lavaland

A GPU-accelerated browser platformer built with PixiJS (WebGL), pure deterministic physics, and zero build step. Guide a real white Bengal tiger across forged gold bars over a boiling sea of lava, dodging soaring bald eagles, spiky balls, lava fireballs, crumbling bars, and flame vents to reach the hanging meat!

## Play

Open [`lavaland/index.html`](lavaland/index.html) directly in any modern browser — no server or build step required.

### Controls
- **← / →**: Move
- **↑**: Jump (hold for higher jump, release early for a short hop)
- **↓**: Duck under swooping eagles
- **M**: Mute / unmute sound
- **R** (on title screen): Reset progress to Level 1

Progress (current level, best level, meat collected, falls) is saved automatically in `localStorage`.

## Features
- **Unlimited escalating levels:** 7 handcrafted levels introducing each mechanic one by one, followed by deterministic procedural levels (Level 8+) that keep getting harder while respecting strict fairness contracts.
- **GPU-accelerated PixiJS WebGL renderer** (`lavaland/renderer-pixi.js`) with seamless parallax volcanic backdrop, flowing molten lava, forged gold bars, articulated real white tiger rig, real soaring bald eagles, and spectral 1-second death sequence.
- **Web Audio API sound effects** with zero external audio files.

## Tests

```sh
cd lavaland
node --test        # 21 unit + level-fairness contract tests
node playtest.js   # headless bot beats Levels 1-12 + verifies death pause & persistence
```
