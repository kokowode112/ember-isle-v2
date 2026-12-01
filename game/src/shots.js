// Ember Isle v2 — screenshot staging for ?shot=start|day|night|end&seed=1.
// Jumps a fresh world into a staged state (deterministic for a fixed seed)
// and returns the screen to draw over it. Staging uses the world's own
// staging helpers when they exist (stageSetTime / stageGive / stagePlace /
// stageSpawnWave) and direct state mutation otherwise; it never calls
// world.step, so a staged frame is exactly the state a real game would show.
// If the world has no state yet, a fallback island is built from the seed.
//
//   start — dawn, keeper by a tree / rock / bush / memory stone, HUD and
//           starter quest visible. (Cover.)
//   day   — midday, campfire + bench built, stocked inventory, mid-chop.
//   night — night, Ember light pool, wolves at the treeline, Grey Alpha,
//           campfire ring, a tamed wolf at the keeper's side.
//   end   — victory at dawn: rescue ship, run summary, NEW BEST.
import { SCREEN_PLAY, SCREEN_WIN } from './render.js';

const ISLAND = { cx: 1200, cy: 1200, radius: 1150, meadowR: 520, wildwoodR: 950 };
const DAY_LENGTH = 180;

const GOALS = [
  { id: 'wood5', label: 'Gather 5 wood' },
  { id: 'campfire', label: 'Build a campfire' },
  { id: 'bench', label: "Build a Keeper's Bench" },
  { id: 'tool', label: 'Craft an Ember tool' },
  { id: 'feed', label: 'Feed the Ember' },
  { id: 'stone', label: 'Read a memory stone' },
  { id: 'signal', label: 'Build the signal fire' },
  { id: 'alpha', label: 'Drive off the Grey Alpha' },
];
const STARTER_QUEST = [
  { id: 'wood3', label: 'Gather 3 wood' },
  { id: 'campfire', label: 'Build a campfire' },
  { id: 'night1', label: 'Survive the first night' },
];
const STONE_TEXTS = [
  'I lit this lantern the night the ship left me. It has never gone out since.',
  'The wolves are hungry, not cruel. Offer berries, and they will remember you.',
  'Three lights in a row, and the ships will see you. Build the fire tall.',
  'The Grey Alpha guards the deep wood. Its pelt keeps the cold — and the dark — away.',
  'If you read this, you are the keeper now. Keep the Ember alive, and it will keep you.',
];

/** Tiny seeded RNG (mulberry32), local so shots never depend on random.js. */
function mulberry32(seed) {
  let a = seed | 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A world-shaped state, used only when the world has no state of its own. */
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
  scatter('tree', 26, 180, 1080);
  scatter('rock', 16, 180, 1080);
  scatter('bush', 14, 180, 1080);
  const stones = [{ index: 0, x: ISLAND.cx + 150, y: ISLAND.cy + 30, text: STONE_TEXTS[0], read: false }];
  const stoneRadii = [380, 560, 760, 940];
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
    inventory: { wood: 0, stone: 0, berries: 0, fibre: 0, pelt: 0 },
    tools: { hatchet: false, cloak: false, torch: false },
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
    ui: { minimap: true, muted: false },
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
  if (typeof state.ui !== 'object' || state.ui === null) state.ui = { minimap: true, muted: false };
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
      // Fall through to direct placement.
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
      // Fall through to direct mutation.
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
      // Fall through to direct mutation.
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

/** Fog of war for the staged shot: cells around the keeper are explored. */
function stageExplored(state) {
  const cell = 120;
  const originX = ISLAND.cx - ISLAND.radius;
  const originY = ISLAND.cy - ISLAND.radius;
  const explored = new Set();
  const px = state.player.x;
  const py = state.player.y;
  for (let gy = -6; gy <= 6; gy += 1) {
    for (let gx = -6; gx <= 6; gx += 1) {
      const wx = px + gx * cell;
      const wy = py + gy * cell;
      explored.add(`${Math.floor((wx - originX) / cell)},${Math.floor((wy - originY) / cell)}`);
    }
  }
  state.explored = explored;
  state.mapCell = cell;
}

/**
 * Set `world` to the named scene (start, day, night or end; any other name
 * is start) and return the screen to draw over it and the best score to show.
 */
export function stageShot(name, world) {
  const seed = 1;
  if (world && typeof world.reset === 'function') {
    try {
      world.reset();
    } catch {
      // A world whose reset needs more than a fresh call still stages below.
    }
  }
  let state = world ? world.state : null;
  if (!state || typeof state !== 'object') {
    state = fallbackState(seed);
    if (world) world.state = state;
  }
  ensureArrays(state);
  // No island at all (a minimal world): grow the fallback one.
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
  // Deterministic wake spot: the island centre, next to the first tree.
  state.player.x = ISLAND.cx;
  state.player.y = ISLAND.cy;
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
  else scene = stageStart(world, state);
  stageExplored(state);
  return scene;
}

function stageStart(world, state) {
  setTime(world, state, 170); // dawn light
  state.phaseT = 13; // dawn well under way: bright morning, not night-dark
  state.elapsed = 8;
  state.day = 1;
  setMeters(state, { health: 100, hunger: 85, stamina: 100, sanity: 90, ember: 80 });
  Object.assign(state.inventory, { wood: 0, stone: 0, berries: 0, fibre: 0, pelt: 0 });
  state.score = 0;
  state.wolves = [];
  state.structures = [];
  state.particles = [];
  state.floaters = [];
  state.banner = null;
  state.dawnSummary = null;
  state.outcome = null;
  state.outcomeReason = '';
  state.newBest = false;
  state.toasts = [{ text: 'Click a tree to gather wood', kind: 'info', t: 6 }];
  for (const g of state.goals) g.done = false;
  for (const q of state.starter) q.done = false;
  return { screen: SCREEN_PLAY, best: 0 };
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
  if (!hasStructure(state, 'bench', px, py, 400)) placeStructure(world, state, 'bench', px + 90, py - 90);
  // A few trees already gathered, to show progress.
  let cleared = 0;
  for (const n of state.nodes) {
    if (cleared >= 3) break;
    if (n && n.kind === 'tree' && n.alive !== false) {
      const d = Math.hypot(n.x - px, n.y - py);
      if (d > 120 && d < 420) {
        n.alive = false;
        n.regrowT = 30;
        cleared += 1;
      }
    }
  }
  // Mid-chop at the nearest tree (attack frame).
  const tree = nearestNode(state, 'tree');
  if (tree) {
    state.player.x = tree.x - 80;
    state.player.y = tree.y + 55;
    state.player.facing = tree.x > state.player.x ? 1 : -1;
    state.player.attackT = 0.2;
    state.player.gatherT = 0.2;
  }
  state.floaters = [{ x: px, y: py - 20, text: '+10', t: 0.8 }];
  state.banner = { text: 'Goal complete: workbench built', t: 3.5 };
  state.toasts = [{ text: 'Ember Hatchet: 4 wood + 2 stone at the bench', kind: 'info', t: 6 }];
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
  if (!hasStructure(state, 'campfire', px, py, 400)) placeStructure(world, state, 'campfire', px + 130, py + 30);
  if (!hasStructure(state, 'bench', px, py, 500)) placeStructure(world, state, 'bench', px - 140, py - 80);
  // The real night-2 wave: 4 wolves + the Grey Alpha, staring at the treeline.
  state.wolves = [];
  if (world && typeof world.stageSpawnWave === 'function') {
    try {
      world.stageSpawnWave(2, true);
    } catch {
      // Fall through to a hand-placed wave below.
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
  // ring around the keeper, converted back to world coords (iso inverse).
  const ring = [
    { a: -2.6, r: 150 }, { a: -1.9, r: 170 }, { a: -0.6, r: 150 }, { a: 0.4, r: 185 }, { a: 1.3, r: 165 },
  ];
  let wi = 0;
  for (const w of state.wolves) {
    if (!w || w.tamed) continue;
    const slot = ring[wi % ring.length];
    wi += 1;
    const rr = w.kind === 'alpha' ? 190 : slot.r;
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
  // A tamed wolf friend at the keeper's side (gold collar).
  state.wolves.push({
    id: 900, kind: 'wolf', x: px + 46, y: py + 44, hp: 60, maxHp: 60, mode: 'tamed',
    stareT: 0, wave: false, tamed: true, biteT: 0, attackT: 0, fleeT: 0, aggro: false,
    wanderX: px + 46, wanderY: py + 44, wanderT: 0,
  });
  // Two memory stones already read.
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
