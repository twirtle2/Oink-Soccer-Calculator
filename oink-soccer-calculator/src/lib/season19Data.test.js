import test from 'node:test';
import assert from 'node:assert/strict';
import { readCandidates, stageAssignedCatalog } from '../../scripts/stage-season19-catalog.mjs';
import { STEP_STAT_KEYS, CORE_STAT_FIELDS, normalizeS19Attributes, validateS19Catalog } from './season19Data.js';
import { fetchTeamLineup, normalizeSetPieceTaker } from './lostPigsTeamImport.js';
import { loadPlayableCatalog } from './playableCatalog.js';
import { buildWalletPlayers } from './walletSync.js';

// A small synthetic source row tests the actual allocation column contract;
// ratings are deliberately different to expose swapped fields or rounding.
const source = {
  sofifa_id: 'L0006', short_name: 'Synthetic legend keeper', player_positions: 'GK',
  club_position: '', overall: 90, pace: '', shooting: '', passing: '', defending: '',
  goalkeeping_handling: 83, mentality_aggression: 41, power_stamina: 52,
  attacking_finishing: 9, attacking_heading_accuracy: 7, power_jumping: 63,
  skill_curve: 13, skill_fk_accuracy: 17, power_long_shots: 23, mentality_composure: 71,
  defending_standing_tackle: 12, defending_sliding_tackle: 18, mentality_interceptions: 24,
  dribbling: '', skill_dribbling: 14, movement_agility: 63, movement_balance: 47,
  attacking_short_passing: 34, mentality_vision: 39, skill_long_passing: 55,
  attacking_crossing: 11, movement_acceleration: 42, movement_sprint_speed: 51,
  power_strength: 72, mentality_positioning: 15, defending_marking_awareness: 16,
  power_shot_power: 43, goalkeeping_reflexes: 90, goalkeeping_diving: 87,
  goalkeeping_speed: 46, goalkeeping_positioning: 90,
};
const csv = (...rows) => [Object.keys(source).join(','), ...rows.map((row) => Object.keys(source).map((key) => row[key]).join(','))].join('\n');
const stats = { SPD: 90, ATT: 19, CTL: 21, DEF: 23, GKP: 83, AGG: 41,
  WRT: 52, FIN: 9, HDG: 35, TEC: 17, CMP: 71, TCK: 18,
  dribbling: 41, passing: 42, crossing: 12, pace: 46, strength: 67,
  interceptions: 24, positioning: 15, marking: 16, shot_power: 33,
  gk_reflexes: 88, gk_handling: 83, gk_one_on_one: 75 };
const attrs = { ...Object.fromEntries(Object.entries(CORE_STAT_FIELDS).map(([key, field]) => [field, stats[key]])),
  ...Object.fromEntries(STEP_STAT_KEYS.map((key) => [key, stats[key]])),
  overall_rating: 90, based_on_player: 'Synthetic legend keeper', position: 'Goalkeeper', positions: ['Goalkeeper'], tags: null };
const assignmentCsv = 'player_id,asset_name,fifa_player_id,player_name\nAlgorand:42,Synthetic NFT,L0006,Synthetic legend keeper';
const authoritative = { season: 19, dataset: 'fc27', datasetSha256: 'fixture',
  sourceRepo: 'https://github.com/stein-f/oink-soccer-common', sourceRef: 'a'.repeat(40),
  assignmentCount: 1, players: [{ assetId: '42', fifaPlayerId: 'L0006', attributes: attrs }] };
const fixture = () => ({ candidates: readCandidates(csv(source)), assignmentCsv, authoritative, datasetSha256: 'fixture' });


// A full synthetic assignment generation allows meaningful testing of the
// actual import boundary, including the two-player lines and bench separation.
const lineupFixture = () => {
  const seedCatalog = stageAssignedCatalog(fixture());
  const byId = {};
  const slots = {};
  for (let i = 1; i <= 6; i++) {
    const assetId = String(41 + i);
    const position = i === 1 ? 'Goalkeeper' : i <= 3 ? 'Defense' : 'Attack';
    const attributes = { ...attrs, position, positions: [position], overall_rating: i === 6 ? 100 : 90,
      based_on_player: `Synthetic assigned player ${i}`,
      aggression_rating: 40 + i, goalkeeper_rating: 20 + i };
    const normalized = normalizeS19Attributes(attributes);
    byId[assetId] = { ...seedCatalog.assets['42'], ...normalized, assetId, assetKey: `Algorand:${assetId}`,
      fifaPlayerId: i === 1 ? 'L0006' : String(100 + i) };
    slots[i] = { asset: { id: assetId }, player_attributes: attributes, role: i === 2 ? 'playmaker' : '' };
  }
  const bench = slots[6]; delete slots[6];
  return { catalog: validateS19Catalog({...seedCatalog, assignmentCount: 6, assets: byId}),
    payload: { team: { formation: 'The Box', tactics: { Press: 'medium', Tempo: 'normal',
      LineHeight: 'normal', SetPieceTaker: 43 } },
      team_selection: {slots, not_selected: [bench]} } };
};

test('FC27 candidate normalization retains L-prefixed legend, separates pace from speed and leaves seed-dependent GK composites unknown', () => {
  const candidate = readCandidates(csv(source)).get('L0006');
  assert.equal(candidate.legend, true);
  assert.equal(candidate.stats.SPD, 90);
  assert.equal(candidate.stats.ATT, null);
  assert.equal(candidate.stats.CTL, null);
  assert.equal(candidate.stats.DEF, null);
  assert.equal(candidate.stats.pace, 46);
  assert.equal(candidate.stats.dribbling, 41);
  assert.equal(candidate.stats.passing, 42);
  assert.equal(candidate.stats.gk_reflexes, 88);
  assert.equal(candidate.stats.gk_one_on_one, 75);
});

test('FC27 candidate schema and duplicate IDs fail closed; no missing columns silently treated as zero', () => {
  assert.throws(() => readCandidates(csv(source, source)), /duplicate FC27 player ID/);
  assert.throws(() => readCandidates(csv(source).replace('goalkeeping_speed', 'unknown_speed')), /missing required/);
});

test('assignment staging preserves reported seed-dependent values and validates every specialist, ID, generation and legend uniqueness', () => {
  const catalog = stageAssignedCatalog(fixture());
  assert.deepEqual(catalog.assets['42'].stats, stats);
  assert.equal(catalog.assets['42'].overall_rating, 90);
  const walletPlayer = buildWalletPlayers(new Set(['42']), catalog.assets).walletPlayers[0];
  assert.equal(walletPlayer.catalogSeason, 19);
  assert.equal(walletPlayer.catalogGeneration, catalog.catalogGeneration);
  assert.equal(walletPlayer.overall_rating, 90);
  assert.throws(() => stageAssignedCatalog({...fixture(), assignmentCsv: assignmentCsv.replace('L0006', 'L0007')}), /inconsistent assignment/);
  const missing = {...attrs}; delete missing.gk_handling;
  assert.throws(() => normalizeS19Attributes(missing), /gk_handling/);
  assert.throws(() => normalizeS19Attributes({...attrs, pace: 0}), /pace/);
  assert.throws(() => validateS19Catalog({...catalog, season: 18}), /Invalid season/);
  assert.throws(() => validateS19Catalog({...catalog, assets: {...catalog.assets, '42': {...catalog.assets['42'], catalogGeneration: 'b'.repeat(64)}}}), /Invalid assigned player/);
  const duplicate = {...catalog.assets['42'], assetId: '43'};
  assert.throws(() => validateS19Catalog({...catalog, assignmentCount: 2, assets: {...catalog.assets, '43': duplicate}}), /Duplicate legend/);
});

test('S19 catalog load does not fall back to S18 or unverified live team payloads', async () => {
  const original = global.fetch;
  try {
    const calls = [];
    global.fetch = async (url) => {
      calls.push(url);
      return { ok: true, json: async () => ({ currentSeason: 18, catalogFile: 'playable-assets.s18.json' }) };
    };
    await assert.rejects(loadPlayableCatalog({season: 19}), /Season 19 player assignments/);
    assert.equal(calls.length, 1);

    const { catalog, payload } = lineupFixture();
    payload.team_selection.slots[1].player_attributes.overall_rating = 85;
    global.fetch = async () => ({ ok: true, json: async () => payload });
    await assert.rejects(fetchTeamLineup('1', {season: 19}), /Season 19 player assignments/);
    await assert.rejects(fetchTeamLineup('1', {season: 19, catalog}), /does not match the verified generation/);
  } finally { global.fetch = original; }
});


test('live S19 import preserves all assigned ratings and exact global/line-local slot ordering across formations', async () => {
  const original = global.fetch;
  const {catalog, payload} = lineupFixture();
  try {
    global.fetch = async () => ({ ok: true, json: async () => payload });
    for (const [formation, shape, indices] of [
      ['The Box', ['GK','DF','DF','FW','FW'], [0,0,1,0,1]],
      ['The Diamond', ['GK','DF','MF','MF','FW'], [0,0,0,1,0]],
      ['The Pyramid', ['GK','DF','DF','MF','FW'], [0,0,1,0,0]],
      ['The Y', ['GK','DF','MF','FW','FW'], [0,0,0,0,1]],
    ]) {
      payload.team.formation = formation;
      const result = await fetchTeamLineup('1', {season: 19, catalog});
      assert.deepEqual(result.players.map(p=>p.slotNumber), [1,2,3,4,5]);
      assert.deepEqual(result.players.map(p=>p.slotIndex), indices);
      assert.deepEqual(result.players.map(p=>p.selectedPosition), shape);
      // Player attributes remain independent of the position assigned in
      // this formation; even an outfielder keeps its source GK and aggression.
      assert.equal(result.players[1].stats.GKP, 22);
      assert.equal(result.players[1].stats.AGG, 42);
      assert.equal(result.players[1].stats.pace, 46);
      assert.equal(result.players[1].role, 'playmaker');
      assert.equal(result.tactics.setPieceTaker, result.players[1].id);
      assert.equal(result.availablePlayers[5].slotNumber, undefined);
      assert.equal(result.availablePlayers[5].slotIndex, undefined);
      assert.equal(result.availablePlayers[5].selectedPosition, null);
      assert.equal(result.availablePlayers[5].overall_rating, 100);
    }
    payload.team_selection.slots['0'] = payload.team_selection.slots['5'];
    delete payload.team_selection.slots['5'];
    await assert.rejects(fetchTeamLineup('1', {season: 19, catalog}), /Missing authoritative lineup slots/);
  } finally { global.fetch = original; }
  assert.equal(normalizeSetPieceTaker({setPieceTaker: '43'}, [{id: 7, assetId: '43'}]).setPieceTaker, '7');
});
