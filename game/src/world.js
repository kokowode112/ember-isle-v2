// Ember Isle v2 — the simulation: island, keeper, meters, gather/build/
// craft, wolves and the Grey Alpha, memory stones, island events, zones,
// goals, win/lose. No drawing, no browser, no Date.now, no Math.random:
// every random draw comes from the seeded RNG in createWorld(seed), so the
// same seed + same inputs always give the same run. step() advances one
// fixed step and returns what happened as bit flags.
//
// STATE SHAPE (world.state — the contract render.js / shots.js build
// against; do not rename fields): see the state literal in buildState()
// below — every field is commented where it is defined, including the
// wolves [{id,kind,hp,maxHp,mode,state,...}] and structures entries.
// Boss arrivals live in state.alphaAt/alphaSpot/wardenAt/wardenSpot/
// bossWarn (see bossDirector).
//
// WORLD API — createWorld(seed): { state, reset, step, clickAt, tryGatherAt,
// tryAttackAt, tryInteract, tryBuild, tryCraft, eatBerry, cookMeal,
// feedEmber, befriendWolf, toast, zoneAt, spawnWolf, placeStructure,
// stageGive, stageSetTime, stageSpawnWave, stagePlace }. step(dt, move,
// harmless); move = {x,y,sprint} (normalised). Actions return a short
// result string ('built', 'need-wood', ...) for toasts/sounds.
// ---------------------------------------------------------------------------
import {
  ARMOUR, BEACH, BOOTS, BUILD, CHARM, COMPASS, COSTS, DAY_LENGTH, EVENTS, FISHING, GATHER, GOALS, ISLAND, KNOCKBACK, LAMP, METERS, MONSTERS, PHASE_DAY_END,
  // (BUILD carries the Batch C caps: rtrapMax, fenceMax, watchtower*, farm*)
  PHASE_DUSK_END, PHASE_NIGHT_END, PLAYER, SPAWN, STARTER_QUEST, STONE_TEXTS, TALENTS, WEAPONS, WOLF, ZONES,
} from './config.js';
import { createRandom } from './random.js';

export const EVENT_HIT = 1; // keeper damaged
export const EVENT_GOAL = 2; // goal done
export const EVENT_OVER = 4; // run ended
export const EVENT_EVENT = 8; // island event
export const EVENT_DAWN = 16; // dawn broke
export const EVENT_WIN = 32; // rescued at dawn
export const EVENT_BOSS = 64; // a boss warning fired (roar + red marker)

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
  // The west beach reads as meadow whatever its radius: the keeper
  // washes ashore on sand, not into the Deep Isle — no deep drain,
  // no deep warning at spawn, and the sand blends into the grass.
  if (r > ZONES.wildwood) {
    const a = Math.atan2(y - ISLAND.centre, x - ISLAND.centre);
    if (Math.abs(Math.abs(a) - BEACH.angle) < BEACH.halfAngle) return 'meadow';
  }
  return 'deep';
}

/** The current objective: the first undone goal's label, or '' when all
 *  8 are done. The HUD's one-line objective and the pause screen share it,
 *  so the "next" goal can never drift between the two. */
export function nextUndoneGoal(goals) {
  if (!Array.isArray(goals)) return '';
  for (const g of goals) {
    if (g && g.done !== true && typeof g.label === 'string' && g.label) return g.label;
  }
  return '';
}

function phaseOf(t) {
  if (t < PHASE_DAY_END) return 'day';
  if (t < PHASE_DUSK_END) return 'dusk';
  if (t < PHASE_NIGHT_END) return 'night';
  return 'dawn';
}

export function createWorld(seed) {
  let rng = createRandom(seed);
  // Particles draw from their own seeded stream, so a burst never
  // steals a draw from the gameplay RNG (wolf spawns, events, loot all
  // keep the exact sequence they had before particles existed).
  const prng = createRandom((seed ^ 0x9e3779b9) >>> 0);
  let nextWolfId = 1;

  const state = {};

  // -- island generation (seeded) --
  function scatterNodes(kind, count, minR, maxR, angleCentre, angleSpread) {
    const placed = [];
    let guard = 0;
    while (placed.length < count && guard < count * 40) {
      guard += 1;
      const angle = angleCentre === undefined
        ? rng() * Math.PI * 2
        : angleCentre + (rng() * 2 - 1) * angleSpread;
      const radius = minR + rng() * (maxR - minR);
      const x = ISLAND.centre + Math.cos(angle) * radius;
      const y = ISLAND.centre + Math.sin(angle) * radius;
      let clear = true;
      for (const other of state.nodes) {
        if (dist(x, y, other.x, other.y) < 90) { clear = false; break; }
      }
      if (clear) {
        const node = { kind, x, y, alive: true, active: true, regrowT: 0, variant: Math.floor(rng() * 3) };
        // Tree species follow their zone: broadleaf in the Meadow, pine
        // in the Wildwood, deadwood in the Deep Isle.
        if (kind === 'tree') node.species = zoneAt(x, y) === 'wildwood' ? 'pine' : zoneAt(x, y) === 'deep' ? 'deadwood' : 'broadleaf';
        placed.push(node);
      }
    }
    return placed;
  }

  function buildState() {
    rng = createRandom(seed);
    nextWolfId = 1;
    const nodes = [];
    nodes.push({ kind: 'tree', x: SPAWN.x + 95, y: SPAWN.y - 40, alive: true, active: true, regrowT: 0, variant: 0, species: 'pine' });
    nodes.push({ kind: 'rock', x: SPAWN.x - 90, y: SPAWN.y + 55, alive: true, active: true, regrowT: 0, variant: 1 });
    nodes.push({ kind: 'bush', x: SPAWN.x + 70, y: SPAWN.y + 95, alive: true, active: true, regrowT: 0, variant: 2 });
    // Stones live in state.nodes too (same objects as state.stones).
    const stones = [{
      kind: 'stone', index: 0, x: SPAWN.x + 150, y: SPAWN.y + 30,
      text: STONE_TEXTS[0], read: false, alive: true, active: true, regrowT: 0, variant: 0,
    }];
    const stoneRadii = [540, 790, 1080, 1330];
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
    state.nodes.push(...scatterNodes('tree', 36, 255, 1530));
    // A denser pine belt across the Wildwood: the forest thickens where
    // the resin grows.
    state.nodes.push(...scatterNodes('tree', 12, 800, 1300));
    state.nodes.push(...scatterNodes('rock', 32, 255, 1530));
    state.nodes.push(...scatterNodes('bush', 16, 255, 1530));
    // Layered resources: herbs carpet the Meadow (a few reach the
    // Wildwood); ember crystals grow only in the Deep Isle, rare.
    state.nodes.push(...scatterNodes('herb', 14, 150, 720));
    state.nodes.push(...scatterNodes('herb', 4, 760, 1300));
    // Ember crystals never grow on the beach: the eastern 240 degrees
    // of the Deep Isle ring only, clear of the west sand.
    state.nodes.push(...scatterNodes('crystal', 6, 1400, 1600, 0, 2.1));
    // Beachcombing: seashells and shore crabs on the west sand, by the spawn.
    state.nodes.push(...scatterNodes('seashell', 10, 1450, 1600, BEACH.angle, 0.7));
    state.nodes.push(...scatterNodes('shorecrab', 5, 1450, 1600, BEACH.angle, 0.7));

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
      player: { x: SPAWN.x, y: SPAWN.y, facing: 0, moving: false, sprinting: false, chopAnim: 0, hitFlash: 0, invulnerable: 0, attackT: 0, gatherT: 0, invulnT: 0, dead: false, kbVX: 0, kbVY: 0, kbT: 0, stepT: 0 },
      meters: { health: 100, hunger: 100, stamina: 100, sanity: 100, ember: 100 },
      inventory: { wood: 0, stone: 0, berries: 0, fibre: 0, pelt: 0, meat: 0, glowdust: 0, root: 0, spores: 0, wisp: 0, wing: 0, shell: 0, crabmeat: 0, shroom: 0, fang: 0, heart: 0, herb: 0, resin: 0, shard: 0, salve: 0, fish: 0, eel: 0, koi: 0, pearl: 0 },
      tools: { hatchet: false, cloak: false, torch: false, bow: false, shiv: false, mothwing: false, lamp: false, plate: false, charm: false, boots: false, blade: false, wardplate: false, compass: false, rod: false },
      weapon: 'none', // equipped weapon: 'none' | 'hatchet' | 'bow' | 'shiv' | 'blade'
      armour: 'none', // equipped armour: 'none' | 'cloak' (Thorn) | 'mothwing' (Mothwing Cloak) | 'plate' (Stoneback Plate) | 'wardplate' (Warden's Plate)
      accessories: [], // equipped accessories, up to 2 of lamp / charm / boots / compass
      maxHp: METERS.max,
      wardplateBonus: false, // the Warden's Plate +25 max HP is counted while it is worn
      talentPoints: 0, // +1 per goal, +1 per stone read, +1 per boss kill
      talents: { hardy: false, sharp: false, keen: false, warm: false, keeper: false, swift: false, efficient: false, slayer: false, herbalist: false, secondwind: false, bane: false, masterkeeper: false }, // tier-1 + tier-2 (Batch 3) + tier-3 (Batch 4) + tier-4 capstones (Batch 5)
      talentPanel: null, // open talent panel; the world holds still until dismissed
      buildPanel: false, // open build panel (Tab); the world holds still until dismissed
      buildMode: null, // placement mode: the structure kind being placed, or null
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
      alphaDrivenOff: false,
      stoneBlessing: false,
      finalWave: false,
      rescuePending: false,
      eventsSeen: 0,
      nextEventAt: EVENTS.firstMin + rng() * (EVENTS.firstMax - EVENTS.firstMin),
      nextBoarAt: 18, // daytime boar director: first boar ~18 s into day 1
      nextLurkerAt: 190, // day 2: the Wildwood wakes (lurker + spitter directors)
      nextSpitterAt: 195,
      nextCrabAt: 365, // day 3: the Deep Isle wakes (crab + mimic directors)
      nextMimicAt: 372,
      mimicSpots: [], // revealed mimic spots, now real glowshrooms, forever
      clouds: [], // poison clouds {x, y, t, dur} left by Spitter shots
      shots: [], // arcing spore shots in flight {x, y, tx, ty, t, dur}
      lastStandUsed: false,
      lastStandUses: 0, // Second Wind (S4) lets Last Stand trigger twice per run
      wardenSpawned: false, // the Hollow Warden has appeared (random arrival point)
      wardenDefeated: false,
      wardenActive: false, // a Warden fight is under way (boss bar + minimap)
      waveDelayed: false, // a night wave held back while a Warden fight runs
      // -- random boss refresh: both bosses arrive at a random time and
      // place in the night, never with the dusk wave and never on the
      // keeper's doorstep. Each night schedules at most one Alpha; the
      // Warden is scheduled once per run (night 3+).
      alphaAt: 0, // elapsed s when the next Grey Alpha appears (0 = none scheduled)
      alphaSpot: null, // {x, y} — the Alpha's random arrival point, picked at dusk
      alphaWarned: false, // the 2 s roar + red-marker warning has fired
      alphaNight: 0, // the night the Alpha was scheduled for (one per night)
      wardenAt: 0, // elapsed s when the Hollow Warden appears (0 = none scheduled)
      wardenSpot: null, // {x, y} — the Warden's random arrival point in the Deep Isle
      wardenWarned: false, // the 2 s roar + red-marker warning has fired
      bossWarn: null, // {kind 'alpha'|'warden', x, y, t} — the warning marker render draws
      compassSpot: null, // {x, y, taken} — the Memory Compass, once all 5 stones are read
      fishing: null, // {x, y, state 'waiting'|'bite', t, biteT} — a cast line, or null
      outcome: null,
      outcomeReason: '',
      won: false,
      dead: false,
      runStory: '',
      summary: { nights: 0, friends: 0, stones: 0, events: 0, goalsDone: 0 },
      ship: { x: 640, y: 470, progress: 0 },
      banner: null,
      dawnSummary: null,
      stonePanel: null, // open memory-stone text; world holds still until dismissed
      tooFar: null, // {x, y, t} of the last too-far click target, for the ring
      tutToast: false, // the walk-close tutorial toast has fired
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
      ui: { minimap: true, muted: false, showGoals: false, showInventory: false, largeMap: false },
    };
  }

  function reset() {
    const fresh = buildState();
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, fresh);
  }

  // -- small helpers --
  function pushToast(text, kind, now) {
    state.toasts.unshift({ text, kind: kind || 'info', t: 0, dur: 5, now });
    if (state.toasts.length > 5) state.toasts.length = 5;
  }

  function pushFloater(x, y, text) {
    state.floaters.push({ x, y, text, life: 1, maxLife: 1 });
    if (state.floaters.length > 12) state.floaters.shift();
  }

  /** A burst of particles at (x, y, z): the game's feedback language —
   *  gather chips, hit sparks, footstep dust, splashes, hearts, smoke.
   *  Particles are visual only (they never change the sim) and die on
   *  their own: step() decays them, so a burst can never leak into a
   *  permanent smear (the old bow-shot spark had no decay and rendered
   *  forever). opts: speed (outward), up (initial rise), life, size,
   *  color, grav (downward pull per second; negative = buoyant). */
  function burst(x, y, z, kind, n, opts) {
    const o = opts || {};
    const speed = o.speed === undefined ? 60 : o.speed;
    const up = o.up === undefined ? 60 : o.up;
    const life = o.life === undefined ? 0.5 : o.life;
    const grav = o.grav === undefined ? 160 : o.grav;
    for (let i = 0; i < n; i += 1) {
      const a = prng() * Math.PI * 2;
      const v = speed * (0.4 + prng() * 0.8);
      const lt = life * (0.7 + prng() * 0.6);
      state.particles.push({
        x: x + (prng() - 0.5) * 8, y: y + (prng() - 0.5) * 8, z: z + prng() * 6,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.5, vz: prng() * up,
        kind, life: lt, maxLife: lt, size: o.size || 3, color: o.color || null, grav,
      });
    }
    if (state.particles.length > 140) state.particles.splice(0, state.particles.length - 140);
  }

  function addScore(amount, x, y) {
    state.score += amount;
    if (x !== undefined) pushFloater(x, y, `+${amount}`);
  }

  function completeGoal(id) {
    const goal = state.goals.find((g) => g.id === id);
    if (!goal || goal.done) return 0;
    goal.done = true;
    state.talentPoints += 1; // every goal pays a talent point
    addScore(10, state.player.x, state.player.y - 30);
    pushToast(`Goal — ${goal.label}  +10`, 'goal');
    // A goal pays off in gold at the keeper — the skill glow for a
    // finished step, not just a line of text.
    burst(state.player.x, state.player.y, 34, 'spark', 8, { color: '#f2c94c', speed: 80, up: 90 });
    return EVENT_GOAL;
  }

  /** Spend a talent point. Tier-2 talents (S2/S3/C2/G2) and tier-3
   *  talents (C3/G3) need their branch's tier-1 first; the tier-4
   *  capstones (S4/C4/G4, Batch 5) cost 2 points and need 3 points
   *  already spent in their own branch. Returns a short result string. */
  function buyTalent(id) {
    const key = id === 'S1' || id === 's1' ? 'hardy'
      : id === 'C1' || id === 'c1' ? 'sharp'
        : id === 'G1' || id === 'g1' ? 'keen'
          : id === 'S2' || id === 's2' ? 'warm'
            : id === 'S3' || id === 's3' ? 'keeper'
              : id === 'C2' || id === 'c2' ? 'swift'
                : id === 'G2' || id === 'g2' ? 'efficient'
                  : id === 'C3' || id === 'c3' ? 'slayer'
                    : id === 'G3' || id === 'g3' ? 'herbalist'
                      : id === 'S4' || id === 's4' ? 'secondwind'
                        : id === 'C4' || id === 'c4' ? 'bane'
                          : id === 'G4' || id === 'g4' ? 'masterkeeper' : id;
    const def = TALENTS[key];
    if (!def) return { result: 'unknown', events: 0 };
    if (state.talents[key]) return { result: 'already', events: 0 };
    if (def.needs && !state.talents[def.needs]) return { result: 'need-tier1', events: 0 };
    if (def.needsBranch) {
      const spent = Object.keys(TALENTS)
        .filter((k) => TALENTS[k].branch === def.needsBranch && state.talents[k]).length;
      if (spent < def.branchNeed) return { result: 'need-branch', events: 0 };
    }
    if (state.talentPoints < def.cost) return { result: 'need-points', events: 0 };
    state.talentPoints -= def.cost;
    state.talents[key] = true;
    if (key === 'hardy') {
      state.maxHp += def.maxHp;
      state.meters.health = clamp(state.meters.health + def.maxHp, 0, state.maxHp);
    }
    pushToast(`${def.name} learned!`, 'goal');
    // Learning a talent flares green around the keeper — the talent
    // itself is the light show, not just a panel row changing colour.
    burst(state.player.x, state.player.y, 34, 'spark', 10, { color: '#63c74d', speed: 80, up: 90 });
    return { result: 'bought', events: 0 };
  }

  /** Melee attack interval: Swift Hands (C2) swings 20% faster. */
  function attackInterval() {
    return PLAYER.attackCooldown * (state.talents.swift ? TALENTS.swift.attackMult : 1);
  }

  /** Bow arrow interval: Swift Hands (C2) shoots 20% faster too. */
  function bowInterval() {
    return WEAPONS.bow.cooldown * (state.talents.swift ? TALENTS.swift.attackMult : 1);
  }

  /** Sanity-drain multiplier: the Mothwing Cloak halves night, wisp and
   *  poison-cloud sanity drain while it is worn. */
  function sanityDrainMult() {
    return state.armour === 'mothwing' ? ARMOUR.mothwing.sanityMult : 1;
  }

  /** Is an accessory worn (not merely owned)? */
  function hasAccessory(kind) {
    return state.accessories.indexOf(kind) >= 0;
  }

  /** Boarhide Boots: charge-type telegraphs last 0.3 s longer — easier to
   *  dodge a boar charge or a Nightwing swoop. */
  function telegraphBonus() {
    return hasAccessory('boots') ? BOOTS.telegraphBonus : 0;
  }

  /** Turn the keeper to face a point: an attack, a chop or a read
   *  always looks at its target — the swing arc and the body flip in
   *  render.js both follow player.facing, so a hit that lands while
   *  facing the other way used to draw the swing on the wrong side. */
  function faceToward(x, y) {
    const dx = x - state.player.x;
    const dy = y - state.player.y;
    if (dx !== 0 || dy !== 0) state.player.facing = Math.atan2(dy, dx);
  }

  // -- solid ground: trunks, boulders, memory stones and raised
  // structures are solid — the keeper slides along them instead of
  // walking through them. Bushes, herbs, crystals, shells, shore
  // crabs and flat traps are low enough to step over. Radii are the
  // drawn ground footprints (trunk 8 px + root flare, boulder base,
  // stone base, fire ring) — the canopy overhangs overhead and the
  // keeper walks under it, as the art already draws it.
  const SOLID_NODE_RADIUS = { tree: 12, rock: 16, stone: 12 };
  const SOLID_STRUCTURE_RADIUS = {
    campfire: 16, bench: 20, shelter: 20, signal: 22, fence: 14, watchtower: 20, farm: 20,
  };

  /** The first solid whose circle overlaps (x, y), or null. */
  function solidAt(x, y) {
    for (const n of state.nodes) {
      if (!n.alive) continue; // a chopped stump is not solid
      const r = SOLID_NODE_RADIUS[n.kind];
      if (r === undefined) continue;
      const rr = r + PLAYER.radius;
      const dx = x - n.x;
      const dy = y - n.y;
      if (dx * dx + dy * dy < rr * rr) return { x: n.x, y: n.y, r: rr };
    }
    for (const s of state.structures) {
      const r = SOLID_STRUCTURE_RADIUS[s.kind];
      if (r === undefined) continue;
      const rr = r + PLAYER.radius;
      const dx = x - s.x;
      const dy = y - s.y;
      if (dx * dx + dy * dy < rr * rr) return { x: s.x, y: s.y, r: rr };
    }
    return null;
  }

  /** Push the keeper out of any solid they stand inside (a structure
   *  placed on their feet, a knockback into a trunk): a few passes
   *  settle overlapping circles, so the keeper can never be wedged. */
  function pushOutOfSolids() {
    for (let pass = 0; pass < 3; pass += 1) {
      const hit = solidAt(state.player.x, state.player.y);
      if (!hit) return;
      const dx = state.player.x - hit.x;
      const dy = state.player.y - hit.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.01) {
        // Exactly on top of the solid (a build on the keeper's own
        // feet): the radial has no direction, so step out along the
        // keeper's facing instead — the old `|| 1` fallback pushed by
        // a zero vector and left the keeper wedged forever.
        const fx = Math.cos(state.player.facing);
        const fy = Math.sin(state.player.facing);
        state.player.x = hit.x + fx * hit.r;
        state.player.y = hit.y + fy * hit.r;
      } else {
        state.player.x = hit.x + (dx / d) * hit.r;
        state.player.y = hit.y + (dy / d) * hit.r;
      }
    }
  }

  /** Move the keeper by (dx, dy) with collision: the full step first,
   *  then axis-separated (the classic wall slide), then a slide along
   *  the blocking circle's tangent — the tangent's sign follows the
   *  intended move, so even a dead-centre approach slips around the
   *  trunk instead of sticking to it. A final push-out guarantees the
   *  keeper never ends a move inside a solid. */
  function movePlayer(dx, dy) {
    const px = state.player.x;
    const py = state.player.y;
    if (!solidAt(px + dx, py + dy)) { state.player.x = px + dx; state.player.y = py + dy; return; }
    const len = Math.hypot(dx, dy);
    // Axis-separated: only an axis that actually carries the move
    // counts. A negligible component (a 0.01 px westward drift on a
    // due-north walk) used to "succeed" trivially and swallow the
    // whole step — the keeper crept at 0.6 px/s against the rock
    // instead of sliding around it, and the win-path bot starved
    // there. Below a quarter of the step, the axis is noise: skip it
    // and let the tangent slide below carry the keeper around.
    if (Math.abs(dx) >= len * 0.25 && !solidAt(px + dx, py)) { state.player.x = px + dx; return; }
    if (Math.abs(dy) >= len * 0.25 && !solidAt(px, py + dy)) { state.player.y = py + dy; return; }
    const hit = solidAt(px + dx, py + dy);
    if (hit) {
      const nx = px - hit.x;
      const ny = py - hit.y;
      const nl = Math.hypot(nx, ny) || 1;
      let tx = -ny / nl;
      let ty = nx / nl;
      if (tx * dx + ty * dy < 0) { tx = -tx; ty = -ty; }
      const len = Math.hypot(dx, dy);
      if (!solidAt(px + tx * len, py + ty * len)) {
        state.player.x = px + tx * len;
        state.player.y = py + ty * len;
        return;
      }
    }
    pushOutOfSolids();
  }

  /** A build spot is blocked when it would land inside a live tree, a
   *  rock or a memory stone — or inside another raised structure
   *  (positions are clamped to the build margin first, the same clamp
   *  placeBuilt applies). Two solid structures never share ground:
   *  their collision circles would overlap and wedge the keeper
   *  between them with no way out. Flat traps still stack on one
   *  trigger point — that is long-standing behaviour, and traps are
   *  not solid. */
  function spotBlocked(x, y, kind) {
    const cx = clamp(x, 60, ISLAND.size - 60);
    const cy = clamp(y, 60, ISLAND.size - 60);
    const r = (SOLID_STRUCTURE_RADIUS[kind] || 0) + 4;
    for (const n of state.nodes) {
      if (!n.alive) continue;
      const nr = SOLID_NODE_RADIUS[n.kind];
      if (nr === undefined) continue;
      const rr = nr + r;
      const dx = cx - n.x;
      const dy = cy - n.y;
      if (dx * dx + dy * dy < rr * rr) return true;
    }
    const sr = SOLID_STRUCTURE_RADIUS[kind];
    if (sr !== undefined) {
      for (const s of state.structures) {
        const or = SOLID_STRUCTURE_RADIUS[s.kind];
        if (or === undefined) continue;
        const rr = sr + or;
        const dx = cx - s.x;
        const dy = cy - s.y;
        if (dx * dx + dy * dy < rr * rr) return true;
      }
    }
    return false;
  }

  /** Clamp a point to the island disc (the shore), like the keeper's
   *  own edge clamp in step(). */
  function clampToIsland(x, y) {
    const d = dist(x, y, ISLAND.centre, ISLAND.centre);
    if (d <= ISLAND.edge) return { x, y };
    const scale = ISLAND.edge / d;
    return {
      x: ISLAND.centre + (x - ISLAND.centre) * scale,
      y: ISLAND.centre + (y - ISLAND.centre) * scale,
    };
  }

  /** Walk speed: Boarhide Boots +25, Stoneback Plate -10 (sprinting is a
   *  burst and is unchanged). */
  function playerWalkSpeed() {
    let speed = PLAYER.speed;
    if (hasAccessory('boots')) speed += BOOTS.speed;
    if (state.armour === 'plate') speed -= ARMOUR.plate.speedPenalty;
    return Math.max(120, speed);
  }

  /** Is the keeper standing behind this monster — on the far side of the
   *  way it faces? The crab's shell only covers its front. */
  function isBehind(wolf) {
    const dx = state.player.x - wolf.x;
    const dy = state.player.y - wolf.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    return (dx / d) * Math.cos(wolf.facing || 0) + (dy / d) * Math.sin(wolf.facing || 0) < 0;
  }

  /** Crab shell armour, applied to one landed hit. Shelled: invulnerable
   *  from the front, the back is bare. Unshelled: the Hatchet chops
   *  through the shell (full damage), other attacks glance off the front
   *  for half, the back is bare. Returns the damage that lands (0 when
   *  the shell turns the hit). */
  function crabHitDamage(crab, damage, isHatchet) {
    if (crab.kind !== 'crab') return damage;
    if (crab.mode === 'shell') return isBehind(crab) ? damage : 0;
    if (isHatchet || isBehind(crab)) return damage;
    return Math.ceil(damage / 2);
  }

  /** A crab that drops to 30% HP retracts into its shell once: 3 s,
   *  +10 HP, invulnerable from the front. Back attacks, the Hatchet from
   *  behind and poison still work, so it can never turtle forever. */
  function maybeShell(crab) {
    if (crab.kind !== 'crab' || crab.shellUsed || crab.hp <= 0) return;
    if (crab.hp > crab.maxHp * MONSTERS.crab.shellAt) return;
    crab.shellUsed = true;
    crab.mode = 'shell';
    crab.shellT = MONSTERS.crab.shellSeconds;
    crab.hp = Math.min(crab.maxHp, crab.hp + MONSTERS.crab.shellHeal);
    pushToast('The crab retracts into its shell — strike from behind!', 'warn');
  }

  /** A mimic's transformation moment: it opens its jaws, and the spot it
   *  sat on permanently becomes a real glowshroom. */
  function revealMimic(wolf) {
    if (wolf.kind !== 'mimic' || wolf.mode !== 'disguise') return;
    wolf.mode = 'reveal';
    wolf.revealT = MONSTERS.mimic.revealSeconds;
    wolf.spotted = false;
    state.mimicSpots.push({ x: wolf.x, y: wolf.y });
    pushToast('The mushroom opens its jaws — a Glimmercap Mimic!', 'warn');
    pushFloater(wolf.x, wolf.y - 30, 'Mimic!');
  }

  /** One attack's damage against a target: Beast Slayer (C3) +25% vs
   *  wolves, boars and crabs; the Hunter's Charm crits 10% of attacks
   *  for double damage. Against a boss (Grey Alpha, Hollow Warden) the
   *  Warden's Blade adds +50% and Warden's Bane (C4) adds +100% — the
   *  two stack additively (+150% together, x2.5). Returns { damage, crit }. */
  function attackDamageVs(target, base) {
    let damage = base;
    if (state.talents.slayer && (target.kind === 'wolf' || target.kind === 'alpha'
      || target.kind === 'boar' || target.kind === 'crab')) {
      damage = Math.round(damage * TALENTS.slayer.beastMult);
    }
    if (target.kind === 'alpha' || target.kind === 'warden') {
      let bossBonus = 0;
      if (state.weapon === 'blade') bossBonus += WEAPONS.blade.bossMult - 1;
      if (state.talents.bane) bossBonus += TALENTS.bane.bossMult - 1;
      if (bossBonus > 0) damage = Math.round(damage * (1 + bossBonus));
    }
    let crit = false;
    if (hasAccessory('charm') && rng() < CHARM.critChance) {
      damage *= CHARM.critMult;
      crit = true;
    }
    return { damage, crit };
  }

  /** Bench-craft cost with Efficient Hands (G2): -1 per material, min 1. */
  function craftCost(kind) {
    const base = COSTS[kind];
    if (!base) return null;
    if (!state.talents.efficient) return base;
    const out = {};
    for (const k of Object.keys(base)) out[k] = Math.max(1, base[k] - 1);
    return out;
  }

  /** Seconds until a Nightwing's next swoop: 4-6 s, +2 s when a lit
   *  campfire crackles near the keeper (it hesitates at the fire). */
  function batSwoopInterval() {
    const B = MONSTERS.bat;
    const fire = nearestLitFire(state.player.x, state.player.y);
    const hesitate = fire && fire.d <= B.fireHesitationRange ? B.fireHesitation : 0;
    return B.swoopIntervalMin + rng() * (B.swoopIntervalMax - B.swoopIntervalMin) + hesitate;
  }

  /** Melee damage with the equipped weapon (+8 while Sharp Edge is learned).
   *  'none' still swings the Hatchet when one is owned (tests and staging
   *  set tools.hatchet directly). */
  function meleeDamage() {
    const base = state.weapon === 'hatchet' ? WEAPONS.hatchet.damage
      : state.weapon === 'bow' ? WEAPONS.bow.meleeDamage
        : state.weapon === 'shiv' ? WEAPONS.shiv.damage
          : state.weapon === 'blade' ? WEAPONS.blade.damage
            : state.tools.hatchet ? WEAPONS.hatchet.damage : PLAYER.attackDamage;
    return base + (state.talents.sharp ? TALENTS.sharp.attack : 0);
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

  // -- damage / death --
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

  /** Last Stand: a lethal blow (or starving / poison at 0 health) spends
   *  itself instead of ending the run — once per run, twice with Second
   *  Wind (S4). Returns true when it fired. */
  function spendLastStand(withKnockback) {
    const maxUses = state.talents.secondwind ? 2 : 1;
    if (state.lastStandUses >= maxUses) return false;
    state.lastStandUses += 1;
    state.lastStandUsed = true;
    state.meters.health = WOLF.lastStandHealth;
    // Last Stand flares: a gold burst around the keeper and a hard
    // shake — the Ember itself throws the wolves back.
    burst(state.player.x, state.player.y, 30, 'spark', 12, { color: '#ffb347', speed: 110, up: 120 });
    state.shake = Math.max(state.shake, 8);
    if (withKnockback) {
      for (const w of state.wolves) {
        if (w.tamed) continue;
        const d = dist(w.x, w.y, state.player.x, state.player.y);
        if (d < WOLF.lastStandRadius && d > 0.01) {
          const push = WOLF.lastStandKnockback;
          // The shove never throws a wolf off the island: clamp the
          // landing spot to the shore (a wolf past the edge used to
          // stand in the sea until it chased back).
          const landed = clampToIsland(
            w.x + ((w.x - state.player.x) / d) * push,
            w.y + ((w.y - state.player.y) / d) * push,
          );
          w.x = landed.x;
          w.y = landed.y;
          w.mode = 'flee';
          w.fleeT = 2;
        }
      }
    }
    pushToast('Last Stand! The Ember flares and throws the wolves back.', 'warn');
    return true;
  }

  /** EVENT_OVER on run end, EVENT_HIT on a survived hit, 0 if ignored. */
  function damagePlayer(amount, source) {
    if (state.outcome || state.player.invulnT > 0) return 0;
    // Stoneback Plate: every hit lands 2 lighter; Warden's Plate: 4
    // lighter (never below 1).
    const reduction = state.armour === 'plate' ? ARMOUR.plate.reduction
      : state.armour === 'wardplate' ? ARMOUR.wardplate.reduction : 0;
    if (reduction > 0) amount = Math.max(1, amount - reduction);
    state.player.invulnT = 0.3;
    state.player.hitFlash = 1;
    state.meters.health -= amount;
    state.shake = 7;
    // The hit itself bursts red at the keeper — the flash alone reads
    // as a blink; the burst reads as an impact.
    burst(state.player.x, state.player.y, 22, 'spark', 5, { color: '#ff6a5e', speed: 70 });
    if (state.meters.health > 0) return EVENT_HIT;
    // Lethal hit: Last Stand spends itself.
    if (spendLastStand(true)) return EVENT_HIT;
    state.meters.health = 0;
    return lose(source === 'starved' ? 'starved' : 'slain');
  }

  /** A heavy hit knocks the keeper back and staggers them: the keeper
   *  slides away from the blow and no movement key answers while the
   *  stagger timer runs (step() applies the slide, render.js draws the
   *  circling stars). The Stoneback Plate is genuinely immune — a heavy
   *  hit on a plated keeper only ever deals damage. Returns false when
   *  the plate ate the knockback. */
  function knockPlayer(fromX, fromY, speed, stagger) {
    if (state.armour === 'plate') return false;
    const dx = state.player.x - fromX;
    const dy = state.player.y - fromY;
    const d = Math.hypot(dx, dy) || 1;
    state.player.kbVX = (dx / d) * speed;
    state.player.kbVY = (dy / d) * speed;
    state.player.kbT = Math.max(state.player.kbT, stagger);
    return true;
  }

  function killWolf(wolf) {
    const index = state.wolves.indexOf(wolf);
    if (index >= 0) state.wolves.splice(index, 1);
    // A kill bursts apart in its own colour — gold for the pack, red
    // for the Alpha, violet for the Warden.
    burst(wolf.x, wolf.y, 16, 'spark', 8, { color: wolf.kind === 'alpha' ? '#e5534b' : wolf.kind === 'warden' ? '#b678e0' : '#f2c94c', speed: 80 });
    // A boss going down shakes the screen — the island feels it.
    if (wolf.kind === 'alpha' || wolf.kind === 'warden') state.shake = Math.max(state.shake, 5);
    if (wolf.kind === 'alpha') {
      state.alphaDrivenOff = true;
      state.inventory.pelt += 1;
      state.talentPoints += 1; // boss kill pays a talent point
      state.meters.ember = clamp(state.meters.ember + WOLF.alphaEmber, 0, METERS.max);
      addScore(WOLF.alphaScore, wolf.x, wolf.y);
      pushToast('The Grey Alpha falls! +1 Grey Pelt, Ember +20', 'goal');
      return completeGoal('alpha') | EVENT_GOAL;
    }
    if (wolf.kind === 'warden') {
      state.wardenDefeated = true;
      state.wardenActive = false;
      state.inventory.heart += MONSTERS.warden.heart;
      state.inventory.wisp += MONSTERS.warden.wisp;
      state.talentPoints += 1; // boss kill pays a talent point
      addScore(MONSTERS.warden.killScore, wolf.x, wolf.y);
      pushToast(`The Hollow Warden falls! +${MONSTERS.warden.heart} Warden's Heart, +${MONSTERS.warden.wisp} wisp-lights`, 'goal');
      return EVENT_GOAL;
    }
    if (wolf.kind === 'wisp') {
      state.inventory.wisp += MONSTERS.wisp.wisp;
      addScore(MONSTERS.wisp.killScore, wolf.x, wolf.y);
      pushToast(`Mist Wisp down! +${MONSTERS.wisp.wisp} wisp-light`, 'goal');
      return 0;
    }
    if (wolf.kind === 'bat') {
      state.inventory.wing += MONSTERS.bat.wing;
      addScore(MONSTERS.bat.killScore, wolf.x, wolf.y);
      pushToast(`Nightwing down! +${MONSTERS.bat.wing} bat wing`, 'goal');
      return 0;
    }
    if (wolf.kind === 'lurker') {
      state.inventory.root += MONSTERS.lurker.root;
      addScore(MONSTERS.lurker.killScore, wolf.x, wolf.y);
      pushToast(`Rootlurker down! +${MONSTERS.lurker.root} root`, 'goal');
      return 0;
    }
    if (wolf.kind === 'spitter') {
      state.inventory.spores += MONSTERS.spitter.spores;
      addScore(MONSTERS.spitter.killScore, wolf.x, wolf.y);
      pushToast(`Spore Spitter down! +${MONSTERS.spitter.spores} spore sacs`, 'goal');
      return 0;
    }
    if (wolf.kind === 'boar') {
      state.inventory.meat += MONSTERS.boar.meat;
      state.inventory.fibre += MONSTERS.boar.fibre;
      addScore(MONSTERS.boar.killScore, wolf.x, wolf.y);
      pushToast(`Thornback Boar down! +${MONSTERS.boar.meat} meat, +${MONSTERS.boar.fibre} fibre`, 'goal');
      return 0;
    }
    if (wolf.kind === 'moth') {
      state.inventory.glowdust += MONSTERS.moth.glowdust;
      addScore(MONSTERS.moth.killScore, wolf.x, wolf.y);
      pushToast('Cinder Moth down! +1 glowdust', 'info');
      return 0;
    }
    if (wolf.kind === 'crab') {
      state.inventory.shell += MONSTERS.crab.shell;
      state.inventory.crabmeat += MONSTERS.crab.crabmeat;
      addScore(MONSTERS.crab.killScore, wolf.x, wolf.y);
      pushToast(`Stoneback Crab down! +${MONSTERS.crab.shell} shell plates, +${MONSTERS.crab.crabmeat} crab meat`, 'goal');
      return 0;
    }
    if (wolf.kind === 'mimic') {
      state.inventory.shroom += MONSTERS.mimic.shroom;
      state.inventory.fang += MONSTERS.mimic.fang;
      addScore(MONSTERS.mimic.killScore, wolf.x, wolf.y);
      pushToast(`Glimmercap Mimic down! +${MONSTERS.mimic.shroom} glowshrooms, +${MONSTERS.mimic.fang} mimic fang`, 'goal');
      return 0;
    }
    addScore(WOLF.killScore, wolf.x, wolf.y);
    return 0;
  }

  function biteDamage(wolf) {
    let damage = wolf.kind === 'alpha'
      ? WOLF.alphaDamage
      : state.day === 1 ? WOLF.damageNight1 : WOLF.damageNight2;
    if (state.meters.sanity < METERS.sanityLow) damage += WOLF.sanityLowBonus;
    if (state.armour === 'cloak') damage = Math.max(3, damage - WOLF.cloakReduction);
    return damage;
  }

  function senseRange() {
    let range = zoneAt(state.player.x, state.player.y) === 'deep' ? WOLF.senseDeep : WOLF.senseMeadow;
    if (state.meters.sanity < METERS.sanityLow) range *= WOLF.senseLowSanity;
    return range;
  }

  // -- wolves --
  function spawnWolf(kind, x, y, opts) {
    const o = opts || {};
    const stats = kind === 'boar' ? MONSTERS.boar
      : kind === 'moth' ? MONSTERS.moth
        : kind === 'lurker' ? MONSTERS.lurker
          : kind === 'spitter' ? MONSTERS.spitter
            : kind === 'wisp' ? MONSTERS.wisp
              : kind === 'bat' ? MONSTERS.bat
                : kind === 'crab' ? MONSTERS.crab
                  : kind === 'mimic' ? MONSTERS.mimic
                    : kind === 'warden' ? MONSTERS.warden : null;
    const hp = kind === 'alpha' ? WOLF.alphaHp : stats ? stats.hp : WOLF.hp;
    const mode = o.mode || (kind === 'boar' ? 'wander' : kind === 'lurker' ? 'burrowed' : kind === 'bat' ? 'circle' : kind === 'mimic' ? 'disguise' : kind === 'warden' ? 'dormant' : 'chase');
    const wolf = {
      id: nextWolfId,
      kind,
      alpha: kind === 'alpha',
      x,
      y,
      hp,
      maxHp: hp,
      mode,
      state: mode,
      facing: Math.atan2(state.player.y - y, state.player.x - x),
      hitFlash: 0,
      stareT: o.stareT || 0,
      wave: !!o.wave,
      tamed: false,
      biteT: 0,
      attackT: 0,
      fleeT: 0,
      lungeT: 2, // Alpha: s until next lunge
      lungeWindup: 0, // Alpha: telegraph before dash
      aggro: !!o.wave,
      wanderX: x,
      wanderY: y,
      wanderT: 0,
      // Boar charge state.
      windupT: 0,
      stunT: 0,
      chargeDirX: 0,
      chargeDirY: 0,
      chargeDist: 0,
      // Moth orbit / dive state.
      orbitAngle: rng() * Math.PI * 2,
      diveT: 2 + rng() * 3,
      diveTime: 0,
      // Lurker burrow / breach state (starts burrowed, mound only).
      breachT: 0,
      hitsTaken: 0,
      pounceT: 0,
      // Spitter ranged state.
      spitT: 1 + rng() * 1.5,
      // Spore Shiv poison on this monster (3 s, -3/s, ignores armour).
      poisonT: 0,
      poisonDps: 0,
      // Mist Wisp shriek state.
      shriekT: 0,
      // Nightwing swoop state: circles overhead, telegraphs, swoops,
      // then sits grounded and hittable for 1 s.
      circleT: kind === 'bat' ? batSwoopInterval() : 0,
      telegraphT: 0,
      lockX: x,
      lockY: y,
      swoopT: 0,
      swoopHit: false,
      groundedT: 0,
      // Stoneback Crab state: sidesteps (strafeDir flips every few
      // seconds), retracts into its shell once at 30% HP. The RNG draws
      // happen only for crabs, so other kinds keep their exact stream.
      strafeDir: kind === 'crab' ? (rng() < 0.5 ? -1 : 1) : 1,
      strafeT: kind === 'crab' ? 1 + rng() * 2 : 0,
      shellT: 0,
      shellUsed: false,
      // Glimmercap Mimic state: disguised as a glowshroom until a keeper
      // comes within 80 px (or strikes it); the Hunter's Charm spots it
      // ("!") at 200 px without revealing it.
      revealT: 0,
      spotted: false,
      // Warden: dormant until a keeper comes within 300 px at night; summons/sweeps/fissures; enrages below 30% HP.
      summoned: !!o.summoned, // a wisp summoned by the Warden (cap: 4 alive)
      enraged: false,
      summonStage: 0,
      summonT: 0,
      sweepT: 0, // cooldown between sweeps
      sweepTelegraph: 0, // the 0.8 s red-arc warning, counting down
      sweepDirX: 1,
      sweepDirY: 0,
      firelineT: MONSTERS.warden.firelineInterval,
      firelineTelegraph: 0, // the 0.8 s red-line warning, counting down
      fireDirX: 1,
      fireDirY: 0,
      fireLockX: x,
      fireLockY: y,
      homeX: x, // the Warden's home is wherever it arrived, not a fixed point
      homeY: y,
    };
    nextWolfId += 1;
    state.wolves.push(wolf);
    return wolf;
  }

  function spawnWave() {
    if (state.wardenActive) {
      state.waveDelayed = true;
      return;
    }
    const night = state.day;
    let count = night === 1 ? 2 : Math.min(2 + night, 5);
    if (state.signalBuilt) {
      count += 2;
      state.finalWave = true;
      state.rescuePending = true;
    }
    for (let i = 0; i < count; i += 1) {
      const angle = rng() * Math.PI * 2;
      // Night 1 only: spawn 520-620 px out, at the screen edge, so the
      // 7 s stare is a visible standoff instead of an off-screen ambush.
      const radius = night === 1 ? 620 - rng() * 100
        : WOLF.spawnRadiusMin + rng() * (WOLF.spawnRadiusMax - WOLF.spawnRadiusMin);
      spawnWolf('wolf', state.player.x + Math.cos(angle) * radius, state.player.y + Math.sin(angle) * radius,
        { mode: 'stare', stareT: WOLF.stareSeconds, wave: true });
    }
    // The Grey Alpha no longer rides in with the wave: it arrives later
    // in the night, at a random time and place (see bossDirector). The
    // wave is wolves only, so the banner counts wolves only.
    // Cinder Moths gather at the nearest firelight from night 1: a small
    // swarm on night 1 (the night must stay winnable), a full swarm later.
    // No fire, no moths.
    let moths = 0;
    const fire = nearestLitFire(state.player.x, state.player.y);
    if (fire) {
      moths = night === 1 ? MONSTERS.moth.night1Count
        : MONSTERS.moth.swarmMin + Math.floor(rng() * (MONSTERS.moth.swarmMax - MONSTERS.moth.swarmMin + 1));
      for (let i = 0; i < moths; i += 1) {
        const angle = rng() * Math.PI * 2;
        const radius = 80 + rng() * 70;
        spawnWolf('moth', fire.fire.x + Math.cos(angle) * radius, fire.fire.y + Math.sin(angle) * radius,
          { mode: 'chase', wave: true });
      }
    }
    // Night 2+ in the Wildwood or the Deep Isle: Mist Wisps drift in with
    // the wave. Night 1 stays winnable — no wisps before night 2.
    let wisps = 0;
    let bats = 0;
    if (night >= 2) {
      const zone = zoneAt(state.player.x, state.player.y);
      if (zone === 'wildwood' || zone === 'deep') {
        wisps = night === 2 ? MONSTERS.wisp.waveNight2 : MONSTERS.wisp.waveLater;
        for (let i = 0; i < wisps; i += 1) {
          const angle = rng() * Math.PI * 2;
          const radius = WOLF.spawnRadiusMin + rng() * (WOLF.spawnRadiusMax - WOLF.spawnRadiusMin);
          spawnWolf('wisp', state.player.x + Math.cos(angle) * radius, state.player.y + Math.sin(angle) * radius,
            { mode: 'chase', wave: true });
        }
      }
      // Nightwings only hunt the Deep Isle: the keeper must choose to go there.
      if (zone === 'deep') {
        bats = night === 2 ? MONSTERS.bat.waveNight2 : MONSTERS.bat.waveLater;
        for (let i = 0; i < bats; i += 1) {
          const angle = rng() * Math.PI * 2;
          const radius = WOLF.spawnRadiusMin + rng() * (WOLF.spawnRadiusMax - WOLF.spawnRadiusMin);
          spawnWolf('bat', state.player.x + Math.cos(angle) * radius, state.player.y + Math.sin(angle) * radius,
            { mode: 'circle', wave: true });
        }
      }
    }
    const wolfTotal = count;
    const mothNote = moths > 0 ? ` + ${moths} moths by the fire` : '';
    const wispNote = wisps > 0 ? ` + ${wisps} wisps` : '';
    const batNote = bats > 0 ? ` + ${bats} nightwings` : '';
    state.banner = {
      text: state.signalBuilt
        ? `The final wave comes for your light — ${wolfTotal} wolves${mothNote}${wispNote}${batNote}!`
        : `Night ${night} — ${wolfTotal} ${wolfTotal === 1 ? 'wolf' : 'wolves'}${mothNote}${wispNote}${batNote}`,
      sub: state.signalBuilt ? 'Hold until dawn with the flame lit.'
        : night === 1 ? 'Stay by the fire — they fear the light.'
          : 'The fire keeps them back. The Alpha does not care.',
      t: 0,
      dur: 4,
    };
    if (night === 1 && !state.signalBuilt) {
      pushToast('Wolves! Click one to strike — or stand by the fire.', 'warn');
    }
  }

  /** Random boss refresh: both bosses arrive at a random time and place
   *  in the night, with a 2 s roar + red-marker warning first. Spots are
   *  picked far from the keeper, the spawn point and any lit fire, so the
   *  arrival is a hunt, never an ambush on the doorstep — and the two
   *  bosses can never land on the keeper together: their arrivals are
   *  kept 30 s apart and their spots 600 px apart (see scheduleWarden /
   *  pickWardenSpot), and either one skips the night if it cannot fit
   *  before dawn. */
  function bossSpotClear(x, y) {
    if (dist(x, y, state.player.x, state.player.y) < 300) return false;
    if (dist(x, y, SPAWN.x, SPAWN.y) < 350) return false;
    const fire = nearestLitFire(x, y);
    if (fire && dist(x, y, fire.fire.x, fire.fire.y) < 250) return false;
    // Never inside a tree or a rock, and never on top of the other boss —
    // alive now, or already booked to arrive (its picked spot).
    for (const n of state.nodes) {
      if (!n.alive || (n.kind !== 'tree' && n.kind !== 'rock')) continue;
      if (dist(x, y, n.x, n.y) < 45) return false;
    }
    for (const w of state.wolves) {
      if ((w.kind === 'alpha' || w.kind === 'warden') && dist(x, y, w.x, w.y) < 500) return false;
    }
    if (state.alphaSpot && dist(x, y, state.alphaSpot.x, state.alphaSpot.y) < 500) return false;
    if (state.wardenSpot && dist(x, y, state.wardenSpot.x, state.wardenSpot.y) < 500) return false;
    return true;
  }

  /** A random Alpha arrival point: 550-950 px from the keeper, inside
   *  the island. Best fallback: the clearest ring point tried, so the
   *  old 700 px ring is only ever a last resort, never water. */
  function pickAlphaSpot() {
    let best = null;
    let bestScore = -1;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 550 + rng() * 400;
      const x = state.player.x + Math.cos(angle) * radius;
      const y = state.player.y + Math.sin(angle) * radius;
      if (dist(x, y, ISLAND.centre, ISLAND.centre) > ISLAND.edge - 50) continue;
      if (bossSpotClear(x, y)) return { x, y };
      const score = dist(x, y, state.player.x, state.player.y);
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
    if (best) return best;
    const angle = rng() * Math.PI * 2;
    return { x: state.player.x + Math.cos(angle) * 700, y: state.player.y + Math.sin(angle) * 700 };
  }

  /** A random Warden arrival point: anywhere in the Deep Isle ring
   *  (1380-1540 px from the island centre), at least 600 px from a live
   *  Alpha — the two bosses never land together. Falls back to the old
   *  fixed point if no clear spot. */
  function pickWardenSpot() {
    const alpha = state.wolves.find((w) => w.kind === 'alpha');
    let best = null;
    let bestScore = -1;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 1380 + rng() * 160;
      const x = ISLAND.centre + Math.cos(angle) * radius;
      const y = ISLAND.centre + Math.sin(angle) * radius;
      if (zoneAt(x, y) !== 'deep') continue;
      const score = dist(x, y, state.player.x, state.player.y);
      if (score > bestScore) { bestScore = score; best = { x, y }; }
      if (!bossSpotClear(x, y)) continue;
      if (alpha && dist(x, y, alpha.x, alpha.y) < 600) continue;
      return { x, y };
    }
    if (best) return best;
    return { x: MONSTERS.warden.spawnX, y: MONSTERS.warden.spawnY };
  }

  /** Spawn the Grey Alpha at its picked spot, in the 7 s staring
   *  standoff — the same arrival the old wave gave it, just later. */
  function spawnAlphaNow() {
    const spot = state.alphaSpot || pickAlphaSpot();
    state.alphaSpot = null;
    state.alphaAt = 0;
    state.alphaWarned = false;
    state.bossWarn = null;
    spawnWolf('alpha', spot.x, spot.y, { mode: 'stare', stareT: WOLF.stareSeconds, wave: true });
  }

  /** Spawn the Hollow Warden at its picked spot, dormant until a keeper
   *  comes within 300 px at night — same as the old fixed point. */
  function spawnWardenNow() {
    const spot = state.wardenSpot || pickWardenSpot();
    state.wardenSpot = null;
    state.wardenAt = 0;
    state.wardenWarned = false;
    state.bossWarn = null;
    state.wardenSpawned = true;
    spawnWolf('warden', spot.x, spot.y, { mode: 'dormant' });
  }

  /** Schedule the night's Alpha: one per night from night 2, arriving
   *  10-70 s after dusk (dusk + night last 80 s, so it always lands
   *  while it is dark). Too late in the night to fit: skip, next night. */
  function scheduleAlpha() {
    if (state.day < 2 || state.alphaNight === state.day) return;
    if (state.wolves.some((w) => w.kind === 'alpha')) return;
    const at = state.elapsed + 10 + rng() * 60;
    if (at - state.elapsed > 160 - state.timeSeconds - 2) return;
    state.alphaNight = state.day;
    state.alphaSpot = pickAlphaSpot();
    state.alphaAt = at;
    state.alphaWarned = false;
  }

  /** Schedule the Warden: once per run, night 3+, arriving 10-55 s into
   *  the night (the night lasts 65 s). Never while a final-wave defence
   *  is running — the rescue path never needs the fight. Kept apart
   *  from the Alpha in time (never within 30 s of its arrival) and in
   *  space (never within 600 px of it, see pickWardenSpot): the two
   *  bosses can never land on the keeper together. Too late in the
   *  night to fit: skip, next night. */
  function scheduleWarden() {
    if (state.day < 3 || state.wardenSpawned || state.wardenDefeated) return;
    if (state.finalWave || state.rescuePending) return;
    if (state.wardenAt > 0) return;
    if (state.phase !== 'night') return;
    let at = state.elapsed + 10 + rng() * 45;
    if (state.alphaAt > 0 && at < state.alphaAt + 30) at = state.alphaAt + 30 + rng() * 10;
    if (at - state.elapsed > 160 - state.timeSeconds - 2) return;
    state.wardenSpot = pickWardenSpot();
    state.wardenAt = at;
    state.wardenWarned = false;
  }

  /** Fire the 2 s warning for a boss: a roar (EVENT_BOSS), a red marker
   *  at the arrival point, and a toast naming it. */
  function warnBoss(kind, spot) {
    state.bossWarn = { kind, x: spot.x, y: spot.y, t: 2 };
    if (kind === 'alpha') {
      pushToast('A roar splits the night — the Grey Alpha approaches!', 'warn');
    } else {
      pushToast('Something stirs in the deepest Deep Isle…', 'warn');
    }
    return EVENT_BOSS;
  }

  /** The keeper may have walked onto the picked spot since dusk: if it
   *  is no longer clear when the warning is due, pick a fresh one. */
  function recheckSpot(kind) {
    const key = kind === 'alpha' ? 'alphaSpot' : 'wardenSpot';
    const spot = state[key];
    state[key] = null; // keep the check from tripping on its own spot
    state[key] = spot && bossSpotClear(spot.x, spot.y) ? spot
      : kind === 'alpha' ? pickAlphaSpot() : pickWardenSpot();
  }

  /** Per-tick boss director: schedule, warn 2 s early, spawn on time,
   *  and drop any pending arrival when daylight returns. */
  function bossDirector(dt) {
    const dark = state.phase === 'dusk' || state.phase === 'night';
    if (!dark) {
      state.alphaAt = 0;
      state.alphaSpot = null;
      state.alphaWarned = false;
      state.wardenAt = 0;
      state.wardenSpot = null;
      state.wardenWarned = false;
      state.bossWarn = null;
      return 0;
    }
    let events = 0;
    if (state.bossWarn) {
      state.bossWarn.t -= dt;
      if (state.bossWarn.t <= 0) state.bossWarn = null;
    }
    // The Alpha: one per night from night 2.
    const alphaAlive = state.wolves.some((w) => w.kind === 'alpha');
    if (state.day >= 2 && !alphaAlive && state.alphaAt === 0 && state.alphaNight !== state.day) {
      scheduleAlpha();
    }
    if (state.alphaAt > 0 && !state.alphaWarned && state.elapsed >= state.alphaAt - 2) {
      recheckSpot('alpha');
      state.alphaWarned = true;
      events |= warnBoss('alpha', state.alphaSpot);
    }
    if (state.alphaAt > 0 && state.elapsed >= state.alphaAt) spawnAlphaNow();
    // The Warden: once per run, night 3+. scheduleWarden keeps it apart
    // from the Alpha in time and space, and skips the night if it cannot
    // fit before dawn.
    if (state.phase === 'night' && !state.wardenSpawned && !state.wardenDefeated
      && !state.finalWave && !state.rescuePending && state.wardenAt === 0) {
      scheduleWarden();
    }
    if (state.wardenAt > 0 && !state.wardenWarned && state.elapsed >= state.wardenAt - 2) {
      // A signal-fire defence started since scheduling: stand down, the
      // rescue path never needs this fight.
      if (state.finalWave || state.rescuePending) {
        state.wardenAt = 0;
        state.wardenSpot = null;
        state.wardenWarned = false;
      } else {
        recheckSpot('warden');
        state.wardenWarned = true;
        events |= warnBoss('warden', state.wardenSpot);
      }
    }
    if (state.wardenAt > 0 && state.elapsed >= state.wardenAt) {
      if (state.finalWave || state.rescuePending) {
        state.wardenAt = 0;
        state.wardenSpot = null;
        state.wardenWarned = false;
        state.bossWarn = null;
      } else spawnWardenNow();
    }
    return events;
  }

  /** Daytime ambient boars: one spawns near the Wildwood edge (1200-1350 px
   *  from the centre — never near the keeper's spawn point) while the cap
   *  allows. Day 1 caps at 2. */
  function spawnBoarAmbient() {
    const B = MONSTERS.boar;
    const cap = state.day === 1 ? B.day1Cap : B.cap;
    let boars = 0;
    for (const w of state.wolves) if (w.kind === 'boar') boars += 1;
    if (boars >= cap) return;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = B.spawnRingMin + rng() * (B.spawnRingMax - B.spawnRingMin);
      const x = ISLAND.centre + Math.cos(angle) * radius;
      const y = ISLAND.centre + Math.sin(angle) * radius;
      if (dist(x, y, state.player.x, state.player.y) < 450) continue;
      spawnWolf('boar', x, y, { mode: 'wander' });
      return;
    }
  }

  /** Day-2+ Wildwood ambient monsters: lurkers and spitters spawn in the
   *  Wildwood ring (850-1275 px from the centre), never near the keeper,
   *  capped at 2 each. Day 1 stays untouched, so night 1 stays winnable. */
  function spawnWildwoodAmbient(kind) {
    const M = MONSTERS[kind];
    let count = 0;
    for (const w of state.wolves) if (w.kind === kind) count += 1;
    if (count >= M.cap) return;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = M.spawnRingMin + rng() * (M.spawnRingMax - M.spawnRingMin);
      const x = ISLAND.centre + Math.cos(angle) * radius;
      const y = ISLAND.centre + Math.sin(angle) * radius;
      if (dist(x, y, state.player.x, state.player.y) < 450) continue;
      spawnWolf(kind, x, y, kind === 'lurker' ? { mode: 'burrowed' } : { mode: 'chase' });
      return;
    }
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

  /** Fire ring shrinks as the Ember starves: 240 px at Ember >= 50, 160 below 50, 120 below 25. */
  function fireRing() {
    if (state.finalWave) return 120;
    const e = state.meters.ember;
    return e >= 50 ? WOLF.fireKeepAway : e >= 25 ? 160 : 120;
  }

  /** Wolves never enter the fire ring: inside it they turn away; outside, their step slides along it. */
  function applyFireKeepAway(wolf, nx, ny) {
    if (wolf.kind === 'alpha') return { x: nx, y: ny };
    const ring = fireRing();
    const found = nearestLitFire(wolf.x, wolf.y);
    // No fire nearby: the fences still hold (the Alpha skips both).
    if (!found) return fenceKeepAway(nx, ny);
    const { fire } = found;
    const dNow = dist(wolf.x, wolf.y, fire.x, fire.y);
    if (dNow < ring) {
      const away = moveToward(wolf, wolf.x + (wolf.x - fire.x), wolf.y + (wolf.y - fire.y), wolfSpeed(wolf), 1 / 60);
      return away;
    }
    const dNext = dist(nx, ny, fire.x, fire.y);
    if (dNext >= ring) return fenceKeepAway(nx, ny);
    const dx = nx - fire.x;
    const dy = ny - fire.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return fenceKeepAway(fire.x + (dx / len) * ring, fire.y + (dy / len) * ring);
  }

  /** Fences (Batch C): a wolf never steps within 120 px of a fence post —
   *  its step slides along the post's circle, exactly like the fire ring.
   *  The Grey Alpha ignores fences, as it ignores fire. */
  function fenceKeepAway(nx, ny) {
    for (const s of state.structures) {
      if (s.kind !== 'fence') continue;
      const dNext = dist(nx, ny, s.x, s.y);
      if (dNext >= BUILD.fenceKeepAway) continue;
      const dx = nx - s.x;
      const dy = ny - s.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      nx = s.x + (dx / len) * BUILD.fenceKeepAway;
      ny = s.y + (dy / len) * BUILD.fenceKeepAway;
    }
    return { x: nx, y: ny };
  }

  /** A spike trap springs on the first monster to step on it. Returns true
   *  when a trap sprang (the monster may have died from it). A reinforced
   *  trap (Batch C) is the same trip, twice the bite — 60 damage. */
  function checkTrap(wolf) {
    for (let i = state.structures.length - 1; i >= 0; i -= 1) {
      const s = state.structures[i];
      if (s.kind !== 'trap' && s.kind !== 'rtrap') continue;
      const trigger = s.kind === 'rtrap' ? BUILD.rtrapTrigger : WOLF.trapTrigger;
      if (dist(wolf.x, wolf.y, s.x, s.y) < trigger) {
        state.structures.splice(i, 1);
        const dmg = s.kind === 'rtrap' ? BUILD.rtrapDamage : WOLF.trapDamage;
        wolf.hp -= dmg;
        wolf.hitFlash = 1;
        maybeShell(wolf); // a trap can drive a crab into its shell too
        pushToast(s.kind === 'rtrap' ? 'A reinforced trap springs! 60 damage.' : 'A spike trap springs!', 'info');
        if (wolf.hp <= 0) killWolf(wolf);
        return true;
      }
    }
    return false;
  }

  /** Thornback Boar: grazes slowly; within 260 px it paws the ground 0.8 s,
   *  then charges straight. A charge that hits a tree, a rock or the shore
   *  stuns it for 1.5 s; it gives up past 400 px. Charges by day only. */
  function updateBoar(wolf, dt, harmless) {
    const B = MONSTERS.boar;
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    const canCharge = !harmless && (state.phase === 'day' || state.phase === 'dusk');

    if (wolf.mode === 'stun') {
      wolf.stunT -= dt;
      if (wolf.stunT <= 0) wolf.mode = 'wander';
      return 0;
    }
    if (wolf.mode === 'windup') {
      wolf.windupT -= dt;
      if (!canCharge || dp > B.stopRange) { wolf.mode = 'wander'; return 0; }
      if (wolf.windupT <= 0) {
        const d = dp || 1;
        wolf.chargeDirX = (state.player.x - wolf.x) / d;
        wolf.chargeDirY = (state.player.y - wolf.y) / d;
        wolf.chargeDist = 0;
        wolf.mode = 'charge';
      }
      return 0;
    }
    if (wolf.mode === 'charge') {
      const stepLen = B.chargeSpeed * dt;
      const nx = wolf.x + wolf.chargeDirX * stepLen;
      const ny = wolf.y + wolf.chargeDirY * stepLen;
      wolf.chargeDist += stepLen;
      let hit = dist(nx, ny, ISLAND.centre, ISLAND.centre) > ISLAND.edge - 20;
      if (!hit) {
        for (const n of state.nodes) {
          if (!n.alive || (n.kind !== 'tree' && n.kind !== 'rock')) continue;
          if (dist(nx, ny, n.x, n.y) < 30) { hit = true; break; }
        }
      }
      wolf.x = nx;
      wolf.y = ny;
      if (hit) {
        wolf.mode = 'stun';
        wolf.stunT = B.stun;
        return 0;
      }
      checkTrap(wolf);
      if (!state.wolves.includes(wolf)) return 0;
      const dp2 = dist(wolf.x, wolf.y, state.player.x, state.player.y);
      if (dp2 < 55 && wolf.biteT <= 0) {
        wolf.biteT = WOLF.biteCooldown;
        wolf.mode = 'wander';
        // A charge that connects knocks the keeper back and staggers
        // them (knockPlayer). The Stoneback Plate is genuinely immune:
        // knockPlayer returns false for a plated keeper, and the charge
        // only ever deals damage.
        const ev = damagePlayer(B.chargeDamage, 'boar');
        if (ev !== 0) knockPlayer(wolf.x, wolf.y, KNOCKBACK.boar.speed, KNOCKBACK.boar.stagger);
        return ev;
      }
      if (wolf.chargeDist > B.chargeMaxDist || dp2 > B.stopRange) wolf.mode = 'wander';
      return 0;
    }
    // Wander / graze; a close keeper by day triggers the windup.
    // Boarhide Boots stretch the windup 0.3 s — more time to sidestep.
    if (canCharge && dp <= B.senseRange) {
      wolf.mode = 'windup';
      wolf.windupT = B.windup + telegraphBonus();
      return 0;
    }
    wolf.wanderT -= dt;
    if (wolf.wanderT <= 0) {
      wolf.wanderT = 2 + rng() * 3;
      wolf.wanderX = clamp(wolf.x + (rng() - 0.5) * 240, 60, ISLAND.size - 60);
      wolf.wanderY = clamp(wolf.y + (rng() - 0.5) * 240, 60, ISLAND.size - 60);
    }
    const next = moveToward(wolf, wolf.wanderX, wolf.wanderY, B.walkSpeed, dt);
    wolf.x = next.x;
    wolf.y = next.y;
    checkTrap(wolf);
    return 0;
  }

  /** Cinder Moth: orbits the nearest firelight (or the keeper, with no
   *  fire), and takes turns diving to peck. One hit kills one. */
  function updateMoth(wolf, dt, harmless) {
    const MO = MONSTERS.moth;
    const found = nearestLitFire(wolf.x, wolf.y);
    const ax = found ? found.fire.x : state.player.x;
    const ay = found ? found.fire.y : state.player.y;

    if (wolf.mode === 'dive') {
      wolf.diveTime -= dt;
      const next = moveToward(wolf, state.player.x, state.player.y, MO.flySpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
      if (dp < 50 && wolf.biteT <= 0) {
        wolf.biteT = WOLF.biteCooldown;
        wolf.mode = 'chase';
        wolf.diveT = MO.diveIntervalMin + rng() * (MO.diveIntervalMax - MO.diveIntervalMin);
        return damagePlayer(MO.peckDamage, 'moth');
      }
      if (wolf.diveTime <= 0 || dp > 320) {
        wolf.mode = 'chase';
        wolf.diveT = MO.diveIntervalMin + rng() * (MO.diveIntervalMax - MO.diveIntervalMin);
      }
      return 0;
    }

    // Orbit the anchor; the dive timer only runs in a real game.
    wolf.orbitAngle += dt * MO.orbitSpeed;
    const ox = ax + Math.cos(wolf.orbitAngle) * MO.orbitRadius;
    const oy = ay + Math.sin(wolf.orbitAngle) * MO.orbitRadius;
    const next = moveToward(wolf, ox, oy, MO.flySpeed, dt);
    wolf.x = next.x;
    wolf.y = next.y;
    if (!harmless) {
      wolf.diveT -= dt;
      const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
      // The Lure Lamp holds the moths: they orbit the light and never dive.
      // Only while it is actually worn — an owned lamp put away (two
      // accessories fit) holds nothing.
      if (wolf.diveT <= 0 && dp < MO.diveRange && !hasAccessory('lamp')) {
        wolf.mode = 'dive';
        wolf.diveTime = MO.diveSeconds;
      } else if (wolf.diveT <= 0) {
        wolf.diveT = 1 + rng() * 2;
      }
    }
    return 0;
  }

  /** Rootlurker: burrowed it is only a dirt mound, crawling slowly
   *  underground (never on the minimap). Inside 180 px it breaches — a
   *  0.5 s warning ring, then a fast pounce. Two hits while surfaced and
   *  it digs in and relocates to ambush again; it will not breach within
   *  200 px of a lit fire. Hitting the mound itself just makes it scoot. */
  function updateLurker(wolf, dt, harmless) {
    const L = MONSTERS.lurker;
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    const nearFire = nearestLitFire(wolf.x, wolf.y);
    const fireClose = nearFire && nearFire.d < L.fireKeepAway;

    if (wolf.mode === 'breach') {
      wolf.breachT -= dt;
      if (wolf.breachT <= 0) {
        wolf.mode = 'chase';
        wolf.pounceT = 2;
        wolf.hitsTaken = 0;
      }
      return 0;
    }
    if (wolf.mode === 'chase') {
      wolf.pounceT -= dt;
      const next = moveToward(wolf, state.player.x, state.player.y, L.pounceSpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      checkTrap(wolf);
      if (!state.wolves.includes(wolf)) return 0;
      if (dp < 60 && wolf.biteT <= 0) {
        wolf.biteT = WOLF.biteCooldown;
        return damagePlayer(L.pounceDamage, 'lurker');
      }
      if (wolf.pounceT <= 0 || dp > L.surfacedGiveUp) {
        reburrowLurker(wolf);
      }
      return 0;
    }
    // Burrowed: crawl slowly toward the keeper, never breaching by a fire —
    // and never crawling onto a keeper it will not breach at.
    if (!(dp <= L.breachRange && fireClose)) {
      const next = moveToward(wolf, state.player.x, state.player.y, L.burrowSpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
    }
    if (!harmless && dp <= L.breachRange && !fireClose) {
      wolf.mode = 'breach';
      wolf.breachT = L.breachWarn;
    }
    return 0;
  }

  /** Dig in again and relocate to a fresh ambush spot in the Wildwood. */
  function reburrowLurker(wolf) {
    wolf.mode = 'burrowed';
    wolf.hitsTaken = 0;
    wolf.pounceT = 0;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 300 + rng() * 200;
      const x = clamp(state.player.x + Math.cos(angle) * radius, 60, ISLAND.size - 60);
      const y = clamp(state.player.y + Math.sin(angle) * radius, 60, ISLAND.size - 60);
      if (zoneAt(x, y) !== 'wildwood') continue;
      wolf.x = x;
      wolf.y = y;
      return;
    }
    // No Wildwood spot found: stay where it is, still burrowed.
  }

  /** Spore Spitter: keeps 220-300 px, retreating while it spits arcing
   *  spore shots; a shot landing leaves a 3 s poison cloud. Closer than
   *  120 px it panics and flees — it never fights in melee. */
  function updateSpitter(wolf, dt, harmless) {
    const S = MONSTERS.spitter;
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    let next;
    if (dp < S.fleeRange) {
      // Panic: run straight away from the keeper, no spitting.
      next = moveToward(wolf, wolf.x + (wolf.x - state.player.x), wolf.y + (wolf.y - state.player.y), S.fleeSpeed, dt);
      wolf.mode = 'flee';
    } else if (dp < S.spitRangeMin) {
      // Too close to spit comfortably: back away to range.
      next = moveToward(wolf, wolf.x + (wolf.x - state.player.x), wolf.y + (wolf.y - state.player.y), S.moveSpeed, dt);
      wolf.mode = 'chase';
    } else if (dp > S.spitRangeMax) {
      next = moveToward(wolf, state.player.x, state.player.y, S.moveSpeed, dt);
      wolf.mode = 'chase';
    } else {
      // In range: hold ground and spit.
      next = { x: wolf.x, y: wolf.y };
      wolf.mode = 'chase';
    }
    wolf.x = next.x;
    wolf.y = next.y;
    checkTrap(wolf);
    if (!state.wolves.includes(wolf)) return 0;
    if (!harmless && dp >= S.spitRangeMin && dp <= S.spitRangeMax) {
      wolf.spitT -= dt;
      if (wolf.spitT <= 0) {
        wolf.spitT = S.spitInterval;
        state.shots.push({
          x: wolf.x, y: wolf.y, ox: wolf.x, oy: wolf.y,
          tx: state.player.x, ty: state.player.y, // locked where the keeper stood
          t: 0, dur: S.shotTravel,
        });
      }
    } else {
      wolf.spitT = Math.max(wolf.spitT, 0.5);
    }
    return 0;
  }

  /** Mist Wisp: a flying sanity-drainer. It drifts in a straight line
   *  (trees and rocks do not block it) at 160; inside 150 px of the keeper
   *  it drains 2 sanity/s and never bites. At sanity 0 it shrieks for
   *  -10 health, once per 8 s so it cannot chain-kill. A lit fire within
   *  150 px — or the Lure Lamp within 200 px of the keeper — makes it
   *  retreat, and while it retreats it does not drain. Killable by melee
   *  and by bow arrows. */
  function updateWisp(wolf, dt, harmless) {
    const W = MONSTERS.wisp;
    if (wolf.shriekT > 0) wolf.shriekT -= dt;
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    if (harmless) {
      const next = moveToward(wolf, state.player.x, state.player.y, W.driftSpeed * 0.5, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      return 0;
    }
    const fire = nearestLitFire(wolf.x, wolf.y);
    const torchLit = state.tools.torch;
    // A 30 px hysteresis margin: the wisp retreats until it is clearly
    // outside the fire / lamp radius instead of hovering on the boundary
    // (and on the edge of its 150 px drain range) and oscillating.
    const fireFlee = W.fireFleeRange + 30;
    const lampRepel = W.lampRepelRange + 30;
    let flee = false;
    let fx = 1; // fallback: due east, when the wisp sits exactly on the light
    let fy = 0;
    if (fire && fire.d < fireFlee) {
      // Flee the fire itself.
      if (fire.d > 0.01) {
        fx = (wolf.x - fire.fire.x) / fire.d;
        fy = (wolf.y - fire.fire.y) / fire.d;
      }
      flee = true;
    } else if (torchLit && dp < fireFlee) {
      // A torch-lit keeper is firelight too.
      if (dp > 0.01) {
        fx = (wolf.x - state.player.x) / dp;
        fy = (wolf.y - state.player.y) / dp;
      }
      flee = true;
    } else if (hasAccessory('lamp') && dp < lampRepel) {
      // The Lure Lamp repels it within 200 px of the keeper.
      if (dp > 0.01) {
        fx = (wolf.x - state.player.x) / dp;
        fy = (wolf.y - state.player.y) / dp;
      }
      flee = true;
    }
    if (flee) {
      const next = moveToward(wolf, wolf.x + fx * 100, wolf.y + fy * 100, W.driftSpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      return 0;
    }
    // Drift straight at the keeper, through trees and rocks alike.
    const next = moveToward(wolf, state.player.x, state.player.y, W.driftSpeed, dt);
    wolf.x = next.x;
    wolf.y = next.y;
    const dp2 = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    if (dp2 < W.drainRange) {
      state.meters.sanity = clamp(state.meters.sanity - W.drainSanity * sanityDrainMult() * dt, 0, METERS.max);
      if (state.meters.sanity <= 0 && wolf.shriekT <= 0) {
        wolf.shriekT = W.shriekCooldown;
        // The Warden's Plate makes the keeper immune to the shriek: it
        // still cries out, but no damage lands while the plate is worn.
        if (state.armour === 'wardplate') {
          pushToast('The wisp shrieks — the Warden\'s Plate turns it aside!', 'info');
          return 0;
        }
        pushToast('The wisp shrieks as your mind empties!', 'warn');
        return damagePlayer(W.shriekDamage, 'wisp');
      }
    }
    return 0;
  }

  /** Nightwing: circles high overhead (unhittable), locks on with a 0.6 s
   *  red-line telegraph, swoops down at 420 dealing 9 on a pass-through,
   *  then sits grounded and hittable for 1 s before climbing back up.
   *  Near a lit campfire its swoop interval is +2 s. */
  function updateBat(wolf, dt, harmless) {
    const B = MONSTERS.bat;
    if (harmless) {
      // Title backdrop: circle overhead, never swoop.
      wolf.orbitAngle += dt * (B.circleSpeed / B.circleRadius);
      const ox = state.player.x + Math.cos(wolf.orbitAngle) * B.circleRadius;
      const oy = state.player.y + Math.sin(wolf.orbitAngle) * B.circleRadius;
      const next = moveToward(wolf, ox, oy, B.circleSpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      return 0;
    }
    if (wolf.mode === 'circle') {
      wolf.orbitAngle += dt * (B.circleSpeed / B.circleRadius);
      const ox = state.player.x + Math.cos(wolf.orbitAngle) * B.circleRadius;
      const oy = state.player.y + Math.sin(wolf.orbitAngle) * B.circleRadius;
      const next = moveToward(wolf, ox, oy, B.circleSpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      wolf.circleT -= dt;
      if (wolf.circleT <= 0) {
        wolf.mode = 'telegraph';
        // Boarhide Boots stretch the telegraph 0.3 s — more time to dodge.
        wolf.telegraphT = B.telegraph + telegraphBonus();
        wolf.lockX = state.player.x;
        wolf.lockY = state.player.y;
      }
      return 0;
    }
    if (wolf.mode === 'telegraph') {
      wolf.telegraphT -= dt;
      if (wolf.telegraphT <= 0) {
        wolf.mode = 'swoop';
        wolf.swoopT = 0;
        wolf.swoopHit = false;
      }
      return 0;
    }
    if (wolf.mode === 'swoop') {
      wolf.swoopT += dt;
      const next = moveToward(wolf, wolf.lockX, wolf.lockY, B.swoopSpeed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      if (!wolf.swoopHit && dist(wolf.x, wolf.y, state.player.x, state.player.y) < 55) {
        wolf.swoopHit = true;
        const events = damagePlayer(B.swoopDamage, 'bat');
        const dLock = dist(wolf.x, wolf.y, wolf.lockX, wolf.lockY);
        if (dLock < 40 || wolf.swoopT > 1.5) {
          wolf.mode = 'grounded';
          wolf.groundedT = B.groundedSeconds;
        }
        return events;
      }
      if (dist(wolf.x, wolf.y, wolf.lockX, wolf.lockY) < 40 || wolf.swoopT > 1.5) {
        wolf.mode = 'grounded';
        wolf.groundedT = B.groundedSeconds;
      }
      return 0;
    }
    if (wolf.mode === 'grounded') {
      // Hittable on the ground for 1 s, then it climbs back up to circle.
      wolf.groundedT -= dt;
      if (wolf.groundedT <= 0) {
        wolf.mode = 'circle';
        wolf.circleT = batSwoopInterval();
      }
      return 0;
    }
    // Any other mode (e.g. a staged 'stare'): fall back to circling.
    wolf.mode = 'circle';
    wolf.circleT = batSwoopInterval();
    return 0;
  }

  /** Stoneback Crab: a slow armoured tank that sidesteps — it closes
   *  distance in arcs, mostly sideways, flipping its strafe every few
   *  seconds — and claws at 11 inside 90 px. At 30% HP it retracts into
   *  its shell for 3 s (see maybeShell): still, silent, front-armoured. */
  function updateCrab(wolf, dt, harmless) {
    const C = MONSTERS.crab;
    if (wolf.mode === 'shell') {
      wolf.shellT -= dt;
      if (wolf.shellT <= 0) wolf.mode = 'wander';
      return 0;
    }
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    if (harmless || !(wolf.aggro || dp <= C.senseRange)) {
      // Idle on the shore: a slow sideways drift, claws tucked.
      wolf.strafeT -= dt;
      if (wolf.strafeT <= 0) {
        wolf.strafeT = 2 + rng() * 2;
        wolf.strafeDir = -wolf.strafeDir;
      }
      const nx = clamp(wolf.x + wolf.strafeDir * C.speed * 0.4 * dt, 60, ISLAND.size - 60);
      wolf.x = nx;
      return 0;
    }
    // Strafe in: mostly sideways, slowly closing — an arc, not a charge.
    wolf.strafeT -= dt;
    if (wolf.strafeT <= 0) {
      wolf.strafeT = 2 + rng() * 1.5;
      wolf.strafeDir = -wolf.strafeDir;
    }
    const d = dp || 1;
    const dx = (state.player.x - wolf.x) / d;
    const dy = (state.player.y - wolf.y) / d;
    const px = -dy * wolf.strafeDir;
    const py = dx * wolf.strafeDir;
    let mx = dx * 0.55 + px * 0.85;
    let my = dy * 0.55 + py * 0.85;
    const len = Math.sqrt(mx * mx + my * my) || 1;
    mx /= len;
    my /= len;
    wolf.x = clamp(wolf.x + mx * C.speed * dt, 60, ISLAND.size - 60);
    wolf.y = clamp(wolf.y + my * C.speed * dt, 60, ISLAND.size - 60);
    checkTrap(wolf);
    if (!state.wolves.includes(wolf)) return 0;
    const dp2 = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    if (dp2 < C.clawRange && wolf.biteT <= 0) {
      wolf.biteT = WOLF.biteCooldown;
      return damagePlayer(C.clawDamage, 'crab');
    }
    return 0;
  }

  /** Glimmercap Mimic: disguised it is only a glowing mushroom, sitting
   *  still. Inside 80 px it reveals itself — a 0.5 s transformation
   *  moment — then pounces fast (200) and bites hard (12) on a quick
   *  0.9 s cadence. The Hunter's Charm spots it ("!") at 200 px without
   *  revealing it; striking the disguise reveals it at once. */
  function updateMimic(wolf, dt, harmless) {
    const M = MONSTERS.mimic;
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);
    if (wolf.mode === 'disguise') {
      wolf.spotted = hasAccessory('charm') && dp <= CHARM.revealRange;
      if (!harmless && dp <= M.revealRange) revealMimic(wolf);
      return 0;
    }
    if (wolf.mode === 'reveal') {
      wolf.revealT -= dt;
      if (wolf.revealT <= 0) wolf.mode = 'chase';
      return 0;
    }
    // Revealed: a fast pounce, no patience left.
    const next = moveToward(wolf, state.player.x, state.player.y, M.speed, dt);
    wolf.x = next.x;
    wolf.y = next.y;
    checkTrap(wolf);
    if (!state.wolves.includes(wolf)) return 0;
    if (dist(wolf.x, wolf.y, state.player.x, state.player.y) < 55 && wolf.biteT <= 0) {
      wolf.biteT = 0.9;
      return damagePlayer(M.pounceDamage, 'mimic');
    }
    return 0;
  }

  /** Day-3+ Deep Isle ambient monsters: crabs and mimics spawn in the
   *  Deep Isle ring (1360-1560 px from the centre), never near the keeper,
   *  capped at 3 crabs and 2 mimics. Day 1-2 stay untouched, so night 2
   *  stays winnable. */
  function spawnDeepAmbient(kind) {
    const M = MONSTERS[kind];
    let count = 0;
    for (const w of state.wolves) if (w.kind === kind) count += 1;
    if (count >= M.cap) return;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = M.spawnRingMin + rng() * (M.spawnRingMax - M.spawnRingMin);
      const x = ISLAND.centre + Math.cos(angle) * radius;
      const y = ISLAND.centre + Math.sin(angle) * radius;
      if (dist(x, y, state.player.x, state.player.y) < 450) continue;
      spawnWolf(kind, x, y, kind === 'mimic' ? { mode: 'disguise' } : { mode: 'wander' });
      return;
    }
  }

  /** The Hollow Warden wakes when a keeper comes within 300 px at night.
   *  The fight is optional — the signal-fire rescue never needs it — but
   *  its Heart crafts the endgame blade and plate. */
  function activateWarden(wolf) {
    if (wolf.kind !== 'warden' || wolf.mode !== 'dormant') return;
    wolf.mode = 'chase';
    wolf.aggro = true;
    state.wardenActive = true;
    state.banner = {
      text: 'The Hollow Warden wakes — its hollow chest burns violet!',
      sub: 'Dodge the red arc and the fire-line. Its Heart is worth the fight.',
      t: 0,
      dur: 4,
    };
    pushToast('The Hollow Warden wakes!', 'warn');
  }

  /** Summon wisps to aid the Warden: 2 at a time, at most 4 summoned
   *  wisps alive at once, so the fight can never run away. */
  function summonWardenWisps(wolf) {
    const W = MONSTERS.warden;
    let alive = 0;
    for (const w of state.wolves) if (w.kind === 'wisp' && w.summoned) alive += 1;
    const count = Math.min(W.summonCount, W.summonCap - alive);
    if (count <= 0) return 0;
    for (let i = 0; i < count; i += 1) {
      const angle = rng() * Math.PI * 2;
      spawnWolf('wisp', wolf.x + Math.cos(angle) * 70, wolf.y + Math.sin(angle) * 70,
        { mode: 'chase', summoned: true });
    }
    pushToast('The Warden summons Mist Wisps!', 'warn');
    return count;
  }

  /** Hollow Warden: dormant it stands at its fixed point in the deepest
   *  Deep Isle, a skeletal guardian with a violet flame in its chest.
   *  Awake it chases at 150 (210 enraged), sweeps a 180° arc after a
   *  0.8 s red-arc telegraph, fires a ground fissure line every 10 s
   *  (telegraphed 0.8 s — step off the line), and summons 2 wisps at
   *  75/50/25% HP. Below 30% HP it enrages: +40% speed and a summon
   *  tick every 10 s. Flee past 700 px and it walks home and sleeps. */
  function updateWarden(wolf, dt, harmless) {
    const W = MONSTERS.warden;
    const dp = dist(wolf.x, wolf.y, state.player.x, state.player.y);

    if (wolf.mode === 'dormant') {
      if (!harmless && state.phase === 'night' && dp <= W.triggerRange) activateWarden(wolf);
      return 0;
    }
    if (wolf.mode === 'return') {
      const next = moveToward(wolf, wolf.homeX, wolf.homeY, W.speed, dt);
      wolf.x = next.x;
      wolf.y = next.y;
      if (dist(wolf.x, wolf.y, wolf.homeX, wolf.homeY) < 60) {
        wolf.mode = 'dormant';
        state.wardenActive = false;
      }
      return 0;
    }
    // Enrage: below 30% HP, once, speed +40% and a summon tick every 10 s.
    if (!wolf.enraged && wolf.hp <= wolf.maxHp * W.enrageAt) {
      wolf.enraged = true;
      wolf.summonT = W.enragedSummonInterval;
      pushToast('The Hollow Warden enrages — faster, and the wisps come quicker!', 'warn');
    }
    // HP-threshold summons: 2 wisps at 75%, 50% and 25% HP.
    while (wolf.summonStage < W.summonAt.length
      && wolf.hp <= wolf.maxHp * W.summonAt[wolf.summonStage]) {
      wolf.summonStage += 1;
      summonWardenWisps(wolf);
    }
    // Enraged summon tick: every 10 s while enraged.
    if (wolf.enraged) {
      wolf.summonT -= dt;
      if (wolf.summonT <= 0) {
        wolf.summonT = W.enragedSummonInterval;
        summonWardenWisps(wolf);
      }
    }

    if (wolf.mode === 'sweep') {
      // The fissure clock runs through the sweep too — otherwise the
      // 3 s sweep cycle starves the 10 s fire-line whenever the keeper
      // stays in melee range (playtest round 1).
      wolf.firelineT -= dt;
      wolf.sweepTelegraph -= dt;
      if (wolf.sweepTelegraph <= 0) {
        wolf.mode = 'chase';
        wolf.sweepT = W.sweepCooldown;
        // The arc lands 180° in front out to 130 px — including point-blank (d ~ 0).
        // The old `d > 0.01` guard made the sweep whiff forever at melee range.
        const d = dist(wolf.x, wolf.y, state.player.x, state.player.y);
        if (d <= W.sweepRange) {
          if (d <= 0.01) { const ev0 = damagePlayer(W.sweepDamage, 'warden'); if (ev0 !== 0) knockPlayer(wolf.x, wolf.y, KNOCKBACK.warden.speed, KNOCKBACK.warden.stagger); return ev0; }
          const px = (state.player.x - wolf.x) / d;
          const py = (state.player.y - wolf.y) / d;
          if (px * wolf.sweepDirX + py * wolf.sweepDirY > 0) {
            const ev = damagePlayer(W.sweepDamage, 'warden');
            if (ev !== 0) knockPlayer(wolf.x, wolf.y, KNOCKBACK.warden.speed, KNOCKBACK.warden.stagger);
            return ev;
          }
        }
      }
      return 0;
    }
    if (wolf.mode === 'fireline') {
      wolf.firelineTelegraph -= dt;
      if (wolf.firelineTelegraph <= 0) {
        wolf.mode = 'chase';
        wolf.firelineT = W.firelineInterval;
        // The fissure fires along the locked line: the keeper burns only
        // when standing close to the line itself — step off it to dodge.
        const ax = wolf.x;
        const ay = wolf.y;
        const bx = wolf.fireLockX;
        const by = wolf.fireLockY;
        const abx = bx - ax;
        const aby = by - ay;
        const len2 = abx * abx + aby * aby;
        let t = 0;
        if (len2 > 0.01) {
          t = ((state.player.x - ax) * abx + (state.player.y - ay) * aby) / len2;
          t = Math.max(0, Math.min(1, t));
        }
        const cx = ax + abx * t;
        const cy = ay + aby * t;
        if (dist(state.player.x, state.player.y, cx, cy) <= W.firelineWidth) {
          pushFloater(state.player.x, state.player.y - 30, 'Fissure!');
          return damagePlayer(W.firelineDamage, 'warden');
        }
      }
      return 0;
    }

    if (harmless) return 0;
    // Leash: flee past 700 px and the Warden walks home and sleeps.
    if (dp > W.leashRange) {
      wolf.mode = 'return';
      state.wardenActive = false;
      return 0;
    }
    // Fire-line first, then the sweep: a due fissure must not queue behind a sweep.
    // Fire-line: every 10 s, a 0.8 s red-line telegraph, then the fissure fires.
    wolf.firelineT -= dt;
    if (wolf.firelineT <= 0) {
      wolf.mode = 'fireline';
      wolf.firelineTelegraph = W.firelineTelegraph;
      const d = dp || 1;
      wolf.fireDirX = (state.player.x - wolf.x) / d;
      wolf.fireDirY = (state.player.y - wolf.y) / d;
      wolf.fireLockX = state.player.x;
      wolf.fireLockY = state.player.y;
      return 0;
    }
    // Sweep: inside 130 px, every 3 s, a 0.8 s red-arc telegraph first.
    if (wolf.sweepT > 0) wolf.sweepT -= dt;
    if (dp <= W.sweepRange && wolf.sweepT <= 0) {
      wolf.mode = 'sweep';
      wolf.sweepTelegraph = W.sweepTelegraph;
      const d = dp || 1;
      wolf.sweepDirX = (state.player.x - wolf.x) / d;
      wolf.sweepDirY = (state.player.y - wolf.y) / d;
      return 0;
    }
    // Chase: straight at the keeper, fire and trees be damned, like the Alpha.
    const speed = wolf.enraged ? W.enragedSpeed : W.speed;
    const next = moveToward(wolf, state.player.x, state.player.y, speed, dt);
    wolf.x = next.x;
    wolf.y = next.y;
    checkTrap(wolf);
    return 0;
  }

  function updateWolf(wolf, dt, harmless) {
    if (wolf.biteT > 0) wolf.biteT -= dt;
    if (wolf.attackT > 0) wolf.attackT -= dt;
    if (wolf.hitFlash > 0) wolf.hitFlash = Math.max(0, wolf.hitFlash - dt * 2);

    // Spore Shiv poison ticks on any monster, armour or no armour —
    // including a shelled crab (poison is one of the ways through).
    if (wolf.poisonT > 0) {
      wolf.poisonT -= dt;
      wolf.hp -= wolf.poisonDps * dt;
      if (wolf.hp <= 0) {
        killWolf(wolf);
        return 0;
      }
      maybeShell(wolf);
    }

    if (wolf.tamed) {
      // A circling / swooping Nightwing is out of reach: a tamed wolf
      // ignores it and stays with the keeper instead of chasing the sky.
      // A disguised mimic is just a mushroom to a wolf, too.
      const foe = nearestWolf(wolf.x, wolf.y, WOLF.tameRange, false);
      let reachableFoe = foe;
      if (reachableFoe && reachableFoe.kind === 'bat' && reachableFoe.mode !== 'grounded') reachableFoe = null;
      if (reachableFoe && reachableFoe.kind === 'mimic' && reachableFoe.mode === 'disguise') reachableFoe = null;
      if (reachableFoe) {
        const next = moveToward(wolf, reachableFoe.x, reachableFoe.y, WOLF.tameSpeed, dt);
        wolf.x = next.x;
        wolf.y = next.y;
        if (dist(wolf.x, wolf.y, reachableFoe.x, reachableFoe.y) < 44 && wolf.attackT <= 0) {
          wolf.attackT = WOLF.tameAttackCooldown;
          // A shelled crab is invulnerable from the front — a wolf cannot
          // aim for its back, so the shell holds against it.
          if (reachableFoe.kind === 'crab' && reachableFoe.mode === 'shell') return 0;
          // A sleeping Warden wakes when a friend's teeth find it, exactly
          // as it wakes for the keeper's own blade — a tamed wolf used to
          // chew it to death while it slept.
          if (reachableFoe.kind === 'warden' && reachableFoe.mode === 'dormant') activateWarden(reachableFoe);
          reachableFoe.hp -= WOLF.tameDamage;
          reachableFoe.hitFlash = 1;
          maybeShell(reachableFoe);
          if (reachableFoe.hp <= 0) killWolf(reachableFoe);
        }
      } else if (dist(wolf.x, wolf.y, state.player.x, state.player.y) > 120) {
        const next = moveToward(wolf, state.player.x, state.player.y, WOLF.tameSpeed * 0.9, dt);
        wolf.x = next.x;
        wolf.y = next.y;
      }
      return 0;
    }

    // Batch 1 monsters run their own AI (boars cannot be tamed).
    if (wolf.kind === 'boar') return updateBoar(wolf, dt, harmless);
    if (wolf.kind === 'moth') return updateMoth(wolf, dt, harmless);
    // Batch 2 monsters run their own AI too.
    if (wolf.kind === 'lurker') return updateLurker(wolf, dt, harmless);
    if (wolf.kind === 'spitter') return updateSpitter(wolf, dt, harmless);
    // Batch 3 monsters run their own AI too.
    if (wolf.kind === 'wisp') return updateWisp(wolf, dt, harmless);
    if (wolf.kind === 'bat') return updateBat(wolf, dt, harmless);
    // Batch 4 monsters run their own AI too.
    if (wolf.kind === 'crab') return updateCrab(wolf, dt, harmless);
    if (wolf.kind === 'mimic') return updateMimic(wolf, dt, harmless);
    // Batch 5 boss: the Hollow Warden runs its own AI too.
    if (wolf.kind === 'warden') return updateWarden(wolf, dt, harmless);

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
      // Title backdrop: wolves drift, never hunt.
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
    // Day-docile wanderers; wave/aggro/chase wolves still hunt by day.
    const hunting = wolf.wave || wolf.aggro || (dp <= senseRange() && (state.phase !== 'day' || wolf.mode !== 'wander'));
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
      // Alpha lunge: 0.35 s crouch, 300 px dash, ~4 s cooldown.
      if (wolf.alpha) {
        wolf.lungeT -= dt;
        if (wolf.lungeWindup > 0) {
          wolf.lungeWindup -= dt;
          if (wolf.lungeWindup <= 0) {
            const dash = moveToward(wolf, state.player.x, state.player.y, 300, 1);
            wolf.x = dash.x;
            wolf.y = dash.y;
          }
          return 0;
        }
        if (wolf.lungeT <= 0 && dp > 90 && dp < 340) {
          wolf.lungeT = 4;
          wolf.lungeWindup = 0.35;
          return 0;
        }
      }
      next = moveToward(wolf, state.player.x, state.player.y, wolfSpeed(wolf), dt);
    }
    const kept = applyFireKeepAway(wolf, next.x, next.y);
    wolf.x = kept.x;
    wolf.y = kept.y;

    // Traps spring on the first wolf to step on one.
    checkTrap(wolf);
    if (!state.wolves.includes(wolf)) return 0; // the trap killed it

    // Only a hunting wolf bites; the Grey Alpha's bite is a heavy hit —
    // it knocks the keeper back (a plated keeper stands their ground).
    if (!state.outcome && hunting && dist(wolf.x, wolf.y, state.player.x, state.player.y) < WOLF.biteRange && wolf.biteT <= 0) {
      wolf.biteT = WOLF.biteCooldown;
      const ev = damagePlayer(biteDamage(wolf), 'wolf');
      if (ev !== 0 && wolf.kind === 'alpha') knockPlayer(wolf.x, wolf.y, KNOCKBACK.alpha.speed, KNOCKBACK.alpha.stagger);
      return ev;
    }
    return 0;
  }

  // -- gather / build / craft / eat / feed / befriend --
  function gatherNode(node) {
    const zone = zoneAt(node.x, node.y);
    const bonus = GATHER.zoneBonus[zone];
    const hatchet = state.tools.hatchet ? GATHER.hatchetBonus : 0;
    const keen = state.talents.keen ? TALENTS.keen.gather : 0; // Keen Eye: +1 yield
    if (node.kind === 'tree') {
      const got = GATHER.treeWood + hatchet + bonus + keen;
      state.inventory.wood += got;
      state.woodGathered += got;
      // Species pay: a pine bleeds resin, a deadwood tree carries a
      // glowshroom; a broadleaf pays wood only.
      if (node.species === 'pine') state.inventory.resin += GATHER.pineResin;
      else if (node.species === 'deadwood') state.inventory.shroom += GATHER.deadwoodShroom;
    } else if (node.kind === 'rock') {
      state.inventory.stone += GATHER.rockStone + hatchet + bonus + keen;
    } else if (node.kind === 'herb') {
      state.inventory.herb += GATHER.herbHerb + keen;
    } else if (node.kind === 'crystal') {
      state.inventory.shard += GATHER.crystalShard + bonus + keen;
    } else if (node.kind === 'seashell') {
      // Beachcombing: a shell is a shell plate for the Stoneback Plate —
      // no Deep Isle bonus, the beach is meadow.
      state.inventory.shell += 1 + keen;
    } else if (node.kind === 'shorecrab') {
      state.inventory.crabmeat += 1 + keen;
    } else {
      state.inventory.berries += GATHER.bushBerries + bonus + keen;
      state.inventory.fibre += GATHER.bushFibre;
    }
    node.alive = false;
    node.active = false;
    node.regrowT = GATHER.regrowSeconds;
    state.meters.stamina = clamp(state.meters.stamina - PLAYER.gatherStamina, 0, METERS.max);
    state.player.gatherT = PLAYER.gatherCooldown;
    state.player.chopAnim = 1;
    // The gather itself drops matter: leaves off a tree or bush, chips
    // off rock and crystal — the node visibly gives something up.
    const leafy = node.kind === 'tree' || node.kind === 'bush' || node.kind === 'herb';
    const chipColor = node.kind === 'tree' ? '#7a5230' : node.kind === 'rock' ? '#8b93a3' : node.kind === 'crystal' ? '#8a5a9e' : '#79d95f';
    burst(node.x, node.y, 26, leafy ? 'leaf' : 'chip', 6, { color: chipColor, speed: 55 });

    // Streak: gather again within 10 s; every 3rd pays +5.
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
      pushToast('Feed the Ember with Q when it drops', 'info');
    }
    if (node.kind === 'bush' && !state.discoveredBerry) {
      state.discoveredBerry = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First berries! +${GATHER.discoveryBonus}`, 'info');
    }
    if (node.kind === 'herb' && !state.discoveredHerb) {
      state.discoveredHerb = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First herbs! +${GATHER.discoveryBonus} — the bench brews them into a Healing Salve.`, 'info');
    }
    if (node.kind === 'seashell' && !state.discoveredShell) {
      state.discoveredShell = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First seashell! +${GATHER.discoveryBonus} — shell plates for the Stoneback Plate, no crab hunt needed.`, 'info');
    }
    if (node.kind === 'shorecrab' && !state.discoveredShorecrab) {
      state.discoveredShorecrab = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First shore crab! +${GATHER.discoveryBonus} — crab meat, ready for the campfire.`, 'info');
    }
    if (node.kind === 'crystal' && !state.discoveredCrystal) {
      state.discoveredCrystal = true;
      addScore(GATHER.discoveryBonus, node.x, node.y - 20);
      pushToast(`First ember shard! +${GATHER.discoveryBonus} — rare Deep Isle fuel, and a watchtower beacon.`, 'info');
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
    faceToward(best.x, best.y);
    if (dist(state.player.x, state.player.y, best.x, best.y) > PLAYER.attackRange) return { result: 'too-far', events: 0 };
    if (state.player.gatherT > 0) return { result: 'cooldown', events: 0 };
    return { result: 'gathered', kind: best.kind, events: gatherNode(best) };
  }

  function readStone(stone) {
    if (state.meters.ember < BUILD.emberToReadStone) return { result: 'too-dim', events: 0 };
    faceToward(stone.x, stone.y);
    stone.read = true;
    // The rune flares teal as it is read — the stone answers.
    burst(stone.x, stone.y, 34, 'spark', 8, { color: '#8ff5e0', speed: 70, up: 90 });
    state.stonesRead += 1;
    state.talentPoints += 1; // every memory stone pays a talent point
    // Master Keeper (G4): a stone pays an extra talent point (2 per stone).
    if (state.talents.masterkeeper) state.talentPoints += 1;
    // Every stone steadies the keeper a little; the Compass no longer
    // adds sanity here — its gift is the wayfinding arrow (render.js).
    state.meters.sanity = clamp(state.meters.sanity + METERS.sanityStone, 0, METERS.max);
    addScore(10, stone.x, stone.y - 40);
    state.stonePanel = { text: stone.text, index: stone.index };
    let events = 0;
    if (!state.discoveredStone) {
      state.discoveredStone = true;
      addScore(GATHER.discoveryBonus, stone.x, stone.y - 40);
      pushToast(`First memory! +${GATHER.discoveryBonus}`, 'info');
    }
    events |= completeGoal('stone');
    if (state.stonesRead >= BUILD.stonesToUnlockSignal && !state.signalUnlocked) {
      state.signalUnlocked = true;
      pushToast('Signal pattern known! Drive off the Alpha first (4).', 'goal');
    }
    if (state.stonesRead === 5) {
      state.stoneBlessing = true;
      addScore(50, stone.x, stone.y - 40);
      pushToast("All five memories! The keeper's blessing: Ember burns slower. +50", 'goal');
      // The Memory Compass appears at the spawn point (the island centre).
      if (!state.compassSpot) {
        state.compassSpot = { x: SPAWN.x, y: SPAWN.y, taken: false };
        pushToast('Something glints at the spawn point — a Memory Compass!', 'goal');
      }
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

  /** Deal a ranged bow hit (damage already includes Sharp Edge). A
   *  Nightwing is only hittable on the ground, right after its swoop. */
  function dealRangedHit(wolf) {
    if (wolf.kind === 'bat' && wolf.mode !== 'grounded') return { result: 'too-high', events: 0 };
    faceToward(wolf.x, wolf.y);
    const base = WEAPONS.bow.damage + (state.talents.sharp ? TALENTS.sharp.attack : 0);
    const struck = attackDamageVs(wolf, base); // Beast Slayer + Charm crit
    // An arrow is not a hatchet: a crab's shell halves it from the front,
    // and a shelled crab turns it away entirely from the front.
    const damage = crabHitDamage(wolf, struck.damage, false);
    state.player.attackT = bowInterval();
    state.player.chopAnim = 1;
    wolf.hp -= damage;
    wolf.hitFlash = 1;
    wolf.aggro = true;
    // An arrow into the dormant Warden wakes it too.
    if (wolf.kind === 'warden' && wolf.mode === 'dormant') activateWarden(wolf);
    if (struck.crit) pushFloater(wolf.x, wolf.y - 30, 'CRIT!');
    if (damage <= 0) pushFloater(wolf.x, wolf.y - 30, 'Shell!');
    if (wolf.kind === 'mimic' && wolf.mode === 'disguise') revealMimic(wolf);
    const d = dist(wolf.x, wolf.y, state.player.x, state.player.y) || 1;
    if (damage > 0) {
      // The arrow's shove never pushes a wolf off the island.
      const shoved = clampToIsland(
        wolf.x + ((wolf.x - state.player.x) / d) * 12,
        wolf.y + ((wolf.y - state.player.y) / d) * 12,
      );
      wolf.x = shoved.x;
      wolf.y = shoved.y;
    }
    // A brief arrow streak so the shot reads on screen — a real burst
    // this time, with a life that step() decays (the old single spark
    // never decayed and rendered at the hit point forever).
    burst(wolf.x, wolf.y, 14, 'spark', 4, { color: '#f2c94c', speed: 70, life: 0.25 });
    if (wolf.hp <= 0) return { result: wolf.kind === 'alpha' ? 'killed-alpha' : 'killed', events: killWolf(wolf) };
    maybeShell(wolf);
    return { result: 'shot', events: 0 };
  }

  /** Ranged attack with the Thorn Bow: click a monster within 320 px. */
  function tryShootAt(wx, wy) {
    if (state.weapon !== 'bow') return { result: 'need-bow', events: 0 };
    let best = null;
    let bestD = PLAYER.clickRadius;
    for (const wolf of state.wolves) {
      if (wolf.tamed) continue;
      const d = dist(wx, wy, wolf.x, wolf.y);
      if (d < bestD) { bestD = d; best = wolf; }
    }
    if (!best) return { result: 'nothing', events: 0 };
    faceToward(best.x, best.y);
    if (dist(state.player.x, state.player.y, best.x, best.y) > WEAPONS.bow.range) return { result: 'too-far', events: 0 };
    if (state.player.attackT > 0) return { result: 'cooldown', events: 0 };
    return dealRangedHit(best);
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
    faceToward(best.x, best.y);
    // A Nightwing circling, telegraphing or swooping is out of reach — only
    // the 1 s grounded window after a swoop can be hit, melee or arrow.
    if (best.kind === 'bat' && best.mode !== 'grounded') return { result: 'too-high', events: 0 };
    const dp = dist(state.player.x, state.player.y, best.x, best.y);
    // Thorn Bow: a click beyond melee range fires an arrow instead.
    if (state.weapon === 'bow' && dp > PLAYER.attackRange && dp <= WEAPONS.bow.range) {
      if (state.player.attackT > 0) return { result: 'cooldown', events: 0 };
      return dealRangedHit(best);
    }
    if (dp > PLAYER.attackRange) return { result: 'too-far', events: 0 };
    if (state.player.attackT > 0) return { result: 'cooldown', events: 0 };
    // Melee swings at the normal cadence whatever the weapon — the bow's
    // 1.2 s cadence is for arrows, not for swinging it up close. Swift
    // Hands (C2) shortens the swing by 20%.
    state.player.attackT = attackInterval();
    state.player.chopAnim = 1;
    const usingHatchet = state.weapon === 'hatchet'
      || (state.weapon === 'none' && state.tools.hatchet);
    const struck = attackDamageVs(best, meleeDamage()); // Beast Slayer + Charm crit
    // A crab's shell halves a frontal hit (the Hatchet chops through it),
    // and a shelled crab turns a frontal hit away entirely.
    const damage = crabHitDamage(best, struck.damage, usingHatchet);
    best.hp -= damage;
    best.hitFlash = 1;
    best.aggro = true;
    // Striking the dormant Warden wakes it — the fight starts here.
    if (best.kind === 'warden' && best.mode === 'dormant') activateWarden(best);
    if (struck.crit) pushFloater(best.x, best.y - 30, 'CRIT!');
    if (damage <= 0) pushFloater(best.x, best.y - 30, 'Shell!');
    // Warden's Blade splash: a hit splashes 50% damage to other monsters
    // within 60 px of the struck one (never tamed wolves, never a bat
    // still circling overhead, never the sleeping Warden).
    if (state.weapon === 'blade') {
      const splash = Math.round(struck.damage * WEAPONS.blade.splashMult);
      if (splash > 0) {
        for (const other of [...state.wolves]) {
          if (other === best || other.tamed) continue;
          if (other.kind === 'bat' && other.mode !== 'grounded') continue;
          if (other.kind === 'warden' && other.mode === 'dormant') continue;
          if (dist(other.x, other.y, best.x, best.y) > WEAPONS.blade.splashRange) continue;
          const splashDamage = crabHitDamage(other, splash, false);
          other.hp -= splashDamage;
          other.hitFlash = 1;
          other.aggro = true;
          if (other.kind === 'mimic' && other.mode === 'disguise') revealMimic(other);
          if (other.hp <= 0) killWolf(other);
          else maybeShell(other);
        }
      }
    }
    // Striking a disguised mimic reveals it at once.
    if (best.kind === 'mimic' && best.mode === 'disguise') revealMimic(best);
    // Spore Shiv: the hit applies spore poison (3 s, -3/s, ignores armour) —
    // even a hit the shell turns away still leaves its spores behind.
    if (state.weapon === 'shiv') {
      best.poisonT = WEAPONS.shiv.poisonSeconds;
      best.poisonDps = WEAPONS.shiv.poisonDps;
    }
    // A burrowed Lurker hit on its mound just makes it scoot away underground.
    if (best.kind === 'lurker' && best.mode === 'burrowed') {
      const dd = dist(best.x, best.y, state.player.x, state.player.y);
      const ux = dd > 0.01 ? (best.x - state.player.x) / dd : 1;
      const uy = dd > 0.01 ? (best.y - state.player.y) / dd : 0;
      best.x += ux * 120;
      best.y += uy * 120;
      if (best.hp <= 0) return { result: 'killed', events: killWolf(best) };
      return { result: 'hit', events: 0 };
    }
    const d = dist(best.x, best.y, state.player.x, state.player.y) || 1;
    if (damage > 0) {
      // The swing's shove never pushes a monster off the island.
      const shoved = clampToIsland(
        best.x + ((best.x - state.player.x) / d) * 24,
        best.y + ((best.y - state.player.y) / d) * 24,
      );
      best.x = shoved.x;
      best.y = shoved.y;
    }
    if (best.hp <= 0) return { result: best.kind === 'alpha' ? 'killed-alpha' : 'killed', events: killWolf(best) };
    maybeShell(best);
    // Two surfaced hits and the Lurker digs in and relocates to ambush again.
    if (best.kind === 'lurker' && best.mode === 'chase') {
      best.hitsTaken += 1;
      if (best.hitsTaken >= MONSTERS.lurker.hitsToReburrow) reburrowLurker(best);
    }
    return { result: 'hit', events: 0 };
  }

  /** One click: fights a wolf, reads a stone, or gathers a node — nearest valid target wins. */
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
    for (const st of state.structures) {
      if (st.kind !== 'farm') continue;
      const d = dist(wx, wy, st.x, st.y);
      if (d < bestD) { bestD = d; target = st; targetKind = 'farm'; }
    }
    if (!target) return { result: 'nothing', events: 0 };
    const out = targetKind === 'wolf' ? tryAttackAt(wx, wy)
      : targetKind === 'stone'
        ? (dist(state.player.x, state.player.y, target.x, target.y) > PLAYER.interactRange
          ? { result: 'too-far', events: 0 } : readStone(target))
        : targetKind === 'farm'
          ? (dist(state.player.x, state.player.y, target.x, target.y) > PLAYER.interactRange
            ? { result: 'too-far', events: 0 } : harvestFarm(target))
          : tryGatherAt(wx, wy);
    if (out.result === 'too-far') state.tooFar = { x: target.x, y: target.y, t: 0 };
    return out;
  }

  /** Build gates, checked without spending anything: unknown kind,
   *  signal locks, per-kind caps, then affordability. 'ok' means it
   *  can go down; anything else is a tryBuild/tryBuildAt result code. */
  function buildCheck(kind) {
    const cost = COSTS[kind];
    if (!cost) return 'unknown';
    if (kind === 'signal' && !state.signalUnlocked) return 'need-stones';
    if (kind === 'signal' && !state.alphaDrivenOff) return 'need-alpha';
    if (kind === 'trap' && state.structures.filter((s) => s.kind === 'trap').length >= BUILD.trapMax) return 'max-traps';
    if (kind === 'rtrap' && state.structures.filter((s) => s.kind === 'rtrap').length >= BUILD.rtrapMax) return 'max-rtraps';
    if (kind === 'fence' && state.structures.filter((s) => s.kind === 'fence').length >= BUILD.fenceMax) return 'max-fences';
    if (!canAfford(cost)) return 'need-resources';
    return 'ok';
  }

  /** Pay for a structure and put it down at (x, y): the toasts, goals
   *  and signal-at-night wave that tryBuild used to own. */
  function placeBuilt(kind, x, y) {
    const cost = COSTS[kind];
    pay(cost);
    const structure = {
      kind,
      x: clamp(x, 60, ISLAND.size - 60),
      y: clamp(y, 60, ISLAND.size - 60),
      lit: kind === 'campfire' || kind === 'signal',
    };
    // A new farm starts empty and grows its first crop over a minute.
    if (kind === 'farm') { structure.berries = 0; structure.t = 0; }
    state.structures.push(structure);
    // A new build lands with a puff of dust and a few sparks — placing
    // a structure should feel like raising it, not like it appearing.
    burst(structure.x, structure.y, 8, 'smoke', 6, { color: '#9aa0ae', speed: 25, up: 35, life: 0.9, size: 4, grav: -30 });
    burst(structure.x, structure.y, 14, 'spark', 4, { color: '#f2c94c', speed: 60 });
    let events = 0;
    if (kind === 'campfire') {
      events |= completeGoal('campfire');
      events |= completeStarter('campfire');
      pushToast('Campfire lit — wolves keep their distance.', 'info');
      if (!state.structures.some((s) => s.kind === 'bench')) {
        pushToast('Night is coming — build a Bench (Tab), then craft the Ember Hatchet (1).', 'info');
      }
    } else if (kind === 'bench') {
      events |= completeGoal('bench');
      pushToast("Keeper's Bench built — weapons on the hotbar (1-4), more crafts on V / B / G / J / K.", 'info');
    } else if (kind === 'signal') {
      state.signalBuilt = true;
      events |= completeGoal('signal');
      pushToast('Signal fire built! At nightfall the final wave comes.', 'goal');
      // Built at night: the final wave comes now.
      if ((state.phase === 'dusk' || state.phase === 'night') && !state.finalWave) spawnWave();
    } else if (kind === 'shelter') {
      pushToast('Shelter built — rest near it to recover health.', 'info');
    } else if (kind === 'trap') {
      pushToast('Spike trap set.', 'info');
    } else if (kind === 'rtrap') {
      pushToast('Reinforced trap set — 60 damage when it springs.', 'info');
    } else if (kind === 'fence') {
      pushToast('Fence raised — wolves keep their distance.', 'info');
    } else if (kind === 'watchtower') {
      pushToast('Watchtower raised — stand by it to scout the island.', 'info');
    } else if (kind === 'farm') {
      pushToast('Farm planted — berries regrow every 60 s. Click it to harvest.', 'info');
    }
    return { result: 'built', events };
  }

  /** Build at a chosen spot (placement mode): the gates, then the
   *  reach check — a structure only goes down within BUILD.placeRange
   *  of the keeper. */
  function tryBuildAt(kind, x, y) {
    const check = buildCheck(kind);
    if (check !== 'ok') return { result: check, events: 0 };
    if (dist(x, y, state.player.x, state.player.y) > BUILD.placeRange) return { result: 'too-far', events: 0 };
    // A structure never goes down inside a live tree, a rock or a
    // memory stone — the ghost spot is refused instead of burying the
    // build in a trunk.
    if (spotBlocked(x, y, kind)) {
      pushToast('No room there — a tree or rock is in the way.', 'warn');
      return { result: 'blocked', events: 0 };
    }
    return placeBuilt(kind, x, y);
  }

  /** Build at the keeper's feet, ahead of where they face (the old
   *  one-key builds, now routed through the same checks). The search
   *  fans out: the facing ray first, then ±45°, ±90°, ±135° and
   *  behind, near to far. A ray-only search steps a build past a tree
   *  and a fire until it lands out of bench (140 px) and cooking
   *  reach — the fan finds the clear spot beside the keeper instead,
   *  so a bench built by a tree is still a bench the keeper can use. */
  function tryBuild(kind) {
    const check = buildCheck(kind);
    if (check !== 'ok') return { result: check, events: 0 };
    const angles = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2,
      (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI];
    for (let d = BUILD.placeOffset; d <= BUILD.placeRange; d += 30) {
      for (const a of angles) {
        const x = state.player.x + Math.cos(state.player.facing + a) * d;
        const y = state.player.y + Math.sin(state.player.facing + a) * d;
        if (!spotBlocked(x, y, kind)) return placeBuilt(kind, x, y);
      }
    }
    pushToast('No room here — a tree or rock is in the way.', 'warn');
    return { result: 'blocked', events: 0 };
  }

  /** Seat an accessory in one of the two slots. Only two fit: seating a
   *  third puts the oldest one away (it stays owned and can be re-seated
   *  free). Returns the accessory put away, or null. */
  function slotAccessory(kind) {
    let removed = null;
    if (state.accessories.length >= 2) removed = state.accessories.shift();
    state.accessories.push(kind);
    return removed;
  }

  /** Wear one armour: the Warden's Plate +25 max HP counts only while it
   *  is worn — taking it off gives the bonus back, putting it on grants
   *  it again (health follows the new cap). Other armours never stack. */
  function setArmour(kind) {
    if (state.armour === 'wardplate' && kind !== 'wardplate' && state.wardplateBonus) {
      state.wardplateBonus = false;
      state.maxHp -= ARMOUR.wardplate.maxHp;
      state.meters.health = clamp(state.meters.health, 0, state.maxHp);
    }
    state.armour = kind;
    if (kind === 'wardplate' && !state.wardplateBonus) {
      state.wardplateBonus = true;
      state.maxHp += ARMOUR.wardplate.maxHp;
      state.meters.health = clamp(state.meters.health + ARMOUR.wardplate.maxHp, 0, state.maxHp);
    }
  }

  function tryCraft(kind) {
    const allowed = ['hatchet', 'cloak', 'torch', 'bow', 'shiv', 'mothwing', 'lamp', 'plate', 'charm', 'boots', 'blade', 'wardplate', 'compass', 'rod'];
    // The Memory Compass is an exploration pickup, never bench-crafted:
    // an owned compass that was put away re-seats free (oldest away).
    if (kind === 'compass') {
      if (!state.tools.compass) return { result: 'unknown', events: 0 };
      if (state.accessories.includes('compass')) return { result: 'already', events: 0 };
      const removed = slotAccessory('compass');
      const names = { lamp: 'Lure Lamp', charm: "Hunter's Charm", boots: 'Boarhide Boots', compass: 'Memory Compass' };
      pushToast(removed
        ? `Memory Compass equipped — ${names[removed]} put away (only two accessories fit).`
        : 'Memory Compass equipped.', 'info');
      return { result: 'equipped', events: 0 };
    }
    // Healing Salve: a consumable, not a tool — bench-crafted from herbs,
    // one per craft, and used with R (useSalve). Efficient Hands (G2)
    // still shaves its cost (2 herbs -> 1).
    if (kind === 'salve') {
      const salveCost = craftCost(kind);
      if (!nearStructure('bench', PLAYER.benchRange)) return { result: 'need-bench', events: 0 };
      if (!canAfford(salveCost)) return { result: 'need-resources', events: 0 };
      pay(salveCost);
      state.inventory.salve += 1;
      pushToast('Healing Salve crafted — press R to use it.', 'goal');
      return { result: 'crafted', events: 0 };
    }
    const cost = craftCost(kind);
    if (!cost || !allowed.includes(kind)) {
      return { result: 'unknown', events: 0 };
    }
    // Armour is one at a time: re-crafting re-equips free; the four protections never stack.
    if ((kind === 'cloak' || kind === 'mothwing' || kind === 'plate' || kind === 'wardplate') && state.tools[kind]) {
      if (state.armour === kind) return { result: 'already', events: 0 };
      setArmour(kind);
      pushToast(`${kind === 'cloak' ? 'Thorn Cloak' : kind === 'mothwing' ? 'Mothwing Cloak' : kind === 'plate' ? 'Stoneback Plate' : "Warden's Plate"} equipped.`, 'info');
      return { result: 'equipped', events: 0 };
    }
    // Accessories: only two of lamp / charm / boots / compass fit at once. An owned
    // accessory that was put away re-seats free (putting the oldest away).
    const ACCESSORIES = ['lamp', 'charm', 'boots'];
    if (ACCESSORIES.includes(kind)) {
      if (state.accessories.includes(kind)) return { result: 'already', events: 0 };
      if (state.tools[kind]) {
        const removed = slotAccessory(kind);
        const names = { lamp: 'Lure Lamp', charm: "Hunter's Charm", boots: 'Boarhide Boots' };
        pushToast(removed
          ? `${names[kind]} equipped — ${names[removed]} put away (only two accessories fit).`
          : `${names[kind]} equipped.`, 'info');
        return { result: 'equipped', events: 0 };
      }
    }
    // Re-equipping a weapon already owned (e.g. back to the Hatchet after
    // the Bow) costs nothing — only the first craft pays.
    if (state.tools[kind]) {
      if (kind === 'hatchet' || kind === 'bow' || kind === 'shiv' || kind === 'blade') {
        if (state.weapon === kind) return { result: 'already', events: 0 };
        state.weapon = kind;
        pushToast(`${kind === 'hatchet' ? 'Ember Hatchet' : kind === 'bow' ? 'Thorn Bow' : kind === 'shiv' ? 'Spore Shiv' : "Warden's Blade"} equipped.`, 'info');
        return { result: 'equipped', events: 0 };
      }
      return { result: 'already', events: 0 };
    }
    if (!nearStructure('bench', PLAYER.benchRange)) return { result: 'need-bench', events: 0 };
    if (kind === 'torch' && !state.tools.hatchet) return { result: 'need-hatchet', events: 0 };
    if (!canAfford(cost)) return { result: 'need-resources', events: 0 };
    pay(cost);
    state.tools[kind] = true;
    if (kind === 'hatchet' || kind === 'bow' || kind === 'shiv' || kind === 'blade') state.weapon = kind; // one weapon at a time
    if (kind === 'cloak' || kind === 'mothwing' || kind === 'plate' || kind === 'wardplate') setArmour(kind); // one armour at a time
    if (ACCESSORIES.includes(kind)) {
      const removed = slotAccessory(kind);
      if (removed) {
        const names = { lamp: 'Lure Lamp', charm: "Hunter's Charm", boots: 'Boarhide Boots' };
        pushToast(`${names[removed]} put away — only two accessories fit.`, 'info');
      }
    }
    // A fishing rod is a tool, not an Ember tool: it never completes
    // the 'Craft an Ember tool' goal.
    let events = kind === 'rod' ? 0 : completeGoal('tool');
    if (!state.discoveredCraft) {
      state.discoveredCraft = true;
      addScore(GATHER.discoveryBonus, state.player.x, state.player.y - 30);
      pushToast(`First craft! +${GATHER.discoveryBonus}`, 'info');
    }
    const names = { hatchet: 'Ember Hatchet', cloak: 'Thorn Cloak', torch: 'Ember Torch', bow: 'Thorn Bow', shiv: 'Spore Shiv', mothwing: 'Mothwing Cloak', lamp: 'Lure Lamp', plate: 'Stoneback Plate', charm: "Hunter's Charm", boots: 'Boarhide Boots', blade: "Warden's Blade", wardplate: "Warden's Plate" };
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

  /** Rub in a Healing Salve: +30 health (Herbalist: +20%). Full health
   *  refuses — no salve is wasted on a scratch. */
  function useSalve() {
    if (state.inventory.salve < 1) return { result: 'need-salve', events: 0 };
    if (state.meters.health >= state.maxHp) return { result: 'full', events: 0 };
    state.inventory.salve -= 1;
    const mult = state.talents.herbalist ? TALENTS.herbalist.mealMult : 1;
    const heal = Math.round(METERS.salveHeal * mult);
    state.meters.health = clamp(state.meters.health + heal, 0, state.maxHp);
    pushToast(`Healing Salve soothes the wounds. +${heal} health.`, 'info');
    return { result: 'used', events: 0 };
  }

  function cookMeal() {
    if (!nearStructure('campfire', PLAYER.cookRange)) return { result: 'need-fire', events: 0 };
    // Herbalist (G3): cooked meals pay +20% on hunger, health and sanity.
    const mult = state.talents.herbalist ? TALENTS.herbalist.mealMult : 1;
    const meal = (hunger, health, sanity) => ({
      hunger: Math.round(hunger * mult),
      health: Math.round(health * mult),
      sanity: Math.round(sanity * mult),
    });
    if (state.inventory.berries >= 2) {
      state.inventory.berries -= 2;
      const m = meal(METERS.mealHunger, METERS.mealHealth, METERS.mealSanity);
      state.meters.hunger = clamp(state.meters.hunger + m.hunger, 0, METERS.max);
      state.meters.health = clamp(state.meters.health + m.health, 0, state.maxHp);
      state.meters.sanity = clamp(state.meters.sanity + m.sanity, 0, METERS.max);
      addScore(5, state.player.x, state.player.y - 30);
      pushToast(`Cooked meal! +${m.hunger} hunger, +${m.health} health, +${m.sanity} sanity.`, 'info');
      return { result: 'cooked', events: 0 };
    }
    if (state.inventory.meat >= 1) {
      state.inventory.meat -= 1;
      const m = meal(METERS.meatHunger, METERS.meatHealth, 0);
      state.meters.hunger = clamp(state.meters.hunger + m.hunger, 0, METERS.max);
      state.meters.health = clamp(state.meters.health + m.health, 0, state.maxHp);
      addScore(5, state.player.x, state.player.y - 30);
      pushToast(`Cooked boar meat! +${m.hunger} hunger, +${m.health} health.`, 'info');
      return { result: 'cooked', events: 0 };
    }
    if (state.inventory.crabmeat >= 1) {
      state.inventory.crabmeat -= 1;
      const m = meal(METERS.crabmeatHunger, METERS.crabmeatHealth, 0);
      state.meters.hunger = clamp(state.meters.hunger + m.hunger, 0, METERS.max);
      state.meters.health = clamp(state.meters.health + m.health, 0, state.maxHp);
      addScore(5, state.player.x, state.player.y - 30);
      pushToast(`Cooked crab meat! +${m.hunger} hunger, +${m.health} health.`, 'info');
      return { result: 'cooked', events: 0 };
    }
    // The catch, cooked: Silverfin, Ember Eel, Golden Koi — the Koi
    // also steadies the nerves (+sanity). Herbalist lifts them all +20%.
    if (state.inventory.fish >= 1) {
      state.inventory.fish -= 1;
      const m = meal(METERS.fishHunger, METERS.fishHealth, 0);
      state.meters.hunger = clamp(state.meters.hunger + m.hunger, 0, METERS.max);
      state.meters.health = clamp(state.meters.health + m.health, 0, state.maxHp);
      addScore(5, state.player.x, state.player.y - 30);
      pushToast(`Cooked Silverfin! +${m.hunger} hunger, +${m.health} health.`, 'info');
      return { result: 'cooked', events: 0 };
    }
    if (state.inventory.eel >= 1) {
      state.inventory.eel -= 1;
      const m = meal(METERS.eelHunger, METERS.eelHealth, 0);
      state.meters.hunger = clamp(state.meters.hunger + m.hunger, 0, METERS.max);
      state.meters.health = clamp(state.meters.health + m.health, 0, state.maxHp);
      addScore(5, state.player.x, state.player.y - 30);
      pushToast(`Cooked Ember Eel! +${m.hunger} hunger, +${m.health} health.`, 'info');
      return { result: 'cooked', events: 0 };
    }
    if (state.inventory.koi >= 1) {
      state.inventory.koi -= 1;
      const m = meal(METERS.koiHunger, METERS.koiHealth, METERS.koiSanity);
      state.meters.hunger = clamp(state.meters.hunger + m.hunger, 0, METERS.max);
      state.meters.health = clamp(state.meters.health + m.health, 0, state.maxHp);
      state.meters.sanity = clamp(state.meters.sanity + m.sanity, 0, METERS.max);
      addScore(5, state.player.x, state.player.y - 30);
      pushToast(`Cooked Golden Koi! +${m.hunger} hunger, +${m.health} health, +${m.sanity} sanity.`, 'info');
      return { result: 'cooked', events: 0 };
    }
    return { result: 'need-berries', events: 0 };
  }

  /** Feed the Ember — one wrapper so every fuel path (wood, shard,
   *  resin, glowdust, wisp, shroom, fish…) flares the same ember burst
   *  at the nearest lit fire (or at the keeper, with no fire yet). */
  function feedEmber() {
    const r = feedEmberInner();
    if (r.result === 'fed') {
      let bx = state.player.x;
      let by = state.player.y;
      for (const s of state.structures) {
        if (s.lit && (s.kind === 'campfire' || s.kind === 'signal')) { bx = s.x; by = s.y; break; }
      }
      burst(bx, by, 24, 'spark', 8, { color: '#ffb347', speed: 70, up: 110 });
    }
    return r;
  }

  function feedEmberInner() {
    if (state.inventory.wood >= 1) {
      state.inventory.wood -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.feedEmber, 0, METERS.max);
      pushToast('The Ember flares! +12', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    if (state.inventory.shard >= 1) {
      state.inventory.shard -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.shardEmber, 0, METERS.max);
      pushToast('Ember shard feeds the Ember! +20', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    if (state.inventory.resin >= 1) {
      state.inventory.resin -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.resinEmber, 0, METERS.max);
      pushToast('Resin feeds the Ember! +8', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    if (state.inventory.glowdust >= 1) {
      state.inventory.glowdust -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.glowdustEmber, 0, METERS.max);
      pushToast('Glowdust feeds the Ember! +6', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    // A wisp-light feeds the Ember +15 — the eat/use path for the drop:
    // Q spends it like glowdust when there is no wood or glowdust left.
    if (state.inventory.wisp >= 1) {
      state.inventory.wisp -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.wispEmber, 0, METERS.max);
      pushToast('Wisp-light feeds the Ember! +15', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    // A glowshroom feeds the Ember +8 — the use path for the mimic's
    // drop (its other use is the Hunter's Charm's fang, not the shroom):
    // Q spends it when there is no wood, glowdust or wisp-light left.
    if (state.inventory.shroom >= 1) {
      state.inventory.shroom -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.shroomEmber, 0, METERS.max);
      pushToast('Glowshroom feeds the Ember! +8', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    // The catch burns too, cheapest first: Silverfin, Ember Eel, Golden
    // Koi, then the Pearl — the rare ones burn last, and brightest.
    if (state.inventory.fish >= 1) {
      state.inventory.fish -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.fishEmber, 0, METERS.max);
      pushToast('Silverfin feeds the Ember! +10', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    if (state.inventory.eel >= 1) {
      state.inventory.eel -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.eelEmber, 0, METERS.max);
      pushToast('Ember Eel feeds the Ember! +15', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    if (state.inventory.koi >= 1) {
      state.inventory.koi -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.koiEmber, 0, METERS.max);
      pushToast('Golden Koi feeds the Ember! +30', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    if (state.inventory.pearl >= 1) {
      state.inventory.pearl -= 1;
      state.meters.ember = clamp(state.meters.ember + METERS.pearlEmber, 0, METERS.max);
      pushToast('Pearl feeds the Ember! +25', 'info');
      return { result: 'fed', events: completeGoal('feed') };
    }
    return { result: 'need-wood', events: 0 };
  }

  function befriendWolf() {
    // Only ordinary wolves can be befriended — never the Alpha, a boar or a moth.
    let wolf = null;
    let bestD = PLAYER.befriendRange;
    for (const w of state.wolves) {
      if (w.tamed || w.kind !== 'wolf') continue;
      const d = dist(state.player.x, state.player.y, w.x, w.y);
      if (d < bestD) { bestD = d; wolf = w; }
    }
    if (!wolf) return { result: 'no-wolf', events: 0 };
    if (state.inventory.berries < 2) return { result: 'need-berries', events: 0 };
    faceToward(wolf.x, wolf.y);
    state.inventory.berries -= 2;
    wolf.tamed = true;
    wolf.mode = 'tamed';
    wolf.state = 'chase';
    wolf.wave = false;
    state.friends += 1;
    // Hearts rise off the new friend — befriending should look warm.
    burst(wolf.x, wolf.y, 24, 'heart', 5, { color: '#f28ba0', speed: 30, up: 50, grav: -20 });
    let events = 0;
    if (!state.discoveredFriend) {
      state.discoveredFriend = true;
      addScore(GATHER.discoveryBonus, wolf.x, wolf.y - 30);
      pushToast(`First wolf friend! +${GATHER.discoveryBonus}`, 'info');
    }
    pushToast('A wolf takes the berries — and stays to fight beside you.', 'goal');
    return { result: 'befriended', events };
  }

  // -- Batch C buildings --
  /** The watchtower the keeper stands by (within 200 px), or null —
   *  a tower only scouts while manned. */
  function activeWatchtower() {
    for (const s of state.structures) {
      if (s.kind === 'watchtower' && dist(state.player.x, state.player.y, s.x, s.y) <= BUILD.watchtowerNear) return s;
    }
    return null;
  }

  /** Mark every fog cell within `radius` of (x, y) explored — the
   *  watchtower's reveal, in the same cell grid step() marks by walking. */
  function markExploredAround(x, y, radius) {
    const origin = ISLAND.centre - ISLAND.edge;
    const cell = state.mapCell;
    const gx0 = Math.floor((x - radius - origin) / cell);
    const gx1 = Math.floor((x + radius - origin) / cell);
    const gy0 = Math.floor((y - radius - origin) / cell);
    const gy1 = Math.floor((y + radius - origin) / cell);
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const cx = origin + gx * cell + cell / 2;
        const cy = origin + gy * cell + cell / 2;
        if (dist(cx, cy, x, y) <= radius) state.explored.add(`${gx},${gy}`);
      }
    }
  }

  /** Harvest the nearest ripe farm within reach: its berries go in the
   *  pack. Called from clickAt — farms are clicked, like nodes. */
  function harvestFarm(farm) {
    const berries = farm.berries || 0;
    if (berries <= 0) return { result: 'not-ripe', events: 0 };
    faceToward(farm.x, farm.y);
    farm.berries = 0;
    farm.t = 0;
    state.inventory.berries += berries;
    addScore(3, farm.x, farm.y - 30);
    pushToast(`Harvested ${berries} berries from the farm.`, 'info');
    return { result: 'harvested', events: 0 };
  }

  // -- fishing (Batch F) --
  /** Reeling in only works near the bobber: the line stays where it
   *  was cast, and a keeper who wandered off must walk back to it. */
  const REEL_RANGE = 400;

  /** Cast a line: needs the rod, and the keeper must stand close to the
   *  shore — the bobber lands just past the island edge, in the water. */
  function castLine() {
    if (!state.tools.rod) return { result: 'need-rod', events: 0 };
    const dCentre = dist(state.player.x, state.player.y, ISLAND.centre, ISLAND.centre);
    if (dCentre < ISLAND.edge - FISHING.shoreDist) return { result: 'need-shore', events: 0 };
    const dirX = dCentre > 0.01 ? (state.player.x - ISLAND.centre) / dCentre : 1;
    const dirY = dCentre > 0.01 ? (state.player.y - ISLAND.centre) / dCentre : 0;
    // The keeper faces the water while the line is out.
    state.player.facing = Math.atan2(dirY, dirX);
    state.fishing = {
      x: ISLAND.centre + dirX * (ISLAND.edge + FISHING.castBeyond),
      y: ISLAND.centre + dirY * (ISLAND.edge + FISHING.castBeyond),
      state: 'waiting',
      t: 0,
      biteT: FISHING.biteMin + rng() * (FISHING.biteMax - FISHING.biteMin),
    };
    // The cast lands with a splash — the line has a visible arrival.
    burst(state.fishing.x, state.fishing.y, 4, 'splash', 6, { color: '#bfe3ff', speed: 50, up: 70 });
    pushToast('Line cast — wait for a bite…', 'info');
    return { result: 'cast', events: 0 };
  }

  /** Reel in: too early and the line comes back empty; on a bite, roll
   *  the catch table — Silverfin, night Ember Eel, Deep Isle Golden Koi,
   *  driftwood, water-worn stone, or a rare Pearl (+25 score). */
  function reelIn() {
    const f = state.fishing;
    if (!f) return { result: 'no-line', events: 0 };
    if (f.state === 'waiting') {
      state.fishing = null;
      pushToast('Reeled in too early — the fish never came.', 'info');
      return { result: 'too-early', events: 0 };
    }
    // The line is still in the water where it was cast: reeling in
    // from across the island used to catch fish from 1600 px away.
    // The bite stays on the hook while the keeper walks back.
    if (dist(state.player.x, state.player.y, f.x, f.y) > REEL_RANGE) {
      pushToast('Too far from the line — walk back to the bobber!', 'warn');
      return { result: 'too-far', events: 0 };
    }
    state.fishing = null;
    // The catch breaks the surface — a bigger splash than the cast.
    burst(f.x, f.y, 4, 'splash', 10, { color: '#bfe3ff', speed: 70, up: 90 });
    const roll = rng();
    const deep = zoneAt(state.player.x, state.player.y) === 'deep';
    const night = state.phase === 'night' || state.phase === 'dusk';
    let caught = '';
    if (roll < FISHING.silverfin) {
      state.inventory.fish += 1;
      caught = 'Silverfin';
    } else if (roll < FISHING.eel) {
      if (night) { state.inventory.eel += 1; caught = 'Ember Eel'; }
      else { state.inventory.fish += 1; caught = 'Silverfin'; }
    } else if (roll < FISHING.koi) {
      if (deep) { state.inventory.koi += 1; caught = 'Golden Koi'; }
      else { state.inventory.fish += 1; caught = 'Silverfin'; }
    } else if (roll < FISHING.wood) {
      state.inventory.wood += 3;
      caught = 'driftwood';
    } else if (roll < FISHING.stone) {
      state.inventory.stone += 2;
      caught = 'water-worn stone';
    } else {
      state.inventory.pearl += 1;
      addScore(FISHING.pearlScore, state.player.x, state.player.y - 30);
      caught = 'a Pearl';
    }
    if (caught === 'driftwood') pushToast('Caught driftwood! +3 wood.', 'info');
    else if (caught === 'water-worn stone') pushToast('Caught a water-worn stone! +2 stone.', 'info');
    else if (caught === 'a Pearl') pushToast(`Caught a Pearl! +${FISHING.pearlScore} score — it burns bright in the Ember.`, 'goal');
    else pushToast(`Caught ${caught === 'Silverfin' ? 'a' : 'an'} ${caught}! Cook it by the fire (C) or feed the Ember (Q).`, 'goal');
    return { result: 'caught', catch: caught, events: 0 };
  }

  /** One key (O) for the whole cast: no line -> cast, line out -> reel in. */
  function castOrReel() {
    if (state.fishing) return reelIn();
    return castLine();
  }

  // -- island events --
  function fireEvent() {
    state.eventsSeen += 1;
    const total = state.inventory.wood + state.inventory.stone + state.inventory.berries + state.inventory.fibre;
    const roll = rng();
    let kind;
    if (state.eventsSeen === 1) kind = roll < 0.34 ? 'bloom' : roll < 0.67 ? 'driftwood' : 'warmwind';
    else if (total > EVENTS.richStockpile && roll < EVENTS.harshChance) {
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
      pushToast('A lone wolf answers a distant howl… — offer berries (F), or click it to strike.', 'event');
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

  // -- day / night --
  function onPhaseEnter(next) {
    if (next === 'dusk') {
      spawnWave();
      scheduleAlpha(); // the night's Alpha: random time, random place
    } else if (next === 'dawn') {
      state.nightsSurvived += 1;
      const nextGoal = state.goals.find((g) => !g.done);
      const nextLabel = nextGoal ? nextGoal.label : 'Build the signal fire and be rescued';
      state.dawnSummary = {
        title: `Dawn breaks — night ${state.day} survived`,
        t: 0, // shown 6 s or until key/click
        lines: [
          `Nights survived: ${state.nightsSurvived}   ·   Score: ${state.score}`,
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
      // Tamed/wave wolves leave at dawn.
      for (let i = state.wolves.length - 1; i >= 0; i -= 1) {
        if (state.wolves[i].tamed || state.wolves[i].wave) state.wolves.splice(i, 1);
      }
      pushToast('Dawn breaks — the surviving wolves melt back into the trees.', 'info');
      state.finalWave = false;
      state.waveDelayed = false; // a held wave never survives into daylight
      if (state.nightsSurvived >= 1) completeStarter('night1');
      if (state.rescuePending && !state.outcome) {
        state.outcome = 'won';
        state.outcomeReason = 'rescued';
        state.won = true;
        state.dead = false;
        state.ship.progress = 0.9;
        state.runStory = `Rescued at dawn on day ${state.day + 1}! ${buildRunStory()}`;
        state.banner = { text: state.stoneBlessing ? 'A ship turns to the true keeper — rescued!' : 'A ship turns toward your light — rescued!', sub: '', t: 0, dur: 6 };
      }
    }
  }

  // -- the step --
  /** One fixed step. `move` = {x, y, sprint}, normalised. With `harmless`
   *  (title backdrop) time passes and wolves drift, but nothing drains,
   *  scores or hurts the keeper. */
  function step(dt, move, harmless) {
    if (state.outcome) return 0;
    let events = 0;
    const player = state.player;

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

    if (!harmless && state.waveDelayed && !state.wardenActive
      && (state.phase === 'dusk' || state.phase === 'night')) {
      state.waveDelayed = false;
      spawnWave();
    }

    if (player.attackT > 0) player.attackT = Math.max(0, player.attackT - dt);
    if (player.gatherT > 0) player.gatherT = Math.max(0, player.gatherT - dt);
    if (player.invulnT > 0) player.invulnT = Math.max(0, player.invulnT - dt);
    player.invulnerable = player.invulnT;
    if (player.chopAnim > 0) player.chopAnim = Math.max(0, player.chopAnim - dt * 3);
    if (player.hitFlash > 0) player.hitFlash = Math.max(0, player.hitFlash - dt * 2);
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 25);
    if (state.banner) {
      state.banner.t += dt;
      if (state.banner.t >= state.banner.dur) state.banner = null;
    }
    if (state.dawnSummary) {
      state.dawnSummary.t += dt;
      if (state.dawnSummary.t >= 6) state.dawnSummary = null;
    }
    if (state.tooFar) {
      state.tooFar.t += dt;
      if (state.tooFar.t > 1.2) state.tooFar = null;
    }
    // First-frame pointer to the nearest tree.
    if (!harmless && !state.discoveredGather && !state.tutToast && state.elapsed > 0) {
      state.tutToast = true;
      pushToast('Click a tree to gather wood', 'info', true);
    }
    for (let i = state.toasts.length - 1; i >= 0; i -= 1) {
      state.toasts[i].t += dt;
      if (state.toasts[i].t >= state.toasts[i].dur) state.toasts.splice(i, 1);
    }
    for (let i = state.floaters.length - 1; i >= 0; i -= 1) {
      state.floaters[i].life -= dt;
      if (state.floaters[i].life <= 0) state.floaters.splice(i, 1);
    }

    // Particles live and die here: life ticks down, velocity carries
    // them, gravity pulls the rise back to the ground (buoyant kinds —
    // dust, smoke — rise instead), and the dead are removed. Without
    // this loop a burst would render at full strength forever.
    for (let i = state.particles.length - 1; i >= 0; i -= 1) {
      const p = state.particles[i];
      p.life -= dt;
      if (p.life <= 0) { state.particles.splice(i, 1); continue; }
      p.x += (p.vx || 0) * dt;
      p.y += (p.vy || 0) * dt;
      if (p.vz !== undefined) {
        p.vz -= (p.grav || 0) * dt;
        p.z = Math.max(0, (p.z || 0) + p.vz * dt);
        if (p.z === 0) p.vz = 0;
      }
    }

    // A stagger timer ticks down first: while it runs the keeper is
    // knocked around and no movement key answers.
    if (player.kbT > 0) player.kbT = Math.max(0, player.kbT - dt);
    // A move vector longer than 1 (an unnormalised diagonal from a
    // caller that skipped input.moveVector) would run faster than the
    // walk speed: clamp it to unit length, and drop non-finite input
    // instead of letting NaN into the position.
    let mx = 0;
    let my = 0;
    if (move && Number.isFinite(move.x) && Number.isFinite(move.y)) {
      mx = move.x;
      my = move.y;
      const len = Math.hypot(mx, my);
      if (len > 1) { mx /= len; my /= len; }
    }
    const moving = !player.kbT && (mx !== 0 || my !== 0);
    player.moving = !!moving;
    if (moving) {
      const sprinting = !!move.sprint && state.meters.stamina > 0;
      // Boarhide Boots +25, Stoneback Plate -10 (sprint is a burst).
      const speed = sprinting ? PLAYER.sprintSpeed : playerWalkSpeed();
      player.sprinting = sprinting;
      movePlayer(mx * speed * dt, my * speed * dt);
      player.facing = Math.atan2(my, mx);
      const dCentre = dist(player.x, player.y, ISLAND.centre, ISLAND.centre);
      if (dCentre > ISLAND.edge) {
        const scale = ISLAND.edge / dCentre;
        player.x = ISLAND.centre + (player.x - ISLAND.centre) * scale;
        player.y = ISLAND.centre + (player.y - ISLAND.centre) * scale;
      }
      // Footstep dust: a small puff at the keeper's feet every step
      // (faster while sprinting), so walking reads as walking.
      player.stepT -= dt;
      if (player.stepT <= 0) {
        player.stepT = sprinting ? 0.16 : 0.28;
        burst(player.x, player.y, 2, 'dust', 1, { speed: 12, up: 10, life: 0.5, size: 2, color: '#cfc8b8', grav: -25 });
      }
    } else {
      player.sprinting = false;
    }
    // Knockback slide: the keeper slides away from the blow, the push
    // decaying fast, and stops at the island's edge — and at any trunk
    // or raised structure in the way (the slide used to carry the
    // keeper straight through a tree).
    if (player.kbVX || player.kbVY) {
      player.x += player.kbVX * dt;
      player.y += player.kbVY * dt;
      pushOutOfSolids();
      const decay = Math.max(0, 1 - dt * 5);
      player.kbVX *= decay;
      player.kbVY *= decay;
      if (Math.hypot(player.kbVX, player.kbVY) < 12) { player.kbVX = 0; player.kbVY = 0; }
      // The slide kicks up dust too — a heavy hit should look heavy.
      player.stepT -= dt;
      if (player.stepT <= 0) {
        player.stepT = 0.1;
        burst(player.x, player.y, 2, 'dust', 1, { speed: 20, up: 8, life: 0.4, size: 2, color: '#cfc8b8', grav: -25 });
      }
      const dCentre = dist(player.x, player.y, ISLAND.centre, ISLAND.centre);
      if (dCentre > ISLAND.edge) {
        const scale = ISLAND.edge / dCentre;
        player.x = ISLAND.centre + (player.x - ISLAND.centre) * scale;
        player.y = ISLAND.centre + (player.y - ISLAND.centre) * scale;
      }
    }

    // Nodes regrow after 120 s.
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
        * (state.tools.torch ? METERS.emberTorchMultiplier : 1)
        * (state.stoneBlessing ? 0.85 : 1)
        * (state.talents.keeper ? TALENTS.keeper.emberMult : 1); // Keeper's Light (S3): Ember -20%
      m.ember = clamp(m.ember - emberRate * dt, 0, METERS.max);
      // Warm Blood (S2): hunger drains 25% slower.
      m.hunger = clamp(m.hunger - METERS.hungerDrain * (state.talents.warm ? TALENTS.warm.hungerMult : 1) * dt, 0, METERS.max);
      if (player.sprinting) {
        m.stamina = clamp(m.stamina - (state.day === 1 ? METERS.sprintStaminaDay1 : METERS.sprintStamina) * dt, 0, METERS.max);
      } else {
        m.stamina = clamp(m.stamina + METERS.staminaRegen * dt, 0, METERS.max);
      }
      // The Mothwing Cloak halves every sanity drain (night, low Ember,
      // wolf dread); firelight restore and daylight restore are untouched.
      const drainMult = sanityDrainMult();
      let sanityRate = state.phase === 'night' ? -METERS.sanityNight * drainMult : state.phase === 'dusk' ? -METERS.sanityDusk * drainMult : METERS.sanityDay;
      if (m.ember < 30) sanityRate -= METERS.sanityLowEmber * drainMult;
      // Only wolves and the Alpha unset the keeper; boars and moths do not.
      const wolfNear = state.wolves.some((w) => !w.tamed && (w.kind === 'wolf' || w.kind === 'alpha')
        && dist(w.x, w.y, player.x, player.y) < 300);
      if (wolfNear) sanityRate -= METERS.sanityWolfNear * drainMult;
      const nearFire = nearestLitFire(player.x, player.y);
      if (nearFire && nearFire.d <= 200) sanityRate += METERS.sanityFire;
      m.sanity = clamp(m.sanity + sanityRate * dt, 0, METERS.max);
      if (m.hunger <= 0) {
        m.health -= METERS.starveHealthDrain * dt;
        if (m.health <= 0) {
          if (spendLastStand(false)) {
            // Last Stand spent itself instead of starving.
          } else {
            m.health = 0;
            events |= lose('starved');
          }
        }
      } else if (m.sanity > 0) {
        let regen = METERS.healthRegen;
        if (nearStructure('shelter', 160)) regen += METERS.shelterRegen;
        m.health = clamp(m.health + regen * dt, 0, state.maxHp);
      }

      // -- poison clouds (Spore Spitter shots): -2 health/s, -1 sanity/s --
      if (!state.outcome) {
        const inCloud = state.clouds.some((c) => dist(player.x, player.y, c.x, c.y) < MONSTERS.spitter.cloudRadius);
        if (inCloud) {
          m.health -= MONSTERS.spitter.cloudHealth * dt;
          // The Mothwing Cloak halves the cloud's sanity drain too.
          m.sanity = clamp(m.sanity - MONSTERS.spitter.cloudSanity * sanityDrainMult() * dt, 0, METERS.max);
          if (m.health <= 0) {
            if (spendLastStand(false)) {
              // Last Stand spent itself instead of the poison.
            } else {
              m.health = 0;
              events |= lose('slain');
            }
          }
        }
      }

      // -- island-event director --
      if (state.elapsed >= state.nextEventAt) events |= fireEvent();

      // -- daytime boar director --
      if (state.phase === 'day' && state.elapsed >= state.nextBoarAt) {
        state.nextBoarAt = state.elapsed + 25 + rng() * 20;
        spawnBoarAmbient();
      }

      // Day-2 Wildwood directors (day only; day-spawned persist into night). Day 1 untouched.
      if (state.day >= 2 && state.phase === 'day') {
        if (state.elapsed >= state.nextLurkerAt) {
          state.nextLurkerAt = state.elapsed + 45 + rng() * 25;
          spawnWildwoodAmbient('lurker');
        }
        if (state.elapsed >= state.nextSpitterAt) {
          state.nextSpitterAt = state.elapsed + 45 + rng() * 25;
          spawnWildwoodAmbient('spitter');
        }
      }

      // Day-3 Deep Isle directors (day only; Ember Torch gates the Deep Isle drain). Day 1-2 untouched.
      if (state.day >= 3 && state.phase === 'day') {
        if (state.elapsed >= state.nextCrabAt) {
          state.nextCrabAt = state.elapsed + 50 + rng() * 30;
          spawnDeepAmbient('crab');
        }
        if (state.elapsed >= state.nextMimicAt) {
          state.nextMimicAt = state.elapsed + 50 + rng() * 30;
          spawnDeepAmbient('mimic');
        }
      }

      // -- random boss refresh: the Alpha and the Warden arrive at a
      // random time and place in the night, with a 2 s warning first
      // (see bossDirector). No fixed point, no fixed time any more.
      events |= bossDirector(dt);

      // -- Batch C buildings: farms regrow, and a manned watchtower
      // reveals the fog around it.
      for (const s of state.structures) {
        if (s.kind === 'farm') {
          s.t = (s.t || 0) + dt;
          if (s.t >= BUILD.farmRegrow) {
            s.t = 0;
            if ((s.berries || 0) < BUILD.farmMax) {
              s.berries = BUILD.farmMax;
              pushToast('The farm crop is ripe — click it to harvest.', 'info');
            }
          }
        }
      }
      const tower = activeWatchtower();
      if (tower) markExploredAround(tower.x, tower.y, BUILD.watchtowerReveal);

      // -- Fishing: the bite timer runs down, then the 1.2 s window —
      // miss it and the fish is gone.
      if (state.fishing) {
        const f = state.fishing;
        f.t += dt;
        f.biteT -= dt;
        if (f.state === 'waiting' && f.biteT <= 0) {
          f.state = 'bite';
          f.biteT = FISHING.biteWindow;
          pushToast('A bite! Reel in NOW! (O)', 'warn');
          pushFloater(f.x, f.y - 30, '!');
        } else if (f.state === 'bite' && f.biteT <= 0) {
          state.fishing = null;
          pushToast('It got away…', 'info');
        }
      }

      // -- Memory Compass pickup: once all 5 stones are read it waits at
      // the spawn point; walking over it seats it in an accessory slot
      // (max 2 — the oldest accessory is put away, as always).
      if (state.compassSpot && !state.compassSpot.taken
        && dist(player.x, player.y, state.compassSpot.x, state.compassSpot.y) <= 70) {
        state.compassSpot.taken = true;
        state.tools.compass = true;
        const removed = slotAccessory('compass');
        const names = { lamp: 'Lure Lamp', charm: "Hunter's Charm", boots: 'Boarhide Boots' };
        pushToast(removed
          ? `Memory Compass found! It points to the unread stones and the bosses — ${names[removed]} put away.`
          : 'Memory Compass found! It points to the unread stones and the bosses.', 'goal');
      }
    }

    // -- wolves --
    // Snapshot: a kill inside updateWolf splices state.wolves.
    for (const wolf of [...state.wolves]) {
      if (!state.wolves.includes(wolf)) continue; // killed earlier this step
      const px = wolf.x;
      const py = wolf.y;
      events |= updateWolf(wolf, dt, harmless);
      if (state.wolves.includes(wolf)) {
        // No monster ever drifts further out to sea than where it
        // started: a step that would carry it further from the island
        // centre than it already is, past the shore, is undone — a
        // fleeing wolf, a panicked spitter or a circling nightwing
        // rides the rim instead of running off into the water. A step
        // back toward the island is always allowed, so a wave wolf
        // spawned in the shallows still walks in at its old pace
        // (clamping it to the shore instead teleported it to the ring
        // and broke the night-1 sanity balance).
        const dBefore = dist(px, py, ISLAND.centre, ISLAND.centre);
        const dAfter = dist(wolf.x, wolf.y, ISLAND.centre, ISLAND.centre);
        if (dAfter > ISLAND.edge && dAfter > dBefore) {
          wolf.x = px;
          wolf.y = py;
        }
        // Render mirrors: facing follows movement, state mirrors mode.
        if (wolf.x !== px || wolf.y !== py) wolf.facing = Math.atan2(wolf.y - py, wolf.x - px);
        wolf.state = wolf.mode === 'tamed' ? 'chase' : wolf.mode;
      }
      if (state.outcome) break;
    }

    // -- spore shots arc to their locked spot, then leave a poison cloud --
    for (let i = state.shots.length - 1; i >= 0; i -= 1) {
      const s = state.shots[i];
      s.t += dt;
      const f = Math.min(1, s.t / s.dur);
      s.x = s.ox + (s.tx - s.ox) * f;
      s.y = s.oy + (s.ty - s.oy) * f;
      if (s.t >= s.dur) {
        state.shots.splice(i, 1);
        state.clouds.push({ x: s.tx, y: s.ty, t: 0, dur: MONSTERS.spitter.cloudSeconds });
        if (!state.outcome && dist(state.player.x, state.player.y, s.tx, s.ty) < MONSTERS.spitter.cloudRadius) {
          events |= damagePlayer(MONSTERS.spitter.sporeDamage, 'spitter');
        }
      }
    }
    for (let i = state.clouds.length - 1; i >= 0; i -= 1) {
      state.clouds[i].t += dt;
      if (state.clouds[i].t >= state.clouds[i].dur) state.clouds.splice(i, 1);
    }

    // -- derived display state --
    const zoneKey = zoneAt(player.x, player.y);
    state.zone = zoneKey;
    state.deepWarning = zoneKey === 'deep' && !state.tools.torch;
    state.sanityFray = state.meters.sanity < METERS.sanityFray;
    state.whisper = state.sanityFray;
    state.isNight = state.phase === 'night';
    state.night = state.isNight;
    // Ember light pool: torch +40, the Lure Lamp +40% more, and the
    // Mothwing Cloak widens it 10% at night (night vision) — capped at 300.
    let light = 90 + state.meters.ember * 1.5 + (state.tools.torch ? 40 : 0);
    if (hasAccessory('lamp')) light *= LAMP.lightMult;
    if (state.armour === 'mothwing' && state.isNight) light *= ARMOUR.mothwing.nightVision;
    state.lightRadius = Math.min(300, light);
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

  // -- staging helpers for shots.js --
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
    // Staging a wave with its boss: the Alpha arrives with the wave here
    // (live play schedules it at a random time instead — see bossDirector).
    if (withAlpha === undefined ? night >= 2 : withAlpha) spawnAlphaNow();
    state.day = savedDay;
  }

  function stagePlace(kind, x, y) {
    const structure = { kind, x, y, lit: kind === 'campfire' || kind === 'signal' };
    if (kind === 'farm') { structure.berries = 0; structure.t = 0; }
    state.structures.push(structure);
    if (kind === 'signal') {
      state.signalBuilt = true;
      state.rescuePending = true;
    }
    return structure;
  }

  reset();
  // -- HUD panels (Batch 6) ---------------------------------------------
  // One place owns the on-demand panel bits, so main.js key handling and
  // the tests flip the same state: 'goals' (L), 'inventory' (I),
  // 'largeMap' (M). Returns the new value, or false for an unknown panel.
  function toggleUi(panel) {
    const key = panel === 'goals' ? 'showGoals'
      : panel === 'inventory' ? 'showInventory'
        : panel === 'largeMap' ? 'largeMap' : '';
    if (!key) return false;
    state.ui[key] = state.ui[key] !== true;
    return state.ui[key];
  }

  return {
    state, reset, step, clickAt, tryGatherAt, tryAttackAt, tryShootAt, tryInteract, tryBuild, tryBuildAt, buildCheck, tryCraft,
    buyTalent, eatBerry, useSalve, cookMeal, feedEmber, befriendWolf, castOrReel, activeWatchtower, toast: pushToast, toggleUi,
    zoneAt, spawnWolf, placeStructure: stagePlace,
    stageGive, stageSetTime, stageSpawnWave, stagePlace,
  };
}
