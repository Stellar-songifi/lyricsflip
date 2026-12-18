#!/usr/bin/env bash
# Repeatable check for resumable seeding (issue 1185).
#
# A stub `stellar` CLI simulates an on-chain catalogue. The first run is
# interrupted after two confirmed batch writes. The rerun must complete the
# remaining cards without duplicating any row.

set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEED_SCRIPT="${TESTS_DIR}/../seed-cards.sh"
REPO_ROOT="$(cd "${TESTS_DIR}/../../.." && pwd)"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

mkdir -p "${WORK_DIR}/bin"
cat >"${WORK_DIR}/bin/stellar" <<'STUB'
#!/usr/bin/env bash
# Stub Stellar CLI. Models add_cards / add_card against a local key file.
if [[ "$1" == "keys" ]]; then echo "GSTUBADDRESS"; exit 0; fi
[[ "$1" == "contract" ]] || exit 1

method=""; payload=""
while (($#)); do
  case "$1" in
    add_cards|add_card) method="$1" ;;
    --cards|--card) payload="$2"; shift ;;
  esac
  shift
done

# Keys of the cards in this call, one per line.
if [[ "${method}" == "add_card" ]]; then
  keys="$(jq -c '[.artist, .title, .year]' <<<"${payload}")"
else
  keys="$(jq -c '.[] | [.artist, .title, .year]' <<<"${payload}")"
fi

# Simulated interruption: fail once the write budget is spent.
writes="$(wc -l <"${STUB_WRITES}" | tr -d ' ')"
if [[ -n "${STUB_FAIL_AFTER:-}" ]] && ((writes >= STUB_FAIL_AFTER)); then
  echo "network timeout while submitting transaction" >&2
  exit 1
fi

# Reject the whole call if any card is already on chain (atomic add_cards).
while IFS= read -r key; do
  if grep -qxF "${key}" "${STUB_STATE}" 2>/dev/null; then
    echo "Error(Contract, #31) DuplicateCard" >&2
    exit 1
  fi
done <<<"${keys}"

printf '%s\n' "${keys}" >>"${STUB_STATE}"
echo "write" >>"${STUB_WRITES}"
echo "ok"
STUB
chmod +x "${WORK_DIR}/bin/stellar"

STUB_STATE="${WORK_DIR}/onchain.keys"
STUB_WRITES="${WORK_DIR}/writes.log"
PROGRESS_DIR="${WORK_DIR}/progress"
: >"${STUB_STATE}"
: >"${STUB_WRITES}"

run_seed() {
  PATH="${WORK_DIR}/bin:${PATH}" \
  STUB_STATE="${STUB_STATE}" \
  STUB_WRITES="${STUB_WRITES}" \
  STUB_FAIL_AFTER="${1:-}" \
  SEED_PROGRESS_DIR="${PROGRESS_DIR}" \
  LYRICSFLIP_CONTRACT_ID="CTEST" \
  STELLAR_IDENTITY="test" \
    bash "${SEED_SCRIPT}" local
}

EXPECTED="$(jq 'length' "${REPO_ROOT}/seed/songs.json")"

# Run 1: interrupted after two confirmed writes.
set +e
run_seed 2 >"${WORK_DIR}/run1.log" 2>&1
STATUS1=$?
set -e
[[ "${STATUS1}" -ne 0 ]] || { echo "FAIL: interrupted run should exit non-zero" >&2; exit 1; }
ON_CHAIN_AFTER_1="$(sort -u "${STUB_STATE}" | grep -c . || true)"
echo "Run 1 interrupted with ${ON_CHAIN_AFTER_1} card(s) on chain."

# Run 2: rerun to completion.
: >"${STUB_WRITES}"
run_seed "" >"${WORK_DIR}/run2.log" 2>&1
WRITES_RUN2="$(wc -l <"${STUB_WRITES}" | tr -d ' ')"

UNIQUE="$(sort -u "${STUB_STATE}" | grep -c . || true)"
TOTAL="$(grep -c . "${STUB_STATE}" || true)"

fail() { echo "FAIL: $*" >&2; cat "${WORK_DIR}/run2.log" >&2; exit 1; }

[[ "${UNIQUE}" -eq "${EXPECTED}" ]] || fail "expected ${EXPECTED} unique cards on chain, found ${UNIQUE}"
[[ "${TOTAL}" -eq "${EXPECTED}" ]] || fail "duplicate rows written: ${TOTAL} rows for ${EXPECTED} cards"
[[ "${WRITES_RUN2}" -eq 2 ]] || fail "rerun should submit only the remaining 2 batches, submitted ${WRITES_RUN2}"

echo "PASS: interrupted run resumed; ${UNIQUE}/${EXPECTED} cards on chain, no duplicates."
