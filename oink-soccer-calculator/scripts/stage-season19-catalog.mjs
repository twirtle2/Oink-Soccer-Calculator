#!/usr/bin/env node
// Stage, never publish: the pinned FC27 candidates are not NFT assignments.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { CORE_STAT_FIELDS, normalizeS19Attributes, validateS19Catalog } from '../src/lib/season19Data.js';

const UPSTREAM = 'https://github.com/stein-f/oink-soccer-common';
export const PINNED_DATASET_SHA256 = 'e73723faf44936c6d77142b42e9b9be8891b91f5c7d957a3319e9d16ad52e93f';
const digest = (input) => createHash('sha256').update(input).digest('hex');

export function readCsv(input, required) {
  const rows = [];
  let row = [], value = '', quoted = false, closed = false;
  for (let i = 0; i < input.length; ++i) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { value += '"'; ++i; }
      else if (c === '"') { quoted = false; closed = true; }
      else value += c;
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(value); value = ''; closed = false;
      if (c !== ',') {
        if (c === '\r' && input[i + 1] === '\n') ++i;
        rows.push(row); row = [];
      }
    } else if (c === '"' && value === '' && !closed) quoted = true;
    else {
      if (closed || c === '"') throw new Error('Malformed CSV quoted field.');
      value += c;
    }
  }
  if (quoted) throw new Error('Unterminated CSV quoted field.');
  if (row.length || value.length || closed) rows.push([...row, value]);
  const [header, ...records] = rows;
  if (!header || new Set(header).size !== header.length || required.some((key) => !header.includes(key))) {
    throw new Error('CSV missing required or has duplicate headers.');
  }
  return records.map((record, i) => {
    if (record.length !== header.length) throw new Error(`CSV row ${i + 2}: wrong number of columns.`);
    return Object.fromEntries(header.map((key, j) => [key, record[j]]));
  });
}

const STEP_COLUMNS = {
  dribbling: ['dribbling', 'skill_dribbling', 'movement_agility', 'movement_balance'],
  passing: ['passing', 'attacking_short_passing', 'mentality_vision', 'skill_long_passing'],
  crossing: ['attacking_crossing', 'skill_curve'],
  pace: ['movement_acceleration', 'movement_sprint_speed'],
  strength: ['power_strength', 'power_jumping'],
  interceptions: ['mentality_interceptions'],
  positioning: ['mentality_positioning'],
  marking: ['defending_marking_awareness'],
  shot_power: ['power_shot_power', 'power_long_shots'],
  gk_reflexes: ['goalkeeping_reflexes', 'goalkeeping_diving'],
  gk_handling: ['goalkeeping_handling'],
  gk_one_on_one: ['goalkeeping_speed', 'goalkeeping_positioning', 'goalkeeping_positioning'],
};
const OTHER_COLUMNS = {
  SPD: ['pace'], ATT: ['shooting'], CTL: ['passing'], DEF: ['defending'],
  GKP: ['goalkeeping_handling'], AGG: ['mentality_aggression'],
  WRT: ['power_stamina'], FIN: ['attacking_finishing'],
  HDG: ['attacking_heading_accuracy', 'power_jumping'],
  TEC: ['skill_curve', 'skill_fk_accuracy', 'power_long_shots'], CMP: ['mentality_composure'],
  TCK: ['defending_standing_tackle', 'defending_sliding_tackle', 'mentality_interceptions'],
};
const RATING_COLUMNS = [...new Set(['overall', ...Object.values(STEP_COLUMNS).flat(), ...Object.values(OTHER_COLUMNS).flat()])];
const readRating = (row, key) => {
  const value = row[key];
  if (value === '' || value === '0') return null; // upstream skips zero in positive averages
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100) throw new Error(`Invalid FC27 rating ${key} for ${row.sofifa_id}.`);
  return Number(value);
};
const average = (row, columns) => {
  const values = columns.map((key) => readRating(row, key)).filter((value) => value !== null);
  return values.length ? Math.floor(values.reduce((a, b) => a + b, 0) / values.length) : null;
};

const POSITION_MAP = {
  GK: 'GK', CB: 'DF', LCB: 'DF', RCB: 'DF', LB: 'DF', LWB: 'DF', RB: 'DF', RWB: 'DF', CDM: 'DF', LDM: 'DF', RDM: 'DF',
  CM: 'MF', LCM: 'MF', RCM: 'MF', CAM: 'MF', LAM: 'MF', RAM: 'MF', LM: 'MF', LW: 'MF', RM: 'MF', RW: 'MF',
  CF: 'FW', LF: 'FW', RF: 'FW', ST: 'FW', LS: 'FW', RS: 'FW',
};

export function readCandidates(csv) {
  const candidates = new Map();
  const rows = readCsv(csv, ['sofifa_id', 'short_name', 'player_positions', 'club_position', ...RATING_COLUMNS]);
  for (const row of rows) {
    if (!/^(?:\d+|L\d+)$/.test(row.sofifa_id) || !row.short_name.trim() || !row.player_positions.trim()
       || candidates.has(row.sofifa_id)) throw new Error(`Invalid or duplicate FC27 player ID ${row.sofifa_id}.`);
    const playerPositions = row.player_positions.split(',').map((value) => POSITION_MAP[value.trim()]);
    if (playerPositions.some((position) => !position)) throw new Error(`Unknown FC27 position for ${row.sofifa_id}.`);
    const clubPosition = POSITION_MAP[row.club_position.trim()];
    const pos = clubPosition || playerPositions[0];
    const positions = [...new Set([clubPosition, ...playerPositions].filter(Boolean))];
    const overall = readRating(row, 'overall');
    if (!overall) throw new Error(`No overall rating for ${row.sofifa_id}.`);
    for (const key of RATING_COLUMNS) readRating(row, key);
    const stats = Object.fromEntries(Object.entries({...OTHER_COLUMNS, ...STEP_COLUMNS})
      .map(([key, columns]) => [key, average(row, columns)]));
    // Upstream's only deterministic core fallback. Other missing core ratings
    // require the official block-seeded RNG and remain unknown.
    stats.SPD ??= overall;
    candidates.set(row.sofifa_id, { fifaPlayerId: row.sofifa_id, playerName: row.short_name,
      pos, positions, overall_rating: overall, stats, legend: row.sofifa_id.startsWith('L') });
  }
  if (!candidates.size) throw new Error('Empty FC27 candidate dataset.');
  return candidates;
}

export function stageAssignedCatalog({ candidates, assignmentCsv, authoritative, datasetSha256 }) {
  if (authoritative?.season !== 19 || authoritative?.dataset !== 'fc27'
    || authoritative?.datasetSha256 !== datasetSha256
    || authoritative?.sourceRepo !== UPSTREAM || !/^[a-f0-9]{40}$/.test(authoritative?.sourceRef || '')
    || !Array.isArray(authoritative?.players)) throw new Error('Missing verified official S19 attribute export metadata.');
  const rows = readCsv(assignmentCsv, ['player_id', 'asset_name', 'fifa_player_id', 'player_name']);
  const assignedById = new Map();
  for (const record of authoritative.players) {
    if (!/^\d+$/.test(record.assetId) || assignedById.has(record.assetId)) throw new Error('Duplicate or invalid authoritative asset ID.');
    assignedById.set(record.assetId, record);
  }
  if (!rows.length || rows.length !== assignedById.size || authoritative.assignmentCount !== rows.length) {
    throw new Error('Official assignment and attribute counts do not match.');
  }
  const generation = digest(JSON.stringify({ season: 19, sourceRef: authoritative.sourceRef, datasetSha256,
    rows, players: [...assignedById.values()].sort((a, b) => a.assetId.localeCompare(b.assetId)) }));
  const assets = {};
  for (const row of rows) {
    const id = row.player_id.match(/^(?:Algorand:|AlgorandAsset:)?(\d+)$/)?.[1];
    const candidate = candidates.get(row.fifa_player_id);
    const record = assignedById.get(id);
    if (!id || Object.hasOwn(assets, id) || !candidate || !record || record.fifaPlayerId !== row.fifa_player_id
      || !row.asset_name.trim() || row.player_name !== candidate.playerName
      || record.attributes?.based_on_player !== candidate.playerName) throw new Error(`Missing, duplicate or inconsistent assignment: ${row.player_id}.`);
    const normalized = normalizeS19Attributes(record.attributes);
    if (normalized.overall_rating !== candidate.overall_rating) throw new Error(`OVR mismatch for ${id}.`);
    if (normalized.pos !== candidate.pos || normalized.positions.length !== candidate.positions.length ||
        !normalized.positions.every((position) => candidate.positions.includes(position))) {
      throw new Error(`Position mismatch for ${id}.`);
    }
    for (const [key, raw] of Object.entries(candidate.stats)) {
      // Zero core values requiring a random draw are deliberately not re-derived.
      if (raw === null) {
        if (Object.hasOwn(CORE_STAT_FIELDS, key) && !['SPD','WRT','FIN','HDG','TEC','CMP','TCK'].includes(key)
          && normalized.stats[key] >= 5 && normalized.stats[key] <= 30) continue;
        throw new Error(`Unverifiable candidate rating ${key} for ${id}.`);
      }
      if (normalized.stats[key] !== raw) throw new Error(`Candidate rating mismatch ${key} for ${id}.`);
    }
    assets[id] = { ...normalized, assetId: id, assetKey: row.player_id,
      assetName: row.asset_name, fifaPlayerId: row.fifa_player_id, playerName: row.player_name,
      season: 19, catalogSeason: 19, catalogGeneration: generation };
  }
  return validateS19Catalog({ season: 19, dataset: 'fc27', status: 'verified',
    sourceRepo: UPSTREAM, sourceRef: authoritative.sourceRef, catalogGeneration: generation,
    assignmentCount: rows.length, assets });
}

const main = () => {
  const [datasetPath, assignmentPath, attributesPath, outputPath] = process.argv.slice(2);
  if (!datasetPath) throw new Error('Usage: node scripts/stage-season19-catalog.mjs <pinned FC27 CSV> [official assignments CSV official attributes JSON private output.json]');
  const raw = readFileSync(datasetPath);
  const sha = digest(raw);
  if (sha !== PINNED_DATASET_SHA256) throw new Error('FC27 dataset hash does not match the pinned upstream source.');
  const candidates = readCandidates(raw.toString('utf8'));
  if (candidates.size !== 17890 || [...candidates.values()].filter((p) => p.legend).length !== 41) throw new Error('Unexpected pinned FC27 dataset count.');
  if (!assignmentPath && !attributesPath && !outputPath) {
    console.log(JSON.stringify({ season: 19, dataset: 'fc27', candidateCount: candidates.size,
      status: 'awaiting-official-allocations', sha256: sha }));
    return;
  }
  if (!assignmentPath || !attributesPath || !outputPath) throw new Error('All three assignment arguments must be supplied.');
  const catalog = stageAssignedCatalog({ candidates, assignmentCsv: readFileSync(assignmentPath, 'utf8'),
    authoritative: JSON.parse(readFileSync(attributesPath, 'utf8')), datasetSha256: sha });
  // Fail if the target already exists; publication is a separate reviewed step.
  writeFileSync(outputPath, JSON.stringify(catalog), { flag: 'wx' });
  console.log(`Validated ${catalog.assignmentCount} S19 assignments; staged at ${outputPath}. No manifest changed.`);
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
