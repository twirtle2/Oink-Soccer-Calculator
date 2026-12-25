import process from 'node:process';

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { s19Readiness, committedFile, publishVerifiedFiles, validateReplayExport, buildVerifiedFiles,
  verifyPublicFixture, stableAllocationEvidence, S19_SOURCE_FILES, S19_CATALOG_FILE, MANIFEST_FILE } from '../../scripts/sync-season19-catalog.mjs';
import { makeSyntheticS19Fixture } from '../../testdata/syntheticSeason19.mjs';

const config = { current_season: 19, seasons: [{ season: 19, assets_path: S19_SOURCE_FILES.assets, round: 1234 }] };
test('automatic activation waits for both official S19 counter and committed allocation files; no downgrade', () => {
  const manifest = { currentSeason: 18 };
  assert.deepEqual(s19Readiness(config, { season: 18 }, manifest, true), { ready: false, reason: 'waiting-for-live-s19' });
  assert.deepEqual(s19Readiness(config, { season: 19 }, manifest, false), { ready: false, reason: 'waiting-for-official-assignments' });
  assert.deepEqual(s19Readiness(config, { season: 19 }, manifest, true), { ready: true, round: 1234 });
  assert.throws(() => s19Readiness(config, { season: 18 }, { currentSeason: 19 }, true), /refused replacement/);
  assert.throws(() => s19Readiness(config, { season: 20 }, manifest, true), /Unexpected official game season/);
  assert.throws(() => s19Readiness({ ...config, seasons: [...config.seasons, ...config.seasons] }, { season: 19 }, manifest, true), /ambiguous/);
  assert.throws(() => s19Readiness({ ...config, seasons: [{ ...config.seasons[0], assets_path: '../../different.csv' }] }, { season: 19 }, manifest, true), /ambiguous/);
});

test('official source reader uses committed bytes only, rejects unknown paths and symlinks', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oink-source-fixture-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  try {
    git('init', '-q');
    writeFileSync(path.join(dir, 'source.csv'), 'original');
    symlinkSync('source.csv', path.join(dir, 'link.csv'));
    git('add', 'source.csv', 'link.csv');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    writeFileSync(path.join(dir, 'source.csv'), 'uncommitted');
    assert.equal(committedFile(dir, 'source.csv').toString(), 'original');
    assert.equal(committedFile(dir, 'missing.csv', true), null);
    assert.throws(() => committedFile(dir, 'missing.csv'), /invalid official committed/);
    assert.throws(() => committedFile(dir, 'link.csv'), /invalid official committed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('irrelevant official commits do not invalidate S19 allocation evidence, even from shallow checkout', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oink-evidence-fixture-'));
  const upstream = path.join(dir, 'upstream');
  const shallow = path.join(dir, 'shallow');
  mkdirSync(upstream);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (message) => {
    git(upstream, 'add', '.');
    git(upstream, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', message);
    return git(upstream, 'rev-parse', 'HEAD');
  };
  try {
    git(upstream, 'init', '-q');
    const inputs = ['cmd/allocation/config.json', ...Object.values(S19_SOURCE_FILES), 'v2/model.go'];
    for (const input of inputs) {
      mkdirSync(path.dirname(path.join(upstream, input)), { recursive: true });
      writeFileSync(path.join(upstream, input), `fictional fixture: ${input}`);
    }
    const allocationCommit = commit('official data fixture');
    const fixtureTree = git(upstream, 'rev-parse', 'HEAD:v2');
    const initial = stableAllocationEvidence(upstream, fixtureTree);
    assert.equal(initial.sourceRef, allocationCommit);
    writeFileSync(path.join(upstream, 'README.md'), 'unrelated documentation');
    const docsHead = commit('documentation only');
    assert.notEqual(docsHead, allocationCommit);
    assert.deepEqual(stableAllocationEvidence(upstream, fixtureTree), initial);
    git(dir, 'clone', '--quiet', '--depth=1', `file://${upstream}`, shallow);
    assert.equal(git(shallow, 'rev-parse', '--is-shallow-repository'), 'true');
    assert.deepEqual(stableAllocationEvidence(shallow, fixtureTree), initial);
    // The inspected checkout remains at the latest docs commit.
    assert.equal(git(shallow, 'rev-parse', 'HEAD'), docsHead);
    writeFileSync(path.join(upstream, S19_SOURCE_FILES.assignments), 'new fictional allocation');
    const next = commit('new assignment fixture');
    assert.equal(stableAllocationEvidence(upstream, fixtureTree).sourceRef, next);
    assert.throws(() => stableAllocationEvidence(upstream, '0'.repeat(40)), /allocator tree changed/);
    if (process.env.OINK_TEST_FIXTURE_DIR) {
      const exported = JSON.parse(readFileSync(path.join(process.env.OINK_TEST_FIXTURE_DIR, 'export.json')));
      const args = { round: exported.round, dataset: readFileSync(process.env.OINK_TEST_FC27_DATASET),
        assets: readFileSync(path.join(process.env.OINK_TEST_FIXTURE_DIR, 'assets.csv')),
        assignments: readFileSync(path.join(process.env.OINK_TEST_FIXTURE_DIR, 'assignments.csv')),
        exported: { ...exported, sourceRef: initial.sourceRef }, ...initial };
      const docsEvidence = stableAllocationEvidence(shallow, fixtureTree);
      assert.deepEqual(buildVerifiedFiles({ ...args, ...docsEvidence }), buildVerifiedFiles(args));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('publication changes only exact S19 files, is byte-idempotent, and drift check never writes', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oink-catalog-fixture-'));
  const files = { [S19_CATALOG_FILE]: Buffer.from('fictional replay'), [MANIFEST_FILE]: Buffer.from('fictional manifest') };
  try {
    writeFileSync(path.join(dir, 'playable-assets.s18.json'), 'preserve historical files');
    writeFileSync(path.join(dir, MANIFEST_FILE), 'old manifest');
    assert.throws(() => publishVerifiedFiles(dir, files, true), /catalog drift/);
    assert.equal(readFileSync(path.join(dir, MANIFEST_FILE), 'utf8'), 'old manifest');
    assert.deepEqual(readdirSync(dir).sort(), [MANIFEST_FILE, 'playable-assets.s18.json'].sort());
    assert.deepEqual(publishVerifiedFiles(dir, files), [S19_CATALOG_FILE, MANIFEST_FILE]);
    assert.deepEqual(publishVerifiedFiles(dir, files), []);
    assert.deepEqual(publishVerifiedFiles(dir, files, true), []);
    assert.equal(readFileSync(path.join(dir, 'playable-assets.s18.json'), 'utf8'), 'preserve historical files');
    assert.deepEqual(readdirSync(dir).sort(), [MANIFEST_FILE, 'playable-assets.s18.json', S19_CATALOG_FILE].sort());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('arbitrary or candidate-only data never qualifies for a verified export', () => {
  assert.throws(() => validateReplayExport({}, {
    sourceRef: 'a'.repeat(40), round: 1, dataset: Buffer.from('fictional'),
    assets: Buffer.from('fictional'), assignments: Buffer.from('fictional'),
  }), /provenance/);
});

test('public fixture preflight exercises actual ordered-slot importer and refuses rating, fixture and boost mismatches', async () => {
  const original = global.fetch;
  const { catalog, teams, myTeamId, opponentTeamId } = makeSyntheticS19Fixture();
  const fixture = { game_key: 'synthetic-game', home_team_id: myTeamId, away_team_id: opponentTeamId, game_time: '2027-01-01T00:00:00Z' };
  let invalidBoost = false;
  let unknownEffectiveness = false;
  let invalidFixture = false;
  const requests = [];
  const response = (json) => ({ ok: true, json: async () => json });
  try {
    global.fetch = async (url) => {
      const u = new URL(url);
      assert.equal(u.origin, 'https://api.thelostpigs.com');
      const request = decodeURIComponent(u.pathname);
      requests.push(request);
      if (request === '/soccer/league/teams') return response({ teams_by_league: { 1: [{ id: myTeamId }, { id: opponentTeamId }] } });
      if (request === '/soccer/league/config') return response({ leagues_config: [{ id: 1 }] });
      if (request.endsWith('/fixtures')) return response({ fixtures: invalidFixture ? [{ ...fixture, away_team_id: myTeamId }] : [fixture] });
      if (request.startsWith('/v2/soccer/team/')) return response(teams[request.split('/').at(-1)]);
      if (request.endsWith('/boosts')) return response(invalidBoost ? {} : { boosts: [] });
      if (request.endsWith('/cooldown')) return response({});
      if (request.endsWith('/days-boosted')) return response(unknownEffectiveness ? {} : { days_boosted: 1, boost_effectiveness: 31 });
      throw new Error(`unexpected request ${request}`);
    };
    await verifyPublicFixture(catalog, { league_round: 1 });
    assert.equal(requests.filter((p) => p.startsWith('/v2/soccer/team/')).length, 2);
    unknownEffectiveness = true;
    await verifyPublicFixture(catalog, { league_round: 1 }); // known-empty boosts still allow baseline, item advice withheld
    unknownEffectiveness = false;
    invalidBoost = true;
    await assert.rejects(verifyPublicFixture(catalog, { league_round: 1 }), /Malformed team boost response/);
    invalidBoost = false;
    invalidFixture = true;
    await assert.rejects(verifyPublicFixture(catalog, { league_round: 1 }), /No complete public S19 fixture/);
    invalidFixture = false;
    teams[opponentTeamId].team_selection.slots[1].player_attributes.overall_rating += 1;
    await assert.rejects(verifyPublicFixture(catalog, { league_round: 1 }), /does not match the verified generation/);
  } finally { global.fetch = original; }
});

// Optional private full-data integration: pinned official FC27 candidates
// with a wholly fictional block/asset assignment export made by Go tests.
test('pinned Go replay export stages complete generation and rejects tampered proof', { skip: !process.env.OINK_TEST_FIXTURE_DIR }, () => {
  const fixtureDir = process.env.OINK_TEST_FIXTURE_DIR;
  const exported = JSON.parse(readFileSync(path.join(fixtureDir, 'export.json')));
  const args = {
    sourceRef: exported.sourceRef, round: exported.round, generatedAt: '2027-01-01T00:00:00Z',
    dataset: readFileSync(process.env.OINK_TEST_FC27_DATASET),
    assets: readFileSync(path.join(fixtureDir, 'assets.csv')),
    assignments: readFileSync(path.join(fixtureDir, 'assignments.csv')), exported,
  };
  const first = buildVerifiedFiles(args);
  const second = buildVerifiedFiles(args);
  assert.deepEqual(first, second);
  const payload = JSON.parse(first[S19_CATALOG_FILE]);
  const manifest = JSON.parse(first[MANIFEST_FILE]);
  assert.equal(payload.catalogGeneration, manifest.catalogGeneration);
  assert.equal(payload.assignmentCount, 6);
  assert.ok(Object.values(payload.assets).every((player) => player.catalogGeneration === payload.catalogGeneration));
  assert.throws(() => buildVerifiedFiles({ ...args, exported: { ...exported, blockHash: 'INVALID' } }), /provenance/);
  assert.throws(() => buildVerifiedFiles({ ...args, assignments: Buffer.from('tampered') }), /provenance/);
  assert.throws(() => buildVerifiedFiles({ ...args, exported: { ...exported, players: exported.players.slice(1) } }), /counts do not match/);
});
