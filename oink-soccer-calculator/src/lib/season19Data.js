// Canonical schema of official v2.1.1 PlayerAttributes, separate from the
// dataset's candidate ratings. The engine should only receive assigned data.
export const S19_DATASET = 'fc27';
export const S19_SEASON = 19;
export const S19_UNAVAILABLE = 'Season 19 player assignments are not available or could not be verified.';

export const STEP_STAT_KEYS = Object.freeze([
  'dribbling', 'passing', 'crossing', 'pace', 'strength', 'interceptions',
  'positioning', 'marking', 'shot_power', 'gk_reflexes', 'gk_handling', 'gk_one_on_one',
]);
export const CORE_STAT_FIELDS = Object.freeze({
  SPD: 'speed_rating', ATT: 'attack_rating', CTL: 'control_rating', DEF: 'defense_rating',
  GKP: 'goalkeeper_rating', AGG: 'aggression_rating', WRT: 'work_rate', FIN: 'finishing',
  HDG: 'heading', TEC: 'technique', CMP: 'composure', TCK: 'tackling',
});
const POSITIONS = Object.freeze({ Goalkeeper: 'GK', Defense: 'DF', Midfield: 'MF', Attack: 'FW' });
const isRating = (value) => Number.isInteger(value) && value >= 1 && value <= 100;
const isGeneration = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isRef = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const fail = (detail) => { throw new Error(`${S19_UNAVAILABLE} ${detail}`); };

export function normalizeS19Attributes(attributes) {
  if (!attributes || typeof attributes !== 'object') fail('Missing assigned player attributes.');
  const stats = {};
  for (const [key, field] of [
    ...Object.entries(CORE_STAT_FIELDS),
    ...STEP_STAT_KEYS.map((field) => [field, field]),
  ]) {
    if (!Object.hasOwn(attributes, field) || !isRating(attributes[field])) {
      fail(`Missing or invalid assigned rating: ${field}.`);
    }
    stats[key] = attributes[field];
  }
  if (!isRating(attributes.overall_rating)) fail('Missing or invalid overall_rating.');
  const pos = POSITIONS[attributes.position];
  const positions = Array.isArray(attributes.positions) ? attributes.positions.map((p) => POSITIONS[p]) : [];
  if (!pos || !positions.length || positions.some((p) => !p) || !positions.includes(pos)) {
    fail('Invalid assigned playing positions.');
  }
  if (!Object.hasOwn(attributes, 'tags') || (attributes.tags !== null &&
      (!Array.isArray(attributes.tags) || attributes.tags.some((tag) => typeof tag !== 'string')))) {
    fail('Invalid assigned player tags.');
  }
  return { pos, positions: [...new Set(positions)], stats, ovr: attributes.overall_rating,
    overall_rating: attributes.overall_rating, tags: [...(attributes.tags || [])] };
}

export function validateS19Catalog(catalog) {
  if (!catalog || catalog.season !== S19_SEASON || catalog.dataset !== S19_DATASET
      || catalog.status !== 'verified' || !isGeneration(catalog.catalogGeneration)
      || !isRef(catalog.sourceRef)
      || catalog.sourceRepo !== 'https://github.com/stein-f/oink-soccer-common') {
    fail('Invalid season or assignment generation.');
  }
  const entries = Object.entries(catalog.assets || {});
  if (!entries.length || catalog.assignmentCount !== entries.length) fail('Incomplete assignment count.');
  const fifaLegends = new Set();
  for (const [id, player] of entries) {
    if (!/^\d+$/.test(id) || id !== player.assetId || player.catalogSeason !== S19_SEASON
      || player.catalogGeneration !== catalog.catalogGeneration || player.season !== S19_SEASON
      || !/^(?:\d+|L\d+)$/.test(player.fifaPlayerId) ||
      !isRating(player.overall_rating) || player.ovr !== player.overall_rating
      || !Object.values(POSITIONS).includes(player.pos)
      || !Array.isArray(player.positions) || !player.positions.includes(player.pos)
      || player.positions.some((p) => !Object.values(POSITIONS).includes(p))
      || !Array.isArray(player.tags) || player.tags.some((tag) => typeof tag !== 'string')
      || [...Object.keys(CORE_STAT_FIELDS), ...STEP_STAT_KEYS].some((key) => !isRating(player.stats?.[key]))) {
      fail(`Invalid assigned player ${id}.`);
    }
    if (player.fifaPlayerId.startsWith('L')) {
      if (fifaLegends.has(player.fifaPlayerId)) fail(`Duplicate legend assignment ${player.fifaPlayerId}.`);
      fifaLegends.add(player.fifaPlayerId);
    }
  }
  return catalog;
}

// The live API is preferred over re-derived data, but cannot certify that an
// allocation belongs to S19 until a verified official assignment exists.
export function normalizeS19LivePlayer(attributes, assetId, catalog) {
  if (catalog?.season !== S19_SEASON || catalog?.status !== 'verified'
      || !isGeneration(catalog.catalogGeneration)) fail('No verified S19 catalog.');
  const assigned = catalog.assets?.[assetId];
  if (!assigned || assigned.catalogGeneration !== catalog.catalogGeneration) fail(`Unknown assigned player ${assetId}.`);
  const normalized = normalizeS19Attributes(attributes);
  const sameStats = Object.keys(assigned.stats).every((key) => assigned.stats[key] === normalized.stats[key]);
  const samePositions = assigned.positions.length === normalized.positions.length
    && assigned.positions.every((p) => normalized.positions.includes(p));
  const sameTags = assigned.tags.length === normalized.tags.length
    && assigned.tags.every((tag) => normalized.tags.includes(tag));
  if (!sameStats || !sameTags || !samePositions || assigned.pos !== normalized.pos
      || assigned.overall_rating !== normalized.overall_rating) {
    fail(`Live assignment for ${assetId} does not match the verified generation.`);
  }
  return { ...normalized, catalogSeason: S19_SEASON, season: S19_SEASON,
    catalogGeneration: catalog.catalogGeneration };
}
