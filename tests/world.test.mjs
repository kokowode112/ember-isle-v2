// Ember Isle v2 — pure-simulation tests (node:test, no DOM, no browser).
// Run: node --test tests/world.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, EVENT_OVER } from '../game/src/world.js';
import { zoneAt } from '../game/src/world.js';
import { STEP } from '../game/src/config.js';

const IDLE = { x: 0, y: 0, sprint: false };

function stepSeconds(world, seconds, move) {
  let events = 0;
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i += 1) events |= world.step(STEP, move || IDLE, false);
  return events;
}

function fireAt(world, x, y) {
  return world.stagePlace('campfire', x, y);
}

test('night-1 campfire repel ring: wolves at 150px and 230px turn away, one at 400px never enters', () => {
  const world = createWorld(1);
  world.stageSetTime(120); // night
  fireAt(world, 1200, 1200); // lit campfire at the keeper's feet
  const near = world.spawnWolf('wolf', 1350, 1200, { mode: 'chase', wave: true });
  const mid = world.spawnWolf('wolf', 1430, 1200, { mode: 'chase', wave: true });
  const far = world.spawnWolf('wolf', 1600, 1200, { mode: 'chase', wave: true });
  const d0 = (w) => Math.hypot(w.x - 1200, w.y - 1200);
  assert.equal(Math.round(d0(near)), 150);
  assert.equal(Math.round(d0(mid)), 230);
  assert.equal(Math.round(d0(far)), 400);

  stepSeconds(world, 1);
  // Both were inside the ring: they are pushed out to it and held there —
  // the ring is exactly 240 px, so "turned away" means >= 240, up from 150/230.
  assert.ok(d0(near) >= 239 && d0(near) > 150, `wolf at 150px should be pushed out to the ring, now ${d0(near)}`);
  assert.ok(d0(mid) >= 239 && d0(mid) > 230, `wolf at 230px should be pushed out to the ring, now ${d0(mid)}`);

  let minFar = Infinity;
  for (let i = 0; i < 180; i += 1) {
    world.step(STEP, IDLE, false);
    minFar = Math.min(minFar, d0(far));
  }
  assert.ok(minFar >= 239, `approaching wolf must never enter the 240px ring, min ${minFar}`);
  assert.ok(d0(far) <= 245, `approaching wolf should hold at the ring, now ${d0(far)}`);
});

test('gather yields, zone bonus, regrow, build and craft costs', () => {
  const world = createWorld(7);
  const { state } = world;

  // The guaranteed tree next to spawn: 1 wood in the Meadow.
  const tree = state.nodes.find((n) => n.kind === 'tree' && n.x > 1200);
  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.equal(state.inventory.wood, 1);
  assert.equal(state.woodGathered, 1);
  assert.equal(tree.alive, false);

  // Gather is on a 0.45 s cooldown.
  const rock = state.nodes.find((n) => n.kind === 'rock' && n.x < 1200);
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'cooldown');
  stepSeconds(world, 0.5);
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'gathered');
  assert.equal(state.inventory.stone, 1);

  // Deep Isle pays +2 on the primary yield.
  const deepTree = state.nodes.find((n) => n.kind === 'tree' && zoneAt(n.x, n.y) === 'deep');
  assert.ok(deepTree, 'a tree should spawn in the Deep Isle');
  state.player.x = deepTree.x - 50;
  state.player.y = deepTree.y;
  stepSeconds(world, 0.5); // clear the gather cooldown from the rock
  const woodBefore = state.inventory.wood;
  assert.equal(world.tryGatherAt(deepTree.x, deepTree.y).result, 'gathered');
  assert.equal(state.inventory.wood - woodBefore, 3, '1 base + 2 Deep Isle bonus');

  // Nodes regrow 60 s after being cleared.
  stepSeconds(world, 61);
  assert.equal(tree.alive, true);

  // Build costs are enforced and deducted.
  state.inventory.wood = 4;
  state.inventory.stone = 3;
  assert.equal(world.tryBuild('campfire').result, 'need-resources');
  state.inventory.wood = 5;
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.equal(state.inventory.wood, 0);
  assert.equal(state.inventory.stone, 0);
  assert.equal(state.structures.filter((s) => s.kind === 'campfire').length, 1);
  assert.ok(state.goals.find((g) => g.id === 'campfire').done);

  // Signal fire needs 3 stones read first.
  assert.equal(world.tryBuild('signal').result, 'need-stones');

  // Craft needs a bench nearby, then the resources.
  assert.equal(world.tryCraft('hatchet').result, 'need-bench');
  state.inventory.wood = 6;
  state.inventory.stone = 4;
  assert.equal(world.tryBuild('bench').result, 'built');
  state.inventory.wood = 3;
  state.inventory.stone = 2;
  assert.equal(world.tryCraft('hatchet').result, 'need-resources');
  state.inventory.wood = 4;
  assert.equal(world.tryCraft('hatchet').result, 'crafted');
  assert.equal(state.tools.hatchet, true);
  assert.ok(state.goals.find((g) => g.id === 'tool').done);

  // Cloak needs a Grey Pelt.
  state.inventory.fibre = 6;
  state.inventory.stone = 2;
  state.inventory.pelt = 0;
  assert.equal(world.tryCraft('cloak').result, 'need-resources');
  state.inventory.pelt = 1;
  assert.equal(world.tryCraft('cloak').result, 'crafted');
  assert.equal(state.tools.cloak, true);

  // Torch needs the Hatchet (already owned) plus a pelt.
  state.inventory.wood = 3;
  state.inventory.stone = 2;
  state.inventory.pelt = 1;
  assert.equal(world.tryCraft('torch').result, 'crafted');
  assert.equal(state.tools.torch, true);

  // Spike traps cap at 3.
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  for (let i = 0; i < 3; i += 1) assert.equal(world.tryBuild('trap').result, 'built');
  assert.equal(world.tryBuild('trap').result, 'max-traps');
});

test('Ember drains faster at night than by day, and feeding restores it', () => {
  const world = createWorld(3);
  const { state } = world;
  state.nextEventAt = 1e9; // silence the event director for clean drain rates

  world.stageSetTime(10); // day
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const dayDrop = 80 - state.meters.ember;
  assert.ok(dayDrop > 2 && dayDrop < 5, `day drain over 10s should be ~3.2, got ${dayDrop}`);

  world.stageSetTime(120); // night
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const nightDrop = 80 - state.meters.ember;
  assert.ok(nightDrop > dayDrop, `night drain ${nightDrop} should exceed day drain ${dayDrop}`);
  assert.ok(nightDrop > 4.5 && nightDrop < 6.5, `night drain over 10s should be ~5.5, got ${nightDrop}`);

  // Deep Isle without a Torch drains faster still; the Torch slows it.
  state.player.x = 1200 + 1000;
  state.player.y = 1200;
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const deepDrop = 80 - state.meters.ember;
  assert.ok(deepDrop > nightDrop, `deep drain ${deepDrop} should exceed plain night drain ${nightDrop}`);
  state.tools.torch = true;
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const torchDrop = 80 - state.meters.ember;
  assert.ok(torchDrop < deepDrop, `torch drain ${torchDrop} should be less than deep drain ${deepDrop}`);

  // Feeding: 1 wood -> +20 Ember.
  state.meters.ember = 50;
  state.inventory.wood = 2;
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 70);
  assert.equal(state.inventory.wood, 1);
  assert.ok(state.goals.find((g) => g.id === 'feed').done);
  state.inventory.wood = 0;
  assert.equal(world.feedEmber().result, 'need-wood');
});

test('memory stones are unreadable while Ember is below 50', () => {
  const world = createWorld(4);
  const { state } = world;
  const stone = state.stones[0];
  state.player.x = stone.x - 20;
  state.player.y = stone.y;

  state.meters.ember = 30;
  assert.equal(world.tryInteract().result, 'too-dim');
  assert.equal(state.stonesRead, 0);
  assert.equal(stone.read, false);

  state.meters.ember = 60;
  assert.equal(world.tryInteract().result, 'read');
  assert.equal(state.stonesRead, 1);
  assert.equal(stone.read, true);
  assert.ok(state.goals.find((g) => g.id === 'stone').done);

  // Clicking a stone reads it too.
  const stone2 = state.stones[1];
  state.player.x = stone2.x - 20;
  state.player.y = stone2.y;
  assert.equal(world.clickAt(stone2.x, stone2.y).result, 'read');
  assert.equal(state.stonesRead, 2);
});

test('befriending a wolf costs 2 berries and wins a fighter for the night', () => {
  const world = createWorld(5);
  const { state } = world;
  const wolf = world.spawnWolf('wolf', state.player.x + 50, state.player.y, { mode: 'chase' });

  state.inventory.berries = 1;
  assert.equal(world.befriendWolf().result, 'need-berries');
  assert.equal(wolf.tamed, false);

  state.inventory.berries = 2;
  assert.equal(world.befriendWolf().result, 'befriended');
  assert.equal(wolf.tamed, true);
  assert.equal(wolf.mode, 'tamed');
  assert.equal(state.inventory.berries, 0);
  assert.equal(state.friends, 1);

  // The Grey Alpha cannot be befriended.
  const alpha = world.spawnWolf('alpha', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.inventory.berries = 2;
  // Move the tamed wolf out of the way so the Alpha is the nearest.
  wolf.x = state.player.x + 500;
  assert.equal(world.befriendWolf().result, 'no-wolf');
  assert.equal(alpha.tamed, false);
  assert.equal(state.inventory.berries, 2);
});

test('driving off the Grey Alpha drops a Grey Pelt', () => {
  const world = createWorld(6);
  const { state } = world;
  state.tools.hatchet = true; // 46 damage a hit
  const alpha = world.spawnWolf('alpha', state.player.x + 60, state.player.y, { mode: 'chase' });
  assert.equal(alpha.hp, 220);

  let result = '';
  for (let hit = 0; hit < 6; hit += 1) {
    // Keep the Alpha in reach (attacks knock it back) and clear the cooldown.
    alpha.x = state.player.x + 60;
    alpha.y = state.player.y;
    state.player.attackT = 0;
    result = world.tryAttackAt(alpha.x, alpha.y).result;
    stepSeconds(world, 0.5);
    if (result === 'killed-alpha') break;
  }
  assert.equal(result, 'killed-alpha');
  assert.equal(state.inventory.pelt, 1);
  assert.ok(state.goals.find((g) => g.id === 'alpha').done);
  assert.ok(state.score >= 50, `Alpha kill should pay +50, score is ${state.score}`);
  assert.equal(state.wolves.includes(alpha), false);
});

test('signal-fire win path: build the signal fire, survive the final wave to dawn', () => {
  const world = createWorld(5);
  const { state } = world;
  // Pretend 3 stones were read, then build campfire + signal fire by the keeper.
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.equal(world.tryBuild('signal').result, 'built');
  assert.equal(state.signalBuilt, true);

  // Silence the event director so the win path is the only thing being tested.
  state.nextEventAt = 1e9;
  world.stageSetTime(99); // one second before dusk

  let events = 0;
  for (let i = 0; i < 400 * 60 && !state.outcome; i += 1) {
    events |= world.step(STEP, IDLE, false);
  }
  assert.ok(events & EVENT_OVER, 'the run should end at dawn');
  assert.equal(state.outcome, 'won');
  assert.equal(state.outcomeReason, 'rescued');
  assert.equal(state.nightsSurvived, 1);
  assert.match(state.runStory, /Rescued at dawn/);
});

test('determinism: two runs with the same seed and inputs are identical', () => {
  function runScripted() {
    const world = createWorld(42);
    const { state } = world;
    stepSeconds(world, 2, { x: 1, y: 0, sprint: false });
    const tree = state.nodes.find((n) => n.kind === 'tree' && n.x > 1200);
    world.clickAt(tree.x, tree.y);
    stepSeconds(world, 2, { x: 0, y: 1, sprint: true });
    world.stageGive({ wood: 10, stone: 10, berries: 4, fibre: 6 });
    world.tryBuild('campfire');
    world.tryBuild('bench');
    world.tryCraft('hatchet');
    world.feedEmber();
    stepSeconds(world, 30);
    world.stageSetTime(99); // just before dusk: the night-1 wave spawns on entry
    stepSeconds(world, 40);
    return world.state;
  }
  const a = runScripted();
  const b = runScripted();
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.ok(a.wolves.length > 0, 'the dusk wave should have spawned');
  assert.ok(a.score > 0, 'goals and gathering should have scored');
});

test('gathering streaks pay +5 every 3rd gather and reset after a 10 s gap', () => {
  const world = createWorld(12);
  const { state } = world;
  const tree = state.nodes.find((n) => n.kind === 'tree' && n.x > 1200);
  const rock = state.nodes.find((n) => n.kind === 'rock' && n.x < 1200);
  const bush = state.nodes.find((n) => n.kind === 'bush' && n.x > 1200);

  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.equal(state.streak, 1);
  stepSeconds(world, 1);
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'gathered');
  assert.equal(state.streak, 2);
  stepSeconds(world, 1);
  assert.equal(world.tryGatherAt(bush.x, bush.y).result, 'gathered');
  assert.equal(state.streak, 3);
  // +10 first-chop discovery, +10 first-berry discovery, +5 streak bonus.
  assert.equal(state.score, 25);

  // A gap over 10 s breaks the streak.
  stepSeconds(world, 11);
  const otherTree = state.nodes.find((n) => n.kind === 'tree' && n.alive && n !== tree);
  state.player.x = otherTree.x - 50;
  state.player.y = otherTree.y;
  assert.equal(world.tryGatherAt(otherTree.x, otherTree.y).result, 'gathered');
  assert.equal(state.streak, 1);
});

test('cooking a meal by the campfire restores hunger, health and sanity', () => {
  const world = createWorld(13);
  const { state } = world;

  assert.equal(world.cookMeal().result, 'need-fire');
  state.inventory.berries = 2;
  assert.equal(world.cookMeal().result, 'need-fire');

  state.inventory.wood = 5;
  state.inventory.stone = 3;
  assert.equal(world.tryBuild('campfire').result, 'built');
  state.inventory.berries = 1;
  assert.equal(world.cookMeal().result, 'need-berries');

  state.inventory.berries = 2;
  state.meters.hunger = 20;
  state.meters.health = 50;
  state.meters.sanity = 50;
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.inventory.berries, 0);
  assert.equal(state.meters.hunger, 100); // 20 + 80, capped
  assert.equal(state.meters.health, 62); // +12
  assert.equal(state.meters.sanity, 62); // +12
  assert.ok(state.score >= 5); // +5 for the meal
});

test('shelter rest recovers health faster than standing in the open', () => {
  const world = createWorld(14);
  const { state } = world;
  state.inventory.wood = 8;
  state.inventory.fibre = 4;
  assert.equal(world.tryBuild('shelter').result, 'built');
  const shelter = state.structures.find((s) => s.kind === 'shelter');

  state.meters.health = 50;
  state.meters.hunger = 100;
  state.meters.sanity = 100;
  state.player.x = shelter.x;
  state.player.y = shelter.y;
  stepSeconds(world, 10);
  // Base regen 0.8/s + shelter 1.5/s.
  assert.ok(state.meters.health > 71 && state.meters.health < 75, `near shelter: ${state.meters.health}`);

  state.meters.health = 50;
  state.player.x = shelter.x + 500;
  state.player.y = shelter.y;
  stepSeconds(world, 10);
  // Base regen only.
  assert.ok(state.meters.health > 57 && state.meters.health < 59, `in the open: ${state.meters.health}`);
});

test('Wildwood pays +1 on every gather', () => {
  const world = createWorld(15);
  const { state } = world;
  const wildTree = state.nodes.find((n) => n.kind === 'tree' && zoneAt(n.x, n.y) === 'wildwood');
  assert.ok(wildTree, 'a tree should spawn in the Wildwood');
  state.player.x = wildTree.x - 50;
  state.player.y = wildTree.y;
  const woodBefore = state.inventory.wood;
  assert.equal(world.tryGatherAt(wildTree.x, wildTree.y).result, 'gathered');
  assert.equal(state.inventory.wood - woodBefore, 2, '1 base + 1 Wildwood bonus');
});

test('wolf waves escalate: night 2 brings the Grey Alpha, and the Alpha ignores firelight', () => {
  const world = createWorld(16);
  const { state } = world;

  // Night 2 at dusk: 4 wolves + the Grey Alpha.
  state.day = 2;
  world.stageSetTime(99);
  stepSeconds(world, 2);
  assert.equal(state.wolves.length, 5);
  assert.equal(state.wolves.filter((w) => w.kind === 'alpha').length, 1);
  const alpha = state.wolves.find((w) => w.kind === 'alpha');
  assert.equal(alpha.hp, 220);
  assert.ok(state.banner && state.banner.text.includes('Night 2'));

  // Night 3: 5 wolves + the Alpha.
  world.reset();
  state.day = 3;
  world.stageSetTime(99);
  stepSeconds(world, 2);
  assert.equal(state.wolves.length, 6);
  assert.equal(state.wolves.filter((w) => w.kind === 'alpha').length, 1);

  // The Alpha hunts straight through firelight: it closes inside the 240 px
  // ring and bites the keeper standing at the fire.
  world.reset();
  world.stagePlace('campfire', 1200, 1200);
  const lone = world.spawnWolf('alpha', 1350, 1200, { mode: 'chase', wave: true });
  const dFire = () => Math.hypot(lone.x - 1200, lone.y - 1200);
  assert.equal(Math.round(dFire()), 150);
  const healthBefore = state.meters.health;
  stepSeconds(world, 2);
  assert.ok(dFire() < 200, `Alpha should enter the fire ring, now ${dFire()}`);
  assert.ok(state.meters.health < healthBefore, 'Alpha should have bitten the keeper');
});

test('sanity drains at night and restores at fire, from food and from stones', () => {
  const world = createWorld(17);
  const { state } = world;

  // Night drain, no wolves near, Ember high.
  world.stageSetTime(120);
  state.meters.sanity = 80;
  stepSeconds(world, 10);
  assert.ok(state.meters.sanity > 75 && state.meters.sanity < 78, `night drain: ${state.meters.sanity}`);

  // Daylight restores a little.
  world.stageSetTime(10);
  state.meters.sanity = 50;
  stepSeconds(world, 10);
  assert.ok(state.meters.sanity > 51 && state.meters.sanity < 53, `day restore: ${state.meters.sanity}`);

  // Firelight restores even at night.
  world.stageSetTime(120);
  state.inventory.wood = 5;
  state.inventory.stone = 3;
  world.tryBuild('campfire');
  state.meters.sanity = 50;
  stepSeconds(world, 10);
  assert.ok(state.meters.sanity > 57 && state.meters.sanity < 60, `fire restore: ${state.meters.sanity}`);

  // Eating a berry restores a little sanity; reading a stone restores a lot.
  state.meters.sanity = 50;
  state.inventory.berries = 1;
  world.eatBerry();
  assert.equal(state.meters.sanity, 52);
  const stone = state.stones[0];
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  state.meters.ember = 80;
  state.meters.sanity = 50;
  assert.equal(world.tryInteract().result, 'read');
  assert.equal(state.meters.sanity, 65);

  // Below 20 the screen frays (whisper flag for the purple vignette).
  world.stageSetTime(10);
  state.meters.sanity = 15;
  stepSeconds(world, 1);
  assert.equal(state.whisper, true);
  assert.equal(state.sanityFray, true);
  state.meters.sanity = 25;
  stepSeconds(world, 1);
  assert.equal(state.whisper, false);
  assert.equal(state.sanityFray, false);
});

test('sanity below 40: wolves sense further and bite harder; sanity 0 stops health regen', () => {
  // Bite damage: night 1, no cloak — 8 normally, 10 while sanity is low.
  function biteAt(sanity) {
    const world = createWorld(18);
    const { state } = world;
    world.stageSetTime(120);
    state.meters.sanity = sanity;
    state.meters.health = 100;
    world.spawnWolf('wolf', state.player.x + 40, state.player.y, { mode: 'chase', wave: true });
    stepSeconds(world, 0.5);
    return state.meters.health;
  }
  const calmHealth = biteAt(80);
  const lowHealth = biteAt(30);
  assert.ok(calmHealth > 91 && calmHealth < 93, `calm bite: ${calmHealth}`);
  assert.ok(lowHealth > 89 && lowHealth < 91, `low-sanity bite: ${lowHealth}`);
  assert.ok(calmHealth - lowHealth > 1.5, 'low sanity should cost ~2 more health per bite');

  // Sense range: a wolf 550 px away wanders while sanity is high (sense 460),
  // but hunts while sanity is low (sense 460 x 1.3 = 598).
  function approachAt(sanity) {
    const world = createWorld(19);
    const { state } = world;
    world.stageSetTime(10); // day, so no night drain confusion
    state.meters.sanity = sanity;
    const wolf = world.spawnWolf('wolf', state.player.x + 550, state.player.y, { mode: 'chase' });
    stepSeconds(world, 3);
    return Math.hypot(wolf.x - state.player.x, wolf.y - state.player.y);
  }
  const calmDist = approachAt(80);
  const lowDist = approachAt(30);
  assert.ok(calmDist > 430, `calm wolf should keep wandering, now ${calmDist}`);
  assert.ok(lowDist < 250, `low-sanity wolf should close in, now ${lowDist}`);

  // Sanity 0 stops health regen (night, so sanity stays pinned at 0).
  const world = createWorld(20);
  const { state } = world;
  world.stageSetTime(120);
  state.meters.sanity = 0;
  state.meters.health = 50;
  state.meters.hunger = 100;
  stepSeconds(world, 5);
  assert.equal(state.meters.health, 50);
  state.meters.sanity = 50;
  stepSeconds(world, 5);
  assert.ok(state.meters.health > 53, `regen should resume once sane: ${state.meters.health}`);
});

test('island events: first at 12-22 s, then about once a minute', () => {
  const world = createWorld(31);
  const { state } = world;
  let firstAt = null;
  for (let t = 0; t < 30 && firstAt === null; t += 0.5) {
    stepSeconds(world, 0.5);
    if (state.eventsSeen >= 1) firstAt = state.elapsed;
  }
  assert.ok(firstAt !== null, 'a first event should fire');
  assert.ok(firstAt >= 12 && firstAt <= 22, `first event at ${firstAt}s`);
  assert.ok(state.toasts.length > 0 || state.eventsSeen >= 1);

  let secondAt = null;
  for (let t = 0; t < 90 && secondAt === null; t += 0.5) {
    stepSeconds(world, 0.5);
    if (state.eventsSeen >= 2) secondAt = state.elapsed;
  }
  assert.ok(secondAt !== null, 'a second event should fire');
  const gap = secondAt - firstAt;
  assert.ok(gap >= 50 && gap <= 70, `event gap ${gap}s`);
});

test('boss gate: the Ember Torch needs the Hatchet first, and both need a Grey Pelt', () => {
  const world = createWorld(22);
  const { state } = world;
  state.inventory.wood = 6;
  state.inventory.stone = 4;
  world.tryBuild('bench');
  state.inventory.wood = 3;
  state.inventory.stone = 2;
  state.inventory.pelt = 1;
  assert.equal(world.tryCraft('torch').result, 'need-hatchet');
  assert.equal(state.tools.torch, false);

  state.inventory.wood = 4;
  state.inventory.stone = 2;
  assert.equal(world.tryCraft('hatchet').result, 'crafted');
  state.inventory.wood = 3;
  state.inventory.stone = 2;
  state.inventory.pelt = 1;
  assert.equal(world.tryCraft('torch').result, 'crafted');
  assert.equal(state.tools.torch, true);
});

test('all eight goals complete for +10 each, and the run summary records the run', () => {
  const world = createWorld(23);
  const { state } = world;

  // Gather 5 wood for real (goal 1 + starter step 1).
  const trees = state.nodes.filter((n) => n.kind === 'tree');
  for (let i = 0; i < 5; i += 1) {
    state.player.x = trees[i].x - 50;
    state.player.y = trees[i].y;
    state.player.gatherT = 0;
    assert.equal(world.tryGatherAt(trees[i].x, trees[i].y).result, 'gathered');
  }
  assert.ok(state.goals.find((g) => g.id === 'wood5').done);
  assert.ok(state.starter.find((s) => s.id === 'wood3').done);

  // Stock up, then build / craft / feed through the real actions.
  world.stageGive({ wood: 30, stone: 30, berries: 6, fibre: 6 });
  assert.equal(world.feedEmber().result, 'fed');
  assert.ok(state.goals.find((g) => g.id === 'feed').done);
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.ok(state.goals.find((g) => g.id === 'campfire').done);
  assert.ok(state.starter.find((s) => s.id === 'campfire').done);
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.ok(state.goals.find((g) => g.id === 'bench').done);
  assert.equal(world.tryCraft('hatchet').result, 'crafted');
  assert.ok(state.goals.find((g) => g.id === 'tool').done);

  // Read the first stone for real, then the signal pattern.
  const stone = state.stones[0];
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  state.meters.ember = 80;
  assert.equal(world.tryInteract().result, 'read');
  assert.ok(state.goals.find((g) => g.id === 'stone').done);
  state.stonesRead = 3;
  state.signalUnlocked = true;
  assert.equal(world.tryBuild('signal').result, 'built');
  assert.ok(state.goals.find((g) => g.id === 'signal').done);

  // Drive off the Grey Alpha for the last goal.
  const alpha = world.spawnWolf('alpha', state.player.x + 60, state.player.y, { mode: 'chase' });
  let result = '';
  for (let hit = 0; hit < 6; hit += 1) {
    alpha.x = state.player.x + 60;
    alpha.y = state.player.y;
    state.player.attackT = 0;
    result = world.tryAttackAt(alpha.x, alpha.y).result;
    stepSeconds(world, 0.5);
    if (result === 'killed-alpha') break;
  }
  assert.equal(result, 'killed-alpha');
  assert.ok(state.goals.find((g) => g.id === 'alpha').done);

  // Every goal done: 8 x +10 from goals alone, and the summary records it.
  assert.ok(state.goals.every((g) => g.done));
  assert.equal(state.summary.goalsDone, 8);
  assert.ok(state.score >= 80, `score should include 8 goals x +10, got ${state.score}`);
  assert.equal(state.summary.stones, 3);

  // Survive the final wave to dawn: the run summary tells the story.
  state.player.x = 1200;
  state.player.y = 1200;
  state.nextEventAt = 1e9;
  world.stageSetTime(99);
  for (let i = 0; i < 200 * 60 && !state.outcome; i += 1) world.step(STEP, IDLE, false);
  assert.equal(state.outcome, 'won');
  assert.equal(state.summary.nights, 1);
  assert.match(state.runStory, /Rescued at dawn/);
  assert.equal(state.newBest, false); // main.js sets this when the run beats best
});

test('render contract: the state carries every field render.js reads, in its units', () => {
  const world = createWorld(11);
  const { state } = world;

  // Gathered nodes hide (active false) and regrow visible again.
  // (First, so the 61 s regrow step does not cross a day boundary.)
  const tree = state.nodes.find((n) => n.kind === 'tree' && n.x > 1200);
  world.tryGatherAt(tree.x, tree.y);
  assert.equal(tree.alive, false);
  assert.equal(tree.active, false);
  // The first gather pays a +10 discovery bonus as a floating +score text.
  assert.ok(state.floaters.length > 0);
  assert.equal(state.floaters[0].maxLife, 1);
  assert.ok(state.floaters[0].life <= 1);
  stepSeconds(world, 61);
  assert.equal(tree.alive, true);
  assert.equal(tree.active, true);

  // Clock: timeOfDay is a 0..1 fraction, timeSeconds the seconds within the day.
  world.stageSetTime(45);
  assert.equal(state.timeOfDay, 0.25);
  assert.equal(state.timeSeconds, 45);
  assert.equal(state.phase, 'day');
  world.stageSetTime(120);
  assert.ok(Math.abs(state.timeOfDay - 120 / 180) < 1e-9);
  assert.equal(state.phase, 'night');
  assert.equal(state.isNight, true);

  // Zone keys are lowercase; island geometry is exposed.
  assert.equal(state.zone, 'meadow');
  assert.deepEqual(state.island, { cx: 1200, cy: 1200, radius: 1150, meadowR: 520, wildwoodR: 950 });

  // Stones live in state.nodes (kind 'stone') and in state.stones (same objects).
  const stoneNodes = state.nodes.filter((n) => n.kind === 'stone');
  assert.equal(stoneNodes.length, 5);
  assert.equal(state.stones.length, 5);
  assert.equal(stoneNodes[0], state.stones[0]);
  assert.equal(stoneNodes[0].read, false);

  // Starter quest is exposed as both state.starter and state.quest.
  assert.equal(state.quest, state.starter);
  assert.equal(state.quest.length, 3);

  // Wolves carry the render fields: alpha bool, state string, facing radians.
  const wolf = world.spawnWolf('wolf', state.player.x + 100, state.player.y, { mode: 'stare', stareT: 5 });
  const alpha = world.spawnWolf('alpha', state.player.x - 100, state.player.y, { mode: 'stare', stareT: 5 });
  assert.equal(wolf.alpha, false);
  assert.equal(alpha.alpha, true);
  assert.equal(wolf.state, 'stare');
  assert.equal(typeof wolf.facing, 'number');
  stepSeconds(world, 6); // stare ends, the wolf chases
  assert.equal(wolf.state, 'chase');

  // Banner / toasts count UP toward dur; floaters carry life/maxLife.
  state.toasts.length = 0;
  world.feedEmber(); // no wood: no toast; give wood first
  state.inventory.wood = 1;
  world.feedEmber();
  assert.equal(state.toasts[0].t, 0);
  assert.equal(state.toasts[0].dur, 5);
  stepSeconds(world, 1);
  assert.ok(state.toasts[0].t > 0.9 && state.toasts[0].t < 1.1);

  // Exploration tracking feeds the minimap fog of war.
  assert.ok(state.explored instanceof Set);
  assert.ok(state.explored.size > 0);
  assert.equal(state.mapCell, 120);

  // Facing is radians: east 0, west PI; build places ahead of the keeper.
  state.player.facing = 0;
  state.inventory.wood = 5;
  state.inventory.stone = 3;
  world.tryBuild('campfire');
  const fire = state.structures.find((s) => s.kind === 'campfire');
  assert.ok(fire.x > state.player.x);
  assert.equal(Math.round(fire.y), Math.round(state.player.y));

  // Dawn summary is { title, lines } for the renderer.
  state.wolves.length = 0; // clear the test wolves; the final wave spawns at dusk
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  world.tryBuild('signal');
  state.nextEventAt = 1e9;
  world.stageSetTime(99); // one second before dusk: the final wave comes at nightfall
  stepSeconds(world, 85); // dusk -> night -> dawn
  assert.equal(state.outcome, 'won');
  assert.equal(state.won, true);
  assert.equal(typeof state.dawnSummary.title, 'string');
  assert.ok(Array.isArray(state.dawnSummary.lines));
  assert.ok(state.dawnSummary.lines.length > 0);
  assert.deepEqual(Object.keys(state.summary).sort(), ['events', 'friends', 'goalsDone', 'nights', 'stones']);
  assert.ok(state.ship.progress > 0);
});

test('Last Stand: the first lethal hit leaves the keeper at 20 HP; the next one ends the run', () => {
  const world = createWorld(9);
  const { state } = world;
  world.stageSetTime(120); // night, so wolves bite for 8
  state.meters.health = 5;
  world.spawnWolf('wolf', state.player.x + 40, state.player.y, { mode: 'chase', wave: true });

  stepSeconds(world, 0.5);
  assert.equal(state.lastStandUsed, true);
  assert.ok(state.meters.health > 19, `Last Stand should leave the keeper at ~20 HP, got ${state.meters.health}`);
  assert.equal(state.outcome, null);

  // A fresh wolf closes in for the next lethal hit — the run must end.
  state.meters.health = 5;
  world.spawnWolf('wolf', state.player.x + 40, state.player.y, { mode: 'chase', wave: true });
  stepSeconds(world, 2.5);
  assert.equal(state.outcome, 'lost');
  assert.equal(state.outcomeReason, 'slain');
  assert.match(state.runStory, /Survived 0 nights/);
});

test('daytime wandering wolves do not hunt or bite; at night they do', () => {
  const world = createWorld(41);
  const { state } = world;
  world.stageSetTime(10); // day
  const wolf = world.spawnWolf('wolf', state.player.x + 300, state.player.y, { mode: 'wander' });
  stepSeconds(world, 5);
  const dayDist = Math.hypot(wolf.x - state.player.x, wolf.y - state.player.y);
  assert.ok(dayDist > 150, `day wanderer should not close in, now ${dayDist}`);
  assert.equal(state.meters.health, 100, 'day wanderer should not bite');

  // Same wolf at night, inside sense range: it hunts.
  world.stageSetTime(120);
  stepSeconds(world, 5);
  const nightDist = Math.hypot(wolf.x - state.player.x, wolf.y - state.player.y);
  assert.ok(nightDist < dayDist, `night wanderer should close in: day ${dayDist}, night ${nightDist}`);
});

test('the first island event is never hostile', () => {
  for (const seed of [1, 2, 3, 5, 7, 11, 31, 41]) {
    const world = createWorld(seed);
    const { state } = world;
    for (let t = 0; t < 30 && state.eventsSeen < 1; t += 0.5) stepSeconds(world, 0.5);
    assert.equal(state.eventsSeen, 1, `seed ${seed}: first event should fire by 30s`);
    const toast = state.toasts[0] ? state.toasts[0].text : '';
    assert.ok(!/howl|pack|ember storm/i.test(toast), `seed ${seed}: first event must be friendly, got "${toast}"`);
    assert.equal(state.wolves.length, 0, `seed ${seed}: first event must not spawn a wolf`);
  }
});

test('clicking a distant memory stone is too far; up close it reads', () => {
  const world = createWorld(42);
  const { state } = world;
  const stone = state.stones[1]; // ~380px from spawn
  assert.equal(world.clickAt(stone.x, stone.y).result, 'too-far');
  assert.equal(state.stonesRead, 0);
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  assert.equal(world.clickAt(stone.x, stone.y).result, 'read');
  assert.equal(state.stonesRead, 1);
});

test('signal fire built at night brings the final wave at once', () => {
  const world = createWorld(43);
  const { state } = world;
  world.stageSetTime(120); // night
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  assert.equal(world.tryBuild('signal').result, 'built');
  assert.equal(state.finalWave, true, 'building the signal at night must start the final wave');
  assert.ok(state.wolves.length >= 4, `final wave should spawn wolves, got ${state.wolves.length}`);
  assert.ok(state.banner && /final wave/i.test(state.banner.text), 'final-wave banner should show');
});
