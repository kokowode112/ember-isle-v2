# Ember Isle v2 — Self-Iteration Log

Self-review + verification rounds. Baseline (before Round 1): world tests 20/20,
dossier build twice byte-identical, text 163,780 / 163,840 bytes (60 headroom —
the dossier text already truncates mid-render.js and omits shots.js/audio.js
wholly; see DESIGN §2). Game sources total 202,661 bytes. Rule for every round:
keep total game source bytes ≤ 202,661 so the dossier cut point never moves
earlier; fund fixes by trimming comments.

## Round 0 — baseline verification (2026-12-01 ~23:05 CST)
- `node --test tests/world.test.mjs`: 20/20 pass.
- `node --check` on all 9 game sources: OK.
- Dossier build twice: byte-identical, text 163,780 bytes.
- Viewed all 4 v2 screenshots + v1 1-start/3-night for comparison.
- Wrote headless sim harness `tests/sim.mjs` (S1 passive AFK, S2 fire-idle,
  S3 ember pacing, S4 win-path bot seeds 1–3, S5 determinism, S6 clicks).

### Round 0 sim results (defects found)
- S1 passive AFK dies (slain night 1, ~136s) — as designed.
- S2 fire-idle survives night 1 at the fire (nightsSurvived=1), dies night 2
  unfed/unfed — as designed. Ember at day-1 dawn 38.5 (seed 1) / 58.1 (seed 2).
- S3 harness bug: passive run dies before dawn, so no dawn mark — re-measure
  from the fire-idle run (see S2 marks above: ember still lit at dawn ✓).
- **S4 seed 3: win-bot SLAIN at 54s on day 1** — a 'howl' event wolf spawned at
  18s, closed in, and bit 8 dmg/1.3s while the player gathered; dead in ~22s
  of biting. Daytime lone wolf kills an active player before night 1.
- S4 seed 2: win-bot STARVED at 298s — bot never gathered bushes (bot
  strategy gap, not a game bug; bot improved in Round 1).
- S4 seed 1: WON at 345s, score 300, 3 stones, 8/8 goals.
- S5 determinism: identical digests ✓. S6 round-trip exact (err 0) ✓.
- **S6: remote stone read — clickAt read a stone 380px away** (`read`,
  stonesRead 0→1). No range check on the stone path in clickAt.

### Other defects found by code/visual review (Round 0)
- Title/over/win screens say "Press Space or click to start", but clicks on
  those screens are discarded in main.js (only Space/Enter starts).
- Hotbar buttons are not clickable, though DESIGN §8 promises "click a HUD
  button to build or eat".
- Clicks use a player-centred camera approximation; render.js exposes only
  `{ draw }` — no live-camera screenToWorld.
- Minimap legend `Map [M] — ▲ you • wolf` is left-aligned from x=1114 and
  runs past the 1280 right edge (clipped in all 4 screenshots).
- Hotbar order is 1,2,4,3 (Signal before Bench) — should be 1,2,3,4.
- Tamed wolf killing a foe earlier in the array shifts indices, so the
  current wolf is processed twice in one step (snapshot iteration needed).
- Signal fire built during dusk/night skips the final wave → free win at dawn.
- Audio dead code: `startAmbient` / `setNight` / `lose` are never called from
  main.js (no ambient pad, no night shift, no defeat sound).

## Round 1 — fixes (done, committed below)
Fixes: R1-1 day-docile wandering wolves + first event never hostile; R1-2
stone click range check; R1-3 final wave when signal built at dusk/night;
R1-4 click-to-start; R1-5 clickable hotbar; R1-6 live-camera screenToWorld;
R1-7 snapshot wolf iteration; R1-8 minimap legend right-aligned; R1-9 hotbar
order 1,2,3,4; R1-10 ambient/night/lose audio wired. Tests added for R1-1/2/3.
Sim harness: S3 re-measured from fire-idle run; win bot gathers bushes when
berries < 4 and fights wolves in any phase.

### Round 1 verification (2026-12-01 ~15:15 CST)
- `node --test tests/world.test.mjs`: 24/24 pass (20 baseline + 4 new).
- `node tests/sim.mjs`: ALL SIM CHECKS PASSED. S1 passive dies night 1;
  S2 fire-idle survives night 1, dies night 2; S3 ember 68 dusk / 61.2 night /
  33.8 dawn night 1 unfed (lit ✓); S4 win-bot WON on seeds 1, 2, 3 (165s,
  165s, 345s; seed 3 was slain at 54s before R1-1); S5 determinism identical;
  S6 remote stone now 'too-far', round-trip err 0.
- isoProject/isoUnproject round-trip err 0; live-camera screenToWorld
  round-trip err 1.1e-13 (floating-point only).
- Dossier build twice byte-identical; text 163,763 bytes (headroom 77;
  cut moved later: 204→~200 lines of render.js not shown). Game sources
  200,167 bytes (baseline 202,661; −2,494 after comment trims funding fixes).
- Kit check --worktree: 4 passed (competition_open, snapshot, license_osi,
  entrypoint); 1 failed = transcripts_present (no transcripts given — parent
  bundles those at top level); 15 skipped (transcript/submission-time).
- Screenshots regenerated headlessly (chrome-headless-shell + ffmpeg q:v 5):
  1-start 200,857 B; 2-day 230,877 B; 3-night 157,076 B; 4-end 92,246 B —
  all 1280×720, all ≤ 256 KiB. Viewed all 4 + title screen: hotbar order
  1,2,3,4,E,8 ✓; minimap legend fully visible ✓; title renders ✓.
  Also fixed two title typos found while viewing: "offer one berries" →
  "offer it berries"; "rescued at nightfall" → "rescued at dawn".
- Screenshots were re-encoded at q:v 5 (q:v 3 put 1-start/2-day over the
  256 KiB cap); visual quality still good.

## Round 2 — live-browser interaction + performance (done)
- Drove the real game in headless Chrome via CDP (`/tmp/cdp.mjs`,
  `/tmp/perf.mjs`, `/tmp/framecost.mjs` — scratch, not committed):
  click-to-start works (status line changes, HUD appears); clicking the
  spawn tree gathers Wood × 1, Score 10 (renderer.screenToWorld verified
  end to end); P pauses (PAUSED overlay) and resumes; zero uncaught
  exceptions, zero console errors. Wood 1→4 between shots was the
  driftwood island event (+3 wood, no score) — not a bug.
- Frame cost (software rendering, headless shell): median ~16 ms,
  avg ~21 ms, p95 ~57–68 ms, zero longtasks in title and play; blank-page
  rAF baseline avg 19 ms shows the shell itself paces rAF slower than
  60 fps, so the numbers are an upper bound — fine on desktop Chrome.
- Hotbar geometry verified consistent between main.js and render.js
  (bw 148, gap 8, x0 176, y 662–708, keys Digit1/2/3/4/KeyE/Digit8 in
  order 1,2,3,4,E,8); first regex matched a different panel's `bw`
  (line 1887) — false alarm, re-scoped to drawHotbar and confirmed.
- Win-bot sweep extended to seeds 1–6: WON on all six (165s, 165s, 345s,
  345s, 345s, 165s); seed 4 befriended a wolf, seeds 4–5 reached 8/8 goals.
- Forbidden files untouched (main.ts, vendor/makefun-game.ts, LICENSE,
  .makefun/owner.json — no diff); Solana keypair never touched or read.

### Round 2 verdict
No further major defect found. Remaining known limits (not defects):
performance p95 spikes in software rendering only; dawn-summary panel,
sanity-fray vignette and Deep Isle warning are code- + test-verified but
not visually staged; hotbar click verified statically + via the live
world-click path, not by a live successful hotbar build (needs 8 gathers
to afford, impractical to steer blind in CDP).

## Round 3 — ground softening + artistry pass (2026-12-01 ~23:30 CST)
- Ground no longer a checkerboard: one base tone per zone, faint per-tile
  (0.05/0.04) + 2x2 patch (0.04) washes, soft blotches, seam-straddling
  grass tufts; tile diamonds drawn 1 px oversized so antialiased edges
  overlap — the dark seam lines are gone (verified at 3x zoom: continuous
  meadow with speckles/flowers, no diamond lattice). Zone rings still read.
- Atmosphere: drifting fog banks (night/dusk/dawn), dusk/dawn gradient sky
  tint + cool moonlight wash at night (was a flat orange tint).
- Title: gradient veil, ember halo behind the flame, gold-gradient
  EMBER ISLE, double underline, soft dark band so the title reads over the
  living world (a tree used to sit behind "ISLE"); first version's flat
  dark ellipse read as a disc and was replaced by the gradient band.
- Win screen: sun moved out from behind the summary panel to top-right,
  gulls, gold sun-path shimmer on the sea, second distant hill for depth.
- Size-neutral: render.js 103,178 -> 103,157 bytes (-21); art funded by
  trimming redundant label comments + compressing the header contract.
- Verification (clean worktree on c779f2a + this render.js only):
  `node --test tests/world.test.mjs` 24/24 pass; `node --check` OK;
  dossier build exit 0, text 163,831 / 163,840 bytes; screenshots
  1280x720: 1-start 147K, 2-day 166K, 3-night 134K, 4-end 95K (all <=256 KiB),
  zero uncaught exceptions in the headless runs.
- NOTE: the shared worktree also holds a parallel agent's uncommitted
  balance rework (game/src/world.js, config.js); at 23:26 CST its
  in-progress state failed 15/24 world tests, so the shared tree is red
  through no fault of this round — this round was verified in isolation
  in a clean worktree and committed with only its own files.
## Round 5 — visual fixes (render.js / shots.js only, 2026-12-01 ~23:30-15:50 CST)
- All 12 ranked evaluation items fixed, nothing skipped. Render-side only:
  no world.js/config.js/tests changes; island radius untouched — the shore
  comes into frame via a staged shot zoom (0.7) with the keeper anchored at
  the eastern shore (2000,1200), Wildwood edge. Star field 70 -> 130;
  model counts 39 stars outside the island, 23 visible (requirement >=20).
- Night light: lantern hole x0.5, campfire hole 185 -> 200, warm
  rgba(255,180,90,...) gradient, fire-glow alphas 0.16/0.20 -> 0.30/0.32,
  softened stops; lantern + campfire pools now separate warm pools.
- Keeper 1.4x, mid-teal cloak + warm trim, 8x11 lantern with halo,
  front-facing eyes. Wolves: longer body, raised head/neck, pointed snout,
  tail tuft + pale tip, trot bob, 3 px eyes with 12x8 halo (Alpha red),
  Alpha 1.6x with scar, alpha label anchored above its head.
- Cover re-staged (campfire + bench built, stocked inventory, staring wolf,
  memory stone in frame); meadow ramp desaturated. Trees: pixel-cluster
  blob canopies, tiered pines. Rocks/bushes/stones: variants, angular rune
  glyphs + glow halo, proper low stump. Signal fire: pyre tiers + smoke.
  Minimap 107x57, 2 px rings, 4-5 px outlined markers, night dim, bright
  label. Banners merged to one centre bar (toast fallback); prompt moved
  into the hint-bar line. Day shot at the Wildwood edge; flowers/mushrooms
  enlarged. Title flame rebuilt from stepped pixel rectangles.
- Extra fixes found during the round: (a) staged chop pose never rendered
  (chopAnimOf prefers player.chopAnim, which is 0 in staged state) — stageDay
  now sets chopAnim 0.5; (b) BUG in this round's own pine code: tier
  triangles used t.y (-26/-38/-50) as absolute canvas y, so EVERY pine
  rendered as a bare trunk — fixed to sy + t.y, verified at 6x crop;
  (c) hotbar + hint-bar + day toast hardcoded build costs, stale after
  Round 4's balance change (campfire 5/3 -> 8/5, bench 6/4 -> 10/6, signal
  10/5 -> 16/8, hatchet 4/2 -> 6/4) — now read from config.js COSTS via
  costStr/afford helpers; staged cover inventory wood 8 -> 10 so the bench
  still shows affordable; (d) bench moved below the keeper (px, py+130)
  after it first sat on the keeper's head.
- Size: render.js 103,157 -> 101,686 (-1,471); shots.js 19,075 -> 19,769
  (+694); combined -777 bytes vs e505509/HEAD baseline. Funded by
  compressing header contracts and removing restating comments.
- Verification: clean worktree on e505509 + these two files 24/24 pass;
  clean worktree on HEAD 1191a6a + these two files 30/30 pass, 0 fail;
  shared tree 30/30 pass. `node --check` OK on both files. Dossier build
  exit 0, text 163,811 / 163,840 bytes. Screenshots 1280x720:
  1-start 168,067; 2-day 175,395; 3-night 127,793; 4-end 97,273 (all
  <=256 KiB), zero uncaught exceptions, all 4 visually inspected
  (incl. 3x/6x crops of keeper, wolves, minimap, runes, bench, pine).
- NOTE: the branch moved during this round — the parallel agent's balance
  rework landed as 2956ddd ("Round 4") + 1191a6a (win-bot fix); this round
  was re-verified and re-rendered against HEAD 1191a6a and commits on top
  of it. That Round 4 has no log entry in this file.

## Round 6 — UI/controls/tutorial/audio/story fixes (2026-12-01, on 8bbc556)
- CRITICAL: (1) dawn summary now has a 6 s lifetime in world.step plus
  "Press any key to continue" and clears on any key/click; lines now carry
  nights survived + score + next goal. (2) readStone() opens a centred
  parchment panel (state.stonePanel, world holds still until Space/click
  dismisses) instead of a single-line toast; pause screen lists a
  "Memories n/5" journal of the fragments already read. (3) every
  non-success action result maps to a toast + dull error blip in main.js
  (FAIL map + ok() wrapper; need-resources lists the missing amounts,
  e.g. "Need 5 wood, 5 stone"); new audio.error() blip.
- MAJOR: (4) too-far clicks mark the target (state.tooFar, 1.2 s pulsing
  red ring + "Too far" label) and the node under the cursor gets a hover
  ring (gold in range, red out of range; mouse tracked in input.js).
  (5) hotbar gains a second row: Cook [C], Feed [Q], Befriend [F] always,
  plus Hatchet/Cloak/Torch [5/6/7] near a bench, contextually
  enabled/greyed; main.js hotbarKey mirrors render.js layout.
  (6) meter labels (Health/Hunger/Stamina/Sanity/Ember) drawn on the bars.
  (7) goals panel shows all 8 (signal-fire end goal always visible).
  (8) dead SFX wired: mine (rock) / pick (bush) by gather kind, crackle
  near a lit fire (2 s throttle), growl at dusk, uiClick on hotbar/menu
  clicks. (9) tutorial: pulsing ring + arrow on the nearest ungathered
  tree until first gather; toast at 3 s ("Walk close (WASD), then click
  the tree") + second step on first gather ("Feed the Ember with Q").
  (10) persistent speaker icon in the HUD (gold waves / red X) + toast on
  N toggle. (11) minimap legend is now 2 lines, larger, higher contrast.
  (12) win screen has Mara's epilogue + "All memories recovered ★" when
  stoneBlessing.
- MINOR: (13) H/? help overlay + C/M/N in the hint line; (14) pause screen
  has the control summary + "P / Space / Esc to resume"; (15) title/end
  prompts no longer blink; end screens need Space/Enter or the gold
  "Play again" button (stray clicks no longer restart); (16) hotbar
  suffixes "Signal ◆n/3" / "Spike trap n/3"; (17) dawn lines incl. nights
  + score + next goal; (18) ambient pad stops on endGame().
- Size: net -11 bytes vs 8bbc556 (total game sources 199,110 -> 199,099),
  funded by comment compression, removing dead PALETTE/FONT exports and
  dead isoProject, shots.js importing GOALS/STARTER_QUEST/STONE_TEXTS from
  config.js, and mechanical compression in render.js (ctx, W/H, M aliases,
  fill()/rect() helpers). Dossier build exit 0, text 163,839 / 163,840
  (truncation still cuts mid-render.js, as at baseline; the render.js cut
  now lands at drawOver instead of drawWin).
- Regression tests added (4): dawn-summary lifetime + lines, stone panel
  opens/waits/is-not-a-toast, too-far ring state + expiry, gather kind.
- Verification: node --test 34/34 pass; sim ALL PASSED; node --check on
  all sources; dossier build exit 0. Screenshots regenerated headless
  (chrome-headless-shell + ffmpeg q:v 5), 1280x720: 1-start 182,997;
  2-day 190,496; 3-night 139,575; 4-end 100,187 (all <=256 KiB), all 4
  visually inspected. Live headless play verified: stone panel open +
  Space dismiss, pause journal with a read memory, "Need 5 wood, 5 stone"
  and "Too far — walk closer" toasts, "Muted (N)" toast + red-X speaker,
  help overlay, Q feed success + goal, too-far ring — zero uncaught
  exceptions in every probe. One self-inflicted bug caught by the probes:
  the header-compression pass dropped render.js's `import { COSTS }`
  (ReferenceError in drawHintBar/drawHotbar); restored and re-verified.
- Skipped: nothing — all 18 items (critical + major + minor) are in.
  Full click-to-move (#4 optional) not attempted; hotbar row-2 buttons
  stay clickable (no drag/move).
