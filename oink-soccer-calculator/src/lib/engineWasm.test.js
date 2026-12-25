import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto, createHash } from 'node:crypto';

test('bundled Go WebAssembly engine runs deterministic match scenarios', async () => {
  globalThis.crypto ||= webcrypto;
  await import('../../public/engine/wasm_exec.js');
  const go = new globalThis.Go();
  const bytes = await readFile(new URL('../../public/engine/oink-engine.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  void go.run(instance);
  const request = JSON.parse(await readFile(new URL('../../engine-wasm/testdata/steps-request.json', import.meta.url)));
  const golden = JSON.parse(await readFile(new URL('../../engine-wasm/testdata/steps-golden.json', import.meta.url)));
  const actual = JSON.parse(globalThis.runOinkMatches(JSON.stringify(request)));
  assert.deepEqual(actual.results, golden, 'actual bundled WASM must match direct official Go events, injuries, boosts, totals and W/D/L');
  assert.equal(actual.model, 'steps');
  assert.equal(actual.engineVersion, 'v2.1.1');
  assert.equal(actual.engineCommit, '0d91774cf9ce6f1e5af83ce6cbe011af1828849c');
  assert.deepEqual(actual, JSON.parse(globalThis.runOinkMatches(JSON.stringify(request))));
  const swapped = structuredClone(request);
  [swapped.home.players[1], swapped.home.players[2]] = [swapped.home.players[2], swapped.home.players[1]];
  assert.notDeepEqual(JSON.parse(globalThis.runOinkMatches(JSON.stringify(swapped))).results, golden);
  const expectedGrid = (await readFile(new URL('../../engine-wasm/testdata/steps-tempo-grid.sha256', import.meta.url), 'utf8')).trim().split('\n');
  let index = 0;
  for (const home of ['slow', 'normal', 'fast']) for (const away of ['slow', 'normal', 'fast']) {
    const probe = structuredClone(request);
    probe.home.team.tactics.Tempo = home;
    probe.away.team.tactics.Tempo = away;
    probe.trials = 1;
    probe.scenarios = [request.scenarios[0]];
    for (let i = 0; i < 100; i++) {
      probe.seed = request.seed + i;
      const result = JSON.parse(globalThis.runOinkMatches(JSON.stringify(probe))).results[0].firstMatch;
      assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'), expectedGrid[index++], `tempo ${home}/${away}, seed ${probe.seed}`);
    }
  }
  assert.equal(index, 900);
  const incomplete = structuredClone(request);
  delete incomplete.home.players[2].attributes.passing;
  assert.match(JSON.parse(globalThis.runOinkMatches(JSON.stringify(incomplete))).error, /incomplete/);
});
