#!/usr/bin/env node
// LF-363: fill frontend/.env.local from the shared testnet deployment record.
// Run with `npm run env:testnet` from the frontend directory.
//
// #1205: with `--check` the script only compares .env.local against the
// manifest, lists every setting that needs regeneration, and exits 1 if any.
//
// #1208: managed settings are merged into the existing file; custom local
// values (such as a custom NEXT_PUBLIC_API_URL) and unrelated entries survive.
// Paths can be overridden with --manifest, --template and --env-file.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findStaleSettings } from './testnet-env-drift.mjs';
import { mergeEnv, parseEnv } from './testnet-env-merge.mjs';

const FRONTEND_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(FRONTEND_DIR, '..');
const argv = process.argv.slice(2);

const option = (name, fallback) => {
  const index = argv.indexOf(name);
  if (index === -1) return fallback;
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    console.error(`setup-testnet-env: ${name} needs a path`);
    process.exit(2);
  }
  return resolve(value);
};

const DEPLOYMENT_FILE = option(
  '--manifest',
  join(REPO_ROOT, 'deployments', 'testnet.json'),
);
const TEMPLATE_FILE = option('--template', join(FRONTEND_DIR, '.env.example'));
const LOCAL_ENV_FILE = option('--env-file', join(FRONTEND_DIR, '.env.local'));
const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

const fail = (message) => {
  console.error(`setup-testnet-env: ${message}`);
  process.exit(1);
};

if (!existsSync(DEPLOYMENT_FILE)) fail(`${DEPLOYMENT_FILE} not found`);
if (!existsSync(TEMPLATE_FILE)) fail(`${TEMPLATE_FILE} not found`);

let deployment;
try {
  deployment = JSON.parse(readFileSync(DEPLOYMENT_FILE, 'utf8'));
} catch (error) {
  fail(`cannot parse ${DEPLOYMENT_FILE}: ${error.message}`);
}

if (deployment.network !== 'testnet') {
  fail(`expected network "testnet" in ${DEPLOYMENT_FILE}`);
}

for (const field of ['lyricsflip', 'lyricsflipNft']) {
  if (!CONTRACT_ID.test(deployment[field] ?? '')) {
    fail(`${field} is not a valid contract ID in ${DEPLOYMENT_FILE}`);
  }
}

const overrides = new Map([
  ['NEXT_PUBLIC_STELLAR_RPC_URL', deployment.rpcUrl],
  ['NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE', deployment.networkPassphrase],
  ['NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID', deployment.lyricsflip],
  ['NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID', deployment.lyricsflipNft],
]);

const existingText = existsSync(LOCAL_ENV_FILE)
  ? readFileSync(LOCAL_ENV_FILE, 'utf8')
  : '';

if (argv.includes('--check')) {
  if (!existsSync(LOCAL_ENV_FILE)) {
    console.error(
      `setup-testnet-env: ${LOCAL_ENV_FILE} not found; run npm run env:testnet`,
    );
    process.exit(1);
  }
  const stale = findStaleSettings(overrides, parseEnv(existingText));
  if (stale.length === 0) {
    console.log(`${LOCAL_ENV_FILE} matches ${DEPLOYMENT_FILE}`);
    process.exit(0);
  }
  console.error(
    `setup-testnet-env: ${stale.length} setting(s) in ${LOCAL_ENV_FILE} need regeneration:`,
  );
  for (const { key, expected, actual } of stale) {
    console.error(`  ${key}`);
    console.error(`    local:    ${actual ?? '(missing)'}`);
    console.error(`    manifest: ${expected}`);
  }
  console.error('Run npm run env:testnet to regenerate them.');
  process.exit(1);
}

const merged = mergeEnv({
  templateText: readFileSync(TEMPLATE_FILE, 'utf8'),
  existingText,
  managed: overrides,
});

writeFileSync(LOCAL_ENV_FILE, merged, { mode: 0o600 });

console.log(`Wrote ${LOCAL_ENV_FILE} from ${DEPLOYMENT_FILE}`);
console.log(`  lyricsflip:     ${deployment.lyricsflip}`);
console.log(`  lyricsflip-nft: ${deployment.lyricsflipNft}`);
console.log(`  deployed at:    ${deployment.deployedAt ?? 'unknown'}`);
