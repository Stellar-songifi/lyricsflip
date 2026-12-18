#!/usr/bin/env node
/**
 * #1204: read-only check that every contract named in a deployment manifest
 * exists on the RPC network the manifest targets.
 *
 * Usage:
 *   node deployments/verify-contracts.cjs [manifest-path] [--rpc-url <url>]
 *
 * Defaults to deployments/testnet.json and the manifest's `rpcUrl`.
 *
 * Exit codes:
 *   0  every recorded contract resolves on the network
 *   1  one or more recorded contracts are unresolved (each is named)
 *   2  usage error, unreadable manifest, or the RPC call itself failed
 *
 * Only reads ledger entries; nothing is written to the chain or the manifest.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Address, rpc, xdr } = require('@stellar/stellar-sdk');

/** Manifest fields that name a contract, with a human-readable label. */
const CONTRACT_FIELDS = [
  { field: 'lyricsflip', label: 'game' },
  { field: 'lyricsflipNft', label: 'nft' },
  { field: 'lyricsflipEscrow', label: 'escrow' },
];

/** Ledger key for a contract's `ContractInstance` entry. */
function instanceKey(contractId) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

/**
 * Collects the contracts a manifest names. Empty fields are skipped: an
 * escrow that was never deployed is recorded as "" and is not a failure here.
 */
function contractsFromManifest(manifest) {
  return CONTRACT_FIELDS.filter(({ field }) => manifest[field]).map(
    ({ field, label }) => ({ field, label, id: manifest[field] }),
  );
}

/**
 * Resolves each contract against the network.
 *
 * `getLedgerEntries` is injectable so the check can run without a live RPC.
 * It receives ledger keys and must resolve to `{ entries }` where each entry
 * has a `key` XDR value, the same shape `rpc.Server` returns.
 */
async function verifyContracts(contracts, { getLedgerEntries }) {
  if (contracts.length === 0) {
    return { unresolved: [], checked: [] };
  }
  const keys = contracts.map((c) => instanceKey(c.id));
  const { entries } = await getLedgerEntries(keys);
  const present = new Set(entries.map((entry) => entry.key.toXDR('base64')));

  const checked = contracts.map((contract, index) => ({
    ...contract,
    present: present.has(keys[index].toXDR('base64')),
  }));
  return {
    checked,
    unresolved: checked.filter((c) => !c.present),
  };
}

function parseArgs(argv) {
  const args = { manifest: null, rpcUrl: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--rpc-url') {
      args.rpcUrl = argv[i + 1];
      i += 1;
    } else if (!args.manifest) {
      args.manifest = argv[i];
    } else {
      throw new Error(`unexpected argument: ${argv[i]}`);
    }
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`verify-contracts: ${error.message}`);
    return 2;
  }

  const manifestPath = path.resolve(
    args.manifest ?? path.join(__dirname, 'testnet.json'),
  );
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    console.error(`verify-contracts: cannot read ${manifestPath}: ${error.message}`);
    return 2;
  }

  const rpcUrl = args.rpcUrl ?? manifest.rpcUrl;
  if (!rpcUrl) {
    console.error('verify-contracts: no RPC URL in the manifest or --rpc-url');
    return 2;
  }

  const contracts = contractsFromManifest(manifest);
  if (contracts.length === 0) {
    console.error(`verify-contracts: ${manifestPath} names no contracts`);
    return 1;
  }

  const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
  let result;
  try {
    result = await verifyContracts(contracts, {
      getLedgerEntries: (keys) => server.getLedgerEntries(...keys),
    });
  } catch (error) {
    console.error(`verify-contracts: getLedgerEntries failed: ${error?.message ?? error}`);
    return 2;
  }

  for (const c of result.checked) {
    console.log(`${c.label.padEnd(7)} ${c.id} ${c.present ? 'present' : 'UNRESOLVED'}`);
  }

  if (result.unresolved.length > 0) {
    console.error(
      `verify-contracts: ${result.unresolved.length} unresolved on ${manifest.network ?? rpcUrl}:`,
    );
    for (const c of result.unresolved) {
      console.error(`  - ${c.field} (${c.id})`);
    }
    return 1;
  }

  console.log(`verify-contracts: all ${result.checked.length} contracts resolve on ${rpcUrl}`);
  return 0;
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}

module.exports = { CONTRACT_FIELDS, contractsFromManifest, instanceKey, verifyContracts };
