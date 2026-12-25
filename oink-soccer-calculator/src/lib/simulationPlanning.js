export function indexOwnResults(results) {
  const indexed = {};
  for (const [job, value] of Object.entries(results)) {
    if (!job.startsWith('own:')) continue;
    const allRows = Array.isArray(value) ? value : value?.results;
    if (!Array.isArray(allRows)) continue;
    const rows = allRows.filter((row) => row && typeof row === 'object' && typeof row.key === 'string');
    const id = job.slice(4, job.lastIndexOf(':'));
    indexed[id] ||= {};
    for (const row of rows) indexed[id][row.key] = row;
  }
  return indexed;
}

export function fixtureProjection(results, ownIndex, fixtureId, own, boostKey = '', effectiveness) {
  if (boostKey && (!Number.isFinite(effectiveness) || effectiveness < 0 || effectiveness > 100)) return null;
  const exact = boostKey ? effectiveness : 0;
  const key = boostKey ? `${boostKey}:${exact}` : 'baseline';
  const fallback = boostKey ? `${boostKey}:${Math.floor(exact / 25) * 25}` : 'baseline';
  const leagueRows = Array.isArray(results[fixtureId]) ? results[fixtureId] : results[fixtureId]?.results;
  const row = own ? (ownIndex[fixtureId]?.[key] || ownIndex[fixtureId]?.[fallback]) : leagueRows?.[0];
  if (!row || ![row.trials, row.wins, row.draws, row.losses, row.goalsFor, row.goalsAgainst].every(Number.isFinite) || row.trials <= 0 || row.wins + row.draws + row.losses !== row.trials) return null;
  return { win: 100 * row.wins / row.trials, draw: 100 * row.draws / row.trials, loss: 100 * row.losses / row.trials, myxG: row.goalsFor / row.trials, oppxG: row.goalsAgainst / row.trials };
}

export function selectFixtureOutcomeRow(value) {
  const rows = Array.isArray(value) ? value : value?.results;
  return Array.isArray(rows) ? rows.find((row) => row && typeof row === 'object') || null : null;
}

export function blendProjections(baseline, boosted, coverage) {
  const fraction = Math.max(0, Math.min(1, coverage));
  return Object.fromEntries(Object.keys(baseline).map((key) => [key, baseline[key] + fraction * (boosted[key] - baseline[key])]));
}

export function playedPoints(homeGoals, awayGoals) {
  return homeGoals > awayGoals ? { my: 3, opponent: 0 } : awayGoals > homeGoals ? { my: 0, opponent: 3 } : { my: 1, opponent: 1 };
}
