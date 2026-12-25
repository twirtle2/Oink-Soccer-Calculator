import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureBoostBinding, knownLiveBoostState, resolveFixtureSides, shouldRunSetupAnalysis } from './simulationReadiness.js';
const empty = { source: 'live', boosts: [], fetchError: null };
const base = { activeTab: 'matchup', squadCount: 8, opponentCount: 5, fixture: { game_key: 'target', home_team_id: 'second', away_team_id: 'opponent' }, ownedTeamIds: ['first', 'second'], importing: false, importedOpponentId: 'opponent', ownedLineupTeamId: 'second', myBoostState: empty, opponentBoostState: empty };
const matchBinding = fixtureBoostBinding(resolveFixtureSides(base.fixture, base.ownedTeamIds), 'generation', '1', '2');
const ready = { ...base, expectedBoostBinding: matchBinding, loadedBoostBinding: matchBinding };

test('exact selected owned team and opponent boost binding are required', () => {
  assert.equal(shouldRunSetupAnalysis(ready), true);
  assert.equal(shouldRunSetupAnalysis({ ...ready, importedOpponentId: 'old' }), false);
  assert.equal(shouldRunSetupAnalysis({ ...ready, ownedLineupTeamId: 'first' }), false);
  const previous = resolveFixtureSides({ game_key: 'prior', home_team_id: 'first', away_team_id: 'opponent' }, base.ownedTeamIds);
  assert.equal(shouldRunSetupAnalysis({ ...ready, loadedBoostBinding: fixtureBoostBinding(previous, 'generation', '1', '2') }), false);
  assert.equal(shouldRunSetupAnalysis({ ...ready, loadedBoostBinding: '' }), false);
  assert.notEqual(fixtureBoostBinding({ ...previous, fixtureKey: 'target' }, 'generation', '1', '2'), matchBinding);
});

test('both-owned, non-owned and missing fixture IDs all fail closed', () => {
  for (const fixture of [{ ...base.fixture, home_team_id: 'first', away_team_id: 'second' }, { ...base.fixture, home_team_id: 'other', away_team_id: 'opponent' }, { ...base.fixture, game_key: '' }]) {
    assert.equal(resolveFixtureSides(fixture, base.ownedTeamIds), null);
    assert.equal(shouldRunSetupAnalysis({ ...ready, fixture }), false);
  }
  assert.deepEqual(resolveFixtureSides({ ...base.fixture, away_team_id: 'second', home_team_id: 'opponent' }, base.ownedTeamIds), { fixtureKey: 'target', myTeamId: 'second', opponentId: 'opponent', myHome: false });
});

test('known live empty boosts stay empty; unknown/manual boosts cannot be forecast as live', () => {
  assert.equal(knownLiveBoostState(empty), empty);
  assert.deepEqual(knownLiveBoostState(empty).boosts, []);
  for (const state of [{ source: 'manual-fallback', boosts: [{ boost: 'saved' }] }, { source: 'live' }, { source: 'live', boosts: [], fetchError: 'network' }, null]) {
    assert.equal(knownLiveBoostState(state), null);
    assert.equal(shouldRunSetupAnalysis({ ...ready, myBoostState: state }), false);
    assert.equal(shouldRunSetupAnalysis({ ...ready, opponentBoostState: state }), false);
  }
});
