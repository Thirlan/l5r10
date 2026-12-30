#!/usr/bin/env node

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { log, table } from "node:console";
import process from "node:process";

const RINGS = ["Air", "Earth", "Fire", "Water", "Void"];
const ELEMENTS = RINGS.slice(0, 4);
const STRATEGIES = ["Empower Attack", "Empower Defense", "Probe", "Reposition"];
const OPPOSITE = { Air: "Earth", Earth: "Air", Fire: "Water", Water: "Fire" };
const SCHOOLS = [
  ["Crab", "Kuni", "Earth", "Air"],
  ["Crane", "Asahina", "Air", "Fire"],
  ["Dragon", "Agasha", "Fire", "Water"],
  ["Lion", "Kitsu", "Water", "Fire"],
  ["Scorpion", "Soshi", "Air", "Earth"],
  ["Unicorn", "Iuchi", "Water", "Fire"],
  ["Centipede", "Moshi", "Air", "Earth"],
  ["Dragonfly", "Tonbo", "Water", "Fire"],
  ["Fox", "Kitsune", "Earth", "Air"],
  ["Mantis", "Yoritomo", "Water", "Earth"],
  ["Imperial", "Seppun", "Fire", "Water"],
];
const OUTPUT_DIRECTORY = resolve("simulations/tairyu-jiai");
const OUTPUT = resolve(OUTPUT_DIRECTORY, "tairyu-jiai-output.jsonl");
const SUMMARY = resolve(OUTPUT_DIRECTORY, "tairyu-jiai-summary.json");
const runArgument = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : Number(process.argv[index + 1]);
};
const runs = runArgument("--runs", 10_000);
let seed = runArgument("--seed", 20_260_930);

function random() {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
  return seed / 4_294_967_296;
}

function randomItem(items) {
  return items[Math.floor(random() * items.length)];
}

function rollDie(rerollOnes = false) {
  let total = 0;
  let die;
  do {
    die = 1 + Math.floor(random() * 10);
    if (rerollOnes && die === 1) continue;
    total += die;
  } while (die === 10 || (rerollOnes && die === 1));
  return total;
}

function roll(number, kept, rerollOnes = false) {
  const dice = Array.from({ length: Math.max(0, number) }, () => rollDie(rerollOnes)).sort((a, b) => b - a);
  return dice.slice(0, Math.max(0, kept)).reduce((sum, value) => sum + value, 0);
}

function ringValues(affinity, deficiency) {
  return Object.fromEntries(RINGS.map((ring) => [
    ring,
    ring === affinity ? 4 : ring === deficiency ? 2 : 3,
  ]));
}

function makeRoster() {
  const roster = SCHOOLS.map(([clan, school, affinity, deficiency]) => ({
    id: `${clan}-${affinity}`,
    clan,
    school,
    affinity,
    deficiency,
    rings: ringValues(affinity, deficiency),
    stealth: Math.floor(random() * 4),
    ishiken: false,
  }));
  for (const affinity of RINGS) {
    const deficiency = OPPOSITE[affinity] ?? null;
    roster.push({
      id: `Phoenix-${affinity}`,
      clan: "Phoenix",
      school: "Isawa",
      affinity,
      deficiency,
      rings: ringValues(affinity, deficiency),
      stealth: Math.floor(random() * 4),
      ishiken: affinity === "Void",
    });
  }
  return roster;
}

function makeFighter(spec) {
  return {
    ...spec,
    defense: 3,
    slots: { ...spec.rings },
    voidPoints: spec.rings.Void,
    forced: false,
    seenRing: null,
  };
}

function paySlots(person, action, apply = false) {
  const slots = { ...person.slots };
  const costs = action.attackRing === action.defendRing
    ? [[action.attackRing, 3]]
    : [[action.attackRing, 1], [action.defendRing, 1]];
  for (const [ring, count] of costs) {
    const own = Math.min(slots[ring], count);
    slots[ring] -= own;
    slots.Void -= count - own;
  }
  const valid = Object.values(slots).every((value) => value >= 0);
  if (valid && apply) person.slots = slots;
  return valid;
}

function legalActions(person) {
  const actions = [];
  const rings = person.ishiken ? RINGS : ELEMENTS;
  for (const attackRing of rings) {
    for (const defendRing of rings) {
      if (person.forced && attackRing !== defendRing) continue;
      for (const strategy of person.forced ? ["Empower Defense"] : STRATEGIES) {
        for (let attackDice = 0; attackDice <= 3; attackDice++) {
          const shifts = strategy === "Reposition" ? [-1, 1] : [0];
          const airChoices = [attackRing, defendRing].includes("Air") ? [false, true] : [false];
          for (const reposition of shifts) {
            for (const useAir of airChoices) {
              const action = {
                attackRing,
                defendRing,
                strategy,
                attackDice,
                defenseDice: 3 - attackDice,
                reposition,
                useAir,
              };
              if (paySlots(person, action)) actions.push(action);
            }
          }
        }
      }
    }
  }
  return actions;
}

const actionName = (action) =>
  `${action.attackRing}/${action.defendRing}/${action.strategy}/A${action.attackDice}D${action.defenseDice}` +
  `/R${action.reposition}/Air${action.useAir ? "Y" : "N"}`;
const learning = new Map();

function chooseAction(person) {
  const actions = legalActions(person);
  if (!actions.length) return null;
  if (random() < 0.08) {
    const action = randomItem(actions);
    return { action, key: `${person.id}|${person.seenRing ?? "hidden"}|${actionName(action)}` };
  }
  let best = [];
  let bestScore = -1;
  const seen = person.seenRing ?? "hidden";
  for (const action of actions) {
    const key = `${person.id}|${seen}|${actionName(action)}`;
    const record = learning.get(key) ?? { tries: 0, reward: 0 };
    const score = record.tries === 0
      ? 1.25
      : record.reward / record.tries + Math.sqrt(Math.log(record.tries + 2) / record.tries);
    if (score > bestScore) [best, bestScore] = [[action], score];
    else if (score === bestScore) best.push(action);
  }
  const action = randomItem(best);
  return { action, key: `${person.id}|${seen}|${actionName(action)}` };
}

function applyAir(left, right) {
  const leftAir = left.useAir && [left.attackRing, left.defendRing].includes("Air");
  const rightAir = right.useAir && [right.attackRing, right.defendRing].includes("Air");
  if (!leftAir && !rightAir) return;
  if (leftAir && rightAir) {
    const leftWins = left.airRank !== right.airRank
      ? left.airRank > right.airRank
      : random() < 0.5;
    if (leftWins) [right.attackRing, right.defendRing] = [right.defendRing, right.attackRing];
    else [left.attackRing, left.defendRing] = [left.defendRing, left.attackRing];
  } else if (leftAir) {
    [right.attackRing, right.defendRing] = [right.defendRing, right.attackRing];
  } else {
    [left.attackRing, left.defendRing] = [left.defendRing, left.attackRing];
  }
}

function rollAction(person, action) {
  const attackAffinity = person.affinity === action.attackRing ? 1 : 0;
  const defenseAffinity = person.affinity === action.defendRing ? 1 : 0;
  const attackDeficiency = person.deficiency === action.attackRing ? 1 : 0;
  const defenseDeficiency = person.deficiency === action.defendRing ? 1 : 0;
  let attackNumber = person.rings[action.attackRing] + action.attackDice + attackAffinity - attackDeficiency;
  let defenseNumber = person.rings[action.defendRing] + action.defenseDice + defenseAffinity - defenseDeficiency;
  let attackKept = person.rings[action.attackRing];
  let defenseKept = person.rings[action.defendRing];
  if (OPPOSITE[action.attackRing] === action.enemyDefense) attackKept--;
  if (OPPOSITE[action.defendRing] === action.enemyAttack) defenseKept--;
  const spend = person.voidPoints;
  if (spend > 0) {
    attackNumber++;
    person.voidPoints--;
  }
  if (person.voidPoints > 0) {
    defenseNumber++;
    person.voidPoints--;
  }
  const attackTotal = action.strategy === "Empower Attack" ? 5 : action.strategy === "Empower Defense" ? -5 : action.strategy === "Reposition" ? -5 : 0;
  const defenseTotal = action.strategy === "Empower Defense" ? 5 : action.strategy === "Empower Attack" ? -5 : action.strategy === "Reposition" ? -5 : 0;
  const attack = roll(attackNumber, attackKept, action.attackRing === "Fire") + attackTotal;
  const defense = roll(defenseNumber, defenseKept) + defenseTotal;
  return { attack, defense, attackNumber, defenseNumber, voidSpent: spend - person.voidPoints };
}

function probe(prober, target) {
  const proberRoll = roll(3 + prober.rings.Void, prober.rings.Void);
  const targetRoll = roll(target.stealth + target.rings.Fire, target.rings.Fire);
  return { success: proberRoll > targetRoll, proberRoll, targetRoll };
}

function resolveDuel(leftSpec, rightSpec) {
  const left = makeFighter(leftSpec);
  const right = makeFighter(rightSpec);
  const records = { [left.id]: [], [right.id]: [] };
  const history = [];
  let winner = "Draw";
  for (let round = 1; round <= 20; round++) {
    let leftChoice;
    let rightChoice;
    if (left.seenRing) {
      rightChoice = chooseAction(right);
      leftChoice = rightChoice && chooseAction(left);
    } else if (right.seenRing) {
      leftChoice = chooseAction(left);
      rightChoice = leftChoice && chooseAction(right);
    } else {
      leftChoice = chooseAction(left);
      rightChoice = chooseAction(right);
    }
    if (!leftChoice || !rightChoice) {
      winner = !leftChoice && !rightChoice ? "Draw" : !leftChoice ? right.id : left.id;
      break;
    }
    const leftAction = { ...leftChoice.action, airRank: left.rings.Air };
    const rightAction = { ...rightChoice.action, airRank: right.rings.Air };
    records[left.id].push(leftChoice.key);
    records[right.id].push(rightChoice.key);
    paySlots(left, leftAction, true);
    paySlots(right, rightAction, true);
    left.forced = false;
    right.forced = false;
    const revealedVoid = [leftAction.attackRing, leftAction.defendRing, rightAction.attackRing, rightAction.defendRing].includes("Void");
    if (!revealedVoid) applyAir(leftAction, rightAction);
    leftAction.enemyDefense = rightAction.defendRing;
    leftAction.enemyAttack = rightAction.attackRing;
    rightAction.enemyDefense = leftAction.defendRing;
    rightAction.enemyAttack = leftAction.attackRing;
    const voidCancel = [leftAction.attackRing, leftAction.defendRing, rightAction.attackRing, rightAction.defendRing].includes("Void");
    const reposition = leftAction.reposition + rightAction.reposition;
    left.defense += reposition;
    right.defense += reposition;
    const leftRoll = rollAction(left, leftAction);
    const rightRoll = rollAction(right, rightAction);
    const rightHits = rightRoll.attack > leftRoll.defense;
    const leftHits = leftRoll.attack > rightRoll.defense;
    let leftDamage = 0;
    let rightDamage = 0;
    if (leftHits) {
      leftDamage = 2 + (left.affinity === leftAction.attackRing ? 1 : 0) - (left.deficiency === leftAction.attackRing ? 1 : 0);
      const margin = leftRoll.attack - rightRoll.defense;
      if (!voidCancel && leftAction.attackRing === "Fire") {
        if (margin > 5) leftDamage++;
        if (margin > 10) {
          leftDamage++;
          left.defense--;
        }
      }
      right.defense -= leftDamage;
      if (!voidCancel && leftAction.attackRing === "Water") right.forced = true;
    }
    if (rightHits) {
      rightDamage = 2 + (right.affinity === rightAction.attackRing ? 1 : 0) - (right.deficiency === rightAction.attackRing ? 1 : 0);
      const margin = rightRoll.attack - leftRoll.defense;
      if (!voidCancel && rightAction.attackRing === "Fire") {
        if (margin > 5) rightDamage++;
        if (margin > 10) {
          rightDamage++;
          right.defense--;
        }
      }
      left.defense -= rightDamage;
      if (!voidCancel && rightAction.attackRing === "Water") left.forced = true;
    }
    if (!voidCancel) {
      if (leftAction.attackRing === "Earth" && leftHits) left.defense++;
      if (leftAction.defendRing === "Earth" && !rightHits) left.defense++;
      if (rightAction.attackRing === "Earth" && rightHits) right.defense++;
      if (rightAction.defendRing === "Earth" && !leftHits) right.defense++;
      if (leftAction.defendRing === "Water" && !rightHits) left.defense++;
      if (rightAction.defendRing === "Water" && !leftHits) right.defense++;
    }
    const leftBlood = left.defense < 0 ? roll(-left.defense, -left.defense) : 0;
    const rightBlood = right.defense < 0 ? roll(-right.defense, -right.defense) : 0;
    const leftProbe = leftAction.strategy === "Probe" ? probe(left, right) : null;
    const rightProbe = rightAction.strategy === "Probe" ? probe(right, left) : null;
    left.seenRing = leftProbe?.success ? rightAction.attackRing : null;
    right.seenRing = rightProbe?.success ? leftAction.attackRing : null;
    history.push({
      round,
      left: { ...leftAction, ...leftRoll, hits: leftHits, defense: left.defense },
      right: { ...rightAction, ...rightRoll, hits: rightHits, defense: right.defense },
      damagePoints: { left: leftDamage, right: rightDamage },
      bloodDamage: { left: leftBlood, right: rightBlood },
      probes: { left: leftProbe, right: rightProbe },
    });
    if (leftBlood > 0 || rightBlood > 0) {
      winner = leftBlood > 0 && rightBlood > 0 ? "Draw" : leftBlood > 0 ? right.id : left.id;
      break;
    }
  }
  const reward = {
    [left.id]: winner === left.id ? 1 : winner === "Draw" ? 0.5 : 0,
    [right.id]: winner === right.id ? 1 : winner === "Draw" ? 0.5 : 0,
  };
  for (const [id, keys] of Object.entries(records)) {
    for (const key of keys) {
      const record = learning.get(key) ?? { tries: 0, reward: 0 };
      record.tries++;
      record.reward += reward[id];
      learning.set(key, record);
    }
  }
  return { left: left.id, right: right.id, winner, rounds: history, leftStealth: left.stealth, rightStealth: right.stealth };
}

const roster = makeRoster();
const pairs = roster.flatMap((left, index) => roster.slice(index + 1).map((right) => [left, right]));
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, "");
const totals = Object.fromEntries(roster.map((person) => [person.id, { wins: 0, draws: 0, losses: 0 }]));
for (let run = 1; run <= runs; run++) {
  let [left, right] = pairs[(run - 1) % pairs.length];
  if (random() < 0.5) [left, right] = [right, left];
  const result = resolveDuel(left, right);
  appendFileSync(OUTPUT, `${JSON.stringify({ run, ...result })}\n`);
  for (const person of [left, right]) {
    if (result.winner === "Draw") totals[person.id].draws++;
    else if (result.winner === person.id) totals[person.id].wins++;
    else totals[person.id].losses++;
  }
}

const strategies = roster.map((person) => {
  const confidence = (value) => {
    const z = 1.96;
    const center = value.rate + z ** 2 / (2 * value.tries);
    const margin = z * Math.sqrt(value.rate * (1 - value.rate) / value.tries
      + z ** 2 / (4 * value.tries ** 2));
    return (center - margin) / (1 + z ** 2 / value.tries);
  };
  const optimalActions = [...learning]
    .filter(([key]) => key.startsWith(`${person.id}|`))
    .map(([key, value]) => ({
      action: key.split("|").slice(2).join(" / "),
      tries: value.tries,
      reward: value.reward,
      rate: value.reward / value.tries,
    }))
    .filter((value) => value.tries >= 10)
    .map((value) => ({ ...value, confidence: confidence(value) }))
    .sort((a, b) => b.confidence - a.confidence || b.tries - a.tries)
    .slice(0, 5);
  return { id: person.id, ...person.rings, affinity: person.affinity, deficiency: person.deficiency,
    stealth: person.stealth, record: totals[person.id], optimalActions };
});
writeFileSync(SUMMARY, `${JSON.stringify({ runs, roster, strategies }, null, 2)}\n`);
log(`Completed ${runs} duels across ${pairs.length} matchups.`);
log(`Results: ${OUTPUT}`);
log(`Summary: ${SUMMARY}`);
table(strategies.map(({ id, record, optimalActions }) => ({
  fighter: id,
  wins: record.wins,
  draws: record.draws,
  losses: record.losses,
  best: optimalActions[0]?.action ?? "insufficient data",
  rate: optimalActions[0]?.rate.toFixed(3) ?? "n/a",
})));
