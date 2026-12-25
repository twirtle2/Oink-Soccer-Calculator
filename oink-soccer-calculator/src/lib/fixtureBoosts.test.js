import test from 'node:test';
import assert from 'node:assert/strict';
import { getFixtureBoostState } from './fixtureBoosts.js';

const empty = { boosts: [] };
const at = Date.parse('2026-07-02T12:00:00Z');
test('includes only live boosts whose known windows cover the fixture', () => {
  const covered = { boost: { boost_type: 'Team Boost' }, expires: '2026-07-03T00:00:00Z' };
  const state = { source: 'live', effectivenessPct: 60, boosts: [covered, { expires: '2026-07-01T00:00:00Z' }, {}, { starts: '2026-07-03T00:00:00Z', expires: '2026-07-04T00:00:00Z' }] };
  const result = getFixtureBoostState(state, at, empty);
  assert.deepEqual(result.boosts, [covered]);
  assert.equal(result.effectivenessPct, 60);
});
test('does not assume coverage when state or fixture time is unavailable', () => {
  assert.equal(getFixtureBoostState(null, at, empty), empty);
  assert.equal(getFixtureBoostState({ source: 'live', boosts: [] }, Number.MAX_SAFE_INTEGER, empty), empty);
});

test('S19 forecast distinguishes confirmed empty, failed/manual and uncertain active boost windows', async () => {
  const { getKnownFixtureBoostState } = await import('./fixtureBoosts.js');
  const knownEmpty = { source: 'live', boosts: [] };
  assert.equal(getKnownFixtureBoostState(knownEmpty, at), knownEmpty);
  assert.equal(getKnownFixtureBoostState({ source: 'manual-fallback', boosts: [{}] }, at), null);
  assert.equal(getKnownFixtureBoostState({ source: 'live', boosts: [], fetchError: 'offline' }, at), null);
  assert.equal(getKnownFixtureBoostState({ source: 'live', boosts: [{}], effectivenessPct: 100 }, at), null);
  assert.deepEqual(getKnownFixtureBoostState({ source: 'live', boosts: [{ expires: '2026-07-01T00:00:00Z' }], effectivenessPct: 100 }, at).boosts, []);
});

test('personalized item levels come from each exact owned team with no default effectiveness', async () => {
  const { knownItemEffectiveness, teamItemEffectivenessLevels } = await import('./fixtureBoosts.js');
  const boosts = {
    first: { source: 'live', boosts: [], effectivenessPct: 96 },
    second: { source: 'live', boosts: [], effectivenessPct: 31 },
    unknown: { source: 'live', boosts: [], effectivenessPct: null },
    failed: { source: 'manual-fallback', boosts: [], effectivenessPct: 100 },
    exhausted: { source: 'live', boosts: [], effectivenessPct: 0 },
  };
  assert.deepEqual(teamItemEffectivenessLevels(boosts, 'first'), [0, 25, 50, 75, 96]);
  assert.deepEqual(teamItemEffectivenessLevels(boosts, 'second'), [0, 25, 31]);
  assert.deepEqual(teamItemEffectivenessLevels(boosts, 'exhausted'), [0]);
  assert.equal(knownItemEffectiveness(boosts.exhausted), 0);
  for (const id of ['unknown', 'failed', 'missing']) {
    assert.deepEqual(teamItemEffectivenessLevels(boosts, id), []);
    assert.equal(knownItemEffectiveness(boosts[id]), null);
  }
});
