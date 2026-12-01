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

/** Tiny WebAudio synth: every sound is an oscillator / noise envelope, no files. */
function createAudio() {
  let ctx = null;
  let muted = false;
  function ensure() {
    if (!ctx) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        ctx = new AC();
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol || 0.12, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }
  function noise(dur, vol, delay) {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const length = Math.max(1, Math.floor(c.sampleRate * dur));
    const buffer = c.createBuffer(1, length, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const src = c.createBufferSource();
    src.buffer = buffer;
    const gain = c.createGain();
    gain.gain.setValueAtTime(vol || 0.15, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(gain).connect(c.destination);
    src.start(t0);
  }
  const sounds = {
    chop() { noise(0.08, 0.2); tone(140, 0.08, 'square', 0.08, 70); },
    pickup() { tone(660, 0.09, 'sine', 0.12, 990); },
    goal() { tone(523, 0.12, 'sine', 0.12); tone(784, 0.18, 'sine', 0.12, 0, 0.1); },
    event() { tone(392, 0.12, 'sine', 0.1); tone(523, 0.12, 'sine', 0.1, 0, 0.09); tone(659, 0.2, 'sine', 0.1, 0, 0.18); },
    bite() { tone(110, 0.25, 'sawtooth', 0.16, 55); noise(0.15, 0.18); },
    growl() { tone(70, 0.5, 'sawtooth', 0.1, 50); },
    craft() { tone(880, 0.08, 'triangle', 0.12); tone(1174, 0.14, 'triangle', 0.1, 0, 0.07); },
    feed() { tone(330, 0.15, 'sine', 0.12, 660); },
    cook() { tone(440, 0.1, 'sine', 0.1, 587); noise(0.06, 0.08, 0.05); },
    friend() { tone(587, 0.12, 'sine', 0.1); tone(880, 0.2, 'sine', 0.1, 0, 0.1); },
    dawn() { tone(261, 0.5, 'sine', 0.1); tone(329, 0.5, 'sine', 0.1, 0, 0.12); tone(392, 0.7, 'sine', 0.1, 0, 0.24); },
    win() { tone(523, 0.3, 'sine', 0.12); tone(659, 0.3, 'sine', 0.12, 0, 0.15); tone(784, 0.6, 'sine', 0.12, 0, 0.3); },
    lose() { tone(392, 0.3, 'sine', 0.1, 311); tone(311, 0.5, 'sine', 0.1, 233, 0.25); },
  };
  return {
    play(name) {
      if (muted || !sounds[name]) return;
      try { sounds[name](); } catch { /* audio is best-effort */ }
    },
    setMuted(value) { muted = value; },
    get muted() { return muted; },
  };
}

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
