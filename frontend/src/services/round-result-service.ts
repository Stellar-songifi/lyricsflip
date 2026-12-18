/**
 * Public round-result lookup shared by the round results page, its
 * `generateMetadata` (social link previews) and the OpenGraph/Twitter image.
 *
 * Every consumer reads the same indexer record, so a shared preview always
 * reports the same outcome the result page shows.
 */

export type RoundResult = {
  roundId: string;
  player: string;
  score: number;
  genre: string;
  rank: number;
  totalPlayers: number;
};

const INDEXER_BASE_URL = process.env.NEXT_PUBLIC_INDEXER_URL ?? '';

/**
 * Fetches the finalized result for a round from the indexer.
 * Returns `null` when the indexer is not configured or the round is unknown.
 * Throws when the indexer responds with an unexpected error.
 */
export async function fetchRoundResult(roundId: string): Promise<RoundResult | null> {
  if (!INDEXER_BASE_URL) {
    return null;
  }

  const response = await fetch(
    `${INDEXER_BASE_URL.replace(/\/$/, '')}/rounds/${encodeURIComponent(roundId)}`,
    {
      headers: { Accept: 'application/json' },
      next: { revalidate: 60 },
    },
  );

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`Failed to load round (status ${response.status})`);
  }

  const payload = await response.json();

  return {
    roundId: String(payload.roundId ?? roundId),
    player: String(payload.player ?? payload.address ?? ''),
    score: Number(payload.score ?? 0),
    genre: String(payload.genre ?? 'Unknown'),
    rank: Number(payload.rank ?? 0),
    totalPlayers: Number(payload.totalPlayers ?? 0),
  };
}

/** Shortens a Stellar address for display ("GABCDE…WXYZ"). */
export function shortenAddress(address: string): string {
  if (!address) return 'Anonymous player';
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Formats a result as the one-line outcome used in previews. */
export function describeRoundResult(result: RoundResult): string {
  const rankPart =
    result.rank > 0
      ? `, ranked #${result.rank}${result.totalPlayers > 0 ? ` of ${result.totalPlayers}` : ''}`
      : '';
  return `${result.score.toLocaleString()} pts in ${result.genre}${rankPart}`;
}
