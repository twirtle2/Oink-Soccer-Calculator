# S19 ordered setup search

Season 19 setup search runs only when the official Step-engine version and authoritative catalog generation are verified. Synthetic fixtures validate search behaviour, not the accuracy of a real match forecast.

`stepOptimizer.js` exports:

- `STEP_FORMATION_SLOTS`: five selected slots in engine order, goalkeeper then defense, midfield, attack; repeated lines preserve left then right. The app's `slotIndex` is line-local (0 for a single position, 0/1 for lateral slots). Never reconstruct an authoritative opponent's left/right arrangement by sorting IDs. Read supplied slot order from the real roster/lineup. Missing slot order is unresolved rather than guessed.
- `buildStepCandidates({season:19, model:'steps', engineVersion:'v2.1.1', catalogGeneration, squad, baseline?, signal?})`: returns `{formation,lineup,tactics}` candidates. Coverage includes neutral/no role/no designated taker; in-position specialists across independent named attributes; mirrors, all 27 tactical triples when default budget and legal formations permit; individual and mixed role variations including Box defender playmaker and outfield takers. Explicitly selected off-position baseline can be compared but search does not propose out-of-position players. It is bounded and not exhaustive. Zero/missing specialist/core/overall ratings, mixed generation, illegal roles/taker, duplicates, invalid order or unsupported season/version fail closed.
- `rankStepCandidates` takes the same context, `candidates`, authoritative own `squad`, exact `opponent` or explicit `opponentVariants: [{key,setup}]`, orientation, boosts for both sides, adapter, runner, optional baseline and AbortSignal. The verified own squad refreshes candidate player attributes before simulation. The variants are one to three complete distinct opponent hypotheses, equally weighted for sensitivity analysis rather than asserted probabilities.
- Adaptive search version `s19-adaptive-v3` uses four stages: screen initial proposals; refine promising ordered lineups using legal role/taker combinations, adjacent lateral swaps, one-player in-position replacements and tactical triples; fresh selection of the overall best and each formation winner; independent held-out paired-block measurement of those preselected winners against the baseline. Validation cannot reorder the selected winners. A recommendation is returned only when its approximate paired-block 95% expected-points difference interval excludes zero in favour of the candidate. Otherwise retain the baseline; alternatives are informational. Each stage/scenario/block has disjoint random seed intervals, and candidates use the same interval within that round to reduce noise in comparisons. The measured expected points are 3W+D per match, with scenario summaries for each hypothesis. Sampling intervals describe the engine's Monte Carlo variation, not real-world match probabilities, model accuracy or a global optimum.
- `makeStepPoolRunner({createPool,baseUrl,onProgress})` adapts existing `createSimulationPool`. Caller aborts when fixture, roster, season, boost state, team placement or tactics change; adapter terminates in-flight pools and prevents stale progress. Example integration after release blockers are cleared:

```js
const context = { season: 19, model: 'steps', engineVersion: 'v2.1.1', catalogGeneration };
const controller = new AbortController();
const candidates = buildStepCandidates({ ...context, squad, baseline, signal: controller.signal });
const results = await rankStepCandidates({
  ...context, candidates, squad, baseline, opponent, myHome, boosts, opponentBoosts,
  toEngineLineup: engineLineup,
  runner: makeStepPoolRunner({ createPool: createSimulationPool, baseUrl, onProgress }),
  signal: controller.signal,
});
```

Handle empty candidates before ranking (e.g. no feasible legal formation); offer manual lineup review rather than classic formulas. Default 256 initial candidates at 20 trials, up to 192 refined candidates at 32 trials, 20 selection candidates at 128 trials and up to four formation winners plus baseline at 1,024 trials split into 8 validation blocks. Hard cap 20,000 engine matches, including all phases, with budget evenly divided across opponent scenarios and validation blocks. The deterministic preflight reserves enough for later selection and validation before refining. The search is approximate and bounded, not exhaustive. On any failed job, invalid row or aborted batch, no ranking can publish. Use `stepSetupIdentity` for candidate deduplication, **not** result caching: cache fingerprints must preserve ordered selected players plus full opponent, own/opponent stats/injuries, boosts, home-away orientation, engine/version/season/catalog generation, and search seed/budgets. Existing S18 cache and legacy optimizer are not valid for this path.

Primary rules: upstream v2.1.1 (0d91774cf9ce6f1e5af83ce6cbe011af1828849c), `docs/manager-guide.md` S19 section; `v2/steps.go` (ordered lanes, role effects, taker selection); `v2/tactics.go` role/tactic enum. No generated duel percentages or classic modifiers are used in proposals or ranking.
