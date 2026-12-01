// Ember Isle v2 — 2.5D isometric renderer. Drawing only: the world's state
// and the current screen in, pixels out. No rules live here, no network, no
// image files. Every sprite is hand-built pixel art in code — chunky 2-3 px
// detail, dark outlines, two-tone shading, Terraria-style: textured diamond
// tiles with visible pixel clusters, layered canopy trees, faceted boulders,
// glowing Ember light with flicker and falloff, violet ground shadows, warm
// fire glow, chunky pixel HUD and title screens.
//
// ISO PROJECTION (shared contract with input.js — these exact formulas):
//   screenX = wx - wy,  screenY = (wx + wy) / 2, with the camera centred on
//   the keeper at logical (640, 400). Inverse: wx = (sx + 2*sy) / 2,
//   wy = (2*sy - sx) / 2 (after removing the camera offset). One 32-unit
//   ground tile draws as a 64x32 diamond. The renderer's camera smooths
//   toward the keeper (lerp, snap on big jumps); input.js uses a
//   player-centred camera, so clicks are exact at rest and within ~a tile
//   while moving.
//
// ---------------------------------------------------------------------------
// STATE CONTRACT (mirrors the contract at the top of world.js — do not rename).
//
//   state.seed            run seed (tile decor, stars)
//   state.elapsed         seconds of play time
//   state.day             day number, 1-based
//   state.timeOfDay       seconds within the day, 0..180 (DAY_LENGTH)
//   state.phase           'day' | 'dusk' | 'night' | 'dawn'
//   state.phaseT          seconds spent in the current phase
//   state.zone            'Meadow' | 'Wildwood' | 'Deep Isle' (keeper's zone)
//   state.deepWarning     true in the Deep Isle without an Ember Torch
//   state.player          { x, y, facing (1 | -1), moving, sprinting,
//                         attackT, gatherT, invulnT }
//   state.meters          { health, hunger, stamina, sanity, ember } 0..100
//   state.inventory       { wood, stone, berries, fibre, pelt }
//   state.tools           { hatchet, cloak, torch }
//   state.nodes           [{ kind: 'tree'|'rock'|'bush', x, y, alive, regrowT }]
//   state.stones          [{ index, x, y, text, read }] — 5 memory stones
//   state.structures      [{ kind: 'campfire'|'shelter'|'bench'|'signal'|
//                         'trap', x, y, lit }]
//   state.wolves          [{ id, kind: 'wolf'|'alpha', x, y, hp, maxHp,
//                         mode: 'stare'|'chase'|'wander'|'flee'|'tamed',
//                         stareT, wave, tamed, biteT, attackT, wanderX, wanderY }]
//   state.particles       [] (reserved for render-side effects — the renderer
//                         runs its own ambient particle pool: smoke, embers,
//                         leaves, dust)
//   state.floaters        [{ x, y, text, t }] — t counts DOWN from 1
//   state.goals           [{ id, label, done }]  (checklist, +10 each)
//   state.starter         [{ id, label, done }]  (3-step starter quest)
//   state.banner          { text, t } | null — t counts DOWN from ~4
//   state.toasts          [{ text, kind, t }] — newest first, t counts DOWN
//                         kind: 'info' | 'goal' | 'event' | 'warn'
//   state.dawnSummary     { night, friends, stonesRead, score, nextGoal } | null
//   state.score, state.nightsSurvived, state.friends, state.stonesRead,
//   state.eventsSeen, state.woodGathered
//   state.shakeT          seconds of screen shake left (decays in world)
//   state.lightRadius     Ember light radius in world units
//   state.sanityFray      true while sanity < 20 (purple vignette)
//   state.outcome         null | 'won' | 'lost'
//   state.outcomeReason   'rescued' | 'slain' | 'starved' | ''
//   state.runStory, state.newBest
//   state.ui              { minimap: true, muted: false }
//   Island geometry (world coords 0..2400, centre 1200,1200): the renderer
//   defaults to centre 1200,1200, edge 1150, Meadow < 520, Wildwood < 950;
//   a state.island { cx, cy, radius, meadowR, wildwoodR } overrides it.
//   Every read below is defensive: a partial state still draws.
// ---------------------------------------------------------------------------

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';
export const SCREEN_WIN = 'win';

export const VIEW = { width: 1280, height: 720 };
export const TILE = 32;
export const DAY_LENGTH = 180;

// Endesga-32 zone palettes, locked ramps: [light, base, dark, deep].
export const ZONE = {
  meadow: { light: '#79d95f', base: '#63c74d', dark: '#4da63a', deep: '#3f8f31', edge: '#357a28' },
  wildwood: { light: '#4c9a55', base: '#3e8948', dark: '#2f6e39', deep: '#265c2e', edge: '#1e4d24' },
  deep: { light: '#215055', base: '#193c3e', dark: '#122b2d', deep: '#0e2224', edge: '#0a1a1c' },
};
export const SEA = { deep: '#12283f', base: '#1b3a5c', light: '#24507a', foam: '#9fc4e0', sand: '#d8c58f' };
export const SHADOW = 'rgba(88, 52, 140, 0.38)'; // violet ground shadow

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const PIXEL_FONT = '"Courier New", ui-monospace, monospace';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** Deterministic 0..1 hash of integer tile coords + seed; tile decor uses it. */
function hash2(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 974634211)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function num(v, d) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
function arr(v) {
  return Array.isArray(v) ? v : EMPTY_ARR;
}
const EMPTY_ARR = [];
const EMPTY_OBJ = {};

export function isoProject(x, y) {
  return { x: x - y, y: (x + y) * 0.5 };
}
export function isoUnproject(sx, sy) {
  return { x: (sx + sy * 2) / 2, y: (sy * 2 - sx) / 2 };
}

/** Island geometry in world units; defaults match config.js exactly. */
function islandOf(state) {
  const isl = state && typeof state.island === 'object' && state.island !== null ? state.island : EMPTY_OBJ;
  return {
    cx: num(isl.cx, 1200),
    cy: num(isl.cy, 1200),
    radius: num(isl.radius, 1150),
    meadowR: num(isl.meadowR, 520),
    wildwoodR: num(isl.wildwoodR, 950),
  };
}

export function zoneAt(x, y, island) {
  const dx = x - island.cx;
  const dy = y - island.cy;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < island.meadowR) return 'meadow';
  if (d < island.wildwoodR) return 'wildwood';
  return 'deep';
}

function meterOf(state, name, fallback) {
  if (state && typeof state.meters === 'object' && state.meters !== null) {
    const v = num(state.meters[name], NaN);
    if (!Number.isNaN(v)) return v;
  }
  return num(state ? state[name] : undefined, fallback);
}

function invOf(state) {
  const inv = state && typeof state.inventory === 'object' && state.inventory !== null
    ? state.inventory
    : state && typeof state.inv === 'object' && state.inv !== null
      ? state.inv
      : EMPTY_OBJ;
  return {
    wood: num(inv.wood, 0),
    stone: num(inv.stone, 0),
    berries: num(inv.berries, 0),
    fibre: num(inv.fibre, 0),
    pelt: num(inv.pelt, 0),
  };
}

/** 'meadow' | 'wildwood' | 'deep' from the world zone name or the position. */
function zoneKeyOf(state, island) {
  if (state && typeof state.zone === 'string') {
    const z = state.zone.toLowerCase();
    if (z.indexOf('meadow') >= 0) return 'meadow';
    if (z.indexOf('wildwood') >= 0) return 'wildwood';
    if (z.indexOf('deep') >= 0) return 'deep';
  }
  const player = state && typeof state.player === 'object' && state.player !== null ? state.player : EMPTY_OBJ;
  return zoneAt(num(player.x, island.cx), num(player.y, island.cy), island);
}

/** The 3-step starter quest: state.starter in the world, state.quest as fallback. */
function questOf(state) {
  if (state && Array.isArray(state.starter)) return state.starter;
  return arr(state ? state.quest : undefined);
}

function uiOf(state) {
  const ui = state && typeof state.ui === 'object' && state.ui !== null ? state.ui : EMPTY_OBJ;
  return {
    minimap: ui.minimap !== undefined ? ui.minimap !== false : (state ? state.showMinimap !== false : true),
    muted: ui.muted === true || (state ? state.muted === true : false),
  };
}

/** Player facing as ground-plane radians: the world stores 1 | -1. */
function facingRadians(player) {
  const f = num(player ? player.facing : undefined, 0);
  if (f === 1 || f === -1) return f > 0 ? 0 : Math.PI;
  return f;
}

/** Chop / attack animation 0..1: world counts attackT / gatherT down from 0.45. */
function chopAnimOf(player) {
  const direct = num(player ? player.chopAnim : undefined, NaN);
  if (!Number.isNaN(direct)) return clamp01(direct);
  const attack = num(player ? player.attackT : undefined, 0);
  const gather = num(player ? player.gatherT : undefined, 0);
  return clamp01(Math.max(attack, gather) / 0.45);
}

/** Darkness 0..1: the world's phase is authoritative; timeOfDay is the fallback. */
function darknessOf(state) {
  const override = num(state ? state.darkness : undefined, NaN);
  if (!Number.isNaN(override)) return clamp01(override);
  const phase = state && typeof state.phase === 'string' ? state.phase : null;
  if (phase) {
    const phaseT = num(state.phaseT, 0);
    if (phase === 'day') return 0.06;
    if (phase === 'dusk') return lerp(0.06, 0.8, clamp01(phaseT / 15));
    if (phase === 'night') return 0.8;
    if (phase === 'dawn') return lerp(0.8, 0.06, clamp01(phaseT / 15));
    return 0.06;
  }
  const tod = num(state ? state.timeOfDay : undefined, 0.25);
  if (tod > 1) {
    // Seconds within the 180 s day: day 0-100, dusk 100-115, night 115-165, dawn 165-180.
    if (tod < 100) return 0.06;
    if (tod < 115) return lerp(0.06, 0.8, (tod - 100) / 15);
    if (tod < 165) return 0.8;
    return lerp(0.8, 0.06, (tod - 165) / 15);
  }
  // 0..1 fraction fallback: 0 dawn, 0.25 noon, 0.5 dusk, 0.75 midnight.
  const c = Math.cos((tod - 0.25) * Math.PI * 2);
  return 1 - clamp01((c + 0.55) / 1.55);
}

/** Phase name for the HUD: 'Daytime' | 'Dusk' | 'Night' | 'Dawn'. */
function phaseNameOf(state) {
  const phase = state && typeof state.phase === 'string' ? state.phase : null;
  if (phase === 'dusk') return 'Dusk';
  if (phase === 'night') return 'Night';
  if (phase === 'dawn') return 'Dawn';
  if (phase === 'day') return 'Daytime';
  const tod = num(state ? state.timeOfDay : undefined, 0.25);
  const frac = tod > 1 ? tod / DAY_LENGTH : tod;
  if (frac > 0.55 && frac < 0.64) return 'Dusk';
  if (frac >= 0.64 && frac < 0.92) return 'Night';
  if (frac >= 0.92) return 'Dawn';
  return 'Daytime';
}

/** timeOfDay as a 0..1 day fraction, whatever shape the state stores it in. */
function dayFractionOf(state) {
  const tod = num(state ? state.timeOfDay : undefined, 0.25);
  return tod > 1 ? clamp01(tod / DAY_LENGTH) : clamp01(tod);
}

export function createRenderer(canvas) {
  const context = canvas.getContext('2d', { alpha: false });
  const view = { scale: 1, x: 0, y: 0 };
  const light = document.createElement('canvas');
  light.width = 640;
  light.height = 360;
  const lightCtx = light.getContext('2d');
  const cam = { x: 0, y: 0, snapped: false };
  let clock = 0;
  let lastNow = 0;
  const fonts = new Map();
  const drawList = [];
  // Renderer-side state: explored fog cells, wolf hp flash, keeper hit flash.
  const exploredMine = new Set();
  let exploredSeed = -1;
  const wolfFlash = new Map();
  let lastInvuln = 0;
  let keeperFlash = 0;
  // Ambient particle pool (smoke, embers, leaves, dust): fixed objects, reused.
  const ambient = [];
  for (let i = 0; i < 48; i += 1) {
    ambient.push({ active: false, kind: 'smoke', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 2 });
  }
  let ambientTimer = 0;

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(window.innerWidth * ratio));
    const height = Math.max(1, Math.round(window.innerHeight * ratio));
    canvas.width = width;
    canvas.height = height;
    view.scale = Math.min(width / VIEW.width, height / VIEW.height);
    view.x = (width - VIEW.width * view.scale) / 2;
    view.y = (height - VIEW.height * view.scale) / 2;
  }

  function font(size, pixel) {
    const key = size + (pixel ? 'p' : '');
    if (!fonts.has(key)) fonts.set(key, `bold ${size}px ${pixel ? PIXEL_FONT : FONT}`);
    return fonts.get(key);
  }

  function text(value, x, y, size, color, align, pixel) {
    context.font = font(size, pixel);
    context.fillStyle = color;
    context.textAlign = align || 'left';
    context.textBaseline = 'alphabetic';
    context.fillText(String(value), x, y);
  }

  function textOutlined(value, x, y, size, color, align, pixel) {
    context.font = font(size, pixel);
    context.textAlign = align || 'left';
    context.textBaseline = 'alphabetic';
    context.lineWidth = Math.max(2, size / 7);
    context.strokeStyle = '#0c0f18';
    context.lineJoin = 'round';
    context.strokeText(String(value), x, y);
    context.fillStyle = color;
    context.fillText(String(value), x, y);
  }

  /** Chunky dark panel: hard shadow, rivet top edge, thin light border. */
  function panel(x, y, w, h, fill) {
    context.fillStyle = '#0c0f18';
    context.fillRect(x + 3, y + 4, w, h);
    context.fillStyle = fill || 'rgba(22, 27, 42, 0.94)';
    context.fillRect(x, y, w, h);
    context.fillStyle = '#3a4560';
    context.fillRect(x, y, w, 3);
    context.fillStyle = '#c8a24a';
    for (let rx = x + 8; rx < x + w - 4; rx += 18) {
      context.fillRect(rx, y + 1, 3, 3);
    }
    context.strokeStyle = '#57648a';
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  /** Orange-brown starter-quest panel (v1 style). */
  function questPanel(x, y, w, h) {
    context.fillStyle = '#0c0f18';
    context.fillRect(x + 3, y + 4, w, h);
    context.fillStyle = 'rgba(146, 90, 32, 0.94)';
    context.fillRect(x, y, w, h);
    context.fillStyle = '#e8a34c';
    context.fillRect(x, y, w, 3);
    context.strokeStyle = '#5a3a12';
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  function diamondPath(cx, cy, hw, hh) {
    context.beginPath();
    context.moveTo(cx, cy - hh);
    context.lineTo(cx + hw, cy);
    context.lineTo(cx, cy + hh);
    context.lineTo(cx - hw, cy);
    context.closePath();
  }

  /** Camera focus in iso space; snaps on a big jump (spawn / shot staging). */
  function updateCamera(player) {
    const px = num(player.x, 1200);
    const py = num(player.y, 1200);
    const tx = px - py;
    const ty = (px + py) * 0.5;
    const dx = tx - cam.x;
    const dy = ty - cam.y;
    if (!cam.snapped || dx * dx + dy * dy > 400 * 400) {
      cam.x = tx;
      cam.y = ty;
      cam.snapped = true;
    } else {
      cam.x += dx * 0.18;
      cam.y += dy * 0.18;
    }
  }

  function worldToScreen(x, y) {
    return {
      x: VIEW.width / 2 + (x - y - cam.x),
      y: 400 + ((x + y) * 0.5 - cam.y),
    };
  }

  // -- Ground: dense Terraria checker tiles ------------------------------------
  function drawGround(state, island, seed, dark) {
    // Sea fills the whole view; the island diamond sits in it.
    const seaGrad = context.createLinearGradient(0, 0, 0, VIEW.height);
    seaGrad.addColorStop(0, dark > 0.5 ? '#0d1f33' : SEA.base);
    seaGrad.addColorStop(1, dark > 0.5 ? '#0a1826' : SEA.deep);
    context.fillStyle = seaGrad;
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    // Slow sea shimmer: pale dashes drifting with the clock.
    context.fillStyle = dark > 0.5 ? 'rgba(120, 170, 220, 0.05)' : 'rgba(190, 225, 255, 0.08)';
    for (let i = 0; i < 12; i += 1) {
      const wy = ((i * 97 + clock * 12) % 760) - 20;
      const wx = (i * 173 + clock * 7) % 1280;
      context.fillRect(wx, wy, 70, 3);
      context.fillRect(wx + 40, wy + 8, 40, 2);
    }

    // Visible world bounds from the four screen corners (exact, via inverse iso).
    const corners = [
      isoUnproject(-VIEW.width / 2 + cam.x, -VIEW.height / 2 + cam.y),
      isoUnproject(VIEW.width / 2 + cam.x, -VIEW.height / 2 + cam.y),
      isoUnproject(-VIEW.width / 2 + cam.x, VIEW.height / 2 + cam.y),
      isoUnproject(VIEW.width / 2 + cam.x, VIEW.height / 2 + cam.y),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      minX = Math.min(minX, c.x);
      maxX = Math.max(maxX, c.x);
      minY = Math.min(minY, c.y);
      maxY = Math.max(maxY, c.y);
    }
    const minTx = Math.floor(minX / TILE) - 1;
    const maxTx = Math.ceil(maxX / TILE) + 1;
    const minTy = Math.floor(minY / TILE) - 1;
    const maxTy = Math.ceil(maxY / TILE) + 1;
    for (let ty = minTy; ty <= maxTy; ty += 1) {
      for (let tx = minTx; tx <= maxTx; tx += 1) {
        const wx = tx * TILE;
        const wy = ty * TILE;
        const cx = wx + TILE / 2;
        const cy = wy + TILE / 2;
        const dx = cx - island.cx;
        const dy = cy - island.cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > island.radius + TILE) continue;
        const s = worldToScreen(cx, cy);
        if (s.x < -40 || s.x > VIEW.width + 40 || s.y < -40 || s.y > VIEW.height + 40) continue;
        const zone = zoneAt(cx, cy, island);
        const pal = ZONE[zone];
        const checker = (tx + ty) % 2 === 0;
        const v = hash2(tx, ty, seed);
        const shore = dist > island.radius - TILE * 0.9;
        // Strong checker: alternating light/base tones, hash picks the dark tone.
        let base;
        if (shore) base = SEA.sand;
        else if (v > 0.88) base = pal.dark;
        else base = checker ? pal.light : pal.base;
        diamondPath(s.x, s.y, TILE, TILE / 2);
        context.fillStyle = base;
        context.fill();
        // Darker tile edge on the dark checker half: reads as a tile grid.
        if (!shore && !checker) {
          context.strokeStyle = pal.edge;
          context.lineWidth = 1;
          context.globalAlpha = 0.35;
          context.stroke();
          context.globalAlpha = 1;
        }
        drawTileDecor(s.x, s.y, tx, ty, zone, seed, shore);
      }
    }
    // Foam lapping the shore: pale dashes just outside the sand rim.
    context.fillStyle = 'rgba(220, 235, 245, 0.35)';
    const foamPhase = Math.floor(clock * 2);
    for (let i = 0; i < 10; i += 1) {
      const a = hash2(i, foamPhase, seed) * Math.PI * 2;
      const r = island.radius + 6 + hash2(i, foamPhase + 3, seed) * 18;
      const wx = island.cx + Math.cos(a) * r;
      const wy = island.cy + Math.sin(a) * r;
      const s = worldToScreen(wx, wy);
      if (s.x < 0 || s.x > VIEW.width || s.y < 0 || s.y > VIEW.height) continue;
      context.fillRect(s.x - 6, s.y - 1, 12, 2);
    }
  }

  /** Per-tile pixel detail: speckles, grass blades, flowers, pebbles, mushrooms. */
  function drawTileDecor(sx, sy, tx, ty, zone, seed, shore) {
    if (shore) {
      // Sand: a couple of pale speckles and a shell fleck.
      const d = hash2(tx * 5 + 1, ty * 7 + 1, seed);
      context.fillStyle = '#b8a06a';
      context.fillRect(sx - 10 + d * 20, sy - 4, 2, 2);
      context.fillRect(sx + 4 - d * 8, sy + 4, 2, 2);
      if (d > 0.7) {
        context.fillStyle = '#f2f0e4';
        context.fillRect(sx - 4 + d * 8, sy - 6, 3, 2);
      }
      return;
    }
    const d1 = hash2(tx * 3 + 1, ty * 5 + 2, seed);
    const d2 = hash2(tx * 7 + 4, ty * 3 + 9, seed);
    const d3 = hash2(tx * 11 + 7, ty * 13 + 5, seed);
    const d4 = hash2(tx * 17 + 3, ty * 19 + 11, seed);
    // 2-3 speckles on nearly every tile: the pixel-cluster texture.
    if (zone === 'meadow') {
      context.fillStyle = '#8be06e';
      context.fillRect(sx - 14 + d1 * 28, sy - 6 + d2 * 12, 2, 2);
      context.fillStyle = '#a5ec85';
      context.fillRect(sx - 4 + d3 * 12, sy - 2 + d4 * 6, 2, 2);
      context.fillStyle = '#4da63a';
      context.fillRect(sx + 6 - d2 * 12, sy + 2, 2, 2);
    } else if (zone === 'wildwood') {
      context.fillStyle = '#5fae63';
      context.fillRect(sx - 14 + d1 * 28, sy - 6 + d2 * 12, 2, 2);
      context.fillStyle = '#2f6e39';
      context.fillRect(sx + 2 - d3 * 10, sy + 2, 2, 2);
      context.fillStyle = '#79bd6e';
      context.fillRect(sx - 4 + d4 * 12, sy - 2, 2, 2);
    } else {
      context.fillStyle = '#2a6a70';
      context.fillRect(sx - 14 + d1 * 28, sy - 6 + d2 * 12, 2, 2);
      context.fillStyle = '#0e2224';
      context.fillRect(sx + 2 - d3 * 10, sy + 2, 2, 2);
      context.fillStyle = '#3e7a80';
      context.fillRect(sx - 4 + d4 * 12, sy - 2, 2, 2);
    }
    // Grass blades (1 px) on most grassy tiles.
    if (zone !== 'deep' && d1 > 0.3) {
      context.fillStyle = zone === 'meadow' ? '#3f8f31' : '#265c2e';
      context.fillRect(sx - 12 + d2 * 24, sy - 8, 1, 4);
      context.fillRect(sx - 8 + d2 * 24, sy - 10, 1, 3);
      if (d3 > 0.5) context.fillRect(sx + 4 + d4 * 12, sy - 8, 1, 3);
    }
    if (zone === 'deep' && d1 > 0.45) {
      // Dark teal reeds.
      context.fillStyle = '#0a1a1c';
      context.fillRect(sx - 12 + d2 * 24, sy - 8, 1, 4);
      context.fillRect(sx - 6 + d3 * 16, sy - 10, 1, 3);
    }
    // Flowers (meadow), ferns (wildwood), crystals (deep).
    if (zone === 'meadow' && d2 < 0.14) {
      context.fillStyle = d2 < 0.05 ? '#f2e3a0' : d2 < 0.09 ? '#e88bb0' : '#f2f0e4';
      context.fillRect(sx - 10 + d1 * 20, sy - 8 + d3 * 12, 3, 3);
      context.fillStyle = '#3f8f31';
      context.fillRect(sx - 8 + d1 * 20, sy - 2 + d3 * 12, 1, 3);
    } else if (zone === 'wildwood' && d2 < 0.14) {
      // Orange mushroom.
      const mx = sx - 10 + d1 * 20;
      const my = sy - 6 + d3 * 12;
      context.fillStyle = '#f2f0e4';
      context.fillRect(mx, my + 2, 2, 3);
      context.fillStyle = '#e8862e';
      context.fillRect(mx - 2, my, 6, 3);
      context.fillStyle = '#f2c94c';
      context.fillRect(mx - 1, my + 1, 2, 1);
    } else if (zone === 'deep' && d2 < 0.14) {
      if (d3 < 0.5) {
        // Glowing mushroom.
        const mx = sx - 10 + d1 * 20;
        const my = sy - 6 + d3 * 12;
        context.fillStyle = '#cfe8d8';
        context.fillRect(mx, my + 2, 2, 3);
        context.fillStyle = '#7ef0d4';
        context.fillRect(mx - 2, my, 6, 3);
      } else {
        // Purple crystal shard.
        const mx = sx - 8 + d1 * 16;
        const my = sy - 4 + d3 * 10;
        context.fillStyle = '#68386c';
        context.beginPath();
        context.moveTo(mx, my + 3);
        context.lineTo(mx + 2, my - 4);
        context.lineTo(mx + 4, my + 3);
        context.closePath();
        context.fill();
        context.fillStyle = '#b678e0';
        context.fillRect(mx + 1, my - 3, 2, 3);
      }
    }
    // Pebble.
    if (d4 > 0.86) {
      context.fillStyle = 'rgba(20, 20, 30, 0.4)';
      context.fillRect(sx - 4 + d1 * 8, sy + 2, 3, 2);
      context.fillStyle = 'rgba(255, 255, 255, 0.18)';
      context.fillRect(sx - 4 + d1 * 8, sy + 2, 2, 1);
    }
    // Deep plum shrub fleck.
    if (zone === 'deep' && d4 > 0.78 && d4 <= 0.86) {
      context.fillStyle = '#3e2731';
      context.fillRect(sx - 10 + d1 * 20, sy - 4, 4, 3);
      context.fillStyle = '#68386c';
      context.fillRect(sx - 8 + d1 * 20, sy - 6, 2, 2);
    }
  }

  // -- Sprites: chunky pixel art, dark outlines, two-tone shading -------------
  function groundShadow(sx, sy, w) {
    context.fillStyle = SHADOW;
    context.beginPath();
    context.ellipse(sx, sy + 2, w, w * 0.32, 0, 0, Math.PI * 2);
    context.fill();
  }

  /** Dark outline blob behind a canopy cluster, so the silhouette reads. */
  function canopyOutline(cx, baseY, blobs, color) {
    context.fillStyle = color;
    for (const b of blobs) {
      context.beginPath();
      context.arc(cx + b[0], baseY + b[1], b[2] + 2, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawTree(sx, sy, variant, zone, seed) {
    groundShadow(sx, sy, 22);
    const sway = Math.sin(clock * 0.9 + sx * 0.05) * 1.5;
    const cx = sx + sway;
    const greens = zone === 'deep'
      ? ['#1d5c46', '#2a7a58', '#4db380']
      : zone === 'wildwood'
        ? ['#265c2e', '#3e8948', '#6fbf72']
        : ['#3f8f31', '#4da63a', '#8be06e'];
    const outline = zone === 'deep' ? '#0e2a22' : '#1e4d24';
    // Trunk with bark dashes + root flares (roots overlap the ground shadow).
    context.fillStyle = '#3a2412';
    context.fillRect(sx - 4, sy - 30, 8, 30);
    context.fillStyle = '#5a3a22';
    context.fillRect(sx - 3, sy - 30, 5, 30);
    context.fillStyle = '#7a5230';
    context.fillRect(sx - 3, sy - 30, 2, 30);
    context.fillStyle = '#3a2412';
    context.fillRect(sx - 2, sy - 22, 2, 8);
    context.fillRect(sx + 1, sy - 16, 2, 6);
    // Roots.
    context.fillStyle = '#4a2e18';
    context.beginPath();
    context.moveTo(sx - 4, sy - 2);
    context.lineTo(sx - 11, sy + 2);
    context.lineTo(sx - 7, sy + 2);
    context.lineTo(sx - 2, sy);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(sx + 4, sy - 2);
    context.lineTo(sx + 11, sy + 2);
    context.lineTo(sx + 7, sy + 2);
    context.lineTo(sx + 2, sy);
    context.closePath();
    context.fill();
    if (variant === 1) {
      // Pine: stacked tiers, each overlapping the one below (connected silhouette).
      const tiers = [
        { w: 15, y: -26, h: 16 },
        { w: 20, y: -38, h: 17 },
        { w: 25, y: -50, h: 18 },
      ];
      for (const t of tiers) {
        context.fillStyle = outline;
        context.beginPath();
        context.moveTo(cx, t.y - t.h - 2);
        context.lineTo(cx + t.w + 2, t.y + 8);
        context.lineTo(cx - t.w - 2, t.y + 8);
        context.closePath();
        context.fill();
        context.fillStyle = greens[0];
        context.beginPath();
        context.moveTo(cx, t.y - t.h);
        context.lineTo(cx + t.w, t.y + 8);
        context.lineTo(cx - t.w, t.y + 8);
        context.closePath();
        context.fill();
        context.fillStyle = greens[1];
        context.beginPath();
        context.moveTo(cx, t.y - t.h);
        context.lineTo(cx + t.w - 6, t.y + 6);
        context.lineTo(cx - t.w + 8, t.y + 6);
        context.closePath();
        context.fill();
      }
      context.fillStyle = greens[2];
      context.fillRect(cx - 6, sy - 62, 4, 3);
      context.fillRect(cx + 2, sy - 56, 3, 3);
      return;
    }
    // Round canopy: layered clusters overlapping the trunk top (no gap).
    const blobs = variant === 2
      ? [[-16, -36, 14], [14, -38, 15], [0, -52, 17], [-8, -28, 13], [10, -28, 12], [0, -40, 15]]
      : [[-14, -38, 16], [14, -40, 16], [0, -54, 18], [-4, -30, 14], [8, -30, 13]];
    canopyOutline(cx, sy, blobs, outline);
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      context.fillStyle = greens[i % 2 === 0 ? 0 : 1];
      context.beginPath();
      context.arc(cx + b[0], sy + b[1], b[2], 0, Math.PI * 2);
      context.fill();
    }
    // Light top speckles + shadowed underside dots.
    context.fillStyle = greens[2];
    context.fillRect(cx - 14, sy - 62, 4, 3);
    context.fillRect(cx + 4, sy - 66, 4, 3);
    context.fillRect(cx - 2, sy - 46, 3, 3);
    context.fillRect(cx + 10, sy - 56, 3, 3);
    context.fillStyle = greens[0];
    context.fillRect(cx - 18, sy - 30, 3, 3);
    context.fillRect(cx + 12, sy - 28, 3, 3);
    context.fillRect(cx - 6, sy - 26, 3, 2);
    // A couple of berries / buds on some trees.
    if (hash2(Math.round(sx), Math.round(sy), seed) > 0.6) {
      context.fillStyle = '#d23c4e';
      context.fillRect(cx - 10, sy - 44, 3, 3);
      context.fillRect(cx + 8, sy - 36, 3, 3);
    }
  }

  function drawRock(sx, sy, variant) {
    groundShadow(sx, sy, 17);
    const outline = '#22222e';
    // Faceted boulder: dark outline, three tones, bright facet, cracks.
    context.fillStyle = outline;
    context.beginPath();
    context.moveTo(sx - 17, sy + 1);
    context.lineTo(sx - 13, sy - 17);
    context.lineTo(sx + 2, sy - 24);
    context.lineTo(sx + 16, sy - 13);
    context.lineTo(sx + 15, sy + 1);
    context.closePath();
    context.fill();
    context.fillStyle = '#6e7686';
    context.beginPath();
    context.moveTo(sx - 15, sy);
    context.lineTo(sx - 11, sy - 15);
    context.lineTo(sx + 2, sy - 21);
    context.lineTo(sx + 14, sy - 11);
    context.lineTo(sx + 13, sy);
    context.closePath();
    context.fill();
    context.fillStyle = '#aab2c0';
    context.beginPath();
    context.moveTo(sx - 11, sy - 15);
    context.lineTo(sx + 2, sy - 21);
    context.lineTo(sx + 8, sy - 10);
    context.lineTo(sx - 4, sy - 7);
    context.closePath();
    context.fill();
    context.fillStyle = '#8b93a3';
    context.beginPath();
    context.moveTo(sx - 4, sy - 7);
    context.lineTo(sx + 8, sy - 10);
    context.lineTo(sx + 14, sy - 11);
    context.lineTo(sx + 13, sy);
    context.lineTo(sx - 2, sy);
    context.closePath();
    context.fill();
    context.fillStyle = '#4a5060';
    context.fillRect(sx - 6, sy - 12, 2, 6);
    context.fillRect(sx + 4, sy - 16, 2, 4);
    if (variant === 1) {
      context.fillStyle = '#5a6272';
      context.fillRect(sx - 8, sy - 6, 3, 2);
      context.fillStyle = '#c8d0dc';
      context.fillRect(sx + 6, sy - 8, 2, 2);
    }
  }

  function drawBush(sx, sy, variant) {
    groundShadow(sx, sy, 15);
    const outline = '#12260f';
    const blobs = [[-9, -8, 10], [9, -9, 11], [0, -15, 12], [-3, -7, 9], [6, -7, 8]];
    canopyOutline(sx, sy, blobs, outline);
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      context.fillStyle = i % 2 === 0 ? '#265c2e' : '#3e8948';
      context.beginPath();
      context.arc(sx + b[0], sy + b[1], b[2], 0, Math.PI * 2);
      context.fill();
    }
    context.fillStyle = '#5aa864';
    context.fillRect(sx - 6, sy - 18, 3, 3);
    context.fillRect(sx + 4, sy - 20, 3, 3);
    // Berries with highlight.
    const berries = variant === 1
      ? [[-9, -10], [4, -17], [11, -8]]
      : [[-7, -15], [6, -10], [0, -19], [11, -15]];
    for (const b of berries) {
      context.fillStyle = '#d23c4e';
      context.fillRect(sx + b[0] - 1, sy + b[1] - 1, 4, 4);
      context.fillStyle = '#f28ba0';
      context.fillRect(sx + b[0] - 1, sy + b[1] - 1, 2, 2);
    }
  }

  function drawStone(sx, sy, variant, read, glow) {
    groundShadow(sx, sy, 13);
    const lean = variant === 1 ? -3 : variant === 2 ? 3 : 0;
    const topX = sx + lean;
    const outline = '#14141e';
    // Faced menhir: dark outline, two-tone front face, base stones.
    context.fillStyle = outline;
    context.beginPath();
    context.moveTo(sx - 11, sy + 1);
    context.lineTo(topX - 9, sy - 54);
    context.lineTo(topX + 9, sy - 54);
    context.lineTo(sx + 11, sy + 1);
    context.closePath();
    context.fill();
    context.fillStyle = '#4a5468';
    context.beginPath();
    context.moveTo(sx - 9, sy);
    context.lineTo(topX - 7, sy - 52);
    context.lineTo(topX + 7, sy - 52);
    context.lineTo(sx + 9, sy);
    context.closePath();
    context.fill();
    context.fillStyle = '#6e7a90';
    context.beginPath();
    context.moveTo(sx - 9, sy);
    context.lineTo(topX - 7, sy - 52);
    context.lineTo(topX - 1, sy - 52);
    context.lineTo(sx - 2, sy);
    context.closePath();
    context.fill();
    // Base stones.
    context.fillStyle = '#3a4358';
    context.fillRect(sx - 12, sy - 3, 5, 4);
    context.fillRect(sx + 7, sy - 3, 5, 4);
    // Rune glyphs: glow bright when the Ember is strong enough to read.
    const runeColor = glow ? '#8ff5e0' : read ? '#5ec8b8' : '#2e3748';
    context.fillStyle = runeColor;
    const rx = topX - 2;
    context.fillRect(rx, sy - 46, 4, 4);
    context.fillRect(rx, sy - 38, 4, 8);
    context.fillRect(rx, sy - 26, 4, 4);
    context.fillRect(rx, sy - 18, 4, 8);
    if (glow) {
      context.fillStyle = 'rgba(143, 245, 224, 0.30)';
      context.fillRect(topX - 7, sy - 50, 14, 38);
      context.fillStyle = '#c8fff2';
      context.fillRect(rx + 1, sy - 45, 2, 2);
      context.fillRect(rx + 1, sy - 25, 2, 2);
    }
    if (read) {
      context.fillStyle = '#f2c94c';
      context.fillRect(topX - 1, sy - 58, 2, 4);
      context.fillRect(topX - 3, sy - 56, 6, 2);
    }
  }

  function flameShape(x, y, h, w, flick) {
    const f = 1 + flick * 0.18;
    context.beginPath();
    context.moveTo(x, y);
    context.bezierCurveTo(x - w * f, y - h * 0.4, x - w * 0.6, y - h * 0.8, x + flick * 3, y - h * f);
    context.bezierCurveTo(x + w * 0.6, y - h * 0.8, x + w * f, y - h * 0.4, x, y);
    context.closePath();
    context.fill();
  }

  function drawCampfire(sx, sy, lit, big) {
    groundShadow(sx, sy, big ? 26 : 17);
    const scale = big ? 1.5 : 1;
    // Stone ring: individual stones with dark outline.
    for (let i = 0; i < 7; i += 1) {
      const a = (i / 7) * Math.PI * 2;
      const px = sx + Math.cos(a) * 14 * scale;
      const py = sy + Math.sin(a) * 5 * scale;
      context.fillStyle = '#22222e';
      context.fillRect(px - 3, py - 3, 7, 6);
      context.fillStyle = '#8b93a3';
      context.fillRect(px - 2, py - 2, 5, 4);
      context.fillStyle = '#aab2c0';
      context.fillRect(px - 2, py - 2, 2, 2);
    }
    // Crossed logs with end rings.
    context.save();
    context.translate(sx, sy - 4 * scale);
    context.rotate(0.5);
    context.fillStyle = '#3a2412';
    context.fillRect(-12 * scale - 1, -3, 24 * scale + 2, 6);
    context.fillStyle = '#5a3a22';
    context.fillRect(-12 * scale, -2, 24 * scale, 4);
    context.fillStyle = '#c8a24a';
    context.fillRect(10 * scale, -2, 2, 4);
    context.rotate(-1.0);
    context.fillStyle = '#3a2412';
    context.fillRect(-12 * scale - 1, -3, 24 * scale + 2, 6);
    context.fillStyle = '#7a5230';
    context.fillRect(-12 * scale, -2, 24 * scale, 4);
    context.fillStyle = '#c8a24a';
    context.fillRect(10 * scale, -2, 2, 4);
    context.restore();
    if (!lit) {
      // Unlit: a few cold embers.
      context.fillStyle = '#4a4a52';
      context.fillRect(sx - 3, sy - 6 * scale, 6, 3);
      return;
    }
    const flick = Math.sin(clock * 9 + sx * 0.3) * 0.5 + Math.sin(clock * 23 + sy) * 0.5;
    const flick2 = Math.sin(clock * 13 + sx * 0.7) * 0.5 + Math.sin(clock * 29 + sy * 0.5) * 0.5;
    context.fillStyle = '#e8862e';
    flameShape(sx, sy - 4 * scale, 28 * scale, 12 * scale, flick);
    context.fillStyle = '#f2c94c';
    flameShape(sx, sy - 4 * scale, 18 * scale, 8 * scale, flick2);
    context.fillStyle = '#fdf3c8';
    flameShape(sx, sy - 4 * scale, 10 * scale, 4 * scale, flick * 0.5);
    // Ember dots at the base.
    context.fillStyle = '#ff9a3d';
    context.fillRect(sx - 6 * scale, sy - 6 * scale, 2, 2);
    context.fillRect(sx + 4 * scale, sy - 5 * scale, 2, 2);
  }

  function drawShelter(sx, sy) {
    groundShadow(sx, sy, 21);
    // Lean-to: plank triangle with plank lines, leaf roof, dark entrance.
    context.fillStyle = '#14141e';
    context.beginPath();
    context.moveTo(sx - 24, sy + 1);
    context.lineTo(sx, sy - 32);
    context.lineTo(sx + 24, sy + 1);
    context.closePath();
    context.fill();
    context.fillStyle = '#7a5230';
    context.beginPath();
    context.moveTo(sx - 22, sy);
    context.lineTo(sx, sy - 30);
    context.lineTo(sx + 22, sy);
    context.closePath();
    context.fill();
    context.fillStyle = '#5a3a22';
    context.beginPath();
    context.moveTo(sx - 16, sy);
    context.lineTo(sx, sy - 24);
    context.lineTo(sx + 16, sy);
    context.closePath();
    context.fill();
    // Plank seams.
    context.fillStyle = '#3a2412';
    context.fillRect(sx - 11, sy - 14, 2, 14);
    context.fillRect(sx + 1, sy - 19, 2, 19);
    context.fillRect(sx + 11, sy - 11, 2, 11);
    // Leaf roof with two-tone leaves.
    context.fillStyle = '#265c2e';
    context.beginPath();
    context.moveTo(sx - 25, sy - 1);
    context.lineTo(sx, sy - 35);
    context.lineTo(sx + 25, sy - 1);
    context.lineTo(sx + 19, sy - 5);
    context.lineTo(sx, sy - 29);
    context.lineTo(sx - 19, sy - 5);
    context.closePath();
    context.fill();
    context.fillStyle = '#3e8948';
    context.fillRect(sx - 12, sy - 20, 4, 3);
    context.fillRect(sx + 2, sy - 26, 4, 3);
    context.fillRect(sx + 8, sy - 14, 3, 3);
    // Dark entrance.
    context.fillStyle = '#14141e';
    context.beginPath();
    context.moveTo(sx - 10, sy);
    context.lineTo(sx, sy - 16);
    context.lineTo(sx + 10, sy);
    context.closePath();
    context.fill();
  }

  function drawBench(sx, sy) {
    groundShadow(sx, sy, 19);
    // Workbench: slab with wood grain, legs, hammer + axe + ember glow.
    context.fillStyle = '#14141e';
    context.fillRect(sx - 21, sy - 16, 42, 10);
    context.fillStyle = '#5a3a22';
    context.fillRect(sx - 17, sy - 8, 4, 10);
    context.fillRect(sx + 13, sy - 8, 4, 10);
    context.fillStyle = '#7a5230';
    context.fillRect(sx - 20, sy - 15, 40, 7);
    context.fillStyle = '#a8763e';
    context.fillRect(sx - 20, sy - 15, 40, 2);
    context.fillStyle = '#5a3a22';
    context.fillRect(sx - 10, sy - 12, 20, 1);
    context.fillRect(sx - 4, sy - 10, 14, 1);
    // Hammer.
    context.fillStyle = '#8b93a3';
    context.fillRect(sx - 12, sy - 23, 7, 4);
    context.fillStyle = '#c8a24a';
    context.fillRect(sx - 10, sy - 19, 2, 5);
    // Axe head.
    context.fillStyle = '#b8c0cc';
    context.beginPath();
    context.moveTo(sx + 6, sy - 23);
    context.lineTo(sx + 14, sy - 18);
    context.lineTo(sx + 9, sy - 14);
    context.lineTo(sx + 4, sy - 19);
    context.closePath();
    context.fill();
    context.fillStyle = '#7a5230';
    context.fillRect(sx + 8, sy - 18, 2, 5);
    // Ember glow on the bench (pulsing).
    const pulse = 0.5 + Math.sin(clock * 3 + sx) * 0.25;
    context.fillStyle = `rgba(242, 140, 40, ${pulse})`;
    context.fillRect(sx - 2, sy - 21, 4, 4);
    context.fillStyle = '#fdf3c8';
    context.fillRect(sx - 1, sy - 20, 2, 2);
  }

  function drawTrap(sx, sy, sprung) {
    groundShadow(sx, sy, 11);
    context.fillStyle = '#14141e';
    context.beginPath();
    context.ellipse(sx, sy, 12, 6, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#3a2412';
    context.beginPath();
    context.ellipse(sx, sy, 10, 5, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = sprung ? '#7a5230' : '#d8c58f';
    for (let i = -1; i <= 1; i += 1) {
      context.beginPath();
      context.moveTo(sx + i * 6 - 3, sy + 2);
      context.lineTo(sx + i * 6, sy - (sprung ? 4 : 12));
      context.lineTo(sx + i * 6 + 3, sy + 2);
      context.closePath();
      context.fill();
    }
    if (!sprung) {
      context.fillStyle = '#f2f0e4';
      context.fillRect(sx - 3, sy - 10, 1, 2);
      context.fillRect(sx + 3, sy - 10, 1, 2);
    }
  }

  function drawKeeper(sx, sy, player, state, flash) {
    const facing = facingRadians(player);
    const flip = Math.cos(facing) < 0 ? -1 : 1;
    const moving = player.moving === true;
    const bob = moving ? Math.abs(Math.sin(clock * 10)) * 2 : Math.sin(clock * 2) * 1;
    const chop = chopAnimOf(player);
    groundShadow(sx, sy, 14);
    const y = sy - bob;
    // Walk frame: feet alternate while moving, planted while idle.
    const stepPhase = moving ? Math.sin(clock * 10) : 0;
    context.save();
    context.translate(sx, y);
    context.scale(flip, 1);
    // Feet (walk frames).
    context.fillStyle = '#14141e';
    const f1 = moving ? stepPhase * 3 : 0;
    const f2 = moving ? -stepPhase * 3 : 0;
    context.fillRect(-6 + f1, -3, 5, 3);
    context.fillRect(1 + f2, -3, 5, 3);
    // Cloak: hooded, dark teal, dark outline, two-tone.
    context.fillStyle = '#12262e';
    context.beginPath();
    context.moveTo(-11, 0);
    context.lineTo(-8, -27);
    context.lineTo(8, -27);
    context.lineTo(11, 0);
    context.closePath();
    context.fill();
    context.fillStyle = '#23404a';
    context.beginPath();
    context.moveTo(-9, 0);
    context.lineTo(-7, -26);
    context.lineTo(7, -26);
    context.lineTo(9, 0);
    context.closePath();
    context.fill();
    context.fillStyle = '#2f5a66';
    context.beginPath();
    context.moveTo(-9, 0);
    context.lineTo(-7, -26);
    context.lineTo(-1, -26);
    context.lineTo(-2, 0);
    context.closePath();
    context.fill();
    // Hem dashes + belt + clasp.
    context.fillStyle = '#12262e';
    context.fillRect(-7, -2, 2, 2);
    context.fillRect(1, -2, 2, 2);
    context.fillStyle = '#c8a24a';
    context.fillRect(-7, -11, 14, 2);
    context.fillRect(-1, -12, 3, 4);
    // Hood + face shadow + glowing eyes.
    context.fillStyle = '#12262e';
    context.beginPath();
    context.arc(0, -31, 9, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#1d3038';
    context.beginPath();
    context.arc(0, -31, 8, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#0c0f18';
    context.beginPath();
    context.arc(2, -31, 5, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#f2e3a0';
    context.fillRect(2, -32, 2, 2);
    context.fillRect(5, -32, 2, 2);
    // Lantern arm: warm glow dot + tiny lantern (swings with the walk).
    const swing = chop > 0 ? -chop * 14 : Math.sin(clock * 2) * 1 + stepPhase * 1.5;
    context.fillStyle = '#7a5230';
    context.fillRect(-13, -21 + swing * 0.3, 6, 3);
    context.fillStyle = '#3a2c14';
    context.fillRect(-17, -19 + swing * 0.3, 5, 8);
    context.fillStyle = '#ffb347';
    context.fillRect(-16, -17 + swing * 0.3, 3, 4);
    context.fillStyle = '#fdf3c8';
    context.fillRect(-16, -17 + swing * 0.3, 1, 2);
    // Hatchet arm when chopping / attacking (attack frame).
    if (chop > 0) {
      context.save();
      context.translate(8, -23);
      context.rotate(-0.6 - chop * 1.2);
      context.fillStyle = '#7a5230';
      context.fillRect(-1, -13, 3, 13);
      context.fillStyle = '#b8c0cc';
      context.fillRect(-6, -17, 10, 5);
      context.fillStyle = '#eef1f5';
      context.fillRect(-6, -17, 10, 2);
      context.restore();
    }
    context.restore();
    // Hit flash wash + invulnerable blink.
    if (flash > 0) {
      context.globalAlpha = flash * 0.6;
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.ellipse(sx, sy - 17, 11, 19, 0, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = 1;
    }
    const invuln = Math.max(num(player.invulnT, 0), num(player.invulnerable, 0));
    if (invuln > 0 && Math.floor(clock * 10) % 2 === 0) {
      context.globalAlpha = 0.35;
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.ellipse(sx, sy - 17, 11, 19, 0, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = 1;
    }
  }

  function drawWolf(sx, sy, wolf, dark, facing, flash) {
    const alpha = wolf.kind === 'alpha' || wolf.alpha === true;
    const tamed = wolf.tamed === true;
    const scale = alpha ? 1.35 : 1;
    const flip = Math.cos(facing) < 0 ? -1 : 1;
    const wstate = wolf.mode || wolf.state || 'wander';
    const moving = wstate === 'chase' || wstate === 'wander';
    const trot = moving ? Math.sin(clock * 12 + sx * 0.1) * 3 : 0;
    groundShadow(sx, sy, alpha ? 21 : 16);
    context.save();
    context.translate(sx, sy);
    context.scale(flip * scale, scale);
    const fur = alpha ? '#2b2530' : tamed ? '#5a5f6e' : '#6e7686';
    const furDark = alpha ? '#17121a' : '#4a5060';
    const furLight = alpha ? '#54455e' : '#9aa2b2';
    const outline = alpha ? '#0e0a10' : '#2c2f38';
    // Tail (raised when chasing).
    context.fillStyle = outline;
    context.beginPath();
    context.moveTo(-14, -16);
    context.lineTo(-26, -24 - trot * 0.5);
    context.lineTo(-20, -10);
    context.closePath();
    context.fill();
    context.fillStyle = furDark;
    context.beginPath();
    context.moveTo(-14, -16);
    context.lineTo(-24, -22 - trot * 0.5);
    context.lineTo(-20, -12);
    context.closePath();
    context.fill();
    // Legs: alternating trot frames.
    context.fillStyle = outline;
    context.fillRect(-11, -9, 5, 9 + (trot > 0 ? trot : 0));
    context.fillRect(-5, -9, 5, 9 - (trot > 0 ? trot : 0));
    context.fillRect(4, -9, 5, 9 - (trot > 0 ? trot : 0));
    context.fillRect(9, -9, 5, 9 + (trot > 0 ? trot : 0));
    context.fillStyle = furDark;
    context.fillRect(-10, -8, 3, 8 + (trot > 0 ? trot : 0));
    context.fillRect(-4, -8, 3, 8 - (trot > 0 ? trot : 0));
    context.fillRect(5, -8, 3, 8 - (trot > 0 ? trot : 0));
    context.fillRect(10, -8, 3, 8 + (trot > 0 ? trot : 0));
    // Body: dark outline + two-tone fur + pale back.
    context.fillStyle = outline;
    context.beginPath();
    context.ellipse(0, -14, 17, 10, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = fur;
    context.beginPath();
    context.ellipse(0, -14, 15, 8, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = furLight;
    context.beginPath();
    context.ellipse(2, -17, 10, 5, 0, 0, Math.PI * 2);
    context.fill();
    // Head + ears + snout, outlined.
    context.fillStyle = outline;
    context.beginPath();
    context.arc(14, -22, 8, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = fur;
    context.beginPath();
    context.arc(14, -22, 7, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = outline;
    context.beginPath();
    context.moveTo(9, -27);
    context.lineTo(11, -34);
    context.lineTo(15, -27);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(15, -27);
    context.lineTo(18, -34);
    context.lineTo(21, -27);
    context.closePath();
    context.fill();
    context.fillStyle = fur;
    context.beginPath();
    context.moveTo(10, -27);
    context.lineTo(12, -32);
    context.lineTo(14, -27);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(16, -27);
    context.lineTo(18, -32);
    context.lineTo(20, -27);
    context.closePath();
    context.fill();
    context.fillStyle = furDark;
    context.beginPath();
    context.moveTo(19, -22);
    context.lineTo(25, -20);
    context.lineTo(19, -17);
    context.closePath();
    context.fill();
    // Eyes: glow at night / dusk, or while staring. Alpha eyes are red.
    const eyesGlow = dark > 0.35 || wstate === 'stare';
    context.fillStyle = alpha ? '#ff4d3d' : eyesGlow ? '#ffb347' : '#14141e';
    context.fillRect(15, -24, 2, 2);
    context.fillRect(18, -24, 2, 2);
    if (eyesGlow) {
      context.fillStyle = alpha ? 'rgba(255, 77, 61, 0.35)' : 'rgba(255, 179, 71, 0.3)';
      context.fillRect(13, -26, 8, 6);
    }
    // Alpha scar + tamed gold collar with bell.
    if (alpha) {
      context.strokeStyle = '#c8b8d0';
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(8, -26);
      context.lineTo(14, -18);
      context.stroke();
      context.beginPath();
      context.moveTo(6, -16);
      context.lineTo(12, -22);
      context.stroke();
    }
    if (tamed) {
      context.fillStyle = '#8a6d1f';
      context.fillRect(6, -21, 5, 4);
      context.fillStyle = '#f2c94c';
      context.fillRect(6, -20, 5, 3);
      context.fillStyle = '#fdf3c8';
      context.fillRect(8, -17, 2, 2);
    }
    context.restore();
    // Alpha mark above the head.
    if (alpha) {
      textOutlined('α', sx, sy - 54 * scale, 17, '#e8b4ff', 'center', true);
    }
    // Hit flash wash.
    if (flash > 0) {
      context.globalAlpha = flash * 0.6;
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.ellipse(sx, sy - 16 * scale, 16 * scale, 13 * scale, 0, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = 1;
    }
    // Health pips when hurt.
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 32 * scale;
      context.fillStyle = '#0c0f18';
      context.fillRect(sx - w / 2, sy - 46 * scale, w, 5);
      context.fillStyle = '#e5534b';
      context.fillRect(sx - w / 2 + 1, sy - 46 * scale + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  // -- Ambient particles (render-side: smoke, embers, leaves, dust) ------------
  function spawnAmbient(state, island, dt) {
    ambientTimer -= dt;
    if (ambientTimer > 0) return;
    ambientTimer = 0.12;
    // Find a free slot.
    let slot = null;
    for (const p of ambient) {
      if (!p.active) { slot = p; break; }
    }
    if (!slot) return;
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, island.cx);
    const py = num(player.y, island.cy);
    const roll = hash2(Math.floor(clock * 8), Math.floor(clock * 3), num(state.seed, 1));
    // Prefer smoke/embers from a lit fire near the view, else leaves/dust.
    let fire = null;
    for (const s of arr(state.structures)) {
      if (s && s.lit !== false && (s.kind === 'campfire' || s.kind === 'signal')) {
        const d = Math.hypot(s.x - px, s.y - py);
        if (d < 700) { fire = s; break; }
      }
    }
    if (fire && roll < 0.62) {
      const big = fire.kind === 'signal';
      slot.active = true;
      slot.kind = roll < 0.35 ? 'smoke' : 'ember';
      slot.x = fire.x + (hash2(Math.floor(clock * 8), 5, 3) - 0.5) * 16 * (big ? 1.5 : 1);
      slot.y = fire.y + (hash2(Math.floor(clock * 8), 6, 3) - 0.5) * 8;
      slot.z = big ? 34 : 22;
      slot.vx = (hash2(Math.floor(clock * 8), 7, 3) - 0.5) * 8;
      slot.vy = 0;
      slot.vz = 26 + hash2(Math.floor(clock * 8), 8, 3) * 18;
      slot.life = slot.maxLife = slot.kind === 'smoke' ? 1.6 : 0.9;
      slot.size = slot.kind === 'smoke' ? 5 : 2;
    } else if (roll < 0.82) {
      // Drifting leaf near a tree in view.
      slot.active = true;
      slot.kind = 'leaf';
      slot.x = px + (hash2(Math.floor(clock * 8), 11, 3) - 0.5) * 500;
      slot.y = py + (hash2(Math.floor(clock * 8), 12, 3) - 0.5) * 300;
      slot.z = 40 + hash2(Math.floor(clock * 8), 13, 3) * 30;
      slot.vx = 6 + hash2(Math.floor(clock * 8), 14, 3) * 10;
      slot.vy = 3;
      slot.vz = -12;
      slot.life = slot.maxLife = 2.4;
      slot.size = 3;
    } else {
      // Dust mote drifting past the keeper.
      slot.active = true;
      slot.kind = 'dust';
      slot.x = px + (hash2(Math.floor(clock * 8), 21, 3) - 0.5) * 260;
      slot.y = py + (hash2(Math.floor(clock * 8), 22, 3) - 0.5) * 160;
      slot.z = 4 + hash2(Math.floor(clock * 8), 23, 3) * 24;
      slot.vx = -4;
      slot.vy = 1;
      slot.vz = 0;
      slot.life = slot.maxLife = 1.8;
      slot.size = 2;
    }
  }

  function updateAmbient(dt) {
    for (const p of ambient) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'smoke') p.size += dt * 3;
      if (p.kind === 'leaf') p.x += Math.sin(clock * 3 + p.y * 0.05) * 12 * dt;
    }
  }

  function drawAmbientParticle(p) {
    const s = worldToScreen(p.x, p.y);
    if (s.x < -20 || s.x > VIEW.width + 20 || s.y < -60 || s.y > VIEW.height + 20) return;
    const life = clamp01(p.life / p.maxLife);
    const y = s.y - p.z;
    if (p.kind === 'smoke') {
      context.globalAlpha = life * 0.28;
      context.fillStyle = '#9aa0ae';
      context.beginPath();
      context.arc(s.x, y, p.size, 0, Math.PI * 2);
      context.fill();
    } else if (p.kind === 'ember') {
      context.globalAlpha = clamp01(life * 1.4);
      context.fillStyle = '#ffb347';
      context.fillRect(s.x - 1, y - 1, 3, 3);
      context.fillStyle = '#fdf3c8';
      context.fillRect(s.x, y, 1, 1);
    } else if (p.kind === 'leaf') {
      context.globalAlpha = clamp01(life * 1.2);
      context.fillStyle = '#79d95f';
      context.fillRect(s.x - 1, y - 1, 3, 2);
      context.fillStyle = '#3f8f31';
      context.fillRect(s.x, y, 1, 1);
    } else {
      context.globalAlpha = life * 0.35;
      context.fillStyle = '#eef1f5';
      context.fillRect(s.x, y, 2, 2);
    }
    context.globalAlpha = 1;
  }

  // -- World pass ---------------------------------------------------------------
  function drawWorld(state) {
    if (!state || typeof state !== 'object') state = EMPTY_OBJ;
    const island = islandOf(state);
    const seed = num(state.seed, 1);
    const dark = darknessOf(state);
    const player = state && typeof state.player === 'object' && state.player !== null ? state.player : EMPTY_OBJ;
    updateCamera(player);
    // Keeper hit flash: invulnT jumps to 0.6 on a survived hit.
    const invulnNow = Math.max(num(player.invulnT, 0), num(player.invulnerable, 0));
    if (invulnNow > lastInvuln + 0.05 && invulnNow > 0.4) keeperFlash = 1;
    lastInvuln = invulnNow;
    keeperFlash = Math.max(0, keeperFlash - 0.06);
    // Screen shake from shakeT (seconds left) or a raw px magnitude.
    const shakeT = num(state.shakeT, 0);
    const shakeMag = state.shake !== undefined ? num(state.shake, 0) : clamp01(shakeT / 0.35) * 7;
    const shX = shakeMag > 0 ? (hash2(Math.floor(clock * 47), 1, 7) - 0.5) * shakeMag * 2 : 0;
    const shY = shakeMag > 0 ? (hash2(Math.floor(clock * 47), 2, 7) - 0.5) * shakeMag * 2 : 0;

    context.save();
    context.translate(shX, shY);
    drawGround(state, island, seed, dark);

    // Depth-sorted draw list: key is x + y on the ground plane.
    drawList.length = 0;
    for (const n of arr(state.nodes)) {
      if (n) drawList.push({ k: n.x + n.y, kind: 'node', ref: n });
    }
    for (const st of arr(state.stones)) {
      if (st) drawList.push({ k: st.x + st.y, kind: 'stone', ref: st });
    }
    for (const s of arr(state.structures)) {
      if (s) drawList.push({ k: s.x + s.y, kind: 'struct', ref: s });
    }
    for (const w of arr(state.wolves)) {
      if (w) drawList.push({ k: w.x + w.y, kind: 'wolf', ref: w });
    }
    if (player && player.dead !== true && state.outcome !== 'lost') {
      drawList.push({ k: num(player.x, island.cx) + num(player.y, island.cy), kind: 'player', ref: player });
    }
    for (const p of arr(state.particles)) {
      if (p) drawList.push({ k: p.x + p.y, kind: 'particle', ref: p });
    }
    drawList.sort((a, b) => a.k - b.k);

    const ember = meterOf(state, 'ember', 80);
    const runeGlow = ember >= 50;
    for (const entry of drawList) {
      const ref = entry.ref;
      const s = worldToScreen(num(ref.x, island.cx), num(ref.y, island.cy));
      if (s.x < -90 || s.x > VIEW.width + 90 || s.y < -130 || s.y > VIEW.height + 90) continue;
      if (entry.kind === 'node') {
        const zone = zoneAt(num(ref.x, island.cx), num(ref.y, island.cy), island);
        const variant = ref.variant !== undefined
          ? num(ref.variant, 0)
          : Math.floor(hash2(Math.round(ref.x), Math.round(ref.y), seed) * 3);
        if (ref.alive === false) {
          // Cleared node: a stump / rubble while it regrows.
          if (ref.kind === 'tree') {
            groundShadow(s.x, s.y, 8);
            context.fillStyle = '#3a2412';
            context.fillRect(s.x - 4, s.y - 7, 8, 7);
            context.fillStyle = '#7a5230';
            context.fillRect(s.x - 4, s.y - 7, 8, 2);
            context.fillStyle = '#c8a24a';
            context.fillRect(s.x - 3, s.y - 7, 6, 2);
          } else if (ref.kind === 'rock') {
            groundShadow(s.x, s.y, 7);
            context.fillStyle = '#6e7686';
            context.fillRect(s.x - 6, s.y - 4, 12, 4);
            context.fillStyle = '#aab2c0';
            context.fillRect(s.x - 4, s.y - 4, 4, 2);
          }
          continue;
        }
        if (ref.active === false) continue;
        if (ref.kind === 'tree') drawTree(s.x, s.y, variant, zone, seed);
        else if (ref.kind === 'rock') drawRock(s.x, s.y, variant);
        else if (ref.kind === 'bush') drawBush(s.x, s.y, variant);
      } else if (entry.kind === 'stone') {
        const variant = ref.variant !== undefined
          ? num(ref.variant, 0)
          : Math.floor(hash2(Math.round(ref.x), Math.round(ref.y), seed) * 3);
        drawStone(s.x, s.y, variant, ref.read === true, runeGlow);
      } else if (entry.kind === 'struct') {
        if (ref.kind === 'campfire') drawCampfire(s.x, s.y, ref.lit !== false, false);
        else if (ref.kind === 'signal') drawCampfire(s.x, s.y, ref.lit !== false, true);
        else if (ref.kind === 'shelter') drawShelter(s.x, s.y);
        else if (ref.kind === 'bench') drawBench(s.x, s.y);
        else if (ref.kind === 'trap') drawTrap(s.x, s.y, ref.sprung === true);
      } else if (entry.kind === 'wolf') {
        // Face the keeper while hunting / staring, the wander target otherwise.
        let facing = 0;
        const mode = ref.mode || ref.state || 'wander';
        if (mode === 'chase' || mode === 'stare' || mode === 'tamed') {
          facing = Math.atan2(num(player.y, island.cy) - ref.y, num(player.x, island.cx) - ref.x);
        } else {
          facing = Math.atan2(num(ref.wanderY, ref.y + 1) - ref.y, num(ref.wanderX, ref.x + 1) - ref.x);
        }
        // Hit flash when the wolf's hp just dropped (renderer-tracked).
        const prev = wolfFlash.get(ref.id);
        const hp = num(ref.hp, -1);
        let flash = 0;
        if (prev !== undefined) {
          if (hp >= 0 && hp < prev.hp) wolfFlash.set(ref.id, { hp, flash: 1 });
          else {
            const entry2 = wolfFlash.get(ref.id);
            flash = Math.max(0, entry2.flash - 0.06);
            wolfFlash.set(ref.id, { hp: prev.hp, flash });
          }
        } else if (hp >= 0) {
          wolfFlash.set(ref.id, { hp, flash: 0 });
        }
        drawWolf(s.x, s.y, ref, dark, facing, flash);
      } else if (entry.kind === 'player') {
        drawKeeper(s.x, s.y, ref, state, keeperFlash);
      } else if (entry.kind === 'particle') {
        drawWorldParticle(s, ref);
      }
    }

    // Ambient particles (smoke / embers / leaves / dust), spawned + drawn here.
    spawnAmbient(state, island, 1 / 60);
    updateAmbient(1 / 60);
    for (const p of ambient) {
      if (p.active) drawAmbientParticle(p);
    }

    // Floating +score / event text (world t counts DOWN from 1).
    for (const f of arr(state.floaters)) {
      if (!f) continue;
      let life;
      if (f.life !== undefined && f.maxLife !== undefined) {
        life = clamp01(num(f.life, 0) / Math.max(0.01, num(f.maxLife, 1)));
      } else {
        life = clamp01(num(f.t, 0));
      }
      const s = worldToScreen(num(f.x, island.cx), num(f.y, island.cy));
      const rise = (1 - life) * 30;
      context.globalAlpha = clamp01(life * 1.6);
      textOutlined(f.text || '', s.x, s.y - 44 - rise, 15, f.color || '#f2c94c', 'center', true);
      context.globalAlpha = 1;
    }
    context.restore();

    // Darkness + light pools.
    if (dark > 0.02) drawLighting(state, island, dark, ember);
    // Warm additive glow around fires and the keeper's lantern.
    drawFireGlow(state, dark, ember);
    // Night sky: stars, moon, fireflies — above the dark so they shine.
    if (dark > 0.25) drawSky(state, island, dark);
    // Sanity fray + bite flash live above the light.
    if (state && (state.sanityFray === true || state.whisper === true)) drawFray();
    if (keeperFlash > 0) {
      context.fillStyle = `rgba(229, 83, 75, ${keeperFlash * 0.2})`;
      context.fillRect(0, 0, VIEW.width, VIEW.height);
    }
    // Dusk / dawn warm tint.
    const phase = state && typeof state.phase === 'string' ? state.phase : null;
    if (phase === 'dusk' || phase === 'dawn') {
      const frac = num(state.timeOfDay, 0) > 1
        ? (phase === 'dusk' ? clamp01((num(state.timeOfDay, 0) - 100) / 15) : clamp01(1 - (num(state.timeOfDay, 0) - 165) / 15))
        : 0.5;
      context.fillStyle = `rgba(232, 120, 60, ${0.10 * (phase === 'dusk' ? frac : 1 - frac)})`;
      context.fillRect(0, 0, VIEW.width, VIEW.height);
    }
    // Off-screen memory-stone pointer ("stone 850m").
    drawStonePointer(state, island);
  }

  function drawWorldParticle(s, p) {
    const life = clamp01(num(p.life, 0) / Math.max(0.01, num(p.maxLife, 1)));
    const size = Math.max(1, num(p.size, 3));
    const z = num(p.z, 0);
    const y = s.y - z;
    const kind = p.kind || 'spark';
    if (kind === 'smoke') {
      context.globalAlpha = life * 0.35;
      context.fillStyle = p.color || '#9aa0ae';
      context.beginPath();
      context.arc(s.x, y, size * (1.6 - life * 0.6), 0, Math.PI * 2);
      context.fill();
    } else if (kind === 'heart') {
      context.globalAlpha = clamp01(life * 1.5);
      context.fillStyle = p.color || '#f28ba0';
      context.fillRect(s.x - 3, y - 2, 3, 3);
      context.fillRect(s.x + 1, y - 2, 3, 3);
      context.fillRect(s.x - 3, y + 1, 7, 3);
      context.fillRect(s.x - 1, y + 4, 3, 3);
    } else if (kind === 'leaf') {
      context.globalAlpha = clamp01(life * 1.4);
      context.fillStyle = p.color || '#79d95f';
      context.fillRect(s.x - 1, y - 1, 3, 2);
    } else {
      context.globalAlpha = clamp01(life * 1.5);
      context.fillStyle = p.color || '#ffb347';
      context.fillRect(s.x - size / 2, y - size / 2, size, size);
      context.fillStyle = '#fdf3c8';
      context.fillRect(s.x - 1, y - 1, 2, 2);
    }
    context.globalAlpha = 1;
  }

  function drawSky(state, island, dark) {
    const seed = num(state.seed, 1);
    // Stars: fixed screen-space field, hidden where the island is.
    for (let i = 0; i < 70; i += 1) {
      const sx = hash2(i, 11, seed) * VIEW.width;
      const sy = hash2(i, 23, seed) * VIEW.height;
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(clock * 1.7 + i * 1.3));
      const w = isoUnproject(sx - VIEW.width / 2 + cam.x, sy - 400 + cam.y);
      const dx = w.x - island.cx;
      const dy = w.y - island.cy;
      if (dx * dx + dy * dy < island.radius * island.radius) continue;
      context.globalAlpha = tw * dark * 0.9;
      context.fillStyle = '#eef1f5';
      const sz = hash2(i, 31, seed) > 0.85 ? 3 : 2;
      context.fillRect(sx, sy, sz, sz);
    }
    context.globalAlpha = 1;
    // The moon: a glowing disc in the sky at night (clear of the HUD panels).
    if (dark > 0.5) {
      const mx = 920;
      const my = 60;
      context.fillStyle = 'rgba(238, 241, 245, 0.10)';
      context.beginPath();
      context.arc(mx, my, 52, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = 'rgba(238, 241, 245, 0.18)';
      context.beginPath();
      context.arc(mx, my, 34, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#e8e4f2';
      context.beginPath();
      context.arc(mx, my, 24, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#c8c4d8';
      context.beginPath();
      context.arc(mx - 7, my - 4, 5, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.arc(mx + 8, my + 7, 4, 0, Math.PI * 2);
      context.fill();
    }
    // Fireflies drift over the Wildwood ring at night.
    for (let i = 0; i < 14; i += 1) {
      const a = hash2(i, 41, seed) * Math.PI * 2;
      const r = island.meadowR + hash2(i, 43, seed) * (island.wildwoodR - island.meadowR);
      const wx = island.cx + Math.cos(a) * r + Math.sin(clock * 0.7 + i * 2.4) * 26;
      const wy = island.cy + Math.sin(a) * r + Math.cos(clock * 0.5 + i * 1.7) * 26;
      const s = worldToScreen(wx, wy);
      if (s.x < 0 || s.x > VIEW.width || s.y < 0 || s.y > VIEW.height) continue;
      const glow = 0.35 + 0.65 * Math.abs(Math.sin(clock * 2.2 + i * 3.1));
      context.globalAlpha = glow * dark;
      context.fillStyle = '#c8f27a';
      context.fillRect(s.x, s.y, 3, 3);
      context.fillStyle = '#f2f8c8';
      context.fillRect(s.x + 1, s.y + 1, 1, 1);
    }
    context.globalAlpha = 1;
  }

  function drawLighting(state, island, dark, ember) {
    // Half-resolution darkness canvas: fill dark, punch elliptical light holes
    // (iso foreshortening makes a world circle a 2:1 screen ellipse).
    const lw = light.width;
    const lh = light.height;
    lightCtx.setTransform(1, 0, 0, 1, 0, 0);
    lightCtx.globalCompositeOperation = 'source-over';
    lightCtx.clearRect(0, 0, lw, lh);
    const alpha = Math.min(0.86, dark * 0.86);
    lightCtx.fillStyle = `rgba(7, 8, 26, ${alpha})`;
    lightCtx.fillRect(0, 0, lw, lh);
    lightCtx.globalCompositeOperation = 'destination-out';

    const holes = [];
    const player = state.player || EMPTY_OBJ;
    if (player.dead !== true && state.outcome !== 'lost') {
      const flick = 1 + Math.sin(clock * 7.3) * 0.05 + Math.sin(clock * 17.1) * 0.04;
      const radius = num(state.lightRadius, 56 + ember * 2.1) * flick;
      const strength = 0.35 + (ember / 100) * 0.65;
      holes.push({ x: player.x, y: player.y, r: radius, s: strength });
    }
    for (const s of arr(state.structures)) {
      if (!s || s.lit === false) continue;
      if (s.kind === 'campfire' || s.kind === 'signal') {
        const flick = 1 + Math.sin(clock * 8.1 + s.x * 0.2) * 0.08;
        const big = s.kind === 'signal';
        holes.push({ x: s.x, y: s.y, r: (big ? 300 : 185) * flick, s: big ? 1 : 0.9 });
      }
    }
    for (const h of holes) {
      const s = worldToScreen(num(h.x, island.cx), num(h.y, island.cy));
      const lx = (s.x / VIEW.width) * lw;
      const ly = (s.y / VIEW.height) * lh;
      // World radius -> screen px (x-scale 1.0), then half-res canvas (0.5).
      const lr = h.r * 0.5;
      lightCtx.save();
      lightCtx.translate(lx, ly);
      lightCtx.scale(1, 0.5);
      const grad = lightCtx.createRadialGradient(0, 0, 0, 0, 0, Math.max(1, lr));
      grad.addColorStop(0, `rgba(255, 255, 255, ${h.s})`);
      grad.addColorStop(0.55, `rgba(255, 255, 255, ${h.s * 0.55})`);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      lightCtx.fillStyle = grad;
      lightCtx.beginPath();
      lightCtx.arc(0, 0, Math.max(1, lr), 0, Math.PI * 2);
      lightCtx.fill();
      lightCtx.restore();
    }
    context.imageSmoothingEnabled = true;
    context.drawImage(light, 0, 0, VIEW.width, VIEW.height);
    context.imageSmoothingEnabled = false;
  }

  function drawFireGlow(state, dark, ember) {
    context.globalCompositeOperation = 'lighter';
    const pools = [];
    const player = state.player || EMPTY_OBJ;
    if (player.dead !== true && state.outcome !== 'lost') {
      // The lantern glows warm even by day — faint at noon, strong at night.
      const dayGlow = dark < 0.2 ? 0.05 : 0.10 + (ember / 100) * 0.10;
      pools.push({ x: player.x, y: player.y, r: 40 + ember * 0.9, a: dayGlow });
    }
    for (const s of arr(state.structures)) {
      if (!s || s.lit === false) continue;
      if (s.kind === 'campfire') pools.push({ x: s.x, y: s.y, r: 120, a: 0.16 });
      if (s.kind === 'signal') pools.push({ x: s.x, y: s.y, r: 190, a: 0.2 });
    }
    for (const p of pools) {
      const s = worldToScreen(num(p.x, 1200), num(p.y, 1200));
      const flick = 1 + Math.sin(clock * 9 + p.x) * 0.06;
      context.save();
      context.translate(s.x, s.y - 8);
      context.scale(1, 0.5);
      const grad = context.createRadialGradient(0, 0, 0, 0, 0, p.r * flick);
      grad.addColorStop(0, `rgba(255, 170, 60, ${p.a})`);
      grad.addColorStop(1, 'rgba(255, 120, 30, 0)');
      context.fillStyle = grad;
      context.beginPath();
      context.arc(0, 0, p.r * flick, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
    context.globalCompositeOperation = 'source-over';
  }

  function drawFray() {
    // Sanity < 20: purple fray at the screen edges, slow pulse.
    const pulse = 0.5 + Math.sin(clock * 2.4) * 0.2;
    const grad = context.createRadialGradient(
      VIEW.width / 2, VIEW.height / 2, VIEW.height * 0.32,
      VIEW.width / 2, VIEW.height / 2, VIEW.height * 0.72,
    );
    grad.addColorStop(0, 'rgba(120, 60, 180, 0)');
    grad.addColorStop(1, `rgba(120, 60, 180, ${0.34 * pulse})`);
    context.fillStyle = grad;
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    context.fillStyle = `rgba(180, 120, 230, ${0.10 * pulse})`;
    context.fillRect(0, 0, VIEW.width, 4);
    context.fillRect(0, VIEW.height - 4, VIEW.width, 4);
  }

  /** Off-screen memory-stone pointer: "stone 850m" with an edge arrow. */
  function drawStonePointer(state, island) {
    const stones = arr(state.stones);
    if (stones.length === 0) return;
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, island.cx);
    const py = num(player.y, island.cy);
    let best = null;
    let bestD = Infinity;
    for (const st of stones) {
      if (!st || st.read === true) continue;
      const d = Math.hypot(st.x - px, st.y - py);
      if (d < bestD) { bestD = d; best = st; }
    }
    if (!best || bestD < 420) return;
    const s = worldToScreen(best.x, best.y);
    if (s.x > 0 && s.x < VIEW.width && s.y > 0 && s.y < VIEW.height) return;
    const cx = clamp(s.x, 90, VIEW.width - 90);
    const cy = clamp(s.y, 90, VIEW.height - 90);
    const ang = Math.atan2(s.y - cy, s.x - cx);
    context.save();
    context.translate(cx, cy);
    context.rotate(ang);
    context.fillStyle = '#8ff5e0';
    context.beginPath();
    context.moveTo(10, 0);
    context.lineTo(-6, -6);
    context.lineTo(-6, 6);
    context.closePath();
    context.fill();
    context.restore();
    textOutlined(`stone ${Math.round(bestD)}m`, cx, cy - 12, 13, '#8ff5e0', 'center', true);
  }

  // -- HUD icons (tiny pixel glyphs) ----------------------------------------------
  function drawInvIcon(kind, cx, cy) {
    if (kind === 'wood') {
      context.fillStyle = '#7a5230';
      context.fillRect(cx - 8, cy - 3, 16, 6);
      context.fillStyle = '#c8a24a';
      context.fillRect(cx + 6, cy - 3, 3, 6);
      context.fillStyle = '#5a3a22';
      context.fillRect(cx - 8, cy - 1, 16, 2);
    } else if (kind === 'stone') {
      context.fillStyle = '#8b93a3';
      context.beginPath();
      context.moveTo(cx - 7, cy + 5);
      context.lineTo(cx - 5, cy - 6);
      context.lineTo(cx + 4, cy - 7);
      context.lineTo(cx + 8, cy + 3);
      context.lineTo(cx + 2, cy + 6);
      context.closePath();
      context.fill();
      context.fillStyle = '#aab2c0';
      context.fillRect(cx - 3, cy - 4, 4, 3);
    } else if (kind === 'berries') {
      context.fillStyle = '#d23c4e';
      context.fillRect(cx - 7, cy - 2, 5, 5);
      context.fillRect(cx + 1, cy - 5, 5, 5);
      context.fillRect(cx - 2, cy + 3, 5, 5);
      context.fillStyle = '#f28ba0';
      context.fillRect(cx - 6, cy - 1, 2, 2);
      context.fillRect(cx + 2, cy - 4, 2, 2);
    } else if (kind === 'fibre') {
      context.fillStyle = '#63c74d';
      context.fillRect(cx - 7, cy - 6, 2, 12);
      context.fillRect(cx - 2, cy - 7, 2, 14);
      context.fillRect(cx + 3, cy - 5, 2, 11);
      context.fillStyle = '#8be06e';
      context.fillRect(cx - 7, cy - 6, 2, 3);
    } else if (kind === 'pelt') {
      context.fillStyle = '#6e7686';
      context.beginPath();
      context.ellipse(cx, cy, 8, 6, 0, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#4a5060';
      context.fillRect(cx - 6, cy - 2, 3, 3);
      context.fillRect(cx + 2, cy + 1, 3, 3);
    } else if (kind === 'hatchet') {
      context.fillStyle = '#7a5230';
      context.fillRect(cx - 1, cy - 7, 3, 14);
      context.fillStyle = '#b8c0cc';
      context.fillRect(cx - 7, cy - 9, 11, 5);
      context.fillStyle = '#eef1f5';
      context.fillRect(cx - 7, cy - 9, 11, 2);
    } else if (kind === 'cloak') {
      context.fillStyle = '#2f5a66';
      context.beginPath();
      context.moveTo(cx - 6, cy + 6);
      context.lineTo(cx - 4, cy - 7);
      context.lineTo(cx + 4, cy - 7);
      context.lineTo(cx + 6, cy + 6);
      context.closePath();
      context.fill();
      context.fillStyle = '#c8a24a';
      context.fillRect(cx - 4, cy - 1, 8, 2);
    } else if (kind === 'torch') {
      context.fillStyle = '#7a5230';
      context.fillRect(cx - 1, cy - 1, 3, 8);
      context.fillStyle = '#ffb347';
      context.fillRect(cx - 3, cy - 8, 7, 7);
      context.fillStyle = '#fdf3c8';
      context.fillRect(cx - 1, cy - 6, 3, 4);
    }
  }

  function drawMeterIcon(kind, cx, cy) {
    if (kind === 'health') {
      context.fillStyle = '#e5534b';
      context.fillRect(cx - 5, cy - 3, 4, 4);
      context.fillRect(cx + 1, cy - 3, 4, 4);
      context.fillRect(cx - 5, cy, 10, 3);
      context.fillRect(cx - 3, cy + 3, 6, 2);
      context.fillRect(cx - 1, cy + 5, 2, 2);
      context.fillStyle = '#ff8a7a';
      context.fillRect(cx - 4, cy - 2, 2, 2);
    } else if (kind === 'hunger') {
      context.fillStyle = '#d23c4e';
      context.fillRect(cx - 4, cy - 2, 5, 5);
      context.fillRect(cx + 1, cy - 4, 4, 4);
      context.fillStyle = '#f28ba0';
      context.fillRect(cx - 3, cy - 1, 2, 2);
    } else if (kind === 'stamina') {
      context.fillStyle = '#f2c94c';
      context.beginPath();
      context.moveTo(cx + 1, cy - 6);
      context.lineTo(cx - 3, cy + 1);
      context.lineTo(cx, cy + 1);
      context.lineTo(cx - 1, cy + 6);
      context.lineTo(cx + 3, cy - 1);
      context.lineTo(cx, cy - 1);
      context.closePath();
      context.fill();
    } else if (kind === 'sanity') {
      context.fillStyle = '#b678e0';
      context.beginPath();
      context.arc(cx, cy, 5, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#161b2a';
      context.beginPath();
      context.arc(cx + 2, cy - 1, 4, 0, Math.PI * 2);
      context.fill();
    } else {
      context.fillStyle = '#e8862e';
      flameShape(cx, cy + 4, 10, 4, Math.sin(clock * 8) * 0.5);
      context.fillStyle = '#f2c94c';
      flameShape(cx, cy + 4, 6, 2, -Math.sin(clock * 8) * 0.5);
    }
  }

  // -- HUD ------------------------------------------------------------------------
  const METER_DEFS = [
    { key: 'health', color: '#e5534b', dark: '#7a2823' },
    { key: 'hunger', color: '#f2a541', dark: '#7a4d12' },
    { key: 'stamina', color: '#63c74d', dark: '#2f6e39' },
    { key: 'sanity', color: '#b678e0', dark: '#5a2f7a' },
    { key: 'ember', color: '#ffb347', dark: '#7a4d12' },
  ];

  function drawVitals(state, best) {
    const w = 252;
    panel(14, 14, w, 158);
    let y = 30;
    for (const def of METER_DEFS) {
      const value = clamp(meterOf(state, def.key, 100), 0, 100);
      drawMeterIcon(def.key, 28, y + 6);
      const bx = 40;
      const bw = 150;
      context.fillStyle = '#0c0f18';
      context.fillRect(bx, y, bw, 13);
      // Segmented fill: 5 px segments with 1 px gaps.
      const segs = 24;
      const segW = (bw - 2) / segs;
      for (let i = 0; i < segs; i += 1) {
        const on = (i + 1) / segs <= value / 100;
        context.fillStyle = on ? def.color : def.dark;
        context.fillRect(bx + 1 + i * segW, y + 1, segW - 1, 11);
      }
      text(String(Math.round(value)), 200, y + 11, 12, value < 25 ? '#ff8a7a' : '#eef1f5', 'left', true);
      y += 21;
    }
    const goalsDone = arr(state.goals).filter((g) => g && g.done).length;
    text(`Score ${num(state.score, 0)}   Best ${Math.max(num(state.score, 0), num(best, 0))}   ◆ ${goalsDone}/8`, 26, 160, 13, '#c8d0dc', 'left', true);
  }

  function drawGoalsAndQuest(state) {
    const goals = arr(state.goals);
    const quest = questOf(state);
    let y = 180;
    // Goals: remaining ones listed, with the count (v1 style).
    const undone = goals.filter((g) => g && !g.done);
    const doneCount = goals.length - undone.length;
    const shown = Math.min(undone.length, 5);
    const gh = 28 + shown * 19 + (undone.length > 5 ? 19 : 0);
    panel(14, y, 252, gh);
    text(`Goals ${doneCount}/${goals.length}`, 26, y + 21, 13, '#f2c94c', 'left', true);
    if (undone.length === 0 && goals.length > 0) {
      text('All goals done! ★', 26, y + 42, 13, '#63c74d', 'left');
    } else {
      for (let i = 0; i < shown; i += 1) {
        text('○', 26, y + 41 + i * 19, 12, '#8b93a3', 'left', true);
        text(undone[i].label || '', 44, y + 41 + i * 19, 13, '#c8d0dc', 'left');
      }
      if (undone.length > 5) text(`+${undone.length - 5} more…`, 44, y + 41 + shown * 19, 12, '#8b93a3', 'left');
    }
    y += gh + 8;
    // Starter quest: orange panel while any step is open.
    if (quest.length > 0) {
      const qDone = quest.filter((q) => q && q.done).length;
      if (qDone < quest.length) {
        const qh = 28 + quest.length * 19;
        questPanel(14, y, 252, qh);
        text(`▶  Start here ${qDone}/${quest.length}`, 26, y + 21, 13, '#f2e3a0', 'left', true);
        for (let i = 0; i < quest.length; i += 1) {
          const q = quest[i];
          const done = q && q.done === true;
          text(done ? '✓' : '○', 26, y + 41 + i * 19, 12, done ? '#63c74d' : '#f2e3a0', 'left', true);
          text(q && q.label ? q.label : '', 44, y + 41 + i * 19, 13, done ? '#7ee787' : '#f2e3a0', 'left');
        }
      }
    }
  }

  function drawDayPanel(state) {
    const w = 340;
    const x = (VIEW.width - w) / 2;
    panel(x, 14, w, 54);
    const zone = zoneKeyOf(state, islandOf(state));
    const zoneName = zone === 'meadow' ? 'Meadow' : zone === 'wildwood' ? 'Wildwood' : 'Deep Isle';
    const phase = phaseNameOf(state);
    const sun = phase === 'Night' || phase === 'Dawn' ? '☾' : '☀';
    text(`Day ${num(state.day, 1)}   ${sun} ${phase}  ·  ${zoneName}`, VIEW.width / 2, 36, 15, '#eef1f5', 'center', true);
    // Day progress bar (gold).
    const frac = dayFractionOf(state);
    context.fillStyle = '#0c0f18';
    context.fillRect(x + 16, 46, w - 32, 7);
    context.fillStyle = '#f2c94c';
    context.fillRect(x + 17, 47, (w - 34) * frac, 5);
    // Deep Isle warning.
    if (state && state.deepWarning === true) {
      const bw = 420;
      const bx = (VIEW.width - bw) / 2;
      panel(bx, 76, bw, 30, 'rgba(90, 20, 20, 0.94)');
      text('⚠ Deep Isle — craft an Ember Torch to explore safely', VIEW.width / 2, 96, 13, '#ffb0a0', 'center', true);
    }
  }

  function drawEventBar(state) {
    const toasts = arr(state.toasts);
    if (toasts.length === 0) return;
    const toast = toasts[0];
    if (!toast || !toast.text) return;
    const t = typeof toast === 'object' ? num(toast.t, 0) : 0;
    if (t < 2.2) return; // only fresh toasts get the centre bar
    const kind = typeof toast === 'object' ? toast.kind || 'info' : 'info';
    const color = kind === 'event' ? '#8ff5e0' : kind === 'warn' ? '#ffb0a0' : kind === 'goal' ? '#f2c94c' : '#c8d0dc';
    const msg = String(toast.text);
    const w = Math.min(640, 40 + msg.length * 8.4);
    const x = (VIEW.width - w) / 2;
    const y = state && state.deepWarning === true ? 114 : 76;
    panel(x, y, w, 30, 'rgba(16, 20, 32, 0.94)');
    text(msg, VIEW.width / 2, y + 20, 14, color, 'center');
  }

  function drawInventoryPanel(state) {
    const inv = invOf(state);
    const tools = state && typeof state.tools === 'object' && state.tools !== null ? state.tools : EMPTY_OBJ;
    const w = 252;
    const x = VIEW.width - w - 14;
    panel(x, 14, w, 150);
    text('Inventory', x + 12, 36, 14, '#f2c94c', 'left', true);
    const rows = [
      ['wood', `Wood × ${inv.wood}`, 'stone', `Stone × ${inv.stone}`],
      ['berries', `Berry × ${inv.berries}`, 'fibre', `Fibre × ${inv.fibre}`],
      ['pelt', `Pelt × ${inv.pelt}`, null, ''],
    ];
    let y = 48;
    for (const row of rows) {
      for (let c = 0; c < 2; c += 1) {
        const kind = row[c * 2];
        const label = row[c * 2 + 1];
        if (!kind) continue;
        const cx = x + 12 + c * 122;
        drawInvIcon(kind, cx + 8, y + 6);
        text(label, cx + 20, y + 11, 13, '#eef1f5', 'left');
      }
      y += 22;
    }
    // Tools row.
    const toolDefs = [
      ['hatchet', 'Hatchet', tools.hatchet === true],
      ['cloak', 'Cloak', tools.cloak === true],
      ['torch', 'Torch', tools.torch === true],
    ];
    let tx = x + 12;
    for (const [kind, label, owned] of toolDefs) {
      drawInvIcon(kind, tx + 7, y + 6);
      text(`${label} ${owned ? '✓' : '—'}`, tx + 17, y + 11, 12, owned ? '#f2c94c' : '#8b93a3', 'left');
      tx += 82;
    }
    if (uiOf(state).muted) text('Muted (N)', x + 12, y + 28, 12, '#8b93a3', 'left');
  }

  function nearStructure(state, kind, range) {
    const player = state.player || EMPTY_OBJ;
    for (const s of arr(state.structures)) {
      if (s && s.kind === kind) {
        const d = Math.hypot(s.x - num(player.x, 0), s.y - num(player.y, 0));
        if (d <= range) return true;
      }
    }
    return false;
  }

  function drawHintBar(state) {
    let line;
    if (nearStructure(state, 'bench', 140)) {
      line = 'At the bench:  [5] Hatchet 4 wood · 2 stone  ·  [6] Cloak 6 fibre · 2 stone · 1 pelt  ·  [7] Torch 3 wood · 2 stone · 1 pelt';
    } else if (nearStructure(state, 'campfire', 170) || nearStructure(state, 'signal', 170)) {
      line = '[C] Cook a meal by the fire — 2 berries  →  +80 hunger, +12 health, +12 sanity';
    } else {
      line = 'WASD move · Shift sprint · Click chop / fight · E eat · Q feed Ember · F befriend · P pause';
    }
    context.font = font(13, false);
    const w = Math.min(1020, 30 + context.measureText(line).width);
    panel(14, 618, w, 32, 'rgba(16, 20, 32, 0.9)');
    text(line, 26, 639, 13, '#c8d0dc', 'left');
  }

  function drawPrompt(state) {
    const inv = invOf(state);
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, 0);
    const py = num(player.y, 0);
    let wolfNear = false;
    for (const w of arr(state.wolves)) {
      if (w && !w.tamed && w.kind !== 'alpha' && Math.hypot(w.x - px, w.y - py) < 150) { wolfNear = true; break; }
    }
    const ember = meterOf(state, 'ember', 80);
    const starter = questOf(state);
    const starterDone = starter.length > 0 && starter.every((q) => q && q.done);
    let msg = null;
    let color = '#f2c94c';
    if (wolfNear && inv.berries >= 2) {
      msg = 'Wolf close — [F] Befriend it (2 berries)';
    } else if (ember < 40 && inv.wood > 0) {
      msg = 'Feed the Ember (Q)';
    } else if (starterDone && state.signalUnlocked === true && state.signalBuilt !== true) {
      msg = 'Tutorial complete — light the signal and go home!';
    } else if (starterDone && state.signalBuilt === true && state.finalWave !== true) {
      msg = 'Signal lit — hold the light until dawn!';
    }
    if (!msg) return;
    const w = 40 + msg.length * 8.6;
    const x = (VIEW.width - w) / 2;
    const y = 574;
    context.fillStyle = '#0c0f18';
    context.fillRect(x + 3, y + 3, w, 30);
    context.fillStyle = 'rgba(22, 27, 42, 0.94)';
    context.fillRect(x, y, w, 30);
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.strokeRect(x + 1, y + 1, w - 2, 28);
    text(msg, VIEW.width / 2, y + 20, 14, color, 'center', true);
  }

  function drawHotbar(state) {
    const inv = invOf(state);
    const stonesRead = num(state.stonesRead, 0);
    const traps = arr(state.structures).filter((s) => s && s.kind === 'trap').length;
    const buttons = [
      { key: '[1]', name: 'Campfire', cost: '5 wood · 3 stone', can: inv.wood >= 5 && inv.stone >= 3, count: '' },
      { key: '[2]', name: 'Shelter', cost: '8 wood · 4 fibre', can: inv.wood >= 8 && inv.fibre >= 4, count: '' },
      { key: '[4]', name: 'Signal', cost: '10 wood · 5 stone', can: inv.wood >= 10 && inv.stone >= 5 && stonesRead >= 3, count: ` · ${stonesRead}/3` },
      { key: '[3]', name: 'Bench', cost: '6 wood · 4 stone', can: inv.wood >= 6 && inv.stone >= 4, count: '' },
      { key: '[E]', name: 'Eat berry', cost: `${inv.berries} in pack`, can: inv.berries > 0, count: '' },
      { key: '[8]', name: 'Spike trap', cost: '3 wood · 2 stone', can: inv.wood >= 3 && inv.stone >= 2 && traps < 3, count: ` · ${traps}/3` },
    ];
    const bw = 148;
    const bh = 46;
    const gap = 8;
    const total = buttons.length * bw + (buttons.length - 1) * gap;
    let x = (VIEW.width - total) / 2;
    const y = VIEW.height - 58;
    for (const b of buttons) {
      context.fillStyle = '#0c0f18';
      context.fillRect(x + 3, y + 3, bw, bh);
      context.fillStyle = b.can ? 'rgba(38, 46, 66, 0.96)' : 'rgba(22, 27, 42, 0.9)';
      context.fillRect(x, y, bw, bh);
      context.strokeStyle = b.can ? '#c8a24a' : '#3a4560';
      context.lineWidth = b.can ? 2 : 1;
      context.strokeRect(x + 1, y + 1, bw - 2, bh - 2);
      text(`${b.key}  ${b.name}`, x + 10, y + 19, 13, b.can ? '#eef1f5' : '#8b93a3', 'left', true);
      text(b.cost + b.count, x + 10, y + 36, 11, b.can ? '#c8a24a' : '#6e7686', 'left');
      x += bw + gap;
    }
  }

  function drawMinimap(state) {
    if (!uiOf(state).minimap) return;
    const island = islandOf(state);
    const seed = num(state.seed, 1);
    const cx = 1196;
    const cy = 618;
    const hw = 82;
    const hh = 44;
    const s = hw / island.radius;
    // Renderer-side fog tracking: cells near the keeper are explored.
    if (seed !== exploredSeed) {
      exploredMine.clear();
      exploredSeed = seed;
    }
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, island.cx);
    const py = num(player.y, island.cy);
    const cell = num(state.mapCell, 120);
    const originX = island.cx - island.radius;
    const originY = island.cy - island.radius;
    for (let gy = -3; gy <= 3; gy += 1) {
      for (let gx = -3; gx <= 3; gx += 1) {
        const wx = px + gx * cell;
        const wy = py + gy * cell;
        exploredMine.add(`${Math.floor((wx - originX) / cell)},${Math.floor((wy - originY) / cell)}`);
      }
    }
    const toMap = (wx, wy) => ({
      x: cx + ((wx - wy) / 2 - (island.cx - island.cy) / 2) * s,
      y: cy + ((wx + wy) / 4 - (island.cx + island.cy) / 4) * s,
    });
    text('Map [M] — ▲ you • wolf', cx - hw, cy - hh - 8, 11, '#8b93a3', 'left', true);
    // Diamond frame.
    context.fillStyle = '#0c0f18';
    diamondPath(cx, cy, hw + 5, hh + 5);
    context.fill();
    context.save();
    diamondPath(cx, cy, hw, hh);
    context.clip();
    context.fillStyle = '#0d1f33';
    context.fillRect(cx - hw, cy - hh, hw * 2, hh * 2);
    // Fog of war: coarse explored cells; unexplored stays dark.
    const cols = Math.ceil((island.radius * 2) / cell);
    const rows = cols;
    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1) {
        const wx = originX + gx * cell + cell / 2;
        const wy = originY + gy * cell + cell / 2;
        const dx = wx - island.cx;
        const dy = wy - island.cy;
        if (dx * dx + dy * dy > island.radius * island.radius) continue;
        let seen = exploredMine.has(`${gx},${gy}`);
        if (!seen) {
          const ex = state ? state.explored : null;
          if (ex instanceof Set) seen = ex.has(`${gx},${gy}`);
          else if (Array.isArray(ex)) seen = ex.indexOf(`${gx},${gy}`) >= 0;
          else if (state && state.exploredGrid && Array.isArray(state.exploredGrid.data)) {
            const gi = gy * num(state.exploredGrid.cols, cols) + gx;
            seen = state.exploredGrid.data[gi] === 1 || state.exploredGrid.data[gi] === true;
          }
        }
        const p = toMap(wx, wy);
        const zone = zoneAt(wx, wy, island);
        context.fillStyle = seen ? ZONE[zone].base : '#16283e';
        diamondPath(p.x, p.y, (cell * s) / 2 + 0.5, (cell * s) / 4 + 0.5);
        context.fill();
      }
    }
    // Zone rings (iso ellipses).
    context.strokeStyle = 'rgba(238, 241, 245, 0.28)';
    context.lineWidth = 1;
    const c = toMap(island.cx, island.cy);
    context.beginPath();
    context.ellipse(c.x, c.y, island.meadowR * s, (island.meadowR * s) / 2, 0, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.ellipse(c.x, c.y, island.wildwoodR * s, (island.wildwoodR * s) / 2, 0, 0, Math.PI * 2);
    context.stroke();
    // POI markers: stones cyan diamonds, fires orange (pulsing), bench brown.
    const pulse = 0.6 + Math.sin(clock * 4) * 0.4;
    const markStone = (x, y, read) => {
      const p = toMap(x, y);
      context.fillStyle = read === true ? '#8ff5e0' : '#5ec8b8';
      diamondPath(p.x, p.y, 3, 2);
      context.fill();
    };
    for (const st of arr(state.stones)) {
      if (st) markStone(num(st.x, 0), num(st.y, 0), st.read === true);
    }
    for (const n of arr(state.nodes)) {
      if (n && n.kind === 'stone') markStone(num(n.x, 0), num(n.y, 0), n.read === true);
    }
    for (const st2 of arr(state.structures)) {
      if (!st2) continue;
      const p = toMap(num(st2.x, 0), num(st2.y, 0));
      if (st2.kind === 'campfire' || st2.kind === 'signal') {
        context.globalAlpha = pulse;
        context.fillStyle = st2.kind === 'signal' ? '#f2c94c' : '#e8862e';
        context.beginPath();
        context.arc(p.x, p.y, st2.kind === 'signal' ? 4 : 3, 0, Math.PI * 2);
        context.fill();
        context.globalAlpha = 1;
      } else if (st2.kind === 'bench') {
        context.fillStyle = '#a8763e';
        context.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
    }
    // Wolves at night: red dots.
    if (darknessOf(state) > 0.5) {
      for (const w of arr(state.wolves)) {
        if (!w) continue;
        const p = toMap(num(w.x, 0), num(w.y, 0));
        context.fillStyle = w.kind === 'alpha' ? '#ff4d3d' : '#e5534b';
        context.fillRect(p.x - 1, p.y - 1, 3, 3);
      }
    }
    // Player arrow, rotated by facing (iso screen angle).
    const pp = toMap(px, py);
    const facing = facingRadians(player);
    const fdx = Math.cos(facing) - Math.sin(facing);
    const fdy = (Math.cos(facing) + Math.sin(facing)) * 0.5;
    context.save();
    context.translate(pp.x, pp.y);
    context.rotate(Math.atan2(fdy, fdx) + Math.PI / 2);
    context.fillStyle = '#ffffff';
    context.beginPath();
    context.moveTo(0, -6);
    context.lineTo(4, 5);
    context.lineTo(-4, 5);
    context.closePath();
    context.fill();
    context.restore();
    context.restore();
    // Diamond border.
    context.strokeStyle = '#57648a';
    context.lineWidth = 2;
    diamondPath(cx, cy, hw + 2, hh + 2);
    context.stroke();
  }

  function drawBanner(state) {
    const b = state && typeof state.banner === 'object' && state.banner !== null ? state.banner : null;
    if (!b || !b.text) return;
    const t = num(b.t, 0);
    if (t <= 0) return;
    // World t counts DOWN from ~4: full alpha, fade out in the last 0.6 s.
    const a = clamp01(t / 0.6);
    const msg = String(b.text);
    const w = Math.min(680, 44 + msg.length * 9.4);
    const x = (VIEW.width - w) / 2;
    const y = state && state.deepWarning === true ? 152 : 122;
    context.globalAlpha = a;
    context.fillStyle = '#0c0f18';
    context.fillRect(x + 3, y + 3, w, 34);
    context.fillStyle = 'rgba(30, 22, 48, 0.95)';
    context.fillRect(x, y, w, 34);
    context.strokeStyle = '#b678e0';
    context.lineWidth = 2;
    context.strokeRect(x + 1, y + 1, w - 2, 32);
    text(msg, VIEW.width / 2, y + 22, 16, '#e8b4ff', 'center', true);
    if (b.sub) text(b.sub, VIEW.width / 2, y + 46, 13, '#eef1f5', 'center');
    context.globalAlpha = 1;
  }

  function drawDawnSummary(state) {
    const d = state && typeof state.dawnSummary === 'object' && state.dawnSummary !== null ? state.dawnSummary : null;
    if (!d) return;
    let lines;
    if (Array.isArray(d.lines)) {
      lines = d.lines;
    } else {
      lines = [
        `Night ${num(d.night, 0)} survived`,
        `Wolf friends: ${num(d.friends, 0)}   ·   Stones read: ${num(d.stonesRead, 0)} / 5`,
        `Score: ${num(d.score, 0)}`,
        `Next: ${d.nextGoal || 'Build the signal fire and be rescued'}`,
      ];
    }
    const w = 480;
    const h = 92 + lines.length * 24;
    const x = (VIEW.width - w) / 2;
    const y = (VIEW.height - h) / 2;
    panel(x, y, w, h);
    text(d.title || 'Dawn breaks', VIEW.width / 2, y + 44, 26, '#f2c94c', 'center', true);
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], VIEW.width / 2, y + 78 + i * 24, 16, '#c8d0dc', 'center');
    }
  }

  // -- Screens ------------------------------------------------------------------
  function drawPixelFlame(cx, cy, size, flick) {
    const layers = [
      { h: 1.0, w: 0.42, color: '#e8862e' },
      { h: 0.72, w: 0.30, color: '#f2c94c' },
      { h: 0.45, w: 0.18, color: '#fdf3c8' },
    ];
    for (const layer of layers) {
      context.fillStyle = layer.color;
      const h = size * layer.h * (1 + flick * 0.12);
      const w = size * layer.w;
      context.beginPath();
      context.moveTo(cx, cy);
      context.bezierCurveTo(cx - w, cy - h * 0.35, cx - w * 0.7, cy - h * 0.75, cx + flick * size * 0.06, cy - h);
      context.bezierCurveTo(cx + w * 0.7, cy - h * 0.75, cx + w, cy - h * 0.35, cx, cy);
      context.closePath();
      context.fill();
    }
    // Ember sparks above the flame.
    context.fillStyle = '#ffb347';
    context.fillRect(cx - 12, cy - size - 6 + Math.sin(clock * 5) * 2, 2, 2);
    context.fillRect(cx + 8, cy - size - 12 + Math.cos(clock * 6) * 2, 2, 2);
  }

  function drawTitle(state, best) {
    drawWorld(state);
    context.fillStyle = 'rgba(8, 10, 20, 0.42)';
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    const flick = Math.sin(clock * 8) * 0.5 + Math.sin(clock * 19) * 0.5;
    drawPixelFlame(VIEW.width / 2, 190, 64, flick);
    // Hard-shadow title + gold underline.
    context.font = font(62, true);
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.fillStyle = '#0c0f18';
    context.fillText('EMBER ISLE', VIEW.width / 2 + 5, 272 + 5);
    context.fillStyle = '#f2f0e4';
    context.fillText('EMBER ISLE', VIEW.width / 2, 272);
    context.fillStyle = '#f2c94c';
    context.fillRect(VIEW.width / 2 - 130, 288, 260, 4);
    const w = 980;
    const h = 238;
    const x = (VIEW.width - w) / 2;
    const y = 312;
    panel(x, y, w, h, 'rgba(14, 18, 30, 0.88)');
    context.fillStyle = '#f2ead8';
    context.font = font(16, false);
    context.textAlign = 'center';
    const story = [
      'You wake on a wild island with nothing but a lantern — and the lantern is alive.',
      'Feed your Ember wood (Q). By its light, read the five old stones and learn the way home.',
      'Wolves hunt at night — fire keeps them back, or offer one berries (F) and it will fight beside you.',
      'Read 3 memories, build the signal fire (4), and be rescued at nightfall.',
      'Build a workbench (3) and craft an Ember Hatchet (5) and a Thorn Cloak (6); deeper parts of the isle',
      'pay more — and the Grey Alpha hunts from the second night.',
      'Follow the Goals list (top left) — each goal is +10, and the island throws a surprise at you about once a minute.',
      'WASD move · Shift sprint · Click chop / fight · E eat · C cook by the fire · 1 campfire · 2 shelter · 3 bench',
      '4 signal · 5 hatchet · 6 cloak · 7 torch · 8 trap · Q feed Ember · F befriend wolf · M map · N mute · P pause',
    ];
    for (let i = 0; i < story.length; i += 1) {
      context.fillText(story[i], VIEW.width / 2, y + 32 + i * 21);
    }
    if (best > 0) text(`Best score ${best}`, VIEW.width / 2, y + h - 12, 13, '#c8a24a', 'center', true);
    const blink = Math.floor(clock * 1.6) % 2 === 0;
    if (blink) text('Press Space or click to start — survive, remember, and signal for home', VIEW.width / 2, 648, 18, '#f2c94c', 'center', true);
  }

  function drawPause() {
    context.fillStyle = 'rgba(8, 10, 20, 0.55)';
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    const w = 420;
    const h = 150;
    panel((VIEW.width - w) / 2, (VIEW.height - h) / 2, w, h);
    text('PAUSED', VIEW.width / 2, VIEW.height / 2 - 8, 34, '#eef1f5', 'center', true);
    text('The island waits. Press P to resume.', VIEW.width / 2, VIEW.height / 2 + 30, 16, '#8b93a3', 'center');
  }

  function summaryLines(state, best) {
    const s = state && typeof state.summary === 'object' && state.summary !== null ? state.summary : EMPTY_OBJ;
    const nights = num(state.nightsSurvived, num(s.nights, 0));
    const friends = num(state.friends, num(s.friends, 0));
    const stones = num(state.stonesRead, num(s.stones, 0));
    const events = num(state.eventsSeen, num(s.events, 0));
    const goalsDone = arr(state.goals).filter((g) => g && g.done).length || num(s.goalsDone, 0);
    const goalsTotal = arr(state.goals).length || 8;
    const score = num(state.score, 0);
    return [
      `You survived ${nights} ${nights === 1 ? 'night' : 'nights'}  ·  Score ${score}  ·  Best ${Math.max(score, num(best, 0))}`,
      `Memories read ${stones}/5  ·  Gathered ${num(state.woodGathered, 0)} times  ·  Built ${arr(state.structures).length} structures`,
      `Goals ${goalsDone}/${goalsTotal}  ·  Wolf friends ${friends}  ·  Island events ${events}`,
    ];
  }

  function drawOver(state, best) {
    drawWorld(state);
    context.fillStyle = 'rgba(8, 10, 20, 0.62)';
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    const flick = Math.sin(clock * 8) * 0.5 + Math.sin(clock * 19) * 0.5;
    drawPixelFlame(VIEW.width / 2, 218, 58, flick);
    const lines = summaryLines(state, best);
    const w = 980;
    const h = 200;
    const x = (VIEW.width - w) / 2;
    const y = 300;
    context.font = font(52, true);
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.fillStyle = '#0c0f18';
    context.fillText('THE ISLE CLAIMS YOU', VIEW.width / 2 + 4, 278 + 4);
    context.fillStyle = '#f2f0e4';
    context.fillText('THE ISLE CLAIMS YOU', VIEW.width / 2, 278);
    context.fillStyle = '#f2c94c';
    context.fillRect(VIEW.width / 2 - 110, 292, 220, 4);
    panel(x, y, w, h, 'rgba(14, 18, 30, 0.88)');
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], VIEW.width / 2, y + 44 + i * 26, 16, '#f2ead8', 'center');
    }
    const story = state && typeof state.runStory === 'string' && state.runStory ? state.runStory : '';
    if (story) text(story, VIEW.width / 2, y + 44 + lines.length * 26 + 6, 15, '#c8d0dc', 'center');
    if (state && state.newBest === true) {
      text('★ NEW BEST! ★', VIEW.width / 2, y + h - 26, 20, '#f2c94c', 'center', true);
    }
    const blink = Math.floor(clock * 1.6) % 2 === 0;
    if (blink) text('Press Space or click to try again', VIEW.width / 2, 648, 18, '#f2c94c', 'center', true);
  }

  function drawWin(state, best) {
    // Dawn sky over the sea, rescue ship turning toward the island.
    const grad = context.createLinearGradient(0, 0, 0, VIEW.height);
    grad.addColorStop(0, '#f2a541');
    grad.addColorStop(0.45, '#e88b6a');
    grad.addColorStop(0.7, '#3a5a7a');
    grad.addColorStop(1, '#12283f');
    context.fillStyle = grad;
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    const sunPulse = 1 + Math.sin(clock * 1.2) * 0.02;
    context.fillStyle = '#fdf3c8';
    context.beginPath();
    context.arc(VIEW.width / 2, 250, 46 * sunPulse, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = 'rgba(253, 243, 200, 0.25)';
    context.beginPath();
    context.arc(VIEW.width / 2, 250, 90, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#1b3a5c';
    context.fillRect(0, 420, VIEW.width, VIEW.height - 420);
    context.fillStyle = 'rgba(190, 225, 255, 0.12)';
    for (let i = 0; i < 8; i += 1) {
      const wy = 440 + i * 32;
      const wx = ((i * 211 + clock * 20) % 1280) - 100;
      context.fillRect(wx, wy, 90, 3);
    }
    const ship = state && typeof state.ship === 'object' && state.ship !== null ? state.ship : EMPTY_OBJ;
    const prog = clamp01(num(ship.progress, 0.85));
    const shipX = lerp(980, 640, prog);
    const shipY = 470 + Math.sin(clock * 1.4) * 3;
    const bob = Math.sin(clock * 1.4) * 2;
    context.save();
    context.translate(shipX, shipY + bob);
    context.fillStyle = '#5a3a22';
    context.beginPath();
    context.moveTo(-70, 0);
    context.lineTo(70, 0);
    context.lineTo(50, 22);
    context.lineTo(-46, 22);
    context.closePath();
    context.fill();
    context.fillStyle = '#7a5230';
    context.fillRect(-70, 0, 140, 4);
    context.fillStyle = '#3a2c14';
    context.fillRect(-3, -78, 5, 78);
    context.fillRect(38, -58, 4, 58);
    context.fillStyle = '#f2f0e4';
    context.beginPath();
    context.moveTo(2, -76);
    context.lineTo(2, -18);
    context.lineTo(44, -18);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(-2, -76);
    context.lineTo(-2, -18);
    context.lineTo(-40, -18);
    context.closePath();
    context.fill();
    context.fillStyle = '#f2f0e4';
    context.beginPath();
    context.moveTo(42, -56);
    context.lineTo(42, -14);
    context.lineTo(68, -14);
    context.closePath();
    context.fill();
    context.fillStyle = '#f2c94c';
    context.beginPath();
    context.moveTo(2, -78);
    context.lineTo(24, -72);
    context.lineTo(2, -66);
    context.closePath();
    context.fill();
    context.restore();
    context.fillStyle = '#193c3e';
    context.beginPath();
    context.moveTo(0, 720);
    context.lineTo(0, 560);
    context.lineTo(120, 500);
    context.lineTo(260, 560);
    context.lineTo(320, 720);
    context.closePath();
    context.fill();
    // Two small pines on the island hill.
    for (const [tx, ty, s] of [[118, 500, 1], [196, 528, 0.8]]) {
      context.fillStyle = '#5a3a22';
      context.fillRect(tx - 2, ty - 10 * s, 4, 10 * s);
      context.fillStyle = '#3e8948';
      context.beginPath();
      context.moveTo(tx - 14 * s, ty - 8 * s);
      context.lineTo(tx, ty - 30 * s);
      context.lineTo(tx + 14 * s, ty - 8 * s);
      context.closePath();
      context.fill();
      context.fillStyle = '#265c2e';
      context.beginPath();
      context.moveTo(tx - 10 * s, ty - 22 * s);
      context.lineTo(tx, ty - 40 * s);
      context.lineTo(tx + 10 * s, ty - 22 * s);
      context.closePath();
      context.fill();
    }

    textOutlined('RESCUED AT DAWN', VIEW.width / 2, 118, 44, '#f2c94c', 'center', true);
    textOutlined('The ship turns toward your light. Mara would be proud.', VIEW.width / 2, 154, 17, '#eef1f5', 'center');
    const lines = summaryLines(state, best);
    const w = 980;
    const h = 170;
    const x = (VIEW.width - w) / 2;
    const y = 196;
    panel(x, y, w, h, 'rgba(14, 18, 30, 0.88)');
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], VIEW.width / 2, y + 46 + i * 26, 16, '#f2ead8', 'center');
    }
    const story = state && typeof state.runStory === 'string' && state.runStory ? state.runStory : '';
    if (story) text(story, VIEW.width / 2, y + 46 + lines.length * 26 + 4, 15, '#c8d0dc', 'center');
    if (state && state.newBest === true) {
      text('★ NEW BEST! ★', VIEW.width / 2, y + h - 24, 20, '#f2c94c', 'center', true);
    }
    const blink = Math.floor(clock * 1.6) % 2 === 0;
    if (blink) textOutlined('PRESS SPACE TO PLAY AGAIN', VIEW.width / 2, 660, 18, '#f2c94c', 'center', true);
  }

  // -- Main entry ---------------------------------------------------------------
  /** Paint one frame: the world, then the HUD or a panel for the screen. */
  function draw(state, screen, best) {
    if (!state || typeof state !== 'object') state = EMPTY_OBJ;
    const now = performance.now() / 1000;
    if (lastNow === 0) lastNow = now;
    const dt = Math.min(now - lastNow, 0.1);
    clock += dt;
    lastNow = now;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#0e1420';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    context.imageSmoothingEnabled = false;
    if (screen === SCREEN_TITLE) {
      drawTitle(state, num(best, 0));
      return;
    }
    if (screen === SCREEN_WIN || (screen === SCREEN_OVER && (state.outcome === 'won' || state.won === true))) {
      drawWin(state, num(best, 0));
      return;
    }
    drawWorld(state);
    if (screen === SCREEN_PLAY || screen === SCREEN_PAUSED) {
      drawVitals(state, num(best, 0));
      drawGoalsAndQuest(state);
      drawDayPanel(state);
      drawEventBar(state);
      drawInventoryPanel(state);
      drawHintBar(state);
      drawPrompt(state);
      drawHotbar(state);
      drawMinimap(state);
      drawBanner(state);
      drawDawnSummary(state);
    }
    if (screen === SCREEN_PAUSED) drawPause();
    else if (screen === SCREEN_OVER) drawOver(state, num(best, 0));
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw };
}
