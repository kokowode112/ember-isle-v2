// Ember Isle v2 — screenshot staging for ?shot=start|day|night|end&seed=1.
// Jumps a fresh world into a staged state (deterministic for a fixed seed)
// via the world's staging helpers or direct mutation; never calls
// world.step. Shots stage at the eastern shore (Wildwood edge, zoom 0.7)
// so sea, foam and stars are in frame.
//   start — dawn cover: campfire + bench, stocked pack, wolf, stone.
//   day   — midday, campfire + bench, stocked inventory, mid-chop.
//   night — night, Ember light pool, wolves at the treeline, Grey Alpha,
//           campfire ring, a tamed wolf at the keeper's side.
//   end   — victory at dawn: rescue ship, run summary, NEW BEST.
import { SCREEN_PLAY, SCREEN_WIN } from './render.js';
import { DAY_LENGTH, GOALS, STARTER_QUEST, STONE_TEXTS } from './config.js'; // goals/quest/stones shared with the game
import { zoneAt } from './world.js'; // the real zone test, beach exception included

const ISLAND = { cx: 1700, cy: 1700, radius: 1630, meadowR: 740, wildwoodR: 1350 };

function mulberry32(seed) {
  let a = seed | 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fallbackState(seed) {
  const rng = mulberry32(seed);
  const nodes = [
    { kind: 'tree', x: ISLAND.cx + 95, y: ISLAND.cy - 40, alive: true, regrowT: 0 },
    { kind: 'rock', x: ISLAND.cx - 90, y: ISLAND.cy + 55, alive: true, regrowT: 0 },
    { kind: 'bush', x: ISLAND.cx + 70, y: ISLAND.cy + 95, alive: true, regrowT: 0 },
  ];
  const scatter = (kind, count, minR, maxR) => {
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < count * 40) {
      guard += 1;
      const angle = rng() * Math.PI * 2;
      const radius = minR + rng() * (maxR - minR);
      const x = ISLAND.cx + Math.cos(angle) * radius;
      const y = ISLAND.cy + Math.sin(angle) * radius;
      let clear = true;
      for (const other of nodes) {
        if (Math.hypot(x - other.x, y - other.y) < 90) { clear = false; break; }
      }
      if (clear) {
        nodes.push({ kind, x, y, alive: true, regrowT: 0 });
        placed += 1;
      }
    }
  };
  scatter('tree', 52, 255, 1530);
  scatter('rock', 32, 255, 1530);
  scatter('bush', 28, 255, 1530);
  scatter('herb', 14, 150, 720);
  scatter('herb', 4, 760, 1300);
  scatter('crystal', 6, 1400, 1600);
  const stones = [{ index: 0, x: ISLAND.cx + 150, y: ISLAND.cy + 30, text: STONE_TEXTS[0], read: false }];
  const stoneRadii = [540, 790, 1080, 1330];
  for (let i = 0; i < stoneRadii.length; i += 1) {
    const angle = rng() * Math.PI * 2;
    stones.push({
      index: i + 1,
      x: ISLAND.cx + Math.cos(angle) * stoneRadii[i],
      y: ISLAND.cy + Math.sin(angle) * stoneRadii[i],
      text: STONE_TEXTS[i + 1],
      read: false,
    });
  }
  return {
    seed,
    elapsed: 0,
    day: 1,
    timeOfDay: 0,
    phase: 'day',
    phaseT: 0,
    nightsSurvived: 0,
    player: { x: ISLAND.cx, y: ISLAND.cy, facing: 1, moving: false, sprinting: false, attackT: 0, gatherT: 0, invulnT: 0 },
    meters: { health: 100, hunger: 100, stamina: 100, sanity: 100, ember: 100 },
    inventory: { wood: 0, stone: 0, berries: 0, fibre: 0, pelt: 0, herb: 0, resin: 0, shard: 0, salve: 0, fish: 0, eel: 0, koi: 0, pearl: 0 },
    tools: { hatchet: false, cloak: false, torch: false, rod: false },
    nodes,
    stones,
    structures: [],
    wolves: [],
    particles: [],
    goals: GOALS.map((g) => ({ id: g.id, label: g.label, done: false })),
    starter: STARTER_QUEST.map((s) => ({ id: s.id, label: s.label, done: false })),
    score: 0,
    streak: 0,
    streakT: 0,
    lastGatherAt: -100,
    woodGathered: 0,
    friends: 0,
    stonesRead: 0,
    signalUnlocked: false,
    signalBuilt: false,
    finalWave: false,
    rescuePending: false,
    eventsSeen: 0,
    nextEventAt: 17,
    lastStandUsed: false,
    outcome: null,
    outcomeReason: '',
    runStory: '',
    banner: null,
    dawnSummary: null,
    toasts: [],
    floaters: [],
    zone: 'Meadow',
    deepWarning: false,
    sanityFray: false,
    lightRadius: 240,
    shakeT: 0,
    newBest: false,
    ui: { minimap: true, muted: false, showGoals: false, showInventory: false, largeMap: false },
  };
}

function ensureArrays(state) {
  if (!Array.isArray(state.nodes)) state.nodes = [];
  if (!Array.isArray(state.stones)) state.stones = [];
  if (!Array.isArray(state.structures)) state.structures = [];
  if (!Array.isArray(state.wolves)) state.wolves = [];
  if (!Array.isArray(state.particles)) state.particles = [];
  if (!Array.isArray(state.floaters)) state.floaters = [];
  if (!Array.isArray(state.goals)) state.goals = [];
  if (!Array.isArray(state.starter)) state.starter = [];
  if (!Array.isArray(state.toasts)) state.toasts = [];
  if (typeof state.player !== 'object' || state.player === null) {
    state.player = { x: ISLAND.cx, y: ISLAND.cy, facing: 1, moving: false, attackT: 0, gatherT: 0, invulnT: 0 };
  }
  if (typeof state.meters !== 'object' || state.meters === null) {
    state.meters = { health: 100, hunger: 100, stamina: 100, sanity: 100, ember: 100 };
  }
  if (typeof state.inventory !== 'object' || state.inventory === null) {
    state.inventory = { wood: 0, stone: 0, berries: 0, fibre: 0, pelt: 0 };
  }
  if (typeof state.tools !== 'object' || state.tools === null) {
    state.tools = { hatchet: false, cloak: false, torch: false };
  }
  if (typeof state.ui !== 'object' || state.ui === null) state.ui = { minimap: true, muted: false, showGoals: false, showInventory: false, largeMap: false };
  if (state.ui.showGoals === undefined) state.ui.showGoals = false;
  if (state.ui.showInventory === undefined) state.ui.showInventory = false;
  if (state.ui.largeMap === undefined) state.ui.largeMap = false;
}

function nearestNode(state, kind) {
  let bestNode = null;
  let bestD = Infinity;
  for (const n of state.nodes) {
    if (!n || n.kind !== kind || n.alive === false) continue;
    const d = (n.x - state.player.x) ** 2 + (n.y - state.player.y) ** 2;
    if (d < bestD) {
      bestD = d;
      bestNode = n;
    }
  }
  return bestNode;
}

function hasStructure(state, kind, nearX, nearY, range) {
  for (const s of state.structures) {
    if (s && s.kind === kind) {
      if (nearX === undefined) return true;
      if (Math.hypot(s.x - nearX, s.y - nearY) < range) return true;
    }
  }
  return false;
}

function placeStructure(world, state, kind, x, y) {
  if (world && typeof world.stagePlace === 'function') {
    try {
      world.stagePlace(kind, x, y);
      return;
    } catch {
        }
  }
  state.structures.push({ kind, x, y, lit: kind === 'campfire' || kind === 'signal' });
  if (kind === 'signal') {
    state.signalBuilt = true;
    state.rescuePending = true;
  }
}

function give(world, state, patch) {
  if (world && typeof world.stageGive === 'function') {
    try {
      world.stageGive(patch);
      return;
    } catch {
        }
  }
  for (const key of Object.keys(patch)) {
    if (key in state.inventory) state.inventory[key] += patch[key];
  }
}

function setTime(world, state, seconds) {
  if (world && typeof world.stageSetTime === 'function') {
    try {
      world.stageSetTime(seconds);
      return;
    } catch {
        }
  }
  state.timeOfDay = Math.max(0, Math.min(seconds, DAY_LENGTH - 0.01));
  state.phase = state.timeOfDay < 100 ? 'day' : state.timeOfDay < 115 ? 'dusk' : state.timeOfDay < 165 ? 'night' : 'dawn';
  state.phaseT = 0;
}

function markGoal(state, id) {
  for (const g of state.goals) if (g && g.id === id) g.done = true;
}

function markStarter(state, id) {
  for (const s of state.starter) if (s && s.id === id) s.done = true;
}

function setMeters(state, meters) {
  Object.assign(state.meters, meters);
}

function stageExplored(state) {
  const cell = 120;
  const originX = ISLAND.cx - ISLAND.radius;
  const originY = ISLAND.cy - ISLAND.radius;
  const explored = new Set();
  const px = state.player.x;
  const py = state.player.y;
  // Tight fog (Batch E): staged shots show a 5x5 explored patch, not a
  // 13x13 flood — the map keeps its mystery.
  for (let gy = -2; gy <= 2; gy += 1) {
    for (let gx = -2; gx <= 2; gx += 1) {
      const wx = px + gx * cell;
      const wy = py + gy * cell;
      explored.add(`${Math.floor((wx - originX) / cell)},${Math.floor((wy - originY) / cell)}`);
    }
  }
  state.explored = explored;
  state.mapCell = cell;
}

export function stageShot(name, world) {
  const seed = 1;
  if (world && typeof world.reset === 'function') {
    try {
      world.reset();
    } catch {
        }
  }
  let state = world ? world.state : null;
  if (!state || typeof state !== 'object') {
    state = fallbackState(seed);
    if (world) world.state = state;
  }
  ensureArrays(state);
  if (state.nodes.length === 0 && state.stones.length === 0) {
    const grown = fallbackState(seed);
    state.nodes = grown.nodes;
    state.stones = grown.stones;
    state.goals = grown.goals;
    state.starter = grown.starter;
  }
  state.seed = seed;
  state.ui.minimap = true;
  state.ui.muted = false;
  state.ui.showGoals = false;
  state.ui.showInventory = false;
  state.ui.largeMap = false;
  // Wake spot: the west beach, where the keeper washes ashore — sand,
  // surf and the open sea in frame, zoomed out.
  state.player.x = ISLAND.cx - 1400;
  state.player.y = ISLAND.cy;
  state.shotZoom = 0.7;
  state.player.facing = 1;
  state.player.moving = false;
  state.player.sprinting = false;
  state.player.attackT = 0;
  state.player.gatherT = 0;
  state.player.invulnT = 0;

  let scene;
  if (name === 'day') scene = stageDay(world, state);
  else if (name === 'night') scene = stageNight(world, state);
  else if (name === 'end') scene = stageEnd(world, state);
  else if (name === 'fish') scene = stageFish(world, state);
  else if (name === 'blend') scene = stageBlend(world, state);
  else if (name === 'creatures') scene = stageCreatures(world, state);
  else scene = stageStart(world, state);
  // Zone label follows the staged spot — the real zone test, so the
  // beach stages as Meadow, not Deep Isle (radius alone would lie).
  state.zone = zoneAt(state.player.x, state.player.y);
  stageExplored(state);
  return scene;
}

function stageStart(world, state) {
  setTime(world, state, 170); // dawn light
  state.phaseT = 13; // dawn well under way: bright morning, not night-dark
  state.elapsed = 8;
  state.day = 1;
  setMeters(state, { health: 100, hunger: 85, stamina: 100, sanity: 90, ember: 80 });
  Object.assign(state.inventory, { wood: 10, stone: 6, berries: 4, fibre: 3, pelt: 0 });
  state.score = 60;
  const px = state.player.x;
  const py = state.player.y;
  state.wolves = [];
  state.structures = [];
  state.particles = [];
  state.floaters = [];
  state.banner = null;
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  // The cover at its most complete: campfire + bench, stocked pack,
  // a wolf at the treeline and a memory stone in frame.
  if (!hasStructure(state, 'campfire', px, py, 400)) placeStructure(world, state, 'campfire', px + 150, py + 40);
  if (!hasStructure(state, 'bench', px, py, 400)) placeStructure(world, state, 'bench', px, py + 130);
  state.wolves = [{
    id: 1, kind: 'wolf', x: px + 260, y: py - 180, hp: 60, maxHp: 60, mode: 'stare',
    stareT: 8, wave: false, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true,
    wanderX: px + 260, wanderY: py - 180, wanderT: 0,
  }];
  if (state.stones[0]) {
    state.stones[0].x = px - 220;
    state.stones[0].y = py + 140;
  }
  state.toasts = [{ text: 'Click a tree to gather wood', kind: 'info', t: 6 }];
  for (const g of state.goals) g.done = false;
  for (const q of state.starter) q.done = false;
  markGoal(state, 'wood5');
  markGoal(state, 'campfire');
  markGoal(state, 'bench');
  markStarter(state, 'wood3');
  markStarter(state, 'campfire');
  return { screen: SCREEN_PLAY, best: 60 };
}

function stageDay(world, state) {
  setTime(world, state, 40); // midday
  state.elapsed = 420;
  state.day = 1;
  setMeters(state, { health: 96, hunger: 78, stamina: 88, sanity: 92, ember: 74 });
  give(world, state, { wood: 12, stone: 8, berries: 6, fibre: 5, pelt: 0 });
  state.score = 120;
  state.wolves = [];
  state.particles = [];
  const px = state.player.x;
  const py = state.player.y;
  if (!hasStructure(state, 'campfire', px, py, 400)) placeStructure(world, state, 'campfire', px + 150, py + 40);
  if (!hasStructure(state, 'bench', px, py, 400)) placeStructure(world, state, 'bench', px, py + 130);
  // Batch C: the new buildings in frame — a watchtower behind the keeper,
  // a ripe farm and a reinforced trap beside the fire, a fence run below.
  placeStructure(world, state, 'watchtower', px - 140, py - 160);
  placeStructure(world, state, 'farm', px + 260, py + 130);
  const farm = state.structures.find((st) => st.kind === 'farm');
  if (farm) farm.berries = 3; // a ripe crop in frame
  placeStructure(world, state, 'rtrap', px + 220, py - 60);
  placeStructure(world, state, 'fence', px + 60, py + 220);
  placeStructure(world, state, 'fence', px + 130, py + 230);
  // Mid-chop at a shore-side tree: the nearest tree may sit inland, so pull
  // it to the keeper instead of dragging the keeper off the shore.
  const tree = nearestNode(state, 'tree');
  if (tree) {
    if (Math.hypot(tree.x - ISLAND.cx, tree.y - ISLAND.cy) < 650) {
      tree.x = px + 90;
      tree.y = py - 60;
    }
    state.player.x = tree.x - 80;
    state.player.y = tree.y + 55;
    state.player.facing = tree.x > state.player.x ? 1 : -1;
    state.player.attackT = 0.2;
    state.player.gatherT = 0.2;
    state.player.chopAnim = 0.5; // the renderer reads chopAnim first, not attackT
  }
  // A few other trees already gathered, to show progress.
  let cleared = 0;
  for (const n of state.nodes) {
    if (cleared >= 3) break;
    if (n && n !== tree && n.kind === 'tree' && n.alive !== false) {
      const d = Math.hypot(n.x - px, n.y - py);
      if (d > 120 && d < 420) {
        n.alive = false;
        n.regrowT = 30;
        cleared += 1;
      }
    }
  }
  state.floaters = [{ x: px - 120, y: py - 60, text: '+10', t: 0.8 }];
  state.banner = { text: 'Goal complete: workbench built', t: 3.5 };
  state.toasts = [{ text: 'Ember Hatchet: 6 wood + 4 stone at the bench', kind: 'info', t: 6 }];
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  markGoal(state, 'wood5');
  markGoal(state, 'campfire');
  markGoal(state, 'bench');
  markStarter(state, 'wood3');
  markStarter(state, 'campfire');
  state.stonesRead = 1;
  if (state.stones[0]) state.stones[0].read = true;
  state.eventsSeen = 1;
  state.nightsSurvived = 0;
  state.friends = 0;
  state.woodGathered = 9;
  return { screen: SCREEN_PLAY, best: 120 };
}

function stageNight(world, state) {
  setTime(world, state, 140); // deep night
  state.elapsed = 1560;
  state.day = 2;
  setMeters(state, { health: 82, hunger: 60, stamina: 70, sanity: 55, ember: 62 });
  give(world, state, { wood: 9, stone: 6, berries: 4, fibre: 7, pelt: 1 });
  state.score = 260;
  state.particles = [];
  state.floaters = [];
  const px = state.player.x;
  const py = state.player.y;
  if (!hasStructure(state, 'campfire', px, py, 400)) placeStructure(world, state, 'campfire', px + 230, py + 60);
  if (!hasStructure(state, 'bench', px, py, 500)) placeStructure(world, state, 'bench', px - 140, py - 80);
  state.wolves = [];
  if (world && typeof world.stageSpawnWave === 'function') {
    try {
      world.stageSpawnWave(2, true);
    } catch {
        }
  }
  if (state.wolves.length === 0) {
    const wave = [
      { id: 1, kind: 'wolf', x: px - 420, y: py - 260, hp: 60, maxHp: 60, mode: 'stare', stareT: 8, wave: true, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px - 420, wanderY: py - 260, wanderT: 0 },
      { id: 2, kind: 'wolf', x: px + 460, y: py - 300, hp: 60, maxHp: 60, mode: 'stare', stareT: 8, wave: true, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px + 460, wanderY: py - 300, wanderT: 0 },
      { id: 3, kind: 'wolf', x: px + 300, y: py + 180, hp: 48, maxHp: 60, mode: 'chase', stareT: 0, wave: true, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px + 300, wanderY: py + 180, wanderT: 0 },
      { id: 4, kind: 'alpha', x: px - 380, y: py + 320, hp: 220, maxHp: 220, mode: 'chase', stareT: 0, wave: true, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px - 380, wanderY: py + 320, wanderT: 0 },
    ];
    state.wolves = wave;
    state.banner = { text: 'Night 2 — 5 wolves', t: 4 };
  }
  // Pull the wave in to the light pool's edge so the shot shows them staring
  // (the live spawn radius is 500–700, invisible in the dark). Screen-space
  // ring around the keeper, converted back to world coords (iso inverse);
  // ring radii are screen px, so they are unzoomed by the shot zoom.
  const z = state.shotZoom || 1;
  const ring = [
    { a: -2.6, r: 150 / z }, { a: -1.9, r: 170 / z }, { a: -0.6, r: 150 / z }, { a: 0.4, r: 185 / z }, { a: 1.3, r: 165 / z },
  ];
  let wi = 0;
  for (const w of state.wolves) {
    if (!w || w.tamed) continue;
    const slot = ring[wi % ring.length];
    wi += 1;
    const rr = w.kind === 'alpha' ? 190 / z : slot.r;
    const sx = rr * Math.cos(slot.a);
    const sy = rr * Math.sin(slot.a);
    w.x = px + (sx + 2 * sy) / 2;
    w.y = py + (2 * sy - sx) / 2;
    w.mode = 'stare';
    w.stareT = 8;
    w.wanderX = w.x;
    w.wanderY = w.y;
  }
  state.banner = { text: 'Night 2 — 5 wolves', t: 4 };
  // A tamed wolf friend at the keeper's side.
  state.wolves.push({
    id: 900, kind: 'wolf', x: px + 66, y: py + 64, hp: 60, maxHp: 60, mode: 'tamed',
    stareT: 0, wave: false, tamed: true, biteT: 0, attackT: 0, fleeT: 0, aggro: false,
    wanderX: px + 66, wanderY: py + 64, wanderT: 0,
  });
  // Batch 5: the Hollow Warden looms at the edge of the light, mid-fight —
  // its broken sword raised, chest flame burning, boss bar up.
  state.wolves.push({
    id: 901, kind: 'warden', x: px + 120, y: py - 150, hp: 840, maxHp: 1200,
    mode: 'chase', stareT: 0, wave: false, tamed: false, biteT: 0, attackT: 0,
    fleeT: 0, aggro: true, wanderX: px + 120, wanderY: py - 150, wanderT: 0,
    enraged: false, summonStage: 1, summonT: 0, sweepT: 0, sweepTelegraph: 0,
    sweepDirX: -0.7, sweepDirY: 0.7, firelineT: 6, firelineTelegraph: 0,
    fireDirX: -0.7, fireDirY: 0.7, fireLockX: px, fireLockY: py,
    homeX: px + 120, homeY: py - 150,
  });
  state.wardenSpawned = true;
  state.wardenActive = true;
  // Endgame gear on display: the Warden's Blade in hand, the Warden's
  // Plate worn, a Heart in the pack.
  state.tools.blade = true;
  state.tools.wardplate = true;
  state.weapon = 'blade';
  state.armour = 'wardplate';
  state.maxHp = 125;
  state.wardplateBonus = true;
  give(world, state, { heart: 1, wisp: 3 });
  let read = 0;
  for (const st of state.stones) {
    if (read >= 2) break;
    if (st) {
      st.read = true;
      read += 1;
    }
  }
  state.stonesRead = 2;
  markGoal(state, 'wood5');
  markGoal(state, 'campfire');
  markGoal(state, 'bench');
  markGoal(state, 'tool');
  markGoal(state, 'feed');
  markStarter(state, 'wood3');
  markStarter(state, 'campfire');
  state.toasts = [{ text: 'A wolf friend fights beside you', kind: 'info', t: 5 }];
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  state.nightsSurvived = 1;
  state.friends = 1;
  state.eventsSeen = 2;
  state.woodGathered = 24;
  return { screen: SCREEN_PLAY, best: 200 };
}

function stageFish(world, state) {
  setTime(world, state, 60); // late afternoon on the beach
  state.elapsed = 900;
  state.day = 2;
  setMeters(state, { health: 92, hunger: 62, stamina: 80, sanity: 88, ember: 66 });
  give(world, state, { wood: 6, stone: 4, berries: 3, fibre: 2, fish: 1 });
  state.score = 210;
  state.wolves = [];
  state.particles = [];
  state.floaters = [];
  const px = state.player.x;
  const py = state.player.y;
  if (!hasStructure(state, 'campfire', px, py, 400)) placeStructure(world, state, 'campfire', px + 130, py + 90);
  // Rod in hand, line out past the shore, a bite on — bobber dipping.
  state.tools.rod = true;
  const dCentre = Math.hypot(px - ISLAND.cx, py - ISLAND.cy) || 1;
  const dirX = (px - ISLAND.cx) / dCentre;
  const dirY = (py - ISLAND.cy) / dCentre;
  state.fishing = {
    x: ISLAND.cx + dirX * (ISLAND.radius + 50),
    y: ISLAND.cy + dirY * (ISLAND.radius + 50),
    state: 'bite',
    t: 3,
    biteT: 0.8,
  };
  state.toasts = [{ text: 'A bite! Reel in NOW! (O)', kind: 'warn', t: 5 }];
  state.banner = null;
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  markGoal(state, 'wood5');
  markGoal(state, 'campfire');
  state.stonesRead = 1;
  if (state.stones[0]) state.stones[0].read = true;
  state.eventsSeen = 2;
  state.nightsSurvived = 1;
  state.friends = 0;
  state.woodGathered = 18;
  return { screen: SCREEN_PLAY, best: 180 };
}

function stageBlend(world, state) {
  // Verification-only (Batch T): stand on the northern rings, midway
  // between the Meadow->Wildwood ring (r 740) and the Wildwood->Deep
  // ring (r 1350), so both transition bands are in frame at once.
  setTime(world, state, 40); // midday, flat light for the colours
  state.elapsed = 600;
  state.day = 1;
  setMeters(state, { health: 100, hunger: 80, stamina: 90, sanity: 95, ember: 70 });
  state.score = 150;
  state.wolves = [];
  state.particles = [];
  state.floaters = [];
  state.player.x = ISLAND.cx;
  state.player.y = ISLAND.cy - 1040;
  state.player.facing = 1;
  state.toasts = [];
  state.banner = null;
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  state.stonesRead = 2;
  if (state.stones[0]) state.stones[0].read = true;
  if (state.stones[1]) state.stones[1].read = true;
  state.eventsSeen = 2;
  state.nightsSurvived = 1;
  state.friends = 0;
  state.woodGathered = 20;
  return { screen: SCREEN_PLAY, best: 180 };
}

function stageCreatures(world, state) {
  // Verification-only (Batch M): the keeper in a meadow clearing with
  // one of each headline creature in a tight row, at full zoom, so the
  // redrawn models read clearly: a chasing wolf (open jaw), a boar in
  // windup (head lowered), the Grey Alpha, and an enraged Warden.
  setTime(world, state, 40); // midday, flat light for the models
  state.elapsed = 420;
  state.day = 1;
  setMeters(state, { health: 100, hunger: 80, stamina: 90, sanity: 95, ember: 70 });
  state.score = 150;
  state.particles = [];
  state.floaters = [];
  state.structures = [];
  state.toasts = [];
  state.banner = null;
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  state.stonesRead = 2;
  state.eventsSeen = 2;
  state.nightsSurvived = 1;
  state.friends = 0;
  state.woodGathered = 20;
  // Staged on the west beach (the known-good framing spot): the player
  // stays at the spawn the cover shots use, creatures in a row around them.
  const px = ISLAND.cx - 1400;
  const py = ISLAND.cy;
  state.player.x = px;
  state.player.y = py;
  state.player.facing = 1;
  // Idle, not walking: the live loop runs while the shot is captured, so
  // moving=true would walk the keeper (and the camera) out of frame.
  state.player.moving = false;
  state.wolves = [
    { id: 1, kind: 'wolf', x: px + 200, y: py - 60, hp: 60, maxHp: 60, mode: 'chase', state: 'chase', facing: Math.PI, hitFlash: 0, stareT: 0, wave: false, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px + 200, wanderY: py - 60, wanderT: 0 },
    { id: 2, kind: 'boar', x: px - 220, y: py - 40, hp: 80, maxHp: 80, mode: 'windup', state: 'windup', facing: 0, hitFlash: 0, stareT: 0, wave: false, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px - 220, wanderY: py - 40, wanderT: 0 },
    { id: 3, kind: 'alpha', x: px + 380, y: py + 40, hp: 300, maxHp: 300, mode: 'stare', state: 'stare', facing: Math.PI, hitFlash: 0, stareT: 8, wave: false, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px + 380, wanderY: py + 40, wanderT: 0 },
    { id: 4, kind: 'warden', x: px - 400, y: py + 60, hp: 1200, maxHp: 1200, mode: 'chase', state: 'chase', facing: 0, hitFlash: 0, stareT: 0, wave: false, tamed: false, biteT: 0, attackT: 0, fleeT: 0, aggro: true, wanderX: px - 400, wanderY: py + 60, wanderT: 0, enraged: true },
  ];
  return { screen: SCREEN_PLAY, best: 180 };
}

function stageEnd(world, state) {
  setTime(world, state, 170); // dawn of the rescue
  state.phaseT = 13; // dawn well under way: bright morning
  state.elapsed = 2640;
  state.day = 3;
  setMeters(state, { health: 88, hunger: 70, stamina: 80, sanity: 84, ember: 70 });
  give(world, state, { wood: 4, stone: 2, berries: 3, fibre: 2, pelt: 1 });
  state.score = 480;
  state.wolves = [];
  state.particles = [];
  state.floaters = [];
  const px = state.player.x;
  const py = state.player.y;
  if (!hasStructure(state, 'signal', px, py, 600)) placeStructure(world, state, 'signal', px + 170, py - 60);
  if (!hasStructure(state, 'campfire', px, py, 600)) placeStructure(world, state, 'campfire', px + 110, py + 60);
  let read = 0;
  for (const st of state.stones) {
    if (read >= 4) break;
    if (st) {
      st.read = true;
      read += 1;
    }
  }
  state.stonesRead = 4;
  for (const g of state.goals) g.done = true;
  for (const q of state.starter) q.done = true;
  state.banner = null;
  state.toasts = [];
  state.dawnSummary = null;
  state.outcome = 'won';
  state.outcomeReason = 'rescued';
  state.newBest = true;
  state.runStory = 'Survived 2 nights, befriended 2 wolves, read 4 stones — and lit the way home.';
  state.nightsSurvived = 2;
  state.friends = 2;
  state.eventsSeen = 3;
  state.woodGathered = 41;
  state.signalUnlocked = true;
  state.signalBuilt = true;
  state.rescuePending = true;
  state.ship = { x: 0, y: 0, progress: 0.85 };
  return { screen: SCREEN_WIN, best: 320 };
}
