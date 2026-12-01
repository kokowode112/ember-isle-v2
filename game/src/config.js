// Ember Isle v2 — every tuning number and piece of fixed content in one place.
// The playfield is a fixed 1280x720 logical area; the renderer scales it to the
// window. The island itself lives in world ground-plane coordinates (0..2400 on
// each axis, centre 1200,1200); the camera centres on the keeper and the iso
// projection in input.js maps ground coords to screen coords.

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
export const PHASE_DAY_END = 100; // day -> dusk
export const PHASE_DUSK_END = 115; // dusk -> night
export const PHASE_NIGHT_END = 165; // night -> dawn

export const PLAYER = {
  speed: 230,
  sprintSpeed: 350,
  radius: 16,
  attackRange: 140, // how close the keeper must be to chop / fight a clicked target
  clickRadius: 70, // how close a click must land to a node / wolf / stone to select it
  attackDamage: 34,
  hatchetDamage: 46,
  attackCooldown: 0.45,
  gatherCooldown: 0.45,
  gatherStamina: 4,
  interactRange: 90, // read a stone / befriend range is checked against the keeper
  befriendRange: 130,
  cookRange: 170, // must be this close to a lit campfire to cook
  benchRange: 140, // must be this close to a Keeper's Bench to craft
};

/** Meter drains / restores, per second unless noted. */
export const METERS = {
  max: 100,
  hungerDrain: 0.4,
  emberDay: 0.32,
  emberDusk: 0.45,
  emberNight: 0.55,
  emberDeepMultiplier: 1.5, // Deep Isle without a Torch
  emberTorchMultiplier: 0.75,
  feedEmber: 20, // per wood fed with Q
  berryHunger: 30,
  mealHunger: 80,
  mealHealth: 12,
  mealSanity: 12,
  starveHealthDrain: 2, // health lost per second while hunger is 0
  healthRegen: 0.8, // while fed and sane
  shelterRegen: 1.5, // extra while near a shelter
  sprintStamina: 12,
  sprintStaminaDay1: 6, // sprint costs half on day 1
  staminaRegen: 12,
  sanityNight: 0.35,
  sanityDusk: 0.15,
  sanityDay: 0.2, // sunlight restores a little
  sanityLowEmber: 0.3, // extra drain while Ember < 30
  sanityWolfNear: 0.5, // extra drain while a wolf is within 300
  sanityFire: 1.2, // restored while near lit fire (within 200)
  sanityStone: 15, // restored by reading a memory stone
  sanityMeal: 12,
  sanityBerry: 2,
  sanityLow: 40, // below this wolves sense further and hit harder
  sanityFray: 20, // below this the screen frays purple
};

/** Gather yields. Zone bonus adds to the primary yield (wood / stone / berries). */
export const GATHER = {
  treeWood: 1,
  rockStone: 1,
  bushBerries: 2,
  bushFibre: 1,
  hatchetBonus: 1,
  zoneBonus: { meadow: 0, wildwood: 1, deep: 2 },
  regrowSeconds: 60,
  streakWindow: 10, // gather again within this many seconds to keep the streak
  streakBonusEvery: 3, // every 3rd gather in a row pays +5 score
  streakBonus: 5,
  discoveryBonus: 10, // first gather / berry / stone / friend / craft each pay this
};

/** Build and craft costs, in resources. */
export const COSTS = {
  campfire: { wood: 5, stone: 3 },
  shelter: { wood: 8, fibre: 4 },
  bench: { wood: 6, stone: 4 },
  signal: { wood: 10, stone: 5 },
  trap: { wood: 3, stone: 2 },
  hatchet: { wood: 4, stone: 2 },
  cloak: { fibre: 6, stone: 2, pelt: 1 },
  torch: { wood: 3, stone: 2, pelt: 1 },
};

export const BUILD = {
  trapMax: 3,
  stonesToUnlockSignal: 3, // memory stones that must be read before the signal fire
  emberToReadStone: 50, // runes only glow bright enough to read at Ember >= 50
  placeOffset: 48, // structures are placed this far ahead of the keeper, in facing dir
};

export const WOLF = {
  hp: 60,
  alphaHp: 220,
  speedNight1: 150,
  speedNight2: 185,
  alphaSpeed: 215,
  tameSpeed: 250,
  tameDamage: 20,
  tameAttackCooldown: 0.9,
  tameRange: 320, // a tamed wolf engages hostiles this close
  biteRange: 46,
  biteCooldown: 1.3,
  damageNight1: 8,
  damageNight2: 10,
  alphaDamage: 12,
  sanityLowBonus: 2, // extra bite damage while the keeper's sanity is < 40
  cloakReduction: 3, // Thorn Cloak shaves this much off every bite (min 3)
  senseMeadow: 460,
  senseDeep: 700, // wolves sense you from further in the Deep Isle
  senseLowSanity: 1.3, // multiplier while sanity < 40
  stareSeconds: 10, // dusk stare before the wave hits
  spawnRadiusMin: 650,
  spawnRadiusMax: 750,
  fireKeepAway: 240, // ordinary wolves never close within this of a lit fire
  trapDamage: 30,
  trapTrigger: 30,
  killScore: 10,
  alphaScore: 50,
  alphaEmber: 20, // driving off the Alpha feeds the Ember
  lastStandHealth: 20,
  lastStandKnockback: 260,
  lastStandRadius: 350,
};

/** Island events (the director). First at 12-22 s, then about once a minute. */
export const EVENTS = {
  firstMin: 12,
  firstMax: 22,
  gapMin: 50,
  gapMax: 70,
  richStockpile: 45, // total resources above this can roll a harsh event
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
  { id: 'signal', label: 'Build the signal fire' },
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

/** Colours shared by the HUD / world (render.js owns the pixel art). */
export const PALETTE = {
  backdrop: '#0d0f1a',
  text: '#f2ead8',
  muted: '#9a94a8',
  ember: '#ffb347',
  health: '#e5534b',
  hunger: '#f2c94c',
  stamina: '#7ec850',
  sanity: '#b388ff',
  panel: '#252b38',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
