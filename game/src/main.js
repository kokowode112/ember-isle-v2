// Boot and the one loop: input is read every frame, the world advances in
// fixed 1/60 s steps, and the renderer paints what is there. Five screens:
// title, play, paused, game over, victory (SCREEN_WIN: rescued at dawn).
// Sounds are synthesised with WebAudio — no audio files.
// ?seed=N fixes the island. ?shot=start|day|night|end (with &seed=N) stages
// that scene instead of running the loop, paints it twice, sets __shotReady.
// In shot mode only: &map=1 opens the large-map overlay, &panel=goals or
// &panel=inventory opens that panel, for screenshot verification.
import { BEST_KEY, COSTS, FIELD, STEP } from './config.js';
import { createWorld, EVENT_DAWN, EVENT_EVENT, EVENT_GOAL, EVENT_HIT, EVENT_OVER, EVENT_WIN } from './world.js';
import { ACTION_CONFIRM, ACTION_MINIMAP, ACTION_MUTE, ACTION_PAUSE, createInput } from './input.js';
import { createRenderer, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, SCREEN_WIN } from './render.js';
import { stageShot } from './shots.js';
import { createAudio } from './audio.js'; // WebAudio synth, no audio files

/** The longest frame the loop catches up on; a longer stall (a hidden tab) is dropped, not replayed. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const world = createWorld(seed);
const renderer = createRenderer(canvas);

const audio = createAudio();

/** Failure results -> toast text ('need-resources' is filled in from the
 *  missing list). Anything absent stays silent: no target, cooldown. */
const FAIL = {
  'need-resources': '',
  'need-stones': 'Read 3 memory stones first (◆)',
  'need-alpha': 'Drive off the Grey Alpha first',
  'need-bench': "Build a Keeper's Bench first (3)",
  'need-berries': 'Need berries — pick a bush',
  'need-fire': 'Need a lit campfire nearby',
  'need-wood': 'Need wood — chop a tree',
  'need-hatchet': 'Craft the Ember Hatchet first (5)',
  'too-far': 'Too far — walk closer',
  'too-dim': 'Runes are dim — feed the Ember to 50 first',
  'no-wolf': 'No wolf close by',
  'no-bow': 'Craft the Thorn Bow first (9)',
  'need-bow': 'Craft the Thorn Bow first (9)',
  'need-points': 'No talent points yet — finish a goal, read a stone, beat a boss',
  'need-tier1': 'Learn the tier-1 talent in this branch first',
  'need-branch': 'Learn 3 talents in this branch first (capstone)',
  'too-high': 'Too high to hit — wait for it to land',
  'max-traps': 'Already 3 traps set',
  'max-rtraps': 'Already 2 reinforced traps set',
  'max-fences': 'Already 6 fences raised',
  'not-ripe': 'The farm is still growing — berries regrow every 60s',
  'already': 'Already crafted',
};
function fail(result, cost) {
  if (!Object.hasOwn(FAIL, result)) return;
  let msg = FAIL[result];
  if (result === 'need-resources' && cost) {
    const inv = world.state.inventory;
    const missing = Object.keys(cost).filter((k) => (inv[k] || 0) < cost[k])
      .map((k) => `${cost[k] - (inv[k] || 0)} ${k}`);
    msg = missing.length > 0 ? `Need ${missing.join(', ')}` : 'Not enough resources';
  }
  world.toast(msg, 'warn');
  audio.play('error');
}

/** Run an action; on success return its sound, else toast + error blip. */
function ok(call, good, sound, cost) {
  const r = call();
  if (r.result === good || (good === 'crafted' && r.result === 'equipped')) return sound;
  fail(r.result, cost);
  return '';
}

function readBest() {
  try {
    return Number.parseInt(window.localStorage.getItem(BEST_KEY) ?? '0', 10) || 0;
  } catch {
    return 0;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off: the best score then lasts this visit only.
  }
}

function runShot(name) {
  const scene = stageShot(name, world);
  // Staging-only hooks for screenshot verification: &map=1 opens the
  // large-map overlay, &panel=goals|inventory opens that panel. These
  // only run in ?shot= mode, never in a real game.
  if (params.get('map') === '1') world.state.ui.largeMap = true;
  if (params.get('panel') === 'goals') world.state.ui.showGoals = true;
  if (params.get('panel') === 'inventory') world.state.ui.showInventory = true;
  let painted = 0;
  function paint() {
    renderer.draw(world.state, scene.screen, scene.best);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  let best = readBest();
  let newBest = false;
  let nightNow = false; // night state told to the ambient pad
  let phaseNow = 'day'; // last phase seen, for the dusk growl
  let crackleT = 0; // seconds until the next fire crackle
  let accumulator = 0;
  let last = performance.now();

  // Screen readers hear the screen changes.
  function announce(message) {
    status.textContent = message;
  }

  function startGame() {
    world.reset();
    newBest = false;
    accumulator = 0;
    screen = SCREEN_PLAY;
    audio.startAmbient();
    announce('Ember Isle. Gather wood, build a campfire, keep the Ember alive.');
  }

  function endGame() {
    audio.stopAmbient();
    screen = world.state.outcome === 'won' ? SCREEN_WIN : SCREEN_OVER;
    if (world.state.score > best) {
      best = world.state.score;
      newBest = true;
      saveBest(best);
    }
    world.state.newBest = newBest;
    if (world.state.outcome !== 'won') audio.play('lose');
    announce(world.state.outcome === 'won'
      ? `Rescued at dawn! Score ${world.state.score}. Best ${best}.`
      : `The island keeps you. Score ${world.state.score}. Best ${best}.`);
  }

  /** Map a one-shot key code to a world action while playing. Returns a sound name or ''. */
  function doKey(code) {
    switch (code) {
      case 'KeyE': return ok(() => world.eatBerry(), 'eaten', 'pickup');
      case 'KeyC': return ok(() => world.cookMeal(), 'cooked', 'cook');
      case 'KeyQ': return ok(() => world.feedEmber(), 'fed', 'feed');
      case 'KeyF': return ok(() => world.befriendWolf(), 'befriended', 'friend');
      case 'KeyR': return ok(() => world.useSalve(), 'used', 'pickup');
      case 'KeyO': {
        const r = world.castOrReel();
        if (r.result === 'cast' || r.result === 'caught') return 'pickup';
        fail(r.result);
        return '';
      }
      case 'KeyU': return ok(() => world.tryCraft('rod'), 'crafted', 'craft', COSTS.rod);
      case 'KeyY': return ok(() => world.tryBuild('watchtower'), 'built', 'craft', COSTS.watchtower);
      case 'BuildFarm': return ok(() => world.tryBuild('farm'), 'built', 'craft', COSTS.farm);
      case 'BuildRtrap': return ok(() => world.tryBuild('rtrap'), 'built', 'craft', COSTS.rtrap);
      case 'BuildFence': return ok(() => world.tryBuild('fence'), 'built', 'craft', COSTS.fence);
      case 'KeyH': case 'Slash':
        world.state.ui.help = !world.state.ui.help;
        return '';
      case 'Digit1': return ok(() => world.tryBuild('campfire'), 'built', 'craft', COSTS.campfire);
      case 'Digit2': return ok(() => world.tryBuild('shelter'), 'built', 'craft', COSTS.shelter);
      case 'Digit3': return ok(() => world.tryBuild('bench'), 'built', 'craft', COSTS.bench);
      case 'Digit4': return ok(() => world.tryBuild('signal'), 'built', 'craft', COSTS.signal);
      case 'Digit8': return ok(() => world.tryBuild('trap'), 'built', 'craft', COSTS.trap);
      case 'Digit5': return ok(() => world.tryCraft('hatchet'), 'crafted', 'craft', COSTS.hatchet);
      case 'Digit6': return ok(() => world.tryCraft('cloak'), 'crafted', 'craft', COSTS.cloak);
      case 'Digit7': return ok(() => world.tryCraft('torch'), 'crafted', 'craft', COSTS.torch);
      case 'Digit9': return ok(() => world.tryCraft('bow'), 'crafted', 'craft', COSTS.bow);
      case 'Digit0': return ok(() => world.tryCraft('shiv'), 'crafted', 'craft', COSTS.shiv);
      case 'KeyV': return ok(() => world.tryCraft('mothwing'), 'crafted', 'craft', COSTS.mothwing);
      case 'KeyB': return ok(() => world.tryCraft('lamp'), 'crafted', 'craft', COSTS.lamp);
      case 'KeyG': return ok(() => world.tryCraft('plate'), 'crafted', 'craft', COSTS.plate);
      case 'KeyJ': return ok(() => world.tryCraft('charm'), 'crafted', 'craft', COSTS.charm);
      case 'KeyK': return ok(() => world.tryCraft('boots'), 'crafted', 'craft', COSTS.boots);
      case 'KeyZ': return ok(() => world.tryCraft('blade'), 'crafted', 'craft', COSTS.blade);
      case 'KeyX': return ok(() => world.tryCraft('wardplate'), 'crafted', 'craft', COSTS.wardplate);
      case 'KeyT':
        world.state.talentPanel = !world.state.talentPanel;
        return '';
      case 'KeyL': world.toggleUi('goals'); return '';
      case 'KeyI': world.toggleUi('inventory'); return '';
      default: return '';
    }
  }

  /** A canvas click (CSS px) -> logical coords (1280x720). */
  function toLogical(click) {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / FIELD.width, rect.height / FIELD.height);
    return {
      x: (click.x - (rect.width - FIELD.width * scale) / 2) / scale,
      y: (click.y - (rect.height - FIELD.height * scale) / 2) / scale,
    };
  }

  /** Hotbar buttons, same layout as render.js drawHotbar. All rows are
   *  120px buttons + 8px gaps (Batch H: icon-led, smaller). Row 1
   *  (y 662..708): 6 buttons from x 260. Row 2 (y 566..612): C/Q/F, plus
   *  5/6/7/9/0 near a bench, centred. Row 3 (y 514..560): 4 buttons,
   *  centred. Index -> key code. */
  const HOTBAR_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyE', 'Digit8'];
  const ROW2_KEYS = ['KeyC', 'KeyQ', 'KeyF', 'Digit5', 'Digit6', 'Digit7', 'Digit9', 'Digit0'];
  const ROW3_KEYS = ['KeyY', 'BuildFarm', 'BuildRtrap', 'BuildFence']; // Batch C build row
  function nearBench() {
    const p = world.state.player;
    for (const s of world.state.structures) {
      if (s.kind === 'bench' && Math.hypot(s.x - p.x, s.y - p.y) <= 140) return true;
    }
    return false;
  }
  /** Row 2 of the hotbar shows only when an action is actually available
   *  (Batch 6) — the same rule render.js draws by, so a click on the empty
   *  row falls through to the world instead of a hidden button. */
  function row2Visible() {
    const inv = world.state.inventory;
    const p = world.state.player;
    let fire = false;
    for (const s of world.state.structures) {
      if ((s.kind === 'campfire' || s.kind === 'signal') && Math.hypot(s.x - p.x, s.y - p.y) <= 170) { fire = true; break; }
    }
    let wolfNear = false;
    for (const w of world.state.wolves) {
      if (w && !w.tamed && w.kind !== 'alpha' && Math.hypot(w.x - p.x, w.y - p.y) < 130) { wolfNear = true; break; }
    }
    const tools = world.state.tools || {};
    const afford = (c) => Object.keys(c).every((k) => (inv[k] || 0) >= c[k]);
    if (fire && ((inv.berries || 0) >= 2 || (inv.meat || 0) >= 1)) return true;
    if ((inv.wood || 0) > 0 || (inv.glowdust || 0) > 0) return true;
    if (wolfNear && (inv.berries || 0) >= 2) return true;
    if (nearBench()) {
      if (afford(COSTS.hatchet) && !tools.hatchet) return true;
      if (afford(COSTS.cloak) && !tools.cloak) return true;
      if (afford(COSTS.torch) && !tools.torch) return true;
      if (afford(COSTS.bow) && !tools.bow) return true;
      if (afford(COSTS.shiv) && !tools.shiv) return true;
    }
    return false;
  }
  function hotbarKey(x, y) {
    if (y >= 662 && y <= 708 && x >= 260) {
      const i = Math.floor((x - 260) / 128);
      if (i >= 0 && i < 6 && x - 260 - i * 128 <= 120) return HOTBAR_KEYS[i];
    }
    if (y >= 566 && y <= 612) {
      if (!row2Visible()) return '';
      const n = nearBench() ? 8 : 3;
      const total = n * 120 + (n - 1) * 8;
      const x0 = (FIELD.width - total) / 2;
      if (x >= x0 && x <= x0 + total) {
        const i = Math.floor((x - x0) / 128);
        if (i >= 0 && i < n && x - x0 - i * 128 <= 120) return ROW2_KEYS[i];
      }
    }
    // Row 3 (Batch C): 4 x 120px + 8px gaps at y 514..560, centred —
    // the same availability rule as row 2, mirrored in row3Visible().
    if (y >= 514 && y <= 560) {
      if (!row3Visible()) return '';
      const total = 4 * 120 + 3 * 8;
      const x0 = (FIELD.width - total) / 2;
      if (x >= x0 && x <= x0 + total) {
        const i = Math.floor((x - x0) / 128);
        if (i >= 0 && i < 4 && x - x0 - i * 128 <= 120) return ROW3_KEYS[i];
      }
    }
    return '';
  }
  /** Row 3 shows only when one of the new buildings can be built. */
  function row3Visible() {
    const inv = world.state.inventory;
    const structs = world.state.structures;
    const afford = (c) => Object.keys(c).every((k) => (inv[k] || 0) >= c[k]);
    const count = (kind) => structs.filter((s) => s.kind === kind).length;
    if (afford(COSTS.watchtower)) return true;
    if (afford(COSTS.farm)) return true;
    if (afford(COSTS.rtrap) && count('rtrap') < 2) return true;
    if (afford(COSTS.fence) && count('fence') < 6) return true;
    return false;
  }

  /** A click: a hotbar button, else the world point under the cursor
   *  (live camera: exact, not approximated). */
  function doClick(click) {
    const { x, y } = toLogical(click);
    const key = hotbarKey(x, y);
    if (key) {
      const sound = doKey(key);
      audio.play('uiClick');
      if (sound) audio.play(sound);
      return;
    }
    const target = renderer.screenToWorld(x, y);
    const res = world.clickAt(target.x, target.y);
    handleEvents(res.events);
    if (res.result === 'gathered') audio.play(res.kind === 'rock' ? 'mine' : res.kind === 'bush' ? 'pick' : 'chop');
    else if (res.result === 'hit' || res.result === 'shot') audio.play('chop');
    else if (res.result === 'killed' || res.result === 'killed-alpha') audio.play('goal');
    else if (res.result === 'read') audio.play('event');
    else fail(res.result);
  }

  function handleEvents(events) {
    if (!events) return;
    if (events & EVENT_HIT) audio.play('bite');
    if (events & EVENT_GOAL) audio.play('goal');
    if (events & EVENT_EVENT) audio.play('event');
    if (events & EVENT_DAWN) audio.play('dawn');
    if (events & EVENT_WIN) audio.play('win');
    if (events & EVENT_OVER) endGame();
  }

  function handleActions() {
    const actions = input.takeActions();
    const clicks = input.takeClicks();
    const pressed = input.takePressed();
    if (actions & ACTION_MUTE) {
      audio.setMuted(!audio.muted);
      world.state.ui.muted = audio.muted;
      world.toast(audio.muted ? 'Muted (N)' : 'Sound on (N)', 'info');
      announce(audio.muted ? 'Muted.' : 'Sound on.');
    }
    // A stone panel waits for any key/click to dismiss; the world holds still (see frame()).
    if (world.state.stonePanel) {
      if (actions || clicks.length > 0 || pressed.length > 0) {
        world.state.stonePanel = null;
        audio.play('uiClick');
      }
      return;
    }
    // Talent panel (T): 1-9, 0, Q, E buy a talent (tier-2/3 needs its
    // branch's tier-1 first; the 2-point capstones need 3 in-branch),
    // a click on a row buys it too, T or a click outside closes it;
    // the world holds still.
    if (world.state.talentPanel) {
      const buy = (id) => {
        const r = world.buyTalent(id);
        if (r.result === 'bought') audio.play('goal');
        else fail(r.result);
      };
      const TALENT_KEYS = ['hardy', 'sharp', 'keen', 'warm', 'keeper', 'swift', 'efficient', 'slayer', 'herbalist', 'secondwind', 'bane', 'masterkeeper'];
      const TALENT_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'KeyQ', 'KeyE'];
      for (const code of pressed) {
        const ki = TALENT_CODES.indexOf(code);
        if (ki >= 0) buy(TALENT_KEYS[ki]);
        else if (code === 'KeyT') world.state.talentPanel = null;
        else world.state.talentPanel = null; // any other key closes
      }
      for (const c of clicks) {
        const p = toLogical(c);
        // Same rects as render.js drawTalentPanel: panel 360..920 x 30..690,
        // rows 126 + 44*i .. 166 + 44*i (Hardy, Sharp, Keen, Warm, Keeper,
        // Swift, Efficient, Slayer, Herbalist, Second Wind, Bane, Master Keeper).
        if (p.x >= 380 && p.x <= 900) {
          let hit = false;
          for (let i = 0; i < TALENT_KEYS.length; i += 1) {
            if (p.y >= 126 + 44 * i && p.y <= 166 + 44 * i) { buy(TALENT_KEYS[i]); hit = true; break; }
          }
          if (!hit) world.state.talentPanel = null;
        } else {
          world.state.talentPanel = null;
        }
        audio.play('uiClick');
      }
      return;
    }
    // M toggles the large-map overlay (Batch 6) — the small circular
    // minimap stays always-on; M no longer hides it.
    if (actions & ACTION_MINIMAP) {
      world.toggleUi('largeMap');
    }
    // Large map open: Esc (or P) closes it instead of pausing; the world
    // keeps running underneath, so this returns before the pause toggle.
    if (world.state.ui.largeMap && (actions & ACTION_PAUSE)) {
      world.toggleUi('largeMap');
      return;
    }
    // Menu screens: Space/Enter starts; on end screens only the Play again
    // button restarts — a stray click does not (same rect as render.js).
    if (screen === SCREEN_TITLE || screen === SCREEN_OVER || screen === SCREEN_WIN) {
      if (actions & ACTION_CONFIRM) {
        startGame();
        return;
      }
      if (clicks.length > 0) {
        if (screen === SCREEN_TITLE) {
          startGame();
          return;
        }
        for (const c of clicks) {
          const p = toLogical(c);
          if (p.x >= 530 && p.x <= 750 && p.y >= 596 && p.y <= 642) {
            audio.play('uiClick');
            startGame();
            return;
          }
        }
      }
    }
    if (actions & ACTION_PAUSE && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    } else if (actions & (ACTION_PAUSE | ACTION_CONFIRM) && screen === SCREEN_PAUSED) {
      screen = SCREEN_PLAY;
      announce('Playing.');
    }
    if (screen === SCREEN_PLAY) {
      // The help overlay swallows its closing key/click.
      if (world.state.ui.help) {
        if (actions || pressed.length > 0 || clicks.length > 0) world.state.ui.help = false;
        return;
      }
      // The dawn summary clears on any key/click (or after 6 s in world.js).
      if (world.state.dawnSummary && (actions || pressed.length > 0 || clicks.length > 0)) {
        world.state.dawnSummary = null;
      }
      const ui = world.state.ui;
      const panelOpen = ui.showGoals === true || ui.showInventory === true;
      for (const code of pressed) {
        if (panelOpen) {
          // A goals / inventory panel is open: only its own toggle (or the
          // other panel's, or help) gets through — gameplay keys are
          // swallowed, so reading the list never eats a berry by accident.
          if (code === 'KeyL') world.toggleUi('goals');
          else if (code === 'KeyI') world.toggleUi('inventory');
          else if (code === 'KeyH' || code === 'Slash') ui.help = !ui.help;
          continue;
        }
        const sound = doKey(code);
        if (sound) audio.play(sound);
      }
      for (const click of clicks) {
        if (ui.showGoals === true || ui.showInventory === true) {
          ui.showGoals = false;
          ui.showInventory = false;
          audio.play('uiClick');
          continue;
        }
        if (ui.largeMap === true) {
          const p = toLogical(click);
          if (Math.hypot(p.x - 640, p.y - 360) <= 230) {
            world.toggleUi('largeMap');
            audio.play('uiClick');
            continue;
          }
          // A click outside the big map still plays through to the world;
          // the map stays open and the world keeps running.
        }
        doClick(click);
      }
    }
  }

  function step() {
    if (screen === SCREEN_TITLE) {
      // Attract mode: the island lives behind the title, but nothing scores.
      world.step(STEP, { x: 0, y: 0, sprint: false }, true);
      return;
    }
    const events = world.step(STEP, input.moveVector(), false);
    handleEvents(events);
  }

  function nearFire() {
    const p = world.state.player;
    for (const s of world.state.structures) {
      if (s.lit && (s.kind === 'campfire' || s.kind === 'signal')
        && Math.hypot(s.x - p.x, s.y - p.y) <= 220) return true;
    }
    return false;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, MAX_FRAME);
    accumulator += dt;
    last = now;
    handleActions();
    // Shift the ambient pad darker when night falls.
    if (world.state.isNight !== nightNow) {
      nightNow = world.state.isNight;
      audio.setNight(nightNow);
    }
    if (world.state.phase !== phaseNow) {
      if (world.state.phase === 'dusk' && screen === SCREEN_PLAY) audio.play('growl');
      phaseNow = world.state.phase;
    }
    // Fire crackle near a lit fire.
    crackleT -= dt;
    if (screen === SCREEN_PLAY && crackleT <= 0 && nearFire()) {
      audio.play('crackle');
      crackleT = 2;
    }
    // Hover position for the renderer's node highlight.
    world.state.ui.hover = toLogical(input.mouse());
    // A stone panel, the talent panel or the help overlay holds the world still.
    const held = world.state.stonePanel || world.state.talentPanel || world.state.ui.help;
    if ((screen === SCREEN_TITLE || screen === SCREEN_PLAY) && !held) {
      while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_PLAY) && !held) {
        step();
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
    }
    renderer.draw(world.state, screen, best);
  }

  // Leaving the tab pauses a running game.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  });

  announce('Ember Isle. Press Space or click to start.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
