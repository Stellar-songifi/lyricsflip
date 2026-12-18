#!/usr/bin/env bash
# seed-cards.sh — batch-load seed/songs.json into the deployed LyricsFlip game
# contract with `add_cards`, skipping cards that are already present.
#
# Usage:
#   ./scripts/seed-cards.sh [network] [--plan]   (default network: testnet)
#
#   --plan   read-only estimate: validates the catalogue, reports card count,
#            network, deployment and signer address, and what remains to be
#            written. Submits no transactions and writes no local state, so it
#            is safe to run before the signer is funded.
#
# Environment:
#   STELLAR_IDENTITY                    funded Stellar CLI identity (default: me)
#   LYRICSFLIP_CONTRACT_ID /            contract to seed; falls back to
#   NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID  frontend/.env.local
#   LOCAL_RPC_URL                       RPC endpoint for the `local` network
#   SEED_CARDS_JSON                     alternate catalogue file (used by tests)
#
# Prerequisites:
#   • deploy.sh has already been run (or the contract id is exported).
#   • Stellar CLI and jq installed (https://stedolan.github.io/jq/).
#   • A funded identity called "me" on the target network (or STELLAR_IDENTITY).

set -euo pipefail

NETWORK="testnet"
PLAN=0
for arg in "$@"; do
  case "${arg}" in
    --plan) PLAN=1 ;;
    -*) echo "ERROR: unknown option ${arg}" >&2; exit 1 ;;
    *) NETWORK="${arg}" ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ONCHAIN_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${ONCHAIN_DIR}/.." && pwd)"
FRONTEND_ENV="${REPO_ROOT}/frontend/.env.local"
CARDS_JSON="${SEED_CARDS_JSON:-${REPO_ROOT}/seed/songs.json}"
BATCH_SIZE=20

IDENTITY="${STELLAR_IDENTITY:-me}"

log() { echo "[seed-cards.sh] $*"; }

# ---------------------------------------------------------------------------
# Network configuration
# ---------------------------------------------------------------------------
# The "local" network targets the Stellar quickstart container defined in
# docker-compose.yml (started with `--local --enable rpc`). Its standalone
# network passphrase differs from testnet, so pass explicit RPC URL and
# passphrase flags instead of relying on a named network in the CLI config.
LOCAL_RPC_URL="${LOCAL_RPC_URL:-http://localhost:8000/soroban/rpc}"
LOCAL_NETWORK_PASSPHRASE="Standalone Network ; February 2017"

NETWORK_ARGS=()
case "${NETWORK}" in
  local)
    NETWORK_ARGS=(
      --rpc-url "${LOCAL_RPC_URL}"
      --network-passphrase "${LOCAL_NETWORK_PASSPHRASE}"
    )
    ;;
  *)
    NETWORK_ARGS=(--network "${NETWORK}")
    ;;
esac

# ---------------------------------------------------------------------------
# Resolve contract ID
# ---------------------------------------------------------------------------
CONTRACT_ID="${LYRICSFLIP_CONTRACT_ID:-${NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID:-}}"

if [[ -z "${CONTRACT_ID}" && -f "${FRONTEND_ENV}" ]]; then
  # shellcheck disable=SC1090
  CONTRACT_ID="$(grep '^NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID=' "${FRONTEND_ENV}" \
    | head -1 | cut -d= -f2)"
fi

if [[ -z "${CONTRACT_ID}" ]]; then
  echo "ERROR: NEXT_PUBLIC_LYRICSFLIP_CONTRACT_ID is not set." >&2
  echo "Run ./scripts/deploy.sh first, or export the variable." >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Check prerequisites
# ---------------------------------------------------------------------------
for tool in jq stellar; do
  if ! command -v "${tool}" &>/dev/null; then
    echo "ERROR: ${tool} is required to seed cards." >&2
    exit 1
  fi
done

if [[ ! -f "${CARDS_JSON}" ]]; then
  echo "ERROR: ${CARDS_JSON} not found." >&2
  exit 1
fi

OWNER_ADDRESS="$(stellar keys address "${IDENTITY}")"

log "Seeding cards into ${CONTRACT_ID} on ${NETWORK}…"
log "Caller: ${OWNER_ADDRESS}"

CARD_COUNT="$(jq 'length' "${CARDS_JSON}")"
log "Found ${CARD_COUNT} songs in seed/songs.json"

# Preflight: validate every record before the first transaction. The rules
# mirror seed/songs.schema.json, and each failing row is reported by its
# 1-based position in the file. Any failure aborts before a write is sent.
PREFLIGHT_ERRORS="$(jq -r '
  to_entries[] | .key as $i | .value as $s
  | if ($s | type) != "object" then "row \($i + 1): not an object"
    else
      [
        (if ($s.genre | type == "number" and . == floor and . >= 0 and . <= 12) then empty else "genre" end),
        (if ($s.artist | type == "string" and length >= 1 and length <= 200) then empty else "artist" end),
        (if ($s.title | type == "string" and length >= 1 and length <= 200) then empty else "title" end),
        (if ($s.year | type == "number" and . == floor and . >= 1800 and . <= 2026) then empty else "year" end),
        (if ($s.difficulty | type == "number" and . == floor and . >= 1 and . <= 3) then empty else "difficulty" end),
        (if ($s.lyrics | type == "string" and length >= 1 and length <= 1000) then empty else "lyrics" end),
        (if ($s.source | type == "string" and length >= 1) then empty else "source" end),
        (if ($s.license | type == "string" and length >= 1) then empty else "license" end)
      ] as $bad
      | select($bad | length > 0)
      | "row \($i + 1) (\($s.title // "untitled")): invalid " + ($bad | join(", "))
    end
' "${CARDS_JSON}")"

if [[ -n "${PREFLIGHT_ERRORS}" ]]; then
  echo "${PREFLIGHT_ERRORS}" >&2
  echo "ERROR: seed catalogue failed preflight validation; no transactions were submitted." >&2
  exit 1
fi

# jq builds every payload, so quotes and backslashes in lyrics stay valid JSON.
# One compact object per line; batches are assembled below with `jq -s`.
mapfile -t CARDS < <(
  jq -c '.[] | {card_id:0, genre, artist, title, year, difficulty, lyrics}' "${CARDS_JSON}"
)

if ((${#CARDS[@]} != CARD_COUNT)); then
  echo "ERROR: failed to build payloads for every song." >&2
  exit 1
fi

# Progress is recorded per network and deployment (contract id), so an
# interrupted run resumes against the same deployment only. After every
# confirmed write, the card's key is appended to the progress file; on rerun,
# recorded cards are skipped without sending any transaction.
PROGRESS_DIR="${SEED_PROGRESS_DIR:-${ONCHAIN_DIR}/.seed-progress}"
PROGRESS_FILE="${PROGRESS_DIR}/${NETWORK}-${CONTRACT_ID}.keys"
declare -A DONE=()
RESUMED=0

if [[ -f "${PROGRESS_FILE}" ]]; then
  while IFS= read -r key; do
    [[ -n "${key}" ]] && DONE["${key}"]=1
  done <"${PROGRESS_FILE}"
  ((PLAN)) || log "Resuming from ${PROGRESS_FILE} (${#DONE[@]} card(s) already recorded)"
elif ((PLAN == 0)); then
  mkdir -p "${PROGRESS_DIR}"
  : >"${PROGRESS_FILE}"
fi

# Stable key for a card: its artist, title and year as compact JSON.
card_key() { jq -c '[.artist, .title, .year]' <<<"$1"; }

REMAINING=()
for card in "${CARDS[@]}"; do
  if [[ -n "${DONE[$(card_key "${card}")]:-}" ]]; then
    RESUMED=$((RESUMED + 1))
  else
    REMAINING+=("${card}")
  fi
done
CARDS=("${REMAINING[@]}")

BATCH_TOTAL=$(((${#CARDS[@]} + BATCH_SIZE - 1) / BATCH_SIZE))

if ((PLAN)); then
  log "PLAN (read-only): no transactions will be submitted and no local state written."
  log "Network: ${NETWORK}"
  log "Contract: ${CONTRACT_ID}"
  log "Signer: ${OWNER_ADDRESS} (identity: ${IDENTITY})"
  log "Catalogue: ${CARD_COUNT} card(s); already recorded: ${RESUMED}; to write: ${#CARDS[@]} card(s) in ${BATCH_TOTAL} batch(es)"
  exit 0
fi

ADDED=0
DUPLICATES=0
FAILED=0
WRITES=0
BATCH_NUM=0
BATCH=()

# The contract reports an already-inserted card as DuplicateCard (#31).
# CLI versions spell the error differently, so match either form.
is_duplicate_error() {
  grep -Eqi 'DuplicateCard|Error\(Contract, #31\)|duplicate card' <<<"$1"
}

# Card payloads travel as a single quoted argument. They are never built into
# a command string or passed through eval, so quotes, backslashes, apostrophes
# and line breaks in lyrics reach the contract exactly as stored in the seed.
invoke() {
  local method="$1" arg_name="$2" value="$3"
  stellar contract invoke \
    --id "${CONTRACT_ID}" \
    --source "${IDENTITY}" \
    "${NETWORK_ARGS[@]}" \
    -- "${method}" \
    --caller "${OWNER_ADDRESS}" \
    "${arg_name}" "${value}" 2>&1
}

# Append the keys of cards (JSON array argument) that are now on chain.
record_progress() {
  jq -c '.[] | [.artist, .title, .year]' <<<"$1" >>"${PROGRESS_FILE}"
}

flush_batch() {
  local batch_json size output card card_output
  ((${#BATCH[@]} > 0)) || return 0

  batch_json="$(printf '%s\n' "${BATCH[@]}" | jq -sc '.')"
  size="${#BATCH[@]}"
  BATCH_NUM=$((BATCH_NUM + 1))
  log "Batch ${BATCH_NUM}/${BATCH_TOTAL} — ${size} card(s)"

  if output="$(invoke add_cards --cards "${batch_json}")"; then
    ADDED=$((ADDED + size))
    WRITES=$((WRITES + 1))
    record_progress "${batch_json}"
    log "  added ${size} card(s)"
  elif is_duplicate_error "${output}"; then
    # add_cards is atomic: one duplicate rejects the whole batch. Retry the
    # batch one card at a time so only the duplicates are skipped.
    log "  batch contains a duplicate — retrying card-by-card"
    while IFS= read -r card; do
      if card_output="$(invoke add_card --card "${card}")"; then
        ADDED=$((ADDED + 1))
        WRITES=$((WRITES + 1))
        record_progress "[${card}]"
      elif is_duplicate_error "${card_output}"; then
        DUPLICATES=$((DUPLICATES + 1))
        record_progress "[${card}]"
      else
        printf '%s\n' "${card_output}" >&2
        FAILED=$((FAILED + 1))
      fi
    done < <(jq -c '.[]' <<<"${batch_json}")
  else
    printf '%s\n' "${output}" >&2
    echo "ERROR: add_cards failed for batch ${BATCH_NUM}." >&2
    exit 1
  fi

  BATCH=()
}

for card in "${CARDS[@]}"; do
  BATCH+=("${card}")
  if ((${#BATCH[@]} == BATCH_SIZE)); then
    flush_batch
  fi
done
flush_batch

log "Summary: ${ADDED}/${CARD_COUNT} card(s) added, ${RESUMED} recorded from earlier run(s), ${DUPLICATES} duplicate(s) skipped, \
${FAILED} failure(s), ${WRITES} successful write transaction(s)."

# ---------------------------------------------------------------------------
# Verify the stored catalogue
# ---------------------------------------------------------------------------
# Reads every card back with the admin-only get_cards query and compares the
# stored content fields with seed/songs.json. Cards are compared by content,
# not card_id, because the contract assigns the ids. A missing, extra, or
# mismatched card (any differing field) fails verification.
VERIFY_PAGE_SIZE=20
VERIFY_FAILED=0
VERIFY_FIELDS='{genre, artist, title, year, difficulty, lyrics}'

# Read-only invoke: stdout only, so the JSON result can be parsed.
query() {
  stellar contract invoke \
    --id "${CONTRACT_ID}" \
    --source "${IDENTITY}" \
    "${NETWORK_ARGS[@]}" \
    -- "$@" 2>/dev/null
}

# Prints one normalised JSON line per stored card, sorted.
fetch_stored_cards() {
  local total start=0 page
  local pages=()

  total="$(query get_cards_count)" || return 1
  while ((start < total)); do
    page="$(query get_cards --caller "${OWNER_ADDRESS}" \
      --start "${start}" --limit "${VERIFY_PAGE_SIZE}")" || return 1
    pages+=("${page}")
    start=$((start + VERIFY_PAGE_SIZE))
  done

  if ((${#pages[@]} == 0)); then
    echo "[]"
  else
    printf '%s\n' "${pages[@]}" | jq -s 'add // []' \
      | jq -r ".[] | ${VERIFY_FIELDS} | tojson" | sort
  fi
}

verify_catalogue() {
  local expected actual diff_output

  log "Verifying stored cards against ${CARDS_JSON}…"

  expected="$(jq -r ".[] | ${VERIFY_FIELDS} | tojson" "${CARDS_JSON}" | sort)"

  if ! actual="$(fetch_stored_cards)"; then
    echo "ERROR: could not read cards back from ${CONTRACT_ID}." >&2
    VERIFY_FAILED=1
    return
  fi

  if diff_output="$(diff <(printf '%s\n' "${expected}") <(printf '%s\n' "${actual}"))"; then
    log "Verification passed: ${CARD_COUNT} stored card(s) match the seed file."
  else
    echo "ERROR: stored cards do not match ${CARDS_JSON}." >&2
    echo "Lines starting with '<' are expected but missing or different on-chain;" >&2
    echo "lines starting with '>' are stored but not expected:" >&2
    printf '%s\n' "${diff_output}" >&2
    VERIFY_FAILED=1
  fi
}

verify_catalogue

if ((FAILED > 0)); then
  echo "ERROR: ${FAILED} card(s) could not be added." >&2
  exit 1
fi

if ((VERIFY_FAILED > 0)); then
  echo "ERROR: verification failed; the stored catalogue does not match the seed file." >&2
  exit 1
fi
