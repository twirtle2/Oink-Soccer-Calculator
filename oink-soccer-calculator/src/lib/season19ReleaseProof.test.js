import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { verifiedActivation, mayDeployActivation } from '../../scripts/check-season19-deploy.mjs';
import { createProof, verifyServedProof, MARKER } from '../../scripts/pages-release-proof.mjs';

const generation = 'a'.repeat(64);
const manifest = { currentSeason: 19, catalogFile: 'playable-assets.s19.json', catalogGeneration: generation,
  allocationProof: { engine: 'v2.1.1', round: 10 } };
const manifestPath = 'oink-soccer-calculator/public/data/playable-catalog-manifest.json';
const catalogPath = 'oink-soccer-calculator/public/data/playable-assets.s19.json';

test('exact data-only PR merge is attestable, raced base merge and later builds carrying it remain blocked', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oink-release-race-fixture-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (message) => {
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const merge = (branch) => {
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'merge', '--no-ff', '-qm', 'fixture PR merge', branch);
    return git('rev-parse', 'HEAD');
  };
  const write = (name, data) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), data);
  };
  try {
    git('init', '-q', '-b', 'main');
    write(manifestPath, JSON.stringify({ currentSeason: 18 }));
    write('app.js', 'baseline');
    const base = commit('initial reviewed code');
    assert.equal(verifiedActivation(dir, base), null);
    git('checkout', '-qb', 'data-pr');
    write(manifestPath, JSON.stringify(manifest));
    write(catalogPath, 'fictional assignments');
    const dataHead = commit('verified generated data only');
    git('checkout', '-q', 'main');
    const activated = merge('data-pr');
    const proof = verifiedActivation(dir, activated);
    assert.deepEqual(proof, { activation: activated, verifiedHead: dataHead, generation });
    assert.equal(mayDeployActivation(proof, { sourceSha: activated, expectedSha: '', previousMarker: null }), false);
    assert.equal(mayDeployActivation(proof, { sourceSha: activated, expectedSha: activated }), true);
    assert.equal(mayDeployActivation(proof, { sourceSha: activated, expectedSha: base }), false);

    write('app.js', 'later unrelated approved code');
    const later = commit('normal later code');
    const laterProof = verifiedActivation(dir, later);
    assert.deepEqual(laterProof, proof);
    assert.equal(mayDeployActivation(laterProof, { sourceSha: later, expectedSha: '', previousMarker: null }), false);
    const priorMarker = { version: 1, activationSha: activated, catalogGeneration: generation };
    assert.equal(mayDeployActivation(laterProof, { sourceSha: later, expectedSha: '', previousMarker: priorMarker }), true);

    git('checkout', '-qb', 'concurrent-main', base);
    write('app.js', 'concurrent code changes base');
    commit('concurrent main code');
    const raced = merge('data-pr');
    assert.throws(() => verifiedActivation(dir, raced), /merge base changed/);
    write('later.js', 'unrelated code after raced merge');
    const racedLater = commit('further main code');
    assert.throws(() => verifiedActivation(dir, racedLater), /merge base changed/);
    // A direct data commit isn't an ordinary verified activation either.
    assert.throws(() => verifiedActivation(dir, dataHead), /merge base changed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('live release proof verifies ordinary URLs for exact index, all JS/CSS chunks, WASM and S19 data', async () => {
  const dist = mkdtempSync(path.join(tmpdir(), 'oink-pages-fixture-'));
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const write = (name, data) => {
    mkdirSync(path.dirname(path.join(dist, name)), { recursive: true });
    writeFileSync(path.join(dist, name), data);
  };
  const sourceSha = 'b'.repeat(40), activationSha = 'c'.repeat(40);
  try {
    write('index.html', '<script src="/Oink-Soccer-Calculator/assets/app.js"></script><link href="/Oink-Soccer-Calculator/assets/app.css">');
    write('assets/app.js', 'fictional app');
    write('assets/worker.js', 'fictional worker');
    write('assets/app.css', 'fictional style');
    write('engine/oink-engine.wasm', 'fictional WASM');
    write('engine/wasm_exec.js', 'fictional runtime');
    write('data/playable-assets.s19.json', 'fictional catalogue');
    write('data/playable-catalog-manifest.json', JSON.stringify(manifest));
    const proof = createProof(dist, sourceSha, activationSha);
    const raw = Buffer.from(JSON.stringify(proof));
    write(MARKER, raw);
    const expected = { sourceSha, activationSha, wasmSha: proof.files['engine/oink-engine.wasm'],
      manifestSha: proof.files['data/playable-catalog-manifest.json'], catalogSha: proof.files['data/playable-assets.s19.json'] };
    const called = [];
    let bad = '';
    const fetcher = async (url) => {
      assert.equal(url.origin, 'https://twirtle2.github.io');
      assert.equal(url.search, '');
      const name = url.pathname.replace('/Oink-Soccer-Calculator/', '');
      called.push(name);
      return { ok: true, arrayBuffer: async () => name === bad ? Buffer.from('tampered') : readFileSync(path.join(dist, name)) };
    };
    await verifyServedProof(raw, expected, fetcher);
    assert.ok(called.includes('assets/worker.js'));
    assert.ok(called.includes('assets/app.css'));
    assert.ok(called.includes('engine/oink-engine.wasm'));
    bad = 'assets/worker.js';
    await assert.rejects(verifyServedProof(raw, expected, fetcher), /Production file bytes differ: assets\/worker.js/);
    bad = MARKER;
    await assert.rejects(verifyServedProof(raw, expected, fetcher), /marker is not yet/);
    bad = 'engine/oink-engine.wasm';
    await assert.rejects(verifyServedProof(raw, expected, fetcher), /Production file bytes differ/);
    await assert.rejects(verifyServedProof(raw, { ...expected, wasmSha: sha('different') }, fetcher), /does not attest/);
    await assert.rejects(verifyServedProof(raw, { ...expected, sourceSha: 'd'.repeat(40) }, fetcher), /does not attest/);
  } finally { rmSync(dist, { recursive: true, force: true }); }
});
