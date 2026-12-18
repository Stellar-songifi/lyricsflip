# Deployment records

`testnet.json` and `mainnet.json` are the active deployment manifests. The
frontend reads them as defaults, so a change here changes what clients use.

## Tools

- **Verify contracts** (`verify-contracts.cjs`): read-only check that every
  contract the manifest names exists on its RPC network. It prints each
  contract and exits `1` listing any that are unresolved.

  ```sh
  node deployments/verify-contracts.cjs            # testnet.json
  node deployments/verify-contracts.cjs deployments/mainnet.json --rpc-url <url>
  ```

  Exit codes: `0` all resolve, `1` unresolved contracts, `2` usage or RPC error.

- **Check artifact** (`check-artifact.cjs`): compares a rebuilt WASM file with
  the SHA-256 digest recorded in the manifest. Each record also stores the
  source `commit` the build came from, so rebuild at that commit to compare.

  ```sh
  node deployments/check-artifact.cjs deployments/testnet.json lyricsflip \
    onchain/target/wasm32v1-none/release/lyricsflip.wasm
  ```

  Exit codes: `0` digest matches, `1` mismatch or no digest recorded, `2` usage error.

- **Promote** (`promote.cjs`): a deployment writes its new record to
  `<network>.pending.json` first. `promote.cjs <network>` replaces the active
  `<network>.json` with it only if the lyricsflip, NFT and escrow IDs, their
  WASM digests and the source `commit` are all recorded. Otherwise it leaves
  the active manifest untouched, so clients keep the previous complete
  deployment. Pending files are git-ignored.

- Repeatable check: `node --test deployments/`
