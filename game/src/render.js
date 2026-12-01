// Ember Isle v2 — 2.5D isometric renderer. Drawing only: world state in,
// pixels out. No rules, no network, no image files. Hand-built pixel art:
// 2-3 px detail, dark outlines, two-tone shading.
// ISO (shared with input.js): screenX = wx - wy, screenY = (wx + wy) / 2,
// camera on the keeper at logical (640, 400); inverse wx = (sx + 2*sy) / 2,
// wy = (2*sy - sx) / 2. One 32-unit tile draws as a 64x32 diamond; the
// camera lerps to the keeper. shotZoom (state) pulls it out for staged
// shots. State contract mirrors world.js (defensive reads); island centre
// 1700,1700, edge 1630, Meadow < 740, Wildwood < 1350; state.island wins.
// ---------------------------------------------------------------------------
import { BUILD, COSTS } from './config.js';
import { nextUndoneGoal } from './world.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';
export const SCREEN_WIN = 'win';

export const VIEW = { width: 1280, height: 720 };
export const TILE = 32;
export const DAY_LENGTH = 180;

export const ZONE = {
  meadow: { light: '#6fc45e', base: '#5cb848', dark: '#489a36', deep: '#3b8030', edge: '#326e26' },
  wildwood: { light: '#4c9a55', base: '#3e8948', dark: '#2f6e39', deep: '#265c2e', edge: '#1e4d24' },
  deep: { light: '#215055', base: '#193c3e', dark: '#122b2d', deep: '#0e2224', edge: '#0a1a1c' },
};
export const SEA = { deep: '#12283f', base: '#1b3a5c', light: '#24507a', foam: '#9fc4e0', sand: '#d8c58f' };
export const SHADOW = 'rgba(88, 52, 140, 0.38)'; // violet ground shadow

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const M = Math;
const PIXEL_FONT = '"Courier New", ui-monospace, monospace';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Blend two hex colours (Batch T): t is quantised to 0.1 steps and the
 *  result cached, so the ground loop can lerp hundreds of tiles a frame
 *  without re-parsing hex every time. */
const _lerpCache = new Map();
function lerpColor(a, b, t) {
  const tq = Math.round(clamp01(t) * 10) / 10;
  const key = `${a}|${b}|${tq}`;
  const hit = _lerpCache.get(key);
  if (hit) return hit;
  const pa = [1, 3, 5].map((i) => Number.parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => Number.parseInt(b.slice(i, i + 2), 16));
  const out = `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * tq)).join(',')})`;
  if (_lerpCache.size > 400) _lerpCache.clear();
  _lerpCache.set(key, out);
  return out;
}

/** Smoothstep for transition bands: eases the gradient so the middle of
 *  the band blends fastest and the edges feather out. */
const smooth = (t) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** Deterministic 0..1 hash of tile coords + seed, for tile decor. */
function hash2(x, y, seed) {
  let h = (M.imul(x | 0, 374761393) + M.imul(y | 0, 668265263) + M.imul(seed | 0, 974634211)) | 0;
  h = M.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** '8 wood · 5 stone' from a COSTS entry; '' when missing. */
function costStr(c) {
  if (!c || typeof c !== 'object') return '';
  const short = { glowdust: 'glow' }; // inventory calls it Glow too
  return Object.keys(c).map((k) => `${c[k]} ${short[k] || k}`).join(' · ');
}
function afford(c, inv) {
  if (!c || typeof c !== 'object') return false;
  return Object.keys(c).every((k) => num(inv[k], 0) >= c[k]);
}

function num(v, d) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
function arr(v) {
  return Array.isArray(v) ? v : EMPTY_ARR;
}
const EMPTY_ARR = [];
const EMPTY_OBJ = {};

export function isoUnproject(sx, sy) {
  return { x: (sx + sy * 2) / 2, y: (sy * 2 - sx) / 2 };
}

/** Island geometry in world units; defaults match config.js. */
function islandOf(state) {
  const isl = state && typeof state.island === 'object' && state.island !== null ? state.island : EMPTY_OBJ;
  return {
    cx: num(isl.cx, 1700),
    cy: num(isl.cy, 1700),
    radius: num(isl.radius, 1630),
    meadowR: num(isl.meadowR, 740),
    wildwoodR: num(isl.wildwoodR, 1350),
  };
}

export function zoneAt(x, y, island) {
  const dx = x - island.cx;
  const dy = y - island.cy;
  const d = M.sqrt(dx * dx + dy * dy);
  if (d < island.meadowR) return 'meadow';
  if (d < island.wildwoodR) return 'wildwood';
  // The west beach reads as meadow whatever its radius (world.js zoneAt).
  if (d > island.wildwoodR && M.abs(M.abs(M.atan2(dy, dx)) - M.PI) < 1.0) return 'meadow';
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
    meat: num(inv.meat, 0),
    glowdust: num(inv.glowdust, 0),
    root: num(inv.root, 0),
    spores: num(inv.spores, 0),
    wisp: num(inv.wisp, 0),
    wing: num(inv.wing, 0),
    shell: num(inv.shell, 0),
    crabmeat: num(inv.crabmeat, 0),
    shroom: num(inv.shroom, 0),
    fang: num(inv.fang, 0),
    heart: num(inv.heart, 0),
    herb: num(inv.herb, 0),
    resin: num(inv.resin, 0),
    shard: num(inv.shard, 0),
    salve: num(inv.salve, 0),
    fish: num(inv.fish, 0),
    eel: num(inv.eel, 0),
    koi: num(inv.koi, 0),
    pearl: num(inv.pearl, 0),
  };
}

/** 'meadow' | 'wildwood' | 'deep' from the zone name or the position. */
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

/** The starter quest: state.starter, state.quest as fallback. */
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

/** Player facing as ground-plane radians (world stores 1 | -1). */
function facingRadians(player) {
  const f = num(player ? player.facing : undefined, 0);
  if (f === 1 || f === -1) return f > 0 ? 0 : M.PI;
  return f;
}

/** Chop / attack animation 0..1, from attackT / gatherT (0.45). */
function chopAnimOf(player) {
  const direct = num(player ? player.chopAnim : undefined, NaN);
  if (!Number.isNaN(direct)) return clamp01(direct);
  const attack = num(player ? player.attackT : undefined, 0);
  const gather = num(player ? player.gatherT : undefined, 0);
  return clamp01(M.max(attack, gather) / 0.45);
}

/** Darkness 0..1: phase is authoritative, timeOfDay the fallback. */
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
    // Seconds in the 180 s day: day 0-100, dusk 100-115, night 115-165, dawn 165-180.
    if (tod < 100) return 0.06;
    if (tod < 115) return lerp(0.06, 0.8, (tod - 100) / 15);
    if (tod < 165) return 0.8;
    return lerp(0.8, 0.06, (tod - 165) / 15);
  }
  // 0..1 fraction fallback: 0 dawn, 0.25 noon, 0.5 dusk, 0.75 midnight.
  const c = M.cos((tod - 0.25) * M.PI * 2);
  return 1 - clamp01((c + 0.55) / 1.55);
}

/** Phase name for the HUD. */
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

/** timeOfDay as a 0..1 day fraction, whatever shape it is stored in. */
function dayFractionOf(state) {
  const tod = num(state ? state.timeOfDay : undefined, 0.25);
  return tod > 1 ? clamp01(tod / DAY_LENGTH) : clamp01(tod);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const W = VIEW.width; // logical view: 1280x720
  const H = VIEW.height;
  const view = { scale: 1, x: 0, y: 0 };
  const light = document.createElement('canvas');
  light.width = 640;
  light.height = 360;
  const lightCtx = light.getContext('2d');
  const cam = { x: 0, y: 0, snapped: false };
  let clock = 0;
  let zoom = 1; // shot zoom (state.shotZoom): 1 in play, <1 to pull the shore in frame
  let lastNow = 0;
  const fonts = new Map();
  const drawList = [];
  const exploredMine = new Set();
  let exploredSeed = -1;
  const wolfFlash = new Map();
  let lastInvuln = 0;
  let keeperFlash = 0;
  const ambient = [];
  for (let i = 0; i < 48; i += 1) {
    ambient.push({ active: false, kind: 'smoke', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 2 });
  }
  let ambientTimer = 0;

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = M.max(1, M.round(window.innerWidth * ratio));
    const height = M.max(1, M.round(window.innerHeight * ratio));
    canvas.width = width;
    canvas.height = height;
    view.scale = M.min(width / W, height / H);
    view.x = (width - W * view.scale) / 2;
    view.y = (height - H * view.scale) / 2;
  }

  function font(size, pixel) {
    const key = size + (pixel ? 'p' : '');
    if (!fonts.has(key)) fonts.set(key, `bold ${size}px ${pixel ? PIXEL_FONT : FONT}`);
    return fonts.get(key);
  }

  function fill(c) { ctx.fillStyle = c; }
  function rect(x, y, w, h) { ctx.fillRect(x, y, w, h); }

  function text(value, x, y, size, color, align, pixel) {
    ctx.font = font(size, pixel);
    fill(color);
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(value), x, y);
  }

  function textOutlined(value, x, y, size, color, align, pixel) {
    ctx.font = font(size, pixel);
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = M.max(2, size / 7);
    ctx.strokeStyle = '#0c0f18';
    ctx.lineJoin = 'round';
    ctx.strokeText(String(value), x, y);
    fill(color);
    ctx.fillText(String(value), x, y);
  }

  /** Wrap a string into lines of at most n chars, on word boundaries. */
  function wrapLines(str, n) {
    const words = String(str).split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      if (line && line.length + 1 + w.length > n) { lines.push(line); line = w; }
      else line = line ? `${line} ${w}` : w;
    }
    if (line) lines.push(line);
    return lines;
  }

  /** Chunky dark panel: hard shadow, rivets, thin light border. */
  /** The one magic frame every panel, slot and button shares: an
   *  antique dark fill, a 2 px gold rune border, a 1 px violet inner
   *  line, and gold gem diamonds on the corners (skipped on small
   *  panels, where they would crowd the edge). Ember-fantasy, pixel
   *  art, readable at a glance. */
  function panel(x, y, w, h, bg) {
    fill('#0c0f18');
    rect(x + 3, y + 4, w, h);
    fill(bg || 'rgba(22, 27, 42, 0.94)');
    rect(x, y, w, h);
    ctx.strokeStyle = '#c8a24a';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.strokeStyle = 'rgba(182, 120, 224, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 4.5, y + 4.5, w - 9, h - 9);
    if (w >= 80 && h >= 40) {
      fill('#f2c94c');
      for (const [gx, gy] of [[x + 1, y + 1], [x + w - 1, y + 1], [x + 1, y + h - 1], [x + w - 1, y + h - 1]]) {
        diamondPath(gx, gy, 4, 4);
        ctx.fill();
      }
    }
  }

  /** A square hotbar slot in the same rune idiom: dark fill, gold
   *  border when usable, grey when not, and a bright gold glow + gem
   *  corners when selected (the equipped weapon, or the open build
   *  panel's hammer). */
  function runeSlot(x, y, s, mode) {
    const sel = mode === 'selected';
    const can = mode === 'can' || sel;
    if (sel) {
      fill('rgba(242, 201, 76, 0.22)');
      rect(x - 3, y - 3, s + 6, s + 6);
    }
    fill('#0c0f18');
    rect(x + 2, y + 3, s, s);
    fill(can ? 'rgba(38, 46, 66, 0.96)' : 'rgba(22, 27, 42, 0.9)');
    rect(x, y, s, s);
    ctx.strokeStyle = sel ? '#f2c94c' : can ? '#c8a24a' : '#3a4560';
    ctx.lineWidth = sel || can ? 2 : 1;
    ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
    ctx.strokeStyle = can ? 'rgba(182, 120, 224, 0.55)' : 'rgba(87, 100, 138, 0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 4.5, y + 4.5, s - 9, s - 9);
    if (sel) {
      fill('#f2c94c');
      for (const [gx, gy] of [[x + 1, y + 1], [x + s - 1, y + 1], [x + 1, y + s - 1], [x + s - 1, y + s - 1]]) {
        diamondPath(gx, gy, 3, 3);
        ctx.fill();
      }
    }
  }

  /** Orange-brown starter-quest panel: panel + orange top edge. */
  function questPanel(x, y, w, h) {
    panel(x, y, w, h, 'rgba(146, 90, 32, 0.94)');
    fill('#e8a34c');
    rect(x, y, w, 3);
  }

  function diamondPath(cx, cy, hw, hh) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
  }

  /** Camera focus in iso space; snaps on a big jump (spawn / staging). */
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
      x: W / 2 + (x - y - cam.x) * zoom,
      y: 400 + ((x + y) * 0.5 - cam.y) * zoom,
    };
  }

  /** Logical view coords -> world ground coords, live smoothed
   *  camera (the exact inverse of worldToScreen, so clicks land exactly
   *  where the frame shows them, even while the camera is catching up). */
  function screenToWorld(sx, sy) {
    return isoUnproject((sx - W / 2) / zoom + cam.x, (sy - 400) / zoom + cam.y);
  }

  function drawGround(state, island, seed, dark) {
    const seaGrad = ctx.createLinearGradient(0, 0, 0, H);
    seaGrad.addColorStop(0, dark > 0.5 ? '#0d1f33' : SEA.base);
    seaGrad.addColorStop(1, dark > 0.5 ? '#0a1826' : SEA.deep);
    fill(seaGrad);
    rect(0, 0, W, H);
    fill(dark > 0.5 ? 'rgba(120, 170, 220, 0.05)' : 'rgba(190, 225, 255, 0.08)');
    for (let i = 0; i < 12; i += 1) {
      const wy = ((i * 97 + clock * 12) % 760) - 20;
      const wx = (i * 173 + clock * 7) % 1280;
      rect(wx, wy, 70, 3);
      rect(wx + 40, wy + 8, 40, 2);
    }

    const hw = W / 2 / zoom;
    const hh = H / 2 / zoom;
    const corners = [
      isoUnproject(-hw + cam.x, -hh + cam.y),
      isoUnproject(hw + cam.x, -hh + cam.y),
      isoUnproject(-hw + cam.x, hh + cam.y),
      isoUnproject(hw + cam.x, hh + cam.y),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      minX = M.min(minX, c.x);
      maxX = M.max(maxX, c.x);
      minY = M.min(minY, c.y);
      maxY = M.max(maxY, c.y);
    }
    const minTx = M.floor(minX / TILE) - 1;
    const maxTx = M.ceil(maxX / TILE) + 1;
    const minTy = M.floor(minY / TILE) - 1;
    const maxTy = M.ceil(maxY / TILE) + 1;
    for (let ty = minTy; ty <= maxTy; ty += 1) {
      for (let tx = minTx; tx <= maxTx; tx += 1) {
        const wx = tx * TILE;
        const wy = ty * TILE;
        const cx = wx + TILE / 2;
        const cy = wy + TILE / 2;
        const dx = cx - island.cx;
        const dy = cy - island.cy;
        const dist = M.sqrt(dx * dx + dy * dy);
        if (dist > island.radius + TILE) continue;
        const s = worldToScreen(cx, cy);
        if (s.x < -40 || s.x > W + 40 || s.y < -40 || s.y > H + 40) continue;
        const zone = zoneAt(cx, cy, island);
        const pal = ZONE[zone];
        const v = hash2(tx, ty, seed);
        const shore = dist > island.radius - TILE * 0.9;
        // The west beach: a sand band 120-240 px deep on the western
        // shore, its inner edge wavy (hash noise) so the sand melts
        // into the grass instead of cutting it.
        const westDist = M.abs(M.abs(M.atan2(dy, dx)) - M.PI);
        const beachEdge = island.radius - 240 + hash2(tx, ty, seed + 7) * 120;
        // --- Smooth transitions (Batch T): no hard cut lines anywhere.
        // The tile base is one gradient, built in layers:
        //  (a) zone rings: within 48 px of a ring boundary the base
        //      lerps toward the neighbouring zone (Meadow<->Wildwood,
        //      Wildwood<->Deep), smoothstepped so the edges feather;
        //  (b) the beach: a 64 px gradient across the wavy sand edge
        //      (grass -> sand), not a binary flip;
        //  (c) the coast fringe: every shore, not just the west beach,
        //      gets a sandy fringe fading in over the last 48 px;
        //  (d) wet sand: the rim darkens toward the waterline.
        let base = pal.base;
        let decorZone = zone;
        const band = 48;
        const ringBlend = (ringR, inner, outer) => {
          if (M.abs(dist - ringR) >= band) return;
          const t = smooth((dist - (ringR - band)) / (2 * band));
          base = lerpColor(ZONE[inner].base, ZONE[outer].base, t);
          if (hash2(tx, ty, seed + 41) < t) decorZone = outer;
        };
        ringBlend(island.meadowR, 'meadow', 'wildwood');
        ringBlend(island.wildwoodR, 'wildwood', 'deep');
        const beachT = !shore && westDist < 1.0 ? clamp01((dist - beachEdge + 32) / 64) : 0;
        const beach = beachT > 0.5;
        if (beachT > 0) base = lerpColor(base, SEA.sand, beachT);
        if (!shore && beachT < 1) {
          const fringeT = clamp01((dist - (island.radius - TILE * 0.9 - 48)) / 48);
          if (fringeT > 0) base = lerpColor(base, SEA.sand, fringeT * 0.7);
        }
        if (shore) {
          const wetT = clamp01((dist - (island.radius - 48)) / 48);
          base = lerpColor(SEA.sand, '#a68f60', wetT);
        }
        // One base tone per zone; faint washes only, no grid. Slightly
        // oversized so antialiased edges overlap: no dark seams.
        diamondPath(s.x, s.y, TILE + 1, TILE / 2 + 0.5);
        fill(base);
        ctx.fill();
        if (beach) {
          ctx.globalAlpha = 0.06 * beachT;
          fill('#b8a06a');
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (!shore && !beach) {
          const p = hash2(tx >> 1, ty >> 1, seed);
          ctx.globalAlpha = v > 0.6 ? 0.05 : 0.04;
          fill(v > 0.6 ? pal.light : pal.dark);
          ctx.fill();
          ctx.globalAlpha = 0.04;
          fill(p > 0.5 ? pal.light : pal.dark);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        drawTileDecor(s.x, s.y, tx, ty, decorZone, seed, shore || beach);
      }
    }
    fill('rgba(220, 235, 245, 0.35)');
    const foamPhase = M.floor(clock * 2);
    for (let i = 0; i < 10; i += 1) {
      const a = hash2(i, foamPhase, seed) * M.PI * 2;
      const r = island.radius + 6 + hash2(i, foamPhase + 3, seed) * 18;
      const wx = island.cx + M.cos(a) * r;
      const wy = island.cy + M.sin(a) * r;
      const s = worldToScreen(wx, wy);
      if (s.x < 0 || s.x > W || s.y < 0 || s.y > H) continue;
      rect(s.x - 6, s.y - 1, 12, 2);
    }
    // The beach surf: a second, denser foam line lapping the west sand,
    // its dashes drifting along the shore with the clock.
    fill('rgba(240, 244, 248, 0.5)');
    for (let i = 0; i < 8; i += 1) {
      const a = M.PI + (hash2(i, foamPhase, seed + 11) - 0.5) * 1.8;
      const r = island.radius + 2 + ((clock * 6 + i * 23) % 14);
      const wx = island.cx + M.cos(a) * r;
      const wy = island.cy + M.sin(a) * r;
      const s = worldToScreen(wx, wy);
      if (s.x < 0 || s.x > W || s.y < 0 || s.y > H) continue;
      rect(s.x - 8, s.y - 1, 16, 2);
    }
  }

  /** Per-tile detail: speckles, grass, flowers, pebbles, mushrooms. */
  function drawTileDecor(sx, sy, tx, ty, zone, seed, shore) {
    if (shore) {
      const d = hash2(tx * 5 + 1, ty * 7 + 1, seed);
      fill('#b8a06a');
      rect(sx - 10 + d * 20, sy - 4, 2, 2);
      rect(sx + 4 - d * 8, sy + 4, 2, 2);
      if (d > 0.7) {
        fill('#f2f0e4');
        rect(sx - 4 + d * 8, sy - 6, 3, 2);
      }
      return;
    }
    const d1 = hash2(tx * 3 + 1, ty * 5 + 2, seed);
    const d2 = hash2(tx * 7 + 4, ty * 3 + 9, seed);
    const d3 = hash2(tx * 11 + 7, ty * 13 + 5, seed);
    const d4 = hash2(tx * 17 + 3, ty * 19 + 11, seed);
    if (zone === 'meadow') {
      fill('#8be06e');
      rect(sx - 14 + d1 * 28, sy - 6 + d2 * 12, 2, 2);
      fill('#a5ec85');
      rect(sx - 4 + d3 * 12, sy - 2 + d4 * 6, 2, 2);
      fill('#4da63a');
      rect(sx + 6 - d2 * 12, sy + 2, 2, 2);
    } else if (zone === 'wildwood') {
      fill('#5fae63');
      rect(sx - 14 + d1 * 28, sy - 6 + d2 * 12, 2, 2);
      fill('#2f6e39');
      rect(sx + 2 - d3 * 10, sy + 2, 2, 2);
      fill('#79bd6e');
      rect(sx - 4 + d4 * 12, sy - 2, 2, 2);
    } else {
      fill('#2a6a70');
      rect(sx - 14 + d1 * 28, sy - 6 + d2 * 12, 2, 2);
      fill('#0e2224');
      rect(sx + 2 - d3 * 10, sy + 2, 2, 2);
      fill('#3e7a80');
      rect(sx - 4 + d4 * 12, sy - 2, 2, 2);
    }
    if (d4 > 0.55) {
      ctx.globalAlpha = 0.10;
      fill(zone === 'deep' ? '#0e2224' : zone === 'wildwood' ? '#265c2e' : '#3f8f31');
      rect(sx - 16 + d1 * 20, sy - 6 + d2 * 8, 11, 4);
      ctx.globalAlpha = 1;
    }
    if (zone !== 'deep' && d1 > 0.3) {
      fill(zone === 'meadow' ? '#3f8f31' : '#265c2e');
      rect(sx - 12 + d2 * 24, sy - 8, 1, 4);
      rect(sx - 8 + d2 * 24, sy - 10, 1, 3);
      if (d3 > 0.5) rect(sx + 4 + d4 * 12, sy - 8, 1, 3);
      if (d1 > 0.82) rect(sx + 31, sy - 2, 1, 4); // tuft on the seam
    }
    if (zone === 'deep' && d1 > 0.45) {
      fill('#0a1a1c');
      rect(sx - 12 + d2 * 24, sy - 8, 1, 4);
      rect(sx - 6 + d3 * 16, sy - 10, 1, 3);
    }
    if (zone === 'meadow' && d2 < 0.14) {
      fill(d2 < 0.05 ? '#f2e3a0' : d2 < 0.09 ? '#e88bb0' : '#f2f0e4');
      rect(sx - 10 + d1 * 20, sy - 8 + d3 * 12, 4, 4);
      fill('#3f8f31');
      rect(sx - 8 + d1 * 20, sy - 2 + d3 * 12, 1, 3);
    } else if (zone === 'wildwood' && d2 < 0.14) {
      const mx = sx - 10 + d1 * 20;
      const my = sy - 6 + d3 * 12;
      fill('#f2f0e4');
      rect(mx, my + 3, 2, 3);
      fill('#e8862e');
      rect(mx - 3, my, 8, 4);
      fill('#f2c94c');
      rect(mx - 1, my + 1, 2, 1);
    } else if (zone === 'deep' && d2 < 0.14) {
      if (d3 < 0.5) {
        const mx = sx - 10 + d1 * 20;
        const my = sy - 6 + d3 * 12;
        fill('#cfe8d8');
        rect(mx, my + 3, 2, 3);
        fill('#7ef0d4');
        rect(mx - 3, my, 8, 4);
      } else {
        const mx = sx - 8 + d1 * 16;
        const my = sy - 4 + d3 * 10;
        fill('#68386c');
        ctx.beginPath();
        ctx.moveTo(mx, my + 3);
        ctx.lineTo(mx + 2, my - 4);
        ctx.lineTo(mx + 4, my + 3);
        ctx.closePath();
        ctx.fill();
        fill('#b678e0');
        rect(mx + 1, my - 3, 2, 3);
      }
    }
    if (d4 > 0.86) {
      fill('rgba(20, 20, 30, 0.4)');
      rect(sx - 4 + d1 * 8, sy + 2, 3, 2);
      fill('rgba(255, 255, 255, 0.18)');
      rect(sx - 4 + d1 * 8, sy + 2, 2, 1);
    }
    if (zone === 'deep' && d4 > 0.78 && d4 <= 0.86) {
      fill('#3e2731');
      rect(sx - 10 + d1 * 20, sy - 4, 4, 3);
      fill('#68386c');
      rect(sx - 8 + d1 * 20, sy - 6, 2, 2);
    }
  }

  function groundShadow(sx, sy, w) {
    fill(SHADOW);
    ctx.beginPath();
    ctx.ellipse(sx, sy + 2, w, w * 0.32, 0, 0, M.PI * 2);
    ctx.fill();
  }

  /** Stepped pixel cluster: two crossed rects, chunky foliage. */
  function blob(x, y, r) {
    rect(x - r, y - r * 0.55, r * 2, r * 1.1);
    rect(x - r * 0.55, y - r, r * 1.1, r * 2);
  }

  /** Dark outline blob behind a canopy, so the silhouette reads. */
  function canopyOutline(cx, baseY, blobs, color) {
    fill(color);
    for (const b of blobs) blob(cx + b[0], baseY + b[1], b[2] + 2);
  }

  function drawTree(sx, sy, variant, zone, seed, species) {
    // Species decides the silhouette: broadleaf blobs (Meadow), pine
    // tiers (Wildwood), bare deadwood with violet tufts (Deep Isle).
    // Nodes grown before species existed infer it from their zone.
    const sp = species || (zone === 'wildwood' ? 'pine' : zone === 'deep' ? 'deadwood' : 'broadleaf');
    if (sp === 'deadwood') {
      groundShadow(sx, sy, 20);
      const sway = M.sin(clock * 0.9 + sx * 0.05) * 2.5;
      const cx = sx + sway;
      fill('#241a2e');
      rect(sx - 4, sy - 34, 8, 34);
      fill('#3a2a4a');
      rect(sx - 3, sy - 34, 4, 34);
      // Bare branches, reaching up and out.
      fill('#241a2e');
      rect(cx - 16, sy - 44, 14, 3);
      rect(cx + 4, sy - 52, 14, 3);
      rect(cx - 10, sy - 58, 3, 14);
      rect(cx + 8, sy - 48, 3, 12);
      fill('#3a2a4a');
      rect(cx - 15, sy - 43, 12, 2);
      rect(cx + 5, sy - 51, 12, 2);
      // Sparse violet leaf tufts, clinging to the branch tips.
      fill('#68386c');
      rect(cx - 18, sy - 48, 5, 4);
      rect(cx + 14, sy - 56, 5, 4);
      rect(cx - 11, sy - 62, 4, 4);
      fill('#8a5a9e');
      rect(cx - 17, sy - 47, 3, 2);
      rect(cx + 15, sy - 55, 3, 2);
      fill('#4a2a5e');
      rect(cx - 8, sy - 40, 4, 3);
      rect(cx + 6, sy - 44, 4, 3);
      return;
    }
    groundShadow(sx, sy, 22);
    const sway = M.sin(clock * 0.9 + sx * 0.05) * 2.5;
    const cx = sx + sway;
    const greens = zone === 'deep'
      ? ['#1d5c46', '#2a7a58', '#4db380']
      : zone === 'wildwood'
        ? ['#265c2e', '#3e8948', '#6fbf72']
        : ['#3f8f31', '#4da63a', '#8be06e'];
    const outline = zone === 'deep' ? '#0e2a22' : '#1e4d24';
    fill('#3a2412');
    rect(sx - 4, sy - 30, 8, 30);
    fill('#5a3a22');
    rect(sx - 3, sy - 30, 5, 30);
    fill('#7a5230');
    rect(sx - 3, sy - 30, 2, 30);
    fill('#3a2412');
    rect(sx - 2, sy - 22, 2, 8);
    rect(sx + 1, sy - 16, 2, 6);
    fill('#4a2e18');
    ctx.beginPath();
    ctx.moveTo(sx - 4, sy - 2);
    ctx.lineTo(sx - 11, sy + 2);
    ctx.lineTo(sx - 7, sy + 2);
    ctx.lineTo(sx - 2, sy);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx + 4, sy - 2);
    ctx.lineTo(sx + 11, sy + 2);
    ctx.lineTo(sx + 7, sy + 2);
    ctx.lineTo(sx + 2, sy);
    ctx.closePath();
    ctx.fill();
    if (sp === 'pine' || variant === 1) {
      // Pine: stacked tiers, each overlapping the one below.
      const tiers = [
        { w: 13, y: -26, h: 16 },
        { w: 19, y: -38, h: 17 },
        { w: 26, y: -50, h: 18 },
      ];
      for (const t of tiers) {
        fill(outline);
        ctx.beginPath();
        ctx.moveTo(cx, sy + t.y - t.h - 2);
        ctx.lineTo(cx + t.w + 2, sy + t.y + 8);
        ctx.lineTo(cx - t.w - 2, sy + t.y + 8);
        ctx.closePath();
        ctx.fill();
        fill(greens[0]);
        ctx.beginPath();
        ctx.moveTo(cx, sy + t.y - t.h);
        ctx.lineTo(cx + t.w, sy + t.y + 8);
        ctx.lineTo(cx - t.w, sy + t.y + 8);
        ctx.closePath();
        ctx.fill();
        fill(greens[1]);
        ctx.beginPath();
        ctx.moveTo(cx, sy + t.y - t.h);
        ctx.lineTo(cx + t.w - 6, sy + t.y + 6);
        ctx.lineTo(cx - t.w + 8, sy + t.y + 6);
        ctx.closePath();
        ctx.fill();
      }
      fill(greens[2]);
      rect(cx - 6, sy - 62, 4, 3);
      rect(cx + 2, sy - 56, 3, 3);
      return;
    }
    const blobs = variant === 2
      ? [[-16, -36, 14], [14, -38, 15], [0, -52, 17], [-8, -28, 13], [10, -28, 12], [0, -40, 15]]
      : [[-14, -38, 16], [14, -40, 16], [0, -54, 18], [-4, -30, 14], [8, -30, 13]];
    canopyOutline(cx, sy, blobs, outline);
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      fill(greens[i % 2 === 0 ? 0 : 1]);
      blob(cx + b[0], sy + b[1], b[2]);
    }
    fill(greens[2]);
    rect(cx - 14, sy - 62, 4, 3);
    rect(cx + 4, sy - 66, 4, 3);
    rect(cx - 2, sy - 46, 3, 3);
    rect(cx + 10, sy - 56, 3, 3);
    fill(greens[0]);
    rect(cx - 18, sy - 30, 3, 3);
    rect(cx + 12, sy - 28, 3, 3);
    rect(cx - 6, sy - 26, 3, 2);
    if (hash2(M.round(sx), M.round(sy), seed) > 0.6) {
      fill('#d23c4e');
      rect(cx - 10, sy - 44, 3, 3);
      rect(cx + 8, sy - 36, 3, 3);
    }
  }

  function drawRock(sx, sy, variant) {
    groundShadow(sx, sy, 17);
    const outline = '#22222e';
    const tall = variant === 1 ? -30 : variant === 2 ? -18 : -24; // tall / squat / plain
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(sx - 17, sy + 1);
    ctx.lineTo(sx - 13, sy - 17);
    ctx.lineTo(sx + 2, sy + tall);
    ctx.lineTo(sx + 16, sy - 13);
    ctx.lineTo(sx + 15, sy + 1);
    ctx.closePath();
    ctx.fill();
    fill('#6e7686');
    ctx.beginPath();
    ctx.moveTo(sx - 15, sy);
    ctx.lineTo(sx - 11, sy - 15);
    ctx.lineTo(sx + 2, sy + tall + 3);
    ctx.lineTo(sx + 14, sy - 11);
    ctx.lineTo(sx + 13, sy);
    ctx.closePath();
    ctx.fill();
    fill('#aab2c0');
    ctx.beginPath();
    ctx.moveTo(sx - 11, sy - 15);
    ctx.lineTo(sx + 2, sy + tall + 3);
    ctx.lineTo(sx + 8, sy - 10);
    ctx.lineTo(sx - 4, sy - 7);
    ctx.closePath();
    ctx.fill();
    fill('#8b93a3');
    ctx.beginPath();
    ctx.moveTo(sx - 4, sy - 7);
    ctx.lineTo(sx + 8, sy - 10);
    ctx.lineTo(sx + 14, sy - 11);
    ctx.lineTo(sx + 13, sy);
    ctx.lineTo(sx - 2, sy);
    ctx.closePath();
    ctx.fill();
    fill('#4a5060');
    rect(sx - 6, sy - 12, 2, 6);
    rect(sx + 4, sy - 16, 2, 4);
    if (variant === 1) {
      fill('#5a6272');
      rect(sx - 8, sy - 6, 3, 2);
      fill('#c8d0dc');
      rect(sx + 6, sy - 8, 2, 2);
    } else if (variant === 2) {
      fill('#4da63a');
      rect(sx - 6, sy - 12, 5, 3);
      rect(sx + 2, sy - 9, 4, 2);
    }
  }

  function drawBush(sx, sy, variant) {
    groundShadow(sx, sy, 15);
    // Bushes sway too, gently, pivoting at their roots.
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(M.sin(clock * 1.1 + sx * 0.07) * 0.02);
    ctx.translate(-sx, -sy);
    const outline = '#12260f';
    const blobs = [[-9, -8, 10], [9, -9, 11], [0, -15, 12], [-3, -7, 9], [6, -7, 8]];
    canopyOutline(sx, sy, blobs, outline);
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      fill(i % 2 === 0 ? '#265c2e' : '#3e8948');
      blob(sx + b[0], sy + b[1], b[2]);
    }
    fill('#5aa864');
    rect(sx - 6, sy - 18, 3, 3);
    rect(sx + 4, sy - 20, 3, 3);
    const berries = variant === 1
      ? [[-9, -10], [4, -17], [11, -8]]
      : variant === 2
        ? [[-10, -8], [-2, -18], [8, -14]]
        : [[-7, -15], [6, -10], [0, -19], [11, -15]];
    for (const b of berries) {
      fill('#d23c4e');
      rect(sx + b[0] - 1, sy + b[1] - 1, 4, 4);
      fill('#f28ba0');
      rect(sx + b[0] - 1, sy + b[1] - 1, 2, 2);
    }
    ctx.restore();
  }

  /** Meadow herb bush: low green tufts with tiny pink / yellow flowers. */
  function drawHerb(sx, sy, variant) {
    groundShadow(sx, sy, 12);
    fill('#265c2e');
    rect(sx - 10, sy - 8, 4, 8);
    rect(sx - 2, sy - 12, 4, 12);
    rect(sx + 6, sy - 9, 4, 9);
    fill('#3e8948');
    rect(sx - 9, sy - 7, 2, 6);
    rect(sx - 1, sy - 11, 2, 10);
    rect(sx + 7, sy - 8, 2, 7);
    const flowers = variant === 1
      ? [[-8, -10, '#f28ba0'], [0, -14, '#f2c94c'], [8, -11, '#f28ba0']]
      : variant === 2
        ? [[-9, -9, '#f2c94c'], [-1, -13, '#f28ba0'], [7, -10, '#f2c94c']]
        : [[-7, -12, '#f28ba0'], [2, -15, '#f2c94c'], [9, -9, '#f28ba0']];
    for (const f of flowers) {
      fill(f[2]);
      rect(sx + f[0] - 1, sy + f[1] - 1, 4, 4);
      fill('#ffffff');
      rect(sx + f[0] - 1, sy + f[1] - 1, 2, 2);
    }
  }

  /** Deep Isle ember crystal: violet shards with a warm ember core that
   *  pulses — the only node that glows by day. */
  function drawCrystal(sx, sy, variant) {
    groundShadow(sx, sy, 14);
    const pulse = 0.7 + M.sin(clock * 3 + sx * 0.1) * 0.3;
    const tall = variant === 1 ? -34 : variant === 2 ? -26 : -30;
    fill('#2a1840');
    ctx.beginPath();
    ctx.moveTo(sx - 12, sy);
    ctx.lineTo(sx - 4, sy + tall - 4);
    ctx.lineTo(sx + 2, sy);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx - 2, sy);
    ctx.lineTo(sx + 6, sy + tall);
    ctx.lineTo(sx + 13, sy);
    ctx.closePath();
    ctx.fill();
    fill('#68386c');
    ctx.beginPath();
    ctx.moveTo(sx - 10, sy - 1);
    ctx.lineTo(sx - 4, sy + tall - 2);
    ctx.lineTo(sx, sy - 1);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx, sy - 1);
    ctx.lineTo(sx + 6, sy + tall + 2);
    ctx.lineTo(sx + 11, sy - 1);
    ctx.closePath();
    ctx.fill();
    fill('#8a5a9e');
    ctx.beginPath();
    ctx.moveTo(sx - 4, sy + tall - 2);
    ctx.lineTo(sx + 6, sy + tall + 2);
    ctx.lineTo(sx + 1, sy - 8);
    ctx.closePath();
    ctx.fill();
    // Ember core: a warm spark inside the violet.
    ctx.globalAlpha = pulse;
    fill('#f2a541');
    rect(sx - 2, sy - 14, 4, 4);
    fill('#f2e394');
    rect(sx - 1, sy - 13, 2, 2);
    ctx.globalAlpha = 1;
  }

  /** A seashell on the sand: a pale fan with pink ribs. */
  function drawSeashell(sx, sy, variant) {
    groundShadow(sx, sy, 9);
    fill('#e8dcc0');
    ctx.beginPath();
    ctx.moveTo(sx - 8, sy);
    ctx.lineTo(sx - 4, sy - 8);
    ctx.lineTo(sx + 4, sy - 8);
    ctx.lineTo(sx + 8, sy);
    ctx.closePath();
    ctx.fill();
    fill('#f2e8d0');
    ctx.beginPath();
    ctx.moveTo(sx - 6, sy - 1);
    ctx.lineTo(sx - 3, sy - 7);
    ctx.lineTo(sx + 3, sy - 7);
    ctx.lineTo(sx + 6, sy - 1);
    ctx.closePath();
    ctx.fill();
    fill(variant === 1 ? '#e88bb0' : variant === 2 ? '#f2a541' : '#d98a7a');
    rect(sx - 5, sy - 6, 2, 5);
    rect(sx - 1, sy - 7, 2, 6);
    rect(sx + 3, sy - 6, 2, 5);
  }

  /** A shore crab, side-stepping on the sand: small, quick, dinner. */
  function drawShorecrab(sx, sy, variant) {
    groundShadow(sx, sy, 11);
    const scuttle = M.sin(clock * 3 + sx * 0.2) * 2;
    fill('#c96a4a');
    ctx.beginPath();
    ctx.ellipse(sx + scuttle, sy - 6, 9, 6, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#e88a62');
    ctx.beginPath();
    ctx.ellipse(sx + scuttle, sy - 8, 6, 3, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#8a3a28');
    rect(sx + scuttle - 8, sy - 10, 2, 2);
    rect(sx + scuttle + 6, sy - 10, 2, 2);
    fill('#c96a4a');
    rect(sx + scuttle - 12, sy - 8, 4, 2);
    rect(sx + scuttle + 8, sy - 8, 4, 2);
    rect(sx + scuttle - 11, sy - 3, 3, 2);
    rect(sx + scuttle + 8, sy - 3, 3, 2);
  }

  function drawStone(sx, sy, variant, read, glow) {
    groundShadow(sx, sy, 13);
    const lean = variant === 1 ? -3 : variant === 2 ? 3 : 0;
    const topX = sx + lean;
    const outline = '#14141e';
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(sx - 11, sy + 1);
    ctx.lineTo(topX - 9, sy - 54);
    ctx.lineTo(topX + 9, sy - 54);
    ctx.lineTo(sx + 11, sy + 1);
    ctx.closePath();
    ctx.fill();
    fill('#4a5468');
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy);
    ctx.lineTo(topX - 7, sy - 52);
    ctx.lineTo(topX + 7, sy - 52);
    ctx.lineTo(sx + 9, sy);
    ctx.closePath();
    ctx.fill();
    fill('#6e7a90');
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy);
    ctx.lineTo(topX - 7, sy - 52);
    ctx.lineTo(topX - 1, sy - 52);
    ctx.lineTo(sx - 2, sy);
    ctx.closePath();
    ctx.fill();
    fill('#3a4358');
    rect(sx - 12, sy - 3, 5, 4);
    rect(sx + 7, sy - 3, 5, 4);
    // Rune glyphs, one per stone: glow bright when readable.
    const runeColor = glow ? '#8ff5e0' : read ? '#5ec8b8' : '#2e3748';
    fill(runeColor);
    const rx = topX - 2;
    if (variant === 1) { // triple bar
      rect(rx - 3, sy - 46, 10, 3);
      rect(rx - 3, sy - 38, 10, 3);
      rect(rx - 3, sy - 30, 10, 3);
      rect(rx, sy - 24, 4, 8);
    } else if (variant === 2) { // crossed
      rect(rx - 2, sy - 46, 3, 3);
      rect(rx + 3, sy - 46, 3, 3);
      rect(rx, sy - 42, 4, 4);
      rect(rx - 2, sy - 36, 3, 3);
      rect(rx + 3, sy - 36, 3, 3);
      rect(rx, sy - 28, 4, 8);
    } else { // zigzag
      rect(rx - 3, sy - 46, 4, 4);
      rect(rx + 1, sy - 42, 4, 4);
      rect(rx - 3, sy - 38, 4, 4);
      rect(rx + 1, sy - 34, 4, 4);
      rect(rx, sy - 28, 4, 8);
    }
    if (glow) {
      fill('rgba(143, 245, 224, 0.15)');
      rect(topX - 10, sy - 53, 20, 44);
      fill('rgba(143, 245, 224, 0.30)');
      rect(topX - 7, sy - 50, 14, 38);
      fill('#c8fff2');
      rect(rx + 1, sy - 45, 2, 2);
      rect(rx + 1, sy - 25, 2, 2);
    }
    if (read) {
      fill('#f2c94c');
      rect(topX - 1, sy - 58, 2, 4);
      rect(topX - 3, sy - 56, 6, 2);
    }
  }

  function flameShape(x, y, h, w, flick) {
    const f = 1 + flick * 0.18;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - w * f, y - h * 0.4, x - w * 0.6, y - h * 0.8, x + flick * 3, y - h * f);
    ctx.bezierCurveTo(x + w * 0.6, y - h * 0.8, x + w * f, y - h * 0.4, x, y);
    ctx.closePath();
    ctx.fill();
  }

  function drawCampfire(sx, sy, lit, big) {
    groundShadow(sx, sy, big ? 26 : 17);
    const scale = big ? 1.5 : 1;
    for (let i = 0; i < 7; i += 1) {
      const a = (i / 7) * M.PI * 2;
      const px = sx + M.cos(a) * 14 * scale;
      const py = sy + M.sin(a) * 5 * scale;
      fill('#22222e');
      rect(px - 3, py - 3, 7, 6);
      fill('#8b93a3');
      rect(px - 2, py - 2, 5, 4);
      fill('#aab2c0');
      rect(px - 2, py - 2, 2, 2);
    }
    ctx.save();
    ctx.translate(sx, sy - 4 * scale);
    ctx.rotate(0.5);
    fill('#3a2412');
    rect(-12 * scale - 1, -3, 24 * scale + 2, 6);
    fill('#5a3a22');
    rect(-12 * scale, -2, 24 * scale, 4);
    fill('#c8a24a');
    rect(10 * scale, -2, 2, 4);
    ctx.rotate(-1.0);
    fill('#3a2412');
    rect(-12 * scale - 1, -3, 24 * scale + 2, 6);
    fill('#7a5230');
    rect(-12 * scale, -2, 24 * scale, 4);
    fill('#c8a24a');
    rect(10 * scale, -2, 2, 4);
    ctx.restore();
    if (big) {
      // Signal pyre: stacked log tiers above the ring.
      fill('#3a2412');
      rect(sx - 18, sy - 12, 36, 5);
      fill('#5a3a22');
      rect(sx - 13, sy - 18, 26, 5);
      fill('#7a5230');
      rect(sx - 8, sy - 24, 16, 5);
      fill('#a8763e');
      rect(sx - 18, sy - 12, 36, 2);
    }
    if (!lit) {
      fill('#4a4a52');
      rect(sx - 3, sy - 6 * scale, 6, 3);
      return;
    }
    const flick = M.sin(clock * 9 + sx * 0.3) * 0.5 + M.sin(clock * 23 + sy) * 0.5;
    const flick2 = M.sin(clock * 13 + sx * 0.7) * 0.5 + M.sin(clock * 29 + sy * 0.5) * 0.5;
    fill('#e8862e');
    flameShape(sx, sy - 4 * scale, 34 * scale, 12 * scale, flick);
    fill('#f2c94c');
    flameShape(sx, sy - 4 * scale, 22 * scale, 8 * scale, flick2);
    fill('#fdf3c8');
    flameShape(sx, sy - 4 * scale, 12 * scale, 4 * scale, flick * 0.5);
    fill('#ff9a3d');
    rect(sx - 6 * scale, sy - 6 * scale, 2, 2);
    rect(sx + 4 * scale, sy - 5 * scale, 2, 2);
    if (big) {
      // Smoke: rising grey puffs, drifting with the wind.
      for (let i = 0; i < 3; i += 1) {
        const rise = (clock * 14 + i * 30) % 90;
        ctx.globalAlpha = 0.25 * (1 - rise / 90);
        fill('#9aa0ae');
        rect(sx + 2 + rise * 0.15, sy - 46 - rise, 6 + rise * 0.08, 6 + rise * 0.08);
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawShelter(sx, sy) {
    groundShadow(sx, sy, 21);
    fill('#14141e');
    ctx.beginPath();
    ctx.moveTo(sx - 24, sy + 1);
    ctx.lineTo(sx, sy - 32);
    ctx.lineTo(sx + 24, sy + 1);
    ctx.closePath();
    ctx.fill();
    fill('#7a5230');
    ctx.beginPath();
    ctx.moveTo(sx - 22, sy);
    ctx.lineTo(sx, sy - 30);
    ctx.lineTo(sx + 22, sy);
    ctx.closePath();
    ctx.fill();
    fill('#5a3a22');
    ctx.beginPath();
    ctx.moveTo(sx - 16, sy);
    ctx.lineTo(sx, sy - 24);
    ctx.lineTo(sx + 16, sy);
    ctx.closePath();
    ctx.fill();
    fill('#3a2412');
    rect(sx - 11, sy - 14, 2, 14);
    rect(sx + 1, sy - 19, 2, 19);
    rect(sx + 11, sy - 11, 2, 11);
    fill('#265c2e');
    ctx.beginPath();
    ctx.moveTo(sx - 25, sy - 1);
    ctx.lineTo(sx, sy - 35);
    ctx.lineTo(sx + 25, sy - 1);
    ctx.lineTo(sx + 19, sy - 5);
    ctx.lineTo(sx, sy - 29);
    ctx.lineTo(sx - 19, sy - 5);
    ctx.closePath();
    ctx.fill();
    fill('#3e8948');
    rect(sx - 12, sy - 20, 4, 3);
    rect(sx + 2, sy - 26, 4, 3);
    rect(sx + 8, sy - 14, 3, 3);
    fill('#14141e');
    ctx.beginPath();
    ctx.moveTo(sx - 10, sy);
    ctx.lineTo(sx, sy - 16);
    ctx.lineTo(sx + 10, sy);
    ctx.closePath();
    ctx.fill();
  }

  function drawBench(sx, sy) {
    groundShadow(sx, sy, 19);
    // Workbench: wide slab, legs, hammer + axe + ember glow.
    fill('#14141e');
    rect(sx - 26, sy - 16, 52, 10);
    fill('#5a3a22');
    rect(sx - 22, sy - 8, 5, 12);
    rect(sx + 17, sy - 8, 5, 12);
    fill('#7a5230');
    rect(sx - 25, sy - 15, 50, 7);
    fill('#a8763e');
    rect(sx - 25, sy - 15, 50, 2);
    fill('#5a3a22');
    rect(sx - 12, sy - 12, 24, 1);
    rect(sx - 5, sy - 10, 16, 1);
    fill('#a8763e');
    rect(sx + 16, sy - 20, 8, 3);
    fill('#8b93a3');
    rect(sx - 12, sy - 23, 7, 4);
    fill('#c8a24a');
    rect(sx - 10, sy - 19, 2, 5);
    fill('#b8c0cc');
    ctx.beginPath();
    ctx.moveTo(sx + 6, sy - 23);
    ctx.lineTo(sx + 14, sy - 18);
    ctx.lineTo(sx + 9, sy - 14);
    ctx.lineTo(sx + 4, sy - 19);
    ctx.closePath();
    ctx.fill();
    fill('#7a5230');
    rect(sx + 8, sy - 18, 2, 5);
    const pulse = 0.5 + M.sin(clock * 3 + sx) * 0.25;
    fill(`rgba(242, 140, 40, ${pulse})`);
    rect(sx - 2, sy - 21, 4, 4);
    fill('#fdf3c8');
    rect(sx - 1, sy - 20, 2, 2);
  }

  function drawTrap(sx, sy, sprung) {
    groundShadow(sx, sy, 11);
    fill('#14141e');
    ctx.beginPath();
    ctx.ellipse(sx, sy, 12, 6, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#3a2412');
    ctx.beginPath();
    ctx.ellipse(sx, sy, 10, 5, 0, 0, M.PI * 2);
    ctx.fill();
    fill(sprung ? '#7a5230' : '#d8c58f');
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(sx + i * 6 - 3, sy + 2);
      ctx.lineTo(sx + i * 6, sy - (sprung ? 4 : 12));
      ctx.lineTo(sx + i * 6 + 3, sy + 2);
      ctx.closePath();
      ctx.fill();
    }
    if (!sprung) {
      fill('#f2f0e4');
      rect(sx - 3, sy - 10, 1, 2);
      rect(sx + 3, sy - 10, 1, 2);
    }
  }

  /** Batch C: the new buildings, same pixel idiom as bench/trap. */
  function drawWatchtower(sx, sy) {
    groundShadow(sx, sy, 22);
    // Four legs, a platform, a railing and a little thatch roof — the
    // tallest thing the keeper can build, so it reads from anywhere.
    fill('#14141e');
    rect(sx - 20, sy - 58, 40, 58);
    fill('#5a3a22');
    rect(sx - 18, sy - 52, 5, 52);
    rect(sx + 13, sy - 52, 5, 52);
    rect(sx - 16, sy - 30, 32, 4);
    fill('#7a5230');
    rect(sx - 22, sy - 58, 44, 7);
    fill('#a8763e');
    rect(sx - 22, sy - 58, 44, 2);
    fill('#5a3a22');
    rect(sx - 20, sy - 66, 4, 8);
    rect(sx + 16, sy - 66, 4, 8);
    rect(sx - 20, sy - 66, 40, 3);
    // Thatch roof + a gold beacon that pulses like the campfire ember.
    fill('#c8a24a');
    ctx.beginPath();
    ctx.moveTo(sx - 26, sy - 64);
    ctx.lineTo(sx, sy - 80);
    ctx.lineTo(sx + 26, sy - 64);
    ctx.closePath();
    ctx.fill();
    fill('#8a6a2a');
    rect(sx - 26, sy - 65, 52, 2);
    const pulse = 0.5 + M.sin(clock * 3 + sx) * 0.25;
    fill(`rgba(242, 201, 76, ${pulse})`);
    rect(sx - 2, sy - 56, 4, 4);
    fill('#fdf3c8');
    rect(sx - 1, sy - 55, 2, 2);
  }

  function drawFarm(sx, sy, berries) {
    groundShadow(sx, sy, 20);
    // Tilled soil, three crop rows; ripe berries read as red dots, green
    // sprouts while the crop is still growing.
    fill('#14141e');
    ctx.beginPath();
    ctx.ellipse(sx, sy, 24, 10, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#3a2412');
    ctx.beginPath();
    ctx.ellipse(sx, sy, 22, 9, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#5a3a22');
    rect(sx - 18, sy - 4, 36, 2);
    rect(sx - 18, sy + 1, 36, 2);
    const ripe = berries > 0;
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        if (ripe) {
          fill('#e5534b');
          rect(sx + i * 11 - 2, sy + j * 4 - 6, 4, 4);
          fill('#79d95f');
          rect(sx + i * 11 - 1, sy + j * 4 - 8, 2, 2);
        } else {
          fill('#79d95f');
          rect(sx + i * 11 - 1, sy + j * 4 - 7, 2, 4);
          fill('#3f8f31');
          rect(sx + i * 11 - 3, sy + j * 4 - 5, 2, 2);
        }
      }
    }
  }

  function drawRtrap(sx, sy) {
    // A reinforced trap: the plain trap's pit, but amber spikes and a
    // gold resin ring — it reads as the stronger trap at a glance.
    groundShadow(sx, sy, 11);
    fill('#14141e');
    ctx.beginPath();
    ctx.ellipse(sx, sy, 12, 6, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#3a2412');
    ctx.beginPath();
    ctx.ellipse(sx, sy, 10, 5, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f2a541';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 12, 6, 0, 0, M.PI * 2);
    ctx.stroke();
    fill('#f2a541');
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(sx + i * 6 - 3, sy + 2);
      ctx.lineTo(sx + i * 6, sy - 13);
      ctx.lineTo(sx + i * 6 + 3, sy + 2);
      ctx.closePath();
      ctx.fill();
    }
    fill('#fdf3c8');
    rect(sx - 3, sy - 11, 1, 2);
    rect(sx + 3, sy - 11, 1, 2);
  }

  function drawFence(sx, sy) {
    groundShadow(sx, sy, 16);
    // A short palisade run: three posts, two rails, pointed tops.
    fill('#5a3a22');
    for (const dx of [-16, 0, 16]) {
      rect(sx + dx - 3, sy - 22, 6, 22);
      ctx.beginPath();
      ctx.moveTo(sx + dx - 3, sy - 22);
      ctx.lineTo(sx + dx, sy - 28);
      ctx.lineTo(sx + dx + 3, sy - 22);
      ctx.closePath();
      ctx.fill();
    }
    fill('#7a5230');
    rect(sx - 19, sy - 16, 38, 3);
    rect(sx - 19, sy - 8, 38, 3);
    fill('#a8763e');
    rect(sx - 19, sy - 16, 38, 1);
  }

  /** The keeper, redrawn as an ordinary person: a young adventurer in a
   *  green jacket and cream shirt, brown trousers, walking boots, and
   *  short dark hair — no cloak, no hood, no mage. The lantern stays in
   *  the left hand (Mara's lantern, the keeper's signature). Armour is
   *  worn OVER the clothes, never instead of them: the Thorn and
   *  Mothwing Cloaks read as short open shoulder-capelets (no hood), the
   *  Stoneback and Warden's Plates as pauldrons + a chest plate. Walk,
   *  stand and chop poses all come from the same body: legs swing with
   *  the step, the right arm rises with the hatchet when chopping. */
  function drawKeeper(sx, sy, player, state, flash) {
    const facing = facingRadians(player);
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const moving = player.moving === true;
    const bob = moving ? M.abs(M.sin(clock * 10)) * 2 : M.sin(clock * 2) * 1;
    const chop = chopAnimOf(player);
    groundShadow(sx, sy, 20);
    const y = sy - bob;
    const stepPhase = moving ? M.sin(clock * 10) : 0;
    const armour = state && typeof state.armour === 'string' ? state.armour : 'none';
    // Jacket green, shirt cream, trousers brown, boots dark, hair dark.
    const jacket = '#3e6e3a';
    const jacketDark = '#2c5230';
    const jacketLight = '#5a9a4e';
    const shirt = '#e8dcc0';
    const trousers = '#5a4632';
    const trousersDark = '#453522';
    const boot = '#3a2c14';
    const bootDark = '#241a0c';
    const skin = '#d8a878';
    const skinDark = '#b98a5e';
    const hair = '#3a2a1a';
    ctx.save();
    ctx.translate(sx, y);
    // A hit shoves the keeper back a step: the flash doubles as the
    // recoil — the body answers the blow instead of just blinking.
    if (flash > 0) ctx.translate(-flip * flash * 3, 0);
    ctx.scale(flip * 1.4, 1.4);
    // Legs: trousers, two legs swinging with the step, boots below.
    const f1 = moving ? stepPhase * 3 : 0;
    const f2 = moving ? -stepPhase * 3 : 0;
    const lift1 = moving ? M.max(0, stepPhase) * 2 : 0;
    const lift2 = moving ? M.max(0, -stepPhase) * 2 : 0;
    fill(trousersDark);
    rect(-6 + f1, -14 - lift1, 5, 11 + lift1);
    rect(1 + f2, -14 - lift2, 5, 11 + lift2);
    fill(trousers);
    rect(-5 + f1, -14 - lift1, 4, 10 + lift1);
    rect(2 + f2, -14 - lift2, 4, 10 + lift2);
    // Boots: dark, with a pale sole line.
    fill(boot);
    rect(-6 + f1, -3 - lift1, 5, 3 + lift1);
    rect(1 + f2, -3 - lift2, 5, 3 + lift2);
    fill(bootDark);
    rect(-6 + f1, -1, 5, 1);
    rect(1 + f2, -1, 5, 1);
    // Torso: green jacket, open at the chest over a cream shirt, belt.
    fill(jacketDark);
    ctx.beginPath();
    ctx.moveTo(-9, -3);
    ctx.lineTo(-8, -26);
    ctx.lineTo(8, -26);
    ctx.lineTo(9, -3);
    ctx.closePath();
    ctx.fill();
    fill(jacket);
    ctx.beginPath();
    ctx.moveTo(-8, -4);
    ctx.lineTo(-7, -25);
    ctx.lineTo(7, -25);
    ctx.lineTo(8, -4);
    ctx.closePath();
    ctx.fill();
    fill(jacketLight);
    ctx.beginPath();
    ctx.moveTo(-8, -4);
    ctx.lineTo(-7, -25);
    ctx.lineTo(-1, -25);
    ctx.lineTo(-2, -4);
    ctx.closePath();
    ctx.fill();
    // Shirt V at the chest, collar, belt + pouch.
    fill(shirt);
    ctx.beginPath();
    ctx.moveTo(-3, -25);
    ctx.lineTo(3, -25);
    ctx.lineTo(0, -16);
    ctx.closePath();
    ctx.fill();
    fill(shirt);
    rect(-4, -26, 3, 2);
    rect(1, -26, 3, 2);
    fill('#c8a24a');
    rect(-7, -11, 14, 2);
    rect(-1, -12, 3, 4);
    fill('#7a5230'); // belt pouch
    rect(3, -10, 4, 4);
    // Armour, worn over the jacket (never a robe): a short open
    // capelet for the cloaks, plate for the plates.
    if (armour === 'cloak' || armour === 'mothwing') {
      const moth = armour === 'mothwing';
      const cape = moth ? '#6a4a8a' : '#2f6a72';
      const capeDark = moth ? '#3a2350' : '#16424e';
      const trim = moth ? '#b678e0' : '#4a97a0';
      fill(capeDark);
      ctx.beginPath();
      ctx.moveTo(-10, -27);
      ctx.lineTo(10, -27);
      ctx.lineTo(12, -14);
      ctx.lineTo(8, -15);
      ctx.lineTo(6, -24);
      ctx.lineTo(-6, -24);
      ctx.lineTo(-8, -15);
      ctx.lineTo(-12, -14);
      ctx.closePath();
      ctx.fill();
      fill(cape);
      ctx.beginPath();
      ctx.moveTo(-9, -26);
      ctx.lineTo(9, -26);
      ctx.lineTo(10, -15);
      ctx.lineTo(6, -16);
      ctx.lineTo(5, -24);
      ctx.lineTo(-5, -24);
      ctx.lineTo(-6, -16);
      ctx.lineTo(-10, -15);
      ctx.closePath();
      ctx.fill();
      fill(trim); // glowing hem + shoulder clasps
      rect(-10, -16, 3, 2);
      rect(7, -16, 3, 2);
      rect(-9, -27, 4, 2);
      rect(5, -27, 4, 2);
      if (moth) {
        fill('#e8d5ff'); // moth-wing glints on the capelet
        rect(-7, -22, 2, 2);
        rect(5, -20, 2, 2);
      }
    } else if (armour === 'plate' || armour === 'wardplate') {
      const ward = armour === 'wardplate';
      const plate = ward ? '#e8e0d0' : '#8b93a3';
      const plateDark = ward ? '#b8ac96' : '#5a606e';
      const plateLight = ward ? '#fdf8ea' : '#c8d0dc';
      // Chest plate over the jacket, with a centre ridge.
      fill(plateDark);
      rect(-8, -25, 16, 15);
      fill(plate);
      rect(-7, -24, 14, 13);
      fill(plateLight);
      rect(-1, -24, 2, 13);
      // Pauldrons on both shoulders.
      fill(plateDark);
      ctx.beginPath();
      ctx.arc(-9, -25, 4, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(9, -25, 4, 0, M.PI * 2);
      ctx.fill();
      fill(plate);
      ctx.beginPath();
      ctx.arc(-9, -26, 3, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(9, -26, 3, 0, M.PI * 2);
      ctx.fill();
      if (ward) {
        fill('#b678e0'); // violet gem set in the Warden's Plate
        rect(-2, -20, 4, 4);
        fill('#e8d5ff');
        rect(-1, -19, 2, 2);
      } else {
        fill('#5a7a5a'); // moss veins on the Stoneback Plate
        rect(-6, -22, 2, 2);
        rect(4, -16, 2, 2);
      }
    }
    // Arms: jacket sleeves, skin hands. The left arm carries the
    // lantern; the right arm swings with the walk and rises with the
    // hatchet when chopping.
    const armSwing = moving ? stepPhase * 2 : 0;
    fill(jacket);
    rect(-12, -24, 4, 6);
    fill(jacketDark);
    rect(-13, -20, 4, 4);
    fill(skin); // left hand on the lantern
    rect(-13, -17, 4, 3);
    fill(jacket);
    rect(8, -24 + (chop > 0 ? -6 : armSwing * 0.5), 4, 8);
    fill(skin); // right hand, gripping the hatchet when chopping
    rect(8, -17 + (chop > 0 ? -6 : armSwing * 0.5), 4, 3);
    // Head: a normal face — skin, short dark hair with a fringe, two
    // eyes and a small mouth. No hood, no shadow, no glowing eyes.
    fill(skinDark);
    ctx.beginPath();
    ctx.arc(0, -31, 8, 0, M.PI * 2);
    ctx.fill();
    fill(skin);
    ctx.beginPath();
    ctx.arc(0, -31, 7, 0, M.PI * 2);
    ctx.fill();
    // Hair: a cap over the top and back, fringe tufts at the front.
    fill(hair);
    ctx.beginPath();
    ctx.arc(0, -33, 7, M.PI, 0);
    ctx.fill();
    rect(-7, -34, 14, 4);
    rect(-7, -34, 3, 7);
    rect(4, -34, 3, 7);
    fill(hair);
    rect(-4, -38, 3, 3);
    rect(1, -39, 3, 3);
    // Eyes (dark, friendly) + a small mouth.
    fill('#241a10');
    rect(-4, -32, 2, 2);
    rect(2, -32, 2, 2);
    fill('#a06a42');
    rect(-1, -27, 3, 1);
    // Lantern: a glowing object with a halo (swings as you walk).
    const swing = chop > 0 ? -chop * 14 : M.sin(clock * 2) * 1 + stepPhase * 1.5;
    fill('rgba(255, 179, 71, 0.25)');
    rect(-22, -26 + swing * 0.3, 15, 18);
    fill('#7a5230');
    rect(-13, -21 + swing * 0.3, 6, 3);
    fill('#3a2c14');
    rect(-18, -20 + swing * 0.3, 8, 11);
    fill('#ffb347');
    rect(-17, -18 + swing * 0.3, 6, 7);
    fill('#fdf3c8');
    rect(-16, -17 + swing * 0.3, 3, 3);
    if (chop > 0) {
      ctx.save();
      ctx.translate(8, -23);
      ctx.rotate(-0.6 - chop * 1.2);
      fill('#7a5230');
      rect(-1, -13, 3, 13);
      fill('#b8c0cc');
      rect(-6, -17, 10, 5);
      fill('#eef1f5');
      rect(-6, -17, 10, 2);
      ctx.restore();
    }
    // A fishing rod in the right hand while a line is out (no hatchet
    // then — the keeper is fishing, not fighting).
    const fishing = state && typeof state.fishing === 'object' && state.fishing !== null ? state.fishing : null;
    if (fishing && chop <= 0) {
      // On a bite the rod bends back — the fish is on.
      const bite = fishing.state === 'bite';
      ctx.save();
      ctx.translate(10, -20);
      ctx.rotate(bite ? -1.25 : -0.9);
      fill('#7a5230');
      rect(-1, -26, 2, 26);
      fill('#a8763e');
      rect(-1, -26, 2, 6);
      ctx.restore();
    }
    ctx.restore();
    // The swing itself: a pale crescent that sweeps with the chop, so
    // an attack reads as a cut, not just a raised arm.
    if (chop > 0) {
      const prog = 1 - chop; // 0 at the start of the swing, 1 at the end
      const a0 = -2.3 + prog * 1.5;
      const a1 = a0 + 0.9;
      ctx.save();
      ctx.globalAlpha = chop * 0.75;
      ctx.strokeStyle = '#fdf3c8';
      ctx.lineWidth = 5;
      ctx.beginPath();
      if (flip > 0) ctx.arc(sx + 6, y - 22, 32, a0, a1);
      else ctx.arc(sx - 6, y - 22, 32, M.PI - a1, M.PI - a0);
      ctx.stroke();
      ctx.strokeStyle = '#f2c94c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (flip > 0) ctx.arc(sx + 6, y - 22, 32, a0, a1);
      else ctx.arc(sx - 6, y - 22, 32, M.PI - a1, M.PI - a0);
      ctx.stroke();
      ctx.restore();
    }
    // The fishing line: a faint thread from the rod tip to the bobber,
    // so the cast visibly connects the keeper to the water.
    if (fishing) {
      const bs = worldToScreen(num(fishing.x, 0), num(fishing.y, 0));
      ctx.save();
      // Taut and bright on a bite, faint while waiting.
      ctx.globalAlpha = fishing.state === 'bite' ? 0.9 : 0.55;
      ctx.strokeStyle = '#eef1f5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + flip * 12, y - 40);
      ctx.lineTo(bs.x, bs.y - 2);
      ctx.stroke();
      ctx.restore();
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 24, 15, 26, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const invuln = M.max(num(player.invulnT, 0), num(player.invulnerable, 0));
    if (invuln > 0 && M.floor(clock * 10) % 2 === 0) {
      ctx.globalAlpha = 0.35;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 24, 15, 26, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    // Staggered (knocked back): stars circle the head while the keeper
    // cannot move — the tell for a heavy hit.
    if (num(player.kbT, 0) > 0) {
      fill('#f2c94c');
      const a = clock * 6;
      for (let i = 0; i < 3; i += 1) {
        const ang = a + (i * M.PI * 2) / 3;
        rect(sx + M.cos(ang) * 12 - 1, sy - 34 + M.sin(ang) * 4 - 1, 3, 3);
      }
    }
  }

  function drawWolf(sx, sy, wolf, dark, facing, flash) {
    const alpha = wolf.kind === 'alpha' || wolf.alpha === true;
    const tamed = wolf.tamed === true;
    const scale = alpha ? 1.6 : 1;
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const wstate = wolf.mode || wolf.state || 'wander';
    const moving = wstate === 'chase' || wstate === 'wander';
    const trot = moving ? M.sin(clock * 12 + sx * 0.1) * 4 : 0;
    // The bite itself: a short forward lunge in the moment the bite
    // lands (biteT just reset from its 1.3 s cooldown), so a bite reads
    // as a bite, not a touch.
    const lunging = wstate === 'chase' && (wolf.biteT || 0) > 1.05;
    groundShadow(sx, sy, alpha ? 24 : 16);
    ctx.save();
    ctx.translate(sx + (lunging ? flip * 5 : 0), sy - (moving ? M.abs(trot) * 0.4 : 0));
    ctx.scale(flip * scale * (lunging ? 1.12 : 1), scale * (lunging ? 0.94 : 1));
    const fur = alpha ? '#2b2530' : tamed ? '#5a5f6e' : '#6e7686';
    const furDark = alpha ? '#17121a' : '#4a5060';
    const furLight = alpha ? '#54455e' : '#9aa2b2';
    const outline = alpha ? '#0e0a10' : '#2c2f38';
    // Tail tuft: bushy, raised, pale tip.
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(-14, -18);
    ctx.lineTo(-28, -28 - trot * 0.5);
    ctx.lineTo(-20, -8);
    ctx.closePath();
    ctx.fill();
    fill(fur);
    ctx.beginPath();
    ctx.moveTo(-15, -17);
    ctx.lineTo(-26, -25 - trot * 0.5);
    ctx.lineTo(-21, -11);
    ctx.closePath();
    ctx.fill();
    fill(furLight);
    rect(-28, -29 - trot * 0.5, 4, 4);
    {
      const leg = (lx, ph) => {
        const ext = ph > 0 ? ph : 0;
        const lift = ph < 0 ? -ph : 0;
        fill(outline);
        rect(lx, -9 - lift, 5, 9 + ext);
        fill(furDark);
        rect(lx + 1, -8 - lift, 3, 8 + ext);
        fill('#2c2f38'); // paw
        rect(lx, ext - lift - 2, 5, 2);
      };
      leg(-11, trot); leg(9, trot); // front-left + rear-right
      leg(-5, -trot); leg(4, -trot); // the other diagonal
    }
    // Longer body, raised neck, head held high.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -13, 20, 9, 0, 0, M.PI * 2);
    ctx.fill();
    fill(fur);
    ctx.beginPath();
    ctx.ellipse(0, -13, 18, 7, 0, 0, M.PI * 2);
    ctx.fill();
    fill(furLight);
    ctx.beginPath();
    ctx.ellipse(1, -16, 11, 4, 0, 0, M.PI * 2);
    ctx.fill();
    fill(furLight); // pale belly patch
    ctx.beginPath();
    ctx.ellipse(-2, -8, 10, 3, 0, 0, M.PI * 2);
    ctx.fill();
    // Fur texture: a jagged ridge of guard hairs along the spine.
    fill(outline);
    for (const rx of [-14, -6, 2]) {
      ctx.beginPath();
      ctx.moveTo(rx, -20);
      ctx.lineTo(rx + 2, -25);
      ctx.lineTo(rx + 4, -20);
      ctx.closePath();
      ctx.fill();
    }
    fill(furLight);
    for (const rx of [-14, -6, 2]) {
      ctx.beginPath();
      ctx.moveTo(rx + 1, -20);
      ctx.lineTo(rx + 2, -23);
      ctx.lineTo(rx + 3, -20);
      ctx.closePath();
      ctx.fill();
    }
    if (alpha) {
      // Alpha mane: a taller violet-grey ridge over neck and shoulders.
      fill('#54455e');
      for (const rx of [-12, -4, 4, 10]) {
        ctx.beginPath();
        ctx.moveTo(rx, -21);
        ctx.lineTo(rx + 2, -28);
        ctx.lineTo(rx + 4, -21);
        ctx.closePath();
        ctx.fill();
      }
      fill(outline); // heavier shoulders
      ctx.beginPath();
      ctx.ellipse(10, -15, 8, 7, 0, 0, M.PI * 2);
      ctx.fill();
      fill(fur);
      ctx.beginPath();
      ctx.ellipse(10, -15, 6, 5, 0, 0, M.PI * 2);
      ctx.fill();
    }
    fill(fur);
    ctx.beginPath();
    ctx.moveTo(6, -20);
    ctx.lineTo(14, -30);
    ctx.lineTo(18, -16);
    ctx.closePath();
    ctx.fill();
    fill(outline);
    ctx.beginPath();
    ctx.arc(16, -25, 8, 0, M.PI * 2);
    ctx.fill();
    fill(fur);
    ctx.beginPath();
    ctx.arc(16, -25, 7, 0, M.PI * 2);
    ctx.fill();
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(10, -30);
    ctx.lineTo(12, -38);
    ctx.lineTo(16, -30);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(16, -30);
    ctx.lineTo(19, -38);
    ctx.lineTo(22, -30);
    ctx.closePath();
    ctx.fill();
    fill(fur);
    ctx.beginPath();
    ctx.moveTo(11, -30);
    ctx.lineTo(13, -36);
    ctx.lineTo(15, -30);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(17, -30);
    ctx.lineTo(19, -36);
    ctx.lineTo(21, -30);
    ctx.closePath();
    ctx.fill();
    fill(furDark);
    ctx.beginPath();
    ctx.moveTo(20, -25);
    ctx.lineTo(29, -22);
    ctx.lineTo(20, -19);
    ctx.closePath();
    ctx.fill();
    // Chest ruff: jagged pale fur under the neck.
    fill(furLight);
    for (const rx of [8, 12, 16]) {
      ctx.beginPath();
      ctx.moveTo(rx, -12);
      ctx.lineTo(rx + 2, -6);
      ctx.lineTo(rx + 4, -12);
      ctx.closePath();
      ctx.fill();
    }
    // Attack pose: while chasing, the jaw hangs open, teeth bared.
    if (wstate === 'chase') {
      fill(outline);
      rect(20, -19, 9, 3);
      fill('#f2f0e4');
      rect(22, -22, 2, 2);
      rect(26, -22, 2, 2);
      rect(23, -18, 2, 2);
      fill(furDark); // ears flattened back
      ctx.beginPath();
      ctx.moveTo(10, -30);
      ctx.lineTo(5, -34);
      ctx.lineTo(13, -31);
      ctx.closePath();
      ctx.fill();
    }
    // Eyes: 4 px, wide bright glow halo at night; Alpha eyes burn red.
    const eyesGlow = dark > 0.35 || wstate === 'stare';
    fill(alpha ? '#ff4d3d' : eyesGlow ? '#ffb347' : '#14141e');
    rect(17, -28, 4, 4);
    rect(22, -28, 4, 4);
    if (eyesGlow) {
      fill(alpha ? 'rgba(255, 77, 61, 0.35)' : 'rgba(255, 179, 71, 0.35)');
      rect(9, -35, 24, 18);
      fill(alpha ? 'rgba(255, 77, 61, 0.6)' : 'rgba(255, 179, 71, 0.6)');
      rect(12, -32, 18, 12);
    }
    if (alpha) {
      ctx.strokeStyle = '#c8b8d0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(10, -29);
      ctx.lineTo(16, -21);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(8, -19);
      ctx.lineTo(14, -25);
      ctx.stroke();
    }
    if (tamed) {
      fill('#8a6d1f');
      rect(6, -21, 5, 4);
      fill('#f2c94c');
      rect(6, -20, 5, 3);
      fill('#fdf3c8');
      rect(8, -17, 2, 2);
    }
    if (dark > 0.35) {
      // Faint night-glow outline so the body reads against dark ground.
      ctx.strokeStyle = tamed ? 'rgba(255, 220, 120, 0.4)' : 'rgba(255, 179, 71, 0.3)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, -13, 20, 9, 0, 0, M.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(16, -25, 8, 0, M.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    if (alpha) {
      textOutlined('α', sx, sy - 42 * scale, 17, '#e8b4ff', 'center', true);
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 16 * scale, 16 * scale, 13 * scale, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 32 * scale;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 46 * scale, w, 5);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 46 * scale + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  /** Thornback Boar: deep-brown bulk, three rows of grey-white back spikes,
   *  2 px white tusks, dust at the hooves. Windup draws a red telegraph
   *  line; a stun shows dizzy stars. */
  function drawBoar(sx, sy, wolf, dark, facing, flash) {
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const wstate = wolf.mode || wolf.state || 'wander';
    const moving = wstate === 'charge' || wstate === 'wander';
    const trot = moving ? M.sin(clock * (wstate === 'charge' ? 22 : 9) + sx * 0.1) * 4 : 0;
    const headDrop = (wstate === 'charge' || wstate === 'windup') ? 3 : 0; // head lowered, about to gore
    groundShadow(sx, sy, 19);
    ctx.save();
    ctx.translate(sx, sy - (moving ? M.abs(trot) * 0.4 : 0));
    ctx.scale(flip, 1);
    const outline = '#241608';
    const hide = '#4a2c14';
    const fur = '#5a3a22';
    const furLight = '#7a5230';
    const spike = '#d8d0c0';
    // Windup telegraph: three red dashes straight ahead, dust at the hooves.
    if (wstate === 'windup') {
      fill('#e5534b');
      for (let i = 0; i < 3; i += 1) rect(30 + i * 26, -16, 18, 3);
      fill('#c8b8a0');
      rect(-14, -2, 4, 3);
      rect(-6, -4, 3, 2);
      rect(8, -2, 4, 3);
    }
    if (wstate === 'charge') {
      fill('#c8b8a0');
      rect(-18, -3, 5, 3);
      rect(-10, -5, 4, 2);
      rect(2, -3, 5, 3);
    }
    // Legs, trotting in pairs.
    fill(outline);
    rect(-13, -9, 5, 9 + (trot > 0 ? trot : 0));
    rect(-5, -9, 5, 9 - (trot > 0 ? trot : 0));
    rect(5, -9, 5, 9 - (trot > 0 ? trot : 0));
    rect(11, -9, 5, 9 + (trot > 0 ? trot : 0));
    fill(hide);
    rect(-12, -8, 3, 8 + (trot > 0 ? trot : 0));
    rect(-4, -8, 3, 8 - (trot > 0 ? trot : 0));
    rect(6, -8, 3, 8 - (trot > 0 ? trot : 0));
    rect(12, -8, 3, 8 + (trot > 0 ? trot : 0));
    fill(outline); // split hooves: dark caps at each leg's foot
    {
      const e = trot > 0 ? trot : 0;
      rect(-13, -2 + e, 5, 2);
      rect(11, -2 + e, 5, 2);
      rect(-5, -2 - e, 5, 2);
      rect(5, -2 - e, 5, 2);
    }
    // Tail: curled tight against the rump, not a straight tuft.
    fill(outline);
    rect(-22, -20, 3, 3);
    rect(-25, -22, 3, 3);
    rect(-24, -25, 3, 3);
    rect(-21, -26, 3, 3);
    fill(fur);
    rect(-21, -20, 2, 2);
    rect(-24, -22, 2, 2);
    // Body: broad ellipse, darker belly, lighter back.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -13, 21, 10, 0, 0, M.PI * 2);
    ctx.fill();
    fill(fur);
    ctx.beginPath();
    ctx.ellipse(0, -13, 19, 8, 0, 0, M.PI * 2);
    ctx.fill();
    fill(furLight);
    ctx.beginPath();
    ctx.ellipse(-1, -17, 12, 4, 0, 0, M.PI * 2);
    ctx.fill();
    fill(hide);
    ctx.beginPath();
    ctx.ellipse(2, -8, 12, 3, 0, 0, M.PI * 2);
    ctx.fill();
    // Bristle ridge: jagged dark guard hairs between the spikes.
    fill('#2c1a0c');
    for (const bx of [-16, -8, 0, 8, 14]) {
      ctx.beginPath();
      ctx.moveTo(bx, -19);
      ctx.lineTo(bx + 2, -24);
      ctx.lineTo(bx + 4, -19);
      ctx.closePath();
      ctx.fill();
    }
    // Back spikes: two visible rows of grey-white points.
    fill(outline);
    for (const sxp of [-12, -2, 8]) {
      ctx.beginPath();
      ctx.moveTo(sxp - 3, -18);
      ctx.lineTo(sxp, -27);
      ctx.lineTo(sxp + 3, -18);
      ctx.closePath();
      ctx.fill();
    }
    fill(spike);
    for (const sxp of [-12, -2, 8]) {
      ctx.beginPath();
      ctx.moveTo(sxp - 2, -18);
      ctx.lineTo(sxp, -25);
      ctx.lineTo(sxp + 2, -18);
      ctx.closePath();
      ctx.fill();
    }
    fill('#8a8578');
    for (const sxp of [-7, 3]) {
      ctx.beginPath();
      ctx.moveTo(sxp - 2, -17);
      ctx.lineTo(sxp, -22);
      ctx.lineTo(sxp + 2, -17);
      ctx.closePath();
      ctx.fill();
    }
    // Head: low, heavy snout, bristled brow, 2 px white tusks.
    ctx.save();
    ctx.translate(0, headDrop);
    fill(outline);
    ctx.beginPath();
    ctx.arc(19, -17, 9, 0, M.PI * 2);
    ctx.fill();
    fill(fur);
    ctx.beginPath();
    ctx.arc(19, -17, 8, 0, M.PI * 2);
    ctx.fill();
    fill(hide);
    ctx.beginPath();
    ctx.moveTo(13, -24);
    ctx.lineTo(15, -31);
    ctx.lineTo(19, -24);
    ctx.closePath();
    ctx.fill();
    fill(fur);
    rect(24, -19, 6, 5);
    fill(furLight);
    rect(24, -19, 6, 2);
    fill('#2c1a0c');
    rect(29, -18, 2, 2);
    fill('#f2f0e4');
    ctx.beginPath();
    ctx.moveTo(24, -13);
    ctx.lineTo(28, -8);
    ctx.lineTo(27, -13);
    ctx.closePath();
    ctx.fill();
    fill(dark > 0.35 ? '#ffb347' : '#14141e');
    rect(20, -20, 3, 3);
    fill('#2c1a0c'); // second nostril
    rect(26, -18, 2, 2);
    fill(outline); // angry brow over the eye
    rect(18, -23, 6, 2);
    ctx.restore();
    // Stun stars, hit flash and HP bar are drawn in the boar's local
    // frame (the translate above is still active): absolute sx/sy here
    // would double the offset.
    if (wstate === 'stun') {
      fill('#f2c94c');
      rect(-8, -46, 3, 3);
      rect(2, -50, 3, 3);
      rect(10, -44, 3, 3);
      fill('#fdf3c8');
      rect(-7, -45, 1, 1);
      rect(3, -49, 1, 1);
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(0, -16, 18, 13, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 32;
      fill('#0c0f18');
      rect(-w / 2, -46, w, 5);
      fill('#e5534b');
      rect(-w / 2 + 1, -45, (w - 2) * hp / maxHp, 3);
    }
    // The outer save/translate (above) must be restored here: without
    // this, every boar on screen shifted everything drawn after it by
    // the boar's position — the keeper landed bottom-right in the
    // creatures scene, and the wolf and Alpha after it off-screen.
    ctx.restore();
  }

  /** Cinder Moth: one small orange moth, 4 px wings beating, a faint ember
   *  glow trailing it. Drawn small — a swarm reads as a flickering cloud. */
  function drawMoth(sx, sy, wolf, dark, facing, flash) {
    const id = num(wolf.id, 0);
    const bob = M.sin(clock * 6 + id * 1.7) * 2;
    const flap = M.sin(clock * 20 + id * 2.3);
    groundShadow(sx, sy, 5);
    ctx.save();
    ctx.translate(sx, sy - 16 - bob);
    // Ember glow halo.
    ctx.globalAlpha = 0.3 + flap * 0.08;
    fill('#ff9a3d');
    rect(-8, -8, 16, 14);
    ctx.globalAlpha = 1;
    // Wings: two 4 px wings each side, beating up and down.
    const wy = -4 - flap * 3;
    fill('#8a4a12');
    rect(-9, wy - 2, 7, 7);
    rect(2, wy - 2, 7, 7);
    fill('#e8862e');
    rect(-8, wy - 1, 5, 5);
    rect(3, wy - 1, 5, 5);
    fill('#f2c94c');
    rect(-7, wy, 2, 2);
    rect(5, wy, 2, 2);
    fill('#5a2a08'); // wing veins
    rect(-7, wy, 1, 4);
    rect(4, wy, 1, 4);
    // Lower wings, smaller, opposite phase.
    const ly = -2 + flap * 2;
    fill('#c96a1e');
    rect(-7, ly, 5, 4);
    rect(2, ly, 5, 4);
    // Body: dark thorax, pale head, two eye dots.
    fill('#3a2412');
    rect(-2, -6, 4, 10);
    fill('#5a3a22');
    rect(-1, -6, 2, 10);
    fill('#f2e3a0');
    rect(-2, -8, 4, 3);
    fill('#14141e');
    rect(-1, -7, 1, 1);
    rect(1, -7, 1, 1);
    // Antennae.
    fill('#3a2412');
    rect(-3, -11, 1, 3);
    rect(2, -11, 1, 3);
    ctx.restore();
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.arc(sx, sy - 16 - bob, 7, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 14;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 30, w, 4);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 30 + 1, (w - 2) * hp / maxHp, 2);
    }
  }

  /** Rootlurker: burrowed it is only a dirt mound with dry vines; breaching
   *  shows a red warning ring; surfaced it is a brown-green root humanoid
   *  with two yellow-glowing eyes. */
  function drawLurker(sx, sy, wolf, dark, facing, flash) {
    const wstate = wolf.mode || wolf.state || 'burrowed';
    if (wstate === 'breach') {
      // Warning ring + a mound cracking open, roots already reaching out.
      groundShadow(sx, sy, 14);
      const pulse = 0.6 + M.sin(clock * 16) * 0.4;
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = '#e5534b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 26, 13, 0, 0, M.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      fill('#5a3a22');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 4, 14, 7, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#7a5230');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 6, 9, 4, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#3e8948');
      rect(sx - 12, sy - 16, 2, 10);
      rect(sx + 8, sy - 18, 2, 12);
      rect(sx + 2, sy - 14, 2, 8);
      fill('#f2c94c');
      rect(sx - 3, sy - 12, 2, 2);
      rect(sx + 3, sy - 12, 2, 2);
      return;
    }
    if (wstate === 'burrowed') {
      // Dirt mound + a few dry vines: the only sign it is there.
      groundShadow(sx, sy, 12);
      fill('#4a2c14');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 2, 15, 7, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#5a3a22');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 4, 11, 5, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#7a5230');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 5, 6, 3, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#3a2c14');
      rect(sx - 9, sy - 8, 2, 5);
      rect(sx + 5, sy - 9, 2, 6);
      fill('#6b4a2a');
      rect(sx - 13, sy - 6, 2, 2);
      rect(sx + 9, sy - 4, 2, 2);
      // Dry vines snaking out of the mound.
      fill('#2f6e39');
      rect(sx - 18, sy - 2, 6, 2);
      rect(sx + 12, sy - 3, 6, 2);
      rect(sx - 4, sy + 2, 2, 4);
      return;
    }
    // Surfaced: a root humanoid, brown-green, eyes two points of yellow light.
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const lunge = wstate === 'chase' ? M.sin(clock * 14) * 2 : 0;
    groundShadow(sx, sy, 15);
    ctx.save();
    ctx.translate(sx, sy - M.abs(lunge) * 0.5);
    ctx.scale(flip, 1);
    const outline = '#241608';
    const bark = '#5a3a22';
    const moss = '#3e8948';
    const root = '#7a5230';
    // Root legs, splayed.
    fill(outline);
    rect(-10, -10, 5, 10);
    rect(5, -10, 5, 10);
    fill(bark);
    rect(-9, -9, 3, 9);
    rect(6, -9, 3, 9);
    fill(root);
    rect(-12, -2, 4, 2);
    rect(10, -2, 4, 2);
    // Body: gnarled trunk, moss on the shoulders.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -20, 13, 12, 0, 0, M.PI * 2);
    ctx.fill();
    fill(bark);
    ctx.beginPath();
    ctx.ellipse(0, -20, 11, 10, 0, 0, M.PI * 2);
    ctx.fill();
    fill(moss);
    ctx.beginPath();
    ctx.ellipse(-4, -28, 7, 4, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(6, -26, 5, 3, 0, 0, M.PI * 2);
    ctx.fill();
    fill(root);
    rect(-6, -24, 2, 8);
    rect(3, -26, 2, 10);
    // Root arms reaching forward.
    fill(outline);
    rect(10, -26, 8, 4);
    rect(-18, -26, 8, 4);
    fill(bark);
    rect(11, -25, 6, 2);
    rect(-17, -25, 6, 2);
    fill(root);
    rect(17, -27, 3, 2);
    rect(-20, -27, 3, 2);
    // Head: a knotted root crown, two yellow eyes.
    fill(outline);
    ctx.beginPath();
    ctx.arc(0, -36, 8, 0, M.PI * 2);
    ctx.fill();
    fill(bark);
    ctx.beginPath();
    ctx.arc(0, -36, 7, 0, M.PI * 2);
    ctx.fill();
    fill(moss);
    rect(-6, -42, 4, 3);
    rect(3, -43, 4, 3);
    fill('#f2c94c');
    rect(-4, -37, 3, 3);
    rect(2, -37, 3, 3);
    if (dark > 0.35) {
      fill('rgba(242, 201, 76, 0.35)');
      rect(-7, -40, 14, 8);
    }
    ctx.restore();
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 20, 14, 18, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 30;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 52, w, 5);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 52 + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  /** Spore Spitter: a purple-capped mushroom creature, its cap dotted with
   *  glowing green spots, its mouth opening and closing as it spits. */
  function drawSpitter(sx, sy, wolf, dark, facing, flash) {
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const wstate = wolf.mode || wolf.state || 'chase';
    const mouth = M.sin(clock * 5 + sx * 0.1) > 0 ? 4 : 2; // mouth opens and closes
    const wobble = M.sin(clock * 3 + sy * 0.05) * 1.5;
    groundShadow(sx, sy, 14);
    ctx.save();
    ctx.translate(sx + wobble, sy);
    ctx.scale(flip, 1);
    const outline = '#2a1230';
    const stem = '#d8c8b8';
    const cap = '#7a3a8a';
    const capDark = '#5a2a68';
    const spot = '#8be06e';
    // Stem: pale, slightly leaning, with a frill.
    fill(outline);
    rect(-7, -18, 14, 18);
    fill(stem);
    rect(-5, -18, 10, 18);
    fill('#b8a898');
    rect(-5, -6, 10, 2);
    fill('#f2ead8');
    rect(-6, -18, 3, 18);
    // Frill ring under the cap.
    fill('#c8b8a8');
    rect(-9, -20, 18, 4);
    // Cap: wide purple dome, darker rim, glowing green spots.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -20, 20, 11, 0, M.PI, 0);
    ctx.closePath();
    ctx.fill();
    fill(cap);
    ctx.beginPath();
    ctx.ellipse(0, -20, 18, 9, 0, M.PI, 0);
    ctx.closePath();
    ctx.fill();
    fill(capDark);
    ctx.beginPath();
    ctx.ellipse(0, -20, 18, 4, 0, 0, M.PI);
    ctx.fill();
    fill(spot);
    rect(-12, -28, 3, 3);
    rect(-2, -30, 3, 3);
    rect(8, -27, 3, 3);
    rect(3, -24, 2, 2);
    rect(-7, -24, 2, 2);
    if (dark > 0.35) {
      fill('rgba(139, 224, 110, 0.35)');
      rect(-14, -31, 28, 10);
    }
    // Face: two white eyes on the stem, a mouth that opens to spit.
    fill('#14141e');
    rect(-4, -14, 2, 2);
    rect(2, -14, 2, 2);
    fill(outline);
    rect(-4, -9, 8, mouth);
    fill('#3a1a3a');
    rect(-3, -9, 6, mouth - 1);
    if (wstate === 'flee') {
      // Panicked: eyes wide, cap tilted back.
      fill('#ffffff');
      rect(-5, -15, 3, 3);
      rect(2, -15, 3, 3);
    }
    ctx.restore();
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 18, 16, 14, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 30;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 44, w, 5);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 44 + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  /** Mist Wisp: a pale-violet floating flame with no legs, a mist tail
   *  and two white-glowing eyes. It bobs as it drifts, and its glow
   *  brightens the nearer it is to draining the keeper. */
  function drawWisp(sx, sy, wolf, dark, facing, flash) {
    const bob = M.sin(clock * 3 + num(wolf.id, 0) * 1.3) * 3;
    const flick = M.sin(clock * 9 + sx * 0.2) * 0.5 + M.sin(clock * 17 + sy * 0.3) * 0.5;
    const fy = sy - 22 - bob;
    // Mist tail: three fading violet wisps trailing below the flame.
    ctx.globalAlpha = 0.35;
    fill('#8a6fd0');
    rect(sx - 6, fy + 8, 4, 10);
    rect(sx + 1, fy + 12, 4, 8);
    ctx.globalAlpha = 0.2;
    fill('#6a4a9a');
    rect(sx - 3, fy + 16, 5, 9);
    rect(sx + 4, fy + 18, 3, 7);
    ctx.globalAlpha = 1;
    // Glow halo, stronger at night.
    ctx.globalAlpha = 0.22 + (dark > 0.35 ? 0.12 : 0) + flick * 0.03;
    fill('#b678e0');
    rect(sx - 16, fy - 16, 32, 32);
    ctx.globalAlpha = 1;
    groundShadow(sx, sy, 8);
    // Flame body: pale violet, lighter core, dark outline.
    fill('#3a2350');
    flameShape(sx, fy + 10, 26, 11, flick);
    fill('#b678e0');
    flameShape(sx, fy + 10, 22, 9, flick * 0.6);
    fill('#e8d5ff');
    flameShape(sx, fy + 10, 12, 5, flick * 0.3);
    fill('#fdf3ff');
    rect(sx - 2, fy - 4, 4, 5);
    // Two white eyes, wide and unblinking.
    fill('#ffffff');
    rect(sx - 6, fy - 6, 3, 3);
    rect(sx + 3, fy - 6, 3, 3);
    fill('#0c0f18');
    rect(sx - 5, fy - 5, 1, 1);
    rect(sx + 4, fy - 5, 1, 1);
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.arc(sx, fy, 10, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 20;
      fill('#0c0f18');
      rect(sx - w / 2, fy - 24, w, 4);
      fill('#e5534b');
      rect(sx - w / 2 + 1, fy - 24 + 1, (w - 2) * hp / maxHp, 2);
    }
  }

  /** Nightwing: a deep-purple bat, wingspan wide, eyes burning red.
   *  Circling it is a small dark silhouette high above its ground shadow;
   *  telegraphing it hovers with wings half-folded; swooping it tucks
   *  into an arrow; grounded it sits low, wings spread, dazed. */
  function drawBat(sx, sy, wolf, dark, facing, flash) {
    const wstate = wolf.mode || wolf.state || 'circle';
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const id = num(wolf.id, 0);
    if (wstate === 'circle' || wstate === 'telegraph') {
      // High overhead: a small silhouette above the playfield, with a
      // circling shadow on the ground marking where it hunts.
      const flap = M.sin(clock * 10 + id * 2.1);
      const hy = sy - 78 - M.sin(clock * 2 + id) * 4;
      groundShadow(sx, sy, 10);
      ctx.save();
      ctx.translate(sx, hy);
      ctx.scale(flip * 0.6, 0.6);
      fill('#1e1030');
      // Wings, beating slowly while it circles.
      const wy = -flap * 4;
      ctx.beginPath();
      ctx.moveTo(-2, -2);
      ctx.lineTo(-22, -10 + wy);
      ctx.lineTo(-14, 2);
      ctx.lineTo(-8, -2);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(2, -2);
      ctx.lineTo(22, -10 + wy);
      ctx.lineTo(14, 2);
      ctx.lineTo(8, -2);
      ctx.closePath();
      ctx.fill();
      // Body + ears + red eyes.
      fill('#2a1844');
      ctx.beginPath();
      ctx.ellipse(0, 0, 6, 8, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#1e1030');
      ctx.beginPath();
      ctx.moveTo(-5, -6);
      ctx.lineTo(-7, -13);
      ctx.lineTo(-2, -7);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(5, -6);
      ctx.lineTo(7, -13);
      ctx.lineTo(2, -7);
      ctx.closePath();
      ctx.fill();
      fill('#ff4d3d');
      rect(-4, -3, 2, 2);
      rect(2, -3, 2, 2);
      ctx.restore();
      if (wstate === 'telegraph') {
        // Locked on: the bat's eyes flare as it commits to the dive.
        ctx.globalAlpha = 0.5 + M.sin(clock * 20) * 0.3;
        fill('#ff4d3d');
        rect(sx - 5, hy - 5, 10, 3);
        ctx.globalAlpha = 1;
      }
      return;
    }
    if (wstate === 'swoop') {
      // Arrow shape: wings tucked, diving fast.
      groundShadow(sx, sy, 12);
      ctx.save();
      ctx.translate(sx, sy - 14);
      ctx.scale(flip, 1);
      fill('#1e1030');
      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.lineTo(-12, -8);
      ctx.lineTo(-6, 0);
      ctx.lineTo(-12, 8);
      ctx.closePath();
      ctx.fill();
      fill('#4a2a6a');
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-8, -5);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-8, 5);
      ctx.closePath();
      ctx.fill();
      fill('#ff4d3d');
      rect(8, -2, 3, 3);
      rect(11, -2, 2, 2);
      ctx.restore();
      return;
    }
    // Grounded: low on the ground, wings spread wide, dazed stars above.
    const wobble = M.sin(clock * 6 + id) * 1.5;
    groundShadow(sx, sy, 14);
    ctx.save();
    ctx.translate(sx + wobble, sy);
    ctx.scale(flip, 1);
    const outline = '#1e1030';
    const wing = '#4a2a6a';
    const wingDark = '#2a1844';
    // Wings spread flat on the ground.
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(-4, -12);
    ctx.lineTo(-26, -22);
    ctx.lineTo(-20, -6);
    ctx.lineTo(-12, -10);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(4, -12);
    ctx.lineTo(26, -22);
    ctx.lineTo(20, -6);
    ctx.lineTo(12, -10);
    ctx.closePath();
    ctx.fill();
    fill(wing);
    ctx.beginPath();
    ctx.moveTo(-4, -12);
    ctx.lineTo(-23, -20);
    ctx.lineTo(-19, -8);
    ctx.lineTo(-12, -11);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(4, -12);
    ctx.lineTo(23, -20);
    ctx.lineTo(19, -8);
    ctx.lineTo(12, -11);
    ctx.closePath();
    ctx.fill();
    fill(wingDark);
    rect(-22, -18, 3, 3);
    rect(19, -18, 3, 3);
    // Body: hunched, ears back, red eyes half-shut.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -10, 9, 8, 0, 0, M.PI * 2);
    ctx.fill();
    fill(wingDark);
    ctx.beginPath();
    ctx.ellipse(0, -10, 7, 6, 0, 0, M.PI * 2);
    ctx.fill();
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(-6, -15);
    ctx.lineTo(-9, -21);
    ctx.lineTo(-3, -16);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(6, -15);
    ctx.lineTo(9, -21);
    ctx.lineTo(3, -16);
    ctx.closePath();
    ctx.fill();
    fill('#ff4d3d');
    rect(-4, -12, 2, 2);
    rect(2, -12, 2, 2);
    ctx.restore();
    fill('#f2c94c');
    rect(sx - 8, sy - 40, 3, 3);
    rect(sx + 4, sy - 44, 3, 3);
    fill('#fdf3c8');
    rect(sx - 7, sy - 39, 1, 1);
    rect(sx + 5, sy - 43, 1, 1);
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 12, 16, 10, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 30;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 48, w, 5);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 48 + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  /** A glowshroom node: a teal-capped mushroom with glowing green spots
   *  and a soft light halo — the harvestable look a Glimmercap Mimic
   *  wears while disguised, and what its spot becomes once revealed. */
  function drawGlowshroom(sx, sy) {
    const pulse = 0.55 + M.abs(M.sin(clock * 2.2 + sx * 0.05)) * 0.45;
    ctx.globalAlpha = 0.22 * pulse;
    fill('#8be06e');
    ctx.beginPath();
    ctx.ellipse(sx, sy - 12, 22, 12, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    groundShadow(sx, sy, 10);
    // Stem: pale, slightly bent.
    fill('#e8e0c8');
    rect(sx - 3, sy - 14, 6, 14);
    fill('#c8b8a0');
    rect(sx + 1, sy - 14, 2, 14);
    // Cap: deep teal dome, darker rim, glowing green spots.
    fill('#1e4a3e');
    ctx.beginPath();
    ctx.ellipse(sx, sy - 14, 15, 9, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#3a7a6a');
    ctx.beginPath();
    ctx.ellipse(sx, sy - 16, 13, 7, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.6 + pulse * 0.4;
    fill('#8be06e');
    rect(sx - 9, sy - 19, 2, 2);
    rect(sx - 1, sy - 22, 2, 2);
    rect(sx + 6, sy - 18, 2, 2);
    rect(sx + 2, sy - 15, 2, 2);
    ctx.globalAlpha = 1;
    // A second, smaller cap behind it — a cluster, not a lone stalk.
    fill('#e8e0c8');
    rect(sx + 10, sy - 9, 4, 9);
    fill('#1e4a3e');
    ctx.beginPath();
    ctx.ellipse(sx + 12, sy - 9, 8, 5, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#3a7a6a');
    ctx.beginPath();
    ctx.ellipse(sx + 12, sy - 10, 7, 4, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.6 + pulse * 0.4;
    fill('#8be06e');
    rect(sx + 9, sy - 12, 2, 2);
    rect(sx + 14, sy - 11, 2, 2);
    ctx.globalAlpha = 1;
  }

  /** Stoneback Crab: a grey stone-shelled crab, moss-green veins across
   *  the dome, two big claws, six legs scuttling sideways. Shelled it
   *  pulls everything in — a closed dome, no legs, no claws, a faint
   *  shimmer over the shell. */
  function drawCrab(sx, sy, wolf, dark, facing, flash) {
    const wstate = wolf.mode || wolf.state || 'wander';
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const id = num(wolf.id, 0);
    groundShadow(sx, sy, 20);
    if (wstate === 'shell') {
      // Closed dome: nothing sticks out, the shell faintly shimmers.
      const shimmer = 0.25 + M.abs(M.sin(clock * 5)) * 0.2;
      ctx.globalAlpha = shimmer;
      fill('#8be06e');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 12, 24, 14, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      fill('#3a4048');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 10, 22, 13, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#6e7686');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 12, 19, 11, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#8b93a3');
      ctx.beginPath();
      ctx.ellipse(sx - 2, sy - 15, 10, 5, 0, 0, M.PI * 2);
      ctx.fill();
      // Moss veins over the dome.
      fill('#3e8948');
      rect(sx - 12, sy - 18, 2, 8);
      rect(sx - 2, sy - 20, 2, 9);
      rect(sx + 8, sy - 17, 2, 7);
      fill('#5ec8b8');
      rect(sx - 6, sy - 16, 2, 2);
      rect(sx + 4, sy - 19, 2, 2);
      // A "3 s" shell timer ticks down above the dome.
      const left = M.max(0, num(wolf.shellT, 0));
      if (left > 0) text(`${M.ceil(left)}`, sx, sy - 34, 12, '#eef1f5', 'center', true);
    } else {
      // Sidestep scuttle: legs ripple sideways, claws held out.
      const scuttle = M.sin(clock * 12 + id * 2.3) * 2;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(flip, 1);
      const outline = '#2c313a';
      const shell = '#6e7686';
      const shellLight = '#aab2c0';
      const moss = '#3e8948';
      // Six legs, three a side, rippling as it strafes.
      fill(outline);
      for (let i = 0; i < 3; i += 1) {
        const lx = -14 + i * 12;
        const lift = (i % 2 === 0 ? scuttle : -scuttle) * 0.5;
        rect(lx - 2, -8 + lift, 4, 8 - lift);
        rect(lx + 14 - 2, -8 - lift, 4, 8 + lift);
      }
      fill(shell);
      for (let i = 0; i < 3; i += 1) {
        const lx = -14 + i * 12;
        const lift = (i % 2 === 0 ? scuttle : -scuttle) * 0.5;
        rect(lx - 1, -7 + lift, 2, 7 - lift);
        rect(lx + 14 - 1, -7 - lift, 2, 7 + lift);
      }
      // Claws: big, held forward, pale tips that snap.
      const snap = wstate === 'chase' ? M.sin(clock * 18) * 2 : 0;
      fill(outline);
      ctx.beginPath();
      ctx.ellipse(20, -10, 9, 7, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(18, -16, 6, 5, 0, 0, M.PI * 2);
      ctx.fill();
      fill(shell);
      ctx.beginPath();
      ctx.ellipse(20, -10, 7, 5, 0, 0, M.PI * 2);
      ctx.fill();
      fill(shellLight);
      ctx.beginPath();
      ctx.moveTo(24, -16);
      ctx.lineTo(30, -20 - snap);
      ctx.lineTo(28, -12);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(24, -6);
      ctx.lineTo(30, -2 + snap);
      ctx.lineTo(27, -10);
      ctx.closePath();
      ctx.fill();
      fill(outline);
      ctx.beginPath();
      ctx.ellipse(-20, -10, 7, 6, 0, 0, M.PI * 2);
      ctx.fill();
      fill(shell);
      ctx.beginPath();
      ctx.ellipse(-20, -10, 5, 4, 0, 0, M.PI * 2);
      ctx.fill();
      fill(shellLight);
      ctx.beginPath();
      ctx.moveTo(-24, -14);
      ctx.lineTo(-29, -18 + snap);
      ctx.lineTo(-27, -11);
      ctx.closePath();
      ctx.fill();
      // Shell dome: wide, flat, stone-grey with moss veins.
      fill(outline);
      ctx.beginPath();
      ctx.ellipse(0, -14, 21, 11, 0, 0, M.PI * 2);
      ctx.fill();
      fill(shell);
      ctx.beginPath();
      ctx.ellipse(0, -14, 19, 9, 0, 0, M.PI * 2);
      ctx.fill();
      fill(shellLight);
      ctx.beginPath();
      ctx.ellipse(-2, -17, 11, 4, 0, 0, M.PI * 2);
      ctx.fill();
      fill(moss);
      rect(-12, -20, 2, 6);
      rect(-1, -22, 2, 7);
      rect(9, -19, 2, 5);
      fill('#5ec8b8');
      rect(-7, -18, 2, 2);
      rect(5, -20, 2, 2);
      // Eye stalks: two black dots on short stalks at the front.
      fill(outline);
      rect(14, -24, 2, 5);
      rect(18, -24, 2, 5);
      fill('#14141e');
      rect(14, -26, 3, 3);
      rect(18, -26, 3, 3);
      fill('#f2f0e4');
      rect(15, -25, 1, 1);
      rect(19, -25, 1, 1);
      ctx.restore();
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 14, 20, 12, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 34;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 46, w, 5);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 46 + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  /** Glimmercap Mimic: disguised it IS a glowshroom node — same drawing,
   *  no tell at all unless the Hunter's Charm spots it ("!" above).
   *  Revealing it opens the cap into a jaw full of white fangs; revealed
   *  it is a low purple-capped lunging thing, teeth bared, spots glowing. */
  function drawMimic(sx, sy, wolf, dark, facing, flash) {
    const wstate = wolf.mode || wolf.state || 'disguise';
    if (wstate === 'disguise') {
      drawGlowshroom(sx, sy);
      if (wolf.spotted === true) {
        // The Hunter's Charm gives it away: a gold "!" bobs above the cap.
        const bob = M.sin(clock * 6) * 3;
        text('!', sx, sy - 40 + bob, 20, '#f2c94c', 'center', true);
      }
      return;
    }
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const id = num(wolf.id, 0);
    const lunge = wstate === 'chase' ? M.sin(clock * 16 + id) * 2 : 0;
    groundShadow(sx, sy, 14);
    ctx.save();
    ctx.translate(sx, sy - M.abs(lunge) * 0.5);
    ctx.scale(flip, 1);
    const outline = '#241a30';
    const cap = '#7a3a8a';
    const capLight = '#b678e0';
    const jaw = '#3a2438';
    // The reveal: the cap splits open — upper jaw up, lower jaw down.
    const open = wstate === 'reveal' ? 0.5 + M.sin(clock * 10) * 0.2 : 1;
    const jawGap = 8 * open;
    // Lower jaw: pale stem turned chin, fangs pointing up.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -6 + jawGap, 12, 6, 0, 0, M.PI * 2);
    ctx.fill();
    fill(jaw);
    ctx.beginPath();
    ctx.ellipse(0, -6 + jawGap, 10, 4, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#f2f0e4');
    for (const fx of [-7, -3, 1, 5]) {
      ctx.beginPath();
      ctx.moveTo(fx - 2, -8 + jawGap);
      ctx.lineTo(fx, -14 + jawGap);
      ctx.lineTo(fx + 2, -8 + jawGap);
      ctx.closePath();
      ctx.fill();
    }
    // Upper jaw: the purple cap, fangs pointing down, spots glowing.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(0, -18 - jawGap, 15, 10, 0, 0, M.PI * 2);
    ctx.fill();
    fill(cap);
    ctx.beginPath();
    ctx.ellipse(0, -18 - jawGap, 13, 8, 0, 0, M.PI * 2);
    ctx.fill();
    fill(capLight);
    ctx.beginPath();
    ctx.ellipse(-2, -22 - jawGap, 7, 4, 0, 0, M.PI * 2);
    ctx.fill();
    fill('#8be06e');
    rect(-9, -22 - jawGap, 2, 2);
    rect(-1, -25 - jawGap, 2, 2);
    rect(6, -21 - jawGap, 2, 2);
    fill('#f2f0e4');
    for (const fx of [-8, -4, 0, 4, 8]) {
      ctx.beginPath();
      ctx.moveTo(fx - 2, -12 - jawGap);
      ctx.lineTo(fx, -6 - jawGap);
      ctx.lineTo(fx + 2, -12 - jawGap);
      ctx.closePath();
      ctx.fill();
    }
    // Eyes: two furious green dots under the cap's rim.
    fill('#8be06e');
    rect(-7, -16 - jawGap, 3, 3);
    rect(4, -16 - jawGap, 3, 3);
    // Root-feet, scrabbling as it lunges.
    fill(outline);
    rect(-9, -2, 4, 4 + (lunge > 0 ? 2 : 0));
    rect(5, -2, 4, 4 + (lunge < 0 ? 2 : 0));
    ctx.restore();
    if (wstate === 'reveal') {
      text('Mimic!', sx, sy - 44, 14, '#e8b4ff', 'center', true);
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 14, 15, 11, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 26;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 46, w, 5);
      fill('#e5534b');
      rect(sx - w / 2 + 1, sy - 46 + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  /** Hollow Warden: a tall skeletal guardian — bone-white ribs over a
   *  hollow chest where a violet flame burns, a skull with two hollow
   *  eye sockets, a tattered deep-violet cloak, and a broken sword held
   *  low. Dormant it stands still, flame banked low; enraged its eyes
   *  burn red and the chest flame flares. Terraria pixel-art, 2–3 px
   *  detail, Deep Isle palette (violet shadows, cold bone). */
  function drawWarden(sx, sy, wolf, dark, facing, flash) {
    const wstate = wolf.mode || wolf.state || 'dormant';
    const flip = M.cos(facing) < 0 ? -1 : 1;
    const enraged = wolf.enraged === true;
    const dormant = wstate === 'dormant';
    const sway = dormant ? M.sin(clock * 1.2) * 1 : M.sin(clock * 6) * 1.5;
    const flame = dormant ? 0.5 : enraged ? 1.4 : 1;
    groundShadow(sx, sy, 22);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(flip, 1);
    const bone = '#e8e0d0';
    const boneDark = '#b8ac96';
    const outline = '#241a30';
    const cloak = '#3a2a52';
    const cloakDark = '#241a38';
    const cloakTear = '#5a3a7a';
    // Tattered cloak: wide at the hem, torn points, drifting with the sway.
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(-16, -58);
    ctx.lineTo(16, -58);
    ctx.lineTo(22 + sway, -2);
    ctx.lineTo(14, -8);
    ctx.lineTo(10, 0);
    ctx.lineTo(4, -6);
    ctx.lineTo(0, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-12, 0);
    ctx.lineTo(-18, -8);
    ctx.lineTo(-22 + sway, -2);
    ctx.closePath();
    ctx.fill();
    fill(cloak);
    ctx.beginPath();
    ctx.moveTo(-14, -56);
    ctx.lineTo(14, -56);
    ctx.lineTo(20 + sway, -4);
    ctx.lineTo(13, -9);
    ctx.lineTo(9, -1);
    ctx.lineTo(4, -7);
    ctx.lineTo(0, -1);
    ctx.lineTo(-5, -7);
    ctx.lineTo(-11, -1);
    ctx.lineTo(-17, -9);
    ctx.lineTo(-20 + sway, -4);
    ctx.closePath();
    ctx.fill();
    fill(cloakTear);
    rect(-12, -52, 2, 10);
    rect(8, -48, 2, 12);
    rect(-2, -30, 2, 8);
    if (enraged) {
      ctx.globalAlpha = 0.3 + M.sin(clock * 8) * 0.1;
      fill('#b678e0'); // violet hem glow
      rect(-20, -6, 40, 3);
      ctx.globalAlpha = 1;
    }
    // Legs: two bone shins below the cloak hem, still as a statue.
    fill(outline);
    rect(-9, -4, 5, 6);
    rect(4, -4, 5, 6);
    fill(bone);
    rect(-8, -4, 3, 5);
    rect(5, -4, 3, 5);
    // Ribcage: bone ribs arcing over the hollow chest.
    fill(outline);
    rect(-11, -52, 22, 26);
    fill(boneDark);
    rect(-9, -50, 18, 22);
    // Hollow chest: a dark cavity where the violet flame burns.
    fill('#160a24');
    ctx.beginPath();
    ctx.ellipse(0, -40, 7, 9, 0, 0, M.PI * 2);
    ctx.fill();
    const flick = M.sin(clock * 9) * 0.5;
    ctx.globalAlpha = 0.35 + flame * 0.25;
    fill('#b678e0');
    flameShape(0, -32, 15 * flame, 7, flick);
    ctx.globalAlpha = 1;
    fill('#e8d5ff');
    flameShape(0, -32, 9 * flame, 4, -flick);
    fill('#fdf3ff');
    rect(-1, -40, 2, 3);
    // Ribs: 2 px bone bars across the chest, broken on one side.
    fill(bone);
    rect(-9, -50, 18, 2);
    rect(-9, -45, 7, 2);
    rect(3, -45, 6, 2);
    rect(-9, -40, 5, 2);
    rect(5, -40, 4, 2);
    rect(-9, -35, 18, 2);
    fill(boneDark);
    rect(-9, -30, 18, 2);
    // Shoulders: bone pauldrons, one cracked.
    fill(outline);
    ctx.beginPath();
    ctx.ellipse(-13, -54, 7, 5, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(13, -54, 7, 5, 0, 0, M.PI * 2);
    ctx.fill();
    fill(bone);
    ctx.beginPath();
    ctx.ellipse(-13, -55, 5, 3, 0, 0, M.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(13, -55, 5, 3, 0, 0, M.PI * 2);
    ctx.fill();
    fill(outline);
    rect(11, -58, 2, 4);
    // Skull: tall, hollow eye sockets, a jaw of small teeth.
    fill(outline);
    ctx.beginPath();
    ctx.arc(0, -66, 9, 0, M.PI * 2);
    ctx.fill();
    fill(bone);
    ctx.beginPath();
    ctx.arc(0, -66, 7, 0, M.PI * 2);
    ctx.fill();
    fill(boneDark);
    rect(-7, -60, 14, 3);
    fill('#160a24');
    rect(-5, -68, 3, 3);
    rect(2, -68, 3, 3);
    rect(-1, -61, 2, 2);
    // Crown: two curved bone horns rising from the skull.
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(-6, -72);
    ctx.lineTo(-12, -84);
    ctx.lineTo(-8, -84);
    ctx.lineTo(-3, -73);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(6, -72);
    ctx.lineTo(12, -84);
    ctx.lineTo(8, -84);
    ctx.lineTo(3, -73);
    ctx.closePath();
    ctx.fill();
    fill(bone);
    ctx.beginPath();
    ctx.moveTo(-5, -72);
    ctx.lineTo(-10, -82);
    ctx.lineTo(-8, -82);
    ctx.lineTo(-4, -72);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(5, -72);
    ctx.lineTo(10, -82);
    ctx.lineTo(8, -82);
    ctx.lineTo(4, -72);
    ctx.closePath();
    ctx.fill();
    // Eyes: violet embers in the sockets — red when enraged.
    const eyeGlow = enraged ? '#ff4d3d' : '#b678e0';
    fill(eyeGlow);
    rect(-5, -68, 2, 2);
    rect(2, -68, 2, 2);
    if (dark > 0.35 || enraged) {
      ctx.globalAlpha = 0.45;
      fill(eyeGlow);
      rect(-7, -70, 14, 6);
      ctx.globalAlpha = 1;
    }
    // Teeth: 2 px bone ticks along the jaw.
    fill(bone);
    rect(-4, -59, 2, 2);
    rect(-1, -59, 2, 2);
    rect(2, -59, 2, 2);
    // Right arm: bone, reaching down to the sword hilt.
    fill(outline);
    rect(14, -52, 4, 12);
    fill(bone);
    rect(15, -52, 2, 11);
    fill(bone);
    rect(13, -42, 4, 3);
    // Broken sword: held low in the right hand, grey blade snapped
    // jagged halfway, a violet glint along the break.
    const raise = wstate === 'sweep' ? -14 : 0;
    fill(outline);
    ctx.beginPath();
    ctx.moveTo(14, -44 + raise);
    ctx.lineTo(30, -30 + raise);
    ctx.lineTo(34, -16 + raise);
    ctx.lineTo(28, -14 + raise);
    ctx.lineTo(24, -28 + raise);
    ctx.lineTo(10, -40 + raise);
    ctx.closePath();
    ctx.fill();
    fill('#8b93a3');
    ctx.beginPath();
    ctx.moveTo(15, -43 + raise);
    ctx.lineTo(29, -30 + raise);
    ctx.lineTo(32, -18 + raise);
    ctx.lineTo(29, -16 + raise);
    ctx.lineTo(25, -28 + raise);
    ctx.lineTo(12, -40 + raise);
    ctx.closePath();
    ctx.fill();
    fill('#e8d5ff');
    rect(26, -26 + raise, 2, 2);
    fill('#7a5230');
    rect(10, -42 + raise, 6, 4);
    fill('#c8a24a');
    rect(9, -44 + raise, 8, 2);
    // Left arm: bone fingers curled around the cloak's edge.
    fill(bone);
    rect(-18, -46, 3, 10);
    rect(-18, -38, 6, 2);
    ctx.restore();
    if (dormant) {
      textOutlined('?', sx, sy - 84, 15, '#b678e0', 'center', true);
    } else if (enraged) {
      textOutlined('!', sx, sy - 84, 17, '#ff4d3d', 'center', true);
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.6;
      fill('#ffffff');
      ctx.beginPath();
      ctx.ellipse(sx, sy - 40, 18, 34, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const hp = num(wolf.hp, -1);
    const maxHp = num(wolf.maxHp, 0);
    if (hp >= 0 && maxHp > 0 && hp < maxHp) {
      const w = 44;
      fill('#0c0f18');
      rect(sx - w / 2, sy - 92, w, 5);
      fill('#b678e0');
      rect(sx - w / 2 + 1, sy - 92 + 1, (w - 2) * hp / maxHp, 3);
    }
  }

  function spawnAmbient(state, island, dt) {
    ambientTimer -= dt;
    if (ambientTimer > 0) return;
    ambientTimer = 0.12;
    let slot = null;
    for (const p of ambient) {
      if (!p.active) { slot = p; break; }
    }
    if (!slot) return;
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, island.cx);
    const py = num(player.y, island.cy);
    const roll = hash2(M.floor(clock * 8), M.floor(clock * 3), num(state.seed, 1));
    let fire = null;
    for (const s of arr(state.structures)) {
      if (s && s.lit !== false && (s.kind === 'campfire' || s.kind === 'signal')) {
        const d = M.hypot(s.x - px, s.y - py);
        if (d < 700) { fire = s; break; }
      }
    }
    if (fire && roll < 0.62) {
      const big = fire.kind === 'signal';
      slot.active = true;
      slot.kind = roll < 0.35 ? 'smoke' : 'ember';
      slot.x = fire.x + (hash2(M.floor(clock * 8), 5, 3) - 0.5) * 16 * (big ? 1.5 : 1);
      slot.y = fire.y + (hash2(M.floor(clock * 8), 6, 3) - 0.5) * 8;
      slot.z = big ? 34 : 22;
      slot.vx = (hash2(M.floor(clock * 8), 7, 3) - 0.5) * 8;
      slot.vy = 0;
      slot.vz = 26 + hash2(M.floor(clock * 8), 8, 3) * 18;
      slot.life = slot.maxLife = slot.kind === 'smoke' ? 1.6 : 0.9;
      slot.size = slot.kind === 'smoke' ? 5 : 2;
    } else if (roll < 0.82) {
      slot.active = true;
      slot.kind = 'leaf';
      slot.x = px + (hash2(M.floor(clock * 8), 11, 3) - 0.5) * 500;
      slot.y = py + (hash2(M.floor(clock * 8), 12, 3) - 0.5) * 300;
      slot.z = 40 + hash2(M.floor(clock * 8), 13, 3) * 30;
      slot.vx = 6 + hash2(M.floor(clock * 8), 14, 3) * 10;
      slot.vy = 3;
      slot.vz = -12;
      slot.life = slot.maxLife = 2.4;
      slot.size = 3;
    } else {
      slot.active = true;
      slot.kind = 'dust';
      slot.x = px + (hash2(M.floor(clock * 8), 21, 3) - 0.5) * 260;
      slot.y = py + (hash2(M.floor(clock * 8), 22, 3) - 0.5) * 160;
      slot.z = 4 + hash2(M.floor(clock * 8), 23, 3) * 24;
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
      if (p.kind === 'leaf') p.x += M.sin(clock * 3 + p.y * 0.05) * 12 * dt;
    }
  }

  function drawAmbientParticle(p) {
    const s = worldToScreen(p.x, p.y);
    if (s.x < -20 || s.x > W + 20 || s.y < -60 || s.y > H + 20) return;
    const life = clamp01(p.life / p.maxLife);
    const y = s.y - p.z;
    if (p.kind === 'smoke') {
      ctx.globalAlpha = life * 0.28;
      fill('#9aa0ae');
      ctx.beginPath();
      ctx.arc(s.x, y, p.size, 0, M.PI * 2);
      ctx.fill();
    } else if (p.kind === 'ember') {
      ctx.globalAlpha = clamp01(life * 1.4);
      fill('#ffb347');
      rect(s.x - 1, y - 1, 3, 3);
      fill('#fdf3c8');
      rect(s.x, y, 1, 1);
    } else if (p.kind === 'leaf') {
      ctx.globalAlpha = clamp01(life * 1.2);
      fill('#79d95f');
      rect(s.x - 1, y - 1, 3, 2);
      fill('#3f8f31');
      rect(s.x, y, 1, 1);
    } else {
      ctx.globalAlpha = life * 0.35;
      fill('#eef1f5');
      rect(s.x, y, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  function drawWorld(state) {
    if (!state || typeof state !== 'object') state = EMPTY_OBJ;
    const island = islandOf(state);
    const seed = num(state.seed, 1);
    const dark = darknessOf(state);
    const player = state && typeof state.player === 'object' && state.player !== null ? state.player : EMPTY_OBJ;
    updateCamera(player);
    zoom = clamp(num(state.shotZoom, 1), 0.4, 1);
    const invulnNow = M.max(num(player.invulnT, 0), num(player.invulnerable, 0));
    if (invulnNow > lastInvuln + 0.05 && invulnNow > 0.4) keeperFlash = 1;
    lastInvuln = invulnNow;
    keeperFlash = M.max(0, keeperFlash - 0.06);
    const shakeT = num(state.shakeT, 0);
    const shakeMag = state.shake !== undefined ? num(state.shake, 0) : clamp01(shakeT / 0.35) * 7;
    const shX = shakeMag > 0 ? (hash2(M.floor(clock * 47), 1, 7) - 0.5) * shakeMag * 2 : 0;
    const shY = shakeMag > 0 ? (hash2(M.floor(clock * 47), 2, 7) - 0.5) * shakeMag * 2 : 0;

    ctx.save();
    ctx.translate(shX, shY);
    drawGround(state, island, seed, dark);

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
      if (s.x < -90 || s.x > W + 90 || s.y < -130 || s.y > H + 90) continue;
      if (entry.kind === 'node') {
        const zone = zoneAt(num(ref.x, island.cx), num(ref.y, island.cy), island);
        const variant = ref.variant !== undefined
          ? num(ref.variant, 0)
          : M.floor(hash2(M.round(ref.x), M.round(ref.y), seed) * 3);
        if (ref.alive === false) {
          if (ref.kind === 'tree') {
            // Cleared tree: a low stump — wide top, pale heart, root flares.
            groundShadow(s.x, s.y, 10);
            fill('#3a2412');
            rect(s.x - 9, s.y - 6, 18, 6);
            rect(s.x - 12, s.y - 1, 4, 2);
            rect(s.x + 8, s.y - 1, 4, 2);
            fill('#7a5230');
            ctx.beginPath();
            ctx.ellipse(s.x, s.y - 6, 9, 3, 0, 0, M.PI * 2);
            ctx.fill();
            fill('#c8a24a');
            ctx.beginPath();
            ctx.ellipse(s.x, s.y - 6, 6, 2, 0, 0, M.PI * 2);
            ctx.fill();
          } else if (ref.kind === 'rock') {
            groundShadow(s.x, s.y, 7);
            fill('#6e7686');
            rect(s.x - 6, s.y - 4, 12, 4);
            fill('#aab2c0');
            rect(s.x - 4, s.y - 4, 4, 2);
          }
          continue;
        }
        if (ref.active === false) continue;
        if (ref.kind === 'tree') drawTree(s.x, s.y, variant, zone, seed, ref.species);
        else if (ref.kind === 'rock') drawRock(s.x, s.y, variant);
        else if (ref.kind === 'bush') drawBush(s.x, s.y, variant);
        else if (ref.kind === 'herb') drawHerb(s.x, s.y, variant);
        else if (ref.kind === 'crystal') drawCrystal(s.x, s.y, variant);
        else if (ref.kind === 'seashell') drawSeashell(s.x, s.y, variant);
        else if (ref.kind === 'shorecrab') drawShorecrab(s.x, s.y, variant);
      } else if (entry.kind === 'stone') {
        const variant = ref.variant !== undefined
          ? num(ref.variant, 0)
          : M.floor(hash2(M.round(ref.x), M.round(ref.y), seed) * 3);
        drawStone(s.x, s.y, variant, ref.read === true, runeGlow);
      } else if (entry.kind === 'struct') {
        if (ref.kind === 'campfire') drawCampfire(s.x, s.y, ref.lit !== false, false);
        else if (ref.kind === 'signal') drawCampfire(s.x, s.y, ref.lit !== false, true);
        else if (ref.kind === 'shelter') drawShelter(s.x, s.y);
        else if (ref.kind === 'bench') drawBench(s.x, s.y);
        else if (ref.kind === 'trap') drawTrap(s.x, s.y, ref.sprung === true);
        else if (ref.kind === 'rtrap') drawRtrap(s.x, s.y);
        else if (ref.kind === 'fence') drawFence(s.x, s.y);
        else if (ref.kind === 'watchtower') drawWatchtower(s.x, s.y);
        else if (ref.kind === 'farm') drawFarm(s.x, s.y, num(ref.berries, 0));
      } else if (entry.kind === 'wolf') {
            let facing = 0;
        const mode = ref.mode || ref.state || 'wander';
        if (mode === 'chase' || mode === 'stare' || mode === 'tamed') {
          facing = M.atan2(num(player.y, island.cy) - ref.y, num(player.x, island.cx) - ref.x);
        } else {
          facing = M.atan2(num(ref.wanderY, ref.y + 1) - ref.y, num(ref.wanderX, ref.x + 1) - ref.x);
        }
            const prev = wolfFlash.get(ref.id);
        const hp = num(ref.hp, -1);
        let flash = 0;
        if (prev !== undefined) {
          if (hp >= 0 && hp < prev.hp) wolfFlash.set(ref.id, { hp, flash: 1 });
          else {
            const entry2 = wolfFlash.get(ref.id);
            flash = M.max(0, entry2.flash - 0.06);
            wolfFlash.set(ref.id, { hp: prev.hp, flash });
          }
        } else if (hp >= 0) {
          wolfFlash.set(ref.id, { hp, flash: 0 });
        }
        if (ref.kind === 'boar') drawBoar(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'moth') drawMoth(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'lurker') drawLurker(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'spitter') drawSpitter(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'wisp') drawWisp(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'crab') drawCrab(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'mimic') drawMimic(s.x, s.y, ref, dark, facing, flash);
        else if (ref.kind === 'bat') {
          // Telegraph: a pulsing red line from the bat to its locked target.
          if (mode === 'telegraph') {
            const lock = worldToScreen(num(ref.lockX, ref.x), num(ref.lockY, ref.y));
            ctx.globalAlpha = 0.55 + M.sin(clock * 20) * 0.25;
            ctx.strokeStyle = '#e5534b';
            ctx.lineWidth = 3;
            ctx.setLineDash([8, 6]);
            ctx.beginPath();
            ctx.moveTo(s.x, s.y - 78);
            ctx.lineTo(lock.x, lock.y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;
          }
          drawBat(s.x, s.y, ref, dark, facing, flash);
        }
        else if (ref.kind === 'warden') {
          // Sweep telegraph: a pulsing red 180° arc in front of the Warden.
          if (mode === 'sweep') {
            const tip = worldToScreen(num(ref.x, 0) + num(ref.sweepDirX, 1) * 10, num(ref.y, 0) + num(ref.sweepDirY, 0) * 10);
            const dir = M.atan2(tip.y - (s.y - 30), tip.x - s.x);
            ctx.globalAlpha = 0.5 + M.sin(clock * 20) * 0.25;
            fill('#e5534b');
            ctx.beginPath();
            ctx.moveTo(s.x, s.y - 30);
            ctx.arc(s.x, s.y - 30, 52, dir - M.PI / 2, dir + M.PI / 2);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 1;
          }
          // Fire-line telegraph: a pulsing red line from the Warden toward
          // its locked target — step off the line before it fires.
          if (mode === 'fireline') {
            const lock = worldToScreen(num(ref.fireLockX, ref.x), num(ref.fireLockY, ref.y));
            ctx.globalAlpha = 0.55 + M.sin(clock * 20) * 0.25;
            ctx.strokeStyle = '#e5534b';
            ctx.lineWidth = 5;
            ctx.setLineDash([10, 6]);
            ctx.beginPath();
            ctx.moveTo(s.x, s.y - 20);
            ctx.lineTo(lock.x, lock.y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;
          }
          drawWarden(s.x, s.y, ref, dark, facing, flash);
        }
        else drawWolf(s.x, s.y, ref, dark, facing, flash);
      } else if (entry.kind === 'player') {
        drawKeeper(s.x, s.y, ref, state, keeperFlash);
      } else if (entry.kind === 'particle') {
        drawWorldParticle(s, ref);
      }
    }

    // Revealed mimic spots: a real glowshroom now grows where the mimic
    // sat — the island remembers the trick, and so should the keeper.
    for (const spot of arr(state.mimicSpots)) {
      if (!spot) continue;
      const s = worldToScreen(num(spot.x, island.cx), num(spot.y, island.cy));
      if (s.x < -80 || s.x > W + 80 || s.y < -80 || s.y > H + 80) continue;
      drawGlowshroom(s.x, s.y);
    }

    // The Memory Compass, waiting at the spawn point once all 5 stones
    // are read: a gold compass rose, gently pulsing, walk over it to take it.
    const compassSpot = state && typeof state.compassSpot === 'object' && state.compassSpot !== null ? state.compassSpot : null;
    if (compassSpot && compassSpot.taken !== true) {
      const s = worldToScreen(num(compassSpot.x, island.cx), num(compassSpot.y, island.cy));
      if (s.x > -80 && s.x < W + 80 && s.y > -80 && s.y < H + 80) {
        const pulse = 0.6 + M.sin(clock * 4) * 0.4;
        ctx.globalAlpha = 0.3 + pulse * 0.3;
        fill('#f2c94c');
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, 26, 13, 0, 0, M.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        fill('#c8a24a');
        ctx.beginPath();
        ctx.arc(s.x, s.y - 14, 10, 0, M.PI * 2);
        ctx.fill();
        fill('#fdf3c8');
        ctx.beginPath();
        ctx.arc(s.x, s.y - 14, 7, 0, M.PI * 2);
        ctx.fill();
        fill('#b678e0');
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - 22);
        ctx.lineTo(s.x + 3, s.y - 14);
        ctx.lineTo(s.x, s.y - 6);
        ctx.lineTo(s.x - 3, s.y - 14);
        ctx.closePath();
        ctx.fill();
        fill('#e5534b');
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - 14);
        ctx.lineTo(s.x + 6, s.y - 17);
        ctx.lineTo(s.x, s.y - 11);
        ctx.lineTo(s.x - 6, s.y - 17);
        ctx.closePath();
        ctx.fill();
        text('Memory Compass', s.x, s.y - 34, 12, '#f2c94c', 'center', true);
      }
    }

    // Fishing: the bobber bobs on the water past the shore, ripples
    // widening; on a bite it dips and flashes '!'. With no line out,
    // a rod in hand shows the cast spot as a faint pulsing ring.
    {
      const fishing = state && typeof state.fishing === 'object' && state.fishing !== null ? state.fishing : null;
      if (fishing) {
        const s = worldToScreen(num(fishing.x, island.cx), num(fishing.y, island.cy));
        if (s.x > -80 && s.x < W + 80 && s.y > -80 && s.y < H + 80) {
          const bite = fishing.state === 'bite';
          const rip = 10 + ((clock * 20) % 14);
          ctx.strokeStyle = bite ? '#f2c94c' : 'rgba(159, 196, 224, 0.7)';
          ctx.lineWidth = bite ? 3 : 2;
          ctx.beginPath();
          ctx.arc(s.x, s.y, rip, 0, M.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(s.x, s.y, rip * 0.6, 0, M.PI * 2);
          ctx.stroke();
          const dip = bite ? 3 + M.sin(clock * 20) * 2 : M.sin(clock * 3) * 1.5;
          fill('#e5534b');
          ctx.beginPath();
          ctx.arc(s.x, s.y - 4 + dip, 5, 0, M.PI * 2);
          ctx.fill();
          fill('#f2f0e4');
          ctx.beginPath();
          ctx.arc(s.x, s.y - 6 + dip, 5, M.PI, M.PI * 2);
          ctx.fill();
          if (bite) textOutlined('!', s.x, s.y - 26, 20, '#f2c94c', 'center', true);
        }
      } else if (state && state.tools && state.tools.rod === true) {
        const player = state.player || EMPTY_OBJ;
        const px = num(player.x, island.cx);
        const py = num(player.y, island.cy);
        const dCentre = M.hypot(px - island.cx, py - island.cy);
        if (dCentre >= island.radius - 240 && dCentre > 0.01) {
          const bx = island.cx + ((px - island.cx) / dCentre) * (island.radius + 50);
          const by = island.cy + ((py - island.cy) / dCentre) * (island.radius + 50);
          const s = worldToScreen(bx, by);
          if (s.x > -80 && s.x < W + 80 && s.y > -80 && s.y < H + 80) {
            ctx.globalAlpha = 0.5 + M.sin(clock * 4) * 0.25;
            ctx.strokeStyle = '#9fc4e0';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(s.x, s.y, 12, 0, M.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }
      }
    }

    // Poison clouds (Spore Spitter) and spore shots in flight, in world space.
    for (const c of arr(state.clouds)) {
      if (!c) continue;
      const s = worldToScreen(num(c.x, island.cx), num(c.y, island.cy));
      if (s.x < -80 || s.x > W + 80 || s.y < -80 || s.y > H + 80) continue;
      const left = 1 - clamp01(num(c.t, 0) / M.max(0.01, num(c.dur, 3)));
      ctx.globalAlpha = 0.28 + left * 0.2;
      fill('#7a9a3a');
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, 52, 26, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.35 + left * 0.25;
      fill('#8be06e');
      ctx.beginPath();
      ctx.ellipse(s.x - 14, s.y - 4, 16, 8, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(s.x + 16, s.y + 2, 13, 6, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#c8f27a');
      rect(s.x - 6 + M.sin(clock * 4) * 8, s.y - 10, 3, 3);
      rect(s.x + 8 - M.sin(clock * 5) * 6, s.y - 6, 2, 2);
      ctx.globalAlpha = 1;
    }
    for (const sh of arr(state.shots)) {
      if (!sh) continue;
      const s = worldToScreen(num(sh.x, island.cx), num(sh.y, island.cy));
      const arc = M.sin(clamp01(num(sh.t, 0) / M.max(0.01, num(sh.dur, 0.7))) * M.PI) * 26;
      fill('#8be06e');
      ctx.beginPath();
      ctx.arc(s.x, s.y - arc, 5, 0, M.PI * 2);
      ctx.fill();
      fill('#c8f27a');
      ctx.beginPath();
      ctx.arc(s.x, s.y - arc, 2, 0, M.PI * 2);
      ctx.fill();
    }

    spawnAmbient(state, island, 1 / 60);
    updateAmbient(1 / 60);
    for (const p of ambient) {
      if (p.active) drawAmbientParticle(p);
    }

    for (const f of arr(state.floaters)) {
      if (!f) continue;
      let life;
      if (f.life !== undefined && f.maxLife !== undefined) {
        life = clamp01(num(f.life, 0) / M.max(0.01, num(f.maxLife, 1)));
      } else {
        life = clamp01(num(f.t, 0));
      }
      const s = worldToScreen(num(f.x, island.cx), num(f.y, island.cy));
      const rise = (1 - life) * 30;
      ctx.globalAlpha = clamp01(life * 1.6);
      textOutlined(f.text || '', s.x, s.y - 44 - rise, 15, f.color || '#f2c94c', 'center', true);
      ctx.globalAlpha = 1;
    }

    // Boss warning: a pulsing red ring + "!" at the arrival point, for
    // the 2 s before the boss appears (see bossDirector in world.js).
    if (state.bossWarn) {
      const bw = state.bossWarn;
      const s = worldToScreen(num(bw.x, island.cx), num(bw.y, island.cy));
      const pulse = 0.6 + 0.4 * Math.sin(num(state.elapsed, 0) * 8);
      ctx.globalAlpha = clamp01(pulse);
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 26, 0, M.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      textOutlined('!', s.x, s.y - 34, 22, '#ff3b30', 'center', true);
    }
    ctx.restore();

    if (dark > 0.02) drawLighting(state, island, dark, ember);
    drawFireGlow(state, dark, ember);
    if (dark > 0.3 || (state && state.phase === 'dawn')) {
      ctx.globalAlpha = 0.05;
      fill(dark > 0.5 ? '#a8b8d8' : '#f2e3c8');
      for (let i = 0; i < 3; i += 1) {
        const fx = ((i * 430 + clock * 9) % 1500) - 110;
        const fy = 190 + i * 170 + M.sin(clock * 0.4 + i * 2) * 12;
        ctx.beginPath();
        ctx.ellipse(fx, fy, 190, 26, 0, 0, M.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (dark > 0.25) drawSky(state, island, dark);
    if (state && (state.sanityFray === true || state.whisper === true)) drawFray();
    if (keeperFlash > 0) {
      fill(`rgba(229, 83, 75, ${keeperFlash * 0.2})`);
      rect(0, 0, W, H);
    }
    const phase = state && typeof state.phase === 'string' ? state.phase : null;
    if (phase === 'dusk' || phase === 'dawn' || dark > 0.5) {
      const frac = num(state.timeOfDay, 0) > 1
        ? (phase === 'dusk' ? clamp01((num(state.timeOfDay, 0) - 100) / 15) : clamp01(1 - (num(state.timeOfDay, 0) - 165) / 15))
        : 0.5;
      const warm = phase === 'dusk' ? frac : phase === 'dawn' ? 1 - frac : 0;
      const sg = ctx.createLinearGradient(0, 0, 0, H);
      sg.addColorStop(0, warm > 0 ? `rgba(232, 120, 60, ${0.16 * warm})` : `rgba(120, 160, 220, ${0.06 * dark})`);
      sg.addColorStop(1, 'rgba(232, 120, 60, 0)');
      fill(sg);
      rect(0, 0, W, H);
    }
    drawStonePointer(state, island);
  }

  function drawWorldParticle(s, p) {
    const life = clamp01(num(p.life, 0) / M.max(0.01, num(p.maxLife, 1)));
    const size = M.max(1, num(p.size, 3));
    const z = num(p.z, 0);
    const y = s.y - z;
    const kind = p.kind || 'spark';
    if (kind === 'smoke') {
      ctx.globalAlpha = life * 0.35;
      fill(p.color || '#9aa0ae');
      ctx.beginPath();
      ctx.arc(s.x, y, size * (1.6 - life * 0.6), 0, M.PI * 2);
      ctx.fill();
    } else if (kind === 'heart') {
      ctx.globalAlpha = clamp01(life * 1.5);
      fill(p.color || '#f28ba0');
      rect(s.x - 3, y - 2, 3, 3);
      rect(s.x + 1, y - 2, 3, 3);
      rect(s.x - 3, y + 1, 7, 3);
      rect(s.x - 1, y + 4, 3, 3);
    } else if (kind === 'leaf') {
      ctx.globalAlpha = clamp01(life * 1.4);
      fill(p.color || '#79d95f');
      rect(s.x - 1, y - 1, 3, 2);
    } else if (kind === 'chip') {
      // A hard chip off wood or stone: a small flat shard, no glow.
      ctx.globalAlpha = clamp01(life * 1.5);
      fill(p.color || '#7a5230');
      rect(s.x - 2, y - 1, 4, 2);
      rect(s.x - 1, y - 2, 2, 1);
    } else if (kind === 'splash') {
      // A water droplet: pale blue with a white tip, arcing up.
      ctx.globalAlpha = clamp01(life * 1.5);
      fill(p.color || '#bfe3ff');
      rect(s.x - 1, y - 3, 2, 4);
      fill('#ffffff');
      rect(s.x - 1, y - 3, 1, 2);
    } else if (kind === 'dust') {
      // Footstep dust: soft, pale, widening as it fades.
      ctx.globalAlpha = life * 0.3;
      fill(p.color || '#cfc8b8');
      ctx.beginPath();
      ctx.arc(s.x, y, size * (1.8 - life * 0.8), 0, M.PI * 2);
      ctx.fill();
    } else {
      ctx.globalAlpha = clamp01(life * 1.5);
      fill(p.color || '#ffb347');
      rect(s.x - size / 2, y - size / 2, size, size);
      fill('#fdf3c8');
      rect(s.x - 1, y - 1, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  function drawSky(state, island, dark) {
    const seed = num(state.seed, 1);
    for (let i = 0; i < 130; i += 1) {
      const sx = hash2(i, 11, seed) * W;
      const sy = hash2(i, 23, seed) * H;
      const tw = 0.55 + 0.45 * M.abs(M.sin(clock * 1.7 + i * 1.3));
      const w = isoUnproject((sx - W / 2) / zoom + cam.x, (sy - 400) / zoom + cam.y);
      const dx = w.x - island.cx;
      const dy = w.y - island.cy;
      if (dx * dx + dy * dy < island.radius * island.radius) continue;
      ctx.globalAlpha = tw * dark * 0.9;
      fill('#eef1f5');
      const sz = hash2(i, 31, seed) > 0.7 ? 3 : 2;
      rect(sx, sy, sz, sz);
    }
    ctx.globalAlpha = 1;
    if (dark > 0.5) {
      const mx = 920;
      const my = 60;
      fill('rgba(238, 241, 245, 0.10)');
      ctx.beginPath();
      ctx.arc(mx, my, 52, 0, M.PI * 2);
      ctx.fill();
      fill('rgba(238, 241, 245, 0.18)');
      ctx.beginPath();
      ctx.arc(mx, my, 34, 0, M.PI * 2);
      ctx.fill();
      fill('#e8e4f2');
      ctx.beginPath();
      ctx.arc(mx, my, 24, 0, M.PI * 2);
      ctx.fill();
      fill('#c8c4d8');
      ctx.beginPath();
      ctx.arc(mx - 7, my - 4, 5, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(mx + 8, my + 7, 4, 0, M.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 14; i += 1) {
      const a = hash2(i, 41, seed) * M.PI * 2;
      const r = island.meadowR + hash2(i, 43, seed) * (island.wildwoodR - island.meadowR);
      const wx = island.cx + M.cos(a) * r + M.sin(clock * 0.7 + i * 2.4) * 26;
      const wy = island.cy + M.sin(a) * r + M.cos(clock * 0.5 + i * 1.7) * 26;
      const s = worldToScreen(wx, wy);
      if (s.x < 0 || s.x > W || s.y < 0 || s.y > H) continue;
      const glow = 0.35 + 0.65 * M.abs(M.sin(clock * 2.2 + i * 3.1));
      ctx.globalAlpha = glow * dark;
      fill('#c8f27a');
      rect(s.x, s.y, 3, 3);
      fill('#f2f8c8');
      rect(s.x + 1, s.y + 1, 1, 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawLighting(state, island, dark, ember) {
    // Half-res darkness canvas: fill dark, punch elliptical light holes
    // (iso foreshortening makes a world circle a 2:1 screen ellipse).
    const lw = light.width;
    const lh = light.height;
    lightCtx.setTransform(1, 0, 0, 1, 0, 0);
    lightCtx.globalCompositeOperation = 'source-over';
    lightCtx.clearRect(0, 0, lw, lh);
    // Night ambient floor raised slightly (0.86 -> ~0.63 at full dark)
    // so wolves read against the ground; day/dusk untouched.
    const alpha = dark > 0.5 ? M.min(0.8, dark * 0.86 - 0.06) : M.min(0.86, dark * 0.86);
    lightCtx.fillStyle = `rgba(7, 8, 26, ${alpha})`;
    lightCtx.fillRect(0, 0, lw, lh);
    lightCtx.globalCompositeOperation = 'destination-out';

    const holes = [];
    const player = state.player || EMPTY_OBJ;
    if (player.dead !== true && state.outcome !== 'lost') {
      const flick = 1 + M.sin(clock * 7.3) * 0.05 + M.sin(clock * 17.1) * 0.04;
      const radius = num(state.lightRadius, 56 + ember * 2.1) * 0.5 * flick;
      const strength = 0.35 + (ember / 100) * 0.65;
      holes.push({ x: player.x, y: player.y, r: radius, s: strength });
    }
    for (const s of arr(state.structures)) {
      if (!s || s.lit === false) continue;
      if (s.kind === 'campfire' || s.kind === 'signal') {
        const flick = 1 + M.sin(clock * 8.1 + s.x * 0.2) * 0.08;
        const big = s.kind === 'signal';
        holes.push({ x: s.x, y: s.y, r: (big ? 300 : 200) * flick, s: big ? 1 : 0.9 });
      }
    }
    for (const h of holes) {
      const s = worldToScreen(num(h.x, island.cx), num(h.y, island.cy));
      const lx = (s.x / W) * lw;
      const ly = (s.y / H) * lh;
      // World radius -> screen px (zoom), then half-res canvas.
      const lr = h.r * zoom * 0.5;
      lightCtx.save();
      lightCtx.translate(lx, ly);
      lightCtx.scale(1, 0.5);
      const grad = lightCtx.createRadialGradient(0, 0, 0, 0, 0, M.max(1, lr));
      grad.addColorStop(0, `rgba(255, 255, 255, ${h.s})`);
      grad.addColorStop(0.35, `rgba(255, 255, 255, ${h.s * 0.8})`);
      grad.addColorStop(0.7, `rgba(255, 255, 255, ${h.s * 0.35})`);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      lightCtx.fillStyle = grad;
      lightCtx.beginPath();
      lightCtx.arc(0, 0, M.max(1, lr), 0, M.PI * 2);
      lightCtx.fill();
      lightCtx.restore();
    }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(light, 0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
  }

  function drawFireGlow(state, dark, ember) {
    ctx.globalCompositeOperation = 'lighter';
    const pools = [];
    const player = state.player || EMPTY_OBJ;
    if (player.dead !== true && state.outcome !== 'lost') {
      // The lantern glows warm even by day — faint at noon, strong at night.
      const dayGlow = dark < 0.2 ? 0.06 : 0.14 + (ember / 100) * 0.12;
      pools.push({ x: player.x, y: player.y, r: 45 + ember * 0.75, a: dayGlow });
    }
    for (const s of arr(state.structures)) {
      if (!s || s.lit === false) continue;
      if (s.kind === 'campfire') pools.push({ x: s.x, y: s.y, r: 150, a: 0.3 });
      if (s.kind === 'signal') pools.push({ x: s.x, y: s.y, r: 210, a: 0.32 });
    }
    for (const p of pools) {
      const s = worldToScreen(num(p.x, 1200), num(p.y, 1200));
      const flick = 1 + M.sin(clock * 9 + p.x) * 0.06;
      const rr = p.r * zoom * flick;
      ctx.save();
      ctx.translate(s.x, s.y - 8);
      ctx.scale(1, 0.5);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rr);
      grad.addColorStop(0, `rgba(255, 180, 90, ${p.a})`);
      grad.addColorStop(1, 'rgba(255, 120, 30, 0)');
      fill(grad);
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, M.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawFray() {
    const pulse = 0.5 + M.sin(clock * 2.4) * 0.2;
    const grad = ctx.createRadialGradient(
      W / 2, H / 2, H * 0.32,
      W / 2, H / 2, H * 0.72,
    );
    grad.addColorStop(0, 'rgba(120, 60, 180, 0)');
    grad.addColorStop(1, `rgba(120, 60, 180, ${0.34 * pulse})`);
    fill(grad);
    rect(0, 0, W, H);
    fill(`rgba(180, 120, 230, ${0.10 * pulse})`);
    rect(0, 0, W, 4);
    rect(0, H - 4, W, 4);
  }

  /** Off-screen stone pointer: "stone 850m" with an edge arrow. */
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
      const d = M.hypot(st.x - px, st.y - py);
      if (d < bestD) { bestD = d; best = st; }
    }
    if (!best || bestD < 420) return;
    const s = worldToScreen(best.x, best.y);
    if (s.x > 0 && s.x < W && s.y > 0 && s.y < H) return;
    const cx = clamp(s.x, 90, W - 90);
    const cy = clamp(s.y, 90, H - 90);
    const ang = M.atan2(s.y - cy, s.x - cx);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    fill('#8ff5e0');
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    textOutlined(`stone ${M.round(bestD)}m`, cx, cy - 12, 13, '#8ff5e0', 'center', true);
  }

  function drawInvIcon(kind, cx, cy) {
    if (kind === 'wood') {
      fill('#7a5230');
      rect(cx - 8, cy - 3, 16, 6);
      fill('#c8a24a');
      rect(cx + 6, cy - 3, 3, 6);
      fill('#5a3a22');
      rect(cx - 8, cy - 1, 16, 2);
    } else if (kind === 'stone') {
      fill('#8b93a3');
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy + 5);
      ctx.lineTo(cx - 5, cy - 6);
      ctx.lineTo(cx + 4, cy - 7);
      ctx.lineTo(cx + 8, cy + 3);
      ctx.lineTo(cx + 2, cy + 6);
      ctx.closePath();
      ctx.fill();
      fill('#aab2c0');
      rect(cx - 3, cy - 4, 4, 3);
    } else if (kind === 'berries') {
      fill('#d23c4e');
      rect(cx - 7, cy - 2, 5, 5);
      rect(cx + 1, cy - 5, 5, 5);
      rect(cx - 2, cy + 3, 5, 5);
      fill('#f28ba0');
      rect(cx - 6, cy - 1, 2, 2);
      rect(cx + 2, cy - 4, 2, 2);
    } else if (kind === 'fibre') {
      fill('#63c74d');
      rect(cx - 7, cy - 6, 2, 12);
      rect(cx - 2, cy - 7, 2, 14);
      rect(cx + 3, cy - 5, 2, 11);
      fill('#8be06e');
      rect(cx - 7, cy - 6, 2, 3);
    } else if (kind === 'pelt') {
      fill('#6e7686');
      ctx.beginPath();
      ctx.ellipse(cx, cy, 8, 6, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#4a5060');
      rect(cx - 6, cy - 2, 3, 3);
      rect(cx + 2, cy + 1, 3, 3);
    } else if (kind === 'meat') {
      fill('#8a4a3a');
      ctx.beginPath();
      ctx.ellipse(cx, cy, 8, 6, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#c96a4a');
      ctx.beginPath();
      ctx.ellipse(cx - 1, cy - 1, 5, 4, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#f2f0e4');
      rect(cx + 6, cy - 5, 3, 3);
      rect(cx + 8, cy - 2, 3, 3);
    } else if (kind === 'glowdust') {
      fill('#ffb347');
      rect(cx - 2, cy - 7, 4, 4);
      rect(cx + 3, cy - 2, 3, 3);
      rect(cx - 6, cy + 1, 3, 3);
      fill('#fdf3c8');
      rect(cx - 1, cy - 6, 2, 2);
      rect(cx + 4, cy - 1, 1, 1);
      rect(cx - 5, cy + 2, 1, 1);
    } else if (kind === 'root') {
      fill('#5a3a22');
      rect(cx - 2, cy - 7, 4, 10);
      rect(cx - 6, cy - 2, 4, 3);
      rect(cx + 3, cy + 1, 4, 3);
      fill('#7a5230');
      rect(cx - 1, cy - 7, 2, 10);
      fill('#3e8948');
      rect(cx - 5, cy - 7, 3, 2);
    } else if (kind === 'spores') {
      fill('#7a3a8a');
      ctx.beginPath();
      ctx.ellipse(cx, cy, 7, 5, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#8be06e');
      rect(cx - 4, cy - 2, 2, 2);
      rect(cx + 1, cy - 3, 2, 2);
      rect(cx + 3, cy + 1, 2, 2);
    } else if (kind === 'wisp') {
      // Wisp-light: a pale-violet flame in a jar of mist.
      fill('#b678e0');
      flameShape(cx, cy + 6, 12, 5, M.sin(clock * 8) * 0.5);
      fill('#e8d5ff');
      flameShape(cx, cy + 6, 7, 3, -M.sin(clock * 8) * 0.5);
      fill('#fdf3ff');
      rect(cx - 1, cy - 4, 2, 2);
    } else if (kind === 'wing') {
      // Bat wing: deep-purple membrane, dark outline, pale claw tip.
      fill('#1e1030');
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy + 4);
      ctx.lineTo(cx + 8, cy - 6);
      ctx.lineTo(cx + 6, cy + 5);
      ctx.lineTo(cx - 2, cy + 2);
      ctx.closePath();
      ctx.fill();
      fill('#4a2a6a');
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 3);
      ctx.lineTo(cx + 6, cy - 4);
      ctx.lineTo(cx + 4, cy + 3);
      ctx.lineTo(cx - 2, cy + 1);
      ctx.closePath();
      ctx.fill();
      fill('#e8d5ff');
      rect(cx + 6, cy - 6, 2, 2);
    } else if (kind === 'shell') {
      // Shell plate: a grey stone shard, moss on one edge.
      fill('#6e7686');
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy + 5);
      ctx.lineTo(cx - 5, cy - 6);
      ctx.lineTo(cx + 5, cy - 7);
      ctx.lineTo(cx + 8, cy + 4);
      ctx.closePath();
      ctx.fill();
      fill('#aab2c0');
      rect(cx - 3, cy - 4, 4, 3);
      fill('#3e8948');
      rect(cx - 6, cy + 2, 3, 2);
      rect(cx + 2, cy + 4, 3, 2);
    } else if (kind === 'crabmeat') {
      // Crab meat: pale pink flesh, a shell shard on the side.
      fill('#e8a0a0');
      ctx.beginPath();
      ctx.ellipse(cx, cy, 7, 5, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#f2c0c0');
      ctx.beginPath();
      ctx.ellipse(cx - 1, cy - 1, 4, 3, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#8b93a3');
      rect(cx + 5, cy - 4, 3, 3);
    } else if (kind === 'shroom') {
      // Glowshroom: teal cap with glowing green spots, pale stem.
      fill('#e8e0c8');
      rect(cx - 2, cy - 1, 4, 7);
      fill('#3a7a6a');
      ctx.beginPath();
      ctx.ellipse(cx, cy - 2, 7, 5, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#8be06e');
      rect(cx - 4, cy - 4, 2, 2);
      rect(cx + 1, cy - 5, 2, 2);
      rect(cx + 3, cy - 2, 2, 2);
    } else if (kind === 'fang') {
      // Mimic fang: a curved white tooth, sharp tip.
      fill('#f2f0e4');
      ctx.beginPath();
      ctx.moveTo(cx - 2, cy - 7);
      ctx.lineTo(cx + 3, cy - 6);
      ctx.lineTo(cx + 1, cy + 6);
      ctx.lineTo(cx - 3, cy + 2);
      ctx.closePath();
      ctx.fill();
      fill('#c8c0a8');
      rect(cx - 1, cy + 3, 2, 3);
    } else if (kind === 'heart') {
      // Warden's Heart: a dark-red heart with a violet flame burning in it.
      fill('#8a2a3a');
      rect(cx - 6, cy - 4, 5, 5);
      rect(cx + 1, cy - 4, 5, 5);
      rect(cx - 6, cy, 12, 3);
      rect(cx - 4, cy + 3, 8, 3);
      rect(cx - 2, cy + 6, 4, 2);
      fill('#c94a5a');
      rect(cx - 5, cy - 3, 3, 3);
      rect(cx + 2, cy - 3, 3, 3);
      fill('#b678e0');
      flameShape(cx, cy + 2, 7, 3, M.sin(clock * 8) * 0.5);
      fill('#e8d5ff');
      rect(cx - 1, cy - 2, 2, 2);
    } else if (kind === 'hatchet') {
      fill('#7a5230');
      rect(cx - 1, cy - 7, 3, 14);
      fill('#b8c0cc');
      rect(cx - 7, cy - 9, 11, 5);
      fill('#eef1f5');
      rect(cx - 7, cy - 9, 11, 2);
    } else if (kind === 'cloak') {
      fill('#2f5a66');
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 6);
      ctx.lineTo(cx - 4, cy - 7);
      ctx.lineTo(cx + 4, cy - 7);
      ctx.lineTo(cx + 6, cy + 6);
      ctx.closePath();
      ctx.fill();
      fill('#c8a24a');
      rect(cx - 4, cy - 1, 8, 2);
    } else if (kind === 'torch') {
      fill('#7a5230');
      rect(cx - 1, cy - 1, 3, 8);
      fill('#ffb347');
      rect(cx - 3, cy - 8, 7, 7);
      fill('#fdf3c8');
      rect(cx - 1, cy - 6, 3, 4);
    } else if (kind === 'herb') {
      fill('#3e8948');
      rect(cx - 1, cy - 7, 2, 14);
      fill('#8be06e');
      rect(cx - 5, cy - 4, 4, 2);
      rect(cx + 1, cy - 1, 4, 2);
      fill('#f28ba0');
      rect(cx - 3, cy - 8, 4, 4);
    } else if (kind === 'resin') {
      fill('#f2a541');
      ctx.beginPath();
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx + 5, cy + 1);
      ctx.lineTo(cx + 3, cy + 6);
      ctx.lineTo(cx - 3, cy + 6);
      ctx.lineTo(cx - 5, cy + 1);
      ctx.closePath();
      ctx.fill();
      fill('#fdf3c8');
      rect(cx - 2, cy - 3, 2, 3);
    } else if (kind === 'shard') {
      fill('#68386c');
      ctx.beginPath();
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx + 5, cy);
      ctx.lineTo(cx, cy + 7);
      ctx.lineTo(cx - 5, cy);
      ctx.closePath();
      ctx.fill();
      fill('#8a5a9e');
      rect(cx - 2, cy - 3, 4, 4);
      fill('#f2a541');
      rect(cx - 1, cy - 1, 2, 2);
    } else if (kind === 'salve') {
      fill('#3e8948');
      rect(cx - 6, cy - 2, 12, 8);
      fill('#8be06e');
      rect(cx - 6, cy - 2, 12, 2);
      fill('#c8a24a');
      rect(cx - 3, cy - 6, 6, 4);
    } else if (kind === 'fish') {
      fill('#b8c0cc');
      ctx.beginPath();
      ctx.ellipse(cx, cy, 7, 4, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + 6, cy);
      ctx.lineTo(cx + 10, cy - 3);
      ctx.lineTo(cx + 10, cy + 3);
      ctx.closePath();
      ctx.fill();
      fill('#22222e');
      rect(cx - 4, cy - 1, 2, 2);
    } else if (kind === 'eel') {
      fill('#e8862e');
      rect(cx - 8, cy - 2, 12, 4);
      rect(cx + 4, cy - 4, 4, 8);
      fill('#f2a541');
      rect(cx - 8, cy - 2, 12, 2);
      fill('#22222e');
      rect(cx - 7, cy - 1, 2, 2);
    } else if (kind === 'koi') {
      fill('#f2c94c');
      ctx.beginPath();
      ctx.ellipse(cx, cy, 7, 4, 0, 0, M.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + 6, cy);
      ctx.lineTo(cx + 10, cy - 3);
      ctx.lineTo(cx + 10, cy + 3);
      ctx.closePath();
      ctx.fill();
      fill('#e5534b');
      rect(cx - 2, cy - 3, 3, 3);
      fill('#22222e');
      rect(cx - 4, cy - 1, 2, 2);
    } else if (kind === 'pearl') {
      fill('#f2f0e4');
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, M.PI * 2);
      ctx.fill();
      fill('#c8d0dc');
      ctx.beginPath();
      ctx.arc(cx + 1, cy + 1, 4, 0, M.PI * 2);
      ctx.fill();
      fill('#ffffff');
      rect(cx - 3, cy - 3, 2, 2);
    } else if (kind === 'rod') {
      fill('#7a5230');
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy + 7);
      ctx.lineTo(cx + 7, cy - 7);
      ctx.lineTo(cx + 8, cy - 5);
      ctx.lineTo(cx - 5, cy + 8);
      ctx.closePath();
      ctx.fill();
      fill('#c8d0dc');
      rect(cx + 6, cy - 8, 2, 6);
      fill('#8b93a3');
      rect(cx + 6, cy - 2, 1, 4);
    }
  }

  function drawMeterIcon(kind, cx, cy) {
    if (kind === 'health') {
      fill('#e5534b');
      rect(cx - 5, cy - 3, 4, 4);
      rect(cx + 1, cy - 3, 4, 4);
      rect(cx - 5, cy, 10, 3);
      rect(cx - 3, cy + 3, 6, 2);
      rect(cx - 1, cy + 5, 2, 2);
      fill('#ff8a7a');
      rect(cx - 4, cy - 2, 2, 2);
    } else if (kind === 'hunger') {
      fill('#d23c4e');
      rect(cx - 4, cy - 2, 5, 5);
      rect(cx + 1, cy - 4, 4, 4);
      fill('#f28ba0');
      rect(cx - 3, cy - 1, 2, 2);
    } else if (kind === 'stamina') {
      fill('#f2c94c');
      ctx.beginPath();
      ctx.moveTo(cx + 1, cy - 6);
      ctx.lineTo(cx - 3, cy + 1);
      ctx.lineTo(cx, cy + 1);
      ctx.lineTo(cx - 1, cy + 6);
      ctx.lineTo(cx + 3, cy - 1);
      ctx.lineTo(cx, cy - 1);
      ctx.closePath();
      ctx.fill();
    } else if (kind === 'sanity') {
      fill('#b678e0');
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, M.PI * 2);
      ctx.fill();
      fill('#161b2a');
      ctx.beginPath();
      ctx.arc(cx + 2, cy - 1, 4, 0, M.PI * 2);
      ctx.fill();
    } else {
      fill('#e8862e');
      flameShape(cx, cy + 4, 10, 4, M.sin(clock * 8) * 0.5);
      fill('#f2c94c');
      flameShape(cx, cy + 4, 6, 2, -M.sin(clock * 8) * 0.5);
    }
  }

  const METER_DEFS = [
    { key: 'health', label: 'Health', color: '#e5534b', dark: '#7a2823' },
    { key: 'hunger', label: 'Hunger', color: '#f2a541', dark: '#7a4d12' },
    { key: 'stamina', label: 'Stamina', color: '#63c74d', dark: '#2f6e39' },
    { key: 'sanity', label: 'Sanity', color: '#b678e0', dark: '#5a2f7a' },
    { key: 'ember', label: 'Ember', color: '#ffb347', dark: '#7a4d12' },
  ];

  /** A pixel-rounded bar: 2 px stepped corners, the Terraria-style
   *  silhouette the rest of the HUD uses. Fill it with a gradient. */
  function pixelBarPath(x, y, w, h) {
    ctx.beginPath();
    ctx.moveTo(x + 2, y);
    ctx.lineTo(x + w - 2, y);
    ctx.lineTo(x + w, y + 2);
    ctx.lineTo(x + w, y + h - 2);
    ctx.lineTo(x + w - 2, y + h);
    ctx.lineTo(x + 2, y + h);
    ctx.lineTo(x, y + h - 2);
    ctx.lineTo(x, y + 2);
    ctx.closePath();
  }

  /** Batch D: the vitals as one compact pixel-art cluster — icon + slim
   *  gradient bar + number beside the bar, never a label pasted on it.
   *  The icon says what the meter is; low meters (< 25) flash red. */
  function drawVitals(state, best) {
    const w = 208;
    const rowH = 17;
    const h = 10 + METER_DEFS.length * rowH + 4;
    panel(14, 14, w, h);
    let y = 14 + 10;
    for (const def of METER_DEFS) {
      const max = def.key === 'health' ? M.max(1, num(state.maxHp, 100)) : 100;
      const value = clamp(meterOf(state, def.key, 100), 0, max);
      const frac = clamp01(value / max);
      const low = value < 25;
      drawMeterIcon(def.key, 30, y + 5);
      const bx = 42;
      const bw = 118;
      const bh = 9;
      // Track: dark, pixel-rounded, with a faint rim.
      pixelBarPath(bx, y, bw, bh);
      fill('#0c0f18');
      ctx.fill();
      ctx.strokeStyle = 'rgba(238, 241, 245, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // Fill: vertical gradient (bright top, deep bottom) clipped to the
      // rounded track, plus a 2 px sheen — Endesga-32, Terraria-style.
      ctx.save();
      pixelBarPath(bx, y, bw, bh);
      ctx.clip();
      const grad = ctx.createLinearGradient(0, y, 0, y + bh);
      grad.addColorStop(0, def.color);
      grad.addColorStop(1, def.dark);
      if (low) ctx.globalAlpha = 0.7 + M.sin(clock * 6) * 0.3;
      fill(grad);
      rect(bx, y, M.max(0, bw * frac), bh);
      ctx.globalAlpha = 0.3;
      fill('#ffffff');
      rect(bx, y, M.max(0, bw * frac), 2);
      ctx.globalAlpha = 1;
      ctx.restore();
      // The number sits beside the bar, never on it.
      text(String(M.round(value)), bx + bw + 8, y + 8, 11, low ? '#ff8a7a' : '#eef1f5', 'left', true);
      y += rowH;
    }
    // Score lives on-demand now (goals panel, pause screen) — nothing
    // else shares this corner.
  }

  /** The full 8-goal checklist + starter quest, as a centred overlay —
   *  opened with L, or from the pause screen (which draws its own copy).
   *  Shown only while ui.showGoals is true. */
  function drawGoalsPanel(state) {
    const ui = state && typeof state.ui === 'object' && state.ui !== null ? state.ui : EMPTY_OBJ;
    if (ui.showGoals !== true) return;
    const goals = arr(state.goals);
    const quest = questOf(state);
    const qUndone = quest.filter((q) => q && q.done !== true);
    const doneCount = goals.filter((g) => g && g.done).length;
    const rows = goals.length + qUndone.length;
    const w = 420;
    const h = 92 + rows * 20 + 28;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    fill('rgba(8, 10, 20, 0.55)');
    rect(0, 0, W, H);
    panel(x, y, w, h);
    text(`Goals ${doneCount}/${goals.length}`, W / 2, y + 34, 18, '#f2c94c', 'center', true);
    text(`Score ${num(state.score, 0)}`, x + w - 24, y + 32, 14, '#f2c94c', 'right', true);
    let ry = y + 60;
    for (const g of goals) {
      const done = g && g.done === true;
      text(done ? '✓' : '○', x + 30, ry, 13, done ? '#63c74d' : '#8b93a3', 'left', true);
      text(g && g.label ? g.label : '', x + 52, ry, 14, done ? '#7ee787' : '#eef1f5', 'left');
      ry += 20;
    }
    for (const q of qUndone) {
      text('▶', x + 30, ry, 13, '#f2e3a0', 'left', true);
      text(q && q.label ? q.label : '', x + 52, ry, 14, '#f2e3a0', 'left');
      ry += 20;
    }
    const points = num(state ? state.talentPoints : undefined, 0);
    if (points > 0) text(`Talents [T]: ${points} pt${points === 1 ? '' : 's'}`, W / 2, y + h - 34, 13, '#63c74d', 'center');
    text('L or click to close', W / 2, y + h - 14, 12, '#8b93a3', 'center');
  }

  function drawDayPanel(state) {
    const w = 300;
    const x = (W - w) / 2;
    panel(x, 14, w, 54);
    const zone = zoneKeyOf(state, islandOf(state));
    const zoneName = zone === 'meadow' ? 'Meadow' : zone === 'wildwood' ? 'Wildwood' : 'Deep Isle';
    const phase = phaseNameOf(state);
    const sun = phase === 'Night' || phase === 'Dawn' ? '☾' : '☀';
    text(`Day ${num(state.day, 1)}   ${sun} ${phase}  ·  ${zoneName}`, W / 2, 36, 15, '#eef1f5', 'center', true);
    const frac = dayFractionOf(state);
    fill('#0c0f18');
    rect(x + 16, 46, w - 32, 7);
    fill('#f2c94c');
    rect(x + 17, 47, (w - 34) * frac, 5);
    // No Score here any more (Batch D): it lives on-demand in the goals
    // panel (L) and on the pause screen.
    if (state && state.deepWarning === true) {
      const bw = 420;
      const bx = (W - bw) / 2;
      panel(bx, 76, bw, 30, 'rgba(90, 20, 20, 0.94)');
      text('⚠ Deep Isle — craft an Ember Torch to explore safely', W / 2, 96, 13, '#ffb0a0', 'center', true);
    }
  }

  /** P0-1: persistent resource bar under the vitals — the next fire's
   *  progress (wood/stone vs campfire 8/5, then signal 16/8), plus
   *  berry + fibre counts. Goes green once the next fire is affordable. */
  function drawResourceBar(state) {
    const inv = invOf(state);
    const structs = arr(state.structures);
    const hasCampfire = structs.some((s) => s && s.kind === 'campfire');
    const hasSignal = state.signalBuilt === true || structs.some((s) => s && s.kind === 'signal');
    const target = !hasCampfire ? COSTS.campfire : !hasSignal ? COSTS.signal : null;
    const woodNeed = target ? num(target.wood, 0) : 0;
    const stoneNeed = target ? num(target.stone, 0) : 0;
    const afford = target ? inv.wood >= woodNeed && inv.stone >= stoneNeed : false;
    const segs = target
      ? [`木 ${inv.wood}/${woodNeed}`, `石 ${inv.stone}/${stoneNeed}`]
      : [`木 ${inv.wood}`, `石 ${inv.stone}`];
    segs.push(`浆果 ${inv.berries}`, `纤维 ${inv.fibre}`);
    const line = segs.join(' · ');
    let size = 12;
    ctx.font = font(size, true);
    while (size > 10 && 30 + ctx.measureText(line).width > 208) { size -= 1; ctx.font = font(size, true); }
    panel(14, 117, 208, 24);
    text(line, 24, 134, size, afford ? '#7ee787' : '#eef1f5', 'left', true);
  }

  /** The starter quest is on screen until every step is done. */
  function starterVisible(state) {
    const quest = questOf(state);
    return quest.length > 0 && quest.some((q) => q && q.done !== true);
  }

  /** P0-1: persistent starter-quest row under the day panel — the
   *  current step highlighted gold, done steps checked off green. */
  function drawQuestRow(state) {
    if (!starterVisible(state)) return;
    const quest = questOf(state);
    let current = true;
    const parts = quest.map((q) => {
      const done = q && q.done === true;
      const isCur = !done && current;
      if (!done) current = false;
      return {
        text: `${done ? '✓' : isCur ? '▶' : '○'} ${q && q.label ? q.label : ''}`,
        color: done ? '#63c74d' : isCur ? '#f2c94c' : '#8b93a3',
      };
    });
    const sep = '  →  ';
    ctx.font = font(12, true);
    let total = 0;
    for (let i = 0; i < parts.length; i += 1) {
      total += ctx.measureText(parts[i].text).width;
      if (i < parts.length - 1) total += ctx.measureText(sep).width;
    }
    const w = M.min(900, total + 28);
    const x = (W - w) / 2;
    panel(x, 72, w, 24);
    let cx = x + 14;
    for (let i = 0; i < parts.length; i += 1) {
      text(parts[i].text, cx, 88, 12, parts[i].color, 'left', true);
      cx += ctx.measureText(parts[i].text).width;
      if (i < parts.length - 1) {
        text(sep, cx, 88, 12, '#8b93a3', 'left', true);
        cx += ctx.measureText(sep).width;
      }
    }
  }

  /** The full inventory panel (Batch 6): on-demand only, toggled with I.
   *  Top-right, as before — the corner is free now that it is not always
   *  on, and the small minimap lives top-right too, so this panel draws
   *  AFTER the minimap and covers it while open. */
  function drawInventoryPanel(state) {
    const ui = state && typeof state.ui === 'object' && state.ui !== null ? state.ui : EMPTY_OBJ;
    if (ui.showInventory !== true) return;
    const inv = invOf(state);
    const tools = state && typeof state.tools === 'object' && state.tools !== null ? state.tools : EMPTY_OBJ;
    const w = 252;
    const x = W - w - 14;
    panel(x, 14, w, 430);
    text('Inventory', x + 12, 36, 14, '#f2c94c', 'left', true);
    text('I to close', x + w - 34, 36, 11, '#8b93a3', 'right', true); // left of the speaker icon at x+w-30
    const rows = [
      ['wood', `Wood × ${inv.wood}`, 'stone', `Stone × ${inv.stone}`],
      ['berries', `Berry × ${inv.berries}`, 'fibre', `Fibre × ${inv.fibre}`],
      ['pelt', `Pelt × ${inv.pelt}`, 'meat', `Meat × ${inv.meat}`],
      ['glowdust', `Glow × ${inv.glowdust}`, 'root', `Root × ${inv.root}`],
      ['spores', `Spore × ${inv.spores}`, 'wisp', `Wisp × ${inv.wisp}`],
      ['wing', `Wing × ${inv.wing}`, 'shell', `Shell × ${inv.shell}`],
      ['crabmeat', `Crab × ${inv.crabmeat}`, 'shroom', `Shroom × ${inv.shroom}`],
      ['fang', `Fang × ${inv.fang}`, 'heart', `Heart × ${inv.heart}`],
      ['herb', `Herb × ${inv.herb}`, 'resin', `Resin × ${inv.resin}`],
      ['shard', `Shard × ${inv.shard}`, 'salve', `Salve × ${inv.salve}`],
      ['fish', `Fish × ${inv.fish}`, 'eel', `Eel × ${inv.eel}`],
      ['koi', `Koi × ${inv.koi}`, 'pearl', `Pearl × ${inv.pearl}`],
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
    // The fishing rod seats on its own row (four tools do not fit one).
    y += 20;
    drawInvIcon('rod', x + 19, y + 6);
    text(`Rod ${tools.rod === true ? '✓' : '—'}`, x + 29, y + 11, 12, tools.rod === true ? '#f2c94c' : '#8b93a3', 'left');
    // Equipped weapon (one at a time) + armour + accessories + unspent talent points.
    const weaponName = state && state.weapon === 'bow' ? 'Thorn Bow'
      : state && state.weapon === 'shiv' ? 'Spore Shiv'
        : state && state.weapon === 'blade' ? "Warden's Blade"
          : state && state.weapon === 'hatchet' ? 'Ember Hatchet' : 'Bare hands';
    const armourName = state && state.armour === 'mothwing' ? 'Mothwing Cloak'
      : state && state.armour === 'cloak' ? 'Thorn Cloak'
        : state && state.armour === 'plate' ? 'Stoneback Plate'
          : state && state.armour === 'wardplate' ? "Warden's Plate" : '—';
    // Accessories: only two of Lamp / Charm / Boots / Compass fit — show which two
    // are worn, so the choice is visible at a glance.
    const accNames = { lamp: 'Lamp', charm: 'Charm', boots: 'Boots', compass: 'Compass' };
    const worn = (state && Array.isArray(state.accessories) ? state.accessories : [])
      .map((a) => accNames[a] || a);
    const accText = worn.length > 0 ? worn.join(' + ') : '—';
    const points = num(state ? state.talentPoints : undefined, 0);
    text(`Weapon: ${weaponName}`, x + 12, y + 30, 12, '#eef1f5', 'left');
    text(`Armour: ${armourName}`, x + 12, y + 47, 12, '#eef1f5', 'left');
    text(`Gear (${worn.length}/2): ${accText}`, x + 12, y + 64, 12, '#eef1f5', 'left');
    if (points > 0) text(`Talents [T]: ${points} pt${points === 1 ? '' : 's'}`, x + 12, y + 81, 12, '#63c74d', 'left');
    // Speaker icon: gold waves when sound is on, red X when muted.
    const muted = uiOf(state).muted;
    const mx = x + w - 30;
    const my = 30;
    fill(muted ? '#8b93a3' : '#f2c94c');
    rect(mx, my + 2, 4, 8);
    ctx.beginPath();
    ctx.moveTo(mx + 4, my);
    ctx.lineTo(mx + 11, my - 3);
    ctx.lineTo(mx + 11, my + 13);
    ctx.lineTo(mx + 4, my + 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = muted ? '#e5534b' : '#f2c94c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (muted) {
      ctx.moveTo(mx + 14, my - 1);
      ctx.lineTo(mx + 22, my + 11);
      ctx.moveTo(mx + 22, my - 1);
      ctx.lineTo(mx + 14, my + 11);
    } else {
      ctx.arc(mx + 13, my + 5, 5, -0.8, 0.8);
    }
    ctx.stroke();
  }

  function nearStructure(state, kind, range) {
    const player = state.player || EMPTY_OBJ;
    for (const s of arr(state.structures)) {
      if (s && s.kind === kind) {
        const d = M.hypot(s.x - num(player.x, 0), s.y - num(player.y, 0));
        if (d <= range) return true;
      }
    }
    return false;
  }

  /** Contextual prompt only (Batch 6): the permanent full-controls line
   *  is gone. This draws only when there is something contextual to say —
   *  bench crafts, cooking by the fire, or the promptOf nudge (wolf close,
   *  Ember low, signal ready). Otherwise it draws nothing at all. */
  function drawHintBar(state) {
    let line = '';
    const fishing = state && typeof state.fishing === 'object' && state.fishing !== null ? state.fishing : null;
    if (fishing) {
      line = fishing.state === 'bite' ? '[O] REEL IN — a bite!' : 'Line out — wait for a bite…';
    } else if (state && state.tools && state.tools.rod === true) {
      const player = state.player || EMPTY_OBJ;
      const isl = islandOf(state);
      const dCentre = M.hypot(num(player.x, isl.cx) - isl.cx, num(player.y, isl.cy) - isl.cy);
      if (dCentre >= isl.radius - 240) line = '[O] Cast a line';
    }
    const atBench = nearStructure(state, 'bench', 140);
    if (line) {
      // A fishing line is out (or castable): it owns the hint bar.
    } else if (state && state.buildMode) {
      line = 'Placing — click to place it, Esc / Tab to cancel';
    } else if (atBench) {
      // The hotbar lists the weapons (1-4), the torch (5), berries (6)
      // and salve (7), so the hint line only adds the letter-key crafts.
      // Seven entries cannot fit one 1240 px line even at 10 px (measured
      // 1368 px), so the Warden crafts show only once the keeper actually
      // holds a Heart — before that they would only ever say "need heart".
      // P1-2: the bench-crafts line itself stays hidden until the player
      // holds one of the crafts' distinctive materials (glowdust / shell
      // / fang / meat) — before that it reads as noise on the cover.
      const inv = invOf(state);
      const hasBenchMat = inv.glowdust > 0 || inv.shell > 0 || inv.fang > 0 || inv.meat > 0;
      line = inv.heart > 0
        ? `[Z] Blade ${costStr(COSTS.blade)}  ·  [X] W-Plate ${costStr(COSTS.wardplate)}`
        : hasBenchMat ? '[V] Mothwing  ·  [B] Lamp  ·  [G] Plate  ·  [J] Charm  ·  [K] Boots — bench crafts' : '';
    } else if (nearStructure(state, 'campfire', 170) || nearStructure(state, 'signal', 170)) {
      line = '[C] Cook by the fire — 2 berries (meal), 1 boar meat or 1 crab meat (+100 hunger)';
    }
    const prompt = promptOf(state);
    if (prompt) line += (line ? '  ·  ' : '') + prompt;
    if (!line) return;
    // The bench line lists seven letter-key crafts and can run long: shrink
    // the font (13 -> 10 px) until it fits the 1240 px panel instead of
    // running off the right edge.
    let size = 13;
    ctx.font = font(size, false);
    while (size > 10 && 30 + ctx.measureText(line).width > 1240) {
      size -= 1;
      ctx.font = font(size, false);
    }
    const w = M.min(1240, 30 + ctx.measureText(line).width);
    panel(14, 618, w, 32, 'rgba(16, 20, 32, 0.9)');
    text(line, 26, 639, size, '#c8d0dc', 'left');
  }

  /** The contextual nudge (wolf / Ember / signal) for the hint bar. */
  function promptOf(state) {
    const inv = invOf(state);
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, 0);
    const py = num(player.y, 0);
    let wolfNear = false;
    for (const w of arr(state.wolves)) {
      if (w && !w.tamed && w.kind !== 'alpha' && M.hypot(w.x - px, w.y - py) < 150) { wolfNear = true; break; }
    }
    const ember = meterOf(state, 'ember', 80);
    const starter = questOf(state);
    const starterDone = starter.length > 0 && starter.every((q) => q && q.done);
    if (wolfNear && inv.berries >= 2) return 'Wolf close — [F] Befriend it (2 berries)';
    if (ember < 40 && (inv.wood > 0 || inv.glowdust > 0)) return 'Feed the Ember (Q)';
    if (starterDone && state.signalUnlocked === true && state.signalBuilt !== true) return 'Tutorial complete — light the signal and go home!';
    if (starterDone && state.signalBuilt === true && state.finalWave !== true) return 'Signal lit — hold the light until dawn!';
    return '';
  }

  /** One ~22 px pixel icon per hotbar button (Batch H): the icon is the
   *  button's visual anchor. Item icons reuse drawInvIcon; buildings and
   *  actions get their own miniatures in the same pixel idiom. `dim`
   *  greys the icon out on buttons that cannot be used right now. */
  function drawHotbarIcon(kind, cx, cy, dim) {
    if (dim) ctx.globalAlpha = 0.45;
    if (kind === 'hatchet' || kind === 'cloak' || kind === 'torch' || kind === 'berries' || kind === 'salve') {
      drawInvIcon(kind, cx, cy);
    } else if (kind === 'blade') {
      // The Warden's Blade: a long pale sword, angled, violet gem.
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.6);
      fill('#c8d0dc');
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(3, 0);
      ctx.lineTo(-3, 0);
      ctx.closePath();
      ctx.fill();
      fill('#eef1f5');
      rect(-1, -11, 2, 8);
      fill('#5a3a22');
      rect(-2, 0, 4, 6);
      fill('#b678e0');
      rect(-1, -1, 2, 2);
      ctx.restore();
    } else if (kind === 'build') {
      // A hammer over an anvil: the build button.
      fill('#8b93a3');
      rect(cx - 9, cy + 3, 18, 5);
      fill('#5a606e');
      rect(cx - 9, cy + 6, 18, 2);
      fill('#7a5230');
      rect(cx - 2, cy - 8, 4, 11);
      fill('#c8d0dc');
      rect(cx - 7, cy - 11, 14, 4);
      fill('#f2c94c');
      rect(cx - 7, cy - 11, 14, 1);
    } else if (kind === 'campfire' || kind === 'signal') {
      // Stone ring, crossed logs, flame — the signal burns taller, on gold.
      if (kind === 'signal') {
        ctx.strokeStyle = '#f2c94c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy + 5, 10, 0, M.PI * 2);
        ctx.stroke();
      }
      fill('#8b93a3');
      rect(cx - 8, cy + 5, 3, 3);
      rect(cx + 5, cy + 5, 3, 3);
      rect(cx - 2, cy + 7, 4, 2);
      fill('#7a5230');
      rect(cx - 7, cy + 3, 14, 3);
      fill('#5a3a22');
      rect(cx - 7, cy + 4, 14, 1);
      const h = kind === 'signal' ? 12 : 9;
      fill('#e8862e');
      flameShape(cx, cy + 4, h, 4, M.sin(clock * 8) * 0.5);
      fill('#f2c94c');
      flameShape(cx, cy + 4, h - 4, 2, -M.sin(clock * 8) * 0.5);
    } else if (kind === 'shelter') {
      // A tiny thatch tent with a dark doorway.
      fill('#8a6a2a');
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy + 7);
      ctx.lineTo(cx, cy - 8);
      ctx.lineTo(cx + 10, cy + 7);
      ctx.closePath();
      ctx.fill();
      fill('#c8a24a');
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy + 7);
      ctx.lineTo(cx, cy - 5);
      ctx.lineTo(cx + 8, cy + 7);
      ctx.closePath();
      ctx.fill();
      fill('#14141e');
      rect(cx - 3, cy + 1, 6, 6);
    } else if (kind === 'bench') {
      // A workbench slab on legs, with a hammer head.
      fill('#5a3a22');
      rect(cx - 9, cy + 2, 3, 6);
      rect(cx + 6, cy + 2, 3, 6);
      fill('#7a5230');
      rect(cx - 10, cy - 3, 20, 4);
      fill('#a8763e');
      rect(cx - 10, cy - 3, 20, 1);
      fill('#8b93a3');
      rect(cx - 6, cy - 7, 5, 3);
      fill('#c8a24a');
      rect(cx - 4, cy - 4, 2, 3);
    } else if (kind === 'trap' || kind === 'rtrap') {
      // The plain trap's pit, three spikes; the reinforced one is amber
      // with a gold ring — the same tell as in the world.
      fill('#14141e');
      ctx.beginPath();
      ctx.ellipse(cx, cy + 3, 10, 4, 0, 0, M.PI * 2);
      ctx.fill();
      if (kind === 'rtrap') {
        ctx.strokeStyle = '#f2a541';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 3, 10, 4, 0, 0, M.PI * 2);
        ctx.stroke();
      }
      fill(kind === 'rtrap' ? '#f2a541' : '#d8c58f');
      for (let i = -1; i <= 1; i += 1) {
        ctx.beginPath();
        ctx.moveTo(cx + i * 6 - 3, cy + 4);
        ctx.lineTo(cx + i * 6, cy - (kind === 'rtrap' ? 9 : 7));
        ctx.lineTo(cx + i * 6 + 3, cy + 4);
        ctx.closePath();
        ctx.fill();
      }
    } else if (kind === 'fence') {
      // Two pointed posts, two rails — a palisade run in miniature.
      fill('#5a3a22');
      for (const dx of [-7, 7]) {
        rect(cx + dx - 2, cy - 6, 4, 13);
        ctx.beginPath();
        ctx.moveTo(cx + dx - 2, cy - 6);
        ctx.lineTo(cx + dx, cy - 10);
        ctx.lineTo(cx + dx + 2, cy - 6);
        ctx.closePath();
        ctx.fill();
      }
      fill('#7a5230');
      rect(cx - 9, cy - 2, 18, 2);
      rect(cx - 9, cy + 3, 18, 2);
    } else if (kind === 'watchtower') {
      // Legs, platform, railing, thatch roof, gold beacon.
      fill('#5a3a22');
      rect(cx - 7, cy - 2, 3, 10);
      rect(cx + 4, cy - 2, 3, 10);
      fill('#7a5230');
      rect(cx - 9, cy - 5, 18, 3);
      fill('#5a3a22');
      rect(cx - 8, cy - 9, 2, 4);
      rect(cx + 6, cy - 9, 2, 4);
      fill('#c8a24a');
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 8);
      ctx.lineTo(cx, cy - 13);
      ctx.lineTo(cx + 10, cy - 8);
      ctx.closePath();
      ctx.fill();
      fill('#f2c94c');
      rect(cx - 1, cy - 4, 2, 2);
    } else if (kind === 'farm') {
      // Tilled soil with three sprouts and two red berries.
      fill('#3a2412');
      ctx.beginPath();
      ctx.ellipse(cx, cy + 3, 10, 4, 0, 0, M.PI * 2);
      ctx.fill();
      fill('#79d95f');
      rect(cx - 7, cy - 4, 2, 4);
      rect(cx - 1, cy - 6, 2, 5);
      rect(cx + 5, cy - 4, 2, 4);
      fill('#e5534b');
      rect(cx - 8, cy - 1, 2, 2);
      rect(cx + 6, cy - 1, 2, 2);
    } else if (kind === 'cook') {
      // A cook-pot over a flame, steam rising.
      fill('#e8862e');
      flameShape(cx, cy + 8, 7, 3, M.sin(clock * 8) * 0.5);
      fill('#2a2f3e');
      rect(cx - 8, cy - 4, 16, 8);
      fill('#4a5060');
      rect(cx - 8, cy - 4, 16, 2);
      fill('#8b93a3');
      rect(cx - 10, cy - 5, 3, 2);
      rect(cx + 7, cy - 5, 3, 2);
      fill('#c8d0dc');
      rect(cx - 2, cy - 9, 2, 2);
      rect(cx + 2, cy - 11, 2, 2);
    } else if (kind === 'feed') {
      drawMeterIcon('ember', cx, cy);
    } else if (kind === 'befriend') {
      drawMeterIcon('health', cx, cy);
    } else if (kind === 'bow') {
      // A curved thorn bow with its string, nocked and ready.
      ctx.strokeStyle = '#7a5230';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx - 2, cy, 9, -M.PI / 2.4, M.PI / 2.4);
      ctx.stroke();
      ctx.strokeStyle = '#eef1f5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + 5, cy - 8);
      ctx.lineTo(cx + 5, cy + 8);
      ctx.stroke();
      fill('#3e8948');
      rect(cx - 6, cy - 1, 12, 2);
    } else if (kind === 'shiv') {
      // A spore shiv: pale blade, dark grip, angled for the slot.
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.6);
      fill('#c8d0dc');
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(3, 0);
      ctx.lineTo(-3, 0);
      ctx.closePath();
      ctx.fill();
      fill('#5a3a22');
      rect(-2, 0, 4, 7);
      ctx.restore();
      fill('#8be06e');
      rect(cx + 4, cy - 6, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  /** The hotbar, rebuilt: ONE row of 7 small square slots holding only
   *  weapons / food / items (1-7), plus a hammer button that opens the
   *  build panel (Tab). No more rows that grow with the pack: the bar
   *  is 440 px wide whatever the keeper owns. The equipped weapon's
   *  slot glows gold; unowned slots are dimmed; berries and salve
   *  show their count. Hover a slot for its name. */
  function drawHotbar(state) {
    const inv = invOf(state);
    const tools = state && typeof state.tools === 'object' && state.tools !== null ? state.tools : EMPTY_OBJ;
    const weapon = state && typeof state.weapon === 'string' ? state.weapon : 'none';
    const S = 48;
    const GAP = 8;
    const total = 7 * S + 6 * GAP + GAP + S;
    const x0 = (W - total) / 2;
    const y = H - S - 10;
    const slots = [
      { key: '1', icon: 'hatchet', name: 'Ember Hatchet', owned: tools.hatchet === true, selected: weapon === 'hatchet', count: -1 },
      { key: '2', icon: 'bow', name: 'Thorn Bow', owned: tools.bow === true, selected: weapon === 'bow', count: -1 },
      { key: '3', icon: 'shiv', name: 'Spore Shiv', owned: tools.shiv === true, selected: weapon === 'shiv', count: -1 },
      { key: '4', icon: 'blade', name: "Warden's Blade", owned: tools.blade === true, selected: weapon === 'blade', count: -1 },
      { key: '5', icon: 'torch', name: 'Ember Torch', owned: tools.torch === true, selected: false, count: -1 },
      { key: '6', icon: 'berries', name: 'Berries — eat', owned: inv.berries > 0, selected: false, count: inv.berries },
      { key: '7', icon: 'salve', name: 'Healing Salve — use', owned: inv.salve > 0, selected: false, count: inv.salve },
    ];
    for (let i = 0; i < slots.length; i += 1) {
      const s = slots[i];
      const x = x0 + i * (S + GAP);
      runeSlot(x, y, S, s.selected ? 'selected' : s.owned ? 'can' : 'dim');
      drawHotbarIcon(s.icon, x + S / 2, y + S / 2 + 2, s.owned !== true);
      text(s.key, x + 5, y + 11, 8, s.owned ? '#f2c94c' : '#6e7686', 'left', true);
      if (s.count >= 0) text(String(s.count), x + S - 5, y + S - 5, 11, s.owned ? '#eef1f5' : '#6e7686', 'right', true);
    }
    // The build button: a hammer, Tab to open the build panel.
    const bx = x0 + 7 * (S + GAP);
    runeSlot(bx, y, S, state && state.buildPanel === true ? 'selected' : 'can');
    drawHotbarIcon('build', bx + S / 2, y + S / 2 + 2, false);
    text('Tab', bx + 5, y + 11, 8, '#f2c94c', 'left', true);
    // Hover a slot: its name above the bar.
    const hover = state && state.ui && typeof state.ui === 'object' ? state.ui.hover : null;
    if (hover && hover.y >= y && hover.y <= y + S) {
      let label = '';
      if (hover.x >= x0 && hover.x < x0 + 7 * (S + GAP) - GAP) {
        const i = M.floor((hover.x - x0) / (S + GAP));
        if (i >= 0 && i < 7 && hover.x - x0 - i * (S + GAP) <= S) label = slots[i].name;
      } else if (hover.x >= bx && hover.x <= bx + S) label = 'Build — campfire, shelter, bench… (Tab)';
      if (label) {
        ctx.font = font(12, true);
        const w = ctx.measureText(label).width + 20;
        panel((W - w) / 2, y - 30, w, 24);
        text(label, W / 2, y - 13, 12, '#eef1f5', 'center', true);
      }
    }
  }

  /** The nine buildable structures, in panel order (keys 1-9).
   *  main.js mirrors this list and the row geometry for clicks. */
  const BUILD_ROWS = [
    { kind: 'campfire', name: 'Campfire' },
    { kind: 'shelter', name: 'Shelter' },
    { kind: 'bench', name: "Keeper's Bench" },
    { kind: 'signal', name: 'Signal Fire' },
    { kind: 'watchtower', name: 'Watchtower' },
    { kind: 'farm', name: 'Farm' },
    { kind: 'fence', name: 'Palisade Fence' },
    { kind: 'trap', name: 'Spike Trap' },
    { kind: 'rtrap', name: 'Reinforced Trap' },
  ];

  /** Buildability for one row, mirroring world.buildCheck: can it go
   *  down, and if not why — the panel greys the row out with the
   *  reason, and the ghost uses the same answer. */
  function buildRowState(state, kind) {
    const inv = invOf(state);
    const structs = arr(state.structures);
    const count = (k) => structs.filter((s) => s && s.kind === k).length;
    if (kind === 'signal' && num(state.stonesRead, 0) < 3) return { can: false, why: 'Read 3 memory stones first ◆' };
    if (kind === 'signal' && state.alphaDrivenOff !== true) return { can: false, why: 'Drive off the Grey Alpha first' };
    if (kind === 'trap' && count('trap') >= BUILD.trapMax) return { can: false, why: `Max ${BUILD.trapMax} set` };
    if (kind === 'rtrap' && count('rtrap') >= BUILD.rtrapMax) return { can: false, why: `Max ${BUILD.rtrapMax} set` };
    if (kind === 'fence' && count('fence') >= BUILD.fenceMax) return { can: false, why: `Max ${BUILD.fenceMax} set` };
    const cost = COSTS[kind];
    if (!cost) return { can: false, why: '' };
    if (!afford(cost, inv)) {
      const missing = Object.keys(cost).filter((k) => (inv[k] || 0) < cost[k]).map((k) => `${cost[k] - (inv[k] || 0)} ${k}`).join(', ');
      return { can: false, why: `Need ${missing}` };
    }
    const cap = kind === 'trap' ? ` ${count('trap')}/${BUILD.trapMax}`
      : kind === 'rtrap' ? ` ${count('rtrap')}/${BUILD.rtrapMax}`
      : kind === 'fence' ? ` ${count('fence')}/${BUILD.fenceMax}`
      : kind === 'signal' ? ` ◆${num(state.stonesRead, 0)}/3` : '';
    return { can: true, why: cap };
  }

  /** The build panel (Tab / hammer button): a standalone window listing
   *  every structure with its pixel icon, material cost and cap —
   *  greyed out with the reason when it cannot be built. Click a row
   *  (or press 1-9) to enter placement mode: the ghost follows the
   *  mouse, a click places it, Esc / Tab cancels. Panel 330..950 x
   *  150..570, rows 228 + 34*i .. 260 + 34*i — main.js hit-tests the
   *  same rects. */
  function drawBuildPanel(state) {
    if (!state || state.buildPanel !== true) return;
    fill('rgba(8, 10, 20, 0.55)');
    rect(0, 0, W, H);
    const w = 620;
    const h = 420;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    panel(x, y, w, h, 'rgba(22, 30, 22, 0.97)');
    text('BUILD', W / 2, y + 40, 24, '#f2c94c', 'center', true);
    text('Tab / Esc to close · click a row or press 1-9 to place it where you click', W / 2, y + 62, 12, '#c8d0dc', 'center');
    for (let i = 0; i < BUILD_ROWS.length; i += 1) {
      const r = BUILD_ROWS[i];
      const ry = y + 78 + i * 34;
      const st = buildRowState(state, r.kind);
      fill(st.can ? 'rgba(38, 46, 66, 0.9)' : 'rgba(22, 27, 42, 0.85)');
      rect(x + 14, ry, w - 28, 32);
      ctx.strokeStyle = st.can ? '#c8a24a' : '#3a4560';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 14.5, ry + 0.5, w - 29, 31);
      text(String(i + 1), x + 26, ry + 21, 11, st.can ? '#f2c94c' : '#6e7686', 'left', true);
      drawHotbarIcon(r.kind, x + 62, ry + 16, st.can !== true);
      text(r.name, x + 84, ry + 21, 14, st.can ? '#eef1f5' : '#8b93a3', 'left', true);
      // Buildable: cost + cap count. Not buildable: the reason alone,
      // right-aligned — cost and reason side by side collided.
      if (st.can) {
        text(costStr(COSTS[r.kind]), x + w - 170, ry + 21, 12, '#c8a24a', 'left');
        if (st.why) text(st.why, x + w - 16, ry + 21, 12, '#7ee787', 'right');
      } else if (st.why) {
        text(st.why, x + w - 16, ry + 21, 12, '#ff8a7a', 'right');
      }
    }
    text('Structures go where you click, within reach of the keeper.', W / 2, y + h - 14, 12, '#8b93a3', 'center');
  }

  /** Placement ghost: the chosen structure follows the mouse in the
   *  world, with a green ring when it can go down there and a red one
   *  when it cannot (too far, or not affordable any more). */
  function drawBuildGhost(state) {
    const kind = state && typeof state.buildMode === 'string' ? state.buildMode : '';
    if (!kind) return;
    const hover = state && state.ui && typeof state.ui === 'object' ? state.ui.hover : null;
    if (!hover || hover.x < 0 || hover.y < 0) return;
    const player = state.player || EMPTY_OBJ;
    const wpt = screenToWorld(hover.x, hover.y);
    const st = buildRowState(state, kind);
    const d = M.hypot(wpt.x - num(player.x, 0), wpt.y - num(player.y, 0));
    const ok = st.can && d <= BUILD.placeRange;
    const s = worldToScreen(wpt.x, wpt.y);
    ctx.globalAlpha = 0.75;
    drawHotbarIcon(kind, s.x, s.y - 10, ok !== true);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ok ? '#7ee787' : '#ff8a7a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 30, 0, M.PI * 2);
    ctx.stroke();
    const name = (BUILD_ROWS.find((r) => r.kind === kind) || { name: kind }).name;
    textOutlined(ok ? `Placing ${name} — click to place · Esc to cancel` : d > BUILD.placeRange ? 'Too far — walk closer' : st.why || `Cannot place ${name}`, s.x, s.y - 48, 13, ok ? '#7ee787' : '#ff8a7a', 'center', true);
  }

  /** Shared map painter: a SQUARE, north-up, top-down map (Batch E).
   *  The frame is a rounded square; the island itself stays a circle
   *  inside it, zones and markers drawn as before. Small (r 75,
   *  top-right) and large (r 230, centred overlay) share it; `large`
   *  doubles marker sizes and adds zone names. Explored cells show
   *  darkened zone tints; unexplored cells are covered by overlapping
   *  soft dark discs — no per-cell diamonds, no moiré. Night dims the
   *  ground; markers stay bright. Fog is tight (Batch E): only the
   *  keeper's own neighbourhood shows explored, the rest stays dark. */
  function drawMapInto(state, cx, cy, r, large) {
    const island = islandOf(state);
    const seed = num(state.seed, 1);
    const k = large ? 2 : 1;
    const s = r / island.radius;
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
    // Tight fog (Batch E): only the 3x3 cells around the keeper read as
    // explored on this frame — the world-side set (1 cell per step) does
    // the long-term remembering, this is just the live neighbourhood.
    for (let gy = -1; gy <= 1; gy += 1) {
      for (let gx = -1; gx <= 1; gx += 1) {
        const wx = px + gx * cell;
        const wy = py + gy * cell;
        exploredMine.add(`${M.floor((wx - originX) / cell)},${M.floor((wy - originY) / cell)}`);
      }
    }
    const toMap = (wx, wy) => ({
      x: cx + (wx - island.cx) * s,
      y: cy + (wy - island.cy) * s,
    });
    const dot = (wx, wy, rad, color, alpha) => {
      const p = toMap(wx, wy);
      ctx.globalAlpha = alpha === undefined ? 1 : alpha;
      fill(color);
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, M.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    const ring = (wx, wy, rad, color, lw) => {
      const p = toMap(wx, wy);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, M.PI * 2);
      ctx.stroke();
    };
    // Square frame (Batch E): a rounded-rect clip, pixel-style corners
    // (4 px small, 8 px large). The island stays a circle inside it.
    const cr = large ? 8 : 4;
    const framePathAt = (rr) => {
      const x0 = cx - rr;
      const y0 = cy - rr;
      const x1 = cx + rr;
      const y1 = cy + rr;
      ctx.beginPath();
      ctx.moveTo(x0 + cr, y0);
      ctx.lineTo(x1 - cr, y0);
      ctx.lineTo(x1, y0 + cr);
      ctx.lineTo(x1, y1 - cr);
      ctx.lineTo(x1 - cr, y1);
      ctx.lineTo(x0 + cr, y1);
      ctx.lineTo(x0, y1 - cr);
      ctx.lineTo(x0, y0 + cr);
      ctx.closePath();
    };
    ctx.save();
    framePathAt(r);
    ctx.clip();
    fill('#0d1f33');
    rect(cx - r, cy - r, r * 2, r * 2);
    // Zone tints, darkened: deep disc, then wildwood, then meadow.
    fill(ZONE.deep.dark);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, M.PI * 2);
    ctx.fill();
    fill(ZONE.wildwood.dark);
    ctx.beginPath();
    ctx.arc(cx, cy, island.wildwoodR * s, 0, M.PI * 2);
    ctx.fill();
    fill(ZONE.meadow.dark);
    ctx.beginPath();
    ctx.arc(cx, cy, island.meadowR * s, 0, M.PI * 2);
    ctx.fill();
    // The west beach on the map: a sand crescent along the western rim.
    fill('#8a7a4a');
    ctx.beginPath();
    ctx.arc(cx, cy, r, M.PI - 1.0, M.PI + 1.0);
    ctx.arc(cx, cy, (island.radius - 240) * s, M.PI + 1.0, M.PI - 1.0, true);
    ctx.closePath();
    ctx.fill();
    // Fog of war: one soft dark disc per unexplored cell, overlapping so
    // the edge reads as a fog boundary rather than a grid.
    const cols = M.ceil((island.radius * 2) / cell);
    ctx.beginPath();
    for (let gy = 0; gy < cols; gy += 1) {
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
        if (seen) continue;
        const p = toMap(wx, wy);
        ctx.moveTo(p.x + cell * s * 0.78, p.y);
        ctx.arc(p.x, p.y, cell * s * 0.78, 0, M.PI * 2);
      }
    }
    fill('rgba(22, 40, 62, 0.94)');
    ctx.fill();
    // Round the explored blob: a soft dark falloff around the keeper, so
    // the edge of the explored square reads as fog rather than a cut.
    const pp0 = toMap(px, py);
    const fogR = 2.2 * cell * s; // tight falloff (Batch E): the explored
    // blob hugs the keeper instead of flooding the map
    const fogGrad = ctx.createRadialGradient(pp0.x, pp0.y, fogR * 0.55, pp0.x, pp0.y, fogR);
    fogGrad.addColorStop(0, 'rgba(22, 40, 62, 0)');
    fogGrad.addColorStop(0.75, 'rgba(22, 40, 62, 0)');
    fogGrad.addColorStop(1, 'rgba(22, 40, 62, 0.6)');
    fill(fogGrad);
    ctx.beginPath();
    ctx.arc(pp0.x, pp0.y, fogR, 0, M.PI * 2);
    ctx.fill();
    // Night dims the ground (markers drawn after stay bright).
    const dark = darknessOf(state);
    if (dark > 0.02) {
      fill(`rgba(7, 8, 26, ${dark * 0.55})`);
      rect(cx - r, cy - r, r * 2, r * 2);
    }
    // Zone rings: thin lines, true circles — the island is round
    // even though the frame is square now.
    ctx.strokeStyle = 'rgba(238, 241, 245, 0.28)';
    ctx.lineWidth = large ? 2 : 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, island.meadowR * s, 0, M.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, island.wildwoodR * s, 0, M.PI * 2);
    ctx.stroke();
    const pulse = 0.6 + M.sin(clock * 4) * 0.4;
    const markStone = (x, y, read) => {
      const p = toMap(x, y);
      ctx.globalAlpha = read === true ? 0.55 : pulse;
      fill('#0c0f18');
      diamondPath(p.x, p.y, 7 * k, 7 * k);
      ctx.fill();
      fill(read === true ? '#8ff5e0' : '#5ec8b8');
      diamondPath(p.x, p.y, 5 * k, 5 * k);
      ctx.fill();
      ctx.globalAlpha = 1;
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
        ctx.globalAlpha = pulse;
        fill(st2.kind === 'signal' ? '#f2c94c' : '#e8862e');
        ctx.beginPath();
        ctx.arc(p.x, p.y, (st2.kind === 'signal' ? 6 : 5) * k, 0, M.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (st2.kind === 'bench') {
        fill('#a8763e');
        rect(p.x - 4 * k, p.y - 4 * k, 8 * k, 8 * k);
      } else if (st2.kind === 'watchtower') {
        fill('#f2c94c');
        rect(p.x - 4 * k, p.y - 4 * k, 8 * k, 8 * k);
      } else if (st2.kind === 'farm') {
        fill('#8be06e');
        rect(p.x - 3 * k, p.y - 3 * k, 6 * k, 6 * k);
      }
    }
    // Boars show by day (brown); wolves and moths only show at night.
    for (const w of arr(state.wolves)) {
      if (!w || w.kind !== 'boar') continue;
      dot(num(w.x, 0), num(w.y, 0), 5 * k, '#c98a4b');
    }
    if (darknessOf(state) > 0.5) {
      for (const w of arr(state.wolves)) {
        if (!w || w.kind === 'boar' || w.kind === 'lurker' || w.kind === 'spitter' || w.kind === 'crab' || w.kind === 'mimic' || w.kind === 'warden') continue;
        if (w.kind === 'moth') dot(num(w.x, 0), num(w.y, 0), 3 * k, '#ffb347');
        else if (w.kind === 'wisp') dot(num(w.x, 0), num(w.y, 0), 4 * k, '#c9a8ff');
        else if (w.kind === 'bat') dot(num(w.x, 0), num(w.y, 0), 4 * k, '#7a3a8a');
        else if (w.kind === 'alpha') {
          dot(num(w.x, 0), num(w.y, 0), 6 * k, '#ff4d3d');
          ring(num(w.x, 0), num(w.y, 0), 9 * k, '#f2c94c', 2);
        } else dot(num(w.x, 0), num(w.y, 0), 5 * k, '#e5534b');
      }
    }
    // Lurkers and Spitters live in the Wildwood by day and night: the
    // Lurker shows only while breached / surfaced (never while burrowed),
    // the Spitter always (purple). Both read on the map at any hour.
    // Stoneback Crabs live in the Deep Isle by day and night (grey).
    // A Glimmercap Mimic shows NO dot while disguised — hiding is the
    // point — only once revealed and attacking (bright green).
    for (const w of arr(state.wolves)) {
      if (!w) continue;
      if (w.kind === 'lurker') {
        const mode = w.mode || w.state || 'burrowed';
        if (mode === 'burrowed') continue;
        dot(num(w.x, 0), num(w.y, 0), 4 * k, '#a8b84a');
      } else if (w.kind === 'spitter') {
        dot(num(w.x, 0), num(w.y, 0), 4 * k, '#b678e0');
      } else if (w.kind === 'crab') {
        dot(num(w.x, 0), num(w.y, 0), 4 * k, '#8b93a3');
      } else if (w.kind === 'mimic') {
        const mode = w.mode || w.state || 'disguise';
        if (mode === 'disguise') continue;
        dot(num(w.x, 0), num(w.y, 0), 4 * k, '#8be06e');
      } else if (w.kind === 'warden') {
        // Hollow Warden: a large purple-red dot with a gold ring. Awake
        // it always shows; asleep at its random arrival point it shows only to
        // the Memory Compass — the fight is opt-in, not a beacon.
        const mode = w.mode || w.state || 'dormant';
        const compass = Array.isArray(state.accessories) && state.accessories.indexOf('compass') >= 0;
        if (mode === 'dormant' && !compass) continue;
        dot(num(w.x, 0), num(w.y, 0), 7 * k, '#c94a8a');
        ring(num(w.x, 0), num(w.y, 0), 10 * k, '#f2c94c', 2);
      }
    }
    // A manned watchtower scouts: wolves within 800 px of it show on the
    // map even by day (at night they already show — only add the day ones),
    // with a faint gold ring for the tower's sense.
    {
      let tower = null;
      for (const st2 of arr(state.structures)) {
        if (st2 && st2.kind === 'watchtower' && M.hypot(num(st2.x, 0) - px, num(st2.y, 0) - py) <= 200) { tower = st2; break; }
      }
      if (tower && darknessOf(state) <= 0.5) {
        ring(num(tower.x, 0), num(tower.y, 0), 800 * s, 'rgba(242, 201, 76, 0.35)', 1);
        for (const w of arr(state.wolves)) {
          if (!w) continue;
          if (M.hypot(num(w.x, 0) - num(tower.x, 0), num(w.y, 0) - num(tower.y, 0)) > 800) continue;
          if (w.kind === 'wolf') dot(num(w.x, 0), num(w.y, 0), 5 * k, '#e5534b');
          else if (w.kind === 'moth') dot(num(w.x, 0), num(w.y, 0), 3 * k, '#ffb347');
          else if (w.kind === 'wisp') dot(num(w.x, 0), num(w.y, 0), 4 * k, '#c9a8ff');
          else if (w.kind === 'bat') dot(num(w.x, 0), num(w.y, 0), 4 * k, '#7a3a8a');
          else if (w.kind === 'alpha') {
            dot(num(w.x, 0), num(w.y, 0), 6 * k, '#ff4d3d');
            ring(num(w.x, 0), num(w.y, 0), 9 * k, '#f2c94c', 2);
          }
        }
      }
    }
    // The Memory Compass: unread stones get a gold ring, and the boss
    // positions (Warden + Alpha) get one too, day or night.
    if (Array.isArray(state.accessories) && state.accessories.indexOf('compass') >= 0) {
      for (const st of arr(state.stones)) {
        if (!st || st.read === true) continue;
        ring(num(st.x, 0), num(st.y, 0), 8 * k, '#f2c94c', 2);
      }
      for (const w of arr(state.wolves)) {
        if (!w || (w.kind !== 'alpha' && w.kind !== 'warden')) continue;
        ring(num(w.x, 0), num(w.y, 0), 9 * k, '#f2c94c', 2);
      }
    }
    // Boss warning: the arrival point shows as a red dot + ring.
    if (state.bossWarn) {
      dot(num(state.bossWarn.x, 0), num(state.bossWarn.y, 0), 8 * k, '#ff3b30');
      ring(num(state.bossWarn.x, 0), num(state.bossWarn.y, 0), 12 * k, '#ff3b30', 2);
    }
    // Player: white arrow, 8 px, with facing (north-up, no rotation).
    const pp = toMap(px, py);
    const facing = facingRadians(player);
    ctx.save();
    ctx.translate(pp.x, pp.y);
    ctx.rotate(facing + M.PI / 2);
    fill('#ffffff');
    ctx.beginPath();
    ctx.moveTo(0, -8 * k);
    ctx.lineTo(5 * k, 6 * k);
    ctx.lineTo(-5 * k, 6 * k);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();
    // Chunky 3 px border in the HUD panel style, plus a 1 px bright edge —
    // square now, following the frame.
    ctx.strokeStyle = '#0c0f18';
    ctx.lineWidth = 5;
    framePathAt(r + 1);
    ctx.stroke();
    ctx.strokeStyle = '#57648a';
    ctx.lineWidth = 3;
    framePathAt(r);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(200, 162, 74, 0.7)';
    ctx.lineWidth = 1;
    framePathAt(r - 3);
    ctx.stroke();
    if (large) {
      // Zone names inside the big map: Meadow near the centre, Wildwood
      // along the top of its ring, Deep Isle along the bottom (the top
      // of the circle is where the wave banner lands, so it stays clear).
      textOutlined('Meadow', cx, cy - 20, 16, '#eef1f5', 'center', true);
      textOutlined('Wildwood', cx, cy - ((island.meadowR + island.wildwoodR) / 2) * s, 16, '#eef1f5', 'center', true);
      textOutlined('Deep Isle', cx, cy + ((island.wildwoodR + island.radius) / 2) * s, 16, '#eef1f5', 'center', true);
    }
  }

  /** Small circular minimap, top-right (Batch 6): the inventory panel is
   *  on-demand now, so the corner is free — and the bottom-right would
   *  collide with hotbar row 2 when a bench is near (8 buttons span to
   *  x ≈ 1196, y 566–612). No permanent legend any more; M opens the
   *  large map. */
  function drawMinimap(state) {
    if (!uiOf(state).minimap) return;
    drawMapInto(state, 1198, 89, 75, false);
  }

  /** Large map overlay (M): centred 460 px square with zone names and a
   *  legend row. M / Esc closes it; the world keeps running underneath
   *  (this draws no hold on the simulation — see main.js). */
  function drawLargeMap(state) {
    const ui = state && typeof state.ui === 'object' && state.ui !== null ? state.ui : EMPTY_OBJ;
    if (ui.largeMap !== true) return;
    fill('rgba(8, 10, 20, 0.55)');
    rect(0, 0, W, H);
    drawMapInto(state, 640, 360, 230, true);
    // Legend row under the circle, one coloured segment per marker.
    const rows = [
      [['▲ ', '#ffffff', 'you  '], ['◆ ', '#5ec8b8', 'stone  '], ['● ', '#e8862e', 'fire  '], ['■ ', '#a8763e', 'bench  '], ['● ', '#e5534b', 'wolf  '], ['◎ ', '#ff4d3d', 'alpha  '], ['M / Esc to close', '#f2c94c', '']],
      [['● ', '#c98a4b', 'boar  '], ['● ', '#ffb347', 'moth  '], ['● ', '#a8b84a', 'lurker  '], ['● ', '#b678e0', 'spitter  '], ['● ', '#c9a8ff', 'wisp  '], ['● ', '#7a3a8a', 'bat  '], ['● ', '#8b93a3', 'crab  '], ['● ', '#8be06e', 'mimic  '], ['● ', '#c94a8a', 'warden']],
    ];
    ctx.font = font(14, true);
    for (let ri = 0; ri < rows.length; ri += 1) {
      const segs = rows[ri];
      let total = 0;
      for (const [sym, , label] of segs) total += ctx.measureText(sym + label).width;
      let lx = (W - total) / 2;
      const ly = 360 + 230 + 30 + ri * 22;
      for (const [sym, color, label] of segs) {
        fill(color);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(sym, lx, ly);
        lx += ctx.measureText(sym).width;
        fill('#eef1f5');
        ctx.fillText(label, lx, ly);
        lx += ctx.measureText(label).width;
      }
    }
  }

  /** Boss HP bars: the Hollow Warden while its fight is active, and the
   *  Grey Alpha while it hunts — a wide bar above the hotbar, so the
   *  fight reads even when the boss is off-screen. */
  /** The active bosses (Warden awake, Alpha chasing/staring). */
  function bossList(state) {
    const bosses = [];
    for (const w of arr(state.wolves)) {
      if (!w) continue;
      if (w.kind === 'warden' && (w.mode || w.state) !== 'dormant') bosses.push({ name: 'Hollow Warden 空洞看守', w, color: '#b678e0' });
      else if (w.kind === 'alpha' && (w.mode === 'chase' || w.mode === 'stare')) bosses.push({ name: 'Grey Alpha 灰阿尔法', w, color: '#e5534b' });
    }
    return bosses;
  }

  /** Top of the screen, under the day panel: the name glyphs clear the
   *  day panel bottom (68), the quest row (72-96) and the deep warning
   *  (76-106) by shifting down when either is showing. */
  function bossBarTop(state) {
    let top = 88;
    if (starterVisible(state)) top = M.max(top, 116);
    if (state && state.deepWarning === true) top = M.max(top, 124);
    return top;
  }

  /** Boss bars live at the top now, stacked down from bossBarTop —
   *  clear of the fight, and (two bosses + large map, which spans
   *  y130-590) side by side, so no bar drops into the map overlay. */
  function drawBossBar(state) {
    const bosses = bossList(state);
    if (bosses.length === 0) return;
    const top = bossBarTop(state);
    if (state.ui && state.ui.largeMap && bosses.length > 1) {
      for (let i = 0; i < bosses.length; i += 1) {
        drawOneBossBar(bosses[i], i === 0 ? (W - 620) / 2 : (W + 20) / 2, top, 300);
      }
      return;
    }
    const w = 420;
    const x = (W - w) / 2;
    for (let i = 0; i < bosses.length; i += 1) drawOneBossBar(bosses[i], x, top + i * 44, w);
  }

  function drawOneBossBar(b, x, y, w) {
    const hp = num(b.w.hp, 0);
    const maxHp = M.max(1, num(b.w.maxHp, 1));
    panel(x, y, w, 24, 'rgba(12, 15, 24, 0.9)');
    text(b.name, x + w / 2, y - 6, 12, '#eef1f5', 'center', true);
    fill('#0c0f18');
    rect(x + 10, y + 8, w - 20, 10);
    fill(b.color);
    rect(x + 11, y + 9, (w - 22) * clamp01(hp / maxHp), 8);
    text(`${M.max(0, M.round(hp))} / ${M.round(maxHp)}`, x + w - 12, y + 17, 10, '#eef1f5', 'right', true);
  }

  function drawBanner(state) {
    // One centre bar: the wave banner wins, else a fresh toast.
    let b = state && typeof state.banner === 'object' && state.banner !== null ? state.banner : null;
    if ((!b || !b.text) && arr(state.toasts).length > 0) {
      const toast = arr(state.toasts)[0];
      if (toast && toast.text && num(toast.t, 0) >= 2.2) b = { text: toast.text };
    }
    if (!b || !b.text) return;
    const t = num(b.t, 1);
    if (t <= 0) return;
    const a = clamp01(t / 0.6);
    const msg = String(b.text);
    const w = M.min(680, 44 + msg.length * 9.4);
    const x = (W - w) / 2;
    let y = state && state.deepWarning === true ? 152 : 122;
    // Boss bars now live at the top: keep the banner below them.
    const bosses = bossList(state);
    if (bosses.length > 0) {
      const rows = (state.ui && state.ui.largeMap && bosses.length > 1) ? 1 : bosses.length;
      y = M.max(y, bossBarTop(state) + rows * 44 + 8);
    }
    ctx.globalAlpha = a;
    fill('#0c0f18');
    rect(x + 3, y + 3, w, 34);
    fill('rgba(30, 22, 48, 0.95)');
    rect(x, y, w, 34);
    ctx.strokeStyle = '#b678e0';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, 32);
    text(msg, W / 2, y + 22, 16, '#e8b4ff', 'center', true);
    if (b.sub) text(b.sub, W / 2, y + 46, 13, '#eef1f5', 'center');
    ctx.globalAlpha = 1;
  }

  /** Talent panel (T): tier-1 + tier-2 (Batch 3) + tier-3 (Batch 4) +
   *  tier-4 capstones (Batch 5, 2 points each, 3 in-branch needed).
   *  Rows are 44 px tall starting at y + 96 — main.js hit-tests the
   *  same rects for clicks (keys 1-9, 0, Q, E). Tier-2/3 rows show their
   *  tier-1 requirement until it is learned; capstones show their
   *  3-in-branch requirement. */
  function drawTalentPanel(state) {
    if (!state || state.talentPanel !== true) return;
    const points = num(state.talentPoints, 0);
    const talents = state && typeof state.talents === 'object' && state.talents !== null ? state.talents : EMPTY_OBJ;
    const w = 560;
    const h = 660;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    fill('rgba(8, 10, 20, 0.55)');
    rect(0, 0, W, H);
    panel(x, y, w, h, 'rgba(22, 30, 22, 0.97)');
    text('TALENTS', W / 2, y + 44, 24, '#63c74d', 'center', true);
    text(`Talent points: ${points}  ·  +1 per goal, +1 per memory stone, +1 per boss`, W / 2, y + 70, 13, '#c8d0dc', 'center');
    const rows = [
      { key: 'hardy', num: '[1]', name: 'Hardy 体魄 — Survival', desc: 'Max health +20', color: '#63c74d', needs: null, cost: 1 },
      { key: 'sharp', num: '[2]', name: 'Sharp Edge 利刃 — Combat', desc: 'Attack +8, all weapons', color: '#e5534b', needs: null, cost: 1 },
      { key: 'keen', num: '[3]', name: 'Keen Eye 慧眼 — Gather', desc: '+1 yield per gather', color: '#f2c94c', needs: null, cost: 1 },
      { key: 'warm', num: '[4]', name: 'Warm Blood 暖血 — Survival', desc: 'Hunger drains 25% slower', color: '#63c74d', needs: 'hardy', needsName: 'Hardy', cost: 1 },
      { key: 'keeper', num: '[5]', name: "Keeper's Light 守灯人 — Survival", desc: 'Ember drains 20% slower', color: '#63c74d', needs: 'hardy', needsName: 'Hardy', cost: 1 },
      { key: 'swift', num: '[6]', name: 'Swift Hands 快手 — Combat', desc: 'Attack interval -20% (melee + bow)', color: '#e5534b', needs: 'sharp', needsName: 'Sharp Edge', cost: 1 },
      { key: 'efficient', num: '[7]', name: 'Efficient Hands 巧手 — Gather', desc: 'Crafting costs -1 per material (min 1)', color: '#f2c94c', needs: 'keen', needsName: 'Keen Eye', cost: 1 },
      { key: 'slayer', num: '[8]', name: 'Beast Slayer 猎兽者 — Combat', desc: '+25% damage vs wolves, boars and crabs', color: '#e5534b', needs: 'sharp', needsName: 'Sharp Edge', cost: 1 },
      { key: 'herbalist', num: '[9]', name: 'Herbalist 草药学 — Gather', desc: 'Cooked meals +20% hunger, health and sanity', color: '#f2c94c', needs: 'keen', needsName: 'Keen Eye', cost: 1 },
      { key: 'secondwind', num: '[0]', name: 'Second Wind 再起 — Survival ★', desc: 'Last Stand triggers twice per run', color: '#63c74d', branch: 'survival', branchNeed: 3, cost: 2 },
      { key: 'bane', num: '[Q]', name: "Warden's Bane 斩首者 — Combat ★", desc: '+100% damage vs bosses (stacks with the Blade)', color: '#e5534b', branch: 'combat', branchNeed: 3, cost: 2 },
      { key: 'masterkeeper', num: '[E]', name: 'Master Keeper 守望大师 — Gather ★', desc: 'Each memory stone grants +1 extra talent point', color: '#f2c94c', branch: 'gather', branchNeed: 3, cost: 2 },
    ];
    const branchSpent = (branch) => rows.filter((r) => {
      const def = { hardy: 'survival', warm: 'survival', keeper: 'survival', secondwind: 'survival', sharp: 'combat', swift: 'combat', slayer: 'combat', bane: 'combat', keen: 'gather', efficient: 'gather', herbalist: 'gather', masterkeeper: 'gather' }[r.key];
      return def === branch && talents[r.key] === true;
    }).length;
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const ry = y + 96 + i * 44;
      const owned = talents[r.key] === true;
      const locked = (r.needs && talents[r.needs] !== true)
        || (r.branch && branchSpent(r.branch) < r.branchNeed);
      const lockText = r.needs ? `needs ${r.needsName}` : `needs 3 in ${r.branch === 'survival' ? 'Survival' : r.branch === 'combat' ? 'Combat' : 'Gather'}`;
      const can = !owned && !locked && points >= r.cost;
      fill(owned ? 'rgba(99, 199, 77, 0.18)' : can ? 'rgba(38, 46, 66, 0.96)' : 'rgba(22, 27, 42, 0.9)');
      rect(x + 20, ry, w - 40, 40);
      ctx.strokeStyle = owned ? '#63c74d' : can ? '#c8a24a' : '#3a4560';
      ctx.lineWidth = owned || can ? 2 : 1;
      ctx.strokeRect(x + 21, ry + 1, w - 42, 38);
      text(`${r.num}  ${r.name}`, x + 34, ry + 17, 14, owned ? '#63c74d' : locked ? '#8b93a3' : '#eef1f5', 'left', true);
      text(r.desc, x + 34, ry + 34, 12, locked ? '#6e7686' : '#c8d0dc', 'left');
      text(owned ? 'LEARNED ✓' : locked ? lockText : `${r.cost} point${r.cost > 1 ? 's' : ''}`, x + w - 34, ry + 25, 13, owned ? '#63c74d' : locked ? '#6e7686' : can ? '#f2c94c' : '#8b93a3', 'right', true);
    }
    text('Press 1-9, 0, Q or E to learn, or T / click outside to close', W / 2, y + h - 18, 13, '#8b93a3', 'center');
  }

  /** Memory-stone parchment: the full fragment, waiting for Space/click. */
  function drawStonePanel(state) {
    const p = state && typeof state.stonePanel === 'object' && state.stonePanel !== null ? state.stonePanel : null;
    if (!p) return;
    const lines = wrapLines(p.text || '', 56);
    const w = 640;
    const h = 150 + lines.length * 24;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    fill('rgba(8, 10, 20, 0.55)');
    rect(0, 0, W, H);
    panel(x, y, w, h, 'rgba(38, 30, 18, 0.97)');
    text(`Memory ${num(p.index, 0) + 1} of 5`, W / 2, y + 44, 20, '#f2c94c', 'center', true);
    for (let i = 0; i < lines.length; i += 1) text(lines[i], W / 2, y + 82 + i * 24, 17, '#f2ead8', 'center');
    text('Space or click to continue', W / 2, y + h - 18, 13, '#8b93a3', 'center');
  }

  /** H / ? help overlay: the full control list. */
  function drawHelp(state) {
    const ui = state && typeof state.ui === 'object' && state.ui !== null ? state.ui : EMPTY_OBJ;
    if (!ui.help) return;
    fill('rgba(8, 10, 20, 0.6)');
    rect(0, 0, W, H);
    const w = 760;
    const h = 512; // 18 help lines now (build panel + hotbar rework + compass)
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    panel(x, y, w, h);
    text('HOW TO PLAY', W / 2, y + 46, 28, '#f2c94c', 'center', true);
    const lines = [
      'WASD / arrows — move · Shift — sprint · Click — gather, fight, read stones',
      'Q — feed the Ember wood · E — eat berries · C — cook a meal by the fire',
      'Tab — build panel: campfire, shelter, bench, signal, watchtower, farm, fence, traps (click to place)',
      '1-4 — weapons: Hatchet · Bow · Shiv · Blade (craft at the bench first) · 5 — Torch · 6 — eat berry · 7 — salve',
      'F — befriend a nearby wolf (2 berries) · R — use a Healing Salve · Click a distant foe with the Bow to shoot (320 px)',
      'V — Mothwing Cloak · B — Lure Lamp · G — Stoneback Plate · J — Hunter\'s Charm · K — Boarhide Boots (bench)',
      'Z — Warden\'s Blade · X — Warden\'s Plate (bench, needs a Warden\'s Heart from the Hollow Warden, night 3+ in the Deep Isle)',
      'U — Fishing Rod (bench: 4 wood + 3 fibre) · O — cast a line at the shore, reel in on the bite',
      'Watchtower (build panel): stand by it to reveal fog and spot wolves within 800px on the map',
      'Farm (build panel) regrows 3 berries / 60s — click a ripe farm to harvest · R-Trap (cap 2, 60 dmg) · Fence (cap 6, wolves keep 120px away)',
      'Fish by day, Ember Eels by night, Golden Koi off the Deep Isle shore — cook them (C) or feed the Ember (Q).',
      'Only two accessories fit at once (Lamp / Charm / Boots / Compass) — seating a third puts the oldest away.',
      'The Memory Compass points a gold arrow at the nearest unread stone (then the Warden).',
      'L — goals list · I — inventory · T — talents (1 point per goal / stone / boss)',
      'M — large map (the world keeps running) · N — mute · H — this help · P / Esc — pause',
      'A Nightwing is only hittable on the ground after its swoop.',
      'Keep the Ember alive, read 5 memory stones, drive off the Grey Alpha,',
      'build the signal fire (Tab) and be rescued at dawn.',
    ];
    for (let i = 0; i < lines.length; i += 1) text(lines[i], W / 2, y + 86 + i * 23, 15, '#c8d0dc', 'center');
    text('H or any key to close', W / 2, y + h - 18, 13, '#8b93a3', 'center');
  }

  /** World-space pointers: tutorial marker, too-far ring, hover highlight. */
  /** The Memory Compass, worn: a gold arrow at the screen edge points
   *  at the nearest unread memory stone — once every stone is read, at
   *  the Hollow Warden. The target is named with its distance in steps
   *  (50 px a step); when it is already on screen the arrow rides above
   *  it instead, pulsing. The minimap rings the same targets. */
  function drawCompassArrow(state) {
    if (!Array.isArray(state.accessories) || state.accessories.indexOf('compass') < 0) return;
    let target = null;
    let name = '';
    let bestD = Infinity;
    for (const st of arr(state.stones)) {
      if (!st || st.read === true) continue;
      const d = M.hypot(num(st.x, 0) - num(state.player.x, 0), num(st.y, 0) - num(state.player.y, 0));
      if (d < bestD) { bestD = d; target = st; name = 'Stone'; }
    }
    if (!target && state.wardenDefeated !== true) {
      for (const w of arr(state.wolves)) {
        if (!w || w.kind !== 'warden') continue;
        target = w; name = 'Warden';
        bestD = M.hypot(num(w.x, 0) - num(state.player.x, 0), num(w.y, 0) - num(state.player.y, 0));
      }
    }
    if (!target) return;
    const s = worldToScreen(num(target.x, 0), num(target.y, 0));
    const pulse = 1 + M.sin(clock * 4) * 0.15;
    const label = `${name} · ${Math.max(1, Math.round(bestD / 50))} steps`;
    ctx.save();
    if (s.x >= 60 && s.x <= 1220 && s.y >= 60 && s.y <= 660) {
      // On screen: a pulsing gold diamond above the target.
      fill('#f2c94c');
      ctx.beginPath();
      const dy = -52 + M.sin(clock * 4) * 4;
      ctx.moveTo(s.x, s.y + dy - 9 * pulse);
      ctx.lineTo(s.x + 7 * pulse, s.y + dy);
      ctx.lineTo(s.x, s.y + dy + 9 * pulse);
      ctx.lineTo(s.x - 7 * pulse, s.y + dy);
      ctx.closePath();
      ctx.fill();
      text(label, s.x, s.y + dy - 16, 12, '#f2c94c', 'center');
    } else {
      // Off screen: clamp the arrow to the edge, pointing outward.
      const dx = s.x - 640;
      const dy = s.y - 400;
      const len = M.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const t = M.min((640 - 40) / M.abs(ux || 1e-6), (360 - 40) / M.abs(uy || 1e-6));
      const ax = 640 + ux * t;
      const ay = 400 + uy * t;
      const ang = M.atan2(uy, ux);
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      fill('#f2c94c');
      ctx.beginPath();
      ctx.moveTo(16 * pulse, 0);
      ctx.lineTo(-8, -9);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.rotate(-ang);
      ctx.translate(-ax, -ay);
      text(label, ax, ay + 26, 12, '#f2c94c', 'center');
    }
    ctx.restore();
  }

  function drawPointers(state) {
    const player = state.player || EMPTY_OBJ;
    const px = num(player.x, 1200);
    const py = num(player.y, 1200);
    const ringAt = (pt, dy, r, color, lw) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y + dy, r, 0, M.PI * 2);
      ctx.stroke();
    };
    if (!state.discoveredGather) {
      let best = null;
      let bestD = Infinity;
      for (const n of arr(state.nodes)) {
        if (!n || n.kind !== 'tree' || !n.alive) continue;
        const d = M.hypot(n.x - px, n.y - py);
        if (d < bestD) { bestD = d; best = n; }
      }
      if (best) {
        const s = worldToScreen(best.x, best.y);
        ringAt(s, -34, 26 * (1 + M.sin(clock * 5) * 0.18), '#f2c94c', 3);
        const bob = M.sin(clock * 5) * 6;
        fill('#f2c94c');
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - 66 + bob);
        ctx.lineTo(s.x - 9, s.y - 82 + bob);
        ctx.lineTo(s.x + 9, s.y - 82 + bob);
        ctx.closePath();
        ctx.fill();
      }
    }
    const tf = state && typeof state.tooFar === 'object' && state.tooFar !== null ? state.tooFar : null;
    if (tf) {
      const s = worldToScreen(num(tf.x, 0), num(tf.y, 0));
      ringAt(s, -10, 30 * (1 + M.sin(clock * 10) * 0.2), '#ff8a7a', 3);
      textOutlined('Too far', s.x, s.y - 52, 13, '#ff8a7a', 'center', true);
    }
    const hover = state && state.ui && typeof state.ui === 'object' ? state.ui.hover : null;
    if (hover && hover.x >= 0 && hover.y >= 0 && hover.x <= W && hover.y <= H) {
      const wpt = screenToWorld(hover.x, hover.y);
      let best = null;
      let bestD = 70;
      for (const n of arr(state.nodes)) {
        if (!n || !n.alive || n.kind === 'stone') continue;
        const d = M.hypot(n.x - wpt.x, n.y - wpt.y);
        if (d < bestD) { bestD = d; best = n; }
      }
      if (best) {
        const inRange = M.hypot(best.x - px, best.y - py) <= 140;
        ringAt(worldToScreen(best.x, best.y), -10, 24, inRange ? '#f2c94c' : '#ff8a7a', 2);
      }
    }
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
    const h = 100 + lines.length * 24;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    panel(x, y, w, h);
    text(d.title || 'Dawn breaks', W / 2, y + 44, 26, '#f2c94c', 'center', true);
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], W / 2, y + 78 + i * 24, 16, '#c8d0dc', 'center');
    }
    text('Press any key to continue', W / 2, y + h - 16, 13, '#8b93a3', 'center');
  }

  function drawPixelFlame(cx, cy, size, flick) {
    // Stepped pixel rectangles: wide base, narrowing to a wobbling tip.
    const rows = [0.44, 0.42, 0.36, 0.28, 0.18, 0.08];
    const rh = size / 6;
    for (let i = 0; i < 6; i += 1) {
      const w = size * rows[i] * (1 + flick * 0.04);
      const xoff = i > 3 ? flick * size * 0.05 : 0;
      fill(i < 2 ? '#e8862e' : i < 4 ? '#f2c94c' : '#fdf3c8');
      rect(cx - w + xoff, cy - (i + 1) * rh, w * 2, rh + 1);
    }
    fill('#ffb347');
    rect(cx - 12, cy - size - 6 + M.sin(clock * 5) * 2, 2, 2);
    rect(cx + 8, cy - size - 12 + M.cos(clock * 6) * 2, 2, 2);
  }

  function drawTitle(state, best) {
    drawWorld(state);
    const tg = ctx.createLinearGradient(0, 0, 0, H);
    tg.addColorStop(0, 'rgba(10, 12, 28, 0.62)');
    tg.addColorStop(0.55, 'rgba(10, 12, 28, 0.36)');
    tg.addColorStop(1, 'rgba(24, 14, 8, 0.55)');
    fill(tg);
    rect(0, 0, W, H);
    const tb = ctx.createLinearGradient(0, 190, 0, 310);
    tb.addColorStop(0, 'rgba(8, 10, 20, 0)');
    tb.addColorStop(0.5, 'rgba(8, 10, 20, 0.38)');
    tb.addColorStop(1, 'rgba(8, 10, 20, 0)');
    fill(tb);
    rect(0, 190, W, 120);
    const flick = M.sin(clock * 8) * 0.5 + M.sin(clock * 19) * 0.5;
    const hg = ctx.createRadialGradient(640, 150, 0, 640, 150, 150);
    hg.addColorStop(0, 'rgba(242, 160, 60, 0.28)');
    hg.addColorStop(1, 'rgba(242, 160, 60, 0)');
    fill(hg);
    rect(490, 0, 300, 300);
    drawPixelFlame(W / 2, 190, 64, flick);
    const gg = ctx.createLinearGradient(0, 216, 0, 272);
    gg.addColorStop(0, '#fdf3c8');
    gg.addColorStop(0.6, '#f2c94c');
    gg.addColorStop(1, '#e8862e');
    ctx.font = font(62, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    fill('#0c0f18');
    ctx.fillText('EMBER ISLE', W / 2 + 5, 272 + 5);
    fill(gg);
    ctx.fillText('EMBER ISLE', W / 2, 272);
    fill('#f2c94c');
    rect(W / 2 - 130, 288, 260, 4);
    fill('rgba(242, 201, 76, 0.5)');
    rect(W / 2 - 90, 296, 180, 2);
    const w = 980;
    const h = 238;
    const x = (W - w) / 2;
    const y = 312;
    panel(x, y, w, h, 'rgba(14, 18, 30, 0.88)');
    fill('#f2ead8');
    ctx.font = font(16, false);
    ctx.textAlign = 'center';
    const story = [
      'You wake on a wild island with nothing but a lantern — and the lantern is alive.',
      'Feed your Ember wood (Q). By its light, read the five old stones and learn the way home.',
      'Wolves hunt at night — fire keeps them back, or offer it berries (F) and it will fight beside you.',
      'Read 3 memories, build the signal fire (Tab), and be rescued at dawn.',
      'Build a workbench (Tab) and craft an Ember Hatchet (1) and a Thorn Cloak; deeper parts of the isle',
      'pay more — and the Grey Alpha hunts from the second night.',
      'Press L for the full Goals list — each goal is +10, and the island throws a surprise at you about once a minute.',
      'WASD move · Shift sprint · Click chop / fight · E eat · C cook by the fire · Tab build',
      '1-4 weapons · 5 torch · 6 eat · 7 salve · Q feed Ember · F befriend wolf · L goals · T talents · I pack · M map · N mute · P pause',
    ];
    for (let i = 0; i < story.length; i += 1) {
      ctx.fillText(story[i], W / 2, y + 32 + i * 21);
    }
    if (best > 0) text(`Best score ${best}`, W / 2, y + h - 12, 13, '#c8a24a', 'center', true);
    text('Press Space or click to start — survive, remember, and signal for home', W / 2, 648, 18, '#f2c94c', 'center', true);
  }

  /** The Play again button (same rect main.js hit-tests). */
  function drawPlayAgain() {
    fill('#c8a24a');
    rect(530, 596, 220, 46);
    ctx.strokeStyle = '#f2ead8';
    ctx.lineWidth = 2;
    ctx.strokeRect(531, 597, 218, 44);
    text('Play again', W / 2, 626, 18, '#0c0f18', 'center', true);
    text('or press Space', W / 2, 664, 14, '#8b93a3', 'center');
  }

  /** Pause screen (Batch 6): Score / Best plus the full 8-goal checklist
   *  live here, so the pause menu is the other place the whole list is
   *  visible besides the L overlay. */
  function drawPause(state, best) {
    fill('rgba(8, 10, 20, 0.55)');
    rect(0, 0, W, H);
    const stones = arr(state ? state.stones : undefined).filter((s) => s && s.read === true);
    const jLines = [];
    for (const s of stones) {
      const wrapped = wrapLines(`◆ ${s.index + 1}: ${s.text}`, 72);
      for (let i = 0; i < wrapped.length; i += 1) jLines.push(i === 0 ? wrapped[i] : `   ${wrapped[i]}`);
    }
    const goals = arr(state ? state.goals : undefined);
    const goalsDone = goals.filter((g) => g && g.done).length;
    const points = num(state ? state.talentPoints : undefined, 0);
    const score = num(state ? state.score : undefined, 0);
    const h = 322 + goals.length * 18 + (M.max(1, jLines.length) - 1) * 18;
    const w = 860;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    panel(x, y, w, h);
    text('PAUSED', W / 2, y + 46, 34, '#eef1f5', 'center', true);
    text('P / Space / Esc to resume', W / 2, y + 76, 15, '#8b93a3', 'center');
    const controls = [
      'WASD move · Shift sprint · Click gather / fight / read stones',
      'Q feed Ember · C cook by the fire · E eat berries · F befriend a wolf (2 berries)',
      'Tab build panel · 1-4 weapons · 5 torch · 6 eat berry · 7 salve',
      'V Mothwing Cloak · B Lure Lamp · G Stoneback Plate · J Hunter\'s Charm · K Boarhide Boots · click a distant foe with the Bow to shoot',
      'L goals · I inventory · T talents · M large map · N mute · H help',
    ];
    for (let i = 0; i < controls.length; i += 1) text(controls[i], W / 2, y + 108 + i * 20, 14, '#c8d0dc', 'center');
    text(`Score ${score}  ·  Best ${M.max(score, num(best, 0))}  ·  Talents [T]: ${points} pt${points === 1 ? '' : 's'}`, W / 2, y + 214, 14, '#f2c94c', 'center', true);
    text(`Goals ${goalsDone}/${goals.length}`, W / 2, y + 238, 14, '#f2c94c', 'center', true);
    for (let i = 0; i < goals.length; i += 1) {
      const g = goals[i];
      const done = g && g.done === true;
      text(`${done ? '✓' : '○'} ${g && g.label ? g.label : ''}`, W / 2, y + 260 + i * 18, 13, done ? '#7ee787' : '#c8d0dc', 'center');
    }
    const memY = y + 260 + goals.length * 18 + 22;
    text(`Memories ${stones.length}/5`, W / 2, memY, 14, '#f2c94c', 'center', true);
    if (jLines.length === 0) {
      text('No memories read yet — find a glowing stone and click it.', W / 2, memY + 24, 13, '#8b93a3', 'center');
    } else {
      for (let i = 0; i < jLines.length; i += 1) text(jLines[i], x + 30, memY + 24 + i * 18, 13, '#c8d0dc', 'left');
    }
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
      `You survived ${nights} ${nights === 1 ? 'night' : 'nights'}  ·  Score ${score}  ·  Best ${M.max(score, num(best, 0))}`,
      `Memories read ${stones}/5  ·  Gathered ${num(state.woodGathered, 0)} times  ·  Built ${arr(state.structures).length} structures`,
      `Goals ${goalsDone}/${goalsTotal}  ·  Wolf friends ${friends}  ·  Island events ${events}`,
    ];
  }

  function drawOver(state, best) {
    drawWorld(state);
    fill('rgba(8, 10, 20, 0.62)');
    rect(0, 0, W, H);
    const flick = M.sin(clock * 8) * 0.5 + M.sin(clock * 19) * 0.5;
    drawPixelFlame(W / 2, 218, 58, flick);
    const lines = summaryLines(state, best);
    const w = 980;
    const h = 200;
    const x = (W - w) / 2;
    const y = 300;
    ctx.font = font(52, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    fill('#0c0f18');
    ctx.fillText('THE ISLE CLAIMS YOU', W / 2 + 4, 278 + 4);
    fill('#f2f0e4');
    ctx.fillText('THE ISLE CLAIMS YOU', W / 2, 278);
    fill('#f2c94c');
    rect(W / 2 - 110, 292, 220, 4);
    panel(x, y, w, h, 'rgba(14, 18, 30, 0.88)');
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], W / 2, y + 44 + i * 26, 16, '#f2ead8', 'center');
    }
    const story = state && typeof state.runStory === 'string' && state.runStory ? state.runStory : '';
    if (story) text(story, W / 2, y + 44 + lines.length * 26 + 6, 15, '#c8d0dc', 'center');
    if (state && state.newBest === true) {
      text('★ NEW BEST! ★', W / 2, y + h - 26, 20, '#f2c94c', 'center', true);
    }
    drawPlayAgain();
  }

  function drawWin(state, best) {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#f2a541');
    grad.addColorStop(0.45, '#e88b6a');
    grad.addColorStop(0.7, '#3a5a7a');
    grad.addColorStop(1, '#12283f');
    fill(grad);
    rect(0, 0, W, H);
    const sunPulse = 1 + M.sin(clock * 1.2) * 0.02;
    fill('#fdf3c8');
    ctx.beginPath();
    ctx.arc(1105, 108, 38 * sunPulse, 0, M.PI * 2);
    ctx.fill();
    fill('rgba(253, 243, 200, 0.25)');
    ctx.beginPath();
    ctx.arc(1105, 108, 78, 0, M.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(27, 58, 92, 0.8)';
    ctx.lineWidth = 2;
    for (const [gx, gy, gs] of [[980, 70, 7], [1030, 150, 5], [900, 120, 6]]) {
      const flap = M.sin(clock * 3 + gx) * 2;
      ctx.beginPath();
      ctx.moveTo(gx - gs, gy - flap);
      ctx.quadraticCurveTo(gx, gy + 3, gx + gs, gy - flap);
      ctx.stroke();
    }
    fill('#1b3a5c');
    rect(0, 420, W, H - 420);
    fill('rgba(190, 225, 255, 0.12)');
    for (let i = 0; i < 8; i += 1) {
      const wy = 440 + i * 32;
      const wx = ((i * 211 + clock * 20) % 1280) - 100;
      rect(wx, wy, 90, 3);
    }
    fill('rgba(253, 210, 110, 0.28)');
    for (let i = 0; i < 6; i += 1) {
      const wy = 440 + i * 42;
      const ww = 60 + i * 26;
      rect(1105 - ww / 2 + M.sin(clock * 1.5 + i * 2) * 8, wy, ww, 3);
    }
    const ship = state && typeof state.ship === 'object' && state.ship !== null ? state.ship : EMPTY_OBJ;
    const prog = clamp01(num(ship.progress, 0.85));
    const shipX = lerp(980, 640, prog);
    const shipY = 470 + M.sin(clock * 1.4) * 3;
    const bob = M.sin(clock * 1.4) * 2;
    ctx.save();
    ctx.translate(shipX, shipY + bob);
    fill('#5a3a22');
    ctx.beginPath();
    ctx.moveTo(-70, 0);
    ctx.lineTo(70, 0);
    ctx.lineTo(50, 22);
    ctx.lineTo(-46, 22);
    ctx.closePath();
    ctx.fill();
    fill('#7a5230');
    rect(-70, 0, 140, 4);
    fill('#3a2c14');
    rect(-3, -78, 5, 78);
    rect(38, -58, 4, 58);
    fill('#f2f0e4');
    ctx.beginPath();
    ctx.moveTo(2, -76);
    ctx.lineTo(2, -18);
    ctx.lineTo(44, -18);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2, -76);
    ctx.lineTo(-2, -18);
    ctx.lineTo(-40, -18);
    ctx.closePath();
    ctx.fill();
    fill('#f2f0e4');
    ctx.beginPath();
    ctx.moveTo(42, -56);
    ctx.lineTo(42, -14);
    ctx.lineTo(68, -14);
    ctx.closePath();
    ctx.fill();
    fill('#f2c94c');
    ctx.beginPath();
    ctx.moveTo(2, -78);
    ctx.lineTo(24, -72);
    ctx.lineTo(2, -66);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    fill('#265c2e');
    ctx.beginPath();
    ctx.moveTo(170, 720);
    ctx.lineTo(170, 610);
    ctx.lineTo(300, 545);
    ctx.lineTo(450, 605);
    ctx.lineTo(500, 720);
    ctx.closePath();
    ctx.fill();
    fill('#193c3e');
    ctx.beginPath();
    ctx.moveTo(0, 720);
    ctx.lineTo(0, 560);
    ctx.lineTo(120, 500);
    ctx.lineTo(260, 560);
    ctx.lineTo(320, 720);
    ctx.closePath();
    ctx.fill();
    for (const [tx, ty, s] of [[118, 500, 1], [196, 528, 0.8]]) {
      fill('#5a3a22');
      rect(tx - 2, ty - 10 * s, 4, 10 * s);
      fill('#3e8948');
      ctx.beginPath();
      ctx.moveTo(tx - 14 * s, ty - 8 * s);
      ctx.lineTo(tx, ty - 30 * s);
      ctx.lineTo(tx + 14 * s, ty - 8 * s);
      ctx.closePath();
      ctx.fill();
      fill('#265c2e');
      ctx.beginPath();
      ctx.moveTo(tx - 10 * s, ty - 22 * s);
      ctx.lineTo(tx, ty - 40 * s);
      ctx.lineTo(tx + 10 * s, ty - 22 * s);
      ctx.closePath();
      ctx.fill();
    }

    textOutlined('RESCUED AT DAWN', W / 2, 118, 44, '#f2c94c', 'center', true);
    textOutlined('The ship turns toward your light. Mara would be proud.', W / 2, 154, 17, '#eef1f5', 'center');
    const lines = summaryLines(state, best);
    const w = 980;
    const h = 200;
    const x = (W - w) / 2;
    const y = 196;
    panel(x, y, w, h, 'rgba(14, 18, 30, 0.88)');
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], W / 2, y + 46 + i * 26, 16, '#f2ead8', 'center');
    }
    const story = state && typeof state.runStory === 'string' && state.runStory ? state.runStory : '';
    if (story) text(story, W / 2, y + 46 + lines.length * 26 + 4, 15, '#c8d0dc', 'center');
    text("Mara's lantern passes to you — keep the Ember alive, and it will keep you.", W / 2, y + 154, 15, '#f2ead8', 'center');
    const extra = [];
    if (state && state.stoneBlessing === true) extra.push('All memories recovered ★');
    if (state && state.newBest === true) extra.push('★ NEW BEST! ★');
    if (extra.length > 0) text(extra.join('  ·  '), W / 2, y + h - 24, 18, '#f2c94c', 'center', true);
    drawPlayAgain();
  }

  /** Paint one frame: the world, then the HUD or a panel for the screen. */
  function draw(state, screen, best) {
    if (!state || typeof state !== 'object') state = EMPTY_OBJ;
    const now = performance.now() / 1000;
    if (lastNow === 0) lastNow = now;
    const dt = M.min(now - lastNow, 0.1);
    clock += dt;
    lastNow = now;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    fill('#0e1420');
    rect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    ctx.imageSmoothingEnabled = false;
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
      drawCompassArrow(state);
      drawPointers(state);
      drawBuildGhost(state);
      drawVitals(state, num(best, 0));
      drawResourceBar(state);
      drawDayPanel(state);
      drawQuestRow(state);
      drawHintBar(state);
      drawHotbar(state);
      drawMinimap(state);
      drawLargeMap(state);
      drawInventoryPanel(state);
      drawGoalsPanel(state);
      drawBossBar(state);
      drawBanner(state);
      drawDawnSummary(state);
      drawStonePanel(state);
      drawTalentPanel(state);
      drawBuildPanel(state);
      drawHelp(state);
    }
    if (screen === SCREEN_PAUSED) drawPause(state, num(best, 0));
    else if (screen === SCREEN_OVER) drawOver(state, num(best, 0));
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw, screenToWorld };
}
