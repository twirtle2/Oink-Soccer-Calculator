// TEST ONLY: wholly fictional S19 assignments for offline browser/worker
// fixtures. These IDs, ratings, sourceRef and catalogGeneration do not come
// from the game and must never be installed in public/data or an actual API.
import { createHash } from 'node:crypto';
import { CORE_STAT_FIELDS, STEP_STAT_KEYS, normalizeS19Attributes, validateS19Catalog } from '../src/lib/season19Data.js';

export function makeSyntheticS19Fixture() {
  const catalogGeneration = createHash('sha256').update('SYNTHETIC S19 BROWSER TEST ONLY v1').digest('hex');
  const sourceRef = createHash('sha1').update('SYNTHETIC S19 ASSIGNMENT SOURCE ONLY v1').digest('hex');
  const sourceRepo = 'https://github.com/stein-f/oink-soccer-common';
  const assets = {};
  const teams = {};
  const walletAssetIds = [];
  for (const [side, teamId, start, formation, selected] of [
    ['Home', 'AlgorandAsset:900000000001', 900000001000, 'The Box', [0,1,2,5,6]],
    ['Away', 'AlgorandAsset:900000000002', 900000002000, 'The Diamond', [0,1,3,4,5]],
  ]) {
    const roster = [
      ['Goalkeeper'], ['Defense'], ['Defense'], ['Midfield'], ['Midfield'],
      ['Attack'], ['Attack'], ['Defense','Midfield'], ['Midfield','Attack'],
    ].map((positions, i) => {
      const assetId = String(start + i);
      const name = `Synthetic ${side} player ${i + 1}`;
      const fields = [...Object.values(CORE_STAT_FIELDS), ...STEP_STAT_KEYS];
      const attributes = {
        ...Object.fromEntries(fields.map((key, j) => [key, 31 + (17*i + 11*j + (side === 'Away' ? 7 : 0)) % 65])),
        overall_rating: 68 + i,
        based_on_player: name,
        position: positions[0],
        positions,
        tags: [],
      };
      // Ensure one distinct goalkeeper profile and diverse field specialists.
      if (positions[0] === 'Goalkeeper') {
        Object.assign(attributes, {goalkeeper_rating: 88, gk_reflexes: 91, gk_handling: 85, gk_one_on_one: 82});
      }
      assets[assetId] = { ...normalizeS19Attributes(attributes),
        assetId, assetKey: `Algorand:${assetId}`, assetName: name,
        fifaPlayerId: String(start + i), playerName: name, season: 19,
        catalogSeason: 19, catalogGeneration };
      if (side === 'Home') walletAssetIds.push(assetId);
      return { asset: { id: assetId, name }, player_attributes: attributes };
    });
    const slots = Object.fromEntries(selected.map((i, slot) => [String(slot+1),
      { ...roster[i], role: slot === 1 ? (side === 'Home' ? 'playmaker' : 'ball_winner') : '' }]));
    teams[teamId] = { team: { id: teamId, custom_name: `Synthetic ${side} FC`, formation,
      tactics: { Press: 'medium', Tempo: 'normal', LineHeight: 'normal',
        SetPieceTaker: roster[selected[1]].asset.id } },
      team_selection: { slots, not_selected: roster.filter((_, i) => !selected.includes(i)) } };
  }
  const catalog = validateS19Catalog({ season: 19, dataset: 'fc27', status: 'verified',
    sourceRepo, sourceRef, catalogGeneration, assignmentCount: Object.keys(assets).length, assets });
  const manifest = { currentSeason: 19, catalogFile: 'playable-assets.s19.json',
    catalogGeneration, sourceRef, sourceRepo };
  return { manifest, catalog, teams, walletAssetIds, myTeamId: 'AlgorandAsset:900000000001',
    opponentTeamId: 'AlgorandAsset:900000000002' };
}
