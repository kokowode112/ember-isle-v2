# Ember Isle v2 — Build Spec (DESIGN.md)

Fresh rebuild of **Ember Isle** for make.fun competition
`best-survival-game-20261130-2200` (opens 2026-11-30 22:00 UTC, closes
2026-12-02 06:00 CST / 2026-12-01 22:00 UTC). Submit-by target:
**2026-12-02 05:00 CST**. Prize pool $100, top 50 paid.

This spec is distilled from the v1 design doc (`../makefun-survival-game/README.md`).
**All v2 code is written fresh in this session** — no v1 source was read or
copied. The kit starter (`starter/`) is the only legitimate code base used.

## 1. The game in one paragraph

You wake on a wild island with nothing but a lantern — and the lantern is
alive. Gather wood, stone, berries and fibre; build a campfire, a shelter
and a Keeper's Bench; craft better tools; keep the living Ember fed; read
the five memory stones of Mara, the keeper before you; befriend wolves
instead of fighting them; and when you are ready, build a signal fire,
survive the final wolf wave at nightfall, and be rescued at dawn. A short,
finishable survival story, not an endless grind.

## 2. Hard kit requirements (do not break these)

- `game/` is plain static files, no build step. `game/index.html` opens in
  desktop Chrome and plays with **zero network requests**. Every script,
  image, sound and font is a file under `game/` or a `data:` URI.
- No external assets, no `fetch`, no service worker, no cookies, no
  `eval`/`new Function` (hosted-site CSP blocks them).
- `main.ts` (Node 22, stdlib only) copies `game/` + `screenshots/` to
  `/output` (`MAKEFUN_OUTPUT_DIR` outside the grader) and writes
  `/output/dossier.json` via `buildDossier` from `vendor/makefun-game.ts`
  (**unchanged kit copy**). It runs twice; both runs must write identical bytes.
- `LICENSE` at root is MIT (already in scaffold).
- `screenshots/`: **3–4 PNG/JPEG**, each ≤ 256 KiB, long side ≤ 1280 px,
  short side ≥ 480 px, names `[A-Za-z0-9._-]{1,128}`, not starting with
  `.` or `-`. **First by name is the cover** — it must show the game at
  its most complete (character, world, day/night, vitals, inventory,
  something gathered, something built, a threat).
- `game/` caps: ≤ 993 files+dirs, ≤ 48 MiB total, every path ≤ 1000 UTF-8
  bytes; `game/index.html` ≤ 1 MiB. Whole `/output` ≤ 1000 entries / 64 MiB.
- `dossier.json` must be byte-for-byte what `buildDossier` writes, ≤ 1.5 MiB;
  dossier text capped at 160 KiB (163,840 bytes).
- Source files (`.html/.js/.mjs/.css/.glsl/.json` under `game/`, not under
  `vendor/`, not `*.min.js`) are shown to the judge as an outline of
  **file paths + first declarations** — so split code into files with one
  clear job each and name files/functions for what they do.
- `.makefun/owner.json` = `{"wallet": "2iMAtBBQP5XkSpSb9CmuL981YDjfqzDxbNR9MByTRWsi"}`
  (already in scaffold; proves repo ownership for a GitHub entry).
- Screenshots must be **real renders of this game's own code** in a
  browser, never edited/composited/borrowed. Stage them with
  `?shot=start|day|night|end&seed=1` (see §9). Replace the starter's
  screenshots; keeping a starter screenshot is allowed but ours must be
  the game's own.
- Local serve: `node serve.ts` → http://localhost:8080. Local hand-in:
  `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`. Pre-submit check:
  `node <kit>/cli/makefun.mjs check --kit <kit> --repo <v2> --worktree
  --transcripts transcripts.tar.gz`.

## 3. Look & tech

- **2.5D isometric pixel art, all drawn in code** on a `<canvas>` (no image
  files). Diamond tile grid, 32 px tiles; ground drawn as diamonds, trees /
  stones / structures stand up from a ground anchor with real height;
  depth-sorted by (x + y). Island corners fall outside the diamond → sea
  fills the view edges. Mouse aim is inverse-projected back to the ground
  plane, so clicking chops/fights exactly where you point.
- Fine-pixel style (2–3 px detail pixels, Terraria-like): 2 px speckles,
  1 px grass blades, tiny flowers, pebbles, mushrooms. Two-tone shading
  with dark outlines; violet ground shadows.
- **Zones** (concentric, visible on ground as darker tile edges and as
  rings on the minimap):
  - **Meadow** (centre, safe): normal yields, bright colours.
  - **Wildwood** (ring): +1 on every gather; deep green, orange mushrooms,
    drifting fireflies.
  - **Deep Isle** (outer): +2 on every gather; dark teal, glowing mushrooms;
    wolves sense you from 700 (vs 460); Ember drains faster; entering
    without an Ember Torch shows a warning.
- **Torchlight at night**: Ember light pool with hot core + soft falloff,
  flicker, shrinks as Ember starves; campfires and signal fire add pools.
  Pixel stars twinkle at night.
- **Chunky HUD** in the same art as the world: bordered panels with
  rivet-like top edges, segmented vitals bars, inventory slots, title/end
  screens with pixel flame, hard-shadow title, bordered parchment panel.
- **WebAudio sounds only** (synthesised, no audio files): chop/mine/pick
  thunks, pickup pop, goal/event chimes, wolf growl/bite, fire crackle,
  dawn chord. `N` mutes. No music file; a tiny ambient pad via oscillators
  is optional if time allows.
- Deterministic seeded RNG (`seed` from URL, default 1) so runs are
  replayable and fair; same seed → same island events.

## 4. Core loop & meters

Five meters, all visible as segmented bars in the HUD:

| Meter | Drains from | Restores | Notes |
|---|---|---|---|
| Health | Wolf bites, starvation (hunger 0) | Shelter rest, cooked meals, dawn | 0 = death (unless Last Stand, §7) |
| Hunger | Over time | Eat berry (E), cooked meal (C) | 0 → health drains |
| Stamina | Sprint, chopping/mining | Rests over time | Sprint costs half on day 1 |
| Sanity (purple) | Darkness, starving Ember, wolves nearby | Firelight, eating, reading stones | <40: wolves sense further, hit harder. <20: screen frays purple, whispers. 0: health stops regenerating — sanity itself never kills |
| Ember (the living lantern) | Over time, faster at night, faster in Deep Isle without Torch | Feed wood (Q, +20 per wood) | Light radius + brightness follow Ember; at 0 the lantern is dark |

**Gather** (mouse click on a node; nodes regrow 60 s after being cleared):
- Tree → wood (+1 with Ember Hatchet; Wildwood +1, Deep Isle +2)
- Rock → stone (same zone bonuses)
- Berry bush → berries + fibre
- Gathering streak: gather again within 10 s and the streak climbs;
  every 3rd gather in a row pays +5 score.

**Build** (hotkeys, costs in resources; placed at the keeper's position):
- Campfire — `1`, 5 wood + 3 stone. Light, warmth, wolf protection:
  ordinary wolves will not close within **240 px** of a lit campfire
  (repel ring = `fireKeepAway` 180 + 60). Standing by your fire is safe
  on night 1. The Grey Alpha ignores firelight.
- Shelter — `2`, 8 wood + 4 fibre. Resting near it recovers health.
- Keeper's Bench — `3`, 6 wood + 4 stone. Stand beside it to craft.
- Signal fire — `4`, 10 wood + 5 stone. Needs 3 memory stones read first
  (§6). Triggers the rescue ending (§6).
- Spike trap — `8`, 3 wood + 2 stone, max 3 placed. Springs for −30 on
  the first wolf that steps on it.

**Craft** (at the bench, hotkeys):
- Ember Hatchet — `5`, 4 wood + 2 stone. +1 on every gather; hits wolves
  for 46 instead of 34.
- Thorn Cloak — `6`, 6 fibre + 2 stone + 1 Grey Pelt. Wolf bite 8 → 5;
  halves sprint stamina cost.
- Ember Torch — `7`, 3 wood + 2 stone + 1 Grey Pelt, needs the Hatchet.
  Ember drains 25% slower, wider light; required to explore the Deep
  Isle safely.

**Eat / cook**: `E` eats a berry (restores hunger). `C` by a campfire
cooks 2 berries into a meal: +80 hunger, +12 health, +12 sanity, +5 score.

**Feed the Ember**: `Q` feeds 1 wood → +20 Ember. Every wood is a choice:
campfire, shelter, or the Ember itself.

## 5. Day / night & wolves

- A day dial in the HUD shows time of day and the zone you stand in.
- **Day**: gather, build, explore. First island event arrives 12–22 s
  after you start moving, then about once a minute (seeded).
- **Dusk**: 1–2 wolves appear at the treeline and stare for ~10 s
  (eyes in the dark), then the night wave hits, announced by a
  "Night N — X wolves" banner.
- **Night**: wolves hunt. Night 1 is gentler (slower wolves, 8 damage);
  night 2+ is the real hunt. Ordinary wolves keep 240 px from lit
  campfires; the Grey Alpha hunts straight through firelight.
- **Dawn**: a summary appears — night survived, friends made, stones
  read, next goal — then a new day.
- **Wolf stats**: ordinary wolf ~60 HP, 8 dmg (night 1) / more later;
  Grey Alpha 220 HP, 12 dmg, faster, bigger, darker, scarred, marked α.
  Driving off the Alpha pays +50, feeds Ember +20, drops a **Grey Pelt**
  (needed for Cloak and Torch). A tamed wolf friend can help kill it.

## 6. Story, stones & the win

- **Five memory stones** (tall rune menhirs) scattered across the island,
  one story fragment each — the story of **Mara**, the keeper before you.
  Runes only glow bright enough to read when Ember ≥ 50. Read 3 fragments
  and you know the signal pattern (unlocks the signal fire).
- **Befriend the wolves**: wolves are hungry, not evil. Press `F` near a
  wolf with ≥ 2 berries: it gets a gold collar + heart and fights beside
  you for the night, then slips away at dawn. Berries are food or diplomacy.
- **The rescue (win)**: read 3 memories → build the signal fire → at
  nightfall a final wolf wave comes for your light → clear it, or hold
  until dawn with the flame lit → a ship turns toward you. **Rescued at
  dawn = win.** Losing the flame or dying first = loss.
- **Death is content**: the end screen tells your run's story in one line
  ("Survived N nights, befriended X wolves…") plus goals done, friends
  made, events seen, and a ★ NEW BEST! callout when you beat your best
  score (localStorage best score).

## 7. Feel, difficulty & the first 60 seconds

- **First-60s hook**: you wake next to a tree, a rock, a bush and a memory
  stone. First chop pays +10 with a pop. A 3-step starter quest is always
  on screen (gather 3 wood → build a campfire → survive the first night,
  +10 each). First berry / stone / wolf friend / craft each pay a +10
  discovery bonus. First island event at 12–22 s. Sprint costs half
  stamina on day 1. (v1 measured: first gather 0.48 s, first starter goal
  2.23 s, first event 13.37 s — aim for the same feel.)
- **Goals checklist** (8, under the vitals, +10 each, each names the next
  step): gather 5 wood · build a campfire · build a workbench · craft an
  Ember tool · feed the Ember · read a memory stone · build the signal
  fire · drive off the Grey Alpha.
- **Island events** (director, scales with how well you are doing; a rich
  stockpile can roll an ember storm or a whole extra pack): berry bushes
  burst into bloom, driftwood washes ashore (+3 wood), a warm wind flares
  your Ember (+20), a lone wolf answers a distant howl. Each plays its own
  chime.
- **Last Stand**: the first lethal hit leaves you at 20 health and knocks
  the wolves back — one second chance per run.
- **Feedback**: screen shake on a wolf bite; pop on pickups; chimes for
  goals/events; floating +score text.
- **Ember pacing (checked in v1)**: an unfed lantern still has light
  through the whole first night (~55 Ember at nightfall, still lit at
  dawn), so first-time players are not punished for learning — but
  leaving it unfed into night 2 leaves you in the dark.

## 8. Controls & screens

- WASD / arrows — move · Shift — sprint · Mouse click — chop / mine /
  pick / fight (click a HUD button to build or eat)
- `E` eat berry · `C` cook a meal by the campfire (2 berries)
- `1` campfire · `2` shelter · `3` workbench · `4` signal fire · `8` spike trap
- `5` craft Ember Hatchet · `6` craft Thorn Cloak (needs Grey Pelt) ·
  `7` craft Ember Torch (needs Hatchet + Grey Pelt)
- `Q` feed wood to the Ember · `F` befriend a wolf with 2 berries
- `P` / `Esc` pause · `M` minimap (on by default) · `N` mute ·
  `Space` start / restart
- Screens: title (pixel flame, hard-shadow title, parchment panel, "press
  Space"), pause, game over (run story + summary + NEW BEST), victory
  (rescued at dawn, ship). HUD always shows: 5 vitals bars, inventory
  slots (wood/stone/berries/fibre/pelt), day dial + zone, goals checklist,
  minimap (fog of war, night dimming, pulsing POI markers, facing player
  arrow).
- **Minimap**: fog of war (only explored area shown), zone rings, POI
  markers (stones, fires, bench), player arrow showing facing. `M` toggles.

## 9. Screenshots (staging — replace starter shots)

`game/src/shots.js` (fresh code) reads `?shot=…&seed=1` and jumps the game
into a staged state; `shots.json` maps file → query. Planned shots
(1280×720, ≤ 256 KiB each):

1. `1-start.jpg` — `?shot=start&seed=1`: dawn, keeper by trees/rock/bush/
   stone, HUD + starter quest visible. **Cover.**
2. `2-day.jpg` — `?shot=day&seed=1`: midday, campfire + bench built,
   inventory stocked, gathering in progress.
3. `3-night.jpg` — `?shot=night&seed=1`: night, Ember light pool, wolves
   with glowing eyes at the treeline, campfire ring, Grey Alpha visible.
4. `4-end.jpg` — `?shot=end&seed=1`: victory/rescue at dawn (ship) or
   game-over summary screen — whichever reads better; keep 4 shots if
   both are strong, else 3.

## 10. File plan (all fresh code — write, don't copy)

Replace the starter's Block Dodger game. Keep `main.ts`, `serve.ts`,
`vendor/makefun-game.ts`, `LICENSE` as-is from the kit. New `game/`:

```
game/
  index.html            # canvas + HUD shell, loads src/main.js as module
  src/
    main.js             # boot, game loop, screen state machine (title/play/pause/end)
    config.js           # tuning constants: costs, drains, wolf stats, zone radii
    random.js           # seeded RNG (mulberry32-style, own code)
    input.js            # keyboard + mouse, inverse iso projection, click targeting
    iso.js              # iso projection, depth sort helpers
    world.js            # island gen: zones, nodes (tree/rock/bush/stone), regrow, events
    player.js           # keeper: movement, meters, inventory, gather/build/craft actions
    wolves.js           # wolf AI: wander/stare/chase/bite, taming, Grey Alpha boss
    render.js           # canvas renderer: tiles, sprites, light, HUD, minimap
    audio.js            # WebAudio synth: sfx + ambient, mute
    shots.js            # ?shot= staging for screenshots
    ui.js               # title/pause/end screens, goals checklist, dawn summary, toasts
  vendor/               # (none — no library; keep game/ dependency-free)
```

Keep the dossier text small: aim for the whole game well under the
160 KiB dossier text cap (v1-scale code is fine; watch total source size).
One clear job per file; descriptive function names (the judge's outline
shows them).

## 11. Build order (priority for a ~4 h rebuild)

1. Skeleton: loop, iso render, player movement, camera, HUD bars,
   inventory, day/night cycle. Playable walk-around.
2. Gather + resources + regrow + zones + minimap.
3. Build (campfire/shelter/bench/signal/trap) + craft (hatchet/cloak/torch).
4. Meters (health/hunger/stamina/sanity/Ember) + eat/cook/feed.
5. Wolves: night waves, dusk stare, fire keep-away, bites, taming (F).
6. Memory stones + signal fire + final wave + rescue win + game over.
7. Goals, events, streaks, Last Stand, dawn summary, screens, audio.
8. Shots staging + 4 screenshots + `main.ts` run + `check --worktree`.
9. Playtest pass: night-1 campfire safety (wolves at 150 px and 230 px
   both turn away — repel ring 240 px), Ember survives night 1 unfed,
   first-60s hook timings.

## 12. Acceptance criteria (before hand-off to submit)

- [ ] `node serve.ts` → game plays offline in Chrome, no network requests
      (check DevTools Network: 0 requests beyond local files).
- [ ] Full loop completable: gather → campfire → bench → hatchet → read 3
      stones → signal fire → survive final wave → rescued at dawn.
- [ ] Night 1 survivable by standing at the fire; Alpha ignores firelight.
- [ ] All 5 meters move correctly; sanity <40 / <20 behaviours present.
- [ ] 4 screenshots (1280×720) are real renders, cover shows the complete
      game at a glance; each ≤ 256 KiB.
- [ ] `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts` exits 0 and
      writes `out/dossier.json`; run twice → identical bytes.
- [ ] `node <kit>/cli/makefun.mjs check --kit <kit> --repo . --worktree`
      passes the local checks it can (LICENSE, entrypoint, caps).
- [ ] No v1 code, no copied assets, no external names: original art,
      sounds, names (Mara, Ember, Grey Alpha are our own).

## 13. Out of scope (do not add)

Multiplayer, save/load beyond best-score, touch controls, settings menu,
music files, any network call, any library vendored under `game/vendor/`
(unless a real need appears — prefer dependency-free).
