// Boot and the one loop: input is read every frame, the world advances in fixed
// 1/60 s steps (several in a slow frame, none in a fast one), and the renderer
// paints what is there. The game moves between five screens: title, play, paused,
// game over, and victory (SCREEN_WIN when the run ends rescued at dawn).
// Sounds are synthesised with WebAudio — no audio files.
//
// ?seed=N fixes the island. ?shot=start|day|night|end (with &seed=N) stages that
// scene instead of running the loop, paints it twice and sets window.__shotReady.
import { BEST_KEY, FIELD, STEP } from './config.js';
import { createWorld, EVENT_DAWN, EVENT_EVENT, EVENT_GOAL, EVENT_HIT, EVENT_OVER, EVENT_WIN } from './world.js';
import { ACTION_CONFIRM, ACTION_MINIMAP, ACTION_MUTE, ACTION_PAUSE, createInput, screenToWorld } from './input.js';
import { createRenderer, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, SCREEN_WIN } from './render.js';
import { stageShot } from './shots.js';
import { createAudio } from './audio.js'; // WebAudio synth: oscillators + noise, no audio files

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
    // Storage can be off (private windows): the best score then lasts this visit only.
  }
}

function runShot(name) {
  const scene = stageShot(name, world);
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
  let accumulator = 0;
  let last = performance.now();

  // Screen readers (and anyone watching the page's text) hear the screen changes.
  function announce(message) {
    status.textContent = message;
  }

  function startGame() {
    world.reset();
    newBest = false;
    accumulator = 0;
    screen = SCREEN_PLAY;
    announce('Ember Isle. Gather wood, build a campfire, keep the Ember alive.');
  }

  function endGame() {
    screen = world.state.outcome === 'won' ? SCREEN_WIN : SCREEN_OVER;
    if (world.state.score > best) {
      best = world.state.score;
      newBest = true;
      saveBest(best);
    }
    world.state.newBest = newBest;
    announce(world.state.outcome === 'won'
      ? `Rescued at dawn! Score ${world.state.score}. Best ${best}.`
      : `The island keeps you. Score ${world.state.score}. Best ${best}.`);
  }

  /** Map a one-shot key code to a world action while playing. Returns a sound name or ''. */
  function doKey(code) {
    switch (code) {
      case 'KeyE': return world.eatBerry().result === 'eaten' ? 'pickup' : '';
      case 'KeyC': return world.cookMeal().result === 'cooked' ? 'cook' : '';
      case 'KeyQ': return world.feedEmber().result === 'fed' ? 'feed' : '';
      case 'KeyF': return world.befriendWolf().result === 'befriended' ? 'friend' : '';
      case 'Digit1': return world.tryBuild('campfire').result === 'built' ? 'craft' : '';
      case 'Digit2': return world.tryBuild('shelter').result === 'built' ? 'craft' : '';
      case 'Digit3': return world.tryBuild('bench').result === 'built' ? 'craft' : '';
      case 'Digit4': return world.tryBuild('signal').result === 'built' ? 'craft' : '';
      case 'Digit8': return world.tryBuild('trap').result === 'built' ? 'craft' : '';
      case 'Digit5': return world.tryCraft('hatchet').result === 'crafted' ? 'craft' : '';
      case 'Digit6': return world.tryCraft('cloak').result === 'crafted' ? 'craft' : '';
      case 'Digit7': return world.tryCraft('torch').result === 'crafted' ? 'craft' : '';
      default: return '';
    }
  }

  /** A canvas click (CSS px) -> world coords -> the world's click dispatcher. */
  function doClick(click) {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / FIELD.width, rect.height / FIELD.height);
    const offsetX = (rect.width - FIELD.width * scale) / 2;
    const offsetY = (rect.height - FIELD.height * scale) / 2;
    const logicalX = (click.x - offsetX) / scale;
    const logicalY = (click.y - offsetY) / scale;
    const target = screenToWorld(logicalX, logicalY, world.state.player);
    const { result, events } = world.clickAt(target.x, target.y);
    handleEvents(events);
    if (result === 'gathered' || result === 'hit') audio.play('chop');
    else if (result === 'killed' || result === 'killed-alpha') audio.play('goal');
    else if (result === 'read') audio.play('event');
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
    if (actions & ACTION_MUTE) {
      audio.setMuted(!audio.muted);
      world.state.ui.muted = audio.muted;
      announce(audio.muted ? 'Muted.' : 'Sound on.');
    }
    if (actions & ACTION_MINIMAP) {
      world.state.ui.minimap = !world.state.ui.minimap;
    }
    if (actions & ACTION_CONFIRM && (screen === SCREEN_TITLE || screen === SCREEN_OVER || screen === SCREEN_WIN)) {
      startGame();
      return;
    }
    if (actions & ACTION_PAUSE && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    } else if (actions & (ACTION_PAUSE | ACTION_CONFIRM) && screen === SCREEN_PAUSED) {
      screen = SCREEN_PLAY;
      announce('Playing.');
    }
    if (screen === SCREEN_PLAY) {
      for (const code of input.takePressed()) {
        const sound = doKey(code);
        if (sound) audio.play(sound);
      }
      for (const click of input.takeClicks()) doClick(click);
    } else {
      input.takePressed();
      input.takeClicks();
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

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (screen === SCREEN_TITLE || screen === SCREEN_PLAY) {
      while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_PLAY)) {
        step();
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
    }
    renderer.draw(world.state, screen, best);
  }

  // Leaving the tab pauses a running game rather than letting wolves hunt unseen.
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
