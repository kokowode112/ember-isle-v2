// Keyboard and pointer input. Held keys give a movement vector; one-shot
// presses (start / pause / actions) are queued and taken once by the loop, so
// a press between two frames is never lost or counted twice. Clicks are
// queued in canvas CSS pixels; main.js converts them to world coordinates.
// ISO PROJECTION (shared contract with render.js — use these exact formulas):
//   screenX = wx - wy, screenY = (wx + wy) / 2, camera centred on the keeper
//   at logical (640, 400). The renderer smooths its camera, so these helpers
//   use a player-centred camera: clicks land within ~a tile while moving,
//   exact at rest. Inverse: wx = (sx + 2*sy) / 2, wy = (2*sy - sx) / 2.
import { FIELD } from './config.js';

export const ACTION_CONFIRM = 1; // Space / Enter / menu click
export const ACTION_PAUSE = 2; // P / Escape
export const ACTION_MUTE = 4; // N
export const ACTION_MINIMAP = 8; // M — large-map overlay toggle (Batch 6)
export const ACTION_BUILD = 16; // Tab — build panel toggle

const MOVE_KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};
const SPRINT_KEYS = new Set(['ShiftLeft', 'ShiftRight']);
const CONFIRM_KEYS = new Set(['Space', 'Enter']);
const PAUSE_KEYS = new Set(['KeyP', 'Escape']);
const MUTE_KEYS = new Set(['KeyN']);
const MINIMAP_KEYS = new Set(['KeyM']);
const BUILD_KEYS = new Set(['Tab']);

/** World ground coords -> logical view coords (1280x720), camera centred on the keeper. */
export function worldToScreen(wx, wy, player) {
  const px = player.x - player.y;
  const py = (player.x + player.y) / 2;
  return { x: (wx - wy) - px + FIELD.width / 2, y: (wx + wy) / 2 - py + 400 };
}

/** Logical view coords (1280x720) -> world ground coords, camera centred on the keeper. */
export function screenToWorld(sx, sy, player) {
  const px = player.x - player.y;
  const py = (player.x + player.y) / 2;
  const ix = sx - FIELD.width / 2 + px;
  const iy = sy - 400 + py;
  return { x: (ix + 2 * iy) / 2, y: (2 * iy - ix) / 2 };
}

export function createInput(canvas) {
  const held = new Set();
  let sprint = false;
  let actions = 0;
  let pressed = [];
  let clicks = [];
  let mouse = { x: -1, y: -1 }; // last pointer pos, canvas CSS px

  window.addEventListener('keydown', (event) => {
    if (MOVE_KEYS[event.code]) {
      held.add(event.code);
      event.preventDefault();
    } else if (SPRINT_KEYS.has(event.code)) {
      sprint = true;
    } else if (CONFIRM_KEYS.has(event.code)) {
      if (!event.repeat) actions |= ACTION_CONFIRM;
      event.preventDefault();
    } else if (PAUSE_KEYS.has(event.code)) {
      if (!event.repeat) actions |= ACTION_PAUSE;
      event.preventDefault();
    } else if (MUTE_KEYS.has(event.code)) {
      if (!event.repeat) actions |= ACTION_MUTE;
    } else if (MINIMAP_KEYS.has(event.code)) {
      if (!event.repeat) actions |= ACTION_MINIMAP;
    } else if (BUILD_KEYS.has(event.code)) {
      if (!event.repeat) actions |= ACTION_BUILD;
      event.preventDefault(); // Tab would move keyboard focus away from the game
    } else if (!event.repeat) {
      // Action keys (E, C, Q, F, digits): queued as codes for main.js.
      pressed.push(event.code);
    }
  });
  window.addEventListener('keyup', (event) => {
    if (MOVE_KEYS[event.code]) held.delete(event.code);
    else if (SPRINT_KEYS.has(event.code)) sprint = false;
  });
  // A key released while hidden never sends keyup: let go on blur.
  window.addEventListener('blur', () => {
    held.clear();
    sprint = false;
  });
  canvas.addEventListener('pointerdown', (event) => {
    const rect = canvas.getBoundingClientRect();
    clicks.push({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  });
  canvas.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    mouse = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  });

  return {
    /** Normalised movement vector { x, y, sprint } from WASD / arrows + Shift. */
    moveVector() {
      let x = 0;
      let y = 0;
      for (const code of held) {
        const dir = MOVE_KEYS[code];
        if (dir) { x += dir[0]; y += dir[1]; }
      }
      if (x === 0 && y === 0) return { x: 0, y: 0, sprint: false };
      const len = Math.sqrt(x * x + y * y);
      return { x: x / len, y: y / len, sprint };
    },
    /** The one-shot ACTION_* flags since the last call. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
    /** Action key codes pressed since the last call (e.g. 'KeyE', 'Digit1'). */
    takePressed() {
      const taken = pressed;
      pressed = [];
      return taken;
    },
    /** Clicks since the last call, in canvas CSS pixels. */
    takeClicks() {
      const taken = clicks;
      clicks = [];
      return taken;
    },
    /** Last pointer position, in canvas CSS pixels (-1, -1) before any move. */
    mouse() {
      return mouse;
    },
  };
}
