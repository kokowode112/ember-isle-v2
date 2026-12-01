// Headless playtest harness for Ember Isle v2 — no browser, no DOM.
// Drives the real world simulation (game/src/world.js) with scripted bots:
//   S1 passive AFK (stand still, do nothing) — expect death, record when/why
//   S2 passive at campfire — build fire day 1, then stand still at it
//   S3 ember unfed — record Ember at every phase boundary, no feeding
//   S4 win-path bot — gather/build/craft/read stones/signal/survive, seeds 1..3
//   S5 determinism — same seed + same inputs -> identical final digest
//   S6 click checks — screenToWorld round-trip, remote stone read exploit
// Usage: node tests/sim.mjs [scenario...]  (default: all)
import { createWorld } from '../game/src/world.js';
import { screenToWorld, worldToScreen } from '../game/src/input.js';

const DT = 1 / 60;
const DAY = 180;
const failures = [];
const notes = [];

function check(cond, label) {
  if (!cond) failures.push(label);
  else notes.push(`ok: ${label}`);
  return cond;
}

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function digest(state) {
  const m = state.meters;
  const inv = state.inventory;
  return [
    state.day, state.phase, Math.round(state.elapsed * 100) / 100,
    Math.round(m.health * 100) / 100, Math.round(m.hunger * 100) / 100,
    Math.round(m.sanity * 100) / 100, Math.round(m.ember * 100) / 100,
    Math.round(state.player.x), Math.round(state.player.y),
    inv.wood, inv.stone, inv.berries, inv.fibre, inv.pelt,
    state.score, state.stonesRead, state.friends, state.eventsSeen,
    state.outcome, state.structures.length, state.wolves.length,
  ].join('|');
}

function checkInvariants(w, label) {
  const s = w.state;
  const m = s.meters;
  const maxHp = s.maxHp || 100;
  for (const k of ['health', 'hunger', 'stamina', 'sanity', 'ember']) {
    const v = m[k];
    const hi = k === 'health' ? maxHp : 100;
    if (!Number.isFinite(v) || v < -0.001 || v > hi + 0.001) return `${label}: meter ${k}=${v}`;
    if (Number.isNaN(v)) return `${label}: meter ${k} is NaN`;
  }
  const p = s.player;
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return `${label}: player pos NaN`;
  if (dist(p.x, p.y, 1700, 1700) > 1631) return `${label}: player outside island`;
  for (const wolf of s.wolves) {
    if (!Number.isFinite(wolf.x) || !Number.isFinite(wolf.y) || !Number.isFinite(wolf.hp)) {
      return `${label}: wolf NaN`;
    }
  }
  if (s.score < 0) return `${label}: negative score`;
  return null;
}

// Run the world with a per-tick bot function. bot(w) returns {x,y,sprint}.
// Returns { steps, log } where log is an array of timeline strings.
function run(seed, bot, maxSeconds = 700) {
  const w = createWorld(seed);
  const log = [];
  let lastPhase = w.state.phase;
  let lastDay = w.state.day;
  const emberMarks = {};
  const healthMarks = {};
  let bad = null;
  const maxSteps = Math.ceil(maxSeconds / DT);
  for (let i = 0; i < maxSteps; i += 1) {
    const s = w.state;
    if (s.phase !== lastPhase) {
      const mark = `day${s.day} ${s.phase}`;
      emberMarks[mark] = Math.round(s.meters.ember * 10) / 10;
      healthMarks[mark] = Math.round(s.meters.health * 10) / 10;
      log.push(`t=${Math.round(s.elapsed)}s ${mark} ember=${emberMarks[mark]} hp=${healthMarks[mark]} hunger=${Math.round(s.meters.hunger)} sanity=${Math.round(s.meters.sanity)} score=${s.score}`);
      lastPhase = s.phase;
    }
    if (s.day !== lastDay) { lastDay = s.day; }
    const move = bot ? bot(w) : { x: 0, y: 0, sprint: false };
    w.step(DT, move, false);
    bad = checkInvariants(w, `seed ${seed} t=${Math.round(w.state.elapsed)}`);
    if (bad) break;
    if (w.state.outcome) break;
  }
  return { w, log, emberMarks, healthMarks, bad, steps: Math.round(w.state.elapsed / DT) };
}

// Move toward a point; returns a normalised move vector (sprint when far).
function toward(w, tx, ty, sprint) {
  const p = w.state.player;
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 4) return { x: 0, y: 0, sprint: false };
  return { x: dx / d, y: dy / d, sprint: !!sprint && d > 260 && w.state.meters.stamina > 25 };
}

function nearestNode(w, kinds) {
  const p = w.state.player;
  let best = null;
  let bestD = Infinity;
  for (const n of w.state.nodes) {
    if (!n.alive || !kinds.includes(n.kind)) continue;
    const d = dist(p.x, p.y, n.x, n.y);
    if (d < bestD) { bestD = d; best = n; }
  }
  return best ? { node: best, d: bestD } : null;
}

function nearestStructure(w, kind) {
  const p = w.state.player;
  let best = null;
  let bestD = Infinity;
  for (const s of w.state.structures) {
    if (s.kind !== kind) continue;
    const d = dist(p.x, p.y, s.x, s.y);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best ? { s: best, d: bestD } : null;
}

function nearestHostile(w) {
  const p = w.state.player;
  let best = null;
  let bestD = Infinity;
  for (const wolf of w.state.wolves) {
    if (wolf.tamed) continue;
    const d = dist(p.x, p.y, wolf.x, wolf.y);
    if (d < bestD) { bestD = d; best = wolf; }
  }
  return best ? { wolf: best, d: bestD } : null;
}

/** Nearest hostile of one kind (a Spitter shelling from range is the
 *  threat even when another monster is nearer). */
function nearestOfKind(w, kind) {
  const p = w.state.player;
  let best = null;
  let bestD = Infinity;
  for (const wolf of w.state.wolves) {
    if (wolf.tamed || wolf.kind !== kind) continue;
    const d = dist(p.x, p.y, wolf.x, wolf.y);
    if (d < bestD) { bestD = d; best = wolf; }
  }
  return best ? { wolf: best, d: bestD } : null;
}

// ---- Scenario S1: fully passive AFK -----------------------------------------
function scenarioPassive(seed) {
  const { w, log, bad } = run(seed, null, 700);
  const s = w.state;
  console.log(`\n[S1 passive AFK seed=${seed}] outcome=${s.outcome} reason=${s.outcomeReason} elapsed=${Math.round(s.elapsed)}s day=${s.day} phase=${s.phase} hp=${Math.round(s.meters.health)} hunger=${Math.round(s.meters.hunger)} ember=${Math.round(s.meters.ember)} score=${s.score}`);
  console.log('  timeline:', log.slice(0, 8).join(' | '));
  if (bad) console.log('  INVARIANT FAIL:', bad);
  check(s.outcome === 'lost', `S1 seed ${seed}: passive AFK dies (got ${s.outcome})`);
  check(!bad, `S1 seed ${seed}: no invariant violations`);
  return s;
}

// ---- Scenario S2: build campfire day 1, then stand still at it -------------
function botBuildFireThenIdle(w) {
  const s = w.state;
  const p = s.player;
  if (s.phase !== 'day' || s.day > 1) {
    // Stand at the campfire (or where we are if none).
    const fire = nearestStructure(w, 'campfire');
    if (fire && fire.d > 60) return toward(w, fire.s.x, fire.s.y, false);
    return { x: 0, y: 0, sprint: false };
  }
  if (!nearestStructure(w, 'campfire')) {
    if (s.inventory.wood >= 8 && s.inventory.stone >= 5) {
      w.tryBuild('campfire');
      return { x: 0, y: 0, sprint: false };
    }
    const need = s.inventory.wood < 8 ? ['tree'] : ['rock'];
    const t = nearestNode(w, need);
    if (t && t.d < 130) {
      w.clickAt(t.node.x, t.node.y);
      return { x: 0, y: 0, sprint: false };
    }
    if (t) return toward(w, t.node.x, t.node.y, true);
  }
  return { x: 0, y: 0, sprint: false };
}

function scenarioFireIdle(seed) {
  const { w, log, bad, emberMarks, healthMarks } = run(seed, botBuildFireThenIdle, 400);
  const s = w.state;
  console.log(`\n[S2 fire-idle seed=${seed}] outcome=${s.outcome} elapsed=${Math.round(s.elapsed)}s day=${s.day} phase=${s.phase} hp=${Math.round(s.meters.health)} ember=${Math.round(s.meters.ember)} hunger=${Math.round(s.meters.hunger)} nightsSurvived=${s.nightsSurvived}`);
  console.log('  marks:', JSON.stringify({ ember: emberMarks, hp: healthMarks }));
  if (bad) console.log('  INVARIANT FAIL:', bad);
  // Fire-idle still survives night 1 — but no longer untouched: sanity should
  // have crashed at the fire while the wolves circled (see the dawn line).
  const dawnLine = log.find((l) => l.startsWith('t=160s day1 dawn'));
  const dawnSanity = dawnLine ? Number(/sanity=(\d+)/.exec(dawnLine)[1]) : null;
  console.log(`  dawn day1 sanity=${dawnSanity}`);
  check(s.nightsSurvived >= 1, `S2 seed ${seed}: survives night 1 standing at the fire (nights=${s.nightsSurvived}, outcome=${s.outcome})`);
  check(dawnSanity !== null && dawnSanity < 60, `S2 seed ${seed}: fire-idle comes out of night 1 with sanity crashed (dawn sanity=${dawnSanity})`);
  check(!bad, `S2 seed ${seed}: no invariant violations`);
  return s;
}

// ---- Scenario S3: ember unfed pacing (measured on the fire-idle run,
// which survives night 1; a fully passive run dies before dawn) -----------
function scenarioEmber(seed) {
  const { emberMarks } = run(seed, botBuildFireThenIdle, 400);
  console.log(`\n[S3 ember-unfed seed=${seed}]`, JSON.stringify(emberMarks));
  const dusk = emberMarks['day1 dusk'];
  const night = emberMarks['day1 night'];
  const dawn = emberMarks['day1 dawn'];
  check(dusk !== undefined && dusk >= 45, `S3: ember at nightfall >=45 (got ${dusk})`);
  check(night !== undefined && night > 0, `S3: ember still lit at night start (got ${night})`);
  check(dawn !== undefined && dawn > 0, `S3: ember still lit at dawn after night 1 unfed (got ${dawn})`);
  return emberMarks;
}

function nearestCloud(w) {
  const p = w.state.player;
  let best = null;
  let bestD = Infinity;
  for (const c of w.state.clouds) {
    const d = dist(p.x, p.y, c.x, c.y);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best ? { cloud: best, d: bestD } : null;
}

/** Nearest ordinary wolf still in its dusk stare (standing still, 7 s). */
function nearestStarer(w) {
  const p = w.state.player;
  let best = null;
  let bestD = Infinity;
  for (const wolf of w.state.wolves) {
    if (wolf.kind !== 'wolf' || wolf.mode !== 'stare') continue;
    const d = dist(p.x, p.y, wolf.x, wolf.y);
    if (d < bestD) { bestD = d; best = wolf; }
  }
  return best ? { wolf: best, d: bestD } : null;
}

// ---- Scenario S4: full win-path bot -----------------------------------------
function makeWinBot() {
  let target = null; // {kind:'node'|'stone'|'fire'|'bench'|'wait', x, y}
  return function winBot(w) {
    const s = w.state;
    const p = s.player;
    const inv = s.inventory;
    if (s.outcome) return { x: 0, y: 0, sprint: false };

    // Spend talent points as they come: Hardy (+20 max HP) first, then
    // Sharp Edge (+8 attack), then Keen Eye (+1 gather) — Batch 2's
    // monsters are tuned for a keeper who uses them.
    if (s.talentPoints > 0) {
      if (!s.talents.hardy) w.buyTalent('hardy');
      else if (!s.talents.sharp) w.buyTalent('sharp');
      else if (!s.talents.keen) w.buyTalent('keen');
    }

    // (Bow crafting lives in the day-section errands below, after the
    // cloak: a top-of-bot shortcut here once spent the fibre the cloak
    // needed, the moment the bot walked within bench range.)


    // Eat when hungry, cook when possible — and cook when hurt, too: a meal
    // heals +12, which is what carries a long night fight at the fire.
    if (s.meters.hunger < 55 && inv.berries >= 1) w.eatBerry();
    const fire = nearestStructure(w, 'campfire');
    if (s.meters.hunger < 65 && inv.berries >= 2 && fire && fire.d < 170) w.cookMeal();
    // Cook when hurt, but keep 2 berries in reserve — they are also the
    // befriending currency for the dusk stare (or cook with meat instead).
    if (s.meters.health < 80 && fire && fire.d < 170
      && (inv.berries >= 4 || (inv.berries < 2 && inv.meat >= 1))) w.cookMeal();
    // Feed the Ember, but never below the wood the next build needs: the
    // campfire (8), the bench (10), the hatchet (6), then the signal (16).
    // Stones need Ember >= 50 to read, so feeding is free while reading them.
    let reserve = 0;
    if (!fire) reserve = 8;
    else if (!nearestStructure(w, 'bench')) reserve = 10;
    else if (!s.tools.hatchet) reserve = 6;
    else if (!s.signalBuilt && s.stonesRead >= 3) reserve = 16;
    else if (!s.signalBuilt) reserve = 2; // keep 2 wood to feed at the stones
    else if (!s.tools.bow && inv.root >= 2 && inv.fibre >= 4) reserve = 2; // keep 2 wood for the bow
    // The signal cannot be built until the Alpha is driven off (night 2),
    // and a starved Ember shrinks the fire ring to 120 — at that ring a
    // keeper standing 110 px from the fire is in bite range of the whole
    // pack. So while the Ember is under 50, feed it down to a 2-wood
    // reserve instead of hoarding 16 for the signal: signal wood is
    // re-gathered on day 3, a dead keeper gathers nothing. (Seeds 2/6
    // entered dusk on Ember ~27/40 with 16 wood banked and never fed.)
    const feedReserve = (!s.signalBuilt && s.stonesRead >= 3 && s.meters.ember < 50) ? 2 : reserve;
    if (s.meters.ember < 30 && inv.wood > feedReserve) w.feedEmber();
    else if (s.meters.ember < 55 && inv.wood > feedReserve + 6) w.feedEmber();

    const hostile = nearestHostile(w);
    const night = s.phase === 'night' || s.phase === 'dusk';

    // Swap weapons to fit the threat: the hatchet comes back the moment
    // anything is in melee range (a bow swing is no way to fight a wolf
    // wave); the bow only comes out for a Spitter at range.
    if (hostile && s.tools.bow) {
      let closeThreat = false;
      for (const wolf of s.wolves) {
        if (!wolf.tamed && dist(p.x, p.y, wolf.x, wolf.y) <= 140) { closeThreat = true; break; }
      }
      if (s.weapon === 'bow' && closeThreat && s.tools.hatchet) {
        w.tryCraft('hatchet'); // already owned: just re-equips it
      } else if (hostile.wolf.kind === 'spitter' && hostile.d > 140 && hostile.d <= 320 && s.weapon !== 'bow') {
        w.tryCraft('bow');
      }
    }
    // A Spitter shelling from 220-300 px is the threat even when a wolf
    // or a burrowed lurker is nearer: left alone it bleeds the keeper out
    // by the fire, one 6-damage shot every 2.5 s. The bow answers it.
    const spitterFar = nearestOfKind(w, 'spitter');
    if (spitterFar && s.tools.bow && spitterFar.d > 140 && spitterFar.d <= 320 && s.weapon !== 'bow') {
      let closeThreat = false;
      for (const wolf of s.wolves) {
        if (!wolf.tamed && dist(p.x, p.y, wolf.x, wolf.y) <= 140) { closeThreat = true; break; }
      }
      if (!closeThreat) w.tryCraft('bow');
    }

    // Fight back whenever a wolf is on top of us, day or night. Only
    // ordinary wolves can be befriended — boars, moths, lurkers and
    // spitters get the axe (or the bow) instead.
    if (hostile && hostile.d < 135) {
      if (hostile.d < 130 && inv.berries >= 2 && hostile.wolf.kind === 'wolf') w.befriendWolf();
      else w.clickAt(hostile.wolf.x, hostile.wolf.y);
    }
    // With the bow, shoot a Spitter from range instead of walking into it.
    if (hostile && s.weapon === 'bow' && hostile.d > 135 && hostile.d <= 320
      && (hostile.wolf.kind === 'spitter' || hostile.wolf.kind === 'moth')) {
      w.clickAt(hostile.wolf.x, hostile.wolf.y);
    }
    // ... and the same for a Spitter that is not the nearest hostile.
    if (spitterFar && s.weapon === 'bow' && spitterFar.d > 135 && spitterFar.d <= 320) {
      w.clickAt(spitterFar.wolf.x, spitterFar.wolf.y);
    }

    // Step out of a poison cloud instead of standing in it — after the
    // fight above, so dodging never starves the fight: the click already
    // happened this tick, the move just gets the keeper out of the gas.
    const cloud = nearestCloud(w);
    if (cloud && cloud.d < 55) {
      const dx = p.x - cloud.cloud.x;
      const dy = p.y - cloud.cloud.y;
      const d = Math.hypot(dx, dy);
      if (d < 1) {
        // The cloud is exactly on the keeper (a shot locks where it stood):
        // the zero vector goes nowhere, so the keeper used to stand in the
        // gas taking 2/s. Step away from the fire — outwards, into open
        // ground. (Stepping towards the fire wedges the keeper in the
        // pocket between the campfire and the bench, where every step is
        // blocked and the shelling never stops.)
        if (fire) {
          const fx = p.x - fire.s.x;
          const fy = p.y - fire.s.y;
          const fd = Math.hypot(fx, fy) || 1;
          return { x: fx / fd, y: fy / fd, sprint: false };
        }
        return { x: 1, y: 0, sprint: false };
      }
      return { x: dx / d, y: dy / d, sprint: false };
    }

    // Dusk stare: the wave wolves stand still for 7 s — walk up and
    // befriend one (2 berries) before the wave breaks. Only while healthy;
    // a hurt keeper stays by the fire.
    if (s.phase === 'dusk' && s.meters.health > 60 && inv.berries >= 2) {
      const starer = nearestStarer(w);
      if (starer) {
        if (starer.d < 130) w.befriendWolf();
        else return toward(w, starer.wolf.x, starer.wolf.y, true);
      }
    }

    // Night: hug the fire, befriend or fight what comes close — and hunt
    // the wolves circling the fire ring, so their nearby drain on sanity
    // ends. A Spitter with no bow to answer it is walked down once night
    // has started, and a Lurker cannot breach by the fire.
    if (night) {
      if (fire) {
        // No bow yet: a Spitter shelling from 220-300 bleeds the keeper out
        // (6 damage every 2.5 s, plus the cloud it leaves) while the keeper
        // just stands at the fire. Walk it down instead — it flees at 170,
        // the keeper walks at 230, and two hatchet swings kill it. Only
        // when nothing is in melee range, only while healthy enough
        // that the walk out is not a suicide run — and only once night has
        // properly started: chasing one at dusk runs the keeper out of the
        // fire ring just as the wave spawns (seeds 1/3/6 died that way).
        const spitter = nearestOfKind(w, 'spitter');
        if (spitter && s.phase === 'night' && !s.tools.bow && spitter.d > 135 && spitter.d <= 320
          && !(hostile && hostile.d < 140) && s.meters.health > 45) {
          return toward(w, spitter.wolf.x, spitter.wolf.y, false);
        }
        // Hunt what circles just outside swing range: wolves and the Alpha
        // out to 280, and — once night has started — wisps/moths just past
        // it: a wisp hovers ~148 px off a fire-hugging keeper, draining
        // sanity, and never comes closer.
        if (hostile && hostile.d > 135 && s.meters.health > 45
          && (((hostile.wolf.kind === 'wolf' || hostile.wolf.kind === 'alpha') && hostile.d < 280)
            || (s.phase === 'night' && (hostile.wolf.kind === 'wisp' || hostile.wolf.kind === 'moth') && hostile.d < 175))) {
          return toward(w, hostile.wolf.x, hostile.wolf.y, false);
        }
        // Hug the fire: at 42-45 px from it, even a 120 px fire ring keeps
        // wolves 75+ px off (bite range 70) while they stay inside swing
        // range (140). Standing 110 px out — the old spot — puts the keeper
        // in bite range of the whole pack the moment the Ember drops and
        // the ring shrinks to 120 (seeds 2/6 died that way on night 2).
        if (fire.d > 45) return toward(w, fire.s.x, fire.s.y, false);
        return { x: 0, y: 0, sprint: false };
      }
      return { x: 0, y: 0, sprint: false };
    }

    // Day: build first (hunger is not yet urgent); berries only when low
    // and a bush is actually standing.
    if (inv.berries < 2 && s.meters.hunger < 80 && nearestNode(w, ['bush'])) return gatherToward(w, 'bush');

    // Day: build order campfire -> bench -> hatchet.
    if (!fire) {
      if (inv.wood >= 8 && inv.stone >= 5) { w.tryBuild('campfire'); return { x: 0, y: 0, sprint: false }; }
      return gatherToward(w, inv.wood < 8 ? 'tree' : 'rock');
    }
    const bench = nearestStructure(w, 'bench');
    if (!bench) {
      if (inv.wood >= 10 && inv.stone >= 6) { w.tryBuild('bench'); return { x: 0, y: 0, sprint: false }; }
      return gatherToward(w, inv.wood < 10 ? 'tree' : 'rock');
    }
    if (!s.tools.hatchet) {
      // Gather first, wherever the resources are; only walk to the bench
      // once the materials are in hand (walking to the bench on every tick
      // while gathering oscillates around the 140 px craft range).
      if (inv.wood >= 6 && inv.stone >= 4) {
        if (bench.d < 140) { w.tryCraft('hatchet'); return { x: 0, y: 0, sprint: false }; }
        return toward(w, bench.s.x, bench.s.y, true);
      }
      return gatherToward(w, inv.wood < 6 ? 'tree' : 'rock');
    }
    // Thorn Cloak errand: once a Grey Pelt is in hand, get the cloak before
    // anything else spends the stone — gather what is missing, then craft
    // it at the bench. -3 on every bite is what carries the final wave.
    if (!s.tools.cloak && inv.pelt >= 1) {
      if (inv.fibre < 6) return gatherToward(w, 'bush');
      if (inv.stone < 2) return gatherToward(w, 'rock');
      const b = nearestStructure(w, 'bench');
      if (b) {
        if (b.d < 140) { w.tryCraft('cloak'); return { x: 0, y: 0, sprint: false }; }
        return toward(w, b.s.x, b.s.y, true);
      }
    }
    // Thorn Bow errand: once lurker roots are in hand, detour to the bench
    // and craft it — the bow is the answer to Spitters at range.
    if (!s.tools.bow && inv.root >= 2 && inv.fibre >= 4 && inv.wood >= 2) {
      const b = nearestStructure(w, 'bench');
      if (b) {
        if (b.d < 140) { w.tryCraft('bow'); return { x: 0, y: 0, sprint: false }; }
        return toward(w, b.s.x, b.s.y, true);
      }
    }
    // Signal: read 3 stones, then build it — but only once the Grey Alpha
    // has been driven off (the build refuses until then, so just wait).
    if (!s.signalBuilt) {
      if (s.stonesRead >= 3) {
        if (inv.wood >= 16 && inv.stone >= 8) {
          const r = w.tryBuild('signal');
          if (r.result === 'built') return { x: 0, y: 0, sprint: false };
          // The Alpha has not been driven off yet (night 2): wait by the
          // fire, but chase off anything shelling us from range — a
          // Spitter at 250 px will poison a keeper who just stands there.
          if (hostile && hostile.d < 320 && s.meters.health > 45) {
            return toward(w, hostile.wolf.x, hostile.wolf.y, false);
          }
          if (fire && fire.d > 110) return toward(w, fire.s.x, fire.s.y, false);
          return { x: 0, y: 0, sprint: false };
        }
        return gatherToward(w, inv.wood < 16 ? 'tree' : 'rock');
      }
      const stone = nearestUnreadStone(w);
      if (stone) {
        if (stone.d < 85) {
          const r = w.clickAt(stone.stone.x, stone.stone.y);
          if (r.result === 'too-dim') {
            if (inv.wood >= 1) w.feedEmber();
            else return gatherToward(w, 'tree'); // no wood to feed: go chop
          }
          return { x: 0, y: 0, sprint: false };
        }
        return toward(w, stone.stone.x, stone.stone.y, true);
      }
    }
    // After the signal is built, keep the Ember fed first (a starved Ember
    // shrinks the fire ring and crashes sanity), then stockpile berries
    // — 8, so 2 stay in reserve for befriending at the dusk stare —
    // and wait by the fire.
    if (s.meters.ember < 40 && inv.wood < 3) return gatherToward(w, 'tree');
    if (inv.berries < 8) return gatherToward(w, 'bush');
    if (fire && fire.d > 90) return toward(w, fire.s.x, fire.s.y, false);
    return { x: 0, y: 0, sprint: false };
  };

  function gatherToward(w, kind) {
    const t = nearestNode(w, [kind]);
    if (!t) return { x: 0, y: 0, sprint: false };
    if (t.d < 130) {
      w.clickAt(t.node.x, t.node.y);
      return { x: 0, y: 0, sprint: false };
    }
    return toward(w, t.node.x, t.node.y, true);
  }

  function nearestUnreadStone(w) {
    const p = w.state.player;
    let best = null;
    let bestD = Infinity;
    for (const st of w.state.stones) {
      if (st.read) continue;
      const d = dist(p.x, p.y, st.x, st.y);
      if (d < bestD) { bestD = d; best = st; }
    }
    return best ? { stone: best, d: bestD } : null;
  }
}

function scenarioWin(seed) {
  const t0 = Date.now();
  const { w, log, bad } = run(seed, makeWinBot(), 900);
  const s = w.state;
  const ms = Date.now() - t0;
  console.log(`\n[S4 win-bot seed=${seed}] outcome=${s.outcome} reason=${s.outcomeReason} elapsed=${Math.round(s.elapsed)}s day=${s.day} score=${s.score} stones=${s.stonesRead}/5 friends=${s.friends} goals=${s.summary.goalsDone}/8 hp=${Math.round(s.meters.health)} ember=${Math.round(s.meters.ember)} inv=${JSON.stringify(s.inventory)} tools=${JSON.stringify(s.tools)} (${ms}ms sim)`);
  console.log('  timeline:', log.join(' | '));
  if (bad) console.log('  INVARIANT FAIL:', bad);
  check(s.outcome === 'won', `S4 seed ${seed}: win-path bot is rescued (got ${s.outcome}/${s.outcomeReason})`);
  check(!bad, `S4 seed ${seed}: no invariant violations`);
  return s;
}

// ---- Scenario S5: determinism ----------------------------------------------
function scenarioDeterminism() {
  const a = run(7, makeWinBot(), 400);
  const b = run(7, makeWinBot(), 400);
  const da = digest(a.w.state);
  const db = digest(b.w.state);
  console.log(`\n[S5 determinism] run A: ${da}`);
  console.log(`                 run B: ${db}`);
  check(da === db, 'S5: identical seed + identical inputs -> identical final state');
}

// ---- Scenario S6: click accuracy / remote-stone exploit ---------------------
function scenarioClicks() {
  // Round-trip: world -> screen -> world is exact (player-centred camera).
  const player = { x: 1200, y: 1200 };
  let maxErr = 0;
  for (const [wx, wy] of [[1200, 1200], [1295, 1160], [1110, 1255], [1500, 900], [800, 1600], [2000, 400]]) {
    const scr = worldToScreen(wx, wy, player);
    const back = screenToWorld(scr.x, scr.y, player);
    maxErr = Math.max(maxErr, Math.abs(back.x - wx), Math.abs(back.y - wy));
  }
  console.log(`\n[S6 clicks] worldToScreen/screenToWorld round-trip max error: ${maxErr}`);
  check(maxErr < 1e-9, `S6: click round-trip is exact (err=${maxErr})`);

  // Remote stone read: stand at spawn, click the far stone (index 1, ~540 away).
  const w = createWorld(1);
  const stone = w.state.stones[1];
  const d = dist(w.state.player.x, w.state.player.y, stone.x, stone.y);
  const before = w.state.stonesRead;
  const r = w.clickAt(stone.x, stone.y);
  console.log(`[S6] stone ${stone.index} is ${Math.round(d)}px away; clickAt -> ${r.result}; stonesRead ${before} -> ${w.state.stonesRead}`);
  check(r.result === 'too-far' && w.state.stonesRead === before,
    `S6: distant stone cannot be read by clicking it (got ${r.result}, read=${w.state.stonesRead})`);
}

// ---- main -------------------------------------------------------------------
const only = new Set(process.argv.slice(2));
const want = (name) => only.size === 0 || only.has(name);

if (want('S1')) for (const seed of [1, 2]) scenarioPassive(seed);
if (want('S2')) for (const seed of [1, 2]) scenarioFireIdle(seed);
if (want('S3')) scenarioEmber(1);
if (want('S4')) for (const seed of [1, 2, 3, 4, 5, 6]) scenarioWin(seed);
if (want('S5')) scenarioDeterminism();
if (want('S6')) scenarioClicks();

console.log(`\n==== ${failures.length === 0 ? 'ALL SIM CHECKS PASSED' : `${failures.length} FAILURES`} ====`);
for (const f of failures) console.log(`  FAIL: ${f}`);
process.exit(failures.length === 0 ? 0 : 1);
