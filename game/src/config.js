// Ember Isle v2 — every tuning number and piece of fixed content in one
// place. The playfield is a fixed 1280x720 logical area; the island lives
// in world ground-plane coordinates (0..3400, centre 1700,1700).

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** Where the best score is kept between visits (this browser only). */
export const BEST_KEY = 'ember-isle.best';

/** Logical view size the renderer scales to the window. */
export const FIELD = { width: 1280, height: 720 };

/** Island geometry, in ground-plane units. */
export const ISLAND = { size: 3400, centre: 1700, edge: 1630 };

/** Spawn point: the west beach, where the keeper washes ashore. */
export const SPAWN = { x: 300, y: 1700 };

/** The west beach: a sand band on the island's western shore, where the
 *  sea meets the land. angle = due west (radians), halfAngle = how wide
 *  the beach sector opens, depth = how far inland the sand reaches. */
export const BEACH = { angle: Math.PI, halfAngle: 1.0, depth: 240 };

/** Zone radii from the island centre: Meadow < meadow, Wildwood < wildwood, else Deep Isle. */
export const ZONES = { meadow: 740, wildwood: 1350 };

/** Ground tile size in world units; one tile draws as a 32x16 iso diamond. */
export const TILE = 32;

/** One full day, in seconds, and the phase boundaries inside it. */
export const DAY_LENGTH = 180;
export const PHASE_DAY_END = 80; // day -> dusk
export const PHASE_DUSK_END = 95; // dusk -> night
export const PHASE_NIGHT_END = 160; // night -> dawn

export const PLAYER = {
  speed: 230,
  sprintSpeed: 350,
  radius: 16,
  attackRange: 140, // reach for chop / fight
  clickRadius: 70, // click must land this close to select
  attackDamage: 34,
  hatchetDamage: 46,
  attackCooldown: 0.45,
  gatherCooldown: 0.45,
  gatherStamina: 4,
  interactRange: 90, // stone-read / befriend range
  befriendRange: 130,
  cookRange: 170, // cook range to a lit fire
  benchRange: 140, // craft range to a bench
};

/** Meter drains / restores, per second unless noted. */
export const METERS = {
  max: 100,
  hungerDrain: 0.7,
  emberDay: 0.45,
  emberDusk: 0.45,
  emberNight: 0.55,
  emberDeepMultiplier: 1.5, // Deep Isle, no Torch
  emberTorchMultiplier: 0.75,
  feedEmber: 12, // per wood (Q)
  berryHunger: 30,
  mealHunger: 80,
  mealHealth: 12,
  mealSanity: 12,
  meatHunger: 100, // cooked boar meat (C by the fire)
  meatHealth: 8,
  crabmeatHunger: 100, // cooked crab meat (C by the fire) — same as boar meat
  crabmeatHealth: 8,
  shroomEmber: 8, // per glowshroom fed to the Ember (Q, when out of wood, glowdust and wisp-light)
  shardEmber: 20, // per ember shard fed to the Ember (Q, after wood — the Deep Isle's rare fuel)
  fishEmber: 10, // per Silverfin fed to the Ember (Q, late in the chain)
  eelEmber: 15, // per Ember Eel fed to the Ember (Q)
  koiEmber: 30, // per Golden Koi fed to the Ember (Q — the rare catch burns brightest)
  pearlEmber: 25, // per Pearl fed to the Ember (Q)
  resinEmber: 8, // per resin fed to the Ember (Q, after wood and shard — fuel or building, never both)
  salveHeal: 30, // Healing Salve restores this much health (Herbalist: +20%)
  fishHunger: 80, // cooked Silverfin: hunger (Herbalist: +20%)
  fishHealth: 8, // cooked Silverfin: health
  eelHunger: 100, // cooked Ember Eel: hunger
  eelHealth: 12, // cooked Ember Eel: health
  koiHunger: 100, // cooked Golden Koi: hunger
  koiHealth: 15, // cooked Golden Koi: health
  koiSanity: 5, // cooked Golden Koi: sanity
  glowdustEmber: 6, // per glowdust fed to the Ember (Q, when out of wood)
  wispEmber: 15, // per wisp-light fed to the Ember (Q, when out of wood and glowdust)
  starveHealthDrain: 2, // per s at hunger 0
  healthRegen: 0.8, // while fed and sane
  shelterRegen: 1.5, // extra while near a shelter
  sprintStamina: 12,
  sprintStaminaDay1: 6, // sprint costs half on day 1
  staminaRegen: 12,
  sanityNight: 0.9,
  sanityDusk: 0.15,
  sanityDay: 0.2, // sunlight restores
  sanityLowEmber: 0.8, // extra drain while Ember < 30
  sanityWolfNear: 1.0, // wolf within 300
  sanityFire: 0.6, // near lit fire (200)
  sanityStone: 15, // per stone read
  sanityMeal: 12,
  sanityBerry: 2,
  sanityLow: 40, // wolves sense further, hit harder
  sanityFray: 20, // screen frays
};

/** Gather yields. Zone bonus adds to the primary yield (wood / stone / berries). */
export const GATHER = {
  treeWood: 1,
  rockStone: 1,
  bushBerries: 1,
  bushFibre: 1,
  hatchetBonus: 1,
  zoneBonus: { meadow: 0, wildwood: 0, deep: 1 },
  /** Layered resources (Batch B): herbs grow in the Meadow, ember
   *  crystals only in the Deep Isle; pine trees bleed resin, deadwood
   *  trees carry glowshrooms. */
  herbHerb: 1, // one herb per herb bush (+Keen Eye, no zone bonus)
  crystalShard: 1, // one ember shard per crystal (+Deep Isle bonus)
  pineResin: 1, // one resin per pine gathered
  deadwoodShroom: 1, // one glowshroom per deadwood tree gathered
  regrowSeconds: 120,
  streakWindow: 10, // keep the streak
  streakBonusEvery: 3, // every 3rd gather pays +5
  streakBonus: 5,
  discoveryBonus: 5, // first gather/berry/stone/friend/craft
};

/** Build and craft costs, in resources. */
export const COSTS = {
  campfire: { wood: 8, stone: 5 },
  shelter: { wood: 8, fibre: 4 },
  bench: { wood: 10, stone: 6 },
  signal: { wood: 16, stone: 8 },
  trap: { wood: 3, stone: 2 },
  /** Batch C: the new buildings. The Watchtower drinks Deep Isle
   *  materials (resin + a shard); the Farm is cheap Meadow work. */
  watchtower: { wood: 12, stone: 4, resin: 2, shard: 1 },
  farm: { wood: 4, fibre: 4, herb: 1 },
  rtrap: { wood: 3, stone: 2, resin: 2 },
  fence: { wood: 3, fibre: 2 },
  hatchet: { wood: 6, stone: 4 },
  cloak: { fibre: 6, stone: 2, pelt: 1 },
  torch: { wood: 3, stone: 2, pelt: 1 },
  /** Batch B: Healing Salve — bench-crafted from Meadow herbs. */
  salve: { herb: 2 },
  /** Batch F: Fishing Rod — bench-crafted, wood + fibre line. */
  rod: { wood: 4, fibre: 3 },
  bow: { root: 2, fibre: 4, wood: 2 },
  shiv: { spores: 3, stone: 2 },
  /** Batch 3: Mothwing Cloak (armour) + Lure Lamp (accessory). */
  mothwing: { glowdust: 6, fibre: 4 },
  lamp: { glowdust: 5, wood: 2, stone: 2 },
  /** Batch 4: Stoneback Plate (armour) + Hunter's Charm + Boarhide Boots
   *  (accessories — only two of the three fit at once). */
  plate: { shell: 3, fibre: 2 },
  charm: { fang: 1, fibre: 2 },
  boots: { meat: 2, fibre: 3 },
  /** Batch 5: Warden's Blade (weapon) + Warden's Plate (armour), both
   *  bench-crafted from the Hollow Warden's Heart. */
  blade: { heart: 1, stone: 6 },
  wardplate: { heart: 1, shell: 2 },
};

/** Fishing (Batch F): cast at the shore, wait for the bite, reel in
 *  inside the window — too early and the line comes back empty, too
 *  late and the fish is gone. Loot table cutoffs on one rng roll:
 *  Silverfin < silverfin, Ember Eel (night) < eel, Golden Koi (Deep
 *  Isle shore) < koi, driftwood < wood, water-worn stone < stone,
 *  else a Pearl (+25 score). */
export const FISHING = {
  shoreDist: 240, // must stand this close to the shore to cast
  castBeyond: 50, // the bobber lands this far past the island edge
  biteMin: 2, // seconds until a bite, min
  biteMax: 6, // seconds until a bite, max
  biteWindow: 1.2, // seconds to reel in once it bites
  silverfin: 0.5,
  eel: 0.72,
  koi: 0.82,
  wood: 0.9,
  stone: 0.95,
  pearlScore: 25,
};

export const BUILD = {
  trapMax: 3,
  /** Batch C: reinforced traps hit twice as hard (cap 2); fences cap 6. */
  rtrapMax: 2,
  rtrapDamage: 60, // vs 30 for a plain spike trap
  rtrapTrigger: 30, // same trip radius as a plain trap
  fenceMax: 6,
  fenceKeepAway: 120, // wolves keep this far from a fence post
  watchtowerReveal: 600, // fog revealed around a manned tower, px
  watchtowerSense: 800, // wolves within this of a manned tower show on the map
  watchtowerNear: 200, // the keeper must stand this close to man the tower
  farmRegrow: 60, // seconds to regrow a full crop
  farmYield: 3, // berries per harvest
  farmMax: 3, // berries a farm holds at most
  stonesToUnlockSignal: 3, // stones to unlock the signal
  emberToReadStone: 50, // read at Ember >= 50
  placeOffset: 48, // ahead of the keeper
  placeRange: 280, // placement mode: a structure only goes down this close to the keeper
};

/** Batch 1 monsters: Thornback Boar + Cinder Moth swarm. */
export const MONSTERS = {
  boar: {
    hp: 90,
    chargeDamage: 12,
    walkSpeed: 70, // slow graze
    chargeSpeed: 380,
    senseRange: 260, // paws the ground inside this range
    stopRange: 400, // gives up past this range
    windup: 0.8, // paw-the-ground telegraph, seconds
    stun: 1.5, // stunned after hitting a tree / rock / shore
    chargeMaxDist: 520, // a charge never runs further than this
    spawnRingMin: 1200, // Wildwood edge ring, from the island centre
    spawnRingMax: 1350,
    day1Cap: 2,
    cap: 3,
    meat: 2,
    fibre: 1,
    killScore: 15,
  },
  moth: {
    hp: 8,
    peckDamage: 2,
    flySpeed: 260,
    orbitRadius: 90, // circles the nearest firelight
    orbitSpeed: 1.2, // radians per second around the anchor
    diveRange: 260, // dives at the keeper inside this range
    diveSeconds: 0.8, // a dive lasts at most this long
    diveIntervalMin: 4,
    diveIntervalMax: 6,
    swarmMin: 3,
    swarmMax: 5,
    night1Count: 2, // night 1 stays winnable: a small swarm only
    glowdust: 1,
    killScore: 2,
  },
  /** Batch 2 monsters: Rootlurker + Spore Spitter (Wildwood, from day 2). */
  lurker: {
    hp: 50,
    pounceDamage: 10,
    burrowSpeed: 90, // slow crawl underground
    pounceSpeed: 300, // surfaced lunge
    breachRange: 180, // breaches inside this range
    breachWarn: 0.5, // warning ring before it surfaces, seconds
    fireKeepAway: 200, // will not breach within this of a lit fire
    hitsToReburrow: 2, // two surfaced hits and it digs in again
    surfacedGiveUp: 300, // re-burrows once the keeper is past this range
    spawnRingMin: 850, // Wildwood ring, from the island centre
    spawnRingMax: 1275,
    cap: 2,
    root: 1,
    killScore: 12,
  },
  spitter: {
    hp: 40,
    sporeDamage: 6, // the shot itself, on landing
    spitRangeMin: 220, // holds this distance, spitting as it retreats
    spitRangeMax: 300,
    fleeRange: 120, // closer than this it panics and runs (no melee)
    moveSpeed: 120,
    fleeSpeed: 170,
    spitInterval: 2.5, // seconds between spore shots
    shotTravel: 0.7, // arcing shot flight time, seconds
    cloudSeconds: 3, // poison cloud left where a shot lands
    cloudRadius: 50,
    cloudHealth: 2, // health/s while standing in a cloud
    cloudSanity: 1, // sanity/s while standing in a cloud
    spawnRingMin: 850,
    spawnRingMax: 1275,
    cap: 2,
    spores: 2,
    killScore: 10,
  },
  /** Batch 3 monsters: Mist Wisp + Nightwing (night, from night 2). */
  wisp: {
    hp: 25,
    driftSpeed: 160, // flying: a straight drift, trees and rocks do not block it
    drainRange: 150, // inside this it drains sanity
    drainSanity: 2, // sanity/s drained while close
    shriekDamage: 10, // -10 health when it shrieks at sanity 0
    shriekCooldown: 8, // seconds between shrieks, so it cannot chain-kill
    fireFleeRange: 150, // a lit campfire / signal / torch-lit keeper inside this makes it retreat
    lampRepelRange: 200, // the Lure Lamp repels it inside this range
    waveNight2: 2, // night-2 wave brings 2 (Wildwood / Deep Isle only)
    waveLater: 3, // night 3+ brings 3
    wisp: 1, // drops 1 wisp-light
    killScore: 8,
  },
  bat: {
    hp: 35,
    swoopDamage: 9, // damage on a swoop pass-through
    circleSpeed: 140, // circling overhead, unhittable
    circleRadius: 150, // orbit radius around the keeper
    swoopSpeed: 420,
    telegraph: 0.6, // red-line warning before the swoop, seconds
    swoopIntervalMin: 4, // seconds between swoops, circling
    swoopIntervalMax: 6,
    fireHesitation: 2, // +2 s to the interval near a lit campfire
    fireHesitationRange: 300, // "near" a lit campfire, from the keeper
    groundedSeconds: 1, // vulnerability on the ground after a swoop
    waveNight2: 1, // night-2 wave brings 1 (Deep Isle only)
    waveLater: 2, // night 3+ brings 2
    wing: 1, // drops 1 bat wing
    killScore: 5,
  },
  /** Batch 4 monsters: Stoneback Crab + Glimmercap Mimic (Deep Isle,
   *  all day, from day 3 — the Ember Torch is the natural gate). */
  crab: {
    hp: 160,
    clawDamage: 11, // claw attack
    clawRange: 90, // claw attack range
    speed: 80, // slow sidestep
    senseRange: 300, // closes in (in arcs) inside this range
    shellAt: 0.3, // retracts into its shell at 30% HP
    shellSeconds: 3, // shelled for 3 s: invulnerable from the front, +10 HP
    shellHeal: 10,
    spawnRingMin: 1360, // Deep Isle ring, from the island centre
    spawnRingMax: 1560,
    cap: 3,
    shell: 2, // drops 2 shell plates
    crabmeat: 1, // drops 1 crab meat
    killScore: 20,
  },
  mimic: {
    hp: 45,
    pounceDamage: 12,
    speed: 200, // fast once revealed
    revealRange: 80, // a keeper this close sees the jaws open
    revealSeconds: 0.5, // transformation moment before it pounces
    spawnRingMin: 1360, // Deep Isle ring, from the island centre
    spawnRingMax: 1560,
    cap: 2, // at most 2 in the Deep Isle at a time
    shroom: 3, // drops 3 glowshrooms
    fang: 1, // drops 1 mimic fang
    killScore: 20,
  },
  /** Batch 5 boss: Hollow Warden — Deep Isle, night 3+, at a fixed point
   *  in the deepest part of the ring (near the island edge). Approaching
   *  within 300 px wakes it; the fight is optional, the rescue does not
   *  need it. Every 25% HP lost it summons 2 Mist Wisps (at most 4
   *  summoned wisps alive at once); below 30% HP it enrages. */
  warden: {
    hp: 1200, // Playtest round 1: 600 HP died to the plain Hatchet in ~6 s,
    // before the first 10 s fire-line ever fired (900 HP still fell in
    // 9.3 s at perfect DPS). 1200 HP puts a Hatchet fight at ~12 s of
    // perfect DPS, ~18-20 s with dodging, so the fire-line, the summons
    // and the enrage all get to matter; the Blade still ends it faster.
    speed: 150, // enraged: 210
    enragedSpeed: 210,
    enrageAt: 0.3, // below 30% HP
    triggerRange: 300, // approach this close and the fight starts
    leashRange: 700, // flee past this and it walks home and sleeps again
    spawnX: 2975, // fixed point in the deepest Deep Isle
    spawnY: 2578,
    sweepDamage: 15, // 180° frontal arc
    sweepRange: 130, // arc reach
    sweepTelegraph: 0.8, // red-arc warning before the sweep, seconds
    sweepCooldown: 3, // seconds between sweeps
    firelineDamage: 10, // ground fissure fire-line
    firelineInterval: 10, // seconds between fire-lines
    firelineTelegraph: 0.8, // red-line warning before it fires, seconds
    firelineWidth: 45, // how close to the line the keeper must be to burn
    summonAt: [0.75, 0.5, 0.25], // HP fractions that summon 2 wisps each
    summonCount: 2,
    summonCap: 4, // at most 4 summoned wisps alive at once
    enragedSummonInterval: 10, // enraged: a summon tick every 10 s too
    heart: 1, // drops 1 Warden's Heart
    wisp: 3, // drops 3 wisp-lights
    killScore: 50,
  },
};

/** Batch 2 weapons: the Ember Hatchet stays the default melee weapon;
 *  only one weapon is equipped at a time (crafting a new one equips it). */
export const WEAPONS = {
  hatchet: { damage: 46, cooldown: 0.45, range: 140 },
  bow: {
    damage: 20,
    cooldown: 1.2, // one arrow every 1.2 s, arrows unlimited
    range: 320, // out-ranges the Spitter; hits flying targets too
    meleeDamage: 20, // a bow still swings up close
  },
  shiv: {
    damage: 40,
    cooldown: 0.45,
    range: 140,
    poisonSeconds: 3, // "spore poison": -3/s, ignores armour
    poisonDps: 3,
  },
  /** Batch 5 weapon: Warden's Blade — 60 attack, +50% vs bosses, and a
   *  hit splashes 50% damage to other monsters within 60 px. */
  blade: {
    damage: 60,
    cooldown: 0.45,
    range: 140,
    bossMult: 1.5, // +50% damage vs bosses (stacks additively with C4)
    splashRange: 60,
    splashMult: 0.5,
  },
};

/** Batch 3 equipment: Mothwing Cloak (armour) halves sanity drain and
 *  widens the night light a little; the Lure Lamp (accessory) widens the
 *  Ember light pool and keeps moths and wisps off the keeper. */
export const ARMOUR = {
  mothwing: { sanityMult: 0.5, nightVision: 1.1 },
  /** Batch 4: Stoneback Plate — damage taken -2, immune to charge
   *  knockback and stun, move speed -10. */
  plate: { reduction: 2, speedPenalty: 10 },
  /** Batch 5: Warden's Plate — max HP +25, damage taken -4, and the
   *  wisp shriek (sanity-0) deals no damage while it is worn. */
  wardplate: { maxHp: 25, reduction: 4 },
};
export const LAMP = { lightMult: 1.4 };

/** Batch 4 accessories: the Hunter's Charm breaks a mimic's disguise at
 *  200 px (a "!" gives it away) and adds +10% crit (x2 damage); the
 *  Boarhide Boots add +25 move speed and +0.3 s to charge-type
 *  telegraphs (boar windup, bat swoop). Only two accessories fit. */
export const CHARM = { revealRange: 200, critChance: 0.1, critMult: 2 };
export const BOOTS = { speed: 25, telegraphBonus: 0.3 };

/** Heavy hits knock the keeper back and stagger them (no input while
 *  staggered). The Stoneback Plate is immune: a charge only ever deals
 *  damage to a plated keeper. Speed is the initial slide velocity. */
export const KNOCKBACK = {
  boar: { speed: 300, stagger: 0.6 }, // a boar charge that connects
  warden: { speed: 340, stagger: 0.8 }, // the Warden's sweep
  alpha: { speed: 180, stagger: 0.35 }, // the Grey Alpha's bite
};

/** Batch 5 accessory: the Memory Compass appears at the spawn point once
 *  all 5 memory stones are read. Worn, the minimap shows all unread
 *  stones and the boss positions, and a gold arrow at the screen edge
 *  points at the nearest unread stone (then at the Warden, once every
 *  stone is read) — the Compass is a wayfinder, not a stat stick. It
 *  seats in an accessory slot like the others (max 2). */
export const COMPASS = {};

/** Talent tree: tier 1 in Batch 2, tier 2 in Batch 3, tier 3 in Batch 4
 *  (each tier-2/3 talent needs its branch's tier-1 first; the 2-point
 *  tier-4 talents S4/C4/G4 come in a later batch). Points: +1 per goal
 *  (8), +1 per memory stone read (5), +1 per boss kill (2) = 15 max. */
export const TALENTS = {
  hardy: { id: 'hardy', branch: 'survival', name: 'Hardy 体魄', cost: 1, maxHp: 20 },
  sharp: { id: 'sharp', branch: 'combat', name: 'Sharp Edge 利刃', cost: 1, attack: 8 },
  keen: { id: 'keen', branch: 'gather', name: 'Keen Eye 慧眼', cost: 1, gather: 1 },
  warm: { id: 'warm', branch: 'survival', name: 'Warm Blood 暖血', cost: 1, tier: 2, needs: 'hardy', hungerMult: 0.75 },
  keeper: { id: 'keeper', branch: 'survival', name: "Keeper's Light 守灯人", cost: 1, tier: 2, needs: 'hardy', emberMult: 0.8 },
  swift: { id: 'swift', branch: 'combat', name: 'Swift Hands 快手', cost: 1, tier: 2, needs: 'sharp', attackMult: 0.8 },
  efficient: { id: 'efficient', branch: 'gather', name: 'Efficient Hands 巧手', cost: 1, tier: 2, needs: 'keen' },
  slayer: { id: 'slayer', branch: 'combat', name: 'Beast Slayer 猎兽者', cost: 1, tier: 3, needs: 'sharp', beastMult: 1.25 },
  herbalist: { id: 'herbalist', branch: 'gather', name: 'Herbalist 草药学', cost: 1, tier: 3, needs: 'keen', mealMult: 1.2 },
  /** Batch 5 capstones: 2 points each, and each needs 3 points already
   *  spent in its own branch. */
  secondwind: { id: 'secondwind', branch: 'survival', name: 'Second Wind 再起', cost: 2, tier: 4, needsBranch: 'survival', branchNeed: 3 },
  bane: { id: 'bane', branch: 'combat', name: "Warden's Bane 斩首者", cost: 2, tier: 4, needsBranch: 'combat', branchNeed: 3, bossMult: 2 },
  masterkeeper: { id: 'masterkeeper', branch: 'gather', name: 'Master Keeper 守望大师', cost: 2, tier: 4, needsBranch: 'gather', branchNeed: 3 },
};

export const WOLF = {
  hp: 60,
  alphaHp: 420,
  speedNight1: 200,
  speedNight2: 185,
  alphaSpeed: 245,
  tameSpeed: 250,
  tameDamage: 20,
  tameAttackCooldown: 0.9,
  tameRange: 320, // tamed wolf engage range
  biteRange: 70,
  biteCooldown: 1.3,
  damageNight1: 8,
  damageNight2: 10,
  alphaDamage: 12,
  sanityLowBonus: 2, // bite bonus at sanity < 40
  cloakReduction: 3, // cloak shaves per bite (min 3)
  senseMeadow: 460,
  senseDeep: 700, // sense range in Deep Isle
  senseLowSanity: 1.3, // multiplier while sanity < 40
  stareSeconds: 7, // dusk stare before the wave hits
  spawnRadiusMin: 650,
  spawnRadiusMax: 750,
  fireKeepAway: 240, // wolves keep this far from fire
  trapDamage: 30,
  trapTrigger: 30,
  killScore: 10,
  alphaScore: 50,
  alphaEmber: 20, // Alpha feeds the Ember
  lastStandHealth: 20,
  lastStandKnockback: 260,
  lastStandRadius: 350,
};

/** Island events (the director). First at 8-15 s, then about once a minute. */
export const EVENTS = {
  firstMin: 8,
  firstMax: 15,
  gapMin: 50,
  gapMax: 70,
  richStockpile: 45, // stockpile for harsh events
  harshChance: 0.3,
  driftwoodWood: 3,
  warmWindEmber: 20,
  emberStormEmber: 12,
};

/** The 8 goals on the checklist, each +10 score. */
export const GOALS = [
  { id: 'wood5', label: 'Gather 5 wood' },
  { id: 'campfire', label: 'Build a campfire' },
  { id: 'bench', label: "Build a Keeper's Bench" },
  { id: 'tool', label: 'Craft an Ember tool' },
  { id: 'feed', label: 'Feed the Ember' },
  { id: 'stone', label: 'Read a memory stone' },
  { id: 'signal', label: 'Signal fire (Alpha first)' },
  { id: 'alpha', label: 'Drive off the Grey Alpha' },
];

/** The 3-step starter quest shown until the first night is survived. */
export const STARTER_QUEST = [
  { id: 'wood3', label: 'Gather 3 wood' },
  { id: 'campfire', label: 'Build a campfire' },
  { id: 'night1', label: 'Survive the first night' },
];

/** Mara's story, one fragment per memory stone. */
export const STONE_TEXTS = [
  'I lit this lantern the night the ship left me. It has never gone out since.',
  'The wolves are hungry, not cruel. Offer berries, and they will remember you.',
  'Three lights in a row, and the ships will see you. Build the fire tall.',
  'The Grey Alpha guards the deep wood. Its pelt keeps the cold — and the dark — away.',
  'If you read this, you are the keeper now. Keep the Ember alive, and it will keep you.',
];
