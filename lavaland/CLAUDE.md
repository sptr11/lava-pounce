# CLAUDE.md — Lavaland

A browser platformer. A white tiger crosses floating gold bars over a sea of lava
to reach a flag with meat on it. Arrow keys only.

## Cascade overrides

The `Projects/` root principles apply **except** these, which are process theater
for a single-file canvas game:

- **No GitHub issue step.** Design decisions go in `docs/ITERATIONS.md`.
- **No Playwright.** Visual QA is headless Chrome screenshots (below).
- **No Hono/Next/Postgres/npm workspace.** No build step, no dependencies, no
  `package.json`. Three classic `<script>` tags. Open `index.html` in a browser
  and hit reload — iteration speed is the whole point.

Everything else from the cascade still holds, especially TDD.

## Files

| File | Role |
|---|---|
| `physics.js` | Pure functions. No DOM. All game *decisions* live here. |
| `levels.js` | Pure data. One array per level. No logic, no randomness. |
| `game.js` | Loop, input, canvas rendering. The part you must verify by playing. |
| `physics.test.js` | `node --test`. Zero dependencies. |
| `playtest.js` | Headless bot that plays all six levels. Exits non-zero if it can't finish. |
| `_shot.html` | Debug-only screenshot harness. Not linked from the game. |

Classic scripts (not ESM) on purpose: ES modules are blocked over `file://`, and
double-click-to-play matters more here than module hygiene.

## Design contract (enforced by tests, not vibes)

These are the rules that make the game fair. `physics.test.js` fails if level
data breaks one. Each exists because a playtest found the bug first:

1. **Gap and step-up share one budget.** Use `jumpReach(step)`, not a flat gap
   limit. A 140px gap is clearable flat and *not* clearable with a 40px step up.
2. **No hazard outruns the tiger.** Spikes cap at 55% of `MOVE_SPEED`, blocks at
   75%. A spiky ball at 485px/s isn't hard, it's unpassable.
3. **No spike inside an eagle's sweep.** Only four keys exist — a player forced
   to duck cannot also jump. Overlapping the zones makes a stretch unwinnable.
4. **Spikes stay 60px clear of both bar ends.** Bar ends are where you land and
   where you stand waiting for a moving block. A spike there kills you for
   playing correctly.
5. **Eagles fly only over a bar you can stand on**, at a height that clips a
   standing tiger and clears a ducking one. Ducking mid-air is impossible, so an
   eagle over a gap is an unfair death.
6. **Hazards are deterministic** — `{range, period, phase}`, never random. A
   level plays identically on every attempt. Random difficulty reads as cheating.

## Verifying a change

```sh
node --test        # 16 unit + level-geometry tests
node playtest.js   # headless bot plays all 6 levels; non-zero exit if it can't finish
```

Run both. `playtest.js` loads the real `game.js` against a stubbed canvas and
drives it with synthetic arrow keys. It is the only thing that catches "this
level is technically legal but nobody can beat it" — it found four genuine
design bugs the unit tests missed. If you retune physics constants and the bot
stops finishing, the level data is wrong, not the bot.

Visual QA:

```sh
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless --disable-gpu --allow-file-access-from-files \
  --window-size=960,540 --virtual-time-budget=1000 \
  --screenshot=out.png "file://$PWD/_shot.html?lvl=4&x=300&t=1.4&duck=1"
```

`_shot.html` params: `lvl` (0-based), `x`, `t` (level clock), `duck`, `safe`
(clears hazards so the tiger survives the shot).

## Tuning knobs

All in `physics.js`. Changing `STAND_H`, `MOVE_SPEED`, `JUMP_VELOCITY` or
`GRAVITY` invalidates every level's geometry — rerun the tests, they will tell
you which gaps broke. `DUCK_H` is safe to change; it only affects eagle
clearance.

## Audience

This is a kid's game. When a call is close, take the forgiving option: coyote
time, jump buffering, instant respawn, no lives counter, deterministic hazards,
one new mechanic per level.
