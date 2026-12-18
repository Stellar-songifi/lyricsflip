// #1207: repeatable check for promote.cjs. Run with:
//   node --test deployments/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StrKey } = require('@stellar/stellar-sdk');
const { promote } = require('./promote.cjs');

const id = (byte) => StrKey.encodeContract(Buffer.alloc(32, byte));
const digest = (char) => char.repeat(64);

const previous = {
  network: 'testnet',
  lyricsflip: id(1),
  lyricsflipNft: id(2),
  lyricsflipEscrow: id(3),
  commit: 'aaaaaaa',
  wasm: { lyricsflip: digest('a'), lyricsflipNft: digest('b'), lyricsflipEscrow: digest('c') },
};

const complete = () => ({
  network: 'testnet',
  lyricsflip: id(4),
  lyricsflipNft: id(5),
  lyricsflipEscrow: id(6),
  commit: 'bbbbbbb',
  wasm: { lyricsflip: digest('d'), lyricsflipNft: digest('e'), lyricsflipEscrow: digest('f') },
});

/** A fresh directory holding the previous active manifest. */
const setup = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-promote-'));
  fs.writeFileSync(path.join(dir, 'testnet.json'), JSON.stringify(previous, null, 2));
  return dir;
};

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('a complete staged record becomes the active manifest', () => {
  const dir = setup();
  fs.writeFileSync(path.join(dir, 'testnet.pending.json'), JSON.stringify(complete()));

  const result = promote({ dir, network: 'testnet' });

  assert.equal(result.ok, true);
  assert.equal(read(path.join(dir, 'testnet.json')).lyricsflip, id(4));
  assert.equal(fs.existsSync(path.join(dir, 'testnet.pending.json')), false);
});

test('an incomplete staged record leaves the previous complete manifest in place', () => {
  const dir = setup();
  const partial = complete();
  delete partial.lyricsflipEscrow; // interrupted before the escrow was recorded
  delete partial.wasm.lyricsflipEscrow;
  fs.writeFileSync(path.join(dir, 'testnet.pending.json'), JSON.stringify(partial));

  const result = promote({ dir, network: 'testnet' });

  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes('lyricsflipEscrow')));
  // Clients still read the previous complete deployment.
  assert.deepEqual(read(path.join(dir, 'testnet.json')), previous);
  // The staged record is kept for inspection.
  assert.equal(fs.existsSync(path.join(dir, 'testnet.pending.json')), true);
});

test('a staged record with no source revision is not promoted', () => {
  const dir = setup();
  const staged = complete();
  delete staged.commit;
  fs.writeFileSync(path.join(dir, 'testnet.pending.json'), JSON.stringify(staged));

  const result = promote({ dir, network: 'testnet' });

  assert.equal(result.ok, false);
  assert.deepEqual(read(path.join(dir, 'testnet.json')), previous);
});

test('a missing staged record is reported as a usage problem', () => {
  const dir = setup();
  const result = promote({ dir, network: 'testnet' });
  assert.equal(result.ok, false);
  assert.equal(result.usage, true);
});
