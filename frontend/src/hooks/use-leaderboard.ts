/**
 * useLeaderboard
 *
 * Fetches leaderboard data from the backend via `services/api.ts`.
 * Replaces the broken `/api/leaderboard` Next.js route call (LF-054 / #471).
 *
 * The backend exposes `GET /leaderboard` (see backend/src/leaderboard/).
 * Query params supported:
 *   - filter: 'global' | 'weekly' | genre slug (e.g. 'HipHop')
 *   - page: 1-based page number
 *   - limit: results per page (default 20)
 */

import { useQuery } from '@tanstack/react-query';
import { get } from '@/services/api';

// ── Types ──────────────────────────────────────────────────────────────────

export type LeaderboardFilter = 'global' | 'weekly' | 'daily' | string; // string covers genre slugs

export interface LeaderboardEntry {
  rank: number;
  address: string;
  /** Display name (off-chain, may be null if not set) */
  username: string | null;
  rounds_won: string | number;
  max_streak: string | number;
  total_rounds: string | number;
}

export interface LeaderboardPage {
  entries: LeaderboardEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** Ledger height the ranking snapshot was taken at (null if unknown) */
  snapshotLedger: number | null;
  /** ISO timestamp of when the ranking snapshot was produced (null if unknown) */
  snapshotTimestamp: string | null;
}

/** Distinct view states so empty rankings are never collapsed into failures */
export type LeaderboardViewState = 'loading' | 'success' | 'empty' | 'error';

export interface UseLeaderboardOptions {
  filter?: LeaderboardFilter;
  page?: number;
  limit?: number;
}

// ── API response shape (matches backend leaderboard controller) ────────────

interface ApiLeaderboardEntry {
  rank?: number;
  address?: string;
  /** Some backends return wallet address under different keys */
  walletAddress?: string;
  username?: string | null;
  roundsWon?: string | number;
  rounds_won?: string | number;
  maxStreak?: string | number;
  max_streak?: string | number;
  totalRounds?: string | number;
  total_rounds?: string | number;
}

interface ApiLeaderboardResponse {
  data?: ApiLeaderboardEntry[];
  /** Some backends return the array directly */
  entries?: ApiLeaderboardEntry[];
  total?: number;
  page?: number;
  limit?: number;
  /** Snapshot freshness metadata (various backend key spellings) */
  snapshotLedger?: number | null;
  snapshot_ledger?: number | null;
  ledger?: number | null;
  snapshotTimestamp?: string | null;
  snapshot_timestamp?: string | null;
  updatedAt?: string | null;
}

/** Extract snapshot freshness metadata from a backend response */
function extractSnapshot(raw: ApiLeaderboardResponse): {
  snapshotLedger: number | null;
  snapshotTimestamp: string | null;
} {
  const ledger =
    raw.snapshotLedger ?? raw.snapshot_ledger ?? raw.ledger ?? null;
  const timestamp =
    raw.snapshotTimestamp ?? raw.snapshot_timestamp ?? raw.updatedAt ?? null;
  return {
    snapshotLedger: typeof ledger === 'number' ? ledger : null,
    snapshotTimestamp: typeof timestamp === 'string' ? timestamp : null,
  };
}

/**
 * Preserve exact numeric values: strings (including values beyond
 * Number.MAX_SAFE_INTEGER) are passed through untouched, and numbers are
 * converted to their string form so no precision is lost downstream.
 */
function normaliseScore(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '0';
  return typeof value === 'string' ? value : String(value);
}

/** Normalise the backend response to the UI shape */
function normaliseEntry(entry: ApiLeaderboardEntry, index: number): LeaderboardEntry {
  return {
    rank: entry.rank ?? index + 1,
    address: entry.address ?? entry.walletAddress ?? '',
    username: entry.username ?? null,
    rounds_won: normaliseScore(entry.roundsWon ?? entry.rounds_won),
    max_streak: normaliseScore(entry.maxStreak ?? entry.max_streak),
    total_rounds: normaliseScore(entry.totalRounds ?? entry.total_rounds),
  };
}

// ── Hook ───────────────────────────────────────────────────────────────────

export function useLeaderboard({
  filter = 'global',
  page = 1,
  limit = 20,
}: UseLeaderboardOptions = {}) {
  const query = useQuery<LeaderboardPage, Error>({
    queryKey: ['leaderboard', filter, page, limit],
    queryFn: async () => {
      const params = new URLSearchParams({
        filter,
        page: String(page),
        limit: String(limit),
        // Ask the backend to hold indexing while the ranking is read so the
        // returned rows and snapshot metadata describe the same ledger state.
        pauseIndexing: 'true',
      });

      const raw = await get<ApiLeaderboardResponse | ApiLeaderboardEntry[]>(
        `/leaderboard?${params.toString()}`,
        { headers: { 'x-pause-indexing': 'true' } },
      );

      // Handle both array and paginated-object responses
      if (Array.isArray(raw)) {
        const entries = raw.map(normaliseEntry);
        return {
          entries,
          total: entries.length,
          page,
          limit,
          totalPages: Math.ceil(entries.length / limit),
          snapshotLedger: null,
          snapshotTimestamp: null,
        };
      }

      const items = raw.data ?? raw.entries ?? [];
      const total = raw.total ?? items.length;
      const { snapshotLedger, snapshotTimestamp } = extractSnapshot(raw);
      return {
        entries: items.map(normaliseEntry),
        total,
        page: raw.page ?? page,
        limit: raw.limit ?? limit,
        totalPages: Math.ceil(total / (raw.limit ?? limit)),
        snapshotLedger,
        snapshotTimestamp,
      };
    },
    // Keep stale data visible while revalidating
    staleTime: 30_000, // 30 s
    // retry is intentionally not set here so callers and tests can
    // override it via the QueryClient defaultOptions.
  });

  const entries = query.data?.entries ?? [];
  const viewState: LeaderboardViewState = query.isError
    ? 'error'
    : query.isPending || query.isLoading
      ? 'loading'
      : entries.length === 0
        ? 'empty'
        : 'success';

  return {
    ...query,
    entries,
    snapshotLedger: query.data?.snapshotLedger ?? null,
    snapshotTimestamp: query.data?.snapshotTimestamp ?? null,
    viewState,
    /** Recovery action — only meaningful for the `error` view state */
    refetch: query.refetch,
  };
}
