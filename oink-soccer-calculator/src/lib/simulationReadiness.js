const nonemptyId = value => value !== null && value !== undefined && String(value).trim() !== '';

/** A recommendation only makes sense for a fixture with exactly one owned side. */
export function resolveFixtureSides(fixture, ownedTeamIds) {
  if (!fixture || !nonemptyId(fixture.home_team_id) || !nonemptyId(fixture.away_team_id) || !nonemptyId(fixture.game_key) || fixture.cup_bye) return null;
  const home = String(fixture.home_team_id);
  const away = String(fixture.away_team_id);
  const mine = new Set((ownedTeamIds || []).map(String));
  const myHome = mine.has(home);
  if (home === away || myHome === mine.has(away)) return null;
  return { fixtureKey: String(fixture.game_key), myTeamId: myHome ? home : away, opponentId: myHome ? away : home, myHome };
}

export function fixtureBoostBinding(sides, catalogGeneration, myLeagueId, opponentLeagueId) {
  if (!sides || !nonemptyId(catalogGeneration) || !nonemptyId(myLeagueId) || !nonemptyId(opponentLeagueId)) return '';
  return JSON.stringify({ ...sides, catalogGeneration, myLeagueId: String(myLeagueId), opponentLeagueId: String(opponentLeagueId) });
}

export function knownLiveBoostState(state) {
  // [] is authoritative no active boosts, distinctly different from failure.
  // Never substitute a saved manual/assumed boost into a live forecast.
  if (state?.source !== 'live' || state.fetchError || !Array.isArray(state.boosts)) return null;
  return state;
}

export function shouldRunSetupAnalysis({ activeTab, squadCount, opponentCount, fixture, importing, ownedTeamIds, importedOpponentId, ownedLineupTeamId, expectedBoostBinding, loadedBoostBinding, myBoostState, opponentBoostState }) {
  if (activeTab !== 'matchup' || squadCount < 5 || opponentCount < 5 || !fixture || fixture.game_result || importing) return false;
  const sides = resolveFixtureSides(fixture, ownedTeamIds);
  if (!sides || !expectedBoostBinding || expectedBoostBinding !== loadedBoostBinding) return false;
  return sides.myTeamId === String(ownedLineupTeamId) && sides.opponentId === String(importedOpponentId) && Boolean(knownLiveBoostState(myBoostState) && knownLiveBoostState(opponentBoostState));
}
