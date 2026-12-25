// S19 setup search. Specialist rankings only diversify the proposals; no local
// rating, formation multiplier or heuristic is a forecast. The Step engine is
// the only scoring oracle, against a specific opponent and unchanged boosts.
export const STEP_SEARCH_VERSION = 's19-adaptive-v3';
export const STEP_ENGINE_VERSION = 'v2.1.1';
export const STEP_FORMATION_SLOTS = Object.freeze({
  Pyramid: ['GK', 'DF', 'DF', 'MF', 'FW'], Diamond: ['GK', 'DF', 'MF', 'MF', 'FW'],
  Y: ['GK', 'DF', 'MF', 'FW', 'FW'], Box: ['GK', 'DF', 'DF', 'FW', 'FW'],
});
const FORMATION_KEYS = Object.keys(STEP_FORMATION_SLOTS);
const CORE = ['GKP', 'DEF', 'SPD', 'CTL', 'ATT', 'AGG', 'WRT', 'FIN', 'HDG', 'TEC', 'CMP', 'TCK'];
const SPECIALISTS = ['dribbling', 'passing', 'crossing', 'pace', 'strength', 'interceptions', 'positioning', 'marking', 'shot_power', 'gk_reflexes', 'gk_handling', 'gk_one_on_one'];
const POSITIONS = ['GK', 'DF', 'MF', 'FW'];
const ROLE = ['', 'captain', 'target_man', 'playmaker', 'ball_winner'];
const PRESS = ['medium', 'low', 'high'];
const TEMPO = ['normal', 'slow', 'fast'];
const LINE = ['normal', 'deep', 'high'];
const TACTICS = PRESS.flatMap(press => TEMPO.flatMap(tempo => LINE.map(lineHeight => ({ press, tempo, lineHeight }))));
const NEUTRAL = TACTICS[0];
// Independent specialist axes; not weights or official contest formulae.
const PROFILES = {
  GK: ['gk_reflexes', 'gk_handling', 'gk_one_on_one', 'GKP', 'overall_rating'],
  DF: ['marking', 'pace', 'TCK', 'interceptions', 'strength', 'passing', 'WRT', 'overall_rating'],
  MF: ['passing', 'crossing', 'dribbling', 'interceptions', 'TCK', 'WRT', 'shot_power', 'overall_rating'],
  FW: ['FIN', 'pace', 'dribbling', 'positioning', 'HDG', 'strength', 'CMP', 'shot_power', 'overall_rating'],
};
const rating = value => Number.isInteger(value) && value > 0 && value <= 100;
const id = player => String(player.id);
const asset = player => String(player.assetId ?? player.id);
const compareId = (a, b) => id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0;
const stat = (player, key) => key === 'overall_rating' ? player.overall_rating : player.stats[key];
const validId = value => (typeof value === 'string' && value.trim() !== '') || (Number.isSafeInteger(value) && value > 0);
const requireThat = (condition, message) => { if (!condition) throw new TypeError(message); };
function checkContext({ season, model = 'steps', engineVersion, catalogGeneration }) {
  requireThat(season === 19 && model === 'steps' && engineVersion === STEP_ENGINE_VERSION, 'Unsupported Step search engine version or season.');
  requireThat(typeof catalogGeneration === 'string' && catalogGeneration.trim() !== '', 'An authoritative catalog generation is required.');
}
function checkPlayer(player, catalogGeneration) {
  requireThat(player && validId(player.id) && validId(player.assetId ?? player.id), 'Invalid player identity.');
  requireThat(player.catalogSeason === 19 && player.catalogGeneration === catalogGeneration, `Invalid catalog generation for ${id(player)}.`);
  requireThat(POSITIONS.includes(player.pos) && Array.isArray(player.positions) && player.positions.length > 0 && player.positions.includes(player.pos) && player.positions.every(pos => POSITIONS.includes(pos)), `Invalid positions for ${id(player)}.`);
  requireThat(rating(player.overall_rating) && [...CORE, ...SPECIALISTS].every(key => rating(player.stats?.[key])), `Missing or invalid S19 ratings for ${id(player)}.`);
}
function checkSquad(squad, generation) {
  requireThat(Array.isArray(squad) && squad.length >= 5 && squad.length <= 256, 'A squad of 5–256 players is required.');
  squad.forEach(player => checkPlayer(player, generation));
  requireThat(new Set(squad.map(id)).size === squad.length && new Set(squad.map(asset)).size === squad.length, 'Duplicate squad identity.');
}
export function stepEligibleRoles(formation, pos) {
  requireThat(FORMATION_KEYS.includes(formation) && POSITIONS.includes(pos), 'Unknown formation or position.');
  return ROLE.filter(role => !role || role === 'captain' || (role === 'target_man' && pos === 'FW') ||
    (role === 'playmaker' && (pos === 'MF' || (formation === 'Box' && pos === 'DF'))) ||
    (role === 'ball_winner' && ['DF', 'MF'].includes(pos)));
}
function selectedPlayer(player, pos, slotIndex) {
  return { ...player, selectedPosition: pos, slotIndex, outOfPosition: !player.positions.includes(pos), role: '' };
}
export function validateStepSetup(setup, catalogGeneration) {
  const slots = STEP_FORMATION_SLOTS[setup?.formation];
  requireThat(slots && Array.isArray(setup.lineup) && setup.lineup.length === 5, 'A valid five-slot formation is required.');
  checkSquad(setup.lineup, catalogGeneration);
  let captains = 0;
  const offsets = {};
  setup.lineup.forEach((p, i) => {
    const pos = slots[i];
    const offset = offsets[pos] ?? 0;
    requireThat(p.selectedPosition === pos && p.slotIndex === offset, 'Players must be ordered by formation slot, including left and right.');
    offsets[pos] = offset + 1;
    requireThat(stepEligibleRoles(setup.formation, pos).includes(p.role ?? ''), 'Invalid role for selected slot.');
    if (p.role === 'captain') captains++;
  });
  requireThat(captains <= 1, 'Only one captain is permitted.');
  const { press, tempo, lineHeight, setPieceTaker } = setup.tactics ?? {};
  requireThat(PRESS.includes(press) && TEMPO.includes(tempo) && LINE.includes(lineHeight), 'Unknown tactic setting.');
  requireThat(typeof setPieceTaker === 'string' && (setPieceTaker === '' || setup.lineup.slice(1).some(p => id(p) === setPieceTaker)), 'Set-piece taker must be a selected outfield player or blank.');
  return setup;
}
// Candidate identity deliberately keeps slot order, role and the blank taker.
// Never use this alone for a result cache: opponent, stats, boosts, trial budget
// and oracle context (version/season/generation plus seed) also belong in it.
export function stepSetupIdentity(setup) {
  return JSON.stringify([STEP_SEARCH_VERSION, setup.formation, setup.lineup.map(p => [id(p), asset(p), p.selectedPosition, p.slotIndex, p.role ?? '']), setup.tactics.press, setup.tactics.tempo, setup.tactics.lineHeight, setup.tactics.setPieceTaker]);
}
function checkBudget(value, min, max, name) { requireThat(Number.isSafeInteger(value) && value >= min && value <= max, `${name} outside supported bounds.`); }
const cancel = signal => { if (signal?.aborted) throw new DOMException('Step setup search cancelled.', 'AbortError'); };
function seeded(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 2 ** 32; };
}
function rankedPools(squad) {
  return Object.fromEntries(POSITIONS.map(pos => [pos, Object.fromEntries(PROFILES[pos].map(key => [key, squad.filter(p => p.positions.includes(pos)).sort((a, b) => stat(b, key) - stat(a, key) || compareId(a, b))]))]));
}
function makeLineup(formation, pools, profile, depth, signal) {
  const slots = STEP_FORMATION_SLOTS[formation];
  const offsets = {};
  const lists = slots.map((pos, index) => {
    const slotIndex = offsets[pos] ?? 0; offsets[pos] = slotIndex + 1;
    // Cycle independent axes across both flanks. A specialist is considered
    // even when his overall rating would place him outside a classic top 8.
    const keys = PROFILES[pos];
    const key = keys[(profile + slotIndex * 3) % keys.length];
    const pool = pools[pos][key];
    const offset = (depth + index * (profile % 2)) % Math.max(1, pool.length);
    return { pos, slotIndex, players: [...pool.slice(offset), ...pool.slice(0, offset)] };
  });
  const used = new Set();
  let nodes = 0;
  const walk = (index, current) => {
    cancel(signal);
    if (index === 5) return current;
    for (const player of lists[index].players) {
      if (++nodes > 2048) return null;
      if (used.has(asset(player))) continue;
      used.add(asset(player));
      const next = walk(index + 1, [...current, selectedPlayer(player, lists[index].pos, lists[index].slotIndex)]);
      used.delete(asset(player));
      if (next) return next;
    }
    return null;
  };
  return walk(0, []);
}
function mirror(formation, lineup, mask) {
  const slots = STEP_FORMATION_SLOTS[formation];
  const result = [...lineup];
  let bit = 0;
  for (let i = 0; i < 4; i++) {
    if (slots[i] !== slots[i + 1]) continue;
    if (mask & (1 << bit)) { result[i] = selectedPlayer(lineup[i + 1], slots[i], 0); result[i + 1] = selectedPlayer(lineup[i], slots[i], 1); }
    bit++;
  }
  return result;
}
function roleVariants(formation, lineup) {
  const empty = lineup.map(p => ({ ...p, role: '' }));
  const variants = [empty];
  lineup.forEach((player, i) => stepEligibleRoles(formation, player.selectedPosition).filter(Boolean).forEach(role => {
    variants.push(empty.map((p, index) => index === i ? { ...p, role } : p));
  }));
  return variants;
}
// Official role/taker attributes are used only to propose testable variants.
// They are never converted to an outcome score. The named taker is not
// always preferable in S19: auto uses a suitable specialist for each chance.
const lineupIdentity = setup => JSON.stringify([setup.formation, setup.lineup.map(p => [id(p), asset(p)])]);
const inPosition = setup => setup.lineup.every(p => p.positions.includes(p.selectedPosition));
const tacticIdentity = tactics => JSON.stringify([tactics.press, tactics.tempo, tactics.lineHeight]);
const roleValue = (role, p, formation) => {
  const s = p.stats;
  if (role === 'captain') return ((p.selectedPosition === 'GK' ? s.GKP : s.CTL) + s.CMP) / 2;
  if (role === 'target_man') return formation === 'Box' ? (s.HDG + 2 * s.strength) / 3 : (s.HDG + s.strength) / 2;
  if (role === 'playmaker') return s.passing;
  return (s.TCK + s.interceptions) / 2;
};
function specialistRoles(formation, lineup, priorities) {
  const result = lineup.map(p => ({ ...p, role: '' }));
  const occupied = new Set();
  for (const role of priorities) {
    const best = result.map((p, i) => ({ p, i })).filter(({ p, i }) => !occupied.has(i) &&
      stepEligibleRoles(formation, p.selectedPosition).includes(role))
      .sort((a, b) => roleValue(role, b.p, formation) - roleValue(role, a.p, formation) || a.i - b.i)[0];
    // Captains below neutral quality reduce both team and individual play;
    // retain a user's actual low-quality captain only in the baseline.
    if (!best || (role === 'captain' && roleValue(role, best.p, formation) <= 60)) continue;
    result[best.i].role = role;
    occupied.add(best.i);
  }
  return result;
}
const ROLE_ORDERS = [
  ['target_man', 'playmaker', 'ball_winner', 'captain'],
  ['captain', 'ball_winner', 'target_man', 'playmaker'],
  ['playmaker', 'target_man', 'captain'],
];
function takerOptions(lineup) {
  const outfield = lineup.slice(1);
  // Cover the official free-kick, penalty, corner-delivery and blended
  // attributes, plus avoid taking our best aerial target out of the box.
  const profiles = [
    p => (2 * p.stats.TEC + p.stats.shot_power) / 3,
    p => (2 * p.stats.CMP + p.stats.FIN) / 3,
    p => p.stats.crossing,
    p => (p.stats.TEC + p.stats.shot_power + p.stats.CMP + p.stats.FIN + p.stats.crossing) / 5 - (p.role === 'target_man' ? 15 : 0),
  ];
  return ['', ...new Set(profiles.map(score => id([...outfield].sort((a, b) => score(b) - score(a) || compareId(a, b))[0])))];
}
function combinedVariants(setup) {
  const { formation, lineup, tactics } = setup;
  const bundles = ROLE_ORDERS.map(order => specialistRoles(formation, lineup, order));
  const variants = [{ ...setup, lineup: lineup.map(p => ({ ...p, role: '' })), tactics: { ...tactics, setPieceTaker: '' } }];
  bundles.forEach((mixed, i) => {
    const takers = takerOptions(mixed);
    const named = takers.slice(1).find(taker => mixed.find(p => id(p) === taker)?.role !== 'target_man') || takers[1];
    const testTactics = [tactics, NEUTRAL, TACTICS[26], TACTICS[13]];
    // Exercise named, mixed-role and tactical synergy early rather than
    // consuming the entire budget on singleton roles and neutral tactics.
    variants.push({ formation, lineup: mixed, tactics: { ...testTactics[i % testTactics.length], setPieceTaker: named || '' } });
    variants.push({ formation, lineup: mixed, tactics: { ...tactics, setPieceTaker: '' } });
    for (const taker of takers.slice(1, 3)) variants.push({ formation, lineup: mixed, tactics: { ...testTactics[(i + 1) % testTactics.length], setPieceTaker: taker } });
  });
  return variants;
}

export function buildStepCandidates({ squad, maxCandidates = 256, maxLineupsPerFormation = 16, seed = 8119, baseline, signal, ...context }) {
  checkContext(context);
  checkSquad(squad, context.catalogGeneration);
  checkBudget(maxCandidates, 1, 512, 'Candidate budget'); checkBudget(maxLineupsPerFormation, 1, 64, 'Lineup budget'); checkBudget(seed, 1, 0xffffffff, 'Seed');
  cancel(signal);
  const pools = rankedPools(squad);
  const candidates = [];
  const seen = new Set();
  const add = setup => {
    if (candidates.length >= maxCandidates) return;
    validateStepSetup(setup, context.catalogGeneration);
    const key = stepSetupIdentity(setup);
    if (!seen.has(key)) { seen.add(key); candidates.push(setup); }
  };
  if (baseline) {
    validateStepSetup(baseline, context.catalogGeneration);
    requireThat(baseline.lineup.every(p => squad.some(s => id(s) === id(p) && asset(s) === asset(p))), 'Baseline players must belong to the squad.');
    // Rehydrate from the current squad, not a stale saved plan's injury or
    // rating snapshot. Keep the saved placement/role/tactics for comparison.
    add({ ...baseline, lineup: baseline.lineup.map(p => ({ ...selectedPlayer(squad.find(s => id(s) === id(p) && asset(s) === asset(p)), p.selectedPosition, p.slotIndex), role: p.role ?? '' })) });
  }
  const formations = FORMATION_KEYS.map(formation => {
    const lineups = []; const keys = new Set();
    const addLineup = lineup => {
      const key = JSON.stringify(lineup.map(id));
      if (!keys.has(key) && lineups.length < maxLineupsPerFormation) { keys.add(key); lineups.push(lineup); }
    };
    for (let pass = 0; pass < 64 && lineups.length < maxLineupsPerFormation; pass++) {
      const lineup = makeLineup(formation, pools, pass % 8, Math.floor(pass / 8), signal);
      if (!lineup) continue;
      // Explicitly exercise every lateral arrangement for the first feasible
      // lineup; later profiles get a slot before spending more capacity on
      // their mirrors, keeping a wider specialist pool in the shortlist.
      if (lineups.length === 0) {
        for (let mask = 0; mask < (formation === 'Box' ? 4 : 2); mask++) addLineup(mirror(formation, lineup, mask));
      } else {
        addLineup(lineup);
        if (pass >= 8) addLineup(mirror(formation, lineup, 1));
      }
    }
    return { formation, lineups };
  }).filter(entry => entry.lineups.length > 0);
  // Coverage pass: all feasible formations and both flanks, no assigned roles
  // or taker. Interleave specialist profiles across formations.
  for (let i = 0; i < maxLineupsPerFormation && candidates.length < maxCandidates; i++) {
    for (const { formation, lineups } of formations) {
      cancel(signal);
      if (lineups[i]) add({ formation, lineup: lineups[i], tactics: { ...NEUTRAL, setPieceTaker: '' } });
    }
  }
  // Next: diversify tactics with blank roles/taker, then explicit legal role
  // and taker combinations. Shared deterministic seed, bounded search.
  for (let i = 1; i < TACTICS.length && candidates.length < maxCandidates; i++) {
    for (const { formation, lineups } of formations) {
      cancel(signal);
      add({ formation, lineup: lineups[(i - 1) % lineups.length], tactics: { ...TACTICS[i], setPieceTaker: '' } });
    }
  }
  // Guaranteed named + mixed legal roles on varied ordered lineups even at
  // the default cap. The later adaptive pass follows match-engine evidence.
  for (let i = 0; i < 4 && candidates.length < maxCandidates; i++) {
    for (const { formation, lineups } of formations) {
      cancel(signal);
      const lineup = lineups[i % lineups.length];
      const base = { formation, lineup, tactics: { ...TACTICS[(i * 7 + 2) % TACTICS.length], setPieceTaker: '' } };
      const combined = combinedVariants(base);
      add(combined[1 + (i % Math.max(1, combined.length - 1))]);
      add(combined[1]);
    }
  }
  for (let i = 1; i < TACTICS.length && candidates.length < maxCandidates; i++) {
    for (const { formation, lineups } of formations) {
      cancel(signal);
      // Explore a role assignment independently of naming a set-piece taker.
      const lineup = lineups[(i - 1) % lineups.length];
      const variants = roleVariants(formation, lineup);
      add({ formation, lineup: variants[1 + (i - 1) % (variants.length - 1)], tactics: { ...NEUTRAL, setPieceTaker: '' } });
      add({ formation, lineup, tactics: { ...NEUTRAL, setPieceTaker: id(lineup[1 + (i - 1) % 4]) } });
      // Keep a few combined role setups alongside singleton controls. A
      // role needn't be unique except for captain; one player has one tag.
      if (i % 3 === 0) {
        let captain = false;
        const mixed = lineup.map((p, slot) => {
          const roles = stepEligibleRoles(formation, p.selectedPosition).filter(role => !captain || role !== 'captain');
          const role = roles[(i + slot) % roles.length];
          if (role === 'captain') captain = true;
          return { ...p, role };
        });
        add({ formation, lineup: mixed, tactics: { ...TACTICS[i], setPieceTaker: '' } });
      }
    }
  }
  const rng = seeded(seed);
  const pick = array => array[Math.floor(rng() * array.length)];
  for (let attempt = 0; attempt < maxCandidates * 8 && candidates.length < maxCandidates && formations.length; attempt++) {
    cancel(signal);
    const { formation, lineups } = formations[attempt % formations.length];
    let captainUsed = false;
    const lineup = pick(lineups).map(p => {
      const role = pick(stepEligibleRoles(formation, p.selectedPosition).filter(r => !captainUsed || r !== 'captain'));
      if (role === 'captain') captainUsed = true;
      return { ...p, role };
    });
    add({ formation, lineup, tactics: { ...pick(TACTICS), setPieceTaker: pick(['', ...lineup.slice(1).map(id)]) } });
  }
  return candidates;
}

function sampleSummary(row, trials) {
  requireThat(row && row.key === 'baseline' && row.trials === trials && ['wins', 'draws', 'losses', 'goalsFor', 'goalsAgainst'].every(k => Number.isSafeInteger(row[k]) && row[k] >= 0) && row.wins + row.draws + row.losses === trials, 'Invalid Step engine result.');
  const expectedPoints = (3 * row.wins + row.draws) / trials;
  // Independent-trial standard error of the observed 0/1/3 points outcomes.
  // This describes Monte Carlo noise only, not model accuracy or confidence
  // that a selected winner is truly the best setup in the full search space.
  const pointVariance = Math.max(0, (9 * row.wins + row.draws - trials * expectedPoints ** 2) / (trials - 1));
  // A Wilson interval is still informative when all observations have the
  // same result (unlike a zero plug-in standard error).
  const win = row.wins / trials;
  const z = 1.96;
  const denom = 1 + z ** 2 / trials;
  const center = (win + z ** 2 / (2 * trials)) / denom;
  const margin = z * Math.sqrt(win * (1 - win) / trials + z ** 2 / (4 * trials ** 2)) / denom;
  return { ...row, expectedPoints, pointStandardError: Math.sqrt(pointVariance / trials), winInterval95: [Math.max(0, center - margin), Math.min(1, center + margin)] };
}
const compareResult = (a, b) => b.summary.expectedPoints - a.summary.expectedPoints || (b.summary.goalsFor - b.summary.goalsAgainst) - (a.summary.goalsFor - a.summary.goalsAgainst) || a.index - b.index;

export const STEP_ADAPTIVE_BUDGET = Object.freeze({
  screeningTrials: 20, refinementTrials: 32, selectionTrials: 128, finalistTrials: 1024,
  validationBlocks: 8, maxRefinementCandidates: 192, maxSelection: 20, maxFinalists: 4,
  maxTotalTrials: 20000,
});

function diverseIndexes(results, cap, baselineIndex = -1) {
  const chosen = [];
  const add = index => { if (index >= 0 && !chosen.includes(index) && chosen.length < cap) chosen.push(index); };
  const formations = new Set();
  // Every sampled feasible shape gets at least one invitation before
  // filling the rest of the stage with the highest observed EP.
  for (const result of results) {
    if (!formations.has(result.candidate.formation)) {
      formations.add(result.candidate.formation);
      add(result.index);
    }
  }
  if (baselineIndex >= 0 && !chosen.includes(baselineIndex)) {
    requireThat(chosen.length < cap, 'Search capacity must retain the current baseline and formation coverage.');
    add(baselineIndex);
  }
  results.forEach(result => add(result.index));
  return chosen;
}

function promisingLineups(results, cap = 5, baselineIndex = -1) {
  const chosen = [];
  const seen = new Set();
  const add = result => {
    if (!result || !inPosition(result.candidate)) return;
    const key = lineupIdentity(result.candidate);
    if (!seen.has(key) && chosen.length < cap) { seen.add(key); chosen.push(result.candidate); }
  };
  const formations = new Set();
  for (const result of results) {
    if (!formations.has(result.candidate.formation) && inPosition(result.candidate)) {
      formations.add(result.candidate.formation);
      add(result);
    }
  }
  add(results.find(result => result.index === baselineIndex));
  results.forEach(add);
  return chosen;
}

function neighbourVariants(setup, squad) {
  const { formation, lineup } = setup;
  const selected = new Set(lineup.map(asset));
  const result = [];
  // Explore one-player changes along an independent position-specific axis.
  // Keep the current selected players' ordered lanes and observed injuries.
  for (let slot = 0; slot < lineup.length; slot++) {
    const p = lineup[slot];
    const pool = squad.filter(player => !selected.has(asset(player)) && player.positions.includes(p.selectedPosition));
    const profiles = PROFILES[p.selectedPosition];
    const alternatives = [...new Map(profiles.map(key => [...pool].sort((a, b) => stat(b, key) - stat(a, key) || compareId(a, b))[0])
      .filter(Boolean).map(player => [asset(player), player])).values()].slice(0, 2);
    for (const next of alternatives) {
      const replacement = { ...selectedPlayer(next, p.selectedPosition, p.slotIndex), role: p.role || '' };
      const revised = lineup.map((player, i) => i === slot ? replacement : player);
      const tactics = { ...setup.tactics, setPieceTaker: setup.tactics.setPieceTaker === id(p) ? '' : setup.tactics.setPieceTaker };
      result.push({ formation, lineup: revised, tactics });
    }
  }
  const slots = STEP_FORMATION_SLOTS[formation];
  for (let i = 0; i < 4; i++) {
    if (slots[i] !== slots[i + 1]) continue;
    const revised = [...lineup];
    revised[i] = { ...selectedPlayer(lineup[i + 1], slots[i], 0), role: lineup[i + 1].role || '' };
    revised[i + 1] = { ...selectedPlayer(lineup[i], slots[i], 1), role: lineup[i].role || '' };
    result.push({ ...setup, lineup: revised });
  }
  return result;
}

function expandRefinements({ screened, all, indexesByKey, squad, baselineIndex, capacity, context, signal }) {
  const chosen = new Set(diverseIndexes(screened, Math.min(capacity, 16), baselineIndex));
  const add = setup => {
    cancel(signal);
    if (chosen.size >= capacity) return;
    validateStepSetup(setup, context.catalogGeneration);
    const key = stepSetupIdentity(setup);
    if (!indexesByKey.has(key)) {
      indexesByKey.set(key, all.length);
      all.push(setup);
    }
    chosen.add(indexesByKey.get(key));
  };
  const promising = promisingLineups(screened, 5, baselineIndex);
  // Interleave every promising shape, using fresh engine samples in the next
  // round. Give explicit role+taker interactions and one-player neighbours
  // a budget *before* the complete tactical sweep consumes the capacity.
  const mixedPlans = promising.map(combinedVariants);
  const neighbourPlans = promising.map(setup => neighbourVariants(setup, squad));
  for (let i = 0; i < 6; i++) for (const plans of mixedPlans) if (plans[i]) add(plans[i]);
  for (let i = 0; i < 2; i++) for (const plans of neighbourPlans) if (plans[i]) add(plans[i]);
  for (const tactic of TACTICS) {
    for (const setup of promising) {
      if (tacticIdentity(tactic) !== tacticIdentity(setup.tactics)) add({ ...setup, tactics: { ...tactic, setPieceTaker: setup.tactics.setPieceTaker } });
    }
  }
  for (let i = 6; i < 16; i++) for (const plans of mixedPlans) if (plans[i]) add(plans[i]);
  for (let i = 2; i < 16; i++) for (const plans of neighbourPlans) if (plans[i]) add(plans[i]);
  // Small or position-constrained squads may give fewer novel candidates;
  // fill otherwise unused capacity with actual screened contenders.
  for (const result of screened) {
    if (chosen.size >= capacity) break;
    chosen.add(result.index);
  }
  return [...chosen];
}

const outcomes = ['wins', 'draws', 'losses', 'goalsFor', 'goalsAgainst'];
const addRows = (rows) => ({
  key: 'baseline',
  trials: rows.reduce((n, row) => n + row.trials, 0),
  ...Object.fromEntries(outcomes.map(key => [key, rows.reduce((n, row) => n + row[key], 0)])),
});
// Fixed equal-weight opponent cases, not asserted probabilities. Within a
// stage all candidates share an RNG interval per scenario/block; across
// stages and scenarios the intervals are disjoint.
function combineTrials(rowsByScenario) {
  const scenarioSummaries = rowsByScenario.map(({ key, rows }) => {
    const joined = addRows(rows);
    return { key, summary: sampleSummary(joined, joined.trials) };
  });
  const all = addRows(scenarioSummaries.map(value => value.summary));
  const summary = sampleSummary(all, all.trials);
  summary.pointStandardError = Math.sqrt(scenarioSummaries.reduce((sum, value) => sum + value.summary.pointStandardError ** 2, 0)) / scenarioSummaries.length;
  const blockPoints = rowsByScenario[0].rows.map((_, i) =>
    rowsByScenario.reduce((sum, scenario) => sum + scenario.rows[i].expectedPoints, 0) / rowsByScenario.length);
  return { summary, scenarioSummaries, blockPoints };
}
const t95 = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131];
function heldOutQuality(result, baseline) {
  if (!baseline) return null;
  const deltaExpectedPoints = result.summary.expectedPoints - baseline.summary.expectedPoints;
  const diffs = result.blockPoints.map((point, i) => point - baseline.blockPoints[i]);
  const variance = diffs.reduce((sum, point) => sum + (point - deltaExpectedPoints) ** 2, 0) / (diffs.length - 1);
  let deltaStandardError = Math.sqrt(Math.max(0, variance) / diffs.length);
  // A non-identical setup with apparently zero observed paired variation
  // is insufficient evidence of a noise-free result. Use a bounded-outcome
  // conservative fallback instead of claiming certainty from identical blocks.
  if (result.index !== baseline.index && deltaStandardError < 1e-12) {
    deltaStandardError = Math.max(result.summary.pointStandardError + baseline.summary.pointStandardError,
      Math.sqrt(18 * Math.log(40) / result.summary.trials) / t95[diffs.length - 1]);
  }
  const margin = t95[diffs.length - 1] * deltaStandardError;
  const deltaInterval95 = [Math.max(-3, deltaExpectedPoints - margin), Math.min(3, deltaExpectedPoints + margin)];
  return { chosenExpectedPoints: result.summary.expectedPoints, baselineExpectedPoints: baseline.summary.expectedPoints,
    deltaExpectedPoints, deltaStandardError, deltaInterval95, validationBlocks: diffs.length,
    supportedImprovement: result.index !== baseline.index && deltaInterval95[0] > 0 };
}

/**
 * Progressive, bounded empirical search. Screening diversifies lineup and
 * tactic choices. A fresh refinement round adds synergistic configurations
 * to promising ordered lineups, including their legal one-player neighbours.
 * A second independent selection round chooses one winner per shape and
 * the overall winner. Held-out paired blocks *measure*, never select, those
 * winners against the current baseline. Uncertainty is Monte Carlo only;
 * choosing the best tested setup is not a claim of a global optimum.
 */
export async function rankStepCandidates({
  candidates, squad, opponent, opponentVariants, myHome, boosts = [], opponentBoosts = [],
  runner, toEngineLineup, signal, seed = 8119, baseline,
  screeningTrials = STEP_ADAPTIVE_BUDGET.screeningTrials, refinementTrials = STEP_ADAPTIVE_BUDGET.refinementTrials,
  selectionTrials = STEP_ADAPTIVE_BUDGET.selectionTrials, finalistTrials = STEP_ADAPTIVE_BUDGET.finalistTrials,
  validationBlocks = STEP_ADAPTIVE_BUDGET.validationBlocks,
  maxRefinementCandidates = STEP_ADAPTIVE_BUDGET.maxRefinementCandidates,
  maxSelection = STEP_ADAPTIVE_BUDGET.maxSelection, maxFinalists = STEP_ADAPTIVE_BUDGET.maxFinalists,
  maxTotalTrials = STEP_ADAPTIVE_BUDGET.maxTotalTrials, ...context
}) {
  checkContext(context);
  requireThat(typeof runner === 'function' && typeof toEngineLineup === 'function' && typeof myHome === 'boolean' &&
    Array.isArray(boosts) && Array.isArray(opponentBoosts), 'Step engine runner, orientation, adapter and boosts required.');
  checkBudget(screeningTrials, 2, 256, 'Screening trials'); checkBudget(refinementTrials, 2, 256, 'Refinement trials');
  checkBudget(selectionTrials, 2, 512, 'Selection trials'); checkBudget(finalistTrials, 4, 2048, 'Finalist trials');
  checkBudget(validationBlocks, 2, 16, 'Validation blocks'); checkBudget(maxRefinementCandidates, 1, 512, 'Refinement budget');
  checkBudget(maxSelection, 1, 64, 'Selection budget'); checkBudget(maxFinalists, 1, 4, 'Finalist budget');
  checkBudget(maxTotalTrials, 4, 20000, 'Total trial budget');
  requireThat(refinementTrials >= screeningTrials && selectionTrials >= refinementTrials && finalistTrials >= selectionTrials,
    'Progressive round trial budgets must not decrease.');
  requireThat(Array.isArray(candidates) && candidates.length > 0 && candidates.length <= 512, 'Valid Step candidates required.');
  candidates.forEach(candidate => validateStepSetup(candidate, context.catalogGeneration));
  requireThat(Array.isArray(opponentVariants) || opponentVariants === undefined, 'Invalid opponent variants.');
  const cases = opponentVariants || [{ key: 'confirmed', setup: opponent }];
  requireThat(cases.length >= 1 && cases.length <= 3, 'One to three explicit opponent scenarios required.');
  cases.forEach(value => {
    requireThat(value && typeof value.key === 'string' && value.key.trim() && value.key.length <= 80, 'Invalid opponent scenario key.');
    validateStepSetup(value.setup, context.catalogGeneration);
  });
  requireThat(new Set(cases.map(c => c.key)).size === cases.length &&
    new Set(cases.map(c => stepSetupIdentity(c.setup))).size === cases.length, 'Duplicate opponent scenario.');
  const scenarioCount = cases.length;
  const perStage = (trials, blocks = 1) => Math.floor(trials / (scenarioCount * blocks));
  const pScreen = perStage(screeningTrials), pRefine = perStage(refinementTrials), pSelect = perStage(selectionTrials);
  const pHeld = perStage(finalistTrials, validationBlocks);
  requireThat([pScreen, pRefine, pSelect, pHeld].every(n => n >= 2), 'Insufficient trials for equal-weight opponent scenarios and validation blocks.');
  const screenTotal = pScreen * scenarioCount, refineTotal = pRefine * scenarioCount, selectTotal = pSelect * scenarioCount;
  const heldTotal = pHeld * scenarioCount * validationBlocks;
  checkBudget(seed, 1, 0xffffffff - screenTotal - refineTotal - selectTotal - heldTotal + 1, 'Seed');

  const all = [...candidates];
  const identities = all.map(stepSetupIdentity);
  requireThat(new Set(identities).size === identities.length, 'Duplicate Step setup candidate.');
  const baselineIndex = baseline ? identities.indexOf(stepSetupIdentity(validateStepSetup(baseline, context.catalogGeneration))) : -1;
  requireThat(!baseline || baselineIndex >= 0, 'Baseline is not among the search candidates.');
  const indexesByKey = new Map(identities.map((key, i) => [key, i]));
  // Full verified squad yields better neighbouring lineups. Backwards-compatible
  // fallback is the actual selected candidates' union, never an inferred player.
  const union = [...new Map(all.flatMap(setup => setup.lineup).map(player => [asset(player), player])).values()];
  const searchSquad = squad || union;
  checkSquad(searchSquad, context.catalogGeneration);
  const squadMap = new Map(searchSquad.map(p => [asset(p), p]));
  requireThat(all.every(setup => setup.lineup.every(p => id(squadMap.get(asset(p)) || {}) === id(p))), 'Candidate players must belong to the current verified squad.');
  if (squad) {
    for (let i = 0; i < all.length; i++) {
      const setup = all[i];
      all[i] = { ...setup, lineup: setup.lineup.map(p => ({ ...selectedPlayer(squadMap.get(asset(p)), p.selectedPosition, p.slotIndex), role: p.role || '' })) };
      validateStepSetup(all[i], context.catalogGeneration);
    }
  }
  const formationCount = new Set(all.map(setup => setup.formation)).size;
  const mandatoryCount = formationCount + Number(baselineIndex >= 0 && all.some(setup => setup.formation === all[baselineIndex].formation && stepSetupIdentity(setup) !== identities[baselineIndex]));
  const selectionCapacity = Math.min(maxSelection, maxRefinementCandidates);
  const finalCapacity = Math.min(maxFinalists, formationCount) + Number(baselineIndex >= 0);
  requireThat(selectionCapacity >= mandatoryCount, 'Selection budget must retain the current baseline and formation coverage.');
  const remaining = maxTotalTrials - all.length * screenTotal - selectionCapacity * selectTotal - finalCapacity * heldTotal;
  const refineCapacity = Math.min(maxRefinementCandidates, Math.floor(remaining / refineTotal));
  requireThat(refineCapacity >= mandatoryCount, 'Step search exceeds total trial budget.');
  cancel(signal);
  const adapterContext = { season: context.season, model: 'steps', engineVersion: context.engineVersion, catalogGeneration: context.catalogGeneration };
  const opponents = cases.map(c => toEngineLineup(c.setup.lineup, c.setup.formation, c.setup.tactics, opponentBoosts, adapterContext));
  let trialSeed = seed;
  let totalTrials = 0;
  const stages = [];
  const execute = async (indexes, perTrials, blocks, stage) => {
    cancel(signal);
    const stageSeed = trialSeed;
    const sampleCount = perTrials * scenarioCount * blocks;
    const stageTotal = indexes.length * sampleCount;
    requireThat(totalTrials + stageTotal <= maxTotalTrials, 'Step search exceeds total trial budget.');
    trialSeed += sampleCount;
    const jobs = [];
    for (const index of indexes) {
      const own = all[index];
      const ours = toEngineLineup(own.lineup, own.formation, own.tactics, boosts, adapterContext);
      for (let scenario = 0; scenario < scenarioCount; scenario++) {
        for (let block = 0; block < blocks; block++) {
          const theirs = opponents[scenario];
          jobs.push({ key: `${stage}:${index}:${scenario}:${block}`, request: {
            ...adapterContext, home: myHome ? ours : theirs, away: myHome ? theirs : ours,
            myHome, trials: perTrials, seed: stageSeed + (block * scenarioCount + scenario) * perTrials,
            scenarios: [{ key: 'baseline', boosts }],
          } });
        }
      }
    }
    const records = await runner({ jobs, signal, stage });
    cancel(signal);
    requireThat(Array.isArray(records) && records.length === jobs.length, 'Incomplete Step engine batch.');
    const byKey = new Map(records.map(record => [record.key, record]));
    requireThat(byKey.size === jobs.length, 'Duplicate Step engine result.');
    const summarized = new Map(jobs.map(job => {
      const record = byKey.get(job.key);
      requireThat(record && !record.error && Array.isArray(record.results) && record.results.length === 1, 'Step engine job failed or returned unexpected rows.');
      return [job.key, sampleSummary(record.results[0], perTrials)];
    }));
    totalTrials += stageTotal;
    stages.push({ stage, candidateCount: indexes.length, trialsPerScenarioBlock: perTrials, blocks, scenarioCount,
      seed: stageSeed, lastSeed: trialSeed - 1, totalTrials: stageTotal });
    return indexes.map(index => ({
      candidate: all[index], index,
      ...combineTrials(cases.map(({ key }, i) => ({ key,
        rows: Array.from({ length: blocks }, (_, b) => summarized.get(`${stage}:${index}:${i}:${b}`)) }))),
    })).sort(compareResult);
  };
  const screened = await execute(all.map((_, i) => i), pScreen, 1, 'screening');
  const refined = await execute(expandRefinements({ screened, all, indexesByKey, squad: searchSquad, baselineIndex,
    capacity: refineCapacity, context, signal }), pRefine, 1, 'refinement');
  const selectionIndexes = diverseIndexes(refined, Math.min(selectionCapacity, refined.length), baselineIndex);
  const selected = await execute(selectionIndexes, pSelect, 1, 'selection');
  const shapes = new Set();
  const winners = selected.filter(result => {
    if (shapes.has(result.candidate.formation) || shapes.size >= maxFinalists) return false;
    shapes.add(result.candidate.formation); return true;
  });
  const validated = await execute([...new Set([...winners.map(result => result.index), ...(baselineIndex >= 0 ? [baselineIndex] : [])])],
    pHeld, validationBlocks, 'validation');
  const heldByIndex = new Map(validated.map(result => [result.index, result]));
  const heldBaseline = heldByIndex.get(baselineIndex) || null;
  const expose = result => {
    const held = heldByIndex.get(result.index);
    return { candidate: held.candidate, index: held.index, summary: held.summary,
      scenarioSummaries: held.scenarioSummaries, selectionExpectedPoints: result.summary.expectedPoints,
      quality: heldOutQuality(held, heldBaseline) };
  };
  // The independent validation results *never* establish the ranking order.
  // The preselected overall/formation winners were fixed before their sample.
  const finalists = winners.map(expose);
  const best = finalists[0];
  const baselineResult = baselineIndex >= 0 ? expose(selected.find(result => result.index === baselineIndex)) : null;
  return { searchVersion: STEP_SEARCH_VERSION, ...adapterContext, opponentMode: opponentVariants ? 'conditional' : 'known',
    scenarioKeys: cases.map(value => value.key), initialCandidateCount: candidates.length, candidateCount: all.length,
    refinementCandidateCount: refined.length, selectionCandidateCount: selected.length,
    screeningTrials: screenTotal, finalistTrials: heldTotal, screeningSeed: stages[0].seed, finalistSeed: stages.at(-1).seed,
    stages, totalTrials, finalists, best, baseline: baselineResult,
    recommendation: best.quality?.supportedImprovement ? best : null };
}

/** Existing browser worker-pool adapter. A changed setup aborts and terminates
 * in-flight worker jobs; each stage gets its own bounded pool and cleanup.
 * `createPool` is injected to keep this module pure and testable. */
export function makeStepPoolRunner({ createPool, baseUrl, onProgress = () => {} }) {
  requireThat(typeof createPool === 'function' && typeof baseUrl === 'string', 'A worker pool factory and base URL are required.');
  return async ({ jobs, signal, stage }) => {
    cancel(signal);
    const pool = createPool();
    const destroy = () => pool.destroy();
    signal?.addEventListener('abort', destroy, { once: true });
    try {
      cancel(signal);
      const rows = await pool.run({ baseUrl, jobs, onProgress: (finished, total) => { if (!signal?.aborted) onProgress({ stage, finished, total }); } });
      cancel(signal);
      return rows;
    } catch (error) {
      cancel(signal);
      throw error;
    } finally {
      signal?.removeEventListener('abort', destroy);
      destroy();
    }
  };
}
