# Iterations — Lavaland

## 2026-07-30 — Playable v1: six levels, arrow keys only

**What:** Built the whole game from an empty directory. `index.html` +
`physics.js` (pure, testable) + `levels.js` (pure data) + `game.js` (loop,
input, canvas render). 16 tests via `node --test`, no dependencies, no build
step. Six levels: static bars + guide arrows → moving blocks → spiky balls →
eagles you duck under → everything.

**Why:** Spec was a game plan, not a codebase. Chose no-build classic scripts
over the workspace's Hono/Next default so it opens by double-clicking
`index.html` — ES modules are blocked over `file://`. Documented that override
in `CLAUDE.md` rather than silently diverging from the cascade.

**Result:**

Win condition wasn't in the original spec; confirmed mid-build as *reach a flag
with meat on it*. Gold bars are the platforms, not collectibles.

Wrote a headless playtest harness (scratchpad) that loads the real `game.js`
against a stubbed canvas and drives it with synthetic arrow keys. It found four
design bugs that unit tests and code review both missed — each is now its own
test:

1. **Gap and step-up are one budget, not two.** Level 2 had a 140px gap with a
   40px step up. Each was individually legal; together they were 8px beyond a
   real jump. Added `jumpReach(step)`.
2. **Spiky balls outran the tiger.** Peak speeds up to 485px/s against a
   260px/s player. Not hard — unpassable, since the ball stays under you for the
   whole jump. Capped spikes at 55% and blocks at 75% of `MOVE_SPEED`.
3. **A spike sat inside an eagle's sweep** in level 5. Four keys means ducking
   and jumping are mutually exclusive, so the stretch was unwinnable. Level 5 is
   now eagles only; level 6 runs each mechanic as its own stage instead of
   stacking them.
4. **A spike patrolled the exact ledge** where level 6 makes you wait for a
   moving block — death for playing correctly. Spikes now stay 60px clear of
   both bar ends.

Also from playtesting: level 3 originally chained three precision hops across
narrow movers. Rebuilt it with wide landings and each block's far end
overlapping the next bar, so a late jump is still safe. It's the level that
*teaches* moving blocks; it shouldn't be the hardest.

Visual QA by headless Chrome screenshot (no browser tool available; `_shot.html`
is the harness). Three fixes came out of actually looking at it: the lightning
bolt rendered as a muddy beige smear (now a `lighter`-composited blue halo under
a white-hot core), the title screen's 72% scrim flattened the lava to grey, and
the white tiger disappeared against the purple sky without an outline.

Raised `DUCK_H` clearance from 6px to 10px — 6px of daylight under a passing
eagle *looks* like a hit, and "I ducked and still died" is the worst possible
feedback for a young player.

The eagles shipped at 76x20 — *shorter than the tiger*, which misses "giant"
from the spec. Now 130x46, grown upward only: `EAGLE_BOTTOM_OFFSET` pins the
bottom edge at `groundY - 32`, so standing overlap (14px) and duck clearance
(10px) are unchanged and `eagleIsDuckable()` re-validates them for free. Wing
curves needed base offsets larger than the flap amplitude — otherwise the wings
sit level with the body at one phase of the cycle and the bird reads as a plank.

Verified: `node --test` doesn't pick up `playtest.js` (16 tests, no interference);
`index.html` loads over bare `file://` with no Chrome flags, so double-click-to-
play works as intended.

**Caveat for the next session:** all QA here was headless — unit tests, a
scripted bot, and still screenshots. Nobody has played it with a keyboard. Held-
key repeat, whether the jump arc *feels* right at real 60Hz, and whether the
tiger reads as a tiger at full screen size are all unverified.

Not done: sound, touch controls, level select, persistence. All deliberate —
none of it validates whether the game is fun.
