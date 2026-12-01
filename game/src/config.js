export const STEP = 1 / 60;

export const BEST_KEY = 'ember-isle.best';

export const FIELD = { width: 1280, height: 720 };

export const ISLAND = { size: 3400, centre: 1700, edge: 1630 };

export const SPAWN = { x: 300, y: 1700 };

export const BEACH = { angle: Math.PI, halfAngle: 1.0, depth: 240 };

export const ZONES = { meadow: 740, wildwood: 1350 };

export const TILE = 32;

export const DAY_LENGTH = 180;
export const PHASE_DAY_END = 80;
export const PHASE_DUSK_END = 95;
export const PHASE_NIGHT_END = 160;

export const PLAYER = {
  speed: 230,
  sprintSpeed: 350,
  radius: 16,
  attackRange: 140,
  clickRadius: 70,
  attackDamage: 34,
  hatchetDamage: 46,
  attackCooldown: 0.45,
  gatherCooldown: 0.45,
  gatherStamina: 4,
  interactRange: 90,
  befriendRange: 130,
  cookRange: 170,
  benchRange: 140,
};

export const METERS = {
  max: 100,
  hungerDrain: 0.7,
  emberDay: 0.45,
  emberDusk: 0.45,
  emberNight: 0.55,
  emberDeepMultiplier: 1.5,
  emberTorchMultiplier: 0.75,
  feedEmber: 12,
  berryHunger: 30,
  mealHunger: 80,
  mealHealth: 12,
  mealSanity: 12,
  meatHunger: 100,
  meatHealth: 8,
  crabmeatHunger: 100,
  crabmeatHealth: 8,
  shroomEmber: 8,
  shardEmber: 20,
  fishEmber: 10,
  eelEmber: 15,
  koiEmber: 30,
  pearlEmber: 25,
  resinEmber: 8,
  salveHeal: 30,
  fishHunger: 80,
  fishHealth: 8,
  eelHunger: 100,
  eelHealth: 12,
  koiHunger: 100,
  koiHealth: 15,
  koiSanity: 5,
  glowdustEmber: 6,
  wispEmber: 15,
  starveHealthDrain: 2,
  healthRegen: 0.8,
  shelterRegen: 1.5,
  sprintStamina: 12,
  sprintStaminaDay1: 6,
  staminaRegen: 12,
  sanityNight: 0.9,
  sanityDusk: 0.15,
  sanityDay: 0.2,
  sanityLowEmber: 0.8,
  sanityWolfNear: 1.0,
  sanityFire: 0.6,
  sanityStone: 15,
  sanityMeal: 12,
  sanityBerry: 2,
  sanityLow: 40,
  sanityFray: 20,
};

export const GATHER = {
  treeWood: 1,
  rockStone: 1,
  bushBerries: 1,
  bushFibre: 1,
  hatchetBonus: 1,
  zoneBonus: { meadow: 0, wildwood: 0, deep: 1 },
  herbHerb: 1,
  crystalShard: 1,
  pineResin: 1,
  deadwoodShroom: 1,
  regrowSeconds: 120,
  streakWindow: 10,
  streakBonusEvery: 3,
  streakBonus: 5,
  discoveryBonus: 5,
};

export const COSTS = {
  campfire: { wood: 8, stone: 5 },
  shelter: { wood: 8, fibre: 4 },
  bench: { wood: 10, stone: 6 },
  signal: { wood: 16, stone: 8 },
  trap: { wood: 3, stone: 2 },
  watchtower: { wood: 12, stone: 4, resin: 2, shard: 1 },
  farm: { wood: 4, fibre: 4, herb: 1 },
  rtrap: { wood: 3, stone: 2, resin: 2 },
  fence: { wood: 3, fibre: 2 },
  hatchet: { wood: 6, stone: 4 },
  cloak: { fibre: 6, stone: 2, pelt: 1 },
  torch: { wood: 3, stone: 2, pelt: 1 },

  salve: { herb: 2 },

  rod: { wood: 4, fibre: 3 },
  bow: { root: 2, fibre: 4, wood: 2 },
  shiv: { spores: 3, stone: 2 },

  mothwing: { glowdust: 6, fibre: 4 },
  lamp: { glowdust: 5, wood: 2, stone: 2 },
  plate: { shell: 3, fibre: 2 },
  charm: { fang: 1, fibre: 2 },
  boots: { meat: 2, fibre: 3 },
  blade: { heart: 1, stone: 6 },
  wardplate: { heart: 1, shell: 2 },
};

export const FISHING = {
  shoreDist: 240,
  castBeyond: 50,
  biteMin: 2,
  biteMax: 6,
  biteWindow: 1.2,
  silverfin: 0.5,
  eel: 0.72,
  koi: 0.82,
  wood: 0.9,
  stone: 0.95,
  pearlScore: 25,
};

export const BUILD = {
  trapMax: 3,

  rtrapMax: 2,
  rtrapDamage: 60,
  rtrapTrigger: 30,
  fenceMax: 6,
  fenceKeepAway: 120,
  watchtowerReveal: 600,
  watchtowerSense: 800,
  watchtowerNear: 200,
  farmRegrow: 60,
  farmYield: 3,
  farmMax: 3,
  stonesToUnlockSignal: 3,
  emberToReadStone: 50,
  placeOffset: 48,
  placeRange: 280,
};

export const MONSTERS = {
  boar: {
    hp: 90,
    chargeDamage: 12,
    walkSpeed: 70,
    chargeSpeed: 380,
    senseRange: 260,
    stopRange: 400,
    windup: 0.8,
    stun: 1.5,
    chargeMaxDist: 520,
    spawnRingMin: 1200,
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
    orbitRadius: 90,
    orbitSpeed: 1.2,
    diveRange: 260,
    diveSeconds: 0.8,
    diveIntervalMin: 4,
    diveIntervalMax: 6,
    swarmMin: 3,
    swarmMax: 5,
    night1Count: 2,
    glowdust: 1,
    killScore: 2,
  },

  lurker: {
    hp: 50,
    pounceDamage: 10,
    burrowSpeed: 90,
    pounceSpeed: 300,
    breachRange: 180,
    breachWarn: 0.5,
    fireKeepAway: 200,
    hitsToReburrow: 2,
    surfacedGiveUp: 300,
    spawnRingMin: 850,
    spawnRingMax: 1275,
    cap: 2,
    root: 1,
    killScore: 12,
  },
  spitter: {
    hp: 40,
    sporeDamage: 6,
    spitRangeMin: 220,
    spitRangeMax: 300,
    fleeRange: 120,
    moveSpeed: 120,
    fleeSpeed: 170,
    spitInterval: 2.5,
    shotTravel: 0.7,
    cloudSeconds: 3,
    cloudRadius: 50,
    cloudHealth: 2,
    cloudSanity: 1,
    spawnRingMin: 850,
    spawnRingMax: 1275,
    cap: 2,
    spores: 2,
    killScore: 10,
  },

  wisp: {
    hp: 25,
    driftSpeed: 160,
    drainRange: 150,
    drainSanity: 2,
    shriekDamage: 10,
    shriekCooldown: 8,
    fireFleeRange: 150,
    lampRepelRange: 200,
    waveNight2: 2,
    waveLater: 3,
    wisp: 1,
    killScore: 8,
  },
  bat: {
    hp: 35,
    swoopDamage: 9,
    circleSpeed: 140,
    circleRadius: 150,
    swoopSpeed: 420,
    telegraph: 0.6,
    swoopIntervalMin: 4,
    swoopIntervalMax: 6,
    fireHesitation: 2,
    fireHesitationRange: 300,
    groundedSeconds: 1,
    waveNight2: 1,
    waveLater: 2,
    wing: 1,
    killScore: 5,
  },
  crab: {
    hp: 160,
    clawDamage: 11,
    clawRange: 90,
    speed: 80,
    senseRange: 300,
    shellAt: 0.3,
    shellSeconds: 3,
    shellHeal: 10,
    spawnRingMin: 1360,
    spawnRingMax: 1560,
    cap: 3,
    shell: 2,
    crabmeat: 1,
    killScore: 20,
  },
  mimic: {
    hp: 45,
    pounceDamage: 12,
    speed: 200,
    revealRange: 80,
    revealSeconds: 0.5,
    spawnRingMin: 1360,
    spawnRingMax: 1560,
    cap: 2,
    shroom: 3,
    fang: 1,
    killScore: 20,
  },
  warden: {
    hp: 1200,

    speed: 150,
    enragedSpeed: 210,
    enrageAt: 0.3,
    triggerRange: 300,
    leashRange: 700,
    spawnX: 2975,
    spawnY: 2578,
    sweepDamage: 15,
    sweepRange: 130,
    sweepTelegraph: 0.8,
    sweepCooldown: 3,
    firelineDamage: 10,
    firelineInterval: 10,
    firelineTelegraph: 0.8,
    firelineWidth: 45,
    summonAt: [0.75, 0.5, 0.25],
    summonCount: 2,
    summonCap: 4,
    enragedSummonInterval: 10,
    heart: 1,
    wisp: 3,
    killScore: 50,
  },
};

export const WEAPONS = {
  hatchet: { damage: 46, cooldown: 0.45, range: 140 },
  bow: {
    damage: 20,
    cooldown: 1.2,
    range: 320,
    meleeDamage: 20,
  },
  shiv: {
    damage: 40,
    cooldown: 0.45,
    range: 140,
    poisonSeconds: 3,
    poisonDps: 3,
  },
  blade: {
    damage: 60,
    cooldown: 0.45,
    range: 140,
    bossMult: 1.5,
    splashRange: 60,
    splashMult: 0.5,
  },
};

export const ARMOUR = {
  mothwing: { sanityMult: 0.5, nightVision: 1.1 },
  plate: { reduction: 2, speedPenalty: 10 },
  wardplate: { maxHp: 25, reduction: 4 },
};
export const LAMP = { lightMult: 1.4 };

export const CHARM = { revealRange: 200, critChance: 0.1, critMult: 2 };
export const BOOTS = { speed: 25, telegraphBonus: 0.3 };

export const KNOCKBACK = {
  boar: { speed: 300, stagger: 0.6 },
  warden: { speed: 340, stagger: 0.8 },
  alpha: { speed: 180, stagger: 0.35 },
};

export const COMPASS = {};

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
  tameRange: 320,
  biteRange: 70,
  biteCooldown: 1.3,
  damageNight1: 8,
  damageNight2: 10,
  alphaDamage: 12,
  sanityLowBonus: 2,
  cloakReduction: 3,
  senseMeadow: 460,
  senseDeep: 700,
  senseLowSanity: 1.3,
  stareSeconds: 7,
  spawnRadiusMin: 650,
  spawnRadiusMax: 750,
  fireKeepAway: 240,
  trapDamage: 30,
  trapTrigger: 30,
  killScore: 10,
  alphaScore: 50,
  alphaEmber: 20,
  lastStandHealth: 20,
  lastStandKnockback: 260,
  lastStandRadius: 350,
};

export const EVENTS = {
  firstMin: 8,
  firstMax: 15,
  gapMin: 50,
  gapMax: 70,
  richStockpile: 45,
  harshChance: 0.3,
  driftwoodWood: 3,
  warmWindEmber: 20,
  emberStormEmber: 12,
};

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

export const STARTER_QUEST = [
  { id: 'wood3', label: 'Gather 3 wood' },
  { id: 'campfire', label: 'Build a campfire' },
  { id: 'night1', label: 'Survive the first night' },
];

export const STONE_TEXTS = [
  'I lit this lantern the night the ship left me. It has never gone out since.',
  'The wolves are hungry, not cruel. Offer berries, and they will remember you.',
  'Three lights in a row, and the ships will see you. Build the fire tall.',
  'The Grey Alpha guards the deep wood. Its pelt keeps the cold — and the dark — away.',
  'If you read this, you are the keeper now. Keep the Ember alive, and it will keep you.',
];
