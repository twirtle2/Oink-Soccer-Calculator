// Digest map for the exact production Pages build. Generate from final dist
// before deployment; validate against the committed gh-pages root marker and
// actual served bytes, not merely an Actions success or matching data.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const MARKER = 'release-proof.json';
const BASE = 'https://twirtle2.github.io/Oink-Soccer-Calculator/';
const WASM = 'engine/oink-engine.wasm';
const MANIFEST = 'data/playable-catalog-manifest.json';
const CATALOG = 'data/playable-assets.s19.json';
const REQUIRED = ['index.html', WASM, 'engine/wasm_exec.js', MANIFEST];
const ASSET = /^assets\/[a-zA-Z0-9_.-]+\.(js|css)$/;
const SHA = /^[a-f0-9]{64}$/;
const sha = (raw) => createHash('sha256').update(raw).digest('hex');

function referencedAssets(index, files) {
  const refs = [...index.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+\.(?:js|css))"/g)]
    .map((match) => match[1].slice(match[1].lastIndexOf('/assets/') + 1));
  if (!refs.some((name) => name.endsWith('.js')) || !refs.some((name) => name.endsWith('.css')) ||
      refs.some((name) => !Object.hasOwn(files, name))) {
    throw new Error('Production index does not reference the attested JS/CSS assets.');
  }
}

export function createProof(dist, sourceSha, activationSha = "") {
  if (!/^[a-f0-9]{40}$/.test(sourceSha)) throw new Error('Invalid production source SHA.');
  const assets = readdirSync(path.join(dist, 'assets')).map((entry) => `assets/${entry}`).filter((entry) => ASSET.test(entry));
  const manifest = JSON.parse(readFileSync(path.join(dist, MANIFEST), 'utf8'));
  const names = [...REQUIRED, ...assets, ...(manifest.currentSeason === 19 ? [CATALOG] : [])].sort();
  if (names.length > 200) throw new Error('Unexpected production asset count.');
  const files = Object.fromEntries(names.map((name) => [name, sha(readFileSync(path.join(dist, name)))]));
  referencedAssets(readFileSync(path.join(dist, 'index.html'), 'utf8'), files);
  if (manifest.currentSeason === 19 && (!/^[a-f0-9]{40}$/.test(activationSha) ||
      !SHA.test(manifest.catalogGeneration || ''))) throw new Error('Missing verified S19 activation reference.');
  return { version: 1, sourceSha, ...(manifest.currentSeason === 19 ? {
    activationSha, catalogGeneration: manifest.catalogGeneration,
  } : {}), files };
}

export async function verifyServedProof(rawProof, expected, fetcher = fetch) {
  const proof = JSON.parse(rawProof);
  const entries = Object.entries(proof?.files || {});
  if (proof.version !== 1 || proof.sourceSha !== expected.sourceSha || !proof.files ||
      proof.activationSha !== expected.activationSha ||
      proof.files[WASM] !== expected.wasmSha || proof.files[CATALOG] !== expected.catalogSha ||
      proof.files[MANIFEST] !== expected.manifestSha || entries.length > 200 ||
      [...REQUIRED, CATALOG].some((name) => !Object.hasOwn(proof.files, name)) ||
      entries.some(([name, digest]) => ![...REQUIRED, CATALOG].includes(name) && !ASSET.test(name) || !SHA.test(digest))) {
    throw new Error('Committed production proof does not attest the exact approved source, data and WASM.');
  }
  const fetchBytes = async (name) => {
    const url = new URL(name, BASE);
    const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Production file unavailable: ${name}`);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > 128 * 1024 * 1024) throw new Error('Unexpected production response size.');
    return data;
  };
  const actualMarker = await fetchBytes(MARKER);
  if (!actualMarker.equals(rawProof)) throw new Error('Production proof marker is not yet the committed Pages root marker.');
  // Check the index and entry references before fetching all hashed chunks.
  const index = await fetchBytes('index.html');
  if (sha(index) !== proof.files['index.html']) throw new Error('Production index bytes differ.');
  referencedAssets(index.toString('utf8'), proof.files);
  const remaining = entries.filter(([name]) => name !== 'index.html');
  for (let i = 0; i < remaining.length; i += 4) {
    await Promise.all(remaining.slice(i, i + 4).map(async ([name, digest]) => {
      if (sha(await fetchBytes(name)) !== digest) throw new Error(`Production file bytes differ: ${name}`);
    }));
  }
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'create') {
    const [dist, sourceSha, activationSha] = args;
    writeFileSync(path.join(dist, MARKER), JSON.stringify(createProof(dist, sourceSha, activationSha)));
  } else if (mode === 'verify') {
    const [proofPath, sourceSha, wasmSha, manifestSha, catalogSha, activationSha] = args;
    await verifyServedProof(readFileSync(proofPath), { sourceSha, wasmSha, manifestSha, catalogSha, activationSha });
    console.log('Verified production source SHA, index, JS/CSS, WASM and both catalog files.');
  } else throw new Error('Usage: pages-release-proof.mjs create <dist> <source SHA> [activation SHA] | verify <marker path> <SHA> <WASM SHA> <manifest SHA> <catalog SHA> <activation SHA>');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
