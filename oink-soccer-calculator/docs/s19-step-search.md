# S19 ordered setup search

This module is preparation for Season 19, not a released simulator. Step-engine native/WASM parity, real assigned FC27 ratings, and end-to-end integration are release blockers; synthetic oracle tests establish only the optimizer contract.

`stepOptimizer.js` exports:

- `STEP_FORMATION_SLOTS`: five selected slots in engine order, goalkeeper then defense, midfield, attack; repeated lines preserve left then right. The app's `slotIndex` is line-local (0 for a single position, 0/1 for lateral slots). Never reconstruct an authoritative opponent's left/right arrangement by sorting IDs. Read supplied slot order from the real roster/lineup. Missing slot order is unresolved rather than guessed.
- `buildStepCandidates({season:19, model:'steps', engineVersion:'v2.1.1', catalogGeneration, squad, baseline?, signal?})`: returns `{formation,lineup,tactics}` candidates. Coverage includes neutral/no role/no designated taker; in-position specialists across independent named attributes; mirrors, all 27 tactical triples when default budget and legal formations permit; individual and mixed role variations including Box defender playmaker and outfield takers. Explicitly selected off-position baseline can be compared but search does not propose out-of-position players. It is bounded and not exhaustive. Zero/missing specialist/core/overall ratings, mixed generation, illegal roles/taker, duplicates, invalid order or unsupported season/version fail closed.
- `rankStepCandidates` takes the same context, `candidates`, `opponent` in identical setup format, `myHome`, boosts for both sides, `toEngineLineup`, `runner`, optional `baseline`, and an AbortSignal. It sends two stage batches of the existing `simulationPool` job shape. All ranking comes from the official engine's returned W/D/L and goals. Candidate ordering is not a forecast. The baseline is pinned into the final sample when passed. Final stage starts at `screeningSeed + screeningTrials`, so its per-trial seed range cannot overlap screening; results include sample counts, seed, W/D/L, expected points, Monte Carlo standard error, and Wilson 95% win interval. The interval does not measure model accuracy or guarantee a truly optimal setup.
- `makeStepPoolRunner({createPool,baseUrl,onProgress})` adapts existing `createSimulationPool`. Caller aborts when fixture, roster, season, boost state, team placement or tactics change; adapter terminates in-flight pools and prevents stale progress. Example integration after release blockers are cleared:

```js
const context = { season: 19, model: 'steps', engineVersion: 'v2.1.1', catalogGeneration };
const controller = new AbortController();
const candidates = buildStepCandidates({ ...context, squad, baseline, signal: controller.signal });
const results = await rankStepCandidates({
  ...context, candidates, baseline, opponent, myHome, boosts, opponentBoosts,
  toEngineLineup: engineLineup,
  runner: makeStepPoolRunner({ createPool: createSimulationPool, baseUrl, onProgress }),
  signal: controller.signal,
});
```

Handle empty candidates before ranking (e.g. no feasible legal formation); offer manual lineup review rather than classic formulas. Default 256 candidate cap, 24 screening trials, eight finalists at 192 trials; at most 7,680 trials. Configurable hard caps prevent accidental unbounded work. Browser timing with actual engine must be profiled before enabling this default, and a small budget must remain an explicitly approximate search. On any failed job, invalid row or aborted batch, no ranking can publish. Use `stepSetupIdentity` for candidate deduplication, **not** result caching: cache fingerprints must preserve ordered selected players plus full opponent, own/opponent stats/injuries, boosts, home-away orientation, engine/version/season/catalog generation, and search seed/budgets. Existing S18 cache and legacy optimizer are not valid for this path.

Primary rules: upstream v2.1.1 (0d91774cf9ce6f1e5af83ce6cbe011af1828849c), `docs/manager-guide.md` S19 section; `v2/steps.go` (ordered lanes, role effects, taker selection); `v2/tactics.go` role/tactic enum. No generated duel percentages or classic modifiers are used in proposals or ranking.
