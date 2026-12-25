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
