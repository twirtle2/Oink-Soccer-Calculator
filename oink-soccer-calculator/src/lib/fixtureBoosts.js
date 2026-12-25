const readTime = (entry, names) => {
  for (const source of [entry, entry?.boost]) {
    for (const name of names) {
      if (!source?.[name]) continue;
      const value = new Date(source[name]).getTime();
      if (Number.isFinite(value)) return value;
    }
  }
  return null;
};

export const getFixtureBoostState = (state, fixtureTime, emptyState) => {
  if (state?.source !== 'live' || !Number.isFinite(fixtureTime) || fixtureTime === Number.MAX_SAFE_INTEGER) return emptyState;
  const boosts = (state.boosts || []).filter((entry) => {
    const end = readTime(entry, ['expires', 'expires_at', 'expiresAt', 'ends_at', 'endsAt', 'end_time', 'endTime', 'active_until', 'activeUntil']);
    const start = readTime(entry, ['starts', 'starts_at', 'started_at', 'start_time', 'startedAt', 'startTime', 'activated_at', 'activatedAt', 'used_at', 'usedAt', 'created_at', 'createdAt']);
    return end !== null && fixtureTime <= end && (start === null || fixtureTime >= start);
  });
  return { ...state, boosts };
};

/** Strict S19 forecast path: an authoritative empty list remains live empty.
 * A missing/failed/malformed state or unknown active-boost window is unknown,
 * not a no-boost prediction. Item scenarios are constructed separately. */
export function getKnownFixtureBoostState(state, fixtureTime) {
  if (state?.source !== 'live' || state.fetchError || !Array.isArray(state.boosts)) return null;
  if (!state.boosts.length) return state;
  if (!Number.isFinite(fixtureTime) || fixtureTime === Number.MAX_SAFE_INTEGER || !Number.isFinite(state.effectivenessPct) || state.effectivenessPct < 0 || state.effectivenessPct > 100) return null;
  if (state.boosts.some(entry => readTime(entry, ['expires', 'expires_at', 'expiresAt', 'ends_at', 'endsAt', 'end_time', 'endTime', 'active_until', 'activeUntil']) === null)) return null;
  return getFixtureBoostState(state, fixtureTime, null);
}

/** Actual item effectiveness belongs to this team's verified live snapshot.
 * A known no-active-boost baseline can still have unknown new-item efficacy. */
export function knownItemEffectiveness(state) {
  if (state?.source !== 'live' || state.fetchError || !Array.isArray(state.boosts) || !Number.isFinite(state.effectivenessPct) || state.effectivenessPct < 0 || state.effectivenessPct > 100) return null;
  return state.effectivenessPct;
}

/** Include exact observed effectiveness and lower decay buckets only. Never
 * create personalized item scenarios from a different team's state. */
export function teamItemEffectivenessLevels(seasonBoosts, teamId) {
  const exact = knownItemEffectiveness(seasonBoosts?.[teamId]);
  return exact === null ? [] : [...new Set([0, 25, 50, 75, 100].filter(level => level <= exact).concat(exact))];
}
