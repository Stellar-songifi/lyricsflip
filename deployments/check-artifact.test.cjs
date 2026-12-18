// #1206: repeatable check for check-artifact.cjs. Run with:
//   node --test deployments/
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { compareArtifact } = require('./check-artifact.cjs');

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

test('a rebuilt artifact matching the published digest is accepted', () => {
  const wasm = Buffer.from('\0asm-build-1');
  const record = { wasm: { lyricsflip: sha256(wasm) } };

  const result = compareArtifact(record, 'lyricsflip', wasm);
  assert.equal(result.ok, true);
  assert.equal(result.actual, result.expected);
});

test('a rebuilt artifact that differs from the published digest is rejected', () => {
  const published = Buffer.from('\0asm-build-1');
  const rebuilt = Buffer.from('\0asm-build-2');
  const record = { wasm: { lyricsflip: sha256(published) } };

  const result = compareArtifact(record, 'lyricsflip', rebuilt);
  assert.equal(result.ok, false);
  assert.equal(result.expected, sha256(published));
  assert.equal(result.actual, sha256(rebuilt));
});

test('a key with no recorded digest is not treated as a match', () => {
  const wasm = Buffer.from('\0asm');
  const result = compareArtifact({ wasm: {} }, 'lyricsflipEscrow', wasm);
  assert.equal(result.ok, false);
  assert.equal(result.expected, null);
});
