#!/usr/bin/env bash
# Runs only in the reviewed main workflow. All PR changes are regenerated and
# independently verified on the exact remote head before a non-admin merge.
set -euo pipefail
: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}"
: "${EXPECTED_CATALOG_SHA:?}" "${EXPECTED_MANIFEST_SHA:?}"
branch=chore/s19-verified-catalog
catalog=oink-soccer-calculator/public/data/playable-assets.s19.json
manifest=oink-soccer-calculator/public/data/playable-catalog-manifest.json
wasm=oink-soccer-calculator/public/engine/oink-engine.wasm
expected_base="$GITHUB_SHA"
verification_id="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
pr="${S19_PR:-}"
head="${S19_HEAD:-}"
hex='^[0-9a-f]{40}$'
[[ "$expected_base" =~ $hex ]]
# Owner/repo/site are scoped to the actual authorized target.
[[ "$GITHUB_REPOSITORY" == twirtle2/Oink-Soccer-Calculator ]]
remote_main() {
  git ls-remote origin refs/heads/main | cut -f1
}
pr_state() {
  gh pr view "$pr" --repo "$GITHUB_REPOSITORY" --json number,state,headRefOid,headRefName,baseRefOid,baseRefName,isCrossRepository,isDraft,files,mergeCommit
}
match_pr() {
  local payload
  payload="$(pr_state)"
  jq -e --arg head "$head" --arg base "$expected_base" --arg branch "$branch" \
    --arg catalog "$catalog" --arg manifest "$manifest" '
    .state == "OPEN" and .headRefOid == $head and .baseRefOid == $base and
    .headRefName == $branch and .baseRefName == "main" and
    .isCrossRepository == false and .isDraft == false and
    ([.files[].path] | sort) == ([$catalog, $manifest] | sort)' <<<"$payload" >/dev/null
  [[ "$(remote_main)" == "$expected_base" ]]
}
check_bytes() {
  local ref="$1"
  [[ "$(git show "$ref:$catalog" | sha256sum | cut -d' ' -f1)" == "$EXPECTED_CATALOG_SHA" ]]
  [[ "$(git show "$ref:$manifest" | sha256sum | cut -d' ' -f1)" == "$EXPECTED_MANIFEST_SHA" ]]
}
if [[ -n "$pr" ]]; then
  [[ "$pr" =~ ^[0-9]+$ ]] && [[ "$head" =~ $hex ]]
  match_pr
  git fetch --no-tags origin "refs/heads/$branch"
  [[ "$(git rev-parse FETCH_HEAD)" == "$head" ]]
  check_bytes "$head"
  # Verify Git history as well as the PR file API, so a branch containing
  # arbitrary code cannot reach the dispatch even if it claims our title.
  [[ "$(git merge-base "$expected_base" "$head")" == "$expected_base" ]]
  [[ "$(git diff --name-only "$expected_base" "$head" | sort)" == "$(printf '%s\n' "$catalog" "$manifest" | sort)" ]]
  gh workflow run upstream-drift-check.yml --repo "$GITHUB_REPOSITORY" --ref "$branch" \
    -f expected_sha="$head" -f verification_id="$verification_id"
  run=""
  for _ in {1..30}; do
    run="$(gh run list --repo "$GITHUB_REPOSITORY" --workflow upstream-drift-check.yml \
      --commit "$head" --event workflow_dispatch --json displayTitle,databaseId,headSha \
      | jq -r --arg title "S19 verify $verification_id" --arg head "$head" \
        '[.[] | select(.displayTitle == $title and .headSha == $head)][0].databaseId // empty')"
    [[ -n "$run" ]] && break
    sleep 10
  done
  [[ "$run" =~ ^[0-9]+$ ]]
  if ! gh run watch "$run" --repo "$GITHUB_REPOSITORY" --exit-status --interval 10; then
    echo "Exact-head hosted verification failed; no merge attempted." >&2
    exit 1
  fi
  [[ "$(gh run view "$run" --repo "$GITHUB_REPOSITORY" --json conclusion --jq .conclusion)" == success ]]
  match_pr
  # Normal merge, respecting branch protections. Never --admin, direct push,
  # or bypass mandatory human/check requirements.
  gh pr merge "$pr" --repo "$GITHUB_REPOSITORY" --merge --match-head-commit "$head"
  payload="$(pr_state)"
  published="$(jq -er 'select(.state=="MERGED")|.mergeCommit.oid' <<<"$payload")"
  [[ "$published" =~ $hex ]]
  [[ "$(remote_main)" == "$published" ]]
  git fetch --no-tags origin refs/heads/main
  [[ "$(git rev-parse FETCH_HEAD)" == "$published" ]]
  [[ "$(git rev-parse "$published^{tree}")" == "$(git rev-parse "$head^{tree}")" ]]
  check_bytes "$published"
else
  # Recover a previously merged generation whose Pages build did not reach
  # production. The current main has already passed local full validation.
  # No second commit or PR is created.
  [[ -z "$head" ]]
  published="$expected_base"
  [[ "$(remote_main)" == "$published" ]]
  check_bytes "$published"
fi
# Compare the exact committed source's WASM and generated data to the
# committed Pages root marker, then read every served index/asset hash.
proof_dir=$(mktemp -d)
trap 'rm -rf "$proof_dir"' EXIT
expected_wasm_sha="$(git show "$published:$wasm" | sha256sum | cut -d' ' -f1)"
activation_proof="$(node oink-soccer-calculator/scripts/check-season19-deploy.mjs "$published")"
activation_sha="$(jq -er .activation <<<"$activation_proof")"
served() {
  [[ "$(remote_main)" == "$published" ]] || return 1
  git fetch --no-tags origin refs/heads/gh-pages || return 1
  local page_commit
  page_commit="$(git rev-parse FETCH_HEAD)" || return 1
  git show "$page_commit:release-proof.json" > "$proof_dir/release-proof.json" || return 1
  node oink-soccer-calculator/scripts/pages-release-proof.mjs verify "$proof_dir/release-proof.json" \
    "$published" "$expected_wasm_sha" "$EXPECTED_MANIFEST_SHA" "$EXPECTED_CATALOG_SHA" "$activation_sha"
}
if served; then
  echo "Verified exact Season 19 release already served; no deployment needed."
  exit 0
fi
[[ "$(remote_main)" == "$published" ]]
# GITHUB_TOKEN merges do not reliably trigger push workflows, use the supported
# workflow_dispatch exception and pin the exact expected main SHA.
gh workflow run deploy-pages.yml --repo "$GITHUB_REPOSITORY" --ref main -f expected_sha="$published"
for _ in {1..45}; do
  if served; then
    echo "Verified exact Season 19 build and data bytes on production."
    exit 0
  fi
  sleep 15
done
echo "S19 data merged but serving verification pending; the next sync retries safely." >&2
exit 1
