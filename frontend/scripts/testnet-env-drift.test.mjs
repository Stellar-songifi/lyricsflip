// #1205: repeatable check for findStaleSettings. Run with:
//   node --test frontend/scripts/
import test from 'node:test';
import assert from 'node:assert/strict';
import { findStaleSettings } from './testnet-env-drift.mjs';

const manifest = () =>
  new Map([
    ['NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID', 'CBNLE2RKKSFYPI7NPPTQL6OW6K42C46LBDW5TXZKK2OR5LJLUJ32CNGX'],
    ['NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID', 'CCUREEL7CHI5MHE6H4KHEZYXROG4RKAZYGWQAGPOJZPSDCSII5PNEXNT'],
  ]);

test('reports nothing when the generated env matches the manifest', () => {
  const existing = new Map([...manifest()]);
  assert.deepEqual(findStaleSettings(manifest(), existing), []);
});

test('flags a setting left over from a previous shared deployment', () => {
  // The shared testnet was switched after .env.local was generated.
  const existing = new Map([
    ['NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID', 'CAOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAMEOLDGAM'],
    ['NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID', 'CCUREEL7CHI5MHE6H4KHEZYXROG4RKAZYGWQAGPOJZPSDCSII5PNEXNT'],
  ]);
  const stale = findStaleSettings(manifest(), existing);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].key, 'NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID');
  assert.equal(stale[0].actual.startsWith('CAOLD'), true);
  assert.equal(stale[0].expected, manifest().get('NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID'));
});

test('treats a setting absent from .env.local as needing regeneration', () => {
  const stale = findStaleSettings(manifest(), new Map());
  assert.deepEqual(
    stale.map((s) => [s.key, s.actual]),
    [
      ['NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID', null],
      ['NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID', null],
    ],
  );
});
