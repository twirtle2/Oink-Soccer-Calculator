// Sync only data published by the official project and reproduced by the
// pinned v2.1.1 allocator. No candidate-only catalog can activate S19.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PINNED_DATASET_SHA256, readCandidates, stageAssignedCatalog } from './stage-season19-catalog.mjs';
import { validateS19Catalog } from '../src/lib/season19Data.js';
import { fetchLeagueTeamsIndex, fetchLeagueRoundFixtures, fetchTeamLineup, fetchTeamBoostState } from '../src/lib/lostPigsTeamImport.js';
import { stepSetupFromModel } from '../src/lib/stepReadiness.js';
import { resolveFixtureSides } from '../src/lib/simulationReadiness.js';
import { getKnownFixtureBoostState, knownItemEffectiveness } from '../src/lib/fixtureBoosts.js';

export const OFFICIAL_REPO = 'https://github.com/stein-f/oink-soccer-common';
export const PINNED_V2_TREE = '7c302bf0970fdfa5ede8c0a2574409e324379b77';
const COUNTER = 'https://api.thelostpigs.com/soccer/game-counter';
export const S19_SOURCE_FILES = {
  dataset: 'cmd/allocation/fifa_players_fc27.csv',
  assets: 'cmd/allocation/s19/eligible_assets.csv',
  assignments: 'cmd/allocation/s19/out/assigned_players.csv',
};
export const S19_CATALOG_FILE = 'playable-assets.s19.json';
export const MANIFEST_FILE = 'playable-catalog-manifest.json';
const sha = (raw) => createHash('sha256').update(raw).digest('hex');
const bytes = (data) => Buffer.from(JSON.stringify(data));
const git = (root, args, binary = false) => execFileSync('git', args, {
  cwd: root, encoding: binary ? null : 'utf8', maxBuffer: 128 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
});

// Read committed bytes rather than following files, symlinks, or local edits.
export function committedFile(root, file, optional = false) {
  const tree = git(root, ['ls-tree', 'HEAD', '--', file]).trim();
  if (!tree && optional) return null;
  if (!/^100644 blob [a-f0-9]{40}\t/.test(tree) || tree.split('\t')[1] !== file) {
    throw new Error(`Missing or invalid official committed file: ${file}`);
  }
  return git(root, ['show', `HEAD:${file}`], true);
}

// Select the newest first-parent commit that actually changed one of the
// allocation inputs, not an unrelated HEAD timestamp. The checkout may be
// shallow: prove the candidate has a real relevant diff, deepen from the
// immutable inspected HEAD only when needed, and stop rather than guessing.
export function stableAllocationEvidence(root, expectedTree = PINNED_V2_TREE) {
  const sourcePaths = ['cmd/allocation/config.json', ...Object.values(S19_SOURCE_FILES), 'v2'];
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Invalid current official revision.');
  let ref = null;
  for (const deepen of [0, 32, 64, 128]) {
    if (deepen) execFileSync('git', ['fetch', '--no-tags', `--deepen=${deepen}`, '--filter=blob:none', 'origin', head], {
      cwd: root, stdio: 'inherit', timeout: 120000,
    });
    const candidate = git(root, ['log', '--first-parent', '-1', '--format=%H', head, '--', ...sourcePaths]).trim();
    if (!/^[a-f0-9]{40}$/.test(candidate)) throw new Error('No official allocation evidence commit.');
    const [, parent] = git(root, ['rev-list', '--parents', '-n', '1', candidate]).trim().split(/\s+/);
    if (!parent && git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true') continue;
    const relevantDiff = parent
      ? git(root, ['diff', '--name-only', parent, candidate, '--', ...sourcePaths]).trim()
      : git(root, ['diff-tree', '--root', '-r', '--no-commit-id', '--name-only', candidate, '--', ...sourcePaths]).trim();
    if (!relevantDiff) throw new Error('Unable to prove a relevant official allocation commit.');
    ref = candidate;
    break;
  }
  if (!ref) throw new Error('Official allocation evidence lies beyond bounded history; no catalog published.');
  // All exact blobs/tree at the chosen official evidence commit must match
  // the inspected latest official checkout. Its engine tree remains pinned.
  for (const sourcePath of sourcePaths) {
    const latestObject = git(root, ['rev-parse', `${head}:${sourcePath}`]).trim();
    const evidenceObject = git(root, ['rev-parse', `${ref}:${sourcePath}`]).trim();
    if (latestObject !== evidenceObject) throw new Error(`Official allocation evidence does not match current source: ${sourcePath}`);
    if (sourcePath === 'v2' && latestObject !== expectedTree) throw new Error('Official allocator tree changed; review and re-pin.');
  }
  return { sourceRef: ref, generatedAt: git(root, ['show', '-s', '--format=%cI', ref]).trim() };
}

export function s19Readiness(config, counter, currentManifest, hasFiles) {
  if (config?.current_season !== 19) throw new Error('Unsupported allocation season for S19 sync.');
  if (!Array.isArray(config.seasons)) throw new Error('Malformed official allocation config.');
  const entries = config.seasons.filter((entry) => entry?.season === 19);
  if (entries.length !== 1 || entries[0].assets_path !== S19_SOURCE_FILES.assets ||
      !Number.isSafeInteger(entries[0].round) || entries[0].round <= 0) {
    throw new Error('Invalid or ambiguous official S19 allocation entry.');
  }
  if (!Number.isSafeInteger(counter?.season) || counter.season < 18 || counter.season > 19) {
    throw new Error('Unexpected official game season; review engine compatibility.');
  }
  if (counter.season !== 19 || !hasFiles) {
    if (currentManifest?.currentSeason === 19) {
      throw new Error('Previously verified S19 source is no longer available; refused replacement.');
    }
    return { ready: false, reason: counter.season !== 19 ? 'waiting-for-live-s19' : 'waiting-for-official-assignments' };
  }
  return { ready: true, round: entries[0].round };
}

export function validateReplayExport(exported, { sourceRef, round, dataset, assets, assignments }) {
  if (sha(dataset) !== PINNED_DATASET_SHA256 ||
      exported?.season !== 19 || exported?.dataset !== 'fc27' ||
      exported?.sourceRef !== sourceRef || exported?.sourceRepo !== OFFICIAL_REPO ||
      exported?.datasetSha256 !== sha(dataset) ||
      exported?.round !== round || !/^[A-Z2-7]{52}$/.test(exported?.blockHash || '') ||
      exported?.eligibleAssetsSha256 !== sha(assets) ||
      exported?.assignmentsSha256 !== sha(assignments)) {
    throw new Error('Pinned allocator replay provenance does not match committed source.');
  }
  return {
    engine: 'v2.1.1', round, blockHash: exported.blockHash, datasetSha256: exported.datasetSha256,
    eligibleAssetsSha256: exported.eligibleAssetsSha256, assignmentsSha256: exported.assignmentsSha256,
  };
}

export function buildVerifiedFiles({ sourceRef, generatedAt, dataset, assets, assignments, exported, round }) {
  if (!/^[a-f0-9]{40}$/.test(sourceRef) || !Number.isFinite(Date.parse(generatedAt))) throw new Error('Invalid source metadata.');
  const allocationProof = validateReplayExport(exported, { sourceRef, round, dataset, assets, assignments });
  const candidates = readCandidates(dataset.toString('utf8'));
  if (candidates.size !== 17890 || [...candidates.values()].filter((p) => p.legend).length !== 41) {
    throw new Error('Unexpected pinned FC27 dataset count.');
  }
  const catalog = stageAssignedCatalog({
    candidates, assignmentCsv: assignments.toString('utf8'), authoritative: exported,
    datasetSha256: allocationProof.datasetSha256,
  });
  // Bind verified block evidence to the generation shared by every player.
  // This changes no ratings or assignments, only the versioned cache identity.
  catalog.catalogGeneration = sha(bytes({ allocationProof, assignmentGeneration: catalog.catalogGeneration }));
  for (const player of Object.values(catalog.assets)) player.catalogGeneration = catalog.catalogGeneration;
  catalog.allocationProof = allocationProof;
  validateS19Catalog(catalog);
  const manifest = {
    currentSeason: 19, catalogFile: S19_CATALOG_FILE, generatedAt,
    sourceRepo: OFFICIAL_REPO, sourceRef, catalogGeneration: catalog.catalogGeneration, allocationProof,
  };
  return { [S19_CATALOG_FILE]: bytes(catalog), [MANIFEST_FILE]: bytes(manifest) };
}

export function publishVerifiedFiles(dataDir, files, check = false) {
  // Only the generated catalog and manifest are mutable; never prune on a new
  // model or overwrite a valid generation after failed replay/availability.
  const names = [S19_CATALOG_FILE, MANIFEST_FILE];
  const changed = names.filter((name) => !existsSync(path.join(dataDir, name)) ||
    !readFileSync(path.join(dataDir, name)).equals(files[name]));
  if (check && changed.length) throw new Error(`Official S19 catalog drift: ${changed.join(', ')}`);
  if (!changed.length || check) return changed;
  const staging = mkdtempSync(path.join(dataDir, '.s19-stage-'));
  try {
    for (const name of changed) writeFileSync(path.join(staging, name), files[name], { flag: 'wx' });
    for (const name of changed) renameSync(path.join(staging, name), path.join(dataDir, name));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return changed;
}

// Check a bounded public fixture against the exact same importer and
// readiness gates as the app; no wallet lookup, signing or transactions.
// Do not persist team/player IDs or changing live fixture data in artifacts.
export async function verifyPublicFixture(catalog, counter, api = {
  index: fetchLeagueTeamsIndex, fixtures: fetchLeagueRoundFixtures,
  lineup: fetchTeamLineup, boosts: fetchTeamBoostState,
}) {
  const { byLeague } = await api.index();
  let sample = null;
  for (const [leagueId, teams] of Object.entries(byLeague || {}).sort(([a], [b]) => a.localeCompare(b)).slice(0, 3)) {
    if (!Array.isArray(teams) || teams.length < 2) continue;
    const teamIds = new Set(teams.map((team) => team.teamId));
    const current = Number.isSafeInteger(counter.league_round) && counter.league_round > 0 ? counter.league_round : 1;
    for (const round of [current, current + 1]) {
      const result = await api.fixtures({ leagueId, season: 19, round });
      if (result?.season !== 19 || result?.round !== round || !Array.isArray(result?.fixtures)) throw new Error('Invalid live fixture response.');
      const fixture = result.fixtures.find((entry) => !entry?.game_result && !entry?.cup_bye &&
        entry?.game_key && teamIds.has(entry.home_team_id) && teamIds.has(entry.away_team_id) &&
        entry.home_team_id !== entry.away_team_id && Number.isFinite(Date.parse(entry.game_time)));
      if (fixture) { sample = { leagueId, fixture }; break; }
    }
    if (sample) break;
  }
  if (!sample) throw new Error('No complete public S19 fixture available for live activation validation.');
  const { leagueId, fixture } = sample;
  const teamIds = [fixture.home_team_id, fixture.away_team_id];
  const sides = teamIds.map((id) => resolveFixtureSides(fixture, [id]));
  if (!sides[0]?.myHome || sides[1]?.myHome !== false || sides[0].opponentId !== teamIds[1] ||
      sides[1].opponentId !== teamIds[0]) throw new Error('Public fixture side binding failed.');
  const lineups = await Promise.all(teamIds.map((id) => api.lineup(id, { season: 19, catalog })));
  if (lineups.some((model, i) => model.teamId !== teamIds[i] || !stepSetupFromModel(model, catalog))) {
    throw new Error('Public S19 ordered slots or assigned attributes did not match the verified generation.');
  }
  const boosts = await Promise.all(teamIds.map((teamId) => api.boosts({ teamId, leagueId, season: 19 })));
  if (boosts.some((state) => !getKnownFixtureBoostState(state, Date.parse(fixture.game_time)))) {
    throw new Error('Public S19 fixture boost provenance could not be verified.');
  }
  const efficacyCount = boosts.filter((state) => knownItemEffectiveness(state) !== null).length;
  console.log(`Verified a public S19 fixture: both five-slot lineups, attributes, tactics, roles and baseline boost provenance. Known personalized item efficacy: ${efficacyCount}/2 teams; unknown efficacy withholds item advice.`);
}

async function fetchCounter() {
  const response = await fetch(COUNTER, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Official game counter returned ${response.status}`);
  return response.json();
}

function exportPinned({ projectRoot, sourceRef, round, dataset, assets, assignments }) {
  const temp = mkdtempSync(path.join(tmpdir(), 'oink-s19-authority-'));
  try {
    for (const [name, data] of Object.entries({ dataset, assets, assignments })) {
      writeFileSync(path.join(temp, `${name}.csv`), data, { flag: 'wx' });
    }
    // Run only our reviewed code and its checksummed, version-pinned Go module,
    // never scripts fetched in the upstream data checkout.
    const json = execFileSync('go', [
      'run', '-mod=readonly', './cmd/season19-export',
      '-dataset', path.join(temp, 'dataset.csv'), '-assets', path.join(temp, 'assets.csv'),
      '-assignments', path.join(temp, 'assignments.csv'), '-source-ref', sourceRef,
      '-round', String(round),
    ], { cwd: path.join(projectRoot, 'engine-wasm'), encoding: 'utf8',
      timeout: 180000, maxBuffer: 128 * 1024 * 1024 });
    return JSON.parse(json);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function syncSeason19({ commonRoot, projectRoot, check }) {
  const remote = git(commonRoot, ['remote', 'get-url', 'origin']).trim();
  if (![OFFICIAL_REPO, `${OFFICIAL_REPO}.git`].includes(remote)) throw new Error('Refusing unofficial allocation repository.');
  if (git(commonRoot, ['rev-parse', 'HEAD:v2']).trim() !== PINNED_V2_TREE) {
    throw new Error('Official engine/allocator source changed; review and re-pin before catalog activation.');
  }
  const config = JSON.parse(committedFile(commonRoot, 'cmd/allocation/config.json'));
  const dataDir = path.join(projectRoot, 'public/data');
  const currentManifest = JSON.parse(readFileSync(path.join(dataDir, MANIFEST_FILE), 'utf8'));
  const assets = committedFile(commonRoot, S19_SOURCE_FILES.assets, true);
  const assignments = committedFile(commonRoot, S19_SOURCE_FILES.assignments, true);
  const counter = await fetchCounter();
  const readiness = s19Readiness(config, counter, currentManifest, Boolean(assets && assignments));
  if (!readiness.ready) {
    console.log(`S19 pending: ${readiness.reason}; no files changed.`);
    return { verified: false, changed: [] };
  }
  const dataset = committedFile(commonRoot, S19_SOURCE_FILES.dataset);
  if (sha(dataset) !== PINNED_DATASET_SHA256) throw new Error('Official FC27 data changed; review pin.');
  const { sourceRef, generatedAt } = stableAllocationEvidence(commonRoot);
  const args = { projectRoot, sourceRef, round: readiness.round, dataset, assets, assignments };
  const exported = exportPinned(args);
  const files = buildVerifiedFiles({ ...args, generatedAt, exported });
  const newGeneration = JSON.parse(files[MANIFEST_FILE]).catalogGeneration;
  if (currentManifest.catalogGeneration !== newGeneration || process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    await verifyPublicFixture(JSON.parse(files[S19_CATALOG_FILE]), counter);
  }
  const changed = publishVerifiedFiles(dataDir, files, check);
  console.log(`Verified S19 block replay: ${exported.assignmentCount} assets, source ${sourceRef}, round ${readiness.round}; ${changed.length} changed file(s).`);
  return { verified: true, changed };
}
