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

Full upstream sync (catalog + snapshot + parity check):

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
- `.github/workflows/upstream-sync.yml`: daily upstream sync that opens a PR when data/rules change.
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
