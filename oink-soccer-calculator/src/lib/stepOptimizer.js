// S19 setup search. Specialist rankings only diversify the proposals; no local
// rating, formation multiplier or heuristic is a forecast. The Step engine is
// the only scoring oracle, against a specific opponent and unchanged boosts.
export const STEP_SEARCH_VERSION = 's19-ordered-v2';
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

/**
 * Rank bounded proposals against one known opponent. `toEngineLineup` is the
 * official adapter (players, formation, tactics, boosts, context).
 * `runner({jobs,signal,stage})` accepts the existing simulation pool job shape
 * and returns completed `{key,results,error}` records; it must terminate its
 * workers on abort. The caller owns worker lifetime. No results are returned
 * after cancellation or after a partial/invalid batch.
 * The second pass uses a fresh seed, common to finalists, avoiding reusing
 * their winning screening sample; it can still miss stronger unsampled setups.
 */
export async function rankStepCandidates({ candidates, opponent, myHome, boosts = [], opponentBoosts = [], runner, toEngineLineup, signal,
  screeningTrials = 24, finalistTrials = 192, maxFinalists = 8, maxTotalTrials = 12000,
  seed = 8119, baseline, ...context }) {
  checkContext(context);
  requireThat(typeof runner === 'function' && typeof toEngineLineup === 'function' && typeof myHome === 'boolean' && Array.isArray(boosts) && Array.isArray(opponentBoosts), 'Step engine runner, orientation, adapter and boosts required.');
  checkBudget(screeningTrials, 2, 256, 'Screening trials'); checkBudget(finalistTrials, 2, 2048, 'Finalist trials');
  checkBudget(maxFinalists, 1, 32, 'Finalist budget'); checkBudget(maxTotalTrials, 4, 20000, 'Total trial budget');
  checkBudget(seed, 1, 0xffffffff - screeningTrials - finalistTrials + 1, 'Seed');
  const finalistSeed = seed + screeningTrials;
  requireThat(finalistTrials >= screeningTrials, 'Finalist trial budget must be at least screening trials.');
  requireThat(Array.isArray(candidates) && candidates.length > 0 && candidates.length <= 512, 'Valid Step candidates required.');
  candidates.forEach(candidate => validateStepSetup(candidate, context.catalogGeneration));
  validateStepSetup(opponent, context.catalogGeneration);
  const ids = candidates.map(stepSetupIdentity);
  requireThat(new Set(ids).size === ids.length, 'Duplicate Step setup candidate.');
  const finalistCount = Math.min(maxFinalists, candidates.length);
  requireThat(candidates.length * screeningTrials + finalistCount * finalistTrials <= maxTotalTrials, 'Step search exceeds total trial budget.');
  const baselineIndex = baseline ? ids.indexOf(stepSetupIdentity(validateStepSetup(baseline, context.catalogGeneration))) : -1;
  requireThat(!baseline || baselineIndex >= 0, 'Baseline is not among the search candidates.');
  cancel(signal);
  const adapterContext = { season: context.season, model: 'steps', engineVersion: context.engineVersion, catalogGeneration: context.catalogGeneration };
  const awayOrHome = toEngineLineup(opponent.lineup, opponent.formation, opponent.tactics, opponentBoosts, adapterContext);
  const execute = async (indexes, trials, trialSeed, stage) => {
    cancel(signal);
    const jobs = indexes.map(index => {
      const own = candidates[index];
      const ours = toEngineLineup(own.lineup, own.formation, own.tactics, boosts, adapterContext);
      return { key: `${stage}:${index}`, request: { ...adapterContext, home: myHome ? ours : awayOrHome, away: myHome ? awayOrHome : ours, myHome, trials, seed: trialSeed, scenarios: [{ key: 'baseline', boosts }] } };
    });
    const records = await runner({ jobs, signal, stage });
    cancel(signal);
    requireThat(Array.isArray(records) && records.length === jobs.length, 'Incomplete Step engine batch.');
    const byKey = new Map(records.map(record => [record.key, record]));
    requireThat(byKey.size === jobs.length, 'Duplicate Step engine result.');
    return jobs.map((job, i) => {
      const record = byKey.get(job.key);
      requireThat(record && !record.error && Array.isArray(record.results) && record.results.length === 1, 'Step engine job failed or returned unexpected rows.');
      return { candidate: candidates[indexes[i]], index: indexes[i], summary: sampleSummary(record.results[0], trials) };
    }).sort(compareResult);
  };
  const screened = await execute(candidates.map((_, i) => i), screeningTrials, seed, 'screening');
  const shortlisted = screened.slice(0, finalistCount).map(result => result.index);
  if (baselineIndex >= 0 && !shortlisted.includes(baselineIndex)) {
    shortlisted[shortlisted.length - 1] = baselineIndex;
  }
  const finalists = await execute(shortlisted, finalistTrials, finalistSeed, 'final');
  return { searchVersion: STEP_SEARCH_VERSION, ...adapterContext, candidateCount: candidates.length, screeningTrials, finalistTrials, screeningSeed: seed, finalistSeed, totalTrials: candidates.length * screeningTrials + finalistCount * finalistTrials, finalists, best: finalists[0], baseline: finalists.find(result => result.index === baselineIndex) ?? null };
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
