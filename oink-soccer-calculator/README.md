# Oink Soccer Calculator

Static, wallet-aware Oink Soccer calculator hosted on GitHub Pages.

## Features

- Connect Pera, Defly, and Kibisis wallets via the `@txnlab/use-wallet` v5 adapters.
- Sync playable assets from connected MainNet wallets.
- Import opponent lineup from Lost Pigs opponent team URL.
- Run formation/boost simulation with local persistent state (`oink-soccer-calc:v2`).
- Display active season dynamically from catalog metadata.

## Local Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

## Build and Lint

```bash
npm run lint
npm run build
```

## Catalog + Upstream Sync

Current playable catalog is served from:

- `public/data/playable-catalog-manifest.json`
- `public/data/playable-assets.s<season>.json`

Generate catalog directly from a local upstream clone:

```bash
npm run generate:catalog -- /path/to/oink-soccer-common
```

Generate upstream game-rules snapshot:

```bash
npm run generate:rules-snapshot -- /path/to/oink-soccer-common
```

Full upstream sync (legacy catalog/rules, or verified S19 data only):

```bash
npm run sync:upstream
```

Blocking upstream drift check (used in CI):

```bash
npm run check:upstream
```

Notes:

- If no path is provided, sync scripts default to `/tmp/oink-soccer-common`.
- `check:upstream` will fail when generated artifacts differ from committed files.

## CI / Automation

- `.github/workflows/deploy-pages.yml`: builds and deploys production site to `gh-pages` on push to `main`.
- `.github/workflows/deploy-pages-preview.yml`: builds and deploys PR previews to `gh-pages/pr-preview/pr-<number>/`.
- `.github/workflows/cleanup-pages-preview.yml`: removes PR preview path after PR close.
- `.github/workflows/upstream-sync.yml`: checks for verified S19 data every two hours, opens a data-only PR when the official roster changes, and verifies it before an ordinary protected merge and production dispatch. No scheduled legacy regeneration.
- `.github/workflows/upstream-drift-check.yml`: runs on push/PR and fails on upstream drift.

## GitHub Pages

- App URL: `https://twirtle2.github.io/Oink-Soccer-Calculator/`
- PR preview URL pattern: `https://twirtle2.github.io/Oink-Soccer-Calculator/pr-preview/pr-<PR_NUMBER>/`
- PR previews deploy only for pull requests opened from branches in this repository (fork PRs are skipped).
- Vite base path is configurable via `VITE_BASE_PATH` (default: `/Oink-Soccer-Calculator/`).

### Season 19 data readiness (FC27)

The new source dataset is available, but it is **not** itself a playable asset
catalog. On v2.1.1, upstream chooses the FC27 dataset beginning in S19 and draws
missing core ratings with the official block-seeded random sequence. The
converted dataset's goalkeeper composite fields are intentionally blank.

Audit the pinned upstream CSV privately:

```sh
node scripts/stage-season19-catalog.mjs /path/to/fifa_players_fc27.csv
```

The script checks the exact upstream SHA256, all required columns, row count,
player IDs (including L-prefixed curated legends), and the canonical
player-on-player derivations from `v2/allocation/fifacsv/steps.go`. Zero-rate
candidate inputs are excluded from the upstream positive averages; unseeded
core ratings remain unknown. No playable artifact or manifest is changed.

When the official S19 roster and allocation are released, stage the exact
upstream S19 `assigned_players.csv` and a verified export of the **official
assigned** v2 `PlayerAttributes` (not re-derived FIFA estimates). Export
container: `season: 19`, `dataset: "fc27"`, `datasetSha256`, `sourceRepo`,
`sourceRef` (exact official allocation commit), `assignmentCount`, and
`players: [{assetId, fifaPlayerId, attributes}]`. Source verification against
the published assignment/seed/API is a prerequisite; do not manufacture this
export. The export schema is an internal handoff, not a claimed live API format.

```sh
node scripts/stage-season19-catalog.mjs /path/to/fifa_players_fc27.csv \
  /path/to/assigned_players.csv /path/to/verified-assigned-attributes.json \
  /private/path/playable-assets.s19.json
```

The procedure rejects duplicate asset IDs or curated legends, unmatched
assignments, missing or invalid ratings, mismatched deterministic ratings,
and incomplete counts. A zero or omitted assignment rating is unavailable
rather than silently approximated. An independently reviewed publication step
must update the manifest with the matching season, catalog file, source
commit, and `catalogGeneration`. Until then, the S19 loader rejects the old
S18 catalog, and a live team import requires a matching verified generation.

### Automatic Season 19 activation

The scheduled sync does nothing until the official allocation configuration,
public game counter and committed assignment files agree on Season 19. It uses
the official v2.1.1 allocator from the version/checksum-pinned Go module, not
code downloaded dynamically from the data checkout. The official allocation
round is used to fetch the public Algorand block hash via the same official
library; its deterministic random stream is consumed by candidate normalization
and allocation in the upstream order. Every replayed asset ID, asset name, FIFA
ID and player name must match the committed assignment CSV exactly.

Only after this replay and the independent FC27 rating validation can a versioned
S19 catalog be staged. Its generation binds the allocation proof (engine pin,
round, block hash and source file digests) to the assigned data. It also
uses the newest actual allocation-input commit, verifying its exact blobs and
engine tree against current official main. Bounded shallow history deepening
ensures unrelated upstream documentation commits do not change the source
reference, catalog generation, cache identity or PR. The exact same
importer used in the app must validate both sides of a bounded public S19
fixture, including the five authoritative slots, current ratings, tactics and
boost provenance; known effectiveness is used for item scenarios, while a
known-empty baseline with unknown efficacy remains available and item advice
is withheld. No wallet access, signing or private team selection is used.
The old generator retains its S19 refusal and the compiled model and rules remain
pinned; an upstream change to the v2 tree or candidate dataset requires independent
review and a compatible engine update instead of automatic activation.

The reserved automation branch `chore/s19-verified-catalog` may change **only**
the catalog and manifest; the previous model's data is not pruned. A separate
workflow dispatch verifies the exact generated PR head (GitHub-token-created PR
events can require manual approval). The workflow then uses an ordinary merge
with a matching head SHA, never an admin bypass or direct push to main. It
explicitly dispatches the existing production Pages workflow at the verified
merge commit. A production guard requires that the latest allocation addition
is a true two-parent merge whose base is an ancestor of the independently
verified head, the PR changed exactly the two data files, and that merge's tree
is the verified head tree. A concurrent base change cannot first deploy from
an implicit push or via a later unrelated commit carrying a raced activation;
a raced merge requires a corrective reviewed data-only PR. For a valid
activation the first deployment requires the exact source-SHA dispatch plus
a successful exact-head verification. Later normal code deployments may proceed
once the same activation marker is present in the Pages root.
The production build records its exact source/activation SHA and a digest map
of index HTML, every JS/CSS asset, WASM engine/runtime and catalog/manifest.
Serving verification checks the actual Pages root marker and every attested
ordinary URL, not just a workflow status or data files. Retrying an
unchanged generation neither creates a new PR nor a commit; if the verified
main files are not yet served, the next sync retries the Pages deployment.

Historical bot-created PRs show the repo has supported automation; the current
settings and actual S19 activation path cannot be fully confirmed until the
first official roster. This depends on the repository permitting workflow-created pull requests,
normal protected merges and explicit Actions dispatches. If permissions, required
reviews or checks, live fixture/schema, or exact source replay fail, the workflow
fails closed and leaves the last verified production data intact; it never weakens
repository protection. This is a data-only S19 automation, not a general automatic
upgrade to future engines.
