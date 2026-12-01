// Ember Isle v2 — every tuning number and piece of fixed content in one
// place. The playfield is a fixed 1280x720 logical area; the island lives
// in world ground-plane coordinates (0..2400, centre 1200,1200).

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** Where the best score is kept between visits (this browser only). */
export const BEST_KEY = 'ember-isle.best';

/** Logical view size the renderer scales to the window. */
export const FIELD = { width: 1280, height: 720 };

/** Island geometry, in ground-plane units. */
export const ISLAND = { size: 2400, centre: 1200, edge: 1150 };

/** Zone radii from the island centre: Meadow < meadow, Wildwood < wildwood, else Deep Isle. */
export const ZONES = { meadow: 520, wildwood: 950 };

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
  glowdustEmber: 6, // per glowdust fed to the Ember (Q, when out of wood)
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
  hatchet: { wood: 6, stone: 4 },
  cloak: { fibre: 6, stone: 2, pelt: 1 },
  torch: { wood: 3, stone: 2, pelt: 1 },
};

export const BUILD = {
  trapMax: 3,
  stonesToUnlockSignal: 3, // stones to unlock the signal
  emberToReadStone: 50, // read at Ember >= 50
  placeOffset: 48, // ahead of the keeper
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
    spawnRingMin: 850, // Wildwood edge ring, from the island centre
    spawnRingMax: 950,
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
