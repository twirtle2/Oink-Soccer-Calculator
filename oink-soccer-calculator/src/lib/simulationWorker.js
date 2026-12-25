import { makeStepRequest, STEP_ENGINE, STEP_ENGINE_COMMIT } from './engineSimulation.js';
let ready;
const runRequest = request => {
  try {
    const response = JSON.parse(globalThis.runOinkMatches(JSON.stringify(makeStepRequest(request))));
    if (!response.error && (response.model !== STEP_ENGINE.model || response.engineVersion !== STEP_ENGINE.engineVersion || response.engineCommit !== STEP_ENGINE_COMMIT)) throw new Error('Simulation engine version mismatch. Refresh the calculator.');
    return response;
  }
  catch (error) { return { error: error.message }; }
};
async function loadEngine(baseUrl) {
  if (!ready) ready = (async () => {
    await import(/* @vite-ignore */ `${baseUrl}engine/wasm_exec.js`);
    const go = new globalThis.Go();
    const response = await fetch(`${baseUrl}engine/oink-engine.wasm`);
    if (!response.ok) throw new Error(`Engine download failed (${response.status}).`);
    const bytes = await response.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
    void go.run(instance);
    if (typeof globalThis.runOinkMatches !== 'function') throw new Error('Engine did not start.');
  })();
  return ready;
}
self.onmessage = async (event) => {
  try {
    await loadEngine(event.data.baseUrl);
    if (event.data.jobs) {
      const results = [];
      for (const job of event.data.jobs) {
        const response = runRequest(job.request);
        const completed = { key: job.key, results: response.results || [], error: response.error || '' };
        results.push(completed);
        self.postMessage({ progress: results.length, total: event.data.jobs.length, completed });
      }
      self.postMessage({ batchResults: results });
    } else {
      const response = runRequest(event.data.request);
      if (response.error) throw new Error(response.error);
      self.postMessage({ results: response.results });
    }
  } catch (error) {
    self.postMessage({ error: error.message || 'Simulation failed.' });
  }
};
