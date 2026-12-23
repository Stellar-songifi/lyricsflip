// #1208: repeatable check: regenerate testnet settings in a customized local
// environment and verify custom API endpoints survive while managed contract
// IDs match the manifest. Run with:
//   node --test frontend/scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeEnv, parseEnv } from './testnet-env-merge.mjs';

const SCRIPT = fileURLToPath(new URL('./setup-testnet-env.mjs', import.meta.url));
const TEMPLATE = fs.readFileSync(
  fileURLToPath(new URL('../.env.example', import.meta.url)),
  'utf8',
);

const manifest = {
  network: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  lyricsflip: 'CBNLE2RKKSFYPI7NPPTQL6OW6K42C46LBDW5TXZKK2OR5LJLUJ32CNGX',
  lyricsflipNft: 'CCUREEL7CHI5MHE6H4KHEZYXROG4RKAZYGWQAGPOJZPSDCSII5PNEXNT',
};

const managed = new Map([
  ['NEXT_PUBLIC_STELLAR_RPC_URL', manifest.rpcUrl],
  ['NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE', manifest.networkPassphrase],
  ['NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID', manifest.lyricsflip],
  ['NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID', manifest.lyricsflipNft],
]);

const customEnv = () =>
  [
    'NEXT_PUBLIC_API_URL="http://custom-api.local:9999/api/v1"',
    'NEXT_PUBLIC_WS_URL="ws://custom-ws.local:9999"',
    'CUSTOM_FEATURE_FLAG="on"',
    'NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID="CAOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAM"',
  ].join('\n');

test('merge keeps custom endpoints and extra entries, and updates managed IDs', () => {
  const output = mergeEnv({
    templateText: TEMPLATE,
    existingText: customEnv(),
    managed,
  });
  const values = parseEnv(output);

  assert.equal(values.get('NEXT_PUBLIC_API_URL'), 'http://custom-api.local:9999/api/v1');
  assert.equal(values.get('NEXT_PUBLIC_WS_URL'), 'ws://custom-ws.local:9999');
  assert.equal(values.get('CUSTOM_FEATURE_FLAG'), 'on');
  assert.equal(values.get('NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID'), manifest.lyricsflip);
  assert.equal(values.get('NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID'), manifest.lyricsflipNft);
  assert.equal(values.get('NEXT_PUBLIC_STELLAR_RPC_URL'), manifest.rpcUrl);
});

test('regenerate script in a customized temp environment preserves custom settings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-env-'));
  const deploymentFile = path.join(dir, 'testnet.json');
  const templateFile = path.join(dir, '.env.example');
  const envFile = path.join(dir, '.env.local');
  fs.writeFileSync(deploymentFile, JSON.stringify(manifest, null, 2));
  fs.writeFileSync(templateFile, TEMPLATE);
  fs.writeFileSync(envFile, customEnv());

  execFileSync(
    process.execPath,
    [SCRIPT, '--manifest', deploymentFile, '--template', templateFile, '--env-file', envFile],
    { stdio: 'pipe' },
  );

  const values = parseEnv(fs.readFileSync(envFile, 'utf8'));
  assert.equal(values.get('NEXT_PUBLIC_API_URL'), 'http://custom-api.local:9999/api/v1');
  assert.equal(values.get('NEXT_PUBLIC_WS_URL'), 'ws://custom-ws.local:9999');
  assert.equal(values.get('CUSTOM_FEATURE_FLAG'), 'on');
  assert.equal(values.get('NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID'), manifest.lyricsflip);
  assert.equal(values.get('NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID'), manifest.lyricsflipNft);

  // Running --check after regeneration reports no stale managed settings.
  execFileSync(
    process.execPath,
    [SCRIPT, '--check', '--manifest', deploymentFile, '--template', templateFile, '--env-file', envFile],
    { stdio: 'pipe' },
  );
});
