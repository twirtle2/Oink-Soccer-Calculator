import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStepCandidates, rankStepCandidates, stepSetupIdentity, stepEligibleRoles, validateStepSetup, STEP_FORMATION_SLOTS, makeStepPoolRunner } from './stepOptimizer.js';
const ctx = { season: 19, model: 'steps', engineVersion: 'v2.1.1', catalogGeneration: 'synthetic-s19-fixture' };
const keys = ['GKP', 'DEF', 'SPD', 'CTL', 'ATT', 'AGG', 'WRT', 'FIN', 'HDG', 'TEC', 'CMP', 'TCK', 'dribbling', 'passing', 'crossing', 'pace', 'strength', 'interceptions', 'positioning', 'marking', 'shot_power', 'gk_reflexes', 'gk_handling', 'gk_one_on_one'];
const player = (id, pos, overrides = {}) => ({ id, assetId: id, pos, positions: [pos], catalogSeason: 19, catalogGeneration: ctx.catalogGeneration, overall_rating: 60, stats: { ...Object.fromEntries(keys.map(k => [k, 60])), ...overrides } });
const squad = [player('g0', 'GK'), ...Array.from({ length: 10 }, (_, i) => ({ ...player(`d${i}`, 'DF', i === 9 ? { marking: 99 } : {}), overall_rating: i === 9 ? 30 : 80 })), player('m0', 'MF'), player('m1', 'MF'), player('f0', 'FW', { pace: 84 }), player('f1', 'FW', { HDG: 86 })];
const candidates = buildStepCandidates({ ...ctx, squad });
const opponent = candidates.find(c => c.formation === 'Diamond');
const adapter = (lineup, formation, tactics, boosts, context) => ({ lineup, formation, tactics, boosts, context });
const oracle = async ({ jobs }) => jobs.map(({ key, request }) => ({ key, results: [{ key: 'baseline', trials: request.trials, wins: request.trials - 1, draws: 1, losses: 0, goalsFor: request.trials * 2, goalsAgainst: 0 }] })).reverse();

test('ordered lanes are distinct and the bounded proposals preserve specialist diversity', () => {
  assert.equal(candidates.length, 256);
  assert.equal(new Set(candidates.map(stepSetupIdentity)).size, candidates.length);
  for (const formation of Object.keys(STEP_FORMATION_SLOTS)) {
    const subset = candidates.filter(c => c.formation === formation);
    subset.forEach(c => validateStepSetup(c, ctx.catalogGeneration));
    assert.equal(new Set(subset.map(c => JSON.stringify([c.tactics.press, c.tactics.tempo, c.tactics.lineHeight]))).size, 27);
  }
  const pyramid = candidates.filter(c => c.formation === 'Pyramid');
  assert.ok(pyramid.some(c => c.lineup.some(p => p.id === 'd9')));
  assert.ok(pyramid.some(a => pyramid.some(b => a.lineup[1].id === b.lineup[2].id && a.lineup[2].id === b.lineup[1].id && a.lineup[3].id === b.lineup[3].id && a.lineup[4].id === b.lineup[4].id && stepSetupIdentity(a) !== stepSetupIdentity(b))));
  assert.deepEqual(buildStepCandidates({ ...ctx, squad: [...squad].reverse(), maxCandidates: 256 }).map(stepSetupIdentity), candidates.map(stepSetupIdentity));
});

test('roles and set pieces include blank, legitimate alternatives and Box defender playmaker', () => {
  assert.deepEqual(stepEligibleRoles('Box', 'DF'), ['', 'captain', 'playmaker', 'ball_winner']);
  assert.ok(candidates.some(c => c.formation === 'Box' && c.lineup.some(p => p.role === 'playmaker' && p.selectedPosition === 'DF')));
  assert.ok(candidates.some(c => c.tactics.setPieceTaker && c.lineup.every(p => !p.role)));
  assert.ok(candidates.some(c => !c.tactics.setPieceTaker && c.lineup.every(p => !p.role)));
  assert.ok(candidates.some(c => c.lineup.some(p => p.role === 'ball_winner')));
  assert.ok(candidates.every(c => c.lineup.filter(p => p.role === 'captain').length <= 1 && c.tactics.setPieceTaker !== c.lineup[0].id));
});

test('reject stale generation, missing specialist, duplicate assets, invalid slot and invalid taker', () => {
  assert.throws(() => buildStepCandidates({ ...ctx, catalogGeneration: 'other', squad }), /generation/);
  assert.throws(() => buildStepCandidates({ ...ctx, squad: [{ ...squad[0], stats: { ...squad[0].stats, gk_reflexes: 0 } }, ...squad.slice(1)] }), /ratings/);
  assert.throws(() => buildStepCandidates({ ...ctx, squad: [{ ...squad[0], assetId: squad[1].assetId }, ...squad.slice(1)] }), /Duplicate/);
  assert.throws(() => buildStepCandidates({ ...ctx, season: 18, squad }), /Unsupported/);
  assert.throws(() => validateStepSetup({ ...opponent, lineup: [...opponent.lineup].reverse() }, ctx.catalogGeneration), /ordered/);
  assert.throws(() => validateStepSetup({ ...opponent, tactics: { ...opponent.tactics, setPieceTaker: opponent.lineup[0].id } }, ctx.catalogGeneration), /taker/);
});

test('small budgets and impossible position-only coverage are bounded; cancellation precedes generation', () => {
  assert.equal(buildStepCandidates({ ...ctx, squad, maxCandidates: 3 }).length, 3);
  assert.deepEqual(buildStepCandidates({ ...ctx, squad: Array.from({ length: 6 }, (_, i) => player(`g${i}`, 'GK')) }), []);
  assert.throws(() => buildStepCandidates({ ...ctx, squad, maxCandidates: 513 }), /budget/);
  assert.throws(() => buildStepCandidates({ ...ctx, squad, signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('actual runner is the only ranker; fresh fixed seeds, opponent order, boosts, and orientation reach it', async () => {
  const subset = candidates.slice(0, 5);
  const batches = [];
  const runner = async ({ jobs, stage }) => {
    batches.push({ jobs, stage });
    return (await oracle({ jobs })).map(record => record.key.endsWith(':2') ? { ...record, results: [{ ...record.results[0], wins: 0, losses: record.results[0].trials - 1 }] } : record);
  };
  const args = { ...ctx, candidates: subset, opponent, myHome: false, boosts: [{ name: 'own' }], opponentBoosts: [{ name: 'theirs' }], toEngineLineup: adapter, runner, screeningTrials: 12, finalistTrials: 24, maxFinalists: 3, maxTotalTrials: 132, baseline: subset[2] };
  const result = await rankStepCandidates(args);
  assert.deepEqual(batches.map(b => [b.stage, b.jobs.length, b.jobs[0].request.seed]), [['screening', 5, 8119], ['final', 3, 8131]]);
  assert.ok(result.baseline && result.best.index !== result.baseline.index);
  assert.equal(result.totalTrials, 132);
  assert.equal(result.screeningSeed + result.screeningTrials, result.finalistSeed);
  const screeningSeeds = Array.from({ length: result.screeningTrials }, (_, i) => result.screeningSeed + i);
  const finalistSeeds = Array.from({ length: result.finalistTrials }, (_, i) => result.finalistSeed + i);
  assert.equal(new Set([...screeningSeeds, ...finalistSeeds]).size, screeningSeeds.length + finalistSeeds.length);
  await assert.rejects(rankStepCandidates({ ...args, seed: 0xffffffff }), /Seed/);
  assert.equal(result.best.summary.trials, 24);
  assert.ok(result.best.summary.winInterval95[0] < result.best.summary.wins / 24);
  const request = batches[0].jobs[0].request;
  assert.deepEqual(request.home.lineup, opponent.lineup);
  assert.deepEqual(request.away.lineup, subset[0].lineup);
  assert.deepEqual(request.home.boosts, [{ name: 'theirs' }]);
  assert.deepEqual(request.scenarios, [{ key: 'baseline', boosts: [{ name: 'own' }] }]);
  assert.equal(request.model, 'steps');
  assert.deepEqual(await rankStepCandidates(args), result);
});

test('reject overrun, malformed/incomplete batch and cancellation during runner', async () => {
  const args = { ...ctx, candidates: candidates.slice(0, 4), opponent, myHome: true, toEngineLineup: adapter, runner: oracle, screeningTrials: 4, finalistTrials: 8, maxFinalists: 2 };
  await assert.rejects(rankStepCandidates({ ...args, maxTotalTrials: 31 }), /total trial budget/);
  await assert.rejects(rankStepCandidates({ ...args, runner: async () => [] }), /Incomplete/);
  await assert.rejects(rankStepCandidates({ ...args, runner: async arg => (await oracle(arg)).map(r => ({ ...r, results: [{ ...r.results[0], wins: 999 }] })) }), /Invalid Step engine result/);
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(rankStepCandidates({ ...args, signal: controller.signal, runner: async arg => { calls++; controller.abort(); return oracle(arg); } }), { name: 'AbortError' });
  assert.equal(calls, 1);
});


test('worker pool abort terminates in-flight jobs and suppresses stale progress', async () => {
  const controller = new AbortController();
  let destroyed = false;
  let reject;
  let notify;
  const progress = [];
  const run = makeStepPoolRunner({ baseUrl: '/app/', onProgress: p => progress.push(p), createPool: () => ({
    run: ({ onProgress }) => { notify = onProgress; return new Promise((resolve, fail) => { reject = fail; }); },
    destroy: () => { if (!destroyed) { destroyed = true; reject(new Error('destroyed')); } },
  }) });
  const pending = run({ jobs: [{}], stage: 'screening', signal: controller.signal });
  notify(0, 1);
  controller.abort();
  notify(1, 1);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(destroyed);
  assert.deepEqual(progress, [{ stage: 'screening', finished: 0, total: 1 }]);
});
