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
