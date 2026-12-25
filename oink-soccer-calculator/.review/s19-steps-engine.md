# Season 19 Steps adapter

Base 937c415; private worktree /tmp/oink-s19-engine-20261225. No production changes.
User narrowed to S19-only; historical S18 forecasts are unavailable, not rerun.
No real assigned roster or wallet data used. Full integration is gated on the
data, optimizer and App readiness work.

Checks:
- Official Git tag v2.1.1 resolves to 0d91774cf9ce6f1e5af83ce6cbe011af1828849c.
- Native direct official adapter parity passed on same platform. Native no-FMA
  profile matches actual bundled WASM across 900 raw outcome digests.
- Standard native arm64 has 20 divergent seeds (10 slow/slow, 10 fast/fast).
  See engine-wasm/README.md. No upstream changes and no exact replay claim.
- Node engine/worker/cache contract tests passed; full local npm test/lint/build
  passed (82 tests), rerun after final grid fixture below.
- Browser run not performed: engine-only slice uses actual Go WASM in Node.
- No independent review claim: root integration/review pending.
- No push/deploy; unrelated existing unpublished branch preserved.

Reproducible minimal tempo case: slow/slow, seed 1735, count 25, 0.92
tempo multiplier, 23 possessions. Native fused expression
scaled - float64(int(scaled)) is +9.992007221626409e-16; WASM zero.
Native consumes subsequent Float64, WASM skips. Original official source
unchanged. The native no-FMA verification build is only a test reference.
