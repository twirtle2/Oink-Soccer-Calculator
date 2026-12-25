export const STEP_ENGINE = Object.freeze({ season: 19, model: 'steps', engineVersion: 'v2.1.1' });
export const STEP_ENGINE_COMMIT = '0d91774cf9ce6f1e5af83ce6cbe011af1828849c';
export const STEP_ENGINE_PROFILE = 'go1.27.3-js-wasm';
export const STEP_ATTRIBUTES = Object.freeze(['dribbling', 'passing', 'crossing', 'pace', 'strength', 'interceptions', 'positioning', 'marking', 'shot_power', 'gk_reflexes', 'gk_handling', 'gk_one_on_one']);
const CORE_ATTRIBUTES = { goalkeeper_rating: 'GKP', defense_rating: 'DEF', speed_rating: 'SPD', control_rating: 'CTL', attack_rating: 'ATT', aggression_rating: 'AGG', work_rate: 'WRT', finishing: 'FIN', heading: 'HDG', technique: 'TEC', composure: 'CMP', tackling: 'TCK' };
const rating = value => Number.isInteger(value) && value > 0 && value <= 100 ? value : undefined;
export function makeStepRequest(request) {
  for (const [key, value] of Object.entries(STEP_ENGINE)) if (request[key] !== undefined && request[key] !== value) throw new Error('Unsupported simulation engine.');
  const generation = request.home?.catalogGeneration;
  if (!generation || generation !== request.away?.catalogGeneration || (request.catalogGeneration !== undefined && request.catalogGeneration !== generation)) throw new Error('Season 19 assigned player ratings are not available.');
  return { ...request, ...STEP_ENGINE, catalogGeneration: generation };
}
export function stepSimulationFingerprint(request) {
  return JSON.stringify({ profile: STEP_ENGINE_PROFILE, commit: STEP_ENGINE_COMMIT, request: makeStepRequest(request) });
}
const POSITION_NAMES = { GK: 'Goalkeeper', DF: 'Defense', MF: 'Midfield', FW: 'Attack' };
const FORMATION_NAMES = { Pyramid: 'The Pyramid', Diamond: 'The Diamond', Y: 'The Y', Box: 'The Box' };
const finite = (value, fallback = 0) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback;

export const engineBoosts = (state, decay, minimum) => (state?.boosts || []).map((entry) => {
  const boost = entry.boost || entry;
  const effectiveness = state.source === 'live' ? Math.max(0, Math.min(100, finite(state.effectivenessPct, 100))) / 100 : 1;
  const applications = Math.max(0, Math.floor(finite(boost.applications)));
  const scale = effectiveness * Math.max(minimum, Math.pow(decay, applications));
  return {
    boost_type: boost.boost_type,
    boost_position: boost.boost_position || '',
    min_boost: 1 + (finite(boost.min_boost, 1) - 1) * scale,
    max_boost: 1 + (finite(boost.max_boost, 1) - 1) * scale,
    decay_charge: 0,
  };
});

export const engineLineup = (players, formation, tactics, boosts) => ({
  engine: { ...STEP_ENGINE, commit: STEP_ENGINE_COMMIT, profile: STEP_ENGINE_PROFILE },
  catalogGeneration: players.length === 5 && players.every(player => player.catalogSeason === 19 && player.catalogGeneration && player.catalogGeneration === players[0].catalogGeneration) ? players[0].catalogGeneration : null,
  team: { id: 'team', formation: FORMATION_NAMES[formation], tactics: {
    Press: tactics.press, Tempo: tactics.tempo, LineHeight: tactics.lineHeight, SetPieceTaker: String(tactics.setPieceTaker || ''),
  } },
  players: players.map((player) => {
    const stats = player.stats || {};
    const reduction = finite(player.injuryDetails?.statsReduction, { Low: 0.95, Mid: 0.90, High: 0.85 }[player.injury] || 1);
    const attributes = {
      ...Object.fromEntries(Object.entries(CORE_ATTRIBUTES).map(([key, alias]) => [key, rating(stats[alias])])),
      ...Object.fromEntries(STEP_ATTRIBUTES.map(key => [key, rating(stats[key])])),
      overall_rating: rating(player.overall_rating),
      position: POSITION_NAMES[player.pos], positions: (player.positions || [player.pos]).map((pos) => POSITION_NAMES[pos]).filter(Boolean),
      tags: player.tags || [],
    };
    return { id: String(player.id), name: player.name, position: POSITION_NAMES[player.selectedPosition || player.pos], attributes,
      role: player.role || '', ...(player.injury && reduction < 1 ? { injury: { injury: { stats_reduction: reduction } } } : {}) };
  }),
  item_boosts: boosts,
});
