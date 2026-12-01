// Ember Isle v2 — pure-simulation tests (node:test, no DOM, no browser).
// Run: node --test tests/world.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, EVENT_OVER } from '../game/src/world.js';
import { nextUndoneGoal, zoneAt } from '../game/src/world.js';
import { ISLAND, SPAWN, STEP } from '../game/src/config.js';

const C = ISLAND.centre; // island centre: 1700 on the 3400 map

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

function nearestNodeOf(state, kind) {
  let best = null;
  let bestD = Infinity;
  for (const n of state.nodes) {
    if (n.kind !== kind) continue;
    const d = Math.hypot(n.x - state.player.x, n.y - state.player.y);
    if (d < bestD) { bestD = d; best = n; }
  }
  return best;
}

test('night-1 campfire repel ring: wolves at 150px and 230px turn away, one at 400px never enters', () => {
  const world = createWorld(1);
  world.stageSetTime(120); // night
  const px = world.state.player.x; // the keeper spawns on the west beach
  const py = world.state.player.y;
  fireAt(world, px, py); // lit campfire at the keeper's feet
  const near = world.spawnWolf('wolf', px + 150, py, { mode: 'chase', wave: true });
  const mid = world.spawnWolf('wolf', px + 230, py, { mode: 'chase', wave: true });
  const far = world.spawnWolf('wolf', px + 400, py, { mode: 'chase', wave: true });
  const d0 = (w) => Math.hypot(w.x - px, w.y - py);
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
  state.nextEventAt = 1e9; // silence the event director for clean gather rates

  // The guaranteed tree next to spawn: 1 wood in the Meadow.
  const tree = nearestNodeOf(state, 'tree');
  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.equal(state.inventory.wood, 1);
  assert.equal(state.woodGathered, 1);
  assert.equal(tree.alive, false);

  // Gather is on a 0.45 s cooldown.
  const rock = nearestNodeOf(state, 'rock');
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'cooldown');
  stepSeconds(world, 0.5);
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'gathered');
  assert.equal(state.inventory.stone, 1);

  // Deep Isle pays +1 on the primary yield.
  const deepTree = state.nodes.find((n) => n.kind === 'tree' && zoneAt(n.x, n.y) === 'deep');
  assert.ok(deepTree, 'a tree should spawn in the Deep Isle');
  state.player.x = deepTree.x - 50;
  state.player.y = deepTree.y;
  stepSeconds(world, 0.5); // clear the gather cooldown from the rock
  const woodBefore = state.inventory.wood;
  assert.equal(world.tryGatherAt(deepTree.x, deepTree.y).result, 'gathered');
  assert.equal(state.inventory.wood - woodBefore, 2, '1 base + 1 Deep Isle bonus');

  // Nodes regrow 120 s after being cleared (rewind the clock so the wait
  // stays in daylight and no night wave spawns).
  stepSeconds(world, 60);
  assert.equal(tree.alive, false);
  world.stageSetTime(10);
  stepSeconds(world, 61);
  assert.equal(tree.alive, true);

  // Build costs are enforced and deducted.
  state.inventory.wood = 7;
  state.inventory.stone = 5;
  assert.equal(world.tryBuild('campfire').result, 'need-resources');
  state.inventory.wood = 8;
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.equal(state.inventory.wood, 0);
  assert.equal(state.inventory.stone, 0);
  assert.equal(state.structures.filter((s) => s.kind === 'campfire').length, 1);
  assert.ok(state.goals.find((g) => g.id === 'campfire').done);

  // Signal fire needs 3 stones read first.
  assert.equal(world.tryBuild('signal').result, 'need-stones');

  // Craft needs a bench nearby, then the resources.
  assert.equal(world.tryCraft('hatchet').result, 'need-bench');
  state.inventory.wood = 10;
  state.inventory.stone = 6;
  assert.equal(world.tryBuild('bench').result, 'built');
  state.inventory.wood = 5;
  state.inventory.stone = 3;
  assert.equal(world.tryCraft('hatchet').result, 'need-resources');
  state.inventory.wood = 6;
  state.inventory.stone = 4;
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
  assert.ok(dayDrop > 3.5 && dayDrop < 5.5, `day drain over 10s should be ~4.5, got ${dayDrop}`);

  world.stageSetTime(120); // night
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const nightDrop = 80 - state.meters.ember;
  assert.ok(nightDrop > dayDrop, `night drain ${nightDrop} should exceed day drain ${dayDrop}`);
  assert.ok(nightDrop > 4.5 && nightDrop < 6.5, `night drain over 10s should be ~5.5, got ${nightDrop}`);

  // Deep Isle without a Torch drains faster still; the Torch slows it.
  state.player.x = C + 1500;
  state.player.y = C;
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const deepDrop = 80 - state.meters.ember;
  assert.ok(deepDrop > nightDrop, `deep drain ${deepDrop} should exceed plain night drain ${nightDrop}`);
  state.tools.torch = true;
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const torchDrop = 80 - state.meters.ember;
  assert.ok(torchDrop < deepDrop, `torch drain ${torchDrop} should be less than deep drain ${deepDrop}`);

  // Feeding: 1 wood -> +12 Ember.
  state.meters.ember = 50;
  state.inventory.wood = 2;
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 62);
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
  assert.equal(alpha.hp, 420);

  let result = '';
  for (let hit = 0; hit < 10; hit += 1) {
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
  // Pretend 3 stones were read and the Grey Alpha was driven off, then build
  // campfire + signal fire by the keeper.
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.alphaDrivenOff = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.equal(world.tryBuild('signal').result, 'built');
  assert.equal(state.signalBuilt, true);

  // Silence the event director so the win path is the only thing being tested.
  state.nextEventAt = 1e9;
  world.stageSetTime(79); // one second before dusk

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
    const tree = nearestNodeOf(state, 'tree');
    world.clickAt(tree.x, tree.y);
    stepSeconds(world, 2, { x: 0, y: 1, sprint: true });
    world.stageGive({ wood: 10, stone: 10, berries: 4, fibre: 6 });
    world.tryBuild('campfire');
    world.tryBuild('bench');
    world.tryCraft('hatchet');
    world.feedEmber();
    stepSeconds(world, 30);
    world.stageSetTime(79); // just before dusk: the night-1 wave spawns on entry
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
  state.nextEventAt = 1e9; // silence the event director
  const tree = nearestNodeOf(state, 'tree');
  const rock = nearestNodeOf(state, 'rock');
  const bush = nearestNodeOf(state, 'bush');

  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.equal(state.streak, 1);
  stepSeconds(world, 1);
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'gathered');
  assert.equal(state.streak, 2);
  stepSeconds(world, 1);
  assert.equal(world.tryGatherAt(bush.x, bush.y).result, 'gathered');
  assert.equal(state.streak, 3);
  // +5 first-chop discovery, +5 first-berry discovery, +5 streak bonus.
  assert.equal(state.score, 15);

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

  state.inventory.wood = 8;
  state.inventory.stone = 5;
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

test('Deep Isle pays +1 on every gather; the Wildwood pays no bonus', () => {
  const world = createWorld(15);
  const { state } = world;
  const deepTree = state.nodes.find((n) => n.kind === 'tree' && zoneAt(n.x, n.y) === 'deep');
  assert.ok(deepTree, 'a tree should spawn in the Deep Isle');
  state.player.x = deepTree.x - 50;
  state.player.y = deepTree.y;
  const woodBefore = state.inventory.wood;
  assert.equal(world.tryGatherAt(deepTree.x, deepTree.y).result, 'gathered');
  assert.equal(state.inventory.wood - woodBefore, 2, '1 base + 1 Deep Isle bonus');
  const wildTree = state.nodes.find((n) => n.kind === 'tree' && zoneAt(n.x, n.y) === 'wildwood');
  assert.ok(wildTree, 'a tree should spawn in the Wildwood');
  state.player.x = wildTree.x - 50;
  state.player.y = wildTree.y;
  stepSeconds(world, 0.5);
  const wildBefore = state.inventory.wood;
  assert.equal(world.tryGatherAt(wildTree.x, wildTree.y).result, 'gathered');
  assert.equal(state.inventory.wood - wildBefore, 1, 'Wildwood pays no bonus');
});

test('wolf waves escalate: night 2 brings the Grey Alpha at a random time and place, and the Alpha ignores firelight', () => {
  const world = createWorld(16);
  const { state } = world;
  state.nextEventAt = 1e9; // no island events mid-test

  // Night 2 at dusk: the wave is 4 wolves only — the Grey Alpha no
  // longer rides in with it. It arrives later in the night, at a
  // random time and place, with a 2 s warning first.
  state.day = 2;
  world.stageSetTime(79);
  stepSeconds(world, 2);
  assert.equal(state.wolves.filter((w) => w.kind === 'wolf').length, 4);
  assert.equal(state.wolves.filter((w) => w.kind === 'alpha').length, 0);
  assert.ok(state.banner && state.banner.text.includes('Night 2'));
  assert.ok(state.banner.text.startsWith('Night 2 — 4 wolves'),
    `night-2 banner counts wave wolves only, got ${state.banner.text}`);
  // Step the rest of the night in chunks (topping health up so the wave
  // cannot kill the keeper before the Alpha arrives): exactly one Alpha
  // arrives, 420 HP, well away from the keeper and the spawn point.
  let alpha = null;
  for (let i = 0; i < 16 && !alpha; i += 1) {
    state.meters.health = 100;
    state.meters.sanity = 100;
    state.player.invulnT = 1e9; // wait out the random arrival unkillable
    stepSeconds(world, 5);
    alpha = state.wolves.find((w) => w.kind === 'alpha');
  }
  assert.ok(alpha, 'the Alpha should arrive during night 2');
  assert.equal(state.wolves.filter((w) => w.kind === 'alpha').length, 1);
  assert.equal(alpha.hp, 420);
  const dKeeper = Math.hypot(alpha.x - state.player.x, alpha.y - state.player.y);
  assert.ok(dKeeper >= 300, `Alpha should arrive away from the keeper, got ${dKeeper}`);
  const dSpawn = Math.hypot(alpha.x - SPAWN.x, alpha.y - SPAWN.y);
  assert.ok(dSpawn >= 350, `Alpha should arrive away from the spawn point, got ${dSpawn}`);

  // Night 3: 5 wolves in the wave + one Alpha later in the night.
  world.reset();
  state.day = 3;
  state.nextEventAt = 1e9;
  world.stageSetTime(79);
  stepSeconds(world, 2);
  assert.equal(state.wolves.filter((w) => w.kind === 'wolf').length, 5);
  assert.equal(state.wolves.filter((w) => w.kind === 'alpha').length, 0);
  alpha = null;
  for (let i = 0; i < 16 && !alpha; i += 1) {
    state.meters.health = 100;
    state.meters.sanity = 100;
    state.player.invulnT = 1e9; // wait out the random arrival unkillable
    stepSeconds(world, 5);
    alpha = state.wolves.find((w) => w.kind === 'alpha');
  }
  assert.ok(alpha, 'the Alpha should arrive during night 3');
  assert.equal(alpha.hp, 420);

  // The Alpha hunts straight through firelight: it closes inside the 240 px
  // ring and bites the keeper standing at the fire.
  world.reset();
  world.stagePlace('campfire', state.player.x, state.player.y);
  const lone = world.spawnWolf('alpha', state.player.x + 150, state.player.y, { mode: 'chase', wave: true });
  const dFire = () => Math.hypot(lone.x - state.player.x, lone.y - state.player.y);
  assert.equal(Math.round(dFire()), 150);
  const healthBefore = state.meters.health;
  stepSeconds(world, 2);
  assert.ok(dFire() < 200, `Alpha should enter the fire ring, now ${dFire()}`);
  assert.ok(state.meters.health < healthBefore, 'Alpha should have bitten the keeper');
});

test('boss warning: a roar + red marker fires 2 s before a boss arrives', () => {
  const world = createWorld(16);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.day = 2;
  world.stageSetTime(79);
  stepSeconds(world, 2); // dusk: the Alpha is scheduled
  assert.ok(state.alphaAt > 0, 'the Alpha should be scheduled at dusk');
  // Step to just after the 2 s warning point, still before the arrival:
  // the marker is up and the toast names the Alpha, but no Alpha yet.
  const toArrival = state.alphaAt - state.elapsed;
  stepSeconds(world, Math.max(0, toArrival - 1.5));
  assert.equal(state.wolves.filter((w) => w.kind === 'alpha').length, 0);
  assert.ok(state.bossWarn, 'a red marker should show before the Alpha arrives');
  assert.equal(state.bossWarn.kind, 'alpha');
  assert.ok(state.toasts.some((t) => /Grey Alpha approaches/.test(t.text)),
    'the warning toast should name the Grey Alpha');
  // 2 s later the Alpha is here and the marker is gone.
  stepSeconds(world, 2);
  assert.ok(state.wolves.some((w) => w.kind === 'alpha'));
  assert.equal(state.bossWarn, null);
});

test('sanity drains at night and restores at fire, from food and from stones', () => {
  const world = createWorld(17);
  const { state } = world;
  state.nextEventAt = 1e9; // silence the event director

  // Night drain, no wolves near, Ember high.
  world.stageSetTime(120);
  state.meters.sanity = 80;
  stepSeconds(world, 10);
  assert.ok(state.meters.sanity > 70 && state.meters.sanity < 72, `night drain: ${state.meters.sanity}`);

  // Daylight restores a little.
  world.stageSetTime(10);
  state.meters.sanity = 50;
  stepSeconds(world, 10);
  assert.ok(state.meters.sanity > 51 && state.meters.sanity < 53, `day restore: ${state.meters.sanity}`);

  // Firelight almost holds sanity at night: -0.9 drain + 0.6 restore.
  world.stageSetTime(120);
  state.inventory.wood = 8;
  state.inventory.stone = 5;
  world.tryBuild('campfire');
  state.meters.sanity = 50;
  stepSeconds(world, 10);
  assert.ok(state.meters.sanity > 46 && state.meters.sanity < 48, `fire restore: ${state.meters.sanity}`);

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

test('island events: first at 8-15 s, then about once a minute', () => {
  const world = createWorld(31);
  const { state } = world;
  let firstAt = null;
  for (let t = 0; t < 30 && firstAt === null; t += 0.5) {
    stepSeconds(world, 0.5);
    if (state.eventsSeen >= 1) firstAt = state.elapsed;
  }
  assert.ok(firstAt !== null, 'a first event should fire');
  assert.ok(firstAt >= 8 && firstAt <= 15, `first event at ${firstAt}s`);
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
  state.inventory.wood = 10;
  state.inventory.stone = 6;
  world.tryBuild('bench');
  state.inventory.wood = 3;
  state.inventory.stone = 2;
  state.inventory.pelt = 1;
  assert.equal(world.tryCraft('torch').result, 'need-hatchet');
  assert.equal(state.tools.torch, false);

  state.inventory.wood = 6;
  state.inventory.stone = 4;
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
  world.stageGive({ wood: 45, stone: 30, berries: 6, fibre: 6 });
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

  // Drive off the Grey Alpha for the last goal — the signal fire cannot be
  // built until it falls.
  const alpha = world.spawnWolf('alpha', state.player.x + 60, state.player.y, { mode: 'chase' });
  let result = '';
  for (let hit = 0; hit < 10; hit += 1) {
    alpha.x = state.player.x + 60;
    alpha.y = state.player.y;
    state.player.attackT = 0;
    result = world.tryAttackAt(alpha.x, alpha.y).result;
    stepSeconds(world, 0.5);
    if (result === 'killed-alpha') break;
  }
  assert.equal(result, 'killed-alpha');
  assert.ok(state.goals.find((g) => g.id === 'alpha').done);

  state.stonesRead = 3;
  state.signalUnlocked = true;
  assert.equal(world.tryBuild('signal').result, 'built');
  assert.ok(state.goals.find((g) => g.id === 'signal').done);
  stepSeconds(world, 0.1); // refresh the derived run summary

  // Every goal done: 8 x +10 from goals alone, and the summary records it.
  assert.ok(state.goals.every((g) => g.done));
  assert.equal(state.summary.goalsDone, 8);
  assert.ok(state.score >= 80, `score should include 8 goals x +10, got ${state.score}`);
  assert.equal(state.summary.stones, 3);

  // Survive the final wave to dawn: stand by the campfire, then the run
  // summary tells the story.
  const fire = state.structures.find((s) => s.kind === 'campfire');
  state.player.x = fire.x;
  state.player.y = fire.y;
  state.nextEventAt = 1e9;
  world.stageSetTime(79);
  for (let i = 0; i < 200 * 60 && !state.outcome; i += 1) world.step(STEP, IDLE, false);
  assert.equal(state.outcome, 'won');
  assert.equal(state.summary.nights, 1);
  assert.match(state.runStory, /Rescued at dawn/);
  assert.equal(state.newBest, false); // main.js sets this when the run beats best
});

test('render contract: the state carries every field render.js reads, in its units', () => {
  const world = createWorld(11);
  const { state } = world;
  state.nextEventAt = 1e9; // silence the event director for this long test

  // Gathered nodes hide (active false) and regrow visible again.
  // (Rewind the clock so the 120 s regrow wait stays in daylight.)
  const tree = nearestNodeOf(state, 'tree');
  world.tryGatherAt(tree.x, tree.y);
  assert.equal(tree.alive, false);
  assert.equal(tree.active, false);
  // The first gather pays a +5 discovery bonus as a floating +score text.
  assert.ok(state.floaters.length > 0);
  assert.equal(state.floaters[0].maxLife, 1);
  assert.ok(state.floaters[0].life <= 1);
  stepSeconds(world, 60);
  world.stageSetTime(10);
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
  assert.deepEqual(state.island, { cx: 1700, cy: 1700, radius: 1630, meadowR: 740, wildwoodR: 1350 });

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
  state.inventory.wood = 8;
  state.inventory.stone = 5;
  world.tryBuild('campfire');
  const fire = state.structures.find((s) => s.kind === 'campfire');
  assert.ok(fire.x > state.player.x);
  assert.equal(Math.round(fire.y), Math.round(state.player.y));

  // Dawn summary is { title, lines } for the renderer.
  state.wolves.length = 0; // clear the test wolves; the final wave spawns at dusk
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.alphaDrivenOff = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  world.tryBuild('signal');
  state.meters.hunger = 100; // top up: the long test has already drained hunger
  state.meters.health = 100;
  state.meters.sanity = 100;
  state.meters.ember = 80;
  state.nextEventAt = 1e9;
  world.stageSetTime(79); // one second before dusk: the final wave comes at nightfall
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

test('lone-wolf howl toast names both choices: berries (F) or click to strike', () => {
  // Seed 21 deterministically rolls a howl by its third island event.
  const world = createWorld(21);
  const { state } = world;
  state.nextEventAt = 1;
  for (let t = 0; t < 400 && state.eventsSeen < 3; t += 0.5) stepSeconds(world, 0.5);
  assert.equal(state.eventsSeen, 3, 'seed 21 should reach 3 events');
  const howl = state.toasts.find((t) => t.text.includes('howl'));
  assert.ok(howl, 'the third event should be a lone-wolf howl');
  assert.equal(howl.text, 'A lone wolf answers a distant howl… — offer berries (F), or click it to strike.');
});

test('campfire built with no bench toasts the Bench-then-Hatchet next step; with a bench it stays quiet', () => {
  const world = createWorld(55);
  const { state } = world;
  world.stageGive({ wood: 30, stone: 30 });
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.ok(state.toasts.some((t) => t.text === 'Night is coming — build a Bench (Tab), then craft the Ember Hatchet (1).'),
    'first campfire should point at Bench + Hatchet');

  const withBench = createWorld(56);
  withBench.stageGive({ wood: 30, stone: 30 });
  assert.equal(withBench.tryBuild('bench').result, 'built');
  withBench.state.toasts.length = 0;
  assert.equal(withBench.tryBuild('campfire').result, 'built');
  assert.ok(!withBench.state.toasts.some((t) => /build a Bench/.test(t.text)),
    'with a bench already up, the campfire must not repeat the Bench toast');
});

test('P0-3: a Warden fight holds the night wave back until the fight ends', () => {
  const world = createWorld(77);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.day = 3;
  world.stageSetTime(79); // just before dusk
  world.spawnWolf('warden', state.player.x + 600, state.player.y, { mode: 'chase' });
  state.wardenActive = true; // fight under way
  stepSeconds(world, 2); // dusk enters
  assert.equal(state.phase, 'dusk');
  assert.equal(state.wolves.filter((w) => w.kind === 'wolf').length, 0,
    'no wave wolves while the Warden fight runs');
  assert.equal(state.waveDelayed, true, 'the dusk wave should be held, not lost');
  assert.ok(!state.banner || !/Night 3/.test(state.banner.text), 'no night banner while the wave is held');
  // Fight ends (Warden slain or fled): the held wave lands at once.
  state.wardenActive = false;
  stepSeconds(world, 0.5);
  assert.equal(state.waveDelayed, false);
  assert.equal(state.wolves.filter((w) => w.kind === 'wolf').length, 5,
    'night 3 held wave should land 5 wolves once the fight ends');
  assert.ok(state.banner && state.banner.text.includes('Night 3'), 'the held wave brings its banner');
});

test('opening toast fires on frame 1: "Click a tree to gather wood"', () => {
  const world = createWorld(60);
  const { state } = world;
  assert.equal(state.toasts.length, 0, 'no toast before the first step');
  world.step(STEP, IDLE, false);
  assert.ok(state.toasts.some((t) => t.text === 'Click a tree to gather wood'),
    'the first step should already show the gather prompt');
  assert.equal(state.tutToast, true);
});

test('clicking a distant memory stone is too far; up close it reads', () => {
  const world = createWorld(42);
  const { state } = world;
  const stone = state.stones[1]; // ~540px from spawn
  assert.equal(world.clickAt(stone.x, stone.y).result, 'too-far');
  assert.equal(state.stonesRead, 0);
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  assert.equal(world.clickAt(stone.x, stone.y).result, 'read');
  assert.equal(state.stonesRead, 1);
});

test('no night-1 win: the signal fire needs the Grey Alpha driven off first', () => {
  const world = createWorld(51);
  const { state } = world;
  // Three stones read on day 1, plenty of resources — but the Alpha has not
  // been driven off, so the signal cannot even be built.
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  assert.equal(world.tryBuild('signal').result, 'need-alpha');
  assert.equal(state.signalBuilt, false);
  assert.equal(state.rescuePending, false);

  // The goal text says so, and the dawn summary points at the Alpha.
  assert.match(state.goals.find((g) => g.id === 'signal').label, /Alpha/);

  // Run day 1 out at the campfire: the run survives the night but is not won.
  // (Stage the earlier goals done so the dawn summary's next goal is the signal.)
  for (const id of ['wood5', 'bench', 'tool', 'feed', 'stone']) {
    state.goals.find((g) => g.id === id).done = true;
  }
  assert.equal(world.tryBuild('campfire').result, 'built');
  const fire = state.structures.find((s) => s.kind === 'campfire');
  state.player.x = fire.x;
  state.player.y = fire.y;
  state.meters.hunger = 100;
  state.nextEventAt = 1e9;
  world.stageSetTime(79);
  for (let i = 0; i < 200 * 60 && state.nightsSurvived < 1; i += 1) world.step(STEP, IDLE, false);
  assert.equal(state.nightsSurvived, 1);
  assert.equal(state.outcome, null, 'no rescue on night 1 without the Alpha');
  assert.equal(state.won, false);
  assert.match(state.dawnSummary.nextGoal, /Alpha/);
});

test('Alpha stats: 420 HP, 245 speed, 70 bite range, and a lunge that catches a kiter', () => {
  const world = createWorld(52);
  const { state } = world;
  state.nextEventAt = 1e9;
  const alpha = world.spawnWolf('alpha', state.player.x - 300, state.player.y, { mode: 'chase' });
  assert.equal(alpha.hp, 420);
  assert.equal(alpha.maxHp, 420);

  // The keeper walks away at 230; the Alpha walks at 245, only 15 faster —
  // without the lunge it would still be ~225 px behind after 5 s.
  const d0 = () => Math.hypot(alpha.x - state.player.x, alpha.y - state.player.y);
  assert.equal(Math.round(d0()), 300);
  stepSeconds(world, 5, { x: 1, y: 0, sprint: false });
  assert.ok(d0() < 100, `the lunge should have closed the gap, now ${d0()}`);

  // Ten hatchet hits (46 each) drive it off: 9 x 46 = 414 < 420.
  const world2 = createWorld(53);
  const s2 = world2.state;
  s2.tools.hatchet = true;
  const alpha2 = world2.spawnWolf('alpha', s2.player.x + 60, s2.player.y, { mode: 'chase' });
  let result = '';
  for (let hit = 0; hit < 10; hit += 1) {
    alpha2.x = s2.player.x + 60;
    alpha2.y = s2.player.y;
    s2.player.attackT = 0;
    result = world2.tryAttackAt(alpha2.x, alpha2.y).result;
    stepSeconds(world2, 0.5);
    if (hit < 9) assert.notEqual(result, 'killed-alpha', `9 hits must not kill: hit ${hit + 1}`);
    if (result === 'killed-alpha') break;
  }
  assert.equal(result, 'killed-alpha');
  assert.equal(s2.alphaDrivenOff, true);
  assert.equal(s2.inventory.pelt, 1);
});

test('dawn cleanup: surviving wave wolves melt away instead of hunting by day', () => {
  const world = createWorld(54);
  const { state } = world;
  state.nextEventAt = 1e9;
  // A wave wolf (the night's attackers) and a lone wanderer.
  const waveWolf = world.spawnWolf('wolf', state.player.x + 200, state.player.y, { mode: 'chase', wave: true });
  const wanderer = world.spawnWolf('wolf', state.player.x - 400, state.player.y, { mode: 'wander' });
  world.stageSetTime(159); // one second before dawn
  stepSeconds(world, 3);
  assert.equal(state.phase, 'dawn');
  assert.equal(state.wolves.includes(waveWolf), false, 'wave wolves should be gone at dawn');
  assert.equal(state.wolves.filter((w) => w.wave).length, 0);
  assert.equal(state.wolves.includes(wanderer), true, 'a non-wave wanderer stays');
  assert.ok(state.toasts.some((t) => /melt back/.test(t.text)), 'dawn should toast the melt-away');
});

test('sanity crosses 40 on a full night away from fire with a starving Ember', () => {
  const world = createWorld(55);
  const { state } = world;
  state.nextEventAt = 1e9;
  // Away from fire, Ember starving (< 30), a wolf staring 200 px away.
  world.stageSetTime(95); // nightfall
  state.meters.ember = 20;
  state.meters.sanity = 100;
  world.spawnWolf('wolf', state.player.x + 200, state.player.y, { mode: 'stare', stareT: 999 });
  stepSeconds(world, 25);
  assert.ok(state.meters.sanity < 40, `sanity should cross 40, now ${state.meters.sanity}`);

  // By the fire, same night, no wolf near: -0.9 + 0.6 holds near 70-80.
  const world2 = createWorld(56);
  const s2 = world2.state;
  s2.nextEventAt = 1e9;
  world2.stageSetTime(95);
  s2.meters.ember = 100;
  s2.meters.sanity = 100;
  world2.stagePlace('campfire', s2.player.x, s2.player.y);
  stepSeconds(world2, 65); // the whole night
  assert.ok(s2.meters.sanity > 70 && s2.meters.sanity < 85, `by the fire sanity should hold ~70-80, now ${s2.meters.sanity}`);
});

test('reading all five stones grants the keeper\'s blessing: slower Ember drain, +50', () => {
  const world = createWorld(57);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.meters.ember = 80;
  for (let i = 0; i < 5; i += 1) {
    const stone = state.stones[i];
    state.player.x = stone.x - 20;
    state.player.y = stone.y;
    state.meters.ember = 80;
    assert.equal(world.tryInteract().result, 'read');
  }
  assert.equal(state.stonesRead, 5);
  assert.equal(state.stoneBlessing, true);
  assert.ok(state.score >= 50, `blessing should pay +50, score is ${state.score}`);
  assert.ok(state.toasts.some((t) => /blessing/i.test(t.text)));

  // Blessed Ember drains 15% slower: a full night costs ~30 instead of ~36.
  world.stageSetTime(95);
  state.player.x = C; // back in the Meadow so the Deep Isle rate does not apply
  state.player.y = C;
  state.meters.ember = 80;
  stepSeconds(world, 65);
  const blessedDrop = 80 - state.meters.ember;
  assert.ok(blessedDrop > 28 && blessedDrop < 33, `blessed night drain should be ~30, got ${blessedDrop}`);
});

test('fire keep-away ring shrinks as the Ember starves', () => {
  const world = createWorld(58);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  world.stagePlace('campfire', state.player.x, state.player.y);
  const dFire = (w) => Math.hypot(w.x - state.player.x, w.y - state.player.y);

  // Ember >= 50: the full 240 px ring.
  state.meters.ember = 80;
  const wolf = world.spawnWolf('wolf', state.player.x + 300, state.player.y, { mode: 'chase', wave: true });
  stepSeconds(world, 3);
  assert.ok(dFire(wolf) >= 239, `ring at Ember 80 should be 240, wolf at ${dFire(wolf)}`);

  // Ember 25-49: the ring shrinks to 160.
  state.meters.ember = 40;
  wolf.x = state.player.x + 300;
  wolf.y = state.player.y;
  stepSeconds(world, 3);
  assert.ok(dFire(wolf) >= 159 && dFire(wolf) <= 175, `ring at Ember 40 should be 160, wolf at ${dFire(wolf)}`);

  // Ember < 25: the ring shrinks to 120.
  state.meters.ember = 20;
  wolf.x = state.player.x + 200;
  wolf.y = state.player.y;
  stepSeconds(world, 3);
  assert.ok(dFire(wolf) >= 119 && dFire(wolf) <= 135, `ring at Ember 20 should be 120, wolf at ${dFire(wolf)}`);
});

test('P1-1: in the final wave the fire ring is 120 even with a full Ember', () => {
  const world = createWorld(59);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  world.stagePlace('campfire', state.player.x, state.player.y);
  state.finalWave = true;
  state.meters.ember = 80; // full Ember would hold the 240 ring on a normal night
  const dFire = (w) => Math.hypot(w.x - state.player.x, w.y - state.player.y);
  const wolf = world.spawnWolf('wolf', state.player.x + 300, state.player.y, { mode: 'chase', wave: true });
  stepSeconds(world, 3);
  assert.ok(dFire(wolf) >= 119 && dFire(wolf) <= 135,
    `final-wave ring should be 120, wolf at ${dFire(wolf)}`);
});

test('signal fire built at night brings the final wave at once', () => {
  const world = createWorld(43);
  const { state } = world;
  world.stageSetTime(120); // night
  state.stonesRead = 3;
  state.signalUnlocked = true;
  state.alphaDrivenOff = true;
  state.inventory.wood = 30;
  state.inventory.stone = 30;
  assert.equal(world.tryBuild('signal').result, 'built');
  assert.equal(state.finalWave, true, 'building the signal at night must start the final wave');
  assert.ok(state.wolves.length >= 4, `final wave should spawn wolves, got ${state.wolves.length}`);
  assert.ok(state.banner && /final wave/i.test(state.banner.text), 'final-wave banner should show');
});

test('dawn summary clears after ~6 s (and carries nights + score + next goal)', () => {
  const world = createWorld(5);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(159); // one second before dawn
  stepSeconds(world, 2);
  assert.ok(state.dawnSummary, 'dawn should set a summary');
  assert.ok(state.dawnSummary.lines.some((l) => /Nights survived: 1/.test(l)), 'lines carry nights survived');
  assert.ok(state.dawnSummary.lines.some((l) => /Score:/.test(l)), 'lines carry the score');
  assert.ok(state.dawnSummary.lines.some((l) => /^Next:/.test(l)), 'lines carry the next goal');
  stepSeconds(world, 4);
  assert.ok(state.dawnSummary, 'summary still shows at ~5 s');
  stepSeconds(world, 2);
  assert.equal(state.dawnSummary, null, 'summary must clear after ~6 s');
});

test('reading a memory stone opens the stone panel (and it waits, it is not a toast)', () => {
  const world = createWorld(9);
  const { state } = world;
  const stone = state.stones[0];
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  state.meters.ember = 80;
  assert.equal(world.tryInteract().result, 'read');
  assert.ok(state.stonePanel, 'reading a stone must open the stone panel');
  assert.equal(state.stonePanel.text, stone.text);
  assert.equal(state.stonePanel.index, stone.index);
  assert.equal(state.stonesRead, 1);
  assert.ok(!state.toasts.some((t) => t.text.includes(stone.text)), 'fragment must not be buried in a toast');
  stepSeconds(world, 3);
  assert.ok(state.stonePanel, 'panel must wait for dismissal, not time out');
});

test('a click beyond gather range marks the target too-far (ring state, then expiry)', () => {
  const world = createWorld(11);
  const { state } = world;
  const tree = nearestNodeOf(state, 'tree');
  state.player.x = tree.x - 500;
  state.player.y = tree.y;
  const r = world.clickAt(tree.x, tree.y);
  assert.equal(r.result, 'too-far');
  assert.ok(state.tooFar, 'a too-far click must mark its target');
  assert.equal(state.tooFar.x, tree.x);
  assert.equal(state.tooFar.y, tree.y);
  stepSeconds(world, 2);
  assert.equal(state.tooFar, null, 'the too-far ring must expire');
});

test('gather results name the node kind (rock -> mine, bush -> pick)', () => {
  const world = createWorld(7);
  const { state } = world;
  state.nextEventAt = 1e9;
  const rock = state.nodes.find((n) => n.kind === 'rock');
  state.player.x = rock.x - 20;
  state.player.y = rock.y;
  const r = world.tryGatherAt(rock.x, rock.y);
  assert.equal(r.result, 'gathered');
  assert.equal(r.kind, 'rock');
});

// ---- Batch 1 monsters: Thornback Boar + Cinder Moth swarm ----

test('boar: paws the ground 0.8 s, charges, and stuns on a tree', () => {
  const world = createWorld(61);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10); // day
  // The guaranteed tree at (SPAWN + 95, -40) on the beach; boar 300 px
  // west of it, keeper 255 px east of the boar (inside the 260 px sense range).
  const boar = world.spawnWolf('boar', SPAWN.x - 205, SPAWN.y - 40, { mode: 'wander' });
  state.player.x = SPAWN.x + 50;
  state.player.y = SPAWN.y - 40;
  assert.equal(boar.hp, 90);
  assert.equal(boar.mode, 'wander');

  stepSeconds(world, 0.5);
  assert.equal(boar.mode, 'windup', 'inside 260 px the boar should paw the ground');
  stepSeconds(world, 0.5);
  assert.equal(boar.mode, 'charge', 'after the 0.8 s telegraph the boar charges');

  // The keeper steps aside (north) so the locked charge runs into the tree.
  state.player.x = SPAWN.x + 50;
  state.player.y = SPAWN.y - 340;
  stepSeconds(world, 1.5);
  assert.equal(boar.mode, 'stun', 'a charge into a tree should stun the boar');
  assert.ok(boar.stunT > 0 && boar.stunT <= 1.5);
  stepSeconds(world, 2);
  assert.equal(boar.mode, 'wander', 'the stun should wear off after 1.5 s');
});

test('boar drops 2 meat + 1 fibre; cooked meat restores 100 hunger', () => {
  const world = createWorld(62);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.tools.hatchet = true; // 46 damage a hit: two hits kill a 90 HP boar
  const boar = world.spawnWolf('boar', state.player.x + 60, state.player.y, { mode: 'wander' });
  let result = '';
  for (let hit = 0; hit < 3; hit += 1) {
    boar.x = state.player.x + 60;
    boar.y = state.player.y;
    state.player.attackT = 0;
    result = world.tryAttackAt(boar.x, boar.y).result;
    stepSeconds(world, 0.5);
    if (result === 'killed') break;
  }
  assert.equal(result, 'killed');
  assert.equal(state.inventory.meat, 2);
  assert.equal(state.inventory.fibre, 1);
  assert.ok(state.score >= 15, `boar kill should pay +15, score is ${state.score}`);
  assert.equal(state.wolves.includes(boar), false);

  // Cook the meat by the campfire: no berries needed.
  state.inventory.berries = 0;
  world.stageGive({ wood: 8, stone: 5 });
  assert.equal(world.tryBuild('campfire').result, 'built');
  state.meters.hunger = 20;
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.inventory.meat, 1);
  assert.equal(state.meters.hunger, 100); // 20 + 100, capped
});

test('day-1 boars spawn near the Wildwood edge, never near the spawn point', () => {
  const world = createWorld(65);
  const { state } = world;
  state.nextEventAt = 1e9;
  stepSeconds(world, 19); // first boar arrives ~18 s into day 1
  const boars = state.wolves.filter((w) => w.kind === 'boar');
  assert.ok(boars.length >= 1, 'a boar should have spawned by 19 s');
  assert.ok(boars.length <= 2, `day 1 caps at 2 boars, got ${boars.length}`);
  for (const b of boars) {
    const dCentre = Math.hypot(b.x - C, b.y - C);
    assert.ok(dCentre > 1000, `day-1 boar should spawn near the Wildwood edge, at ${dCentre} px from the centre`);
  }
  // No boar spawns at night.
  world.stageSetTime(120);
  const nightBoars = state.wolves.filter((w) => w.kind === 'boar').length;
  stepSeconds(world, 30);
  assert.equal(state.wolves.filter((w) => w.kind === 'boar').length, nightBoars);
});

test('moth swarm spawns near firelight at dusk and dives to peck', () => {
  const world = createWorld(63);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stagePlace('campfire', state.player.x, state.player.y); // lit fire at the keeper's feet
  world.stageSetTime(79); // one second before dusk
  stepSeconds(world, 2); // dusk: the night-1 wave spawns
  const moths = state.wolves.filter((w) => w.kind === 'moth');
  assert.equal(moths.length, 2, 'night 1 brings a small moth swarm, not a full one');
  for (const m of moths) {
    assert.equal(m.hp, 8);
    const dFire = Math.hypot(m.x - state.player.x, m.y - state.player.y);
    assert.ok(dFire <= 300, `moth should spawn within 300 px of the fire, at ${dFire}`);
  }

  // Force one dive: that moth's timer spent, the rest held back, keeper
  // standing by the fire at night with sanity pinned at 0 so health regen
  // cannot mask the peck.
  world.stageSetTime(120); // night: firelight no longer restores sanity
  moths[0].diveT = 0;
  for (let i = 1; i < moths.length; i += 1) moths[i].diveT = 99;
  state.meters.sanity = 0;
  state.meters.health = 100;
  stepSeconds(world, 2);
  assert.equal(state.meters.health, 98, 'one diving moth pecks for exactly 2');
});

test('moth drops glowdust; glowdust feeds the Ember +6 when out of wood', () => {
  const world = createWorld(64);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  const moth = world.spawnWolf('moth', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(moth.x, moth.y).result, 'killed'); // one bare hit (34) kills an 8 HP moth
  assert.equal(state.inventory.glowdust, 1);
  assert.ok(state.score >= 2, `moth kill should pay +2, score is ${state.score}`);

  // Wood first: Q spends wood while there is any.
  state.meters.ember = 50;
  state.inventory.wood = 1;
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 62);
  assert.equal(state.inventory.wood, 0);
  assert.equal(state.inventory.glowdust, 1);

  // Out of wood, glowdust feeds the Ember +6 a dust.
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 68);
  assert.equal(state.inventory.glowdust, 0);
  assert.equal(world.feedEmber().result, 'need-wood');
});

test('no moths without firelight: a dark night-1 wave is wolves only', () => {
  const world = createWorld(66);
  const { state } = world;
  state.nextEventAt = 1e9;
  // No campfire anywhere: dusk brings the wolves and nothing else.
  world.stageSetTime(79);
  stepSeconds(world, 2);
  assert.equal(state.wolves.filter((w) => w.kind === 'moth').length, 0);
  assert.equal(state.wolves.filter((w) => w.kind === 'wolf').length, 2);
});

// ---- Batch 2 monsters: Rootlurker + Spore Spitter ----

test('lurker: burrowed mound breaches within 180px after a 0.5s warning, then pounces for 10', () => {
  const world = createWorld(71);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10); // day
  state.day = 2;
  const lurker = world.spawnWolf('lurker', state.player.x + 150, state.player.y, { mode: 'burrowed' });
  assert.equal(lurker.hp, 50);
  assert.equal(lurker.mode, 'burrowed');

  // Burrowed it crawls slowly underground: after 0.2 s it has started to
  // breach (it spawned 150 px away, inside the 180 px breach range).
  stepSeconds(world, 0.2);
  assert.equal(lurker.mode, 'breach', 'inside 180 px the lurker should start breaching');
  assert.ok(lurker.breachT > 0 && lurker.breachT <= 0.5, `breach warning should be ~0.5 s, got ${lurker.breachT}`);
  stepSeconds(world, 0.6);
  assert.equal(lurker.mode, 'chase', 'after the warning ring the lurker surfaces and pounces');

  // The pounce closes the last metres and bites for exactly 10.
  state.meters.health = 100;
  state.meters.sanity = 100;
  stepSeconds(world, 2);
  assert.ok(state.meters.health <= 91, `a pounce should cost 10 health, now ${state.meters.health}`);
});

test('lurker: will not breach within 200px of a lit fire; a mound hit just makes it scoot', () => {
  const world = createWorld(72);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.day = 2;
  world.stagePlace('campfire', state.player.x, state.player.y); // lit fire at the keeper's feet
  const lurker = world.spawnWolf('lurker', state.player.x + 120, state.player.y, { mode: 'burrowed' });
  stepSeconds(world, 3);
  assert.equal(lurker.mode, 'burrowed', 'by a lit fire the lurker must stay underground');

  // Hitting the mound itself: it takes the damage and scoots away, still burrowed.
  const ox = lurker.x;
  const oy = lurker.y;
  state.tools.hatchet = true; // 46 damage
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(lurker.x, lurker.y).result, 'hit');
  assert.equal(lurker.hp, 4);
  assert.equal(lurker.mode, 'burrowed');
  assert.ok(Math.hypot(lurker.x - ox, lurker.y - oy) > 50, 'a mound hit should make the lurker scoot');
});

test('lurker: two surfaced hits make it re-burrow and relocate; killing it drops 1 root', () => {
  const world = createWorld(73);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.day = 2;
  // Stand in the Wildwood so the relocation has Wildwood to go to.
  state.player.x = C + 1000;
  state.player.y = C;
  state.weapon = 'bow';
  state.tools.bow = true; // bow melee: 20 a hit, so two hits (40) leave it alive
  const lurker = world.spawnWolf('lurker', state.player.x + 60, state.player.y, { mode: 'chase' });
  const ox = lurker.x;
  const oy = lurker.y;

  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(lurker.x, lurker.y).result, 'hit');
  assert.equal(lurker.hp, 30);
  assert.equal(lurker.mode, 'chase');
  lurker.x = state.player.x + 60;
  lurker.y = state.player.y;
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(lurker.x, lurker.y).result, 'hit');
  assert.equal(lurker.hp, 10);
  assert.equal(lurker.mode, 'burrowed', 'two surfaced hits should send it back underground');
  assert.equal(lurker.hitsTaken, 0);
  assert.ok(Math.hypot(lurker.x - ox, lurker.y - oy) > 100, 'it should relocate to a fresh ambush spot');
  const dCentre = Math.hypot(lurker.x - C, lurker.y - C);
  assert.ok(dCentre >= 740 && dCentre < 1350, `relocation should stay in the Wildwood, at ${dCentre} px from the centre`);

  // Killing one drops a root (hatchet: 46 + 46 finishes a fresh 50 HP lurker).
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  const lurker2 = world.spawnWolf('lurker', state.player.x + 60, state.player.y, { mode: 'chase' });
  let result = '';
  for (let hit = 0; hit < 3; hit += 1) {
    lurker2.x = state.player.x + 60;
    lurker2.y = state.player.y;
    state.player.attackT = 0;
    result = world.tryAttackAt(lurker2.x, lurker2.y).result;
    stepSeconds(world, 0.5);
    if (result === 'killed') break;
  }
  assert.equal(result, 'killed');
  assert.equal(state.inventory.root, 1);
  assert.ok(state.score >= 12, `lurker kill should pay +12, score is ${state.score}`);
});

test('spitter: holds 220-300px, spits, and the shot leaves a 3s poison cloud', () => {
  const world = createWorld(74);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10); // day
  state.day = 2;
  const spitter = world.spawnWolf('spitter', state.player.x + 250, state.player.y, { mode: 'chase' });
  assert.equal(spitter.hp, 40);
  state.meters.health = 100;
  state.meters.sanity = 100;

  stepSeconds(world, 5);
  // It held its distance instead of closing in, and a cloud is on the ground.
  const dp = Math.hypot(spitter.x - state.player.x, spitter.y - state.player.y);
  assert.ok(dp > 180 && dp < 340, `spitter should hold 220-300 px, now ${dp}`);
  assert.ok(state.clouds.length >= 1, 'a landed spore shot should leave a poison cloud');
  assert.ok(state.clouds.every((c) => c.dur === 3), 'clouds last 3 s');
  // The keeper stood still where the shots landed: shot (6) + cloud drain.
  assert.ok(state.meters.health < 96, `cloud + shot should have hurt the keeper, health ${state.meters.health}`);

  // Clouds clear after 3 s — kill the spitter first so it stops spitting new ones.
  spitter.x = state.player.x + 60;
  spitter.y = state.player.y;
  state.tools.hatchet = true;
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(spitter.x, spitter.y).result, 'killed');
  stepSeconds(world, 4);
  assert.equal(state.clouds.length, 0, 'poison clouds must expire');
});

test('spitter: flees inside 120px and never fights in melee; killing it drops 2 spore sacs', () => {
  const world = createWorld(75);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.day = 2;
  const spitter = world.spawnWolf('spitter', state.player.x + 80, state.player.y, { mode: 'chase' });
  state.meters.health = 100;
  stepSeconds(world, 2);
  const dp = Math.hypot(spitter.x - state.player.x, spitter.y - state.player.y);
  assert.ok(dp > 150, `a spitter inside 120 px should flee, now ${dp}`);
  assert.equal(state.meters.health, 100, 'a fleeing spitter must not bite');

  // One hatchet hit (46) kills a 40 HP spitter and drops 2 spore sacs.
  state.tools.hatchet = true;
  spitter.x = state.player.x + 60;
  spitter.y = state.player.y;
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(spitter.x, spitter.y).result, 'killed');
  assert.equal(state.inventory.spores, 2);
  assert.ok(state.score >= 10, `spitter kill should pay +10, score is ${state.score}`);
  assert.equal(state.wolves.includes(spitter), false);
});

test('day-2 Wildwood directors spawn lurker + spitter; day 1 spawns neither', () => {
  const world = createWorld(76);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  // Day 1: the directors are silent even when their timers are due.
  state.nextLurkerAt = 0.5;
  state.nextSpitterAt = 0.5;
  stepSeconds(world, 2);
  assert.equal(state.wolves.filter((w) => w.kind === 'lurker').length, 0);
  assert.equal(state.wolves.filter((w) => w.kind === 'spitter').length, 0);

  // Day 2: both spawn in the Wildwood ring, never near the keeper.
  state.day = 2;
  state.nextLurkerAt = 0.5;
  state.nextSpitterAt = 0.5;
  stepSeconds(world, 0.1); // spawn happens on the first step; they barely move
  const lurkers = state.wolves.filter((w) => w.kind === 'lurker');
  const spitters = state.wolves.filter((w) => w.kind === 'spitter');
  assert.ok(lurkers.length >= 1, 'a lurker should spawn on day 2');
  assert.ok(spitters.length >= 1, 'a spitter should spawn on day 2');
  for (const w of [...lurkers, ...spitters]) {
    const dCentre = Math.hypot(w.x - C, w.y - C);
    assert.ok(dCentre >= 850 && dCentre <= 1275, `day-2 spawn should be in the Wildwood ring, at ${dCentre}`);
    assert.ok(Math.hypot(w.x - state.player.x, w.y - state.player.y) >= 450, 'day-2 spawns keep 450 px from the keeper');
  }
  assert.equal(lurkers[0].mode, 'burrowed', 'a lurker spawns burrowed');
  stepSeconds(world, 2); // they walk in from the ring after spawning
  for (const w of [...lurkers, ...spitters]) {
    assert.ok(Math.hypot(w.x - state.player.x, w.y - state.player.y) >= 250, 'day-2 spawns walk in, they do not appear on top of the keeper');
  }
});

// ---- Batch 2 weapons: Thorn Bow + Spore Shiv ----

test('thorn bow: bench-crafted, shoots a foe at 250px, melee still works up close', () => {
  const world = createWorld(77);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.equal(world.tryCraft('bow').result, 'need-resources');
  world.stageGive({ root: 2, fibre: 4, wood: 2 });
  assert.equal(world.tryCraft('bow').result, 'crafted');
  assert.equal(state.tools.bow, true);
  assert.equal(state.weapon, 'bow');
  assert.equal(state.inventory.root, 0);

  // Ranged: a Spitter at 250 px takes 20 from one arrow (40 -> 20).
  const spitter = world.spawnWolf('spitter', state.player.x + 250, state.player.y, { mode: 'chase' });
  assert.equal(world.tryShootAt(spitter.x, spitter.y).result, 'shot');
  assert.equal(spitter.hp, 20);
  assert.equal(world.tryShootAt(spitter.x, spitter.y).result, 'cooldown', 'the bow fires once per 1.2 s');
  stepSeconds(world, 1.3);
  assert.equal(world.tryShootAt(spitter.x, spitter.y).result, 'killed');
  assert.equal(state.inventory.spores, 2);

  // Melee up close still works with the bow equipped (20 a swing).
  const wolf = world.spawnWolf('wolf', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(wolf.x, wolf.y).result, 'hit');
  assert.equal(wolf.hp, 40);
});

test('thorn bow: out of range is too far, and shooting without the bow is refused', () => {
  const world = createWorld(78);
  const { state } = world;
  state.nextEventAt = 1e9;
  const wolf = world.spawnWolf('wolf', state.player.x + 400, state.player.y, { mode: 'chase' });
  assert.equal(world.tryShootAt(wolf.x, wolf.y).result, 'need-bow');
  assert.equal(world.tryAttackAt(wolf.x, wolf.y).result, 'too-far');

  // A flying moth at 250 px is hittable by an arrow (one 20-damage shot).
  state.weapon = 'bow';
  state.tools.bow = true;
  const moth = world.spawnWolf('moth', state.player.x + 250, state.player.y, { mode: 'chase' });
  assert.equal(world.tryShootAt(moth.x, moth.y).result, 'killed');
  assert.equal(state.inventory.glowdust, 1);

  // Past 320 px even the bow cannot reach.
  const far = world.spawnWolf('wolf', state.player.x + 400, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryShootAt(far.x, far.y).result, 'too-far');
  assert.equal(world.tryAttackAt(far.x, far.y).result, 'too-far');
});

test('weapons are mutually exclusive: crafting the bow replaces the hatchet, re-crafting re-equips it', () => {
  const world = createWorld(79);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 30, stone: 30, root: 2, fibre: 4 });
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.equal(world.tryCraft('hatchet').result, 'crafted');
  assert.equal(state.weapon, 'hatchet');
  assert.equal(world.tryCraft('bow').result, 'crafted');
  assert.equal(state.weapon, 'bow');
  // The Hatchet is still owned: crafting it again just re-equips it, free.
  assert.equal(world.tryCraft('hatchet').result, 'equipped');
  assert.equal(state.weapon, 'hatchet');
  assert.equal(world.tryCraft('hatchet').result, 'already');
});

test('spore shiv: bench-crafted, 40 damage, and the hit poisons for 3s at -3/s', () => {
  const world = createWorld(80);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.equal(world.tryCraft('shiv').result, 'need-resources');
  world.stageGive({ spores: 3, stone: 2 });
  assert.equal(world.tryCraft('shiv').result, 'crafted');
  assert.equal(state.tools.shiv, true);
  assert.equal(state.weapon, 'shiv');

  const wolf = world.spawnWolf('wolf', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(wolf.x, wolf.y).result, 'hit');
  assert.equal(wolf.hp, 20, 'shiv hits for 40');
  assert.equal(wolf.poisonT, 3);
  assert.equal(wolf.poisonDps, 3);
  // Poison ticks down over 3 s: 20 - 9 = 11, and it ignores armour (no cloak here, but the tick is flat).
  stepSeconds(world, 3.2);
  assert.ok(wolf.hp > 10 && wolf.hp < 12, `poison should leave the wolf at ~11 HP, got ${wolf.hp}`);
  assert.ok(wolf.poisonT <= 0, 'the poison should have worn off');
});

// ---- Batch 2 talents: points, buying, effects ----

test('talent points: +1 per goal, +1 per stone read, +1 per boss kill', () => {
  const world = createWorld(81);
  const { state } = world;
  state.nextEventAt = 1e9;
  assert.equal(state.talentPoints, 0);

  // Gather 5 wood for real: the wood5 goal pays +1 point.
  const trees = state.nodes.filter((n) => n.kind === 'tree');
  for (let i = 0; i < 5; i += 1) {
    state.player.x = trees[i].x - 50;
    state.player.y = trees[i].y;
    state.player.gatherT = 0;
    assert.equal(world.tryGatherAt(trees[i].x, trees[i].y).result, 'gathered');
  }
  assert.ok(state.goals.find((g) => g.id === 'wood5').done);
  assert.equal(state.talentPoints, 1, 'one goal done should pay one talent point');

  // Reading a stone pays twice: once for the stone, once for the stone goal.
  const stone = state.stones[0];
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  state.meters.ember = 80;
  assert.equal(world.tryInteract().result, 'read');
  assert.equal(state.talentPoints, 3, 'stone (+1) plus stone goal (+1)');

  // Driving off the Alpha pays twice: once for the boss, once for the goal.
  state.tools.hatchet = true;
  const alpha = world.spawnWolf('alpha', state.player.x + 60, state.player.y, { mode: 'chase' });
  let result = '';
  for (let hit = 0; hit < 10; hit += 1) {
    alpha.x = state.player.x + 60;
    alpha.y = state.player.y;
    state.player.attackT = 0;
    result = world.tryAttackAt(alpha.x, alpha.y).result;
    stepSeconds(world, 0.5);
    if (result === 'killed-alpha') break;
  }
  assert.equal(result, 'killed-alpha');
  assert.equal(state.talentPoints, 5, 'boss (+1) plus alpha goal (+1)');
});

test('talent buying: needs a point, deducts it, cannot be bought twice', () => {
  const world = createWorld(82);
  const { state } = world;
  assert.equal(world.buyTalent('hardy').result, 'need-points');
  assert.equal(world.buyTalent('nope').result, 'unknown');

  state.talentPoints = 1;
  assert.equal(world.buyTalent('hardy').result, 'bought');
  assert.equal(state.talentPoints, 0);
  assert.equal(state.talents.hardy, true);
  assert.equal(state.maxHp, 120, 'Hardy raises max health to 120');
  assert.equal(state.meters.health, 120, 'Hardy heals the new 20 health too');
  assert.equal(world.buyTalent('hardy').result, 'already');
  assert.equal(world.buyTalent('S1').result, 'already', 'S1 is the same talent as hardy');
});

test('talent effects: Sharp Edge +8 on every weapon, Keen Eye +1 gather yield', () => {
  // Sharp Edge: a hatchet hit goes 46 -> 54.
  const world = createWorld(83);
  const { state } = world;
  state.talentPoints = 1;
  assert.equal(world.buyTalent('sharp').result, 'bought');
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  const wolf = world.spawnWolf('wolf', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(wolf.x, wolf.y).result, 'hit');
  assert.equal(wolf.hp, 6, '60 - (46 + 8) = 6');

  // Sharp Edge also lifts the bow: 20 -> 28 a shot.
  state.weapon = 'bow';
  state.tools.bow = true;
  state.player.attackT = 0;
  const moth = world.spawnWolf('moth', state.player.x + 250, state.player.y, { mode: 'chase' });
  assert.equal(world.tryShootAt(moth.x, moth.y).result, 'killed');
  assert.equal(moth.hp, 8 - 28);

  // Keen Eye: a Meadow tree pays 2 wood instead of 1 (no hatchet, no zone bonus).
  const world2 = createWorld(84);
  const s2 = world2.state;
  s2.talentPoints = 1;
  assert.equal(world2.buyTalent('keen').result, 'bought');
  const tree = nearestNodeOf(s2, 'tree');
  assert.equal(world2.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.equal(s2.inventory.wood, 2, '1 base + 1 Keen Eye');
});

// ---- Batch 3 monsters: Mist Wisp + Nightwing ----

test('wisp: drains 2 sanity/s within 150px, never bites, and flees a lit fire', () => {
  const world = createWorld(91);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.day = 2;
  state.meters.sanity = 80;
  state.meters.health = 100;
  const wisp = world.spawnWolf('wisp', state.player.x + 100, state.player.y, { mode: 'chase' });
  assert.equal(wisp.hp, 25);

  stepSeconds(world, 5);
  // Night drain 0.9/s + wisp drain 2/s over 5 s: 80 - 14.5 = 65.5.
  assert.ok(state.meters.sanity > 64 && state.meters.sanity < 67, `wisp drain: ${state.meters.sanity}`);
  assert.equal(state.meters.health, 100, 'a wisp never bites');

  // A lit campfire at the keeper's feet: the wisp retreats and stops draining.
  world.stagePlace('campfire', state.player.x, state.player.y);
  const sanityBefore = state.meters.sanity;
  stepSeconds(world, 2);
  const dFire = Math.hypot(wisp.x - state.player.x, wisp.y - state.player.y);
  assert.ok(dFire > 160, `a wisp by a lit fire should retreat, now ${dFire} px away`);
  assert.ok(sanityBefore - state.meters.sanity < 2.5, `fleeing wisp must not drain, sanity fell ${sanityBefore - state.meters.sanity}`);
});

test('wisp: shrieks -10 health at sanity 0 (once per 8s), drops a wisp-light that feeds the Ember +15', () => {
  const world = createWorld(92);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.day = 2;
  state.meters.sanity = 5;
  state.meters.health = 100;
  world.spawnWolf('wisp', state.player.x + 100, state.player.y, { mode: 'chase' });

  stepSeconds(world, 3);
  // Sanity hits 0 after ~1.7 s, then one shriek: 100 - 10 = 90.
  assert.equal(state.meters.health, 90, 'one shriek should cost exactly 10 health');
  stepSeconds(world, 3);
  assert.equal(state.meters.health, 90, 'the 8 s shriek cooldown must not chain-kill');
  assert.equal(state.meters.sanity, 0);

  // One hatchet hit (46) kills a 25 HP wisp and drops a wisp-light.
  const wisp2 = world.spawnWolf('wisp', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.tools.hatchet = true;
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(wisp2.x, wisp2.y).result, 'killed');
  assert.equal(state.inventory.wisp, 1);
  assert.ok(state.score >= 8, `wisp kill should pay +8, score is ${state.score}`);

  // The wisp-light feeds the Ember +15 when out of wood and glowdust.
  state.meters.ember = 50;
  state.inventory.wood = 0;
  state.inventory.glowdust = 0;
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 65);
  assert.equal(state.inventory.wisp, 0);
  assert.equal(world.feedEmber().result, 'need-wood');
});

test('bat: unhittable while circling, telegraphs 0.6s, swoops for 9, then sits grounded and hittable', () => {
  const world = createWorld(93);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.day = 2;
  state.meters.health = 100;
  state.meters.sanity = 100;
  state.tools.hatchet = true;
  state.tools.bow = true;
  const bat = world.spawnWolf('bat', state.player.x + 200, state.player.y, { mode: 'circle' });
  assert.equal(bat.hp, 35);
  assert.equal(bat.mode, 'circle');

  // Circling overhead: neither melee nor an arrow can touch it.
  state.weapon = 'hatchet';
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(bat.x, bat.y).result, 'too-high');
  assert.equal(bat.hp, 35);
  state.weapon = 'bow';
  state.player.attackT = 0;
  assert.equal(world.tryShootAt(bat.x, bat.y).result, 'too-high');
  assert.equal(bat.hp, 35);

  // The circle timer runs out: a 0.6 s telegraph locks onto the keeper.
  bat.circleT = 0.05;
  stepSeconds(world, 0.2);
  assert.equal(bat.mode, 'telegraph');
  assert.ok(Math.abs(bat.lockX - state.player.x) < 1 && Math.abs(bat.lockY - state.player.y) < 1, 'the telegraph locks onto the keeper');
  stepSeconds(world, 0.7);
  assert.equal(bat.mode, 'swoop', 'after the 0.6 s telegraph the bat swoops');

  // The swoop passes through the keeper for 9, then the bat sits grounded.
  // (Health regens 0.8/s while sane, so the check is a range, not exactly 91.)
  stepSeconds(world, 0.5);
  assert.equal(bat.mode, 'grounded', 'after the swoop the bat is grounded for 1 s');
  assert.ok(state.meters.health > 90 && state.meters.health < 92, `one swoop pass-through should cost 9, health ${state.meters.health}`);

  // Grounded: one hatchet hit (46) kills it and drops a bat wing (+5 score).
  state.weapon = 'hatchet';
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(bat.x, bat.y).result, 'killed');
  assert.equal(state.inventory.wing, 1);
  assert.ok(state.score >= 5, `bat kill should pay +5, score is ${state.score}`);
  assert.equal(state.wolves.includes(bat), false);
});

test('night-2 wave: wisps in Wildwood/Deep Isle, bats only in the Deep Isle, never on night 1', () => {
  // Meadow at dusk, night 2: wolves + Alpha only — no wisps, no bats.
  const meadow = createWorld(94);
  meadow.state.nextEventAt = 1e9;
  meadow.stageSpawnWave(2);
  assert.equal(meadow.state.wolves.filter((w) => w.kind === 'wisp').length, 0);
  assert.equal(meadow.state.wolves.filter((w) => w.kind === 'bat').length, 0);
  assert.equal(meadow.state.wolves.filter((w) => w.kind === 'wolf').length, 4);
  assert.equal(meadow.state.wolves.filter((w) => w.kind === 'alpha').length, 1);

  // Wildwood at dusk, night 2: 2 wisps, no bats.
  const wild = createWorld(95);
  wild.state.nextEventAt = 1e9;
  wild.state.player.x = C + 1000;
  wild.state.player.y = C;
  wild.stageSpawnWave(2);
  assert.equal(wild.state.wolves.filter((w) => w.kind === 'wisp').length, 2);
  assert.equal(wild.state.wolves.filter((w) => w.kind === 'bat').length, 0);

  // Deep Isle at dusk, night 2: 2 wisps + 1 nightwing.
  const deep = createWorld(96);
  deep.state.nextEventAt = 1e9;
  deep.state.player.x = C + 1500;
  deep.state.player.y = C;
  deep.stageSpawnWave(2);
  assert.equal(deep.state.wolves.filter((w) => w.kind === 'wisp').length, 2);
  assert.equal(deep.state.wolves.filter((w) => w.kind === 'bat').length, 1);

  // Night 1 in the Deep Isle: still no wisps or bats — night 1 stays winnable.
  const night1 = createWorld(97);
  night1.state.nextEventAt = 1e9;
  night1.state.player.x = C + 1500;
  night1.state.player.y = C;
  night1.stageSpawnWave(1);
  assert.equal(night1.state.wolves.filter((w) => w.kind === 'wisp').length, 0);
  assert.equal(night1.state.wolves.filter((w) => w.kind === 'bat').length, 0);

  // Fire hesitation: near a lit campfire the first swoop interval is 6-8 s,
  // away from fire it is 4-6 s.
  const withFire = createWorld(98);
  withFire.state.nextEventAt = 1e9;
  withFire.stagePlace('campfire', withFire.state.player.x, withFire.state.player.y);
  const batFire = withFire.spawnWolf('bat', withFire.state.player.x + 200, withFire.state.player.y, { mode: 'circle' });
  assert.ok(batFire.circleT >= 6 && batFire.circleT <= 8, `fire-hesitant interval should be 6-8 s, got ${batFire.circleT}`);
  const noFire = createWorld(99);
  noFire.state.nextEventAt = 1e9;
  const batPlain = noFire.spawnWolf('bat', noFire.state.player.x + 200, noFire.state.player.y, { mode: 'circle' });
  assert.ok(batPlain.circleT >= 4 && batPlain.circleT < 6, `plain interval should be 4-6 s, got ${batPlain.circleT}`);
});

test('night-1 wave: wolves spawn 520-620px out at the screen edge, banner counts wolves only, no Alpha line, strike toast shows', () => {
  const world = createWorld(201);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stagePlace('campfire', state.player.x, state.player.y);
  world.stageSpawnWave(1);
  const wolves = state.wolves.filter((w) => w.kind === 'wolf');
  assert.equal(wolves.length, 2);
  for (const w of wolves) {
    const d = Math.hypot(w.x - state.player.x, w.y - state.player.y);
    assert.ok(d >= 520 && d <= 620, `night-1 wolf should spawn 520-620px out, got ${d}`);
  }
  assert.ok(state.banner && state.banner.text.startsWith('Night 1 — 2 wolves'),
    `night-1 banner should read "Night 1 — 2 wolves", got ${state.banner && state.banner.text}`);
  assert.equal(state.banner.sub, 'Stay by the fire — they fear the light.');
  assert.ok(!/Alpha/.test(state.banner.sub), 'night 1 has no Alpha: the sub-line must not mention it');
  assert.ok(state.toasts.some((t) => t.text === 'Wolves! Click one to strike — or stand by the fire.'),
    'night-1 wave should toast the strike-or-fire choice');

  // Banner count fix: night 2 with a lit campfire brings moths, but the
  // headline counts wave wolves only (4 wolves; the Alpha arrives later,
  // at a random time — staged in here with the wave), moths after it.
  const night2 = createWorld(202);
  night2.state.nextEventAt = 1e9;
  night2.stagePlace('campfire', night2.state.player.x, night2.state.player.y);
  night2.stageSpawnWave(2);
  const moths = night2.state.wolves.filter((w) => w.kind === 'moth').length;
  assert.ok(moths > 0, 'night-2 wave by a fire should bring moths');
  assert.ok(night2.state.banner.text.startsWith('Night 2 — 4 wolves'),
    `banner should count 4 wave wolves, got ${night2.state.banner.text}`);
  assert.equal(night2.state.wolves.filter((w) => w.kind === 'alpha').length, 1,
    'staging a night-2 wave brings its Alpha with it');
  assert.equal(night2.state.wolves.length, 5 + moths, 'total monsters = 4 wolves + Alpha + moths');
  assert.equal(night2.state.banner.sub, 'The fire keeps them back. The Alpha does not care.');
});

// ---- Batch 3 equipment: Mothwing Cloak + Lure Lamp ----

test('mothwing cloak: bench-crafted, replaces the Thorn Cloak, re-crafting re-equips it free', () => {
  const world = createWorld(101);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.equal(world.tryCraft('mothwing').result, 'need-resources');

  // Thorn Cloak first: fibre 6 + stone 2 + pelt 1.
  world.stageGive({ fibre: 6, stone: 2, pelt: 1 });
  assert.equal(world.tryCraft('cloak').result, 'crafted');
  assert.equal(state.tools.cloak, true);
  assert.equal(state.armour, 'cloak');

  // Mothwing Cloak: glowdust 6 + fibre 4 — it replaces the Thorn Cloak.
  world.stageGive({ glowdust: 6, fibre: 4 });
  assert.equal(world.tryCraft('mothwing').result, 'crafted');
  assert.equal(state.tools.mothwing, true);
  assert.equal(state.armour, 'mothwing');
  assert.equal(state.tools.cloak, true, 'the Thorn Cloak stays owned, just unworn');
  assert.equal(state.inventory.glowdust, 0);
  assert.equal(state.inventory.fibre, 0);

  // Re-crafting the owned Thorn Cloak re-equips it free (no resources spent).
  const fibreBefore = state.inventory.fibre;
  assert.equal(world.tryCraft('cloak').result, 'equipped');
  assert.equal(state.armour, 'cloak');
  assert.equal(state.inventory.fibre, fibreBefore);
  assert.equal(world.tryCraft('mothwing').result, 'equipped');
  assert.equal(state.armour, 'mothwing');
  assert.equal(world.tryCraft('mothwing').result, 'already');
});

test('mothwing cloak: sanity drain halved at night, night vision widens the light +10%', () => {
  // Without the cloak: a full night costs 0.9/s; the light is ~240 at Ember 100.
  const plain = createWorld(102);
  const p = plain.state;
  p.nextEventAt = 1e9;
  plain.stageSetTime(120);
  p.meters.sanity = 80;
  p.meters.ember = 100;
  stepSeconds(plain, 0.1);
  assert.ok(p.lightRadius > 239 && p.lightRadius < 241, `plain light radius: ${p.lightRadius}`);
  stepSeconds(plain, 10);
  assert.ok(p.meters.sanity > 70 && p.meters.sanity < 72, `plain night drain: ${p.meters.sanity}`);

  // Wearing the Mothwing Cloak: 0.45/s, and the night light is ~264.
  const cloaked = createWorld(103);
  const c = cloaked.state;
  c.nextEventAt = 1e9;
  cloaked.stageSetTime(120);
  c.tools.mothwing = true;
  c.armour = 'mothwing';
  c.meters.sanity = 80;
  c.meters.ember = 100;
  stepSeconds(cloaked, 0.1);
  assert.ok(c.lightRadius > 263 && c.lightRadius < 265, `night vision should widen the light 240 -> 264, got ${c.lightRadius}`);
  stepSeconds(cloaked, 10);
  assert.ok(c.meters.sanity > 74.5 && c.meters.sanity < 76.5, `cloaked night drain: ${c.meters.sanity}`);
});

test('lure lamp: bench-crafted, widens the light +40%, moths stop diving, wisps are repelled', () => {
  const world = createWorld(104);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ glowdust: 5, wood: 2, stone: 2 });
  assert.equal(world.tryCraft('lamp').result, 'crafted');
  assert.equal(state.tools.lamp, true);
  assert.deepEqual(state.accessories, ['lamp']);
  assert.equal(state.inventory.glowdust, 0);

  // Light pool: 240 at Ember 100 becomes 336, capped at 300.
  state.meters.ember = 100;
  stepSeconds(world, 0.1);
  assert.equal(state.lightRadius, 300);

  // Moths with the lamp: they orbit and never dive to peck.
  world.stageSetTime(120); // night
  world.stagePlace('campfire', state.player.x, state.player.y);
  const moth = world.spawnWolf('moth', state.player.x + 100, state.player.y, { mode: 'chase' });
  moth.diveT = 0;
  state.meters.sanity = 0; // pin sanity so health regen cannot mask a peck
  state.meters.health = 100;
  stepSeconds(world, 2);
  assert.equal(state.meters.health, 100, 'a lamp-held moth must not peck');
  assert.equal(moth.mode, 'chase', 'the moth should keep orbiting, never dive');

  // Wisps with the lamp: one at 180 px (inside the 200 px repel) never
  // reaches its 150 px drain range — sanity falls only by the night drain.
  const lampWorld = createWorld(109);
  const lw = lampWorld.state;
  lw.nextEventAt = 1e9;
  lampWorld.stageSetTime(120);
  lampWorld.state.day = 2;
  lw.tools.lamp = true;
  lw.accessories = ['lamp'];
  lw.meters.sanity = 80;
  const wisp = lampWorld.spawnWolf('wisp', lw.player.x + 180, lw.player.y, { mode: 'chase' });
  stepSeconds(lampWorld, 3);
  const dLamp = Math.hypot(wisp.x - lw.player.x, wisp.y - lw.player.y);
  assert.ok(dLamp > 170, `the lamp should hold a wisp off, now ${dLamp} px away`);
  assert.ok(lw.meters.sanity > 76.5 && lw.meters.sanity < 78.5, `a repelled wisp must not drain, sanity ${lw.meters.sanity}`);
});

// ---- Batch 3 talents: tier 2 (S2/S3/C2/G2) ----

test('talent S2 Warm Blood: needs Hardy first, then hunger drains 25% slower', () => {
  const world = createWorld(105);
  const { state } = world;
  state.nextEventAt = 1e9;
  assert.equal(world.buyTalent('warm').result, 'need-tier1');
  assert.equal(world.buyTalent('S2').result, 'need-tier1');

  // Control: no talent, a day costs 0.7/s of hunger.
  world.stageSetTime(10);
  state.meters.hunger = 100;
  stepSeconds(world, 10);
  assert.ok(state.meters.hunger > 92.5 && state.meters.hunger < 93.5, `plain hunger drain: ${state.meters.hunger}`);

  state.talentPoints = 2;
  assert.equal(world.buyTalent('hardy').result, 'bought');
  assert.equal(world.buyTalent('S2').result, 'bought');
  assert.equal(state.talents.warm, true);
  assert.equal(state.talentPoints, 0);
  state.meters.hunger = 100;
  stepSeconds(world, 10);
  assert.ok(state.meters.hunger > 94.5 && state.meters.hunger < 95, `warm hunger drain: ${state.meters.hunger}`);
});

test('talent S3 Keeper\'s Light: needs Hardy first, then the Ember drains 20% slower', () => {
  const world = createWorld(106);
  const { state } = world;
  state.nextEventAt = 1e9;
  assert.equal(world.buyTalent('keeper').result, 'need-tier1');

  // Control: no talent, a night costs 0.55/s of Ember.
  world.stageSetTime(120);
  state.meters.ember = 80;
  stepSeconds(world, 10);
  assert.ok(state.meters.ember > 74 && state.meters.ember < 75, `plain ember drain: ${state.meters.ember}`);

  state.talentPoints = 2;
  assert.equal(world.buyTalent('hardy').result, 'bought');
  assert.equal(world.buyTalent('S3').result, 'bought');
  assert.equal(state.talents.keeper, true);
  state.meters.ember = 80;
  stepSeconds(world, 10);
  assert.ok(state.meters.ember > 75.3 && state.meters.ember < 75.9, `keeper ember drain: ${state.meters.ember}`);
});

test('talent C2 Swift Hands: needs Sharp Edge first, then melee and bow attacks are 20% faster', () => {
  const world = createWorld(107);
  const { state } = world;
  state.nextEventAt = 1e9;
  assert.equal(world.buyTalent('swift').result, 'need-tier1');

  state.talentPoints = 2;
  assert.equal(world.buyTalent('sharp').result, 'bought');
  assert.equal(world.buyTalent('C2').result, 'bought');
  assert.equal(state.talents.swift, true);

  // Melee: the 0.45 s swing becomes 0.36 s.
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  const wolf = world.spawnWolf('wolf', state.player.x + 60, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(wolf.x, wolf.y).result, 'hit');
  assert.ok(state.player.attackT > 0.35 && state.player.attackT < 0.37, `swift melee cooldown: ${state.player.attackT}`);

  // Bow: the 1.2 s arrow becomes 0.96 s.
  state.tools.bow = true;
  state.weapon = 'bow';
  const spitter = world.spawnWolf('spitter', state.player.x + 250, state.player.y, { mode: 'chase' });
  state.player.attackT = 0;
  assert.equal(world.tryShootAt(spitter.x, spitter.y).result, 'shot');
  assert.ok(state.player.attackT > 0.95 && state.player.attackT < 0.97, `swift bow cooldown: ${state.player.attackT}`);
});

test('talent G2 Efficient Hands: needs Keen Eye first, then crafting costs -1 per material (min 1)', () => {
  const world = createWorld(108);
  const { state } = world;
  state.nextEventAt = 1e9;
  assert.equal(world.buyTalent('efficient').result, 'need-tier1');

  state.talentPoints = 2;
  assert.equal(world.buyTalent('keen').result, 'bought');
  assert.equal(world.buyTalent('G2').result, 'bought');
  assert.equal(state.talents.efficient, true);

  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');

  // Hatchet: 6 wood + 4 stone becomes 5 + 3.
  world.stageGive({ wood: 5, stone: 3 });
  assert.equal(world.tryCraft('hatchet').result, 'crafted');
  assert.equal(state.inventory.wood, 0);
  assert.equal(state.inventory.stone, 0);

  // Thorn Bow: 2 root + 4 fibre + 2 wood becomes 1 + 3 + 1.
  world.stageGive({ root: 1, fibre: 3, wood: 1 });
  assert.equal(world.tryCraft('bow').result, 'crafted');
  assert.equal(state.inventory.root, 0);
  assert.equal(state.inventory.fibre, 0);
  assert.equal(state.inventory.wood, 0);

  // Minimum 1: the cloak's 1 pelt stays 1 (6 fibre + 2 stone become 5 + 1).
  world.stageGive({ fibre: 5, stone: 1, pelt: 1 });
  assert.equal(world.tryCraft('cloak').result, 'crafted');
  assert.equal(state.inventory.pelt, 0);
  assert.equal(state.inventory.fibre, 0);
  assert.equal(state.inventory.stone, 0);
});

// ---- Batch 4: Stoneback Crab + Glimmercap Mimic ----

test('crab: frontal attacks deal half damage, the Hatchet deals full, the back is bare', () => {
  const world = createWorld(201);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10); // day
  // Crab 100 px east of the keeper: it spawns facing the keeper (west),
  // so the keeper stands in front of it.
  const crab = world.spawnWolf('crab', state.player.x + 100, state.player.y, { mode: 'wander' });
  assert.equal(crab.hp, 160);

  // Bare hands from the front: 34 -> 17 through the shell.
  assert.equal(world.tryAttackAt(crab.x, crab.y).result, 'hit');
  assert.equal(crab.hp, 160 - 17);
  // The Hatchet chops through the shell: full 46 from the front.
  state.player.attackT = 0;
  crab.x = state.player.x + 100;
  crab.y = state.player.y;
  crab.facing = Math.PI; // still facing the keeper, west
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  assert.equal(world.tryAttackAt(crab.x, crab.y).result, 'hit');
  assert.equal(crab.hp, 160 - 17 - 46);
  // Bare hands from behind: full 34, the back is bare.
  state.player.attackT = 0;
  state.tools.hatchet = false;
  state.weapon = 'none';
  state.player.x = crab.x + 100; // east of the crab: behind it
  state.player.y = crab.y;
  assert.equal(world.tryAttackAt(crab.x, crab.y).result, 'hit');
  assert.equal(crab.hp, 160 - 17 - 46 - 34);
});

test('crab: at 30% HP it shells for 3s (+10 HP), front-proof, back still hurts, drops shell + crabmeat', () => {
  const world = createWorld(202);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  const crab = world.spawnWolf('crab', state.player.x + 100, state.player.y, { mode: 'wander' });
  crab.hp = 50; // just above 30% of 160 (48)
  assert.equal(world.tryAttackAt(crab.x, crab.y).result, 'hit');
  assert.equal(crab.mode, 'shell', 'dropping to 30% should retract it into its shell');
  assert.equal(crab.hp, 4 + 10, 'the shell regains 10 HP');
  assert.ok(crab.shellT > 2.9 && crab.shellT <= 3, `shell lasts 3 s, now ${crab.shellT}`);

  // Front attack while shelled: the shell turns it away entirely.
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(crab.x, crab.y).result, 'hit');
  assert.equal(crab.hp, 14, 'a shelled front is invulnerable');
  // Back attack while shelled: full damage, and it dies.
  state.player.attackT = 0;
  state.player.x = crab.x + 100; // behind it
  state.player.y = crab.y;
  assert.equal(world.tryAttackAt(crab.x, crab.y).result, 'killed');
  assert.equal(state.inventory.shell, 2, 'a crab drops 2 shell plates');
  assert.equal(state.inventory.crabmeat, 1, 'a crab drops 1 crab meat');
  assert.equal(state.score, 20);

  // The shell timer: a second crab shells, then comes back out after 3 s.
  const crab2 = world.spawnWolf('crab', state.player.x + 100, state.player.y, { mode: 'wander' });
  crab2.hp = 50;
  state.player.attackT = 0;
  assert.equal(world.tryAttackAt(crab2.x, crab2.y).result, 'hit');
  assert.equal(crab2.mode, 'shell');
  stepSeconds(world, 1);
  assert.equal(crab2.mode, 'shell', 'still shelled after 1 s');
  assert.ok(crab2.shellT > 1.9 && crab2.shellT < 2.1, `shell timer should read ~2 s, now ${crab2.shellT}`);
  stepSeconds(world, 2.1);
  assert.equal(crab2.mode, 'wander', 'the shell opens again after 3 s');
});

test('crab: strafes sideways toward the keeper and claws for 11 inside 90px', () => {
  const world = createWorld(203);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  const crab = world.spawnWolf('crab', state.player.x + 250, state.player.y, { mode: 'wander' });
  // A straight-line approach would keep y at the centre; a sidestep does not.
  stepSeconds(world, 1);
  const dy = Math.abs(crab.y - C);
  const dp = Math.hypot(crab.x - state.player.x, crab.y - state.player.y);
  assert.ok(dy > 40, `the crab should sidestep, y moved only ${dy}`);
  assert.ok(dp < 240, `the crab should still close in, now ${dp} px away`);
  // Claw: 11 inside 90 px. At night sanity stays pinned at 0, so health
  // regen cannot mask the claw.
  world.stageSetTime(120); // night
  state.meters.sanity = 0;
  state.meters.health = 100;
  crab.x = state.player.x + 60;
  crab.y = state.player.y;
  crab.biteT = 0;
  stepSeconds(world, 0.5);
  assert.equal(state.meters.health, 89, 'a claw inside 90 px should land for 11');
});

test('mimic: disguised as a glowshroom, reveals within 80px, and drops 3 shrooms + 1 fang', () => {
  const world = createWorld(204);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  const mimic = world.spawnWolf('mimic', state.player.x + 300, state.player.y, { mode: 'disguise' });
  assert.equal(mimic.mode, 'disguise');
  stepSeconds(world, 1);
  assert.equal(mimic.mode, 'disguise', '300 px away it stays a mushroom');
  assert.equal(state.mimicSpots.length, 0);
  // Walk within 80 px: the jaws open, and the spot becomes a real mushroom.
  state.player.x = mimic.x - 70;
  state.player.y = mimic.y;
  stepSeconds(world, 0.2);
  assert.equal(mimic.mode, 'reveal', 'inside 80 px it should reveal itself');
  assert.equal(state.mimicSpots.length, 1, 'the revealed spot becomes a real mushroom');
  stepSeconds(world, 0.6);
  assert.equal(mimic.mode, 'chase', 'after the 0.5 s transformation it pounces');
  // Kill it: the Hatchet (46) ends a 45 HP mimic in one swing.
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  assert.equal(world.tryAttackAt(mimic.x, mimic.y).result, 'killed');
  assert.equal(state.inventory.shroom, 3, 'a mimic drops 3 glowshrooms');
  assert.equal(state.inventory.fang, 1, 'a mimic drops 1 mimic fang');
  assert.equal(state.score, 20);
  // The shroom's use path: it feeds the Ember +8 (Q, when out of wood).
  state.meters.ember = 50;
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 58);
  assert.equal(state.inventory.shroom, 2);
});

test("mimic: the Hunter's Charm spots it ('!') at 200px, and the Deep Isle holds at most 2", () => {
  const world = createWorld(205);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  world.tryBuild('bench');
  world.stageGive({ fang: 1, fibre: 2 });
  assert.equal(world.tryCraft('charm').result, 'crafted');
  assert.deepEqual(state.accessories, ['charm']);
  // A disguised mimic 150 px away is spotted but stays disguised.
  const mimic = world.spawnWolf('mimic', state.player.x + 150, state.player.y, { mode: 'disguise' });
  stepSeconds(world, 0.2);
  assert.equal(mimic.spotted, true, 'the charm should break the disguise at 200 px');
  assert.equal(mimic.mode, 'disguise', 'spotted is not revealed — it still sits there');
  // Cap: the day-3 director spawns at most 2 mimics in the Deep Isle.
  state.day = 3;
  world.stageSetTime(40);
  state.elapsed = 400;
  state.nextMimicAt = 400;
  state.nextCrabAt = 1e9; // keep crabs out of this count
  stepSeconds(world, 60);
  const mimics = state.wolves.filter((w) => w.kind === 'mimic');
  assert.ok(mimics.length <= 2, `at most 2 mimics, got ${mimics.length}`);
  assert.ok(mimics.length >= 1, 'the day-3 director should have spawned a mimic');
});

// ---- Batch 4 equipment: Stoneback Plate + Hunter's Charm + Boarhide Boots ----

test('stoneback plate: bench-crafted, replaces the Thorn Cloak, re-crafting re-equips it free', () => {
  const world = createWorld(206);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ fibre: 6, stone: 2, pelt: 1 });
  assert.equal(world.tryCraft('cloak').result, 'crafted');
  assert.equal(state.armour, 'cloak');
  world.stageGive({ shell: 3, fibre: 2 });
  assert.equal(world.tryCraft('plate').result, 'crafted');
  assert.equal(state.tools.plate, true);
  assert.equal(state.armour, 'plate');
  assert.equal(state.inventory.shell, 0);
  const fibreBefore = state.inventory.fibre;
  assert.equal(world.tryCraft('cloak').result, 'equipped');
  assert.equal(state.armour, 'cloak');
  assert.equal(world.tryCraft('plate').result, 'equipped');
  assert.equal(state.armour, 'plate');
  assert.equal(world.tryCraft('plate').result, 'already');
  assert.equal(state.inventory.fibre, fibreBefore);
});

test('stoneback plate: hits land 2 lighter and walking is 10 slower', () => {
  const world = createWorld(207);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.tools.plate = true;
  state.armour = 'plate';
  // Walk speed: 230 - 10 = 220.
  const x0 = state.player.x;
  stepSeconds(world, 1, { x: 1, y: 0, sprint: false });
  assert.ok(Math.abs(state.player.x - x0 - 220) < 2, `plate walk speed should be 220/s, moved ${state.player.x - x0}`);
  // Claw: 11 -> 9 through the plate. At night sanity stays pinned at 0,
  // so health regen cannot mask the claw.
  world.stageSetTime(120); // night
  state.meters.sanity = 0;
  state.meters.health = 100;
  const crab = world.spawnWolf('crab', state.player.x + 60, state.player.y, { mode: 'wander' });
  crab.biteT = 0;
  stepSeconds(world, 0.5);
  assert.equal(state.meters.health, 91, 'an 11 claw should land as 9 through the plate');
});

test("hunter's charm: bench-crafted, and a third accessory puts the oldest away (two fit)", () => {
  const world = createWorld(208);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ glowdust: 5, wood: 2, stone: 2 });
  assert.equal(world.tryCraft('lamp').result, 'crafted');
  assert.deepEqual(state.accessories, ['lamp']);
  world.stageGive({ fang: 1, fibre: 2 });
  assert.equal(world.tryCraft('charm').result, 'crafted');
  assert.deepEqual(state.accessories, ['lamp', 'charm']);
  assert.equal(world.tryCraft('charm').result, 'already');
  // A third accessory — the boots — seats itself and puts the lamp away.
  world.stageGive({ meat: 2, fibre: 3 });
  assert.equal(world.tryCraft('boots').result, 'crafted');
  assert.deepEqual(state.accessories, ['charm', 'boots']);
  assert.equal(state.tools.lamp, true, 'the lamp stays owned, just unworn');
  assert.ok(state.toasts.some((t) => /put away/.test(t.text)), 'seating a third accessory should say so');
  // Re-seating the owned lamp is free and puts the charm away.
  assert.equal(world.tryCraft('lamp').result, 'equipped');
  assert.deepEqual(state.accessories, ['boots', 'lamp']);
});

test('boarhide boots: bench-crafted, +25 walk speed, boar windup stretches 0.3s', () => {
  const world = createWorld(209);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ meat: 2, fibre: 3 });
  assert.equal(world.tryCraft('boots').result, 'crafted');
  assert.deepEqual(state.accessories, ['boots']);
  // Walk speed: 230 + 25 = 255. Measured on open ground at the island
  // centre: the bench built ahead of the keeper is solid now, and it
  // stands on the walk-east path out of the spawn point.
  state.player.x = C;
  state.player.y = C;
  const x0 = state.player.x;
  stepSeconds(world, 1, { x: 1, y: 0, sprint: false });
  assert.ok(Math.abs(state.player.x - x0 - 255) < 2, `boots walk speed should be 255/s, moved ${state.player.x - x0}`);
  // Boar windup: 0.8 s becomes 1.1 s with the boots on.
  const boar = world.spawnWolf('boar', state.player.x - 200, state.player.y, { mode: 'wander' });
  stepSeconds(world, 0.2);
  assert.equal(boar.mode, 'windup');
  assert.ok(boar.windupT > 0.85 && boar.windupT <= 1.1, `windup should start at 1.1 s, now ${boar.windupT}`);
});

// ---- Batch 4 talents: tier 3 (C3/G3) ----

test('talent C3 Beast Slayer: needs Sharp Edge first, then +25% damage vs wolves, boars and crabs', () => {
  const world = createWorld(210);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.talentPoints = 2;
  assert.equal(world.buyTalent('slayer').result, 'need-tier1');
  assert.equal(world.buyTalent('sharp').result, 'bought');
  assert.equal(world.buyTalent('slayer').result, 'bought');
  assert.equal(state.talentPoints, 0);
  // Wolf: 34 + 8 = 42, x1.25 = 52.5 -> 53.
  const wolf = world.spawnWolf('wolf', state.player.x + 100, state.player.y, { mode: 'wander' });
  assert.equal(world.tryAttackAt(wolf.x, wolf.y).result, 'hit');
  assert.equal(wolf.hp, 60 - 53);
  // A lurker is no beast: the same swing lands the plain 42.
  state.player.attackT = 0;
  const lurker = world.spawnWolf('lurker', state.player.x + 100, state.player.y, { mode: 'burrowed' });
  assert.equal(world.tryAttackAt(lurker.x, lurker.y).result, 'hit');
  assert.equal(lurker.hp, 50 - 42);
});

test('talent G3 Herbalist: needs Keen Eye first, then cooked meals pay +20%', () => {
  const world = createWorld(211);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.talentPoints = 2;
  assert.equal(world.buyTalent('herbalist').result, 'need-tier1');
  assert.equal(world.buyTalent('keen').result, 'bought');
  assert.equal(world.buyTalent('herbalist').result, 'bought');
  world.stagePlace('campfire', state.player.x + 100, state.player.y);
  state.inventory.berries = 2;
  state.meters.hunger = 0;
  state.meters.health = 50;
  state.meters.sanity = 50;
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.meters.hunger, 96, '80 hunger x1.2');
  assert.equal(state.meters.health, 64, '12 health x1.2 -> 14');
  assert.equal(state.meters.sanity, 64, '12 sanity x1.2 -> 14');
  // Crab meat too: 100 hunger x1.2 clamps at 100, 8 health x1.2 -> 10.
  state.inventory.crabmeat = 1;
  state.meters.hunger = 0;
  state.meters.health = 50;
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.meters.hunger, 100, 'crab meat 100 x1.2 clamps at 100');
  assert.equal(state.meters.health, 60, '8 health x1.2 -> 10');
});

// ---- Batch 5: Hollow Warden boss ----

test('hollow warden: arrives at a random Deep Isle point during night 3, wakes within 300px, never before night 3 or during the final wave', () => {
  const world = createWorld(220);
  const { state } = world;
  state.nextEventAt = 1e9;
  // Night 2: no Warden, however long the night runs.
  state.day = 2;
  world.stageSetTime(120); // night
  stepSeconds(world, 5);
  assert.equal(state.wolves.filter((w) => w.kind === 'warden').length, 0, 'no Warden on night 2');
  // Night 3: it arrives at a random point in the Deep Isle ring, dormant,
  // some time into the night — never at a fixed point, never at a fixed
  // time. Start from dusk so the whole night is available. (If the
  // night's Alpha arrives late, the Warden keeps its 30 s distance and
  // may slip to night 4 instead — either night counts.)
  state.day = 3;
  world.stageSetTime(94); // dusk
  stepSeconds(world, 2); // into the night
  let warden = null;
  for (let i = 0; i < 30 && !warden; i += 1) {
    state.meters.health = 100;
    state.meters.sanity = 100;
    state.player.invulnT = 1e9; // wait out the random arrival unkillable
    stepSeconds(world, 5);
    warden = state.wolves.find((w) => w.kind === 'warden');
  }
  assert.ok(warden, 'the Warden should arrive during night 3 or 4');
  assert.ok(state.day <= 4, `Warden should arrive by night 4, got day ${state.day}`);
  assert.equal(warden.mode, 'dormant');
  assert.equal(warden.hp, 1200);
  assert.equal(warden.maxHp, 1200);
  const dCentre = Math.hypot(warden.x - C, warden.y - C);
  assert.ok(dCentre >= 1300 && dCentre <= 1600,
    `Warden should arrive in the Deep Isle ring, got ${dCentre}`);
  const dKeeper = Math.hypot(warden.x - state.player.x, warden.y - state.player.y);
  assert.ok(dKeeper >= 300, `Warden should arrive away from the keeper, got ${dKeeper}`);
  // Far away it stays asleep.
  stepSeconds(world, 2);
  assert.equal(warden.mode, 'dormant');
  assert.equal(state.wardenActive, false);
  // Walk within 300 px and the fight starts. The Warden only wakes at
  // night, and a 5 s step can carry the tail of the night into dawn —
  // step back into the night first if that happened.
  if (state.phase !== 'night') world.stageSetTime(120);
  state.player.x = warden.x - 280;
  state.player.y = warden.y;
  stepSeconds(world, 0.2);
  assert.equal(warden.mode, 'chase');
  assert.equal(state.wardenActive, true);
  assert.ok(state.banner && /Warden wakes/.test(state.banner.text), 'waking shows a boss banner');

  // A fresh world with the signal fire built: no Warden during the final wave.
  const world2 = createWorld(221);
  const s2 = world2.state;
  s2.nextEventAt = 1e9;
  s2.day = 3;
  s2.signalBuilt = true;
  s2.finalWave = true;
  s2.rescuePending = true;
  world2.stageSetTime(120);
  stepSeconds(world2, 5);
  assert.equal(s2.wolves.filter((w) => w.kind === 'warden').length, 0, 'no Warden during the final wave');
});

test('hollow warden: summons 2 wisps at 75/50/25% HP capped at 4 alive, enrages below 30%, sweeps and fires a fire-line', () => {
  const world = createWorld(222);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.meters.sanity = 0; // no health regen to mask the damage numbers
  state.meters.health = 100;
  const warden = world.spawnWolf('warden', state.player.x + 200, state.player.y, { mode: 'chase' });
  // 75% HP: 2 wisps answer the call.
  warden.hp = 900;
  stepSeconds(world, 0.2);
  let wisps = state.wolves.filter((w) => w.kind === 'wisp' && w.summoned);
  assert.equal(wisps.length, 2, '75% HP summons 2 wisps');
  assert.equal(warden.summonStage, 1);
  // 50% HP: 2 more — the cap is 4 summoned wisps alive.
  warden.hp = 600;
  stepSeconds(world, 0.2);
  wisps = state.wolves.filter((w) => w.kind === 'wisp' && w.summoned);
  assert.equal(wisps.length, 4, '50% HP summons 2 more, up to the cap of 4');
  // 25% HP: the cap holds, no fifth wisp.
  warden.hp = 300;
  stepSeconds(world, 0.2);
  wisps = state.wolves.filter((w) => w.kind === 'wisp' && w.summoned);
  assert.equal(wisps.length, 4, '25% HP summons nothing past the cap of 4');
  // Below 30% HP it enrages.
  assert.equal(warden.enraged, true, 'below 30% HP the Warden enrages');
  // Clear the summoned wisps so their shrieks cannot mask the sweep/fire-line damage.
  state.wolves = state.wolves.filter((w) => w.kind !== 'wisp');
  state.meters.health = 100; // a wisp may already have shrieked for -10 above
  // Sweep: the keeper stands inside the arc, the 0.8 s telegraph fires, then 15 lands.
  state.player.x = warden.x + 100;
  state.player.y = warden.y;
  warden.mode = 'chase';
  warden.sweepT = 0;
  warden.sweepTelegraph = 0;
  stepSeconds(world, 0.05);
  assert.equal(warden.mode, 'sweep', 'inside 130 px the Warden winds up a sweep');
  assert.ok(warden.sweepTelegraph > 0.7 && warden.sweepTelegraph <= 0.8, `sweep telegraph should be ~0.8 s, now ${warden.sweepTelegraph}`);
  stepSeconds(world, 1);
  assert.equal(state.meters.health, 85, 'the 180° sweep lands 15 on a keeper in front of it');
  // Fire-line: the keeper stands on the locked line, the 0.8 s telegraph
  // fires, then 10 lands.
  warden.firelineT = 0;
  stepSeconds(world, 0.2);
  assert.equal(warden.mode, 'fireline', 'every 10 s the Warden lines up a fissure');
  stepSeconds(world, 1);
  assert.equal(state.meters.health, 75, 'standing on the fire-line burns for 10');
});

test('hollow warden: a keeper who steps off the fire-line dodges it, and fleeing past 700px sends it home to sleep', () => {
  const world = createWorld(223);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.meters.sanity = 0;
  state.meters.health = 100;
  const warden = world.spawnWolf('warden', state.player.x + 200, state.player.y, { mode: 'chase' });
  // The test warden's home sits 300 px away: the walk home takes ~2 s,
  // long enough to observe 'return', short enough for the 12 s wait.
  warden.homeX = warden.x + 300;
  warden.homeY = warden.y;
  warden.firelineT = 0;
  stepSeconds(world, 0.2);
  assert.equal(warden.mode, 'fireline');
  // Step 200 px sideways, off the locked line, before it fires.
  state.player.y += 200;
  stepSeconds(world, 1);
  assert.equal(state.meters.health, 100, 'off the line, the fissure misses entirely');
  // Flee past the 700 px leash and the Warden walks home and sleeps again.
  state.player.x = warden.x + 800;
  state.player.y = warden.y;
  stepSeconds(world, 0.5);
  assert.equal(warden.mode, 'return', 'past the leash the Warden heads home');
  stepSeconds(world, 12);
  assert.equal(warden.mode, 'dormant', 'home again, the Warden sleeps');
  assert.equal(state.wardenActive, false);
});

test("hollow warden: the sweep lands on a keeper standing on the Warden's own tile (playtest round 1)", () => {
  const world = createWorld(226);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.meters.sanity = 0; // no health regen to mask the damage numbers
  state.meters.health = 100;
  // The Warden chases onto the keeper's tile (no standoff), so the sweep
  // used to whiff forever at point-blank: its arc check skipped d ~ 0.
  const warden = world.spawnWolf('warden', state.player.x, state.player.y, { mode: 'chase' });
  warden.sweepT = 0;
  warden.sweepTelegraph = 0;
  stepSeconds(world, 0.05);
  assert.equal(warden.mode, 'sweep', 'on top of the keeper the Warden still winds up a sweep');
  stepSeconds(world, 1);
  assert.equal(state.meters.health, 85, 'the sweep lands 15 even at distance 0');
});

test('hollow warden: 1200 HP — a Hatchet fight lasts past the first 10 s fire-line and stays winnable (playtest round 1)', () => {
  const world = createWorld(227);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.meters.sanity = 0; // no health regen to mask the damage numbers
  state.meters.health = 100;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ wood: 6, stone: 4 });
  assert.equal(world.tryCraft('hatchet').result, 'crafted');
  const warden = world.spawnWolf('warden', state.player.x + 100, state.player.y, { mode: 'chase' });
  // Dodge-bot: attack in range, step back while a sweep is telegraphed;
  // summoned wisps are cleared so only the Warden's own attacks count.
  let killT = null;
  let sawFireline = false;
  for (let i = 0; i < 60 * 30; i += 1) {
    const wd = state.wolves.find((w) => w.kind === 'warden');
    if (!wd) { killT = i / 60; break; }
    if (wd.mode === 'fireline') sawFireline = true;
    state.wolves = state.wolves.filter((w) => w.kind === 'warden');
    const d = Math.hypot(state.player.x - wd.x, state.player.y - wd.y);
    let mx = 0;
    let my = 0;
    if (wd.sweepTelegraph > 0 && d < 160) {
      const dd = Math.hypot(state.player.x - wd.x, state.player.y - wd.y) || 1;
      mx = (state.player.x - wd.x) / dd;
      my = (state.player.y - wd.y) / dd;
    } else if (d > 120) {
      const dd = Math.hypot(wd.x - state.player.x, wd.y - state.player.y) || 1;
      mx = (wd.x - state.player.x) / dd;
      my = (wd.y - state.player.y) / dd;
    }
    world.step(1 / 60, { x: mx, y: my, sprint: false }, false);
    if (d <= 140) world.clickAt(wd.x, wd.y);
    if (state.outcome) break;
  }
  assert.ok(killT !== null, 'the Warden dies to the Hatchet');
  assert.ok(killT > 10, `the fight lasts past the first fire-line (killed at ${killT}s)`);
  assert.ok(killT < 30, `the fight stays winnable (killed at ${killT}s)`);
  assert.ok(sawFireline, 'the 10 s fire-line fires at least once during the fight');
  assert.equal(state.outcome, null, 'the dodging keeper survives the fight');
  assert.ok(state.meters.health > 0, `the keeper comes out alive (hp ${state.meters.health})`);
});

test('hollow warden: drops 1 Heart + 3 wisp-lights + 50 score + 1 talent point', () => {
  const world = createWorld(224);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  const warden = world.spawnWolf('warden', state.player.x + 100, state.player.y, { mode: 'chase' });
  warden.hp = 1;
  const scoreBefore = state.score;
  const pointsBefore = state.talentPoints;
  assert.equal(world.tryAttackAt(warden.x, warden.y).result, 'killed');
  assert.equal(state.inventory.heart, 1, 'a Warden\'s Heart drops');
  assert.equal(state.inventory.wisp, 3, '3 wisp-lights drop');
  assert.equal(state.score, scoreBefore + 50, '+50 score');
  assert.equal(state.talentPoints, pointsBefore + 1, 'a boss kill pays a talent point');
  assert.equal(state.wardenDefeated, true);
  assert.equal(state.wardenActive, false);
});

// ---- Batch 5: Warden's Blade ----

test("warden's blade: bench-crafted from a Heart, 60 attack with 50% splash, +50% vs bosses", () => {
  const world = createWorld(225);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ heart: 1, stone: 6 });
  assert.equal(world.tryCraft('blade').result, 'crafted');
  assert.equal(state.tools.blade, true);
  assert.equal(state.weapon, 'blade');
  assert.equal(state.inventory.heart, 0, 'the Heart is spent');
  // A boar (90 HP) takes 60; a wolf 40 px away takes the 30 splash.
  const boar = world.spawnWolf('boar', state.player.x + 100, state.player.y, { mode: 'wander' });
  const wolf = world.spawnWolf('wolf', state.player.x + 140, state.player.y, { mode: 'wander' });
  assert.equal(world.tryAttackAt(boar.x, boar.y).result, 'hit');
  assert.equal(boar.hp, 30, 'the Blade hits for 60');
  assert.equal(wolf.hp, 30, 'the splash hits a monster 40 px away for 30');
  // Against the Alpha: 60 x 1.5 = 90.
  state.player.attackT = 0;
  const alpha = world.spawnWolf('alpha', state.player.x + 100, state.player.y, { mode: 'chase' });
  assert.equal(world.tryAttackAt(alpha.x, alpha.y).result, 'hit');
  assert.equal(alpha.hp, 420 - 90, 'the Blade hits a boss for 60 x 1.5 = 90');
  // Re-crafting an owned Blade re-equips it free.
  state.weapon = 'hatchet';
  assert.equal(world.tryCraft('blade').result, 'equipped');
  assert.equal(state.weapon, 'blade');
});

// ---- Batch 5: Warden's Plate ----

test("warden's plate: bench-crafted from a Heart, +25 max HP, hits land 4 lighter, and the wisp shriek cannot hurt its wearer", () => {
  const world = createWorld(226);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ heart: 1, shell: 2 });
  assert.equal(world.tryCraft('wardplate').result, 'crafted');
  assert.equal(state.tools.wardplate, true);
  assert.equal(state.armour, 'wardplate');
  assert.equal(state.maxHp, 125, 'max HP +25 while the plate is worn');
  assert.equal(state.meters.health, 125, 'health rises with the new cap');
  // Claw: 11 -> 7 through the plate. At night sanity stays pinned at 0,
  // so health regen cannot mask the claw.
  world.stageSetTime(120); // night
  state.meters.sanity = 0;
  state.meters.health = 100;
  const crab = world.spawnWolf('crab', state.player.x + 60, state.player.y, { mode: 'wander' });
  crab.biteT = 0;
  stepSeconds(world, 0.5);
  assert.equal(state.meters.health, 93, 'an 11 claw should land as 7 through the plate');
  // The crab has bitten once; send it away so its next claw cannot mask
  // the shriek check below.
  state.wolves = state.wolves.filter((w) => w.kind !== 'crab');
  state.meters.health = 100;
  // The wisp shriek at sanity 0: no damage while the plate is worn.
  const wisp = world.spawnWolf('wisp', state.player.x + 50, state.player.y, { mode: 'chase' });
  wisp.shriekT = 0;
  stepSeconds(world, 1);
  assert.equal(state.meters.health, 100, 'the shriek deals no damage through the plate');
  assert.ok(state.toasts.some((t) => /turns it aside/.test(t.text)), 'the shriek should say the plate turned it aside');
  // Swapping to the Stoneback Plate gives the +25 back; re-wearing the
  // Warden's Plate (free) grants it again.
  state.tools.plate = true;
  assert.equal(world.tryCraft('plate').result, 'equipped');
  assert.equal(state.armour, 'plate');
  assert.equal(state.maxHp, 100, 'taking the plate off returns the +25');
  assert.equal(world.tryCraft('wardplate').result, 'equipped');
  assert.equal(state.armour, 'wardplate');
  assert.equal(state.maxHp, 125, 're-wearing the plate grants the +25 again');
});

// ---- Batch 5: Memory Compass ----

test('memory compass: appears at the spawn point after all 5 stones are read, seats in an accessory slot, and no longer adds sanity to a stone read', () => {
  const world = createWorld(227);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.meters.ember = 100;
  // Two accessories already worn: the compass will put the oldest away.
  state.tools.lamp = true;
  state.tools.charm = true;
  state.accessories = ['lamp', 'charm'];
  for (const stone of state.stones) {
    state.player.x = stone.x;
    state.player.y = stone.y;
    assert.equal(world.tryInteract().result, 'read');
    state.stonePanel = null;
  }
  assert.equal(state.stonesRead, 5);
  assert.ok(state.compassSpot, 'the compass appears once all 5 stones are read');
  assert.equal(state.compassSpot.taken, false);
  // Walk over it at the spawn point.
  state.player.x = state.compassSpot.x;
  state.player.y = state.compassSpot.y;
  stepSeconds(world, 0.2);
  assert.equal(state.compassSpot.taken, true);
  assert.equal(state.tools.compass, true);
  assert.deepEqual(state.accessories, ['charm', 'compass'], 'the oldest accessory (lamp) is put away');
  // A fresh stone read with the compass worn restores only the base
  // +15 sanity now: the Compass is a wayfinder (the gold arrow in
  // render.js), not a stat stick.
  const stone = state.stones[0];
  stone.read = false;
  state.meters.sanity = 50;
  state.player.x = stone.x;
  state.player.y = stone.y;
  assert.equal(world.tryInteract().result, 'read');
  assert.equal(state.meters.sanity, 65, '15 base only, no compass bonus');
});

// ---- Batch 5 talents: tier-4 capstones (2 points, 3 in-branch) ----

test('talent S4 Second Wind: needs 3 survival talents and 2 points, then Last Stand triggers twice per run', () => {
  const world = createWorld(228);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night
  state.meters.sanity = 0; // no health regen to mask the bites
  state.talentPoints = 2;
  assert.equal(world.buyTalent('secondwind').result, 'need-branch', 'no survival talents yet');
  state.talentPoints = 4;
  assert.equal(world.buyTalent('hardy').result, 'bought');
  assert.equal(world.buyTalent('warm').result, 'bought');
  assert.equal(world.buyTalent('keeper').result, 'bought');
  assert.equal(world.buyTalent('secondwind').result, 'need-points', '3 in-branch, but only 1 point left for a 2-point talent');
  state.talentPoints = 2;
  assert.equal(world.buyTalent('secondwind').result, 'bought');
  assert.equal(state.talentPoints, 0);
  // A hunting wolf bites the keeper down, twice: Last Stand fires twice.
  const wolf = world.spawnWolf('wolf', state.player.x + 50, state.player.y, { mode: 'chase', wave: true });
  const waitFor = (pred, label) => {
    for (let i = 0; i < 600; i += 1) {
      world.step(STEP, IDLE, false);
      if (pred()) return;
    }
    assert.ok(false, label);
  };
  state.meters.health = 5;
  waitFor(() => state.meters.health === 20 && state.lastStandUses === 1, 'first Last Stand should fire');
  state.meters.health = 5;
  waitFor(() => state.meters.health === 20 && state.lastStandUses === 2, 'second Last Stand should fire');
  // A third lethal bite ends the run — Second Wind is spent.
  state.meters.health = 5;
  waitFor(() => state.outcome === 'lost', 'a third lethal bite should end the run');
  assert.equal(state.outcomeReason, 'slain');
});

test("talent C4 Warden's Bane: needs 3 combat talents and 2 points, then +100% damage vs bosses (x2.5 with the Blade)", () => {
  const world = createWorld(229);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(10);
  state.talentPoints = 1;
  assert.equal(world.buyTalent('bane').result, 'need-branch', 'no combat talents yet');
  state.talentPoints = 5;
  assert.equal(world.buyTalent('sharp').result, 'bought');
  assert.equal(world.buyTalent('swift').result, 'bought');
  assert.equal(world.buyTalent('slayer').result, 'bought');
  assert.equal(world.buyTalent('bane').result, 'bought');
  assert.equal(state.talentPoints, 0);
  // Blade + Sharp Edge + Beast Slayer + Bane vs the Alpha:
  // 60 + 8 = 68, x1.25 (slayer) = 85, x2.5 (blade +50%, bane +100%) = 213.
  state.tools.blade = true;
  state.weapon = 'blade';
  const alpha = world.spawnWolf('alpha', state.player.x + 100, state.player.y, { mode: 'chase' });
  assert.equal(world.tryAttackAt(alpha.x, alpha.y).result, 'hit');
  assert.equal(alpha.hp, 420 - 213, 'blade + bane should hit the Alpha for 213');
});

test('talent G4 Master Keeper: needs 3 gather talents and 2 points, then each memory stone pays 2 talent points', () => {
  const world = createWorld(230);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.meters.ember = 100;
  state.talentPoints = 2;
  assert.equal(world.buyTalent('masterkeeper').result, 'need-branch', 'no gather talents yet');
  state.talentPoints = 5;
  assert.equal(world.buyTalent('keen').result, 'bought');
  assert.equal(world.buyTalent('efficient').result, 'bought');
  assert.equal(world.buyTalent('herbalist').result, 'bought');
  assert.equal(world.buyTalent('masterkeeper').result, 'bought');
  assert.equal(state.talentPoints, 0);
  const stone = state.stones[0];
  state.player.x = stone.x;
  state.player.y = stone.y;
  assert.equal(world.tryInteract().result, 'read');
  // 1 per stone + 1 from Master Keeper + 1 for completing the 'stone' goal.
  assert.equal(state.talentPoints, 3, 'one stone pays 2 points with Master Keeper (+1 goal)');
  assert.equal(state.stonesRead, 1);
});

test('Batch 6: HUD panel defaults are all closed, toggleUi flips goals/inventory/largeMap and reset restores them', () => {
  const world = createWorld(301);
  const { state } = world;
  assert.equal(state.ui.showGoals, false, 'goals panel starts closed');
  assert.equal(state.ui.showInventory, false, 'inventory panel starts closed');
  assert.equal(state.ui.largeMap, false, 'large map starts closed');
  assert.equal(state.ui.minimap, true, 'small circular minimap stays always-on');
  assert.equal(world.toggleUi('goals'), true, 'L opens the goals list');
  assert.equal(state.ui.showGoals, true);
  assert.equal(world.toggleUi('goals'), false, 'L closes it again');
  assert.equal(world.toggleUi('inventory'), true, 'I opens the inventory panel');
  assert.equal(world.toggleUi('largeMap'), true, 'M opens the large map');
  assert.equal(world.toggleUi('largeMap'), false, 'M closes the large map');
  assert.equal(world.toggleUi('nope'), false, 'an unknown panel toggles nothing');
  assert.equal(state.ui.showInventory, true, 'toggling the map leaves inventory alone');
  world.reset();
  assert.equal(world.state.ui.showGoals, false, 'reset closes the goals panel');
  assert.equal(world.state.ui.showInventory, false, 'reset closes the inventory panel');
  assert.equal(world.state.ui.largeMap, false, 'reset closes the large map');
});

test('Batch 6: nextUndoneGoal is the first undone goal, advances as goals complete, and is empty when all 8 are done', () => {
  const world = createWorld(302);
  const { state } = world;
  assert.equal(state.goals.length, 8, 'the full checklist is 8 goals');
  assert.equal(nextUndoneGoal(state.goals), 'Gather 5 wood');
  state.goals[0].done = true;
  assert.equal(nextUndoneGoal(state.goals), 'Build a campfire', 'the one-line objective moves to the next goal');
  for (const g of state.goals) g.done = true;
  assert.equal(nextUndoneGoal(state.goals), '', 'no current objective once all goals are done');
  assert.equal(nextUndoneGoal([]), '');
  assert.equal(nextUndoneGoal(null), '');
});

test('Batch 6: pause screen data — the full 8-goal checklist, Score and talent points are all on the state it reads', () => {
  const world = createWorld(303);
  const { state } = world;
  assert.equal(state.goals.length, 8);
  for (const g of state.goals) {
    assert.equal(typeof g.label, 'string');
    assert.ok(g.label.length > 0, 'every goal has a label for the pause checklist');
    assert.equal(g.done, false);
  }
  assert.equal(typeof state.score, 'number', 'Score is on the state for the pause screen');
  assert.equal(typeof state.talentPoints, 'number', 'talent points are on the state for the pause screen');
  assert.equal(nextUndoneGoal(state.goals), state.goals[0].label, 'the pause checklist and the HUD line agree on the next goal');
});

test('Batch 6: the three HUD toggles are independent — opening one never opens or closes another', () => {
  const world = createWorld(304);
  const { state } = world;
  world.toggleUi('goals');
  world.toggleUi('inventory');
  assert.equal(state.ui.showGoals, true);
  assert.equal(state.ui.showInventory, true);
  assert.equal(state.ui.largeMap, false, 'the large map stays closed while the panels are open');
  world.toggleUi('largeMap');
  assert.equal(state.ui.showGoals, true, 'opening the map leaves the goals panel open');
  world.toggleUi('goals');
  assert.equal(state.ui.showGoals, false);
  assert.equal(state.ui.showInventory, true, 'closing goals leaves inventory open');
  assert.equal(state.ui.largeMap, true, 'closing goals leaves the map open');
});

// ---- Batch B: layered resources + tree species ----

test('layered resources: herbs carpet the Meadow, ember crystals grow only in the Deep Isle', () => {
  for (const seed of [1, 2, 3]) {
    const world = createWorld(seed);
    const { state } = world;
    const herbs = state.nodes.filter((n) => n.kind === 'herb');
    const crystals = state.nodes.filter((n) => n.kind === 'crystal');
    assert.ok(herbs.length >= 10, `seed ${seed}: should scatter ~18 herbs, got ${herbs.length}`);
    assert.ok(crystals.length >= 4, `seed ${seed}: should scatter ~6 crystals, got ${crystals.length}`);
    for (const h of herbs) {
      const r = Math.hypot(h.x - C, h.y - C);
      assert.ok(r < 1350, `seed ${seed}: herb at ${r} px should stay out of the Deep Isle`);
    }
    for (const c of crystals) {
      const r = Math.hypot(c.x - C, c.y - C);
      assert.ok(r >= 1350 && r <= 1630, `seed ${seed}: crystal at ${r} px should be in the Deep Isle`);
      assert.equal(zoneAt(c.x, c.y), 'deep');
    }
    // Herbs gather: +1 herb, and the first one pays the discovery bonus.
    const herb = herbs[0];
    state.player.x = herb.x - 50;
    state.player.y = herb.y;
    assert.equal(world.tryGatherAt(herb.x, herb.y).result, 'gathered');
    assert.equal(state.inventory.herb, 1);
    assert.ok(state.toasts.some((t) => /First herbs/.test(t.text)));
    // Crystals gather: +1 shard (+1 Deep Isle bonus = 2).
    const crystal = crystals[0];
    state.player.x = crystal.x - 50;
    state.player.y = crystal.y;
    state.player.gatherT = 0;
    assert.equal(world.tryGatherAt(crystal.x, crystal.y).result, 'gathered');
    assert.equal(state.inventory.shard, 2, '1 base + 1 Deep Isle bonus');
  }
});

test('tree species follow their zone, and each species pays its own extra', () => {
  const world = createWorld(11);
  const { state } = world;
  state.nextEventAt = 1e9;
  const trees = state.nodes.filter((n) => n.kind === 'tree');
  assert.ok(trees.length >= 40, `the forest should hold ~48 trees, got ${trees.length}`);
  for (const t of trees) {
    const zone = zoneAt(t.x, t.y);
    const want = zone === 'wildwood' ? 'pine' : zone === 'deep' ? 'deadwood' : 'broadleaf';
    assert.equal(t.species, want, `a ${zone} tree should be ${want}, got ${t.species}`);
  }
  // Pine pays wood + 1 resin; deadwood pays wood + 1 glowshroom.
  const pine = trees.find((t) => t.species === 'pine');
  assert.ok(pine, 'a pine should grow in the Wildwood');
  state.player.x = pine.x - 50;
  state.player.y = pine.y;
  assert.equal(world.tryGatherAt(pine.x, pine.y).result, 'gathered');
  assert.equal(state.inventory.resin, 1, 'a pine bleeds 1 resin');
  const dead = trees.find((t) => t.species === 'deadwood');
  assert.ok(dead, 'a deadwood tree should grow in the Deep Isle');
  state.player.x = dead.x - 50;
  state.player.y = dead.y;
  state.player.gatherT = 0;
  assert.equal(world.tryGatherAt(dead.x, dead.y).result, 'gathered');
  assert.equal(state.inventory.shroom, 1, 'a deadwood tree carries 1 glowshroom');
  const broad = trees.find((t) => t.species === 'broadleaf');
  state.player.x = broad.x - 50;
  state.player.y = broad.y;
  state.player.gatherT = 0;
  const resinBefore = state.inventory.resin;
  const shroomBefore = state.inventory.shroom;
  assert.equal(world.tryGatherAt(broad.x, broad.y).result, 'gathered');
  assert.equal(state.inventory.resin, resinBefore, 'a broadleaf pays wood only');
  assert.equal(state.inventory.shroom, shroomBefore, 'a broadleaf pays wood only');
});

test('ember shard feeds the Ember +20, resin feeds +8, after wood', () => {
  const world = createWorld(12);
  const { state } = world;
  state.nextEventAt = 1e9;
  // Wood first, then the shard, then resin, then glowdust.
  state.meters.ember = 50;
  state.inventory.wood = 1;
  state.inventory.shard = 1;
  state.inventory.resin = 1;
  state.inventory.glowdust = 1;
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 62, 'wood +12 first');
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 82, 'shard +20 next');
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 90, 'resin +8 next');
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 96, 'glowdust +6 last');
  assert.equal(world.feedEmber().result, 'need-wood');
});

test('healing salve: bench-crafted from 2 herbs, heals 30 on R (36 with Herbalist)', () => {
  const world = createWorld(13);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.equal(world.tryCraft('salve').result, 'need-resources');
  world.stageGive({ herb: 2 });
  assert.equal(world.tryCraft('salve').result, 'crafted');
  assert.equal(state.inventory.salve, 1);
  assert.equal(state.inventory.herb, 0);

  // Full health refuses — no salve wasted.
  assert.equal(world.useSalve().result, 'full');
  assert.equal(state.inventory.salve, 1);
  // Hurt: +30.
  state.meters.health = 50;
  assert.equal(world.useSalve().result, 'used');
  assert.equal(state.meters.health, 80);
  assert.equal(state.inventory.salve, 0);
  assert.equal(world.useSalve().result, 'need-salve');

  // Herbalist (G3): +20% on the salve too.
  const world2 = createWorld(14);
  const s2 = world2.state;
  s2.nextEventAt = 1e9;
  s2.talentPoints = 2;
  assert.equal(world2.buyTalent('keen').result, 'bought');
  assert.equal(world2.buyTalent('herbalist').result, 'bought');
  world2.stageGive({ salve: 1 });
  s2.meters.health = 50;
  assert.equal(world2.useSalve().result, 'used');
  assert.equal(s2.meters.health, 86, '30 x 1.2 = 36');
});

// ---- Batch G: the sea — west beach, spawn ashore, beachcombing ----

test('the keeper washes ashore on the west beach: spawn is sand, meadow zone', () => {
  const world = createWorld(1);
  const { state } = world;
  assert.equal(state.player.x, SPAWN.x);
  assert.equal(state.player.y, SPAWN.y);
  const dCentre = Math.hypot(state.player.x - C, state.player.y - C);
  assert.ok(dCentre > 1300 && dCentre < 1630, `spawn should sit on the western shore, at ${dCentre} px from the centre`);
  assert.equal(zoneAt(state.player.x, state.player.y), 'meadow', 'the beach reads as meadow, not deep');
  assert.equal(state.zone, 'meadow');
  // The first stone stands by the spawn, as before — the hook survives the move.
  const stone0 = state.stones[0];
  assert.equal(Math.round(Math.hypot(stone0.x - SPAWN.x, stone0.y - SPAWN.y)), 153);
});

test('beachcombing: seashells and shore crabs scatter on the west beach, and they gather', () => {
  for (const seed of [1, 2, 3]) {
    const world = createWorld(seed);
    const { state } = world;
    const shells = state.nodes.filter((n) => n.kind === 'seashell');
    const crabs = state.nodes.filter((n) => n.kind === 'shorecrab');
    assert.ok(shells.length >= 8, `seed ${seed}: should scatter ~10 seashells, got ${shells.length}`);
    assert.ok(crabs.length >= 3, `seed ${seed}: should scatter ~5 shore crabs, got ${crabs.length}`);
    for (const n of [...shells, ...crabs]) {
      const a = Math.atan2(n.y - C, n.x - C);
      assert.ok(Math.abs(Math.abs(a) - Math.PI) < 0.8, `seed ${seed}: beach pickup at angle ${a} should be on the west sand`);
      assert.equal(zoneAt(n.x, n.y), 'meadow', 'beach pickups sit in the meadow, not the deep');
    }
    // A seashell gathers into a shell plate; a shore crab into crab meat.
    const shell = shells[0];
    state.player.x = shell.x - 50;
    state.player.y = shell.y;
    assert.equal(world.tryGatherAt(shell.x, shell.y).result, 'gathered');
    assert.equal(state.inventory.shell, 1, 'a seashell is a shell plate');
    const crab = crabs[0];
    state.player.x = crab.x - 50;
    state.player.y = crab.y;
    state.player.gatherT = 0;
    assert.equal(world.tryGatherAt(crab.x, crab.y).result, 'gathered');
    assert.equal(state.inventory.crabmeat, 1, 'a shore crab is crab meat');
  }
});

test('the beach reads as meadow, not deep: no deep ember drain at spawn', () => {
  const world = createWorld(21);
  const { state } = world;
  state.nextEventAt = 1e9;
  // Night on the beach: the plain night drain, not the Deep Isle rate.
  world.stageSetTime(120);
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const beachDrop = 80 - state.meters.ember;
  assert.ok(beachDrop > 4.5 && beachDrop < 6.5, `beach night drain should be ~5.5, got ${beachDrop}`);
  // The same night in the Deep Isle (east): 1.5x faster.
  state.player.x = C + 1500;
  state.player.y = C;
  state.meters.ember = 80;
  stepSeconds(world, 10);
  const deepDrop = 80 - state.meters.ember;
  assert.ok(deepDrop > beachDrop + 2, `deep drain ${deepDrop} should exceed beach drain ${beachDrop}`);
});

test('ember crystals never grow on the beach', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const world = createWorld(seed);
    for (const c of world.state.nodes.filter((n) => n.kind === 'crystal')) {
      assert.equal(zoneAt(c.x, c.y), 'deep', `seed ${seed}: a crystal at (${Math.round(c.x)}, ${Math.round(c.y)}) must stay in the Deep Isle`);
    }
  }
});

// ---------------------------------------------------------------- Batch F: fishing

function rodWorld(seed, { deep = false, night = false } = {}) {
  const world = createWorld(seed);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  world.stageGive({ wood: 4, fibre: 3 });
  assert.equal(world.tryCraft('rod').result, 'crafted');
  if (deep) { state.player.x = C + 1500; state.player.y = C; }
  else { state.player.x = SPAWN.x - 100; state.player.y = SPAWN.y; }
  if (night) world.stageSetTime(120);
  return world;
}

function castAndBite(world) {
  const { state } = world;
  assert.equal(world.castOrReel().result, 'cast');
  // Force the bite immediately (the wait is 2–6 s of wall time).
  state.fishing.biteT = 0.01;
  world.step(STEP, IDLE, false);
  assert.equal(state.fishing.state, 'bite', 'the bite should arrive once biteT runs out');
  return state.fishing;
}

test('fishing rod: bench-crafted from 4 wood + 3 fibre, and it is not an Ember tool', () => {
  const world = createWorld(31);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 10, stone: 6 });
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.equal(world.tryCraft('rod').result, 'need-resources');
  world.stageGive({ wood: 4, fibre: 3 });
  assert.equal(world.tryCraft('rod').result, 'crafted');
  assert.equal(state.tools.rod, true);
  assert.equal(state.inventory.wood, 0, 'bench (10 wood) + rod (4 wood) spent everything given');
  assert.equal(state.inventory.fibre, 0);
  // A rod is a tool, not an Ember tool: the 'Craft an Ember tool' goal
  // stays open.
  assert.equal(state.goals.find((g) => g.id === 'tool').done, false);
});

test('cast: needs the rod and the shore; the bobber lands past the island edge', () => {
  const world = createWorld(32);
  const { state } = world;
  state.nextEventAt = 1e9;
  // No rod: no cast, even at the shore.
  state.player.x = SPAWN.x - 100;
  state.player.y = SPAWN.y;
  assert.equal(world.castOrReel().result, 'need-rod');
  // Rod in hand, but inland: still no cast.
  world.stageGive({ rod: 1 });
  state.tools.rod = true;
  state.player.x = C;
  state.player.y = C;
  assert.equal(world.castOrReel().result, 'need-shore');
  // At the shore it casts, and the bobber sits 50 px past the edge.
  state.player.x = SPAWN.x - 100;
  state.player.y = SPAWN.y;
  assert.equal(world.castOrReel().result, 'cast');
  assert.equal(state.fishing.state, 'waiting');
  const bobberD = Math.hypot(state.fishing.x - C, state.fishing.y - C);
  assert.equal(Math.round(bobberD), ISLAND.edge + 50);
});

test('bite and reel: a bite arrives in 2–6 s, reeling on the bite catches something', () => {
  const world = rodWorld(33);
  const { state } = world;
  assert.equal(world.castOrReel().result, 'cast');
  const biteT = state.fishing.biteT;
  assert.ok(biteT >= 2 && biteT <= 6, `bite should come in 2–6 s, got ${biteT}`);
  // Step until the bite (never more than ~7 s).
  let waited = 0;
  while (state.fishing && state.fishing.state !== 'bite' && waited < 8) {
    world.step(STEP, IDLE, false);
    waited += STEP;
  }
  assert.equal(state.fishing.state, 'bite');
  assert.ok(state.toasts.some((t) => t.text.includes('Reel in NOW')), 'a bite toast should warn to reel in');
  const before = { ...state.inventory };
  const r = world.castOrReel();
  assert.equal(r.result, 'caught');
  assert.ok(['Silverfin', 'Ember Eel', 'Golden Koi', 'driftwood', 'water-worn stone', 'a Pearl'].includes(r.catch), `unexpected catch ${r.catch}`);
  assert.equal(state.fishing, null, 'the line is reeled in after a catch');
  const gained = Object.keys(before).filter((k) => state.inventory[k] > before[k]);
  assert.ok(gained.length >= 1, 'a catch should add to the inventory');
});

test('reel too early: the line comes back empty', () => {
  const world = rodWorld(34);
  const { state } = world;
  assert.equal(world.castOrReel().result, 'cast');
  assert.equal(world.castOrReel().result, 'too-early');
  assert.equal(state.fishing, null);
  assert.equal(state.inventory.fish, 0);
});

test('miss the window: the fish gets away', () => {
  const world = rodWorld(35);
  const { state } = world;
  castAndBite(world);
  // The bite window is 1.2 s — wait it out.
  stepSeconds(world, 2);
  assert.equal(state.fishing, null, 'the line should be gone after the window');
  assert.equal(state.inventory.fish, 0);
  assert.ok(state.toasts.some((t) => t.text.includes('got away')), 'an escape toast should show');
});

test('the catch table: eel only at night, koi only off the Deep Isle shore, pearl is rare but real', () => {
  // Night on the beach: Ember Eels bite; Golden Koi never do.
  let eel = 0;
  let koi = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const w = rodWorld(seed, { night: true });
    castAndBite(w);
    const r = w.castOrReel();
    if (r.catch === 'Ember Eel') eel += 1;
    if (r.catch === 'Golden Koi') koi += 1;
  }
  assert.ok(eel >= 1, 'at least one Ember Eel should bite at night');
  assert.equal(koi, 0, 'no Golden Koi off the beach');
  // Day off the Deep Isle shore: Golden Koi bite; Ember Eels never do.
  eel = 0;
  koi = 0;
  for (let seed = 1; seed <= 80; seed += 1) {
    const w = rodWorld(seed, { deep: true });
    castAndBite(w);
    const r = w.castOrReel();
    if (r.catch === 'Ember Eel') eel += 1;
    if (r.catch === 'Golden Koi') koi += 1;
  }
  assert.ok(koi >= 1, 'at least one Golden Koi should bite off the Deep Isle shore');
  assert.equal(eel, 0, 'no Ember Eel by day');
  // Day on the beach, 120 casts: the rare Pearl and water-worn stone show up.
  const seen = new Set();
  for (let seed = 1; seed <= 120; seed += 1) {
    const w = rodWorld(seed);
    castAndBite(w);
    seen.add(w.castOrReel().catch);
  }
  assert.ok(seen.has('a Pearl'), 'a Pearl should appear across 120 casts');
  assert.ok(seen.has('water-worn stone'), 'water-worn stone should appear across 120 casts');
  assert.ok(seen.has('driftwood'), 'driftwood should appear across 120 casts');
});

test('cooked fish: Silverfin, Eel and Koi cook by the fire; Koi steadies the nerves', () => {
  const world = createWorld(36);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 8, stone: 5 });
  assert.equal(world.tryBuild('campfire').result, 'built');
  state.meters.hunger = 0;
  state.meters.health = 50;
  state.meters.sanity = 50;
  world.stageGive({ fish: 1 });
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.meters.hunger, 80, 'cooked Silverfin +80 hunger');
  assert.equal(state.meters.health, 58, 'cooked Silverfin +8 health');
  world.stageGive({ eel: 1 });
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.meters.hunger, 100, 'cooked Ember Eel +100 hunger (capped)');
  assert.equal(state.meters.health, 70, 'cooked Ember Eel +12 health');
  world.stageGive({ koi: 1 });
  state.meters.hunger = 0;
  assert.equal(world.cookMeal().result, 'cooked');
  assert.equal(state.meters.hunger, 100, 'cooked Golden Koi +100 hunger');
  assert.equal(state.meters.health, 85, 'cooked Golden Koi +15 health');
  assert.equal(state.meters.sanity, 55, 'cooked Golden Koi +5 sanity');
});

test('feed the Ember: the catch burns, the Pearl brightest', () => {
  const world = createWorld(37);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.meters.ember = 0;
  world.stageGive({ fish: 1, eel: 1, koi: 1, pearl: 1 });
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 10, 'Silverfin +10');
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 25, 'Ember Eel +15');
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 55, 'Golden Koi +30');
  assert.equal(world.feedEmber().result, 'fed');
  assert.equal(state.meters.ember, 80, 'Pearl +25');
  assert.equal(world.feedEmber().result, 'need-wood');
});

// ---------------------------------------------------------------- Batch C: buildings

test('watchtower: built from wood, stone, resin and a shard; scouts only while manned', () => {
  const world = createWorld(41);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 12, stone: 4, resin: 2, shard: 1 });
  assert.equal(world.tryBuild('watchtower').result, 'built');
  assert.equal(state.inventory.resin, 0, 'the tower drinks Wildwood resin');
  assert.equal(state.inventory.shard, 0, 'and a Deep Isle shard');
  assert.equal(state.structures.filter((s) => s.kind === 'watchtower').length, 1);
  // The keeper stands by the tower (it was placed 48 px ahead).
  assert.ok(world.activeWatchtower(), 'manned while the keeper stands by it');
  // Walk away: the tower goes unmanned.
  state.player.x = C;
  state.player.y = C;
  assert.equal(world.activeWatchtower(), null);
});

test('watchtower reveal: a manned tower lights the fog 600px around it', () => {
  const world = createWorld(42);
  const { state } = world;
  state.nextEventAt = 1e9;
  const tower = world.stagePlace('watchtower', state.player.x, state.player.y);
  assert.ok(world.activeWatchtower(), 'the tower is manned at the keeper\'s feet');
  // A cell 550 px east of the tower, never walked to.
  const origin = 1700 - 1630;
  const cell = state.mapCell;
  const gx = Math.floor((tower.x + 500 - origin) / cell);
  const gy = Math.floor((tower.y - origin) / cell);
  const key = `${gx},${gy}`;
  assert.equal(state.explored.has(key), false, 'the far cell starts unexplored');
  world.step(STEP, IDLE, false);
  assert.equal(state.explored.has(key), true, 'the manned tower reveals the far cell');
  // Unmanned, the reveal stops: a fresh cell 700 px west (outside the
  // 600 px reveal) stays dark.
  state.player.x = C;
  state.player.y = C;
  const gx2 = Math.floor((tower.x - 700 - origin) / cell);
  const key2 = `${gx2},${gy}`;
  assert.equal(state.explored.has(key2), false, 'the west cell starts unexplored');
  world.step(STEP, IDLE, false);
  assert.equal(state.explored.has(key2), false, 'an unmanned tower reveals nothing');
});

test('farm: planted cheap, regrows 3 berries in 60s, harvested by clicking', () => {
  const world = createWorld(43);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 4, fibre: 4, herb: 1 });
  assert.equal(world.tryBuild('farm').result, 'built');
  const farm = state.structures.find((s) => s.kind === 'farm');
  assert.equal(farm.berries, 0, 'a new farm starts empty');
  assert.equal(world.clickAt(farm.x, farm.y).result, 'not-ripe', 'nothing to pick yet');
  state.meters.hunger = 100;
  state.meters.ember = 100;
  stepSeconds(world, 61);
  assert.equal(farm.berries, 3, 'the crop is ripe after 60 s');
  assert.equal(world.clickAt(farm.x, farm.y).result, 'harvested');
  assert.equal(state.inventory.berries, 3);
  assert.equal(farm.berries, 0, 'harvest empties the farm');
  state.meters.hunger = 100;
  state.meters.health = 100;
  state.meters.ember = 100;
  world.stageSetTime(0); // a fresh day: no night wave mid-regrow
  stepSeconds(world, 61);
  assert.equal(farm.berries, 3, 'it regrows for the next harvest');
});

test('reinforced trap: cap 2, springs for 60 damage', () => {
  const world = createWorld(44);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night: wolves hunt, so the wolf walks the trap
  world.stageGive({ wood: 9, stone: 6, resin: 6 });
  assert.equal(world.tryBuild('rtrap').result, 'built');
  assert.equal(world.tryBuild('rtrap').result, 'built');
  assert.equal(world.tryBuild('rtrap').result, 'max-rtraps');
  assert.equal(state.structures.filter((s) => s.kind === 'rtrap').length, 2);
  // A wolf chases the keeper across a reinforced trap: 60 damage. (Both
  // traps share one spot, so the spring is detected by count, not identity.)
  const trap = state.structures.find((s) => s.kind === 'rtrap');
  const wolf = world.spawnWolf('wolf', trap.x - 120, trap.y, { mode: 'chase' });
  state.player.x = trap.x + 120;
  state.player.y = trap.y;
  const hpBefore = wolf.hp;
  let sprung = false;
  for (let i = 0; i < 240 && !sprung; i += 1) {
    world.step(STEP, IDLE, false);
    sprung = state.structures.filter((s) => s.kind === 'rtrap').length === 1;
  }
  assert.ok(sprung, 'the wolf should trip the trap while chasing');
  assert.equal(hpBefore - wolf.hp, 60, 'a reinforced trap deals 60 damage');
});

test('fence: cap 6, wolves keep 120px away, the Alpha walks through', () => {
  const world = createWorld(45);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageSetTime(120); // night: wolves hunt, so they walk the fence line
  world.stageGive({ wood: 21, fibre: 14 });
  for (let i = 0; i < 6; i += 1) assert.equal(world.tryBuild('fence').result, 'built');
  assert.equal(world.tryBuild('fence').result, 'max-fences');
  assert.equal(state.structures.filter((s) => s.kind === 'fence').length, 6);
  // One fence post on the wolf's path: the wolf slides around its circle.
  const post = world.stagePlace('fence', C, C);
  const wolf = world.spawnWolf('wolf', C - 260, C, { mode: 'chase', wave: true });
  state.player.x = C + 260;
  state.player.y = C;
  let minD = Infinity;
  for (let i = 0; i < 240; i += 1) {
    world.step(STEP, IDLE, false);
    minD = Math.min(minD, Math.hypot(wolf.x - post.x, wolf.y - post.y));
    if (wolf.x > C + 100) break;
  }
  assert.ok(minD >= 110, `the wolf should keep ~120px from the post, closest was ${Math.round(minD)}`);
  // The Grey Alpha ignores the fence entirely.
  const alpha = world.spawnWolf('alpha', C - 260, C, { mode: 'chase', wave: true });
  state.player.x = C + 420;
  state.player.y = C;
  let alphaMinD = Infinity;
  for (let i = 0; i < 180; i += 1) {
    world.step(STEP, IDLE, false);
    alphaMinD = Math.min(alphaMinD, Math.hypot(alpha.x - post.x, alpha.y - post.y));
    if (alpha.x > C - 100) break;
  }
  assert.ok(alphaMinD < 120, `the Alpha should cross the fence line, closest was ${Math.round(alphaMinD)}`);
});

// ---------------------------------------------------------------- Batch E: tight fog

test('tight fog: standing still for 10s explores exactly one cell', () => {
  const world = createWorld(51);
  const { state } = world;
  state.nextEventAt = 1e9;
  stepSeconds(world, 10);
  assert.equal(state.explored.size, 1, 'an idle keeper only ever learns their own cell');
});

// ---------------------------------------------------------------- Batch F: build panel placement

test('tryBuildAt: places at the chosen spot, refuses a spot out of reach, and buildCheck gates the signal', () => {
  const world = createWorld(1);
  const { state } = world;
  const px = state.player.x;
  const py = state.player.y;
  world.stageGive({ wood: 50, stone: 50, fibre: 50, herb: 5, resin: 5, shard: 5 });
  // In reach (100 px ahead): built, at the spot asked for.
  const r = world.tryBuildAt('campfire', px + 100, py);
  assert.equal(r.result, 'built');
  const fire = state.structures.find((s) => s.kind === 'campfire');
  assert.ok(fire && Math.abs(fire.x - (px + 100)) < 1 && Math.abs(fire.y - py) < 1, 'the fire goes where it was placed');
  // Out of reach (900 px away): refused, nothing spent.
  const woodBefore = state.inventory.wood;
  assert.equal(world.tryBuildAt('shelter', px + 900, py).result, 'too-far');
  assert.equal(state.inventory.wood, woodBefore, 'a refused placement spends nothing');
  assert.equal(state.structures.filter((s) => s.kind === 'shelter').length, 0);
  // The old one-key build still lands ahead of the keeper.
  assert.equal(world.tryBuild('bench').result, 'built');
  assert.ok(state.structures.some((s) => s.kind === 'bench'));
  // Gates: the signal needs stones + the Alpha driven off, before money.
  assert.equal(world.buildCheck('signal'), 'need-stones');
  state.stonesRead = 3;
  state.signalUnlocked = true; // reading the 3rd stone unlocks it (readStone)
  assert.equal(world.buildCheck('signal'), 'need-alpha');
  state.alphaDrivenOff = true;
  assert.equal(world.buildCheck('signal'), 'ok');
  // Caps still apply through the new path.
  for (let i = 0; i < 3; i += 1) assert.equal(world.tryBuildAt('trap', px + 50 + i * 10, py + 40).result, 'built');
  assert.equal(world.tryBuildAt('trap', px + 90, py + 40).result, 'max-traps');
  assert.equal(world.buildCheck('trap'), 'max-traps');
});

// ---------------------------------------------------------------- Batch F: knockback

test('knockback: a boar charge that connects shoves the keeper back and staggers them; the Stoneback Plate stands its ground', () => {
  const world = createWorld(1);
  const { state } = world;
  const px = state.player.x;
  const py = state.player.y;
  // A boar already mid-charge, 50 px west of the keeper, running east at it.
  const boar = world.spawnWolf('boar', px - 50, py, { mode: 'charge', wave: true });
  boar.chargeDirX = 1;
  boar.chargeDirY = 0;
  boar.biteT = 0;
  boar.stunT = 0;
  stepSeconds(world, 0.5);
  // The charge connected: the keeper slid east, away from the boar,
  // and was staggered (kbT > 0) at the moment of the hit.
  assert.ok(state.player.x > px + 20, `the keeper should be shoved east, x ${px} -> ${state.player.x}`);
  assert.ok(state.player.kbVX > 0 || state.player.kbT > 0 || state.player.x > px + 40, 'the knockback slide ran');
  // A staggered keeper does not answer movement keys.
  const xAfter = state.player.x;
  world.step(STEP, { x: -1, y: 0, sprint: false }, false);
  // (The slide may still carry the keeper east even as the key is ignored.)
  assert.ok(state.player.x >= xAfter - 1, 'while staggered, walking west must not pull the keeper west');

  // The same charge against a plated keeper: damage lands, no shove.
  const world2 = createWorld(1);
  const s2 = world2.state;
  s2.tools.plate = true;
  s2.armour = 'plate';
  const px2 = s2.player.x;
  const py2 = s2.player.y;
  const boar2 = world2.spawnWolf('boar', px2 - 50, py2, { mode: 'charge', wave: true });
  boar2.chargeDirX = 1;
  boar2.chargeDirY = 0;
  boar2.biteT = 0;
  boar2.stunT = 0;
  const hpBefore = s2.meters.health;
  stepSeconds(world2, 0.5);
  assert.ok(s2.meters.health < hpBefore, 'the charge still hurts through the plate (minus 2)');
  assert.equal(Math.round(s2.player.x), Math.round(px2), 'a plated keeper is not shoved');
  assert.equal(s2.player.kbT, 0, 'a plated keeper is never staggered by a charge');
});

test('particles: a gather burst decays and vanishes — no permanent smear (the old bow spark leaked)', () => {
  const world = createWorld(7);
  const { state } = world;
  state.nextEventAt = 1e9;
  const tree = nearestNodeOf(state, 'tree');
  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.ok(state.particles.some((p) => p.kind === 'leaf'), 'gathering a tree drops leaves');
  stepSeconds(world, 2);
  assert.equal(state.particles.length, 0, 'every particle decays away within 2 s');
});

test('particles: rock chips, footstep dust, feed burst, build puff', () => {
  const world = createWorld(7);
  const { state } = world;
  state.nextEventAt = 1e9;
  const rock = nearestNodeOf(state, 'rock');
  stepSeconds(world, 0.5); // clear any cooldown
  assert.equal(world.tryGatherAt(rock.x, rock.y).result, 'gathered');
  assert.ok(state.particles.some((p) => p.kind === 'chip'), 'mining a rock drops chips');
  stepSeconds(world, 2);
  assert.equal(state.particles.length, 0);
  // Walking kicks up dust at the keeper's feet.
  let maxDust = 0;
  for (let i = 0; i < 30; i += 1) {
    world.step(STEP, { x: 1, y: 0, sprint: false }, false);
    maxDust = Math.max(maxDust, state.particles.filter((p) => p.kind === 'dust').length);
  }
  assert.ok(maxDust > 0, 'walking leaves footstep dust');
  // Feeding the Ember flares gold at the fire.
  state.inventory.wood = 3;
  assert.equal(world.feedEmber().result, 'fed');
  assert.ok(state.particles.some((p) => p.kind === 'spark' && p.color === '#ffb347'), 'feeding the Ember bursts gold');
  // Building lands with smoke and sparks.
  state.inventory.wood = 20;
  state.inventory.stone = 10;
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.ok(state.particles.some((p) => p.kind === 'smoke'), 'a new build puffs smoke');
  assert.ok(state.particles.some((p) => p.kind === 'spark'), 'a new build throws sparks');
});

test('particles: befriending raises hearts, casting splashes, talents flare green', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const px = state.player.x;
  const py = state.player.y;
  world.spawnWolf('wolf', px + 60, py, { mode: 'wander' });
  state.inventory.berries = 2;
  assert.equal(world.befriendWolf().result, 'befriended');
  assert.ok(state.particles.some((p) => p.kind === 'heart'), 'befriending raises hearts');
  world.stageGive({ rod: 1 });
  state.tools.rod = true;
  state.player.x = SPAWN.x - 100;
  state.player.y = SPAWN.y;
  assert.equal(world.castOrReel().result, 'cast');
  assert.ok(state.particles.some((p) => p.kind === 'splash'), 'casting lands with a splash');
  state.talentPoints = 1;
  assert.equal(world.buyTalent('hardy').result, 'bought');
  assert.ok(state.particles.some((p) => p.kind === 'spark' && p.color === '#63c74d'), 'learning a talent flares green');
});

test('particles: reading a stone flares teal, a finished goal flares gold', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const stone = state.stones[0];
  state.player.x = stone.x - 20;
  state.player.y = stone.y;
  assert.equal(world.clickAt(stone.x, stone.y).result, 'read');
  assert.ok(state.particles.some((p) => p.kind === 'spark' && p.color === '#8ff5e0'), 'reading a stone flares teal');
  state.inventory.wood = 20;
  state.inventory.stone = 10;
  assert.equal(world.tryBuild('campfire').result, 'built');
  assert.ok(state.particles.some((p) => p.kind === 'spark' && p.color === '#f2c94c'), 'a finished goal flares gold');
});

test('shake: a boss going down shakes the screen', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const px = state.player.x;
  const py = state.player.y;
  const alpha = world.spawnWolf('alpha', px + 60, py, { mode: 'wander' });
  alpha.hp = 1;
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  assert.equal(world.clickAt(alpha.x, alpha.y).result, 'killed-alpha');
  assert.equal(state.alphaDrivenOff, true);
  assert.ok(state.shake >= 5, `killing the Alpha should shake the screen, shake=${state.shake}`);
});

test('shake + flare: Last Stand bursts gold and shakes hard', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const px = state.player.x;
  const py = state.player.y;
  state.meters.health = 5;
  const wolf = world.spawnWolf('wolf', px + 50, py, { mode: 'chase', wave: true });
  wolf.biteT = 0;
  let maxShake = 0;
  let maxParticles = 0;
  for (let i = 0; i < 20; i += 1) {
    world.step(STEP, IDLE, false);
    maxShake = Math.max(maxShake, state.shake);
    maxParticles = Math.max(maxParticles, state.particles.length);
  }
  assert.equal(state.lastStandUsed, true, 'the lethal bite should trigger Last Stand');
  assert.ok(state.meters.health >= 20, `Last Stand leaves the keeper at 20 health (regen may lift it), got ${state.meters.health}`);
  assert.ok(maxShake >= 8, `Last Stand should shake hard, max shake=${maxShake}`);
  assert.ok(maxParticles > 0, 'Last Stand should flare gold particles');
});

// ---------------------------------------------------------------- Combat correctness (team-combat):
// movement collision, facing, knockback bounds, build placement,
// fishing range, and the dormant-Warden wake.

test('collision: walking straight at a tree stops at the trunk, never through it', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const tree = nearestNodeOf(state, 'tree');
  const dx = tree.x - state.player.x;
  const dy = tree.y - state.player.y;
  const d = Math.hypot(dx, dy);
  let minD = Infinity;
  let moved = 0;
  const x0 = state.player.x;
  const y0 = state.player.y;
  for (let i = 0; i < 120; i += 1) {
    world.step(STEP, { x: dx / d, y: dy / d, sprint: false }, false);
    minD = Math.min(minD, Math.hypot(state.player.x - tree.x, state.player.y - tree.y));
  }
  moved = Math.hypot(state.player.x - x0, state.player.y - y0);
  // Trunk 12 + keeper 16 = 28: the keeper's centre never gets closer.
  assert.ok(minD >= 27, `the keeper must stop at the trunk, closest was ${minD}`);
  assert.ok(moved > 300, `the keeper must keep walking around the tree, moved ${moved}`);
});

test('collision: a dead-centre approach slides around the trunk instead of sticking', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const tree = nearestNodeOf(state, 'tree');
  // Stand due west of the trunk and walk due east, straight at it.
  state.player.x = tree.x - 120;
  state.player.y = tree.y;
  stepSeconds(world, 3, { x: 1, y: 0, sprint: false });
  assert.ok(state.player.x > tree.x + 28, `the keeper must slip around the trunk, now x=${state.player.x} vs tree ${tree.x}`);
  assert.ok(Math.hypot(state.player.x - tree.x, state.player.y - tree.y) >= 27, 'never inside the trunk');
});

test('collision: a campfire is solid, a chopped stump is not', () => {
  const world = createWorld(1);
  const { state } = world;
  state.nextEventAt = 1e9;
  const fire = world.stagePlace('campfire', state.player.x + 100, state.player.y);
  let minD = Infinity;
  for (let i = 0; i < 120; i += 1) {
    world.step(STEP, { x: 1, y: 0, sprint: false }, false);
    minD = Math.min(minD, Math.hypot(state.player.x - fire.x, state.player.y - fire.y));
  }
  // Fire ring 16 + keeper 16 = 32.
  assert.ok(minD >= 31, `the keeper must stop at the fire ring, closest was ${minD}`);
  // Chop the spawn tree, then walk straight through where it stood.
  const tree = nearestNodeOf(state, 'tree');
  state.player.x = tree.x - 150;
  state.player.y = tree.y;
  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'too-far', '150px is out of gather reach');
  state.player.x = tree.x - 100;
  assert.equal(world.tryGatherAt(tree.x, tree.y).result, 'gathered');
  assert.equal(tree.alive, false, 'the tree is a stump now');
  stepSeconds(world, 1, { x: 1, y: 0, sprint: false });
  assert.ok(state.player.x > tree.x, `the keeper must walk through the stump spot, now x=${state.player.x} vs tree ${tree.x}`);
});

test('knockback: an Alpha bite shoves the keeper, never through a trunk', () => {
  const world = createWorld(11);
  const { state } = world;
  state.nextEventAt = 1e9;
  const tree = nearestNodeOf(state, 'tree');
  const p = state.player;
  p.x = tree.x - 60;
  p.y = tree.y;
  p.invulnT = 0;
  const x0 = p.x;
  const alpha = world.spawnWolf('alpha', p.x - 40, p.y, { mode: 'chase', wave: true });
  alpha.biteT = 0;
  stepSeconds(world, 1.5);
  assert.ok(p.x > x0, 'the bite must shove the keeper east');
  assert.ok(Math.hypot(p.x - tree.x, p.y - tree.y) >= 27, `the slide must stop at the trunk, dist ${Math.hypot(p.x - tree.x, p.y - tree.y)}`);
});

test('facing: an attack, a chop and a stone read all turn the keeper to the target', () => {
  const world = createWorld(2);
  const { state } = world;
  state.nextEventAt = 1e9;
  const p = state.player;
  // A wolf to the west while facing east: the swing turns west.
  p.facing = 0;
  const wolf = world.spawnWolf('wolf', p.x - 100, p.y, { mode: 'chase' });
  assert.equal(world.clickAt(wolf.x, wolf.y).result, 'hit');
  assert.ok(Math.abs(Math.abs(p.facing) - Math.PI) < 0.1, `facing must turn west for the wolf, got ${p.facing}`);
  // A chop to the west: the keeper faces the tree.
  const tree = nearestNodeOf(state, 'tree');
  p.x = tree.x + 100;
  p.y = tree.y;
  p.facing = 0;
  assert.equal(world.clickAt(tree.x, tree.y).result, 'gathered');
  assert.ok(Math.abs(Math.abs(p.facing) - Math.PI) < 0.1, `facing must turn west for the chop, got ${p.facing}`);
  // A stone read to the west: the keeper faces the stone.
  const stone = state.stones[0];
  p.x = stone.x + 60;
  p.y = stone.y;
  p.facing = 0;
  assert.equal(world.clickAt(stone.x, stone.y).result, 'read');
  assert.ok(Math.abs(Math.abs(p.facing) - Math.PI) < 0.1, `facing must turn west for the stone, got ${p.facing}`);
});

test('movement: an unnormalised diagonal is clamped to walk speed', () => {
  const world = createWorld(7);
  const { state } = world;
  state.nextEventAt = 1e9;
  const x0 = state.player.x;
  const y0 = state.player.y;
  stepSeconds(world, 1, { x: 1, y: 1, sprint: false });
  const moved = Math.hypot(state.player.x - x0, state.player.y - y0);
  assert.ok(Math.abs(moved - 230) < 5, `a |v|=1.41 diagonal must travel at walk speed 230, travelled ${moved}`);
});

test('collision: a near-perpendicular approach with a negligible sideways drift still slides around', () => {
  // The win-path bot once starved here: walking due north at a rock
  // with a 0.01 px westward drift, the axis-separated step "succeeded"
  // by moving 0.01 px and swallowed the whole step — the keeper crept
  // at 0.6 px/s instead of sliding around the rock.
  const world = createWorld(2);
  const { state } = world;
  state.nextEventAt = 1e9;
  const rock = nearestNodeOf(state, 'rock');
  state.player.x = rock.x - 4;
  state.player.y = rock.y + 120;
  const x0 = state.player.x;
  const y0 = state.player.y;
  stepSeconds(world, 3, { x: -0.01, y: -1, sprint: false });
  const moved = Math.hypot(state.player.x - x0, state.player.y - y0);
  assert.ok(moved > 400, `the keeper must slide around the rock, moved ${moved}`);
  assert.ok(state.player.y < rock.y - 28, `the keeper must end up past the rock, y=${state.player.y} vs rock ${rock.y}`);
});

test('wolves never drift further out to sea than where they started', () => {
  // A fleeing wolf at the shore: it rides the rim, never the open water.
  const world = createWorld(8);
  const { state } = world;
  state.nextEventAt = 1e9;
  const p = state.player;
  p.x = C + ISLAND.edge - 40;
  p.y = C;
  const wolf = world.spawnWolf('wolf', C + ISLAND.edge - 20, C, { mode: 'flee', wave: true });
  wolf.fleeT = 5;
  stepSeconds(world, 2);
  assert.ok(Math.hypot(wolf.x - C, wolf.y - C) <= ISLAND.edge + 1,
    `a fleeing wolf must stay on the island, now ${Math.hypot(wolf.x - C, wolf.y - C)}`);
  // A nightwing circling a keeper at the shore stays over the island too.
  const world2 = createWorld(8);
  const s2 = world2.state;
  s2.nextEventAt = 1e9;
  s2.player.x = C + ISLAND.edge - 40;
  s2.player.y = C;
  const bat = world2.spawnWolf('bat', s2.player.x - 100, s2.player.y, { mode: 'circle' });
  let maxD = 0;
  for (let i = 0; i < 180; i += 1) {
    world2.step(STEP, IDLE, false);
    maxD = Math.max(maxD, Math.hypot(bat.x - C, bat.y - C));
  }
  assert.ok(maxD <= ISLAND.edge + 1, `a circling nightwing must stay over the island, max ${maxD}`);
  // A wave wolf spawned in the shallows still walks in at its old pace —
  // no teleport to the shore (the night-1 sanity balance depends on it).
  const world3 = createWorld(8);
  const s3 = world3.state;
  s3.nextEventAt = 1e9;
  const w3 = world3.spawnWolf('wolf', s3.player.x - 600, s3.player.y, { mode: 'chase', wave: true });
  const d0 = Math.hypot(w3.x - C, w3.y - C);
  stepSeconds(world3, 3);
  const d1 = Math.hypot(w3.x - C, w3.y - C);
  assert.ok(d1 < d0, `a sea-spawned wolf must walk in, ${d0} -> ${d1}`);
  assert.ok(d1 > ISLAND.edge - 400, `it must walk in, not teleport: ${d1} after 3 s`);
});

test('a tamed wolf\'s bite wakes the dormant Warden', () => {
  const world = createWorld(3);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.day = 3;
  const warden = world.spawnWolf('warden', state.player.x + 200, state.player.y, { mode: 'dormant' });
  const friend = world.spawnWolf('wolf', warden.x - 30, warden.y, { mode: 'chase' });
  friend.tamed = true;
  friend.mode = 'tamed';
  stepSeconds(world, 3);
  assert.notEqual(warden.mode, 'dormant', 'a friend\'s bite must wake the Warden');
  assert.equal(state.wardenActive, true, 'the boss fight must start');
});

test('fishing: reeling in from across the island is refused, and the bite waits', () => {
  const world = createWorld(5);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.tools.rod = true;
  state.player.x = SPAWN.x - 100;
  state.player.y = SPAWN.y;
  assert.equal(world.castOrReel().result, 'cast');
  state.fishing.biteT = 0.01;
  world.step(STEP, IDLE, false);
  assert.equal(state.fishing.state, 'bite');
  // Walk to the island centre, far from the bobber.
  state.player.x = C;
  state.player.y = C;
  assert.equal(world.castOrReel().result, 'too-far');
  assert.ok(state.fishing, 'the line must stay in the water after a refused reel');
  // Walk back to the bobber: the bite is still on the hook.
  state.player.x = SPAWN.x - 100;
  state.player.y = SPAWN.y;
  const r = world.castOrReel();
  assert.equal(r.result, 'caught');
  assert.equal(state.fishing, null);
});

test('build placement: no structure inside a live tree, and the one-key build steps out', () => {
  const world = createWorld(6);
  const { state } = world;
  state.nextEventAt = 1e9;
  world.stageGive({ wood: 8, stone: 5 });
  const tree = nearestNodeOf(state, 'tree');
  state.player.x = tree.x - 100;
  state.player.y = tree.y;
  state.player.facing = 0; // facing the tree, due east
  assert.equal(world.tryBuildAt('campfire', tree.x, tree.y).result, 'blocked');
  assert.equal(state.inventory.wood, 8, 'a refused placement spends nothing');
  assert.equal(state.structures.length, 0, 'nothing goes down inside the tree');
  // The one-key build steps further out along the facing ray instead.
  assert.equal(world.tryBuild('campfire').result, 'built');
  const fire = state.structures.find((s) => s.kind === 'campfire');
  assert.ok(Math.hypot(fire.x - tree.x, fire.y - tree.y) >= 28,
    `the stepped-out fire must clear the trunk, dist ${Math.hypot(fire.x - tree.x, fire.y - tree.y)}`);
  // A build on the keeper's own feet never wedges them: the next step
  // pushes them clear of the ring. (A fresh world: the tree-adjacent
  // fire above is too close for a second solid build.)
  const worldB = createWorld(6);
  const sB = worldB.state;
  sB.nextEventAt = 1e9;
  worldB.stageGive({ wood: 8, stone: 5 });
  assert.equal(worldB.tryBuildAt('campfire', sB.player.x, sB.player.y).result, 'built');
  const fireB = sB.structures[sB.structures.length - 1];
  stepSeconds(worldB, 0.5, { x: 1, y: 0, sprint: false });
  assert.ok(Math.hypot(sB.player.x - fireB.x, sB.player.y - fireB.y) >= 31,
    'the keeper must be pushed clear of a fire built under them');
});

test('knockback: a melee swing and an arrow never push a monster off the island', () => {
  // Melee shove at the shore.
  const world = createWorld(12);
  const { state } = world;
  state.nextEventAt = 1e9;
  state.tools.hatchet = true;
  state.weapon = 'hatchet';
  state.player.x = C + ISLAND.edge - 60;
  state.player.y = C;
  const wolf = world.spawnWolf('wolf', C + ISLAND.edge - 20, C, { mode: 'chase', wave: true });
  assert.equal(world.clickAt(wolf.x, wolf.y).result, 'hit');
  assert.ok(Math.hypot(wolf.x - C, wolf.y - C) <= ISLAND.edge,
    `melee knockback must keep the wolf on the island, now ${Math.hypot(wolf.x - C, wolf.y - C)}`);
  // Arrow shove at the shore: the wolf stands just inside the edge,
  // 200 px out — an arrow, not a swing.
  const world2 = createWorld(12);
  const s2 = world2.state;
  s2.nextEventAt = 1e9;
  s2.tools.bow = true;
  s2.weapon = 'bow';
  s2.player.x = C + ISLAND.edge - 210;
  s2.player.y = C;
  const wolf2 = world2.spawnWolf('wolf', C + ISLAND.edge - 10, C, { mode: 'chase', wave: true });
  assert.equal(world2.clickAt(wolf2.x, wolf2.y).result, 'shot');
  assert.ok(Math.hypot(wolf2.x - C, wolf2.y - C) <= ISLAND.edge,
    `arrow knockback must keep the wolf on the island, now ${Math.hypot(wolf2.x - C, wolf2.y - C)}`);
});

test('Last Stand throws the wolves back but never off the island', () => {
  const world = createWorld(4);
  const { state } = world;
  state.nextEventAt = 1e9;
  const p = state.player;
  p.x = C + ISLAND.edge - 30;
  p.y = C;
  p.invulnT = 0;
  const wolf = world.spawnWolf('wolf', C + ISLAND.edge - 10, C, { mode: 'chase', wave: true });
  wolf.biteT = 0;
  state.meters.health = 1;
  wolf.x = p.x + 10;
  wolf.y = p.y;
  stepSeconds(world, 0.2);
  assert.equal(state.lastStandUses, 1, 'Last Stand must have fired');
  assert.ok(state.meters.health >= 20 && state.meters.health < 21,
    `Last Stand leaves the keeper at ~20 HP (regen ticks during the steps), got ${state.meters.health}`);
  assert.ok(Math.hypot(wolf.x - C, wolf.y - C) <= ISLAND.edge,
    `the Last Stand shove must keep the wolf on the island, now ${Math.hypot(wolf.x - C, wolf.y - C)}`);
});
