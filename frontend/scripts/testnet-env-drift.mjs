// #1205: detects generated .env.local values that no longer match the active
// testnet manifest, so the developer knows which settings need regeneration.

/**
 * Compares the values the manifest expects with the values already generated
 * into .env.local. Returns one entry per setting that is missing or different.
 *
 * @param {Map<string, string>} expected  manifest-derived values, keyed by env name
 * @param {Map<string, string>} existing  values parsed from .env.local
 * @returns {{ key: string, expected: string, actual: string | null }[]}
 */
export const findStaleSettings = (expected, existing) =>
  [...expected]
    .filter(([key, value]) => existing.get(key) !== value)
    .map(([key, value]) => ({
      key,
      expected: value,
      actual: existing.has(key) ? existing.get(key) : null,
    }));
