#!/usr/bin/env node
/**
 * #1206: compares a rebuilt WASM artifact with the SHA-256 digest recorded in
 * a deployment manifest.
 *
 * Usage:
 *   node deployments/check-artifact.cjs <manifest-path> <wasm-key> <wasm-file>
 *
 *   wasm-key is one of the keys under `wasm` in the manifest:
 *   lyricsflip, lyricsflipEscrow or lyricsflipNft.
 *
 * Exit codes:
 *   0  the rebuilt artifact matches the published digest
 *   1  the digest differs, or the manifest has no digest for that key
 *   2  usage error or unreadable input
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const WASM_KEYS = ['lyricsflip', 'lyricsflipEscrow', 'lyricsflipNft'];

/**
 * Compares the SHA-256 of `bytes` with the digest the record holds for `key`.
 * Returns `{ ok, expected, actual }`; `expected` is null if none is recorded.
 */
function compareArtifact(record, key, bytes) {
  const expected = record?.wasm?.[key] || null;
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  return { ok: expected !== null && expected === actual, expected, actual };
}

function main(argv) {
  const [manifestArg, key, wasmArg] = argv;
  if (!manifestArg || !key || !wasmArg || argv.length !== 3) {
    console.error(
      `usage: check-artifact.cjs <manifest-path> <${WASM_KEYS.join('|')}> <wasm-file>`,
    );
    return 2;
  }
  if (!WASM_KEYS.includes(key)) {
    console.error(`check-artifact: unknown wasm key "${key}"`);
    return 2;
  }

  let record;
  let bytes;
  try {
    record = JSON.parse(fs.readFileSync(path.resolve(manifestArg), 'utf8'));
    bytes = fs.readFileSync(path.resolve(wasmArg));
  } catch (error) {
    console.error(`check-artifact: ${error.message}`);
    return 2;
  }

  const { ok, expected, actual } = compareArtifact(record, key, bytes);
  console.log(`${key}`);
  console.log(`  rebuilt:   ${actual}`);
  console.log(`  published: ${expected ?? '(none recorded)'}`);
  if (ok) {
    console.log('  match');
    return 0;
  }
  console.error(
    expected === null
      ? `check-artifact: no digest recorded for ${key}`
      : `check-artifact: ${key} does not match the published digest`,
  );
  return 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { compareArtifact, WASM_KEYS };
