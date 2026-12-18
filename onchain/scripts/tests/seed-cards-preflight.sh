#!/usr/bin/env bash
# Repeatable check for seed-cards.sh preflight validation (issue 1184).
#
# An invalid record is placed late in a copy of the catalogue. The seeder must
# name the failing row and submit zero transactions. A stub `stellar` CLI on
# PATH records every call so no real network is touched.

set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEED_SCRIPT="${TESTS_DIR}/../seed-cards.sh"
REPO_ROOT="$(cd "${TESTS_DIR}/../../.." && pwd)"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

# Stub CLI: `keys address` succeeds; any `contract invoke` is logged as a write.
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

# Catalogue: the real seed file with one invalid record appended last
# (missing the required "license" field).
CATALOGUE="${WORK_DIR}/songs.json"
jq '. + [{"genre":1,"artist":"Fixture","title":"Broken Last Row","year":2000,
          "difficulty":1,"lyrics":"la la","source":"fixture"}]' \
  "${REPO_ROOT}/seed/songs.json" >"${CATALOGUE}"
BROKEN_ROW="$(jq 'length' "${CATALOGUE}")"

STUB_LOG="${WORK_DIR}/invocations.log"
: >"${STUB_LOG}"

set +e
OUTPUT="$(
  PATH="${WORK_DIR}/bin:${PATH}" \
  STUB_LOG="${STUB_LOG}" \
  SEED_CARDS_JSON="${CATALOGUE}" \
  LYRICSFLIP_CONTRACT_ID="CTEST" \
  STELLAR_IDENTITY="test" \
    bash "${SEED_SCRIPT}" local 2>&1
)"
STATUS=$?
set -e

fail() { echo "FAIL: $*" >&2; echo "${OUTPUT}" >&2; exit 1; }

[[ "${STATUS}" -ne 0 ]] || fail "seeder exited 0 for an invalid catalogue"
grep -q "row ${BROKEN_ROW}" <<<"${OUTPUT}" || fail "output does not name row ${BROKEN_ROW}"
grep -q "license" <<<"${OUTPUT}" || fail "output does not name the invalid field"

WRITES="$(wc -l <"${STUB_LOG}" | tr -d ' ')"
[[ "${WRITES}" -eq 0 ]] || fail "${WRITES} transaction(s) submitted despite invalid catalogue"

echo "PASS: invalid row ${BROKEN_ROW} reported; zero transactions submitted."
