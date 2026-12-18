#!/usr/bin/env bash
# Repeatable check that seed text reaches the contract byte-for-byte (issue 1186).
#
# The fixture holds apostrophes, double quotes, backslashes, shell
# metacharacters and line breaks in lyrics. A stub `stellar` CLI records the
# --cards payload it receives; the decoded lyrics must match the fixture exactly.

set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEED_SCRIPT="${TESTS_DIR}/../seed-cards.sh"
FIXTURE="${TESTS_DIR}/fixtures/tricky-lyrics.json"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

mkdir -p "${WORK_DIR}/bin"
cat >"${WORK_DIR}/bin/stellar" <<'STUB'
#!/usr/bin/env bash
if [[ "$1" == "keys" ]]; then echo "GSTUBADDRESS"; exit 0; fi
[[ "$1" == "contract" ]] || exit 1
while (($#)); do
  case "$1" in
    --cards|--card) printf '%s' "$2" >>"${STUB_PAYLOAD}"; printf '\n' >>"${STUB_PAYLOAD}" ;;
  esac
  shift
done
echo "ok"
STUB
chmod +x "${WORK_DIR}/bin/stellar"

STUB_PAYLOAD="${WORK_DIR}/payload.json"
: >"${STUB_PAYLOAD}"

PATH="${WORK_DIR}/bin:${PATH}" \
STUB_PAYLOAD="${STUB_PAYLOAD}" \
SEED_CARDS_JSON="${FIXTURE}" \
SEED_PROGRESS_DIR="${WORK_DIR}/progress" \
LYRICSFLIP_CONTRACT_ID="CTEST" \
STELLAR_IDENTITY="test" \
  bash "${SEED_SCRIPT}" local >"${WORK_DIR}/run.log" 2>&1

# Each line of the payload log is one --cards argument; flatten all cards.
SENT="$(jq -c '.[] | .lyrics' "${STUB_PAYLOAD}" 2>/dev/null || true)"
WANT="$(jq -c '.[] | .lyrics' "${FIXTURE}")"

if [[ "${SENT}" != "${WANT}" ]]; then
  echo "FAIL: lyrics sent to the contract differ from the fixture" >&2
  echo "--- sent:" >&2; echo "${SENT}" >&2
  echo "--- want:" >&2; echo "${WANT}" >&2
  exit 1
fi

ARTISTS_SENT="$(jq -c '.[] | .artist' "${STUB_PAYLOAD}")"
ARTISTS_WANT="$(jq -c '.[] | .artist' "${FIXTURE}")"
[[ "${ARTISTS_SENT}" == "${ARTISTS_WANT}" ]] || { echo "FAIL: artist text differs" >&2; exit 1; }

echo "PASS: apostrophes, quotes, backslashes and line breaks reached the contract exactly."
