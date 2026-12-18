#!/usr/bin/env node
/**
 * #1207: promotes a staged deployment record to the active manifest, but only
 * once every required component is recorded.
 *
 * A deployment writes its IDs and digests to deployments/<network>.pending.json
 * while it runs. Clients read deployments/<network>.json, so they keep the
 * previous complete deployment until this script accepts the staged record.
 *
 * Usage:
 *   node deployments/promote.cjs <network>
 *
 * Exit codes:
 *   0  staged record was complete and is now the active manifest
 *   1  staged record is incomplete or invalid; the active manifest is untouched
 *      and the staged file is kept so it can be inspected
 *   2  usage error or missing staged file
 */
const fs = require('node:fs');
const path = require('node:path');

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Components a complete deployment must record: IDs and WASM digests. */
const REQUIRED_CONTRACTS = ['lyricsflip', 'lyricsflipNft', 'lyricsflipEscrow'];

/** Returns the list of reasons a staged record is not promotable. */
function problemsWith(staged, network) {
  const problems = [];
  if (staged.network !== network) {
    problems.push(`network is "${staged.network}", expected "${network}"`);
  }
  for (const field of REQUIRED_CONTRACTS) {
    if (!CONTRACT_ID.test(staged[field] ?? '')) {
      problems.push(`${field} is not a recorded contract ID`);
    }
    if (!SHA256_HEX.test(staged.wasm?.[field] ?? '')) {
      problems.push(`wasm.${field} is not a recorded SHA-256 digest`);
    }
  }
  if (!staged.commit) {
    problems.push('commit (source revision) is not recorded');
  }
  return problems;
}

/**
 * Validates the staged record for `network` in `dir` and, when it is
 * complete, atomically replaces `<network>.json` with it.
 */
function promote({ dir, network }) {
  const stagedFile = path.join(dir, `${network}.pending.json`);
  const activeFile = path.join(dir, `${network}.json`);

  if (!fs.existsSync(stagedFile)) {
    return { ok: false, problems: [`no staged record at ${stagedFile}`], usage: true };
  }

  let staged;
  try {
    staged = JSON.parse(fs.readFileSync(stagedFile, 'utf8'));
  } catch (error) {
    return { ok: false, problems: [`cannot parse ${stagedFile}: ${error.message}`] };
  }

  const problems = problemsWith(staged, network);
  if (problems.length > 0) {
    return { ok: false, problems };
  }

  // rename within one directory is atomic: clients see either the previous
  // complete manifest or this one, never a partial write.
  fs.renameSync(stagedFile, activeFile);
  return { ok: true, problems: [] };
}

if (require.main === module) {
  const network = process.argv[2];
  if (!network) {
    console.error('usage: promote.cjs <network>');
    process.exitCode = 2;
  } else {
    const result = promote({ dir: __dirname, network });
    if (result.ok) {
      console.log(`promote: ${network}.pending.json is complete; now the active ${network}.json`);
    } else {
      console.error(`promote: refusing to promote ${network}.pending.json:`);
      for (const problem of result.problems) console.error(`  - ${problem}`);
      console.error(`promote: ${network}.json is unchanged`);
      process.exitCode = result.usage ? 2 : 1;
    }
  }
}

module.exports = { problemsWith, promote, REQUIRED_CONTRACTS };
