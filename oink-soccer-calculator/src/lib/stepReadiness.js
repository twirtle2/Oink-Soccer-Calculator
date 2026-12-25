import { projectModelAtKickoff, readTacticEvidence, hypotheticalTactics } from './fixtureEvidence.js';
import { validateStepSetup, STEP_ENGINE_VERSION } from './stepOptimizer.js';

export const STEP_NOT_READY = 'Season 19 forecasts are unavailable until the official player assignments are verified.';
export function stepCatalogReady(season, catalog) {
  return season === 19 && catalog?.season === 19 && catalog.status === 'verified' && typeof catalog.catalogGeneration === 'string' && /^[a-f0-9]{64}$/.test(catalog.catalogGeneration);
}
export function stepContext(season, catalog) {
  return stepCatalogReady(season, catalog) ? { season, model: 'steps', engineVersion: STEP_ENGINE_VERSION, catalogGeneration: catalog.catalogGeneration } : null;
}
export function playerInGeneration(player, catalog) {
  const assigned = catalog?.assets?.[String(player?.assetId ?? '')];
  return Boolean(assigned && player?.catalogSeason === 19 && player.catalogGeneration === catalog.catalogGeneration && player.overall_rating === assigned.overall_rating && player.pos === assigned.pos && assigned.positions.every(pos => player.positions?.includes(pos)) && player.positions?.length === assigned.positions.length && assigned.tags?.length === player.tags?.length && assigned.tags?.every(tag => player.tags.includes(tag)) && Object.keys(assigned.stats).every(key => player.stats?.[key] === assigned.stats[key]));
}
export function stepRoster(catalog, livePlayers = [], walletPlayers = []) {
  if (!catalog) return [];
  const players = new Map();
  // Live selected players and bench carry authoritative roles, lanes, injuries.
  // Wallet players contribute only verified assignments and cannot override live.
  for (const player of [...walletPlayers, ...livePlayers]) {
    if (playerInGeneration(player, catalog)) players.set(String(player.assetId), player);
  }
  return [...players.values()];
}
export function stepSetupFromModel(model, catalog, kickoff) {
  const evidence = stepOpponentEvidence(model, catalog, kickoff);
  return evidence?.complete ? evidence.variants[0]?.setup ?? null : null;
}
export function stepOpponentEvidence(model, catalog, kickoff) {
  if (!catalog || model?.isDefaultLineup || model?.players?.length !== 5 || !model.players.every((player, index) => player.slotNumber === index + 1 && playerInGeneration(player, catalog))) return null;
  const projected = projectModelAtKickoff(model, kickoff);
  const data = readTacticEvidence(projected.tactics, projected.players);
  try {
    const variants = hypotheticalTactics(data, projected.players).map(({ key, tactics }) => ({
      key, setup: validateStepSetup({ formation: projected.formationKey, lineup: projected.players, tactics }, catalog.catalogGeneration),
    }));
    return variants.length ? { ...data, variants } : null;
  } catch { return null; }
}
