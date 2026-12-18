#!/usr/bin/env bash
# Repeatable check for seed-cards.sh --plan (issue 1187).
#
# Plan mode must report the card count, network and deployment, issue no
# contract invocations, and create no local progress state.

set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEED_SCRIPT="${TESTS_DIR}/../seed-cards.sh"
REPO_ROOT="$(cd "${TESTS_DIR}/../../.." && pwd)"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

mkdir -p "${WORK_DIR}/bin"
cat >"${WORK_DIR}/bin/stellar" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  keys) echo "GSTUBADDRESS" ;;
  contract) echo "invoke" >>"${STUB_LOG}"; echo "ok" ;;
  *) exit 1 ;;
esac
STUB
chmod +x "${WORK_DIR}/bin/stellar"

STUB_LOG="${WORK_DIR}/invocations.log"
PROGRESS_DIR="${WORK_DIR}/progress"
: >"${STUB_LOG}"

OUTPUT="$(
  PATH="${WORK_DIR}/bin:${PATH}" \
  STUB_LOG="${STUB_LOG}" \
  SEED_PROGRESS_DIR="${PROGRESS_DIR}" \
  LYRICSFLIP_CONTRACT_ID="CTEST" \
  STELLAR_IDENTITY="test" \
    bash "${SEED_SCRIPT}" local --plan 2>&1
)"

fail() { echo "FAIL: $*" >&2; echo "${OUTPUT}" >&2; exit 1; }

EXPECTED="$(jq 'length' "${REPO_ROOT}/seed/songs.json")"

INVOKES="$(wc -l <"${STUB_LOG}" | tr -d ' ')"
[[ "${INVOKES}" -eq 0 ]] || fail "plan mode issued ${INVOKES} contract invocation(s)"
[[ ! -e "${PROGRESS_DIR}" ]] || fail "plan mode created local progress state"
grep -q "Catalogue: ${EXPECTED} card(s)" <<<"${OUTPUT}" || fail "card count missing or wrong"
grep -q "Network: local" <<<"${OUTPUT}" || fail "network missing"
grep -q "Contract: CTEST" <<<"${OUTPUT}" || fail "deployment identity missing"

echo "PASS: plan reported ${EXPECTED} card(s) on local/CTEST with zero invocations and no local writes."
