// Guard every production build carrying a generated S19 catalog, including
// later unrelated main commits. An ordinary PR merge can race against a
// concurrent base update (GitHub pins head only). Reject that activation
// lineage persistently unless the data-only merge tree equals verified head.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MANIFEST = 'oink-soccer-calculator/public/data/playable-catalog-manifest.json';
const CATALOG = 'oink-soccer-calculator/public/data/playable-assets.s19.json';
const DATA_PATHS = [MANIFEST, CATALOG].sort();
const REF = /^[0-9a-f]{40}$/;
const git = (repoRoot, args) => execFileSync('git', args, {
  cwd: repoRoot, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
}).trim();

export function verifiedActivation(repoRoot, sourceSha) {
  if (!REF.test(sourceSha)) throw new Error('Invalid production source reference.');
  const manifest = JSON.parse(git(repoRoot, ['show', `${sourceSha}:${MANIFEST}`]));
  if (!Number.isSafeInteger(manifest.currentSeason) || manifest.currentSeason > 19) throw new Error('Unsupported catalog season; review model compatibility.');
  if (manifest.currentSeason !== 19) return null;
  if (!/^[a-f0-9]{64}$/.test(manifest.catalogGeneration || '') ||
      manifest.catalogFile !== 'playable-assets.s19.json' ||
      manifest.allocationProof?.engine !== 'v2.1.1' ||
      !Number.isSafeInteger(manifest.allocationProof?.round) || manifest.allocationProof.round <= 0) {
    throw new Error('Missing official generated S19 allocation proof.');
  }
  const activation = git(repoRoot, ['log', '--first-parent', '-1', '--format=%H', sourceSha, '--', ...DATA_PATHS]);
  if (!REF.test(activation)) throw new Error('Missing S19 activation commit.');
  const [commit, base, head, ...rest] = git(repoRoot, ['rev-list', '--parents', '-n', '1', activation]).split(/\s+/);
  if (commit !== activation || !REF.test(base || '') || !REF.test(head || '') || rest.length ||
      git(repoRoot, ['merge-base', base, head]) !== base ||
      git(repoRoot, ['rev-parse', `${activation}^{tree}`]) !== git(repoRoot, ['rev-parse', `${head}^{tree}`])) {
    throw new Error('S19 activation merge base changed; no production deployment until a verified corrective data-only PR.');
  }
  const changed = git(repoRoot, ['diff', '--name-only', base, head]).split('\n').sort();
  if (JSON.stringify(changed) !== JSON.stringify(DATA_PATHS)) {
    throw new Error('S19 activation PR is not exactly generated data only.');
  }
  for (const file of DATA_PATHS) {
    if (git(repoRoot, ['rev-parse', `${sourceSha}:${file}`]) !== git(repoRoot, ['rev-parse', `${activation}:${file}`])) {
      throw new Error('Production catalog differs from validated activation inputs.');
    }
  }
  return { activation, verifiedHead: head, generation: manifest.catalogGeneration };
}

// A normal push cannot be the first publication of generated data. Later
// ordinary code deploys may continue once the same validated activation has
// already been explicitly published, and never carry an invalid raced merge.
export function mayDeployActivation(activation, { sourceSha, expectedSha, previousMarker }) {
  if (!activation) return true;
  if (expectedSha) return expectedSha === sourceSha;
  return previousMarker?.version === 1 && previousMarker?.activationSha === activation.activation &&
    previousMarker?.catalogGeneration === activation.generation;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [sourceSha, expectedSha, previousMarkerPath] = process.argv.slice(2);
  try {
    const proof = verifiedActivation(process.cwd(), sourceSha);
    if (expectedSha === undefined) console.log(JSON.stringify(proof));
    else {
      let previousMarker = null;
      try { previousMarker = JSON.parse(readFileSync(previousMarkerPath, 'utf8')); } catch { /* no attestation yet */ }
      console.log(JSON.stringify({ deploy: mayDeployActivation(proof, { sourceSha, expectedSha, previousMarker }) }));
    }
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
