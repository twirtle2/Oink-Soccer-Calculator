import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { makeSyntheticS19Fixture } from '../../testdata/syntheticSeason19.mjs';
import { stepCatalogReady, stepContext, stepRoster, stepSetupFromModel } from './stepReadiness.js';
import { loadPlayableCatalog } from './playableCatalog.js';
import { fetchTeamLineup } from './lostPigsTeamImport.js';
import { buildWalletPlayers } from './walletSync.js';
import { engineLineup, makeStepRequest, stepSimulationFingerprint } from './engineSimulation.js';
import { buildStepCandidates, rankStepCandidates } from './stepOptimizer.js';

const fixture = makeSyntheticS19Fixture();
const response = data => ({ ok: true, status: 200, json: async () => data });

test('only current S19 with verified matching generation enables forecast inputs', () => {
  assert.equal(stepContext(18, fixture.catalog), null);
  assert.equal(stepContext(null, fixture.catalog), null);
  assert.equal(stepContext(20, fixture.catalog), null);
  assert.equal(stepContext(19, null), null);
  assert.equal(stepCatalogReady(19, { ...fixture.catalog, status: 'staged' }), false);
  assert.equal(stepCatalogReady(19, { ...fixture.catalog, catalogGeneration: 'invalid' }), false);
  assert.equal(stepCatalogReady(19, fixture.catalog), true);
  assert.deepEqual(stepRoster(null, [], []), []);
});

test('synthetic manifest, wallet, authoritative lineups, actual bundled Step WASM ranking and item paths', async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).endsWith('playable-catalog-manifest.json')) return response(fixture.manifest);
    if (String(url).endsWith('playable-assets.s19.json')) return response(fixture.catalog);
    const teamId = Object.keys(fixture.teams).find(key => decodeURIComponent(String(url)).endsWith(key));
    if (teamId) return response(fixture.teams[teamId]);
    throw new Error(`Unexpected test URL: ${url}`);
  };
  try {
    const catalog = await loadPlayableCatalog({ season: 19 });
    const ctx = stepContext(19, catalog);
    const [homeModel, awayModel] = await Promise.all([fetchTeamLineup(fixture.myTeamId, { season: 19, catalog }), fetchTeamLineup(fixture.opponentTeamId, { season: 19, catalog })]);
    const baseline = stepSetupFromModel(homeModel, catalog);
    const opponent = stepSetupFromModel(awayModel, catalog);
    assert.equal(baseline.formation, 'Box');
    assert.deepEqual(baseline.lineup.map(p => [p.slotNumber, p.slotIndex]), [[1,0],[2,0],[3,1],[4,0],[5,1]]);
    assert.equal(stepSetupFromModel({ ...homeModel, players: [...homeModel.players].reverse() }, catalog), null);
    assert.equal(stepSetupFromModel({ ...homeModel, players: homeModel.players.map((p,i) => i === 0 ? { ...p, stats: { ...p.stats, gk_reflexes: 0 } } : p) }, catalog), null);
    const { walletPlayers } = buildWalletPlayers(new Set(fixture.walletAssetIds), catalog.assets);
    const squad = stepRoster(catalog, homeModel.availablePlayers, walletPlayers);
    assert.equal(squad.length, 9);
    assert.ok(squad.some(p => p.id === baseline.lineup[1].id));
    const candidates = buildStepCandidates({ ...ctx, squad, baseline, maxCandidates: 12 });
    globalThis.crypto ||= webcrypto;
    await import('../../public/engine/wasm_exec.js');
    const go = new globalThis.Go();
    const bytes = await readFile(new URL('../../public/engine/oink-engine.wasm', import.meta.url));
    const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
    void go.run(instance);
    let observed = 0;
    const runner = async ({ jobs }) => jobs.map(job => {
      observed++;
      const raw = JSON.parse(globalThis.runOinkMatches(JSON.stringify(makeStepRequest(job.request))));
      assert.equal(raw.model, 'steps'); assert.equal(raw.engineVersion, 'v2.1.1');
      return { key: job.key, results: raw.results, error: raw.error };
    });
    const rank = await rankStepCandidates({ ...ctx, candidates, baseline, opponent, myHome: true, runner, toEngineLineup: engineLineup, squad, screeningTrials: 4, refinementTrials: 6, selectionTrials: 8, finalistTrials: 16, validationBlocks: 4, maxRefinementCandidates: 16, maxSelection: 8, maxFinalists: 4, maxTotalTrials: 1000 });
    assert.equal(rank.initialCandidateCount, 12);
    assert.ok(rank.candidateCount >= 12);
    assert.equal(rank.totalTrials, rank.stages.reduce((n, s) => n + s.totalTrials, 0));
    assert.ok(rank.baseline);
    assert.equal(observed, rank.stages.reduce((n, s) => n + s.candidateCount * s.blocks * s.scenarioCount, 0));
    assert.equal(rank.best.summary.trials, 16);
    const own = engineLineup(rank.best.candidate.lineup, rank.best.candidate.formation, rank.best.candidate.tactics, []);
    const opp = engineLineup(opponent.lineup, opponent.formation, opponent.tactics, []);
    const request = makeStepRequest({ ...ctx, home: opp, away: own, myHome: false, trials: 6, seed: 424242, scenarios: [{ key: 'baseline', boosts: [] }, { key: 'item', boosts: [{ boost_type: 'All', boost_position: '', min_boost: 1.05, max_boost: 1.05, decay_charge: 0 }] }] });
    const raw = JSON.parse(globalThis.runOinkMatches(JSON.stringify(request)));
    assert.equal(raw.error || '', '');
    assert.deepEqual(raw.results.map(row => [row.key, row.trials, row.wins + row.draws + row.losses]), [['baseline',6,6],['item',6,6]]);
    const swapped = { ...request, away: { ...request.away, players: [...request.away.players].reverse() } };
    assert.notEqual(stepSimulationFingerprint(request), stepSimulationFingerprint(swapped));
  } finally { globalThis.fetch = oldFetch; }
});
