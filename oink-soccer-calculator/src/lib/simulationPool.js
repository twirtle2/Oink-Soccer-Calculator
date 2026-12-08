const MAX_WORKERS = 8;

const availableWorkerCount = () => {
  const hardwareConcurrency = globalThis.navigator?.hardwareConcurrency;
  if (!Number.isFinite(hardwareConcurrency) || hardwareConcurrency < 1) return 4;
  return Math.max(1, Math.min(MAX_WORKERS, Math.floor(hardwareConcurrency / 2)));
};

export function createSimulationPool({
  WorkerClass = globalThis.Worker,
  workerCount = availableWorkerCount(),
  workerUrl = new URL('./simulationWorker.js', import.meta.url),
} = {}) {
  if (!WorkerClass) throw new Error('Web workers are not supported in this browser.');
  const count = Number.isFinite(workerCount) && workerCount >= 1 ? Math.floor(workerCount) : availableWorkerCount();
  const workers = Array.from({ length: count }, () => new WorkerClass(workerUrl, { type: 'module' }));
  const results = new Map();
  let nextJob = 0;
  let batch = null;
  let destroyed = false;
  let batchFinished = false;

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    const rejectActiveBatch = !batchFinished && batch;
    if (rejectActiveBatch) batchFinished = true;
    workers.forEach((worker) => worker.terminate());
    if (rejectActiveBatch) batch.reject(new Error('Simulation pool was destroyed.'));
  };

  const fail = (error) => {
    if (batchFinished) return;
    const reject = batch.reject;
    batchFinished = true;
    reject(error);
  };

  const runNext = (worker) => {
    if (batchFinished) return;
    if (nextJob >= batch.jobs.length) {
      if (results.size === batch.jobs.length) {
        const ordered = batch.jobs.map((job) => results.get(job.key));
        batchFinished = true;
        batch.resolve(ordered);
      }
      return;
    }
    const job = batch.jobs[nextJob++];
    worker.postMessage({ baseUrl: batch.baseUrl, jobs: [job] });
  };

  workers.forEach((worker) => {
    worker.onmessage = ({ data }) => {
      if (destroyed || batchFinished || !batch) return;
      if (data.error) {
        fail(new Error(data.error));
        return;
      }
      const completed = data.completed;
      if (!completed) return;
      if (!completed.key || completed.error) {
        fail(new Error(completed?.error || data.error || 'Simulation failed.'));
        return;
      }
      results.set(completed.key, completed);
      batch.onComplete(completed);
      batch.onProgress(results.size, batch.jobs.length);
      runNext(worker);
    };
    worker.onerror = () => fail(new Error('Simulation failed.'));
  });

  return {
    run({ baseUrl, jobs, onProgress = () => {}, onComplete = () => {} }) {
      return new Promise((resolve, reject) => {
        if (destroyed) {
          reject(new Error('Simulation pool has been destroyed.'));
          return;
        }
        if (batch && !batchFinished) {
          reject(new Error('A simulation batch is already running.'));
          return;
        }
        batch = { baseUrl, jobs, onProgress, onComplete, resolve, reject };
        batchFinished = false;
        nextJob = 0;
        results.clear();
        workers.forEach(runNext);
      });
    },
    destroy,
  };
}
