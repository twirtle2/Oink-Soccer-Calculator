import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulationPool } from './simulationPool.js';

const resultFor = (job) => ({ key: job.key, results: [{ trials: 1, wins: 1, draws: 0, losses: 0, goalsFor: 1, goalsAgainst: 0 }] });

class FakeWorker {
  static instances = [];
  static startFailure = false;

  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    FakeWorker.instances.push(this);
  }

  postMessage({ jobs }) {
    const [job] = jobs;
    setTimeout(() => {
      if (FakeWorker.startFailure) {
        this.onmessage?.({ data: { error: 'engine download failed' } });
        return;
      }
      const completed = job.key === 'fail' ? { key: job.key, error: 'bad request' } : resultFor(job);
      this.onmessage?.({ data: { completed } });
      this.onmessage?.({ data: { batchResults: [completed] } });
    }, 0);
  }

  terminate() {
    this.terminated = true;
  }
}

test('parallel pool preserves input order, reuses warm workers, and reports progress', async () => {
  FakeWorker.instances = [];
  const progress = [];
  const completed = [];
  const pool = createSimulationPool({ WorkerClass: FakeWorker, workerCount: 3, workerUrl: new URL('./simulationWorker.js', import.meta.url) });
  assert.equal(FakeWorker.instances.length, 3);
  const jobs = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, request: {} }));
  const results = await pool.run({ baseUrl: '/', jobs, onComplete: (job) => completed.push(job.key), onProgress: (done, total) => progress.push([done, total]) });
  assert.deepEqual(results.map((result) => result.key), jobs.map((job) => job.key));
  assert.deepEqual(completed, jobs.map((job) => job.key));
  assert.deepEqual(progress, [[1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
  assert.ok(FakeWorker.instances.every((worker) => !worker.terminated));

  const rerun = await pool.run({ baseUrl: '/', jobs: jobs.slice(0, 2) });
  assert.deepEqual(rerun.map((result) => result.key), ['a', 'b']);
  assert.equal(FakeWorker.instances.length, 3);
  pool.destroy();
  assert.ok(FakeWorker.instances.every((worker) => worker.terminated));
});

test('parallel pool rejects a failed worker instead of returning partial work', async () => {
  FakeWorker.instances = [];
  const pool = createSimulationPool({ WorkerClass: FakeWorker, workerCount: 2 });
  await assert.rejects(pool.run({ baseUrl: '/', jobs: [{ key: 'fail', request: {} }] }), /bad request/);
  pool.destroy();
});

test('parallel pool ignores trailing batch summaries after a completed job', async () => {
  FakeWorker.instances = [];
  const pool = createSimulationPool({ WorkerClass: FakeWorker, workerCount: 1 });
  const [result] = await pool.run({ baseUrl: '/', jobs: [{ key: 'single', request: {} }] });
  assert.equal(result.key, 'single');
  pool.destroy();
});

test('parallel pool rejects top-level worker startup errors', async () => {
  FakeWorker.instances = [];
  FakeWorker.startFailure = true;
  const pool = createSimulationPool({ WorkerClass: FakeWorker, workerCount: 1 });
  await assert.rejects(pool.run({ baseUrl: '/', jobs: [{ key: 'slow', request: {} }] }), /engine download failed/);
  FakeWorker.startFailure = false;
  pool.destroy();
});

test('parallel pool prevents an overlapping batch from replacing active callbacks', async () => {
  FakeWorker.instances = [];
  const pool = createSimulationPool({ WorkerClass: FakeWorker, workerCount: 1 });
  const first = pool.run({ baseUrl: '/', jobs: [{ key: 'first', request: {} }] });
  await assert.rejects(pool.run({ baseUrl: '/', jobs: [{ key: 'second', request: {} }] }), /already running/);
  assert.equal((await first)[0].key, 'first');
  pool.destroy();
});

test('parallel pool settles an active batch when destroyed', async () => {
  FakeWorker.instances = [];
  const pool = createSimulationPool({ WorkerClass: FakeWorker, workerCount: 1 });
  const run = pool.run({ baseUrl: '/', jobs: [{ key: 'slow', request: {} }] });
  pool.destroy();
  await assert.rejects(run, /destroyed/);
});
