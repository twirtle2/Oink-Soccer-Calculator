# Browser match engine (Season 19 Steps)

The browser compiles the official public Go module
`github.com/stein-f/oink-soccer-common/v2 v2.1.1`, tag commit
`0d91774cf9ce6f1e5af83ce6cbe011af1828849c`, directly to Go 1.27.3
`js/wasm`. No upstream simulation logic is changed. This adapter accepts only
season 19, model `steps`, the pinned engine version, and a nonempty assigned
catalog generation. Unreleased or older data cannot be used to predict a match.
Actual Season 19 roster assignment is not yet available.

Use the authoritative player's ordered five-slot lineup, including the
full specialist and core ratings, explicit overall, tactics, role, injury and boosts.
The JS adapter requires the player catalog markers `catalogSeason: 19`
and the same immutable `catalogGeneration` across each side, and both sides
must use the same generation. The Go bridge rejects missing or invalid ratings
and incorrectly ordered formation positions. The request includes version/model,
catalog generation, ordered lineups, seed, trial count, venue, and scenarios.
The response contains engine identity and existing W/D/L and goal counts;
`detailed: true` additionally returns the first trial's complete official match
outcome per scenario (events, injuries, rolled boosts, team and player totals).
Scenario boosts replace the selected side's current boost. The same seed
sequence is used for each scenario.

## Determinism boundary

The official module is not exactly seed-reproducible across platforms. On
native arm64, the compiler fuses the multiplication/subtraction in
`v2/match.go:scaleChances`. The JS/WASM target rounds them separately.
For slow/slow tempo (factor 0.92), seeds 1735, 1741 and 1746 each select the
pre-tempo count 25. Both get 23 possessions, but native arm64 calculates a
tiny positive fractional part (9.992007221626409e-16) and consumes an extra
random draw, where WASM gets exactly zero and skips it. This changes subsequent
events and totals. On a fixed asymmetric synthetic roster, 900 matches across
nine tempo combinations (100 seeds each), native arm64 diverged on 20 full
outcomes (10 slow/slow, 10 fast/fast). A native compile disabling FMA in the
official Go package matched all 900 actual WASM outcomes, including events,
injuries, boosts and team/player totals. The bundled WASM is unmodified upstream.
The calculator is a probabilistic estimator and must not promise exact live
server event replay; the production server's architecture and compiler flags
are unknown. Do not silently patch this upstream behavior.

## Rebuild and verify

Install Go 1.27.3, then from this directory run:

```sh
go test ./...
VERIFY_STEPS_WASM_PROFILE=1 go test -gcflags='github.com/stein-f/oink-soccer-common/v2=-d=fmahash=n' ./...
GOOS=js GOARCH=wasm go build -trimpath -o ../public/engine/oink-engine.wasm .
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" ../public/engine/wasm_exec.js
cd ..
npm test
npm run lint
npm run build
```

The standard native test checks the adapter against direct official
`RunGameWithModel` on its own platform; the explicit no-FMA profile verifies the
frozen golden reference. The actual bundled WASM Node test verifies the complete
reference match JSON, W/D/L totals and the 900 exact official Go outcome
digests. Regenerate the fixture only after an intentional version/profile
change and renewed proof with `UPDATE_STEPS_GOLDEN=1` instead of the VERIFY
variable in the no-FMA command above. The Go runtime JS must come from the same
Go version as the compiled WASM.

## Integration boundary

The engine adapter is a private implementation slice, not an independently
deployable release. The App must block all forecast/optimizer paths until the
assigned S19 roster is verified; show unavailable rather than Classic estimates
or stale results. Keep the stored historical data but namespace simulation cache
keys by engine version, profile, season and assignment generation; the updated
lineups carry this identity, and `stepSimulationFingerprint` includes the complete
request. The new setup cache key is version 3. The optimizer must preserve actual
slot order and avoid the old Classic heuristic. Existing App and unpublished
prewarm/cache branch are not changed in this slice.
