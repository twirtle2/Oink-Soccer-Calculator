import test from 'node:test';
import assert from 'node:assert/strict';
import { engineBoosts, engineLineup, makeStepRequest, stepSimulationFingerprint, STEP_ATTRIBUTES } from './engineSimulation.js';

test('maps positions, roles, tactics, injuries and effectiveness to engine input', () => {
  const boosts = engineBoosts({ source: 'live', effectivenessPct: 50, boosts: [{ boost: { boost_type: 'Team Boost', min_boost: 1.04, max_boost: 1.08 } }] }, 0.97, 0.2);
  assert.ok(Math.abs(boosts[0].min_boost - 1.02) < 1e-10);
  const lineup = engineLineup([{ id: 'p', pos: 'MF', positions: ['MF', 'FW'], selectedPosition: 'FW', stats: { ATT: 83 }, role: 'target_man', injury: 'Low' }], 'Pyramid', { press: 'medium', tempo: 'slow', lineHeight: 'deep', setPieceTaker: 'p' }, boosts);
  assert.equal(lineup.players[0].position, 'Attack');
  assert.deepEqual(lineup.players[0].attributes.positions, ['Midfield', 'Attack']);
  assert.equal(lineup.players[0].injury.injury.stats_reduction, 0.95);
  assert.equal(lineup.team.tactics.SetPieceTaker, 'p');
});

test('only complete assigned season 19 generations cross the adapter, with all exact specialist fields', () => {
  const positions = ['GK', 'DF', 'DF', 'MF', 'FW'];
  const stats = Object.fromEntries([...STEP_ATTRIBUTES, 'GKP', 'DEF', 'SPD', 'CTL', 'ATT', 'AGG', 'WRT', 'FIN', 'HDG', 'TEC', 'CMP', 'TCK'].map((key, i) => [key, 40 + i]));
  const players = positions.map((pos, i) => ({ id: String(i), pos, catalogSeason: 19, catalogGeneration: 'synthetic', overall_rating: 80, stats }));
  const home = engineLineup(players, 'Pyramid', {}, []);
  const away = engineLineup(players.map(p => ({ ...p, id: 'away' + p.id })), 'Pyramid', {}, []);
  const request = { home, away, trials: 10, seed: 1729, scenarios: [{ key: 'baseline', boosts: [] }] };
  const built = makeStepRequest(request);
  assert.equal(built.model, 'steps');
  assert.equal(built.catalogGeneration, 'synthetic');
  for (const key of STEP_ATTRIBUTES) assert.equal(home.players[2].attributes[key], stats[key]);
  assert.equal(home.players[2].attributes.overall_rating, 80);
  assert.notEqual(home.players[2].attributes.pace, home.players[2].attributes.speed_rating);
  const reordered = structuredClone(request);
  [reordered.home.players[1], reordered.home.players[2]] = [reordered.home.players[2], reordered.home.players[1]];
  assert.notEqual(stepSimulationFingerprint(reordered), stepSimulationFingerprint(request));
  assert.notEqual(stepSimulationFingerprint({ ...request, seed: 1730 }), stepSimulationFingerprint(request));
  assert.throws(() => makeStepRequest({ ...request, season: 18 }), /Unsupported/);
  assert.throws(() => makeStepRequest({ ...request, away: { ...away, catalogGeneration: 'other' } }), /not available/);
  assert.throws(() => makeStepRequest({ ...request, home: engineLineup(players.map(p => ({ ...p, catalogSeason: 18 })), 'Pyramid', {}, []) }), /not available/);
  const partial = engineLineup(players.map(p => ({ ...p, stats: { ...stats, passing: null } })), 'Pyramid', {}, []);
  assert.equal(partial.players[0].attributes.passing, undefined);
});
