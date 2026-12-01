// Ember Isle v2 — the simulation: island, keeper, meters, gather / build / craft,
// wolves and the Grey Alpha, memory stones, island events, zones, goals, win / lose.
// No drawing, no browser, no Date.now, no Math.random: every random draw comes from
// the seeded RNG created in createWorld(seed), so the same seed + the same inputs
// always give the same run. step() advances one fixed step and returns what happened
// as bit flags, so the caller can react (sound, announcements) without the world
// knowing about screens or audio.
//
// ---------------------------------------------------------------------------
// STATE SHAPE — the contract render.js / shots.js / index.html build against.
// (world.state; do not rename fields — the render agent builds against these.)
// Fields marked RENDER are the exact names/units render.js reads (see its
// STATE CONTRACT header); the rest are the simulation's own bookkeeping.
//
// state.seed            number, the run's seed
// state.elapsed         seconds since the run started (play time only)
// state.time            RENDER alias of elapsed (drives flicker phases)
// state.day             current day number, 1-based
// state.timeSeconds     seconds within the current day, 0..DAY_LENGTH
// state.timeOfDay       RENDER 0..1 fraction of the day: 0 dawn, 0.25 noon,
//                       0.5 dusk, 0.75 midnight (= timeSeconds / DAY_LENGTH)
// state.phase           'day' | 'dusk' | 'night' | 'dawn'
// state.phaseT          seconds spent in the current phase
// state.isNight         RENDER true while phase is 'night'
// state.night           RENDER alias of isNight
// state.nightsSurvived  nights survived so far
// state.island          RENDER { cx, cy, radius, meadowR, wildwoodR }
// state.player          { x, y, facing (RENDER radians, ground plane: 0 east,
//                         PI west), moving, sprinting, chopAnim 0..1,
//                         hitFlash 0..1, invulnerable (seconds left),
//                         attackT, gatherT, invulnT, dead }
// state.meters          { health, hunger, stamina, sanity, ember } — all 0..100
// state.inventory       { wood, stone, berries, fibre, pelt }
//                       (render.js also accepts state.inv — same object shape)
// state.tools           { hatchet, cloak, torch }
// state.nodes           [{ kind: 'tree'|'rock'|'bush'|'stone', x, y, alive,
//                         active (RENDER false hides a gathered node),
//                         regrowT, variant, read (stones), text (stones),
//                         index (stones) }] — stones live here AND in
//                         state.stones (same objects) so the renderer draws them
// state.stones          [{ index, x, y, text, read }] — 5 memory stones
// state.structures     [{ kind: 'campfire'|'shelter'|'bench'|'signal'|'trap',
//                         x, y, lit }]
// state.wolves          [{ id, kind: 'wolf'|'alpha', alpha (RENDER bool),
//                         x, y, hp, maxHp, mode, state (RENDER mirror of mode;
//                         'tamed' maps to 'chase'), facing (RENDER radians),
//                         hitFlash, stareT, wave, tamed, biteT, attackT, fleeT,
//                         aggro, wanderX, wanderY, wanderT }]
//                         mode: 'stare' | 'chase' | 'wander' | 'flee' | 'tamed'
// state.particles       [] (reserved for render-side effects)
// state.goals           [{ id, label, done }] — 8 goals, +10 score each
// state.quest           RENDER alias of state.starter (same array)
// state.starter         [{ id, label, done }] — 3-step starter quest
// state.score           number
// state.streak          consecutive gathers (within 10 s of each other)
// state.woodGathered    total wood gathered this run
// state.friends         wolves befriended this run
// state.stonesRead      memory stones read (0..5)
// state.signalUnlocked  true once 3 stones are read
// state.signalBuilt     true once the signal fire stands
// state.finalWave       true while the rescue wave is active
// state.rescuePending   true once the signal fire is built (win at dawn)
// state.eventsSeen      island events fired this run
// state.lastStandUsed   true once the one second chance has been spent
// state.outcome         null | 'won' | 'lost'
// state.outcomeReason   'rescued' | 'slain' | 'starved' | '' (while playing)
// state.won / state.dead  RENDER bools mirroring the outcome
// state.runStory        one-line story of the run, for the end screen
// state.summary         RENDER { nights, friends, stones, events, goalsDone }
// state.ship            RENDER { x, y, progress 0..1 } (rescue ship, victory)
// state.banner          RENDER { text, sub, t (elapsed), dur } — centre announcement
// state.dawnSummary     RENDER { title, lines: [..] } (+ night/friends/
//                       stonesRead/score/nextGoal for the simulation)
// state.toasts          RENDER [{ text, kind, t (elapsed), dur }] — newest first
// state.floaters        RENDER [{ x, y, text, life, maxLife }] — floating +score
// state.zone            RENDER 'meadow' | 'wildwood' | 'deep' (keeper's zone)
// state.deepWarning     true while in the Deep Isle without an Ember Torch
// state.sanityFray      true while sanity < 20 (purple vignette)
// state.whisper         RENDER alias of sanityFray
// state.lightRadius     Ember light radius in world units, for the renderer
// state.shake           RENDER screen-shake magnitude in px (decays in step)
// state.explored        RENDER Set of "gx,gy" minimap cells visited
// state.mapCell         RENDER minimap cell size in world units (120)
// state.showMinimap     RENDER false hides the minimap (mirrors ui.minimap)
// state.muted           RENDER true shows the mute note (mirrors ui.muted)
// state.newBest         true when this run beat the saved best (set by main.js)
// state.ui              { minimap: true, muted: false } — toggles owned by main.js
//
// WORLD API — createWorld(seed) returns:
//   { state, reset, step, clickAt, tryGatherAt, tryAttackAt, tryInteract, tryBuild,
//     tryCraft, eatBerry, cookMeal, feedEmber, befriendWolf,
//     zoneAt, spawnWolf, placeStructure,
//     stageGive, stageSetTime, stageSpawnWave, stagePlace }
//   step(dt, move, harmless): move = { x, y, sprint } (x/y already normalised).
//   All action methods return a short result string ('built', 'need-wood', ...)
//   so the caller can toast / play sound without reading the world first.
// ---------------------------------------------------------------------------
import {
  BUILD, COSTS, DAY_LENGTH, EVENTS, GATHER, GOALS, ISLAND, METERS, PHASE_DAY_END,
  PHASE_DUSK_END, PHASE_NIGHT_END, PLAYER, STARTER_QUEST, STONE_TEXTS, WOLF, ZONES,
} from './config.js';
import { createRandom } from './random.js';

export const EVENT_HIT = 1; // the keeper took damage
export const EVENT_GOAL = 2; // a goal (or the starter quest) was completed
export const EVENT_OVER = 4; // the run ended (won or lost — see state.outcome)
export const EVENT_EVENT = 8; // an island event fired
export const EVENT_DAWN = 16; // dawn broke: summary is in state.dawnSummary
export const EVENT_WIN = 32; // rescued at dawn

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function dist(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Zone key for a ground position: 'meadow' | 'wildwood' | 'deep'. */
export function zoneAt(x, y) {
  const r = dist(x, y, ISLAND.centre, ISLAND.centre);
  if (r < ZONES.meadow) return 'meadow';
  if (r < ZONES.wildwood) return 'wildwood';
  return 'deep';
}

function phaseOf(t) {
  if (t < PHASE_DAY_END) return 'day';
  if (t < PHASE_DUSK_END) return 'dusk';
  if (t < PHASE_NIGHT_END) return 'night';
  return 'dawn';
}

export function createWorld(seed) {
  let rng = createRandom(seed);
  let nextWolfId = 1;

  const state = {};

  // -- island generation (seeded; identical for identical seeds) ----------------
  function scatterNodes(kind, count, minR, maxR) {
    const placed = [];
    let guard = 0;
    while (placed.length < count && guard < count * 40) {
      guard += 1;
      const angle = rng() * Math.PI * 2;
      const radius = minR + rng() * (maxR - minR);
      const x = ISLAND.centre + Math.cos(angle) * radius;
      const y = ISLAND.centre + Math.sin(angle) * radius;
      let clear = true;
      for (const other of state.nodes) {
        if (dist(x, y, other.x, other.y) < 90) { clear = false; break; }
      }
      if (clear) placed.push({ kind, x, y, alive: true, active: true, regrowT: 0, variant: Math.floor(rng() * 3) });
    }
    return placed;
  }

  function buildState() {
    rng = createRandom(seed);
    nextWolfId = 1;
    const nodes = [];
    // The first-60-seconds hook: the keeper wakes next to a tree, a rock, a
    // bush and a memory stone, so the first chop is seconds away.
    nodes.push({ kind: 'tree', x: ISLAND.centre + 95, y: ISLAND.centre - 40, alive: true, active: true, regrowT: 0, variant: 0 });
    nodes.push({ kind: 'rock', x: ISLAND.centre - 90, y: ISLAND.centre + 55, alive: true, active: true, regrowT: 0, variant: 1 });
    nodes.push({ kind: 'bush', x: ISLAND.centre + 70, y: ISLAND.centre + 95, alive: true, active: true, regrowT: 0, variant: 2 });
    // Memory stones live in state.nodes too (same objects as state.stones) so
    // the renderer draws them and marks them on the minimap.
    const stones = [{
      kind: 'stone', index: 0, x: ISLAND.centre + 150, y: ISLAND.centre + 30,
      text: STONE_TEXTS[0], read: false, alive: true, active: true, regrowT: 0, variant: 0,
    }];
    const stoneRadii = [380, 560, 760, 940];
    for (let i = 0; i < stoneRadii.length; i += 1) {
      const angle = rng() * Math.PI * 2;
      stones.push({
        kind: 'stone', index: i + 1,
        x: ISLAND.centre + Math.cos(angle) * stoneRadii[i],
        y: ISLAND.centre + Math.sin(angle) * stoneRadii[i],
        text: STONE_TEXTS[i + 1], read: false, alive: true, active: true, regrowT: 0, variant: (i + 1) % 3,
      });
    }
    nodes.push(...stones);
    state.nodes = nodes;
    state.nodes.push(...scatterNodes('tree', 26, 180, 1080));
    state.nodes.push(...scatterNodes('rock', 16, 180, 1080));
    state.nodes.push(...scatterNodes('bush', 14, 180, 1080));

    const starter = STARTER_QUEST.map((s) => ({ id: s.id, label: s.label, done: false }));
    return {
      seed,
      elapsed: 0,
      time: 0,
      day: 1,
      timeSeconds: 0,
      timeOfDay: 0,
      phase: 'day',
      phaseT: 0,
      isNight: false,
      night: false,
      nightsSurvived: 0,
      island: { cx: ISLAND.centre, cy: ISLAND.centre, radius: ISLAND.edge, meadowR: ZONES.meadow, wildwoodR: ZONES.wildwood },
      player: { x: ISLAND.centre, y: ISLAND.centre, facing: 0, moving: false, sprinting: false, chopAnim: 0, hitFlash: 0, invulnerable: 0, attackT: 0, gatherT: 0, invulnT: 0, dead: false },
      meters: { health: 100, hunger: 100, stamina: 100, sanity: 100, ember: 100 },
      inventory: { wood: 0, stone: 0, berries: 0, fibre: 0, pelt: 0 },
      tools: { hatchet: false, cloak: false, torch: false },
      nodes,
      stones,
      structures: [],
      wolves: [],
      particles: [],
      goals: GOALS.map((g) => ({ id: g.id, label: g.label, done: false })),
      quest: starter,
      starter,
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
      nextEventAt: EVENTS.firstMin + rng() * (EVENTS.firstMax - EVENTS.firstMin),
      lastStandUsed: false,
      outcome: null,
      outcomeReason: '',
      won: false,
      dead: false,
      runStory: '',
      summary: { nights: 0, friends: 0, stones: 0, events: 0, goalsDone: 0 },
      ship: { x: 640, y: 470, progress: 0 },
      banner: null,
      dawnSummary: null,
      toasts: [],
      floaters: [],
      zone: 'meadow',
      deepWarning: false,
      sanityFray: false,
      whisper: false,
      lightRadius: 240,
      shake: 0,
      explored: new Set(),
      mapCell: 120,
      showMinimap: true,
      muted: false,
      newBest: false,
      ui: { minimap: true, muted: false },
    };
  }

  function reset() {
    const fresh = buildState();
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, fresh);
  }

  // -- small helpers ------------------------------------------------------------
  function pushToast(text, kind) {
    // t counts UP from 0; render.js fades the toast out as t approaches dur.
    state.toasts.unshift({ text, kind: kind || 'info', t: 0, dur: 5 });
    if (state.toasts.length > 5) state.toasts.length = 5;
  }

  function pushFloater(x, y, text) {
    // life counts DOWN from maxLife; render.js fades and lifts with the ratio.
    state.floaters.push({ x, y, text, life: 1, maxLife: 1 });
    if (state.floaters.length > 12) state.floaters.shift();
  }

  function addScore(amount, x, y) {
    state.score += amount;
    if (x !== undefined) pushFloater(x, y, `+${amount}`);
  }

  function completeGoal(id) {
    const goal = state.goals.find((g) => g.id === id);
    if (!goal || goal.done) return 0;
    goal.done = true;
    addScore(10, state.player.x, state.player.y - 30);
    pushToast(`Goal — ${goal.label}  +10`, 'goal');
    return EVENT_GOAL;
  }

  function completeStarter(id) {
    const stepItem = state.starter.find((s) => s.id === id);
    if (!stepItem || stepItem.done) return 0;
    stepItem.done = true;
    addScore(10, state.player.x, state.player.y - 30);
    pushToast(`Quest — ${stepItem.label}  +10`, 'goal');
    return EVENT_GOAL;
  }

  function canAfford(cost) {
    for (const key of Object.keys(cost)) {
      if ((state.inventory[key] || 0) < cost[key]) return false;
    }
    return true;
  }

  function pay(cost) {
    for (const key of Object.keys(cost)) state.inventory[key] -= cost[key];
  }

  function nearestLitFire(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const s of state.structures) {
      if (!s.lit || (s.kind !== 'campfire' && s.kind !== 'signal')) continue;
      const d = dist(x, y, s.x, s.y);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best === null ? null : { fire: best, d: bestD };
  }

  function nearStructure(kind, range) {
    for (const s of state.structures) {
      if (s.kind === kind && dist(state.player.x, state.player.y, s.x, s.y) <= range) return s;
    }
    return null;
  }

  function nearestWolf(x, y, maxD, tamedOnly) {
    let best = null;
    let bestD = maxD;
    for (const w of state.wolves) {
      if (tamedOnly === true && !w.tamed) continue;
      if (tamedOnly === false && w.tamed) continue;
      const d = dist(x, y, w.x, w.y);
      if (d < bestD) { bestD = d; best = w; }
    }
    return best;
  }

  // -- damage / death -----------------------------------------------------------
  function buildRunStory() {
    const nights = state.nightsSurvived;
    const friends = state.friends;
    return `Survived ${nights} ${nights === 1 ? 'night' : 'nights'}, befriended ${friends} ${friends === 1 ? 'wolf' : 'wolves'}, read ${state.stonesRead} of 5 memories. Score ${state.score}.`;
  }

  function lose(reason) {
    state.outcome = 'lost';
    state.outcomeReason = reason;
    state.won = false;
    state.dead = true;
    state.player.dead = true;
    state.runStory = buildRunStory();
    return EVENT_OVER;
  }

  /** Returns EVENT_OVER when the run ends, EVENT_HIT on a survived hit, 0 if ignored. */
  function damagePlayer(amount, source) {
    if (state.outcome || state.player.invulnT > 0) return 0;
    state.player.invulnT = 0.6;
    state.player.hitFlash = 1;
    state.meters.health -= amount;
    state.shake = 7;
    if (state.meters.health > 0) return EVENT_HIT;
    // Lethal: Last Stand spends the one second chance; otherwise the run ends.
    if (!state.lastStandUsed) {
      state.lastStandUsed = true;
      state.meters.health = WOLF.lastStandHealth;
      for (const w of state.wolves) {
        if (w.tamed) continue;
        const d = dist(w.x, w.y, state.player.x, state.player.y);
        if (d < WOLF.lastStandRadius && d > 0.01) {
          const push = WOLF.lastStandKnockback;
          w.x += ((w.x - state.player.x) / d) * push;
          w.y += ((w.y - state.player.y) / d) * push;
          w.mode = 'flee';
          w.fleeT = 2;
        }
      }
      pushToast('Last Stand! The Ember flares and throws the wolves back.', 'warn');
      return EVENT_HIT;
    }
    state.meters.health = 0;
    return lose(source === 'starved' ? 'starved' : 'slain');
  }

  function killWolf(wolf) {
    const index = state.wolves.indexOf(wolf);
    if (index >= 0) state.wolves.splice(index, 1);
    if (wolf.kind === 'alpha') {
      state.inventory.pelt += 1;
      state.meters.ember = clamp(state.meters.ember + WOLF.alphaEmber, 0, METERS.max);
      addScore(WOLF.alphaScore, wolf.x, wolf.y);
      pushToast('The Grey Alpha falls! +1 Grey Pelt, Ember +20', 'goal');
      return completeGoal('alpha') | EVENT_GOAL;
    }
    addScore(WOLF.killScore, wolf.x, wolf.y);
    return 0;
  }

  function biteDamage(wolf) {
    let damage = wolf.kind === 'alpha'
      ? WOLF.alphaDamage
      : state.day === 1 ? WOLF.damageNight1 : WOLF.damageNight2;
    if (state.meters.sanity < METERS.sanityLow) damage += WOLF.sanityLowBonus;
    if (state.tools.cloak) damage = Math.max(3, damage - WOLF.cloakReduction);
    return damage;
  }

  function senseRange() {
    let range = zoneAt(state.player.x, state.player.y) === 'deep' ? WOLF.senseDeep : WOLF.senseMeadow;
    if (state.meters.sanity < METERS.sanityLow) range *= WOLF.senseLowSanity;
    return range;
  }

  // -- wolves -------------------------------------------------------------------
  function spawnWolf(kind, x, y, opts) {
    const o = opts || {};
    const wolf = {
      id: nextWolfId,
      kind,
      alpha: kind === 'alpha',
      x,
      y,
      hp: kind === 'alpha' ? WOLF.alphaHp : WOLF.hp,
      maxHp: kind === 'alpha' ? WOLF.alphaHp : WOLF.hp,
      mode: o.mode || 'chase',
      state: o.mode || 'chase',
      facing: Math.atan2(state.player.y - y, state.player.x - x),
      hitFlash: 0,
      stareT: o.stareT || 0,
      wave: !!o.wave,
      tamed: false,
      biteT: 0,
      attackT: 0,
      fleeT: 0,
      aggro: !!o.wave,
      wanderX: x,
      wanderY: y,
      wanderT: 0,
    };
    nextWolfId += 1;
    state.wolves.push(wolf);
    return wolf;
  }

  function spawnWave() {
    const night = state.day;
    let count = night === 1 ? 2 : Math.min(2 + night, 5);
    const alpha = night >= 2;
    if (state.signalBuilt) {
      count += 2;
      state.finalWave = true;
      state.rescuePending = true;
    }
    for (let i = 0; i < count; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = WOLF.spawnRadiusMin + rng() * (WOLF.spawnRadiusMax - WOLF.spawnRadiusMin);
      spawnWolf('wolf', state.player.x + Math.cos(angle) * radius, state.player.y + Math.sin(angle) * radius,
        { mode: 'stare', stareT: WOLF.stareSeconds, wave: true });
    }
    if (alpha) {
      const angle = rng() * Math.PI * 2;
      spawnWolf('alpha', state.player.x + Math.cos(angle) * 700, state.player.y + Math.sin(angle) * 700,
        { mode: 'stare', stareT: WOLF.stareSeconds, wave: true });
    }
    const total = count + (alpha ? 1 : 0);
    state.banner = {
      text: state.signalBuilt
        ? `The final wave comes for your light — ${total} wolves!`
        : `Night ${night} — ${total} ${total === 1 ? 'wolf' : 'wolves'}`,
      sub: state.signalBuilt ? 'Hold until dawn with the flame lit.' : 'The fire keeps them back. The Alpha does not care.',
      t: 0,
      dur: 4,
    };
  }

  function wolfSpeed(wolf) {
    if (wolf.kind === 'alpha') return WOLF.alphaSpeed;
    return state.day === 1 ? WOLF.speedNight1 : WOLF.speedNight2;
  }

  function moveToward(wolf, tx, ty, speed, dt) {
    const d = dist(wolf.x, wolf.y, tx, ty);
    if (d < 0.01) return { x: wolf.x, y: wolf.y };
    const stepLen = Math.min(d, speed * dt);
    return { x: wolf.x + ((tx - wolf.x) / d) * stepLen, y: wolf.y + ((ty - wolf.y) / d) * stepLen };
  }

  /** Ordinary wolves never enter the 240 px ring around a lit fire: inside the
   *  ring they turn straight away; outside it their step slides along the ring. */
  function applyFireKeepAway(wolf, nx, ny) {
    if (wolf.kind === 'alpha') return { x: nx, y: ny };
    const found = nearestLitFire(wolf.x, wolf.y);
    if (!found) return { x: nx, y: ny };
    const { fire } = found;
    const dNow = dist(wolf.x, wolf.y, fire.x, fire.y);
    if (dNow < WOLF.fireKeepAway) {
      // Inside the ring: flee directly away from the fire.
      const away = moveToward(wolf, wolf.x + (wolf.x - fire.x), wolf.y + (wolf.y - fire.y), wolfSpeed(wolf), 1 / 60);
      return away;
    }
    const dNext = dist(nx, ny, fire.x, fire.y);
    if (dNext >= WOLF.fireKeepAway) return { x: nx, y: ny };
    // Slide along the ring instead of crossing it.
    const dx = nx - fire.x;
    const dy = ny - fire.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return { x: fire.x + (dx / len) * WOLF.fireKeepAway, y: fire.y + (dy / len) * WOLF.fireKeepAway };
  }

  function updateWolf(wolf, dt, harmless) {
    if (wolf.biteT > 0) wolf.biteT -= dt;
    if (wolf.attackT > 0) wolf.attackT -= dt;
    if (wolf.hitFlash > 0) wolf.hitFlash = Math.max(0, wolf.hitFlash - dt * 2);

    if (wolf.tamed) {
      // A befriended wolf fights beside the keeper for the night.
      const foe = nearestWolf(wolf.x, wolf.y, WOLF.tameRange, false);
      if (foe) {
        const next = moveToward(wolf, foe.x, foe.y, WOLF.tameSpeed, dt);
        wolf.x = next.x;
        wolf.y = next.y;
        if (dist(wolf.x, wolf.y, foe.x, foe.y) < 44 && wolf.attackT <= 0) {
          wolf.attackT = WOLF.tameAttackCooldown;
          foe.hp -= WOLF.tameDamage;
          foe.hitFlash = 1;
          if (foe.hp <= 0) killWolf(foe);
        }
      } else if (dist(wolf.x, wolf.y, state.player.x, state.player.y) > 120) {
        const next = moveToward(wolf, state.player.x, state.player.y, WOLF.tameSpeed * 0.9, dt);
        wolf.x = next.x;
        wolf.y = next.y;
      }
      return 0;
    }

    if (wolf.mode === 'stare') {
      wolf.stareT -= dt;
      if (wolf.stareT <= 0) wolf.mode = 'chase';
      return 0;
    }
    if (wolf.mode === 'flee') {
      const next = moveToward(wolf, wolf.x + (wolf.x - state.player.x), wolf.y + (wolf.y - state.player.y), wolfSpeed(wolf) * 1.2, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      wolf.fleeT -= dt;
      if (wolf.fleeT <= 0) wolf.mode = 'chase';
      return 0;
    }

    if (harmless) {
      // Title-screen backdrop: wolves drift, never hunt.
      wolf.wanderT -= dt;
      if (wolf.wanderT <= 0) {
        wolf.wanderT = 2 + rng() * 3;
        wolf.wanderX = clamp(wolf.x + (rng() - 0.5) * 200, 60, ISLAND.size - 60);
        wolf.wanderY = clamp(wolf.y + (rng() - 0.5) * 200, 60, ISLAND.size - 60);
      }
      const next = moveToward(wolf, wolf.wanderX, wolf.wanderY, 40, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      return 0;
    }

    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    const hunting = wolf.wave || wolf.aggro || dp <= senseRange();
    let next;
    if (!hunting) {
      wolf.wanderT -= dt;
      if (wolf.wanderT <= 0) {
        wolf.wanderT = 2 + rng() * 3;
        wolf.wanderX = clamp(wolf.x + (rng() - 0.5) * 240, 60, ISLAND.size - 60);
        wolf.wanderY = clamp(wolf.y + (rng() - 0.5) * 240, 60, ISLAND.size - 60);
      }
      next = moveToward(wolf, wolf.wanderX, wolf.wanderY, 40, dt);
    } else {
      next = moveToward(wolf, state.player.x, state.player.y, wolfSpeed(wolf), dt);
    }
    const kept = applyFireKeepAway(wolf, next.x, next.y);
    wolf.x = kept.x;
    wolf.y = kept.y;

    // Spike traps spring for -30 on the first wolf that steps on one.
    for (let i = state.structures.length - 1; i >= 0; i -= 1) {
      const s = state.structures[i];
      if (s.kind !== 'trap') continue;
      if (dist(wolf.x, wolf.y, s.x, s.y) < WOLF.trapTrigger) {
        state.structures.splice(i, 1);
        wolf.hp -= WOLF.trapDamage;
        wolf.hitFlash = 1;
        pushToast('A spike trap springs!', 'info');
        if (wolf.hp <= 0) killWolf(wolf);
        break;
      }
    }

    // Bite.
    if (!state.outcome && dist(wolf.x, wolf.y, state.player.x, state.player.y) < WOLF.biteRange && wolf.biteT <= 0) {
      wolf.biteT = WOLF.biteCooldown;
      return damagePlayer(biteDamage(wolf), 'wolf');
    }
    return 0;
  }

  // -- gather / build / craft / eat / feed / befriend --------------------------------
  function gatherNode(node) {
    const zone = zoneAt(node.x, node.y);
    const bonus = GATHER.zoneBonus[zone];
    const hatchet = state.tools.hatchet ? GATHER.hatchetBonus : 0;
    if (node.kind === 'tree') {
      const got = GATHER.treeWood + hatchet + bonus;
      state.inventory.wood += got;
      state.woodGathered += got;
    } else if (node.kind === 'rock') {
      state.inventory.stone += GATHER.rockStone + hatchet + bonus;
    } else {
      state.inventory.berries += GATHER.bushBerries + bonus;
      state.inventory.fibre += GATHER.bushFibre;
    }
    node.alive = false;
    node.active = false;
    node.regrowT = GATHER.regrowSeconds;
    state.meters.stamina = clamp(state.meters.stamina - PLAYER.gatherStamina, 0, METERS.max);
    state.player.gatherT = PLAYER.gatherCooldown;
    state.player.chopAnim = 1;

    // Gathering streak: again within 10 s climbs the streak; every 3rd pays +5.
    if (state.elapsed - state.lastGatherAt <= GATHER.streakWindow) state.streak += 1;
    else state.streak = 1;
    state.lastGatherAt = state.elapsed;
    if (state.streak % GATHER.streakBonusEvery === 0) {
      addScore(GATHER.streakBonus, node.x, node.y - 20);
      pushToast(`Gathering streak x${state.streak}! +${GATHER.streakBonus}`, 'info');
    }

    let events = 0;
    if (!state.discoveredGather) {
      state.discoveredGather = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First ${node.kind === 'tree' ? 'chop' : node.kind === 'rock' ? 'mine' : 'pick'}! +${GATHER.discoveryBonus}`, 'info');
    }
    if (node.kind === 'bush' && !state.discoveredBerry) {
      state.discoveredBerry = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First berries! +${GATHER.discoveryBonus}`, 'info');
    }
    if (state.woodGathered >= 5) events |= completeGoal('wood5');
    if (state.woodGathered >= 3) events |= completeStarter('wood3');
    return events;
  }

  function tryGatherAt(wx, wy) {
    let best = null;
    let bestD = PLAYER.clickRadius;
    for (const node of state.nodes) {
      if (!node.alive || node.kind === 'stone') continue; // stones are read, not gathered
      const d = dist(wx, wy, node.x, node.y);
      if (d < bestD) { bestD = d; best = node; }
    }
    if (!best) return { result: 'nothing', events: 0 };
    if (dist(state.player.x, state.player.y, best.x, best.y) > PLAYER.attackRange) return { result: 'too-far', events: 0 };
    if (state.player.gatherT > 0) return { result: 'cooldown', events: 0 };
    return { result: 'gathered', events: gatherNode(best) };
  }

  function readStone(stone) {
    if (state.meters.ember < BUILD.emberToReadStone) return { result: 'too-dim', events: 0 };
    stone.read = true;
    state.stonesRead += 1;
    state.meters.sanity = clamp(state.meters.sanity + METERS.sanityStone, 0, METERS.max);
    addScore(10, stone.x, stone.y - 40);
    pushToast(`Memory ${stone.index + 1} — ${stone.text}`, 'info');
    let events = 0;
    if (!state.discoveredStone) {
      state.discoveredStone = true;
      addScore(GATHER.discoveryBonus, stone.x, stone.y - 40);
      pushToast(`First memory! +${GATHER.discoveryBonus}`, 'info');
    }
    events |= completeGoal('stone');
    if (state.stonesRead >= BUILD.stonesToUnlockSignal && !state.signalUnlocked) {
      state.signalUnlocked = true;
      pushToast('You know the signal pattern! Build the signal fire (4).', 'goal');
    }
    return { result: 'read', events };
  }

  function tryInteract() {
    let best = null;
    let bestD = PLAYER.interactRange;
    for (const stone of state.stones) {
      if (stone.read) continue;
      const d = dist(state.player.x, state.player.y, stone.x, stone.y);
      if (d < bestD) { bestD = d; best = stone; }
    }
    if (!best) return { result: 'none', events: 0 };
    return readStone(best);
  }

  function tryAttackAt(wx, wy) {
    let best = null;
    let bestD = PLAYER.clickRadius;
    for (const wolf of state.wolves) {
      if (wolf.tamed) continue;
      const d = dist(wx, wy, wolf.x, wolf.y);
      if (d < bestD) { bestD = d; best = wolf; }
    }
    if (!best) return { result: 'nothing', events: 0 };
    if (dist(state.player.x, state.player.y, best.x, best.y) > PLAYER.attackRange) return { result: 'too-far', events: 0 };
    if (state.player.attackT > 0) return { result: 'cooldown', events: 0 };
    state.player.attackT = PLAYER.attackCooldown;
    state.player.chopAnim = 1;
    best.hp -= state.tools.hatchet ? PLAYER.hatchetDamage : PLAYER.attackDamage;
    best.hitFlash = 1;
    best.aggro = true;
    // Knock the wolf back a step.
    const d = dist(best.x, best.y, state.player.x, state.player.y) || 1;
    best.x += ((best.x - state.player.x) / d) * 24;
    best.y += ((best.y - state.player.y) / d) * 24;
    if (best.hp <= 0) return { result: best.kind === 'alpha' ? 'killed-alpha' : 'killed', events: killWolf(best) };
    return { result: 'hit', events: 0 };
  }

  /** One click in world coords: fights a wolf, reads a stone, or gathers a node —
   *  whichever valid target is nearest the click. */
  function clickAt(wx, wy) {
    let target = null;
    let targetKind = '';
    let bestD = PLAYER.clickRadius;
    for (const wolf of state.wolves) {
      if (wolf.tamed) continue;
      const d = dist(wx, wy, wolf.x, wolf.y);
      if (d < bestD) { bestD = d; target = wolf; targetKind = 'wolf'; }
    }
    for (const stone of state.stones) {
      if (stone.read) continue;
      const d = dist(wx, wy, stone.x, stone.y);
      if (d < bestD) { bestD = d; target = stone; targetKind = 'stone'; }
    }
    for (const node of state.nodes) {
      if (!node.alive || node.kind === 'stone') continue;
      const d = dist(wx, wy, node.x, node.y);
      if (d < bestD) { bestD = d; target = node; targetKind = 'node'; }
    }
    if (!target) return { result: 'nothing', events: 0 };
    if (targetKind === 'wolf') return tryAttackAt(wx, wy);
    if (targetKind === 'stone') return readStone(target);
    return tryGatherAt(wx, wy);
  }

  function tryBuild(kind) {
    const cost = COSTS[kind];
    if (!cost) return { result: 'unknown', events: 0 };
    if (kind === 'signal' && !state.signalUnlocked) return { result: 'need-stones', events: 0 };
    if (kind === 'trap' && state.structures.filter((s) => s.kind === 'trap').length >= BUILD.trapMax) {
      return { result: 'max-traps', events: 0 };
    }
    if (!canAfford(cost)) return { result: 'need-resources', events: 0 };
    pay(cost);
    const structure = {
      kind,
      x: clamp(state.player.x + Math.cos(state.player.facing) * BUILD.placeOffset, 60, ISLAND.size - 60),
      y: clamp(state.player.y + Math.sin(state.player.facing) * BUILD.placeOffset, 60, ISLAND.size - 60),
      lit: kind === 'campfire' || kind === 'signal',
    };
    state.structures.push(structure);
    let events = 0;
    if (kind === 'campfire') {
      events |= completeGoal('campfire');
      events |= completeStarter('campfire');
      pushToast('Campfire lit — wolves keep their distance.', 'info');
    } else if (kind === 'bench') {
      events |= completeGoal('bench');
      pushToast("Keeper's Bench built — craft with 5, 6, 7.", 'info');
    } else if (kind === 'signal') {
      state.signalBuilt = true;
      events |= completeGoal('signal');
      pushToast('Signal fire built! At nightfall the final wave comes.', 'goal');
    } else if (kind === 'shelter') {
      pushToast('Shelter built — rest near it to recover health.', 'info');
    } else if (kind === 'trap') {
      pushToast('Spike trap set.', 'info');
    }
    return { result: 'built', events };
  }

  function tryCraft(kind) {
    const cost = COSTS[kind];
    if (!cost || (kind !== 'hatchet' && kind !== 'cloak' && kind !== 'torch')) return { result: 'unknown', events: 0 };
    if (state.tools[kind]) return { result: 'already', events: 0 };
    if (!nearStructure('bench', PLAYER.benchRange)) return { result: 'need-bench', events: 0 };
    if (kind === 'torch' && !state.tools.hatchet) return { result: 'need-hatchet', events: 0 };
    if (!canAfford(cost)) return { result: 'need-resources', events: 0 };
    pay(cost);
    state.tools[kind] = true;
    let events = completeGoal('tool');
    if (!state.discoveredCraft) {
      state.discoveredCraft = true;
      addScore(GATHER.discoveryBonus, state.player.x, state.player.y - 30);
      pushToast(`First craft! +${GATHER.discoveryBonus}`, 'info');
    }
    const names = { hatchet: 'Ember Hatchet', cloak: 'Thorn Cloak', torch: 'Ember Torch' };
    pushToast(`${names[kind]} crafted.`, 'goal');
    return { result: 'crafted', events };
  }

  function eatBerry() {
    if (state.inventory.berries < 1) return { result: 'need-berries', events: 0 };
    state.inventory.berries -= 1;
    state.meters.hunger = clamp(state.meters.hunger + METERS.berryHunger, 0, METERS.max);
    state.meters.sanity = clamp(state.meters.sanity + METERS.sanityBerry, 0, METERS.max);
    if (!state.discoveredBerry) {
      state.discoveredBerry = true;
      addScore(GATHER.discoveryBonus, state.player.x, state.player.y - 30);
      pushToast(`First berries! +${GATHER.discoveryBonus}`, 'info');
    }
    return { result: 'eaten', events: 0 };
  }

  function cookMeal() {
    if (!nearStructure('campfire', PLAYER.cookRange)) return { result: 'need-fire', events: 0 };
    if (state.inventory.berries < 2) return { result: 'need-berries', events: 0 };
    state.inventory.berries -= 2;
    state.meters.hunger = clamp(state.meters.hunger + METERS.mealHunger, 0, METERS.max);
    state.meters.health = clamp(state.meters.health + METERS.mealHealth, 0, METERS.max);
    state.meters.sanity = clamp(state.meters.sanity + METERS.mealSanity, 0, METERS.max);
    addScore(5, state.player.x, state.player.y - 30);
    pushToast('Cooked meal! +80 hunger, +12 health, +12 sanity.', 'info');
    return { result: 'cooked', events: 0 };
  }

  function feedEmber() {
    if (state.inventory.wood < 1) return { result: 'need-wood', events: 0 };
    state.inventory.wood -= 1;
    state.meters.ember = clamp(state.meters.ember + METERS.feedEmber, 0, METERS.max);
    pushToast('The Ember flares! +20', 'info');
    return { result: 'fed', events: completeGoal('feed') };
  }

  function befriendWolf() {
    const wolf = nearestWolf(state.player.x, state.player.y, PLAYER.befriendRange, false);
    if (!wolf || wolf.kind === 'alpha') return { result: 'no-wolf', events: 0 };
    if (state.inventory.berries < 2) return { result: 'need-berries', events: 0 };
    state.inventory.berries -= 2;
    wolf.tamed = true;
    wolf.mode = 'tamed';
    wolf.state = 'chase';
    wolf.wave = false;
    state.friends += 1;
    let events = 0;
    if (!state.discoveredFriend) {
      state.discoveredFriend = true;
      addScore(GATHER.discoveryBonus, wolf.x, wolf.y - 30);
      pushToast(`First wolf friend! +${GATHER.discoveryBonus}`, 'info');
    }
    pushToast('A wolf takes the berries — and stays to fight beside you.', 'goal');
    return { result: 'befriended', events };
  }

  // -- island events --------------------------------------------------------------
  function fireEvent() {
    state.eventsSeen += 1;
    const total = state.inventory.wood + state.inventory.stone + state.inventory.berries + state.inventory.fibre;
    const roll = rng();
    let kind;
    if (total > EVENTS.richStockpile && roll < EVENTS.harshChance) {
      kind = rng() < 0.5 ? 'emberstorm' : 'extrapack';
    } else if (roll < 0.25) kind = 'bloom';
    else if (roll < 0.5) kind = 'driftwood';
    else if (roll < 0.75) kind = 'warmwind';
    else kind = 'howl';

    if (kind === 'bloom') {
      for (const node of state.nodes) {
        if (node.kind === 'bush') { node.alive = true; node.regrowT = 0; }
      }
      pushToast('Berry bushes burst into bloom!', 'event');
    } else if (kind === 'driftwood') {
      state.inventory.wood += EVENTS.driftwoodWood;
      pushToast(`Driftwood washes ashore! +${EVENTS.driftwoodWood} wood`, 'event');
    } else if (kind === 'warmwind') {
      state.meters.ember = clamp(state.meters.ember + EVENTS.warmWindEmber, 0, METERS.max);
      pushToast(`A warm wind flares your Ember! +${EVENTS.warmWindEmber}`, 'event');
    } else if (kind === 'howl') {
      const angle = rng() * Math.PI * 2;
      spawnWolf('wolf', state.player.x + Math.cos(angle) * 500, state.player.y + Math.sin(angle) * 500, { mode: 'wander' });
      pushToast('A lone wolf answers a distant howl…', 'event');
    } else if (kind === 'emberstorm') {
      state.meters.ember = clamp(state.meters.ember - EVENTS.emberStormEmber, 0, METERS.max);
      pushToast(`An ember storm rattles the lantern! −${EVENTS.emberStormEmber} Ember`, 'warn');
    } else {
      for (let i = 0; i < 2; i += 1) {
        const angle = rng() * Math.PI * 2;
        spawnWolf('wolf', state.player.x + Math.cos(angle) * 600, state.player.y + Math.sin(angle) * 600, { mode: 'chase', wave: false });
        state.wolves[state.wolves.length - 1].aggro = true;
      }
      pushToast('An extra pack crests the ridge!', 'warn');
    }
    state.nextEventAt = state.elapsed + EVENTS.gapMin + rng() * (EVENTS.gapMax - EVENTS.gapMin);
    return EVENT_EVENT;
  }

  // -- day / night ------------------------------------------------------------------
  function onPhaseEnter(next) {
    if (next === 'dusk') {
      spawnWave();
    } else if (next === 'dawn') {
      state.nightsSurvived += 1;
      const nextGoal = state.goals.find((g) => !g.done);
      const nextLabel = nextGoal ? nextGoal.label : 'Build the signal fire and be rescued';
      state.dawnSummary = {
        title: `Dawn breaks — night ${state.day} survived`,
        lines: [
          `Wolf friends made: ${state.friends}`,
          `Memory stones read: ${state.stonesRead} / 5`,
          `Next: ${nextLabel}`,
        ],
        night: state.day,
        friends: state.friends,
        stonesRead: state.stonesRead,
        score: state.score,
        nextGoal: nextLabel,
      };
      // Tamed wolves slip away at dawn.
      for (let i = state.wolves.length - 1; i >= 0; i -= 1) {
        if (state.wolves[i].tamed) state.wolves.splice(i, 1);
      }
      state.finalWave = false;
      if (state.nightsSurvived >= 1) completeStarter('night1');
      if (state.rescuePending && !state.outcome) {
        state.outcome = 'won';
        state.outcomeReason = 'rescued';
        state.won = true;
        state.dead = false;
        state.ship.progress = 0.9;
        state.runStory = `Rescued at dawn on day ${state.day + 1}! ${buildRunStory()}`;
        state.banner = { text: 'A ship turns toward your light — rescued!', sub: '', t: 0, dur: 6 };
      }
    }
  }

  // -- the step -----------------------------------------------------------------------
  /**
   * One fixed step. `move` is { x, y, sprint } with x/y already normalised.
   * With `harmless` set (the title screen's backdrop) time passes and wolves
   * drift, but nothing drains, nothing scores and nothing can hurt the keeper.
   */
  function step(dt, move, harmless) {
    if (state.outcome) return 0;
    let events = 0;
    const player = state.player;

    // Clock.
    if (!harmless) {
      state.elapsed += dt;
      state.time = state.elapsed;
    }
    const prevPhase = state.phase;
    state.timeSeconds += dt;
    if (state.timeSeconds >= DAY_LENGTH) {
      state.timeSeconds -= DAY_LENGTH;
      state.day += 1;
    }
    state.timeOfDay = state.timeSeconds / DAY_LENGTH;
    const nextPhase = phaseOf(state.timeSeconds);
    if (nextPhase !== prevPhase) {
      state.phase = nextPhase;
      state.phaseT = 0;
      if (!harmless) {
        if (nextPhase === 'dawn') {
          onPhaseEnter('dawn');
          events |= EVENT_DAWN;
          if (state.outcome === 'won') events |= EVENT_WIN | EVENT_OVER;
        } else if (nextPhase === 'dusk') {
          onPhaseEnter('dusk');
        }
      }
    } else {
      state.phaseT += dt;
    }

    // Timers.
    if (player.attackT > 0) player.attackT = Math.max(0, player.attackT - dt);
    if (player.gatherT > 0) player.gatherT = Math.max(0, player.gatherT - dt);
    if (player.invulnT > 0) player.invulnT = Math.max(0, player.invulnT - dt);
    player.invulnerable = player.invulnT;
    if (player.chopAnim > 0) player.chopAnim = Math.max(0, player.chopAnim - dt * 3);
    if (player.hitFlash > 0) player.hitFlash = Math.max(0, player.hitFlash - dt * 2);
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 25);
    // Banner / toasts count UP (render.js fades them as t approaches dur).
    if (state.banner) {
      state.banner.t += dt;
      if (state.banner.t >= state.banner.dur) state.banner = null;
    }
    for (let i = state.toasts.length - 1; i >= 0; i -= 1) {
      state.toasts[i].t += dt;
      if (state.toasts[i].t >= state.toasts[i].dur) state.toasts.splice(i, 1);
    }
    for (let i = state.floaters.length - 1; i >= 0; i -= 1) {
      state.floaters[i].life -= dt;
      if (state.floaters[i].life <= 0) state.floaters.splice(i, 1);
    }

    // Movement.
    const moving = move && (move.x !== 0 || move.y !== 0);
    player.moving = !!moving;
    if (moving) {
      const sprinting = !!move.sprint && state.meters.stamina > 0;
      const speed = sprinting ? PLAYER.sprintSpeed : PLAYER.speed;
      player.sprinting = sprinting;
      player.x += move.x * speed * dt;
      player.y += move.y * speed * dt;
      player.facing = Math.atan2(move.y, move.x);
      const dCentre = dist(player.x, player.y, ISLAND.centre, ISLAND.centre);
      if (dCentre > ISLAND.edge) {
        const scale = ISLAND.edge / dCentre;
        player.x = ISLAND.centre + (player.x - ISLAND.centre) * scale;
        player.y = ISLAND.centre + (player.y - ISLAND.centre) * scale;
      }
    } else {
      player.sprinting = false;
    }

    // Nodes regrow 60 s after being cleared.
    for (const node of state.nodes) {
      if (!node.alive) {
        node.regrowT -= dt;
        if (node.regrowT <= 0) { node.alive = true; node.active = true; node.regrowT = 0; }
      }
    }

    if (!harmless) {
      // -- meters --
      const m = state.meters;
      const zone = zoneAt(player.x, player.y);
      const emberRate = (state.phase === 'night' ? METERS.emberNight : state.phase === 'dusk' ? METERS.emberDusk : METERS.emberDay)
        * (zone === 'deep' && !state.tools.torch ? METERS.emberDeepMultiplier : 1)
        * (state.tools.torch ? METERS.emberTorchMultiplier : 1);
      m.ember = clamp(m.ember - emberRate * dt, 0, METERS.max);
      m.hunger = clamp(m.hunger - METERS.hungerDrain * dt, 0, METERS.max);
      if (player.sprinting) {
        m.stamina = clamp(m.stamina - (state.day === 1 ? METERS.sprintStaminaDay1 : METERS.sprintStamina) * dt, 0, METERS.max);
      } else {
        m.stamina = clamp(m.stamina + METERS.staminaRegen * dt, 0, METERS.max);
      }
      let sanityRate = state.phase === 'night' ? -METERS.sanityNight : state.phase === 'dusk' ? -METERS.sanityDusk : METERS.sanityDay;
      if (m.ember < 30) sanityRate -= METERS.sanityLowEmber;
      if (nearestWolf(player.x, player.y, 300, false)) sanityRate -= METERS.sanityWolfNear;
      const nearFire = nearestLitFire(player.x, player.y);
      if (nearFire && nearFire.d <= 200) sanityRate += METERS.sanityFire;
      m.sanity = clamp(m.sanity + sanityRate * dt, 0, METERS.max);
      if (m.hunger <= 0) {
        m.health -= METERS.starveHealthDrain * dt;
        if (m.health <= 0) {
          if (!state.lastStandUsed) {
            state.lastStandUsed = true;
            m.health = WOLF.lastStandHealth;
            pushToast('Last Stand! The Ember flares and throws the wolves back.', 'warn');
          } else {
            m.health = 0;
            events |= lose('starved');
          }
        }
      } else if (m.sanity > 0) {
        let regen = METERS.healthRegen;
        if (nearStructure('shelter', 160)) regen += METERS.shelterRegen;
        m.health = clamp(m.health + regen * dt, 0, METERS.max);
      }

      // -- island-event director --
      if (state.elapsed >= state.nextEventAt) events |= fireEvent();
    }

    // -- wolves --
    for (let i = state.wolves.length - 1; i >= 0; i -= 1) {
      const wolf = state.wolves[i];
      const px = wolf.x;
      const py = wolf.y;
      events |= updateWolf(wolf, dt, harmless);
      if (state.wolves.includes(wolf)) {
        // Render mirrors: facing follows movement, state mirrors mode
        // ('tamed' reads as 'chase' — the tamed tint comes from wolf.tamed).
        if (wolf.x !== px || wolf.y !== py) wolf.facing = Math.atan2(wolf.y - py, wolf.x - px);
        wolf.state = wolf.mode === 'tamed' ? 'chase' : wolf.mode;
      }
      if (state.outcome) break;
    }

    // -- derived display state --
    const zoneKey = zoneAt(player.x, player.y);
    state.zone = zoneKey;
    state.deepWarning = zoneKey === 'deep' && !state.tools.torch;
    state.sanityFray = state.meters.sanity < METERS.sanityFray;
    state.whisper = state.sanityFray;
    state.isNight = state.phase === 'night';
    state.night = state.isNight;
    state.lightRadius = Math.min(300, 90 + state.meters.ember * 1.5 + (state.tools.torch ? 40 : 0));
    state.summary = {
      nights: state.nightsSurvived,
      friends: state.friends,
      stones: state.stonesRead,
      events: state.eventsSeen,
      goalsDone: state.goals.reduce((n, g) => n + (g.done ? 1 : 0), 0),
    };
    state.showMinimap = state.ui.minimap;
    state.muted = state.ui.muted;
    // Minimap fog of war: mark the keeper's coarse cell explored.
    const gx = Math.floor((player.x - (ISLAND.centre - ISLAND.edge)) / state.mapCell);
    const gy = Math.floor((player.y - (ISLAND.centre - ISLAND.edge)) / state.mapCell);
    state.explored.add(`${gx},${gy}`);

    return events;
  }

  // -- staging helpers for shots.js (deterministic; also handy for tests) -------------
  function stageGive(patch) {
    for (const key of Object.keys(patch)) {
      if (key in state.inventory) state.inventory[key] += patch[key];
    }
  }

  function stageSetTime(seconds) {
    state.timeSeconds = clamp(seconds, 0, DAY_LENGTH - 0.01);
    state.timeOfDay = state.timeSeconds / DAY_LENGTH;
    state.phase = phaseOf(state.timeSeconds);
    state.phaseT = 0;
    state.isNight = state.phase === 'night';
    state.night = state.isNight;
  }

  function stageSpawnWave(night, withAlpha) {
    const savedDay = state.day;
    state.day = night;
    spawnWave();
    state.day = savedDay;
  }

  function stagePlace(kind, x, y) {
    const structure = { kind, x, y, lit: kind === 'campfire' || kind === 'signal' };
    state.structures.push(structure);
    if (kind === 'signal') {
      state.signalBuilt = true;
      state.rescuePending = true;
    }
    return structure;
  }

  reset();
  return {
    state, reset, step, clickAt, tryGatherAt, tryAttackAt, tryInteract, tryBuild, tryCraft,
    eatBerry, cookMeal, feedEmber, befriendWolf,
    zoneAt, spawnWolf, placeStructure: stagePlace,
    stageGive, stageSetTime, stageSpawnWave, stagePlace,
  };
}
