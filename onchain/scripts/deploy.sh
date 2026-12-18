#!/usr/bin/env bash
# deploy.sh — build, deploy, and link the three LyricsFlip contracts
# (game, escrow, and NFT) on a target Stellar network, then write the
# contract IDs to frontend/.env.local.
#
# Usage:
#   ./scripts/deploy.sh [network]   (default: testnet)
#
# Supported networks: testnet, futurenet, mainnet, local.
#   • local  — the Stellar quickstart node started by `make dev`
#              (RPC http://localhost:8000/soroban/rpc, passphrase
#              "Standalone Network ; February 2017").
#
# Prerequisites:
#   • Stellar CLI installed (https://developers.stellar.org/docs/tools/stellar-cli)
#   • A funded identity called "me" on the target network:
#       stellar keys generate --global me --network <network> --fund
#     (for `local`, fund it with:
#       curl "http://localhost:8000/friendbot?addr=$(stellar keys address me)")
#   • Rust toolchain with the wasm32v1-none target:
#       rustup target add wasm32v1-none
#
# After a successful run the following files are written / updated:
#   • frontend/.env.local   NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID,
#                           NEXT_PUBLIC_LYRICSFLIP_ESCROW_CONTRACT_ID,
#                           NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID and, for
#                           `local`, the RPC URL / network passphrase.
#   • deployments/<network>.json  contract IDs and WASM SHA-256 hashes.

set -euo pipefail

NETWORK="${1:-testnet}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ONCHAIN_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${ONCHAIN_DIR}/.." && pwd)"
FRONTEND_ENV="${REPO_ROOT}/frontend/.env.local"

# Stellar CLI identity that owns and deploys the contracts. Defaults to "me";
# `make deploy-local KEY_NAME=<name>` sets it so several local projects on one
# workstation each deploy with their own key.
IDENTITY="${STELLAR_IDENTITY:-me}"
CARDS_PER_ROUND=5
# The escrow contract is built below but not deployed yet (LF-013); leave the
# frontend variable empty until wagering is wired end to end.
ESCROW_CONTRACT_ID=""

LOCAL_RPC_URL="http://localhost:8000/soroban/rpc"
LOCAL_PASSPHRASE="Standalone Network ; February 2017"

log() { echo "[deploy.sh] $*"; }

# ---------------------------------------------------------------------------
# 0. Network configuration
# ---------------------------------------------------------------------------
# Extra flags passed to every `stellar` invocation that talks to the network.
NETWORK_FLAGS=()
RPC_URL=""
NETWORK_PASSPHRASE=""

case "${NETWORK}" in
  local)
    RPC_URL="${LOCAL_RPC_URL}"
    NETWORK_PASSPHRASE="${LOCAL_PASSPHRASE}"
    # Register (or refresh) the local network in the CLI config so that
    # `--network local` resolves to the quickstart node.
    if ! stellar network ls 2>/dev/null | grep -qx "local"; then
      stellar network add local \
        --rpc-url "${RPC_URL}" \
        --network-passphrase "${NETWORK_PASSPHRASE}" >/dev/null
    fi
    NETWORK_FLAGS=(--rpc-url "${RPC_URL}" --network-passphrase "${NETWORK_PASSPHRASE}")
    ;;
  testnet|futurenet|mainnet)
    ;;
  *)
    echo "ERROR: unsupported network '${NETWORK}' (expected testnet, futurenet, mainnet or local)."
    exit 1
    ;;
esac

# Run a stellar command against the target network.
stellar_net() {
  if [[ ${#NETWORK_FLAGS[@]} -gt 0 ]]; then
    stellar "$@" "${NETWORK_FLAGS[@]}"
  else
    stellar "$@" --network "${NETWORK}"
  fi
}

# ---------------------------------------------------------------------------
# 1. Build WASM
# ---------------------------------------------------------------------------
log "Building contracts for wasm32v1-none…"
(
  cd "${ONCHAIN_DIR}"
  cargo build --target wasm32v1-none --release 2>&1
)

LYRICSFLIP_WASM="${ONCHAIN_DIR}/target/wasm32v1-none/release/lyricsflip.wasm"
ESCROW_WASM="${ONCHAIN_DIR}/target/wasm32v1-none/release/lyricsflip_escrow.wasm"
NFT_WASM="${ONCHAIN_DIR}/target/wasm32v1-none/release/lyricsflip_nft.wasm"

if [[ ! -f "${LYRICSFLIP_WASM}" ]]; then
  echo "ERROR: lyricsflip.wasm not found after build."; exit 1
fi
if [[ ! -f "${ESCROW_WASM}" ]]; then
  echo "ERROR: lyricsflip-escrow.wasm not found after build."; exit 1
fi
if [[ ! -f "${NFT_WASM}" ]]; then
  echo "ERROR: lyricsflip_nft.wasm not found after build."; exit 1
fi

if ! stellar keys address "${IDENTITY}" &>/dev/null; then
  log "Generating identity '${IDENTITY}'…"
  stellar keys generate "${IDENTITY}"
fi

OWNER_ADDRESS="$(stellar keys address "${IDENTITY}")"

if [[ "${NETWORK}" == "local" ]]; then
  log "Ensuring identity '${IDENTITY}' is funded from local friendbot…"
  for attempt in $(seq 1 30); do
    if curl -s "http://localhost:8000/friendbot?addr=${OWNER_ADDRESS}" | grep -q "successful"; then
      log "Identity '${IDENTITY}' funded successfully."
      break
    fi
    sleep 2
  done
fi

log "Deploying as ${OWNER_ADDRESS} on ${NETWORK}…"

# Record SHA-256 hashes of the build artifacts (used by the deploy workflow).
sha256_of() {
  if command -v sha256sum &>/dev/null; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}
LYRICSFLIP_WASM_SHA="$(sha256_of "${LYRICSFLIP_WASM}")"
ESCROW_WASM_SHA="$(sha256_of "${ESCROW_WASM}")"
NFT_WASM_SHA="$(sha256_of "${NFT_WASM}")"
log "Game   WASM sha256: ${LYRICSFLIP_WASM_SHA}"
log "Escrow WASM sha256: ${ESCROW_WASM_SHA}"
log "NFT    WASM sha256: ${NFT_WASM_SHA}"

# ---------------------------------------------------------------------------
# 2. Deploy game contract
# ---------------------------------------------------------------------------
log "Deploying lyricsflip game contract…"
LYRICSFLIP_CONTRACT_ID="$(stellar_net contract deploy \
  --wasm "${LYRICSFLIP_WASM}" \
  --source "${IDENTITY}" \
  -- --owner "${OWNER_ADDRESS}")"

log "Game contract deployed: ${LYRICSFLIP_CONTRACT_ID}"

# ---------------------------------------------------------------------------
# 3. Deploy escrow contract (owner = game contract)
# ---------------------------------------------------------------------------
# LF-257: the escrow relies on a __constructor, so owner/treasury/fee_bps are
# bound atomically at deploy time. The owner is the game contract so only it
# can move funds; the deployer is the treasury and starts with a 0 bps fee.
log "Deploying lyricsflip-escrow contract…"
ESCROW_CONTRACT_ID="$(stellar_net contract deploy \
  --wasm "${ESCROW_WASM}" \
  --source "${IDENTITY}" \
  -- \
  --owner "${LYRICSFLIP_CONTRACT_ID}" \
  --treasury "${OWNER_ADDRESS}" \
  --fee_bps 0)"

log "Escrow contract deployed: ${ESCROW_CONTRACT_ID}"

# ---------------------------------------------------------------------------
# 4. Deploy NFT contract  (minter = game contract)
# ---------------------------------------------------------------------------
log "Deploying lyricsflip-nft contract…"
NFT_CONTRACT_ID="$(stellar_net contract deploy \
  --wasm "${NFT_WASM}" \
  --source "${IDENTITY}" \
  -- \
  --owner "${OWNER_ADDRESS}" \
  --minter "${LYRICSFLIP_CONTRACT_ID}" \
  --token_name "LyricsFlip" \
  --token_symbol "LFLIP" \
  --base_uri "https://lyricsflip.xyz/nft/")"

log "NFT contract deployed: ${NFT_CONTRACT_ID}"

# ---------------------------------------------------------------------------
# 5. Configure the game contract
# ---------------------------------------------------------------------------
# LF-256: link the newly deployed escrow to the game before any wager round
# can be created.
log "Linking escrow ${ESCROW_CONTRACT_ID} to the game contract…"
stellar_net contract invoke \
  --id "${LYRICSFLIP_CONTRACT_ID}" \
  --source "${IDENTITY}" \
  -- set_escrow_contract \
  --caller "${OWNER_ADDRESS}" \
  --escrow "${ESCROW_CONTRACT_ID}"

log "Setting cards_per_round to ${CARDS_PER_ROUND}…"
stellar_net contract invoke \
  --id "${LYRICSFLIP_CONTRACT_ID}" \
  --source "${IDENTITY}" \
  -- set_cards_per_round \
  --caller "${OWNER_ADDRESS}" \
  --value "${CARDS_PER_ROUND}"

# ---------------------------------------------------------------------------
# 6. Write .env.local
# ---------------------------------------------------------------------------
log "Writing contract IDs to ${FRONTEND_ENV}…"

# If .env.local does not exist, initialize from .env.example
if [[ ! -f "${FRONTEND_ENV}" && -f "${REPO_ROOT}/frontend/.env.example" ]]; then
  cp "${REPO_ROOT}/frontend/.env.example" "${FRONTEND_ENV}"
fi

# Preserve any existing variables that are NOT managed by this script.
KEEP_LINES=""
if [[ -f "${FRONTEND_ENV}" ]]; then
  KEEP_LINES="$(grep -v '^NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID' "${FRONTEND_ENV}" \
                | grep -v '^NEXT_PUBLIC_LYRICSFLIP_ESCROW_CONTRACT_ID' \
                | grep -v '^NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID' \
                | grep -v '^NEXT_PUBLIC_LYRICSFLIP_ESCROW_CONTRACT_ID' \
                | grep -v '^NEXT_PUBLIC_STELLAR_RPC_URL' \
                | grep -v '^NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE' || true)"
fi

{
  if [[ -n "${KEEP_LINES}" ]]; then
    echo "${KEEP_LINES}"
  fi
  echo "NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID=${LYRICSFLIP_CONTRACT_ID}"
  echo "NEXT_PUBLIC_LYRICSFLIP_NFT_CONTRACT_ID=${NFT_CONTRACT_ID}"
  echo "NEXT_PUBLIC_LYRICSFLIP_ESCROW_CONTRACT_ID=${ESCROW_CONTRACT_ID}"
  if [[ -n "${RPC_URL}" ]]; then
    echo "NEXT_PUBLIC_STELLAR_RPC_URL=${RPC_URL}"
    echo "NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE=${NETWORK_PASSPHRASE}"
  fi
} > "${FRONTEND_ENV}"

# Update deployment file defaults if present
DEPLOYMENT_FILE="${REPO_ROOT}/deployments/${NETWORK}.json"
if [[ -f "${DEPLOYMENT_FILE}" ]] && command -v jq &>/dev/null; then
  # #1206: record the source revision the WASM was built from so a rebuild
  # at that commit can be compared against the published digests
  # (deployments/check-artifact.cjs).
  SOURCE_REV="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || echo "")"
  if [[ -n "$(git -C "${REPO_ROOT}" status --porcelain -- onchain 2>/dev/null || true)" ]]; then
    log "WARNING: onchain/ has uncommitted changes; ${SOURCE_REV} does not exactly describe these WASM builds."
  fi
  # #1207: stage the new record and promote it only once it is complete, so an
  # interrupted run leaves the previous deployment in place for clients.
  STAGED_FILE="${REPO_ROOT}/deployments/${NETWORK}.pending.json"
  log "Staging ${STAGED_FILE}…"
  jq --arg g "${LYRICSFLIP_CONTRACT_ID}" \
     --arg e "${ESCROW_CONTRACT_ID}" \
     --arg n "${NFT_CONTRACT_ID}" \
     --arg d "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
     --arg gs "${LYRICSFLIP_WASM_SHA}" \
     --arg es "${ESCROW_WASM_SHA}" \
     --arg ns "${NFT_WASM_SHA}" \
     --arg rev "${SOURCE_REV}" \
     '.lyricsflip = $g | .lyricsflipEscrow = $e | .lyricsflipNft = $n | .deployedAt = $d
      | .commit = $rev
      | .wasm = ((.wasm // {}) + {lyricsflip: $gs, lyricsflipEscrow: $es, lyricsflipNft: $ns})' \
     "${DEPLOYMENT_FILE}" > "${STAGED_FILE}"

  # Promote only if every required component is recorded (#1207). On failure
  # the active manifest is untouched and the staged file is kept.
  if ! node "${REPO_ROOT}/deployments/promote.cjs" "${NETWORK}"; then
    log "ERROR: staged deployment record was not promoted; ${DEPLOYMENT_FILE} is unchanged."
    exit 1
  fi
fi

log "Done!"
log "  Game contract   : ${LYRICSFLIP_CONTRACT_ID}"
log "  Escrow contract : ${ESCROW_CONTRACT_ID}"
log "  NFT contract    : ${NFT_CONTRACT_ID}"
log ""
log "Run './scripts/seed-cards.sh ${NETWORK}' to populate the card catalogue."
if [[ "${NETWORK}" == "local" ]]; then
  log "Local RPC: ${RPC_URL}"
  log "Then start the frontend: cd ${REPO_ROOT}/frontend && npm run dev"
else
  log "Then start the frontend: cd ${REPO_ROOT}/frontend && npm run dev"
fi
