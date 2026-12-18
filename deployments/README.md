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

- Repeatable check: `node --test deployments/`
