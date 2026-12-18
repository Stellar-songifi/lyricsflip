// #1204: repeatable check for verify-contracts.cjs. Run with:
//   node --test deployments/
const test = require('node:test');
const assert = require('node:assert/strict');
const { StrKey } = require('@stellar/stellar-sdk');
const {
  contractsFromManifest,
  instanceKey,
  verifyContracts,
} = require('./verify-contracts.cjs');

// GAME and NFT are the recorded testnet IDs; ESCROW is derived so its
// checksum is valid without hand-typing an address.
const GAME = 'CBNLE2RKKSFYPI7NPPTQL6OW6K42C46LBDW5TXZKK2OR5LJLUJ32CNGX';
const NFT = 'CCUREEL7CHI5MHE6H4KHEZYXROG4RKAZYGWQAGPOJZPSDCSII5PNEXNT';
const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 7));

/** Fake RPC: reports an entry only for contracts in `live`. */
const fakeRpc = (live) => async (keys) => {
  const liveKeys = keys.filter((key) =>
    live.some((id) => instanceKey(id).toXDR('base64') === key.toXDR('base64')),
  );
  return {
    entries: liveKeys.map((key) => ({ key })),
  };
};

test('reports the manifest contract that is absent from the RPC', async () => {
  const contracts = contractsFromManifest({
    lyricsflip: GAME,
    lyricsflipNft: NFT,
    lyricsflipEscrow: ESCROW,
  });

  // The manifest names three contracts; the network only has game and nft.
  const result = await verifyContracts(contracts, {
    getLedgerEntries: fakeRpc([GAME, NFT]),
  });

  assert.deepEqual(
    result.unresolved.map((c) => c.field),
    ['lyricsflipEscrow'],
  );
  assert.equal(result.unresolved[0].id, ESCROW);
});

test('passes when every recorded contract resolves', async () => {
  const contracts = contractsFromManifest({
    lyricsflip: GAME,
    lyricsflipNft: NFT,
  });

  const result = await verifyContracts(contracts, {
    getLedgerEntries: fakeRpc([GAME, NFT]),
  });

  assert.equal(result.unresolved.length, 0);
  assert.equal(result.checked.every((c) => c.present), true);
});

test('skips empty manifest fields instead of failing on them', () => {
  const contracts = contractsFromManifest({
    lyricsflip: GAME,
    lyricsflipNft: NFT,
    lyricsflipEscrow: '',
  });

  assert.deepEqual(
    contracts.map((c) => c.field),
    ['lyricsflip', 'lyricsflipNft'],
  );
});

test('names every unresolved contract when none exist on the RPC', async () => {
  const contracts = contractsFromManifest({
    lyricsflip: GAME,
    lyricsflipNft: NFT,
  });

  const result = await verifyContracts(contracts, {
    getLedgerEntries: fakeRpc([]),
  });

  assert.deepEqual(
    result.unresolved.map((c) => c.field),
    ['lyricsflip', 'lyricsflipNft'],
  );
});
