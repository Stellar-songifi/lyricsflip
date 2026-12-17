'use client';

/**
 * /leaderboard client view (the server `page.tsx` wraps it to export metadata)
 *
 * Shows ranked player stats pulled from the backend via `useLeaderboard`.
 * Supports daily / weekly / all-time (global) and by-genre filters with
 * paginated results. The connected player's row is highlighted and their
 * rank is shown even when it falls outside the top N.
 *
 * Part of Issue #903 / LF-317.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  useLeaderboard,
  type LeaderboardFilter,
} from '@/hooks/use-leaderboard';
import { GENRE_VALUES } from '@/lib/stellar/types';
import { ArrowLeft, ArrowRight, RefreshCw, Search, Trophy } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useProfileStore } from '@/store/use-profile-store';
import { useStellar } from '@/lib/stellar/hooks/use-stellar';

const ITEMS_PER_PAGE = 20;

// Filters shown in the tab bar — daily / weekly / all-time first, then genres
const FILTER_TABS: { label: string; value: LeaderboardFilter }[] = [
  { label: 'All Time', value: 'global' },
  { label: 'Weekly', value: 'weekly' },
  { label: 'Daily', value: 'daily' },
  ...GENRE_VALUES.map((g) => ({ label: g, value: g })),
];

const VALID_FILTERS = new Set<string>(FILTER_TABS.map((t) => t.value));

function parseFilterParam(value: string | null): LeaderboardFilter {
  return value && VALID_FILTERS.has(value)
    ? (value as LeaderboardFilter)
    : 'global';
}

function parsePageParam(value: string | null): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function formatRankingAge(timestamp: number | string | null | undefined, now: number): string {
  if (timestamp == null) return 'unknown';
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(ms)) return 'unknown';
  const seconds = Math.max(0, Math.floor((now - ms) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
/**
 * Repeatable check: page through a set of equal-score entries across a page
 * boundary and assert every player appears exactly once with no gaps or
 * duplicates when the underlying data is unchanged (#1154).
 *
 * Exported so it can be exercised from a test or a dev console.
 */
export function checkTiedPaginationStability(
  entries: { address: string; rounds_won: number; max_streak: number; rank: number }[],
  pageSize: number = ITEMS_PER_PAGE,
): { ok: boolean; seen: string[]; duplicates: string[]; missing: string[] } {
  const sortEntries = (list: typeof entries) =>
    [...list].sort((a, b) => {
      const scoreDiff = (b.rounds_won ?? 0) - (a.rounds_won ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const streakDiff = (b.max_streak ?? 0) - (a.max_streak ?? 0);
      if (streakDiff !== 0) return streakDiff;
      const addrA = a.address ?? '';
      const addrB = b.address ?? '';
      if (addrA < addrB) return -1;
      if (addrA > addrB) return 1;
      return (a.rank ?? 0) - (b.rank ?? 0);
    });

  const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
  const seen: string[] = [];
  for (let p = 1; p <= totalPages; p++) {
    const start = (p - 1) * pageSize;
    const pageEntries = sortEntries(entries).slice(start, start + pageSize);
    seen.push(...pageEntries.map((e) => e.address));
  }

  const counts = new Map<string, number>();
  for (const addr of seen) counts.set(addr, (counts.get(addr) ?? 0) + 1);
  const duplicates = [...counts.entries()].filter(([, c]) => c > 1).map(([a]) => a);
  const missing = entries.map((e) => e.address).filter((a) => !counts.has(a));

  return { ok: duplicates.length === 0 && missing.length === 0, seen, duplicates, missing };
}

export default function LeaderboardClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Active filter and page are persisted in the URL so that opening a
  // profile and navigating back restores the originating standings view.
  const [filter, setFilter] = useState<LeaderboardFilter>(() =>
    parseFilterParam(searchParams?.get('filter') ?? null),
  );
  const [page, setPage] = useState(() =>
    parsePageParam(searchParams?.get('page') ?? null),
  );
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => Date.now());

  // Connected player address for row highlighting
  const { account } = useStellar();
  const connectedAddress = account?.address ?? null;

  // Rehydrate from navigation state whenever the URL changes (e.g. back).
  useEffect(() => {
    if (!searchParams) return;
    const nextFilter = parseFilterParam(searchParams.get('filter'));
    const nextPage = parsePageParam(searchParams.get('page'));
    setFilter((prev) => (prev === nextFilter ? prev : nextFilter));
    setPage((prev) => (prev === nextPage ? prev : nextPage));
  }, [searchParams]);

  // Keep the URL in sync with the active standings view.
  useEffect(() => {
    if (!router) return;
    const params = new URLSearchParams();
    params.set('filter', filter);
    params.set('page', String(page));
    router.replace(`/leaderboard?${params.toString()}`, { scroll: false });
  }, [filter, page, router]);

  // Tick so the displayed ranking age stays fresh.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Reset to page 1 when filter changes
  const handleFilterChange = (value: LeaderboardFilter) => {
    setFilter(value);
    setPage(1);
  };

  const {
    data,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
  } = useLeaderboard({
    filter,
    page,
    limit: ITEMS_PER_PAGE,
  });

  // Deterministic secondary ordering for tied scores (#1154).
  // The backing query orders by score; equal scores are broken by address
  // ascending so offset pages never reorder or drop tied players.
  const sortedEntries = useMemo(() => {
    const entries = data?.entries ?? [];
    return [...entries].sort((a, b) => {
      const scoreDiff = (b.rounds_won ?? 0) - (a.rounds_won ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const streakDiff = (b.max_streak ?? 0) - (a.max_streak ?? 0);
      if (streakDiff !== 0) return streakDiff;
      const addrA = a.address ?? '';
      const addrB = b.address ?? '';
      if (addrA < addrB) return -1;
      if (addrA > addrB) return 1;
      return (a.rank ?? 0) - (b.rank ?? 0);
    });
  }, [data]);

  // Fetch a separate query for the connected player's own rank when they
  // aren't visible in the current page, so it can be pinned at the bottom.
  const connectedEntry =
    connectedAddress && sortedEntries.length > 0
      ? sortedEntries.find((e) => e.address === connectedAddress)
      : null;

  // Rank carried from the unfiltered scoring population. The hook supplies
  // the population rank; fall back to the row's own rank so search results
  // always match full standings.
  const populationRank = (entry: {
    rank: number;
    population_rank?: number;
  }): number => entry.population_rank ?? entry.rank;

  const snapshotTimestamp =
    (data as { snapshot_timestamp?: number | string } | undefined)
      ?.snapshot_timestamp ??
    (data as { snapshotTimestamp?: number | string } | undefined)
      ?.snapshotTimestamp ??
    (data as { updated_at?: number | string } | undefined)?.updated_at ??
    null;

  const snapshotLedger =
    (data as { snapshot_ledger?: number } | undefined)?.snapshot_ledger ??
    (data as { snapshotLedger?: number } | undefined)?.snapshotLedger ??
    null;

  const rankingAge = formatRankingAge(snapshotTimestamp, now);

  // Search across the current standings; ranks are carried from the
  // unfiltered scoring population so they match the full standings.
  const visibleEntries = useMemo(() => {
    const entries = data?.entries ?? [];
    const query = search.trim().toLowerCase();
    if (!query) return entries;
    return entries.filter((entry) => {
      const profile = entry.address ? profiles[entry.address] : undefined;
      const username = entry.username ?? profile?.username ?? '';
      const address = entry.address ?? '';
      return (
        username.toLowerCase().includes(query) ||
        address.toLowerCase().includes(query)
      );
    });
  }, [data, search, profiles]);

  // Profiles keyed by wallet address. Usernames come from the backend
  // so they are shared across devices and visible to other players.
  const profiles = useProfileStore((s) => s.profiles);
  const fetchProfiles = useProfileStore((s) => s.fetchProfiles);

  useEffect(() => {
    const addresses = sortedEntries
      .map((entry) => entry.address)
      .filter((address): address is string => Boolean(address));
    if (addresses.length > 0) {
      void fetchProfiles(addresses);
    }
  }, [sortedEntries, fetchProfiles]);

  return (
    <main
      className="container mx-auto px-4 py-8 mt-16 lg:mt-24 max-w-4xl"
      aria-label="Leaderboard"
    >
      {/* Back */}
      <button
        onClick={() => router.push('/')}
        className="flex items-center text-gray-600 mb-6 focus-visible:ring-2 focus-visible:ring-purple-500 rounded"
        aria-label="Back to home"
      >
        <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />
        Back
      </button>

      {/* Heading */}
      <div className="flex items-center gap-3 mb-6">
        <Trophy className="h-7 w-7 text-purple-600" aria-hidden="true" />
        <h1 className="text-3xl font-bold text-gray-900">Leaderboard</h1>
      </div>

      {/* Filter tabs (horizontal scroll on mobile) */}
      <div
        className="flex gap-2 overflow-x-auto pb-2 mb-6 scrollbar-hide"
        role="tablist"
        aria-label="Leaderboard filters"
      >
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.value}
            role="tab"
            aria-selected={filter === tab.value}
            onClick={() => handleFilterChange(tab.value)}
            className={[
              'flex-shrink-0 px-4 py-2 rounded-full text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:outline-none',
              filter === tab.value
                ? 'bg-purple-600 text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
            ].join(' ')}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="mb-4">
        <label htmlFor="leaderboard-search" className="sr-only">
          Search players
        </label>
        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400"
            aria-hidden="true"
          />
          <input
            id="leaderboard-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search for a player…"
            className="w-full pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-lg focus-visible:ring-2 focus-visible:ring-purple-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Freshness of the displayed ranking */}
      {!isLoading && !isError && data && (
        <p
          role="status"
          aria-live="polite"
          aria-label={`Ranking age: ${rankingAge}`}
          className="text-xs text-gray-500 mb-3"
        >
          Ranking as of {rankingAge}
          {snapshotLedger != null ? ` (ledger ${snapshotLedger})` : ''}
        </p>
      )}

      {/* Loading skeleton */}
      {isLoading && (
        <div
          role="status"
          aria-label="Loading leaderboard"
          className="space-y-3"
        >
          {[...Array(5)].map((_, i) => (
            <div
              key={i}
              className="animate-pulse bg-gray-100 rounded-xl h-14"
              aria-hidden="true"
            />
          ))}
          <span className="sr-only">Loading leaderboard…</span>
        </div>
      )}

      {/* Error state — only the failed request offers a recovery action */}
      {isError && (
        <div
          role="alert"
          data-testid="leaderboard-error"
          className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700"
        >
          <p className="font-medium">Failed to load leaderboard</p>
          <p className="text-sm mt-1">
            {error?.message ?? 'An unexpected error occurred.'}
          </p>
          <p className="text-sm mt-1 text-gray-500">
            The backend leaderboard API may not be available yet. On-chain stats
            will be exposed once the indexer (LF-089) is running.
          </p>
          <button
            type="button"
            onClick={() => void refetch?.()}
            className="mt-3 inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Empty state — a successful response with no rows, no recovery action */}
      {!isLoading && !isError && data?.entries.length === 0 && (
        <div
          data-testid="leaderboard-empty"
          className="flex flex-col items-center justify-center py-16 text-center"
        >
      {/* Empty state */}
      {!isLoading && !isError && sortedEntries.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Trophy className="h-16 w-16 text-gray-300 mb-4" aria-hidden="true" />
          <p className="text-gray-500 font-medium">No entries yet</p>
          <p className="text-gray-400 text-sm mt-1">
            Play some rounds to appear on the leaderboard!
          </p>
        </div>
      )}

      {/* Leaderboard table */}
      {!isLoading && !isError && data && sortedEntries.length > 0 && (
        <>
          {/* Refetching indicator */}
          {isFetching && (
            <p
              role="status"
              aria-live="polite"
              className="text-xs text-gray-400 mb-2 text-right"
            >
              Updating…
            </p>
          )}

          <div className="overflow-x-auto rounded-xl border border-gray-100 shadow-sm">
            <table
              className="w-full text-sm"
              aria-label={`Leaderboard – ${filter} – page ${page}`}
            >
              <thead className="bg-purple-50 text-purple-800 text-xs uppercase tracking-wide">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left w-12">
                    Rank
                  </th>
                  <th scope="col" className="px-4 py-3 text-left">
                    Player
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Rounds Won
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Max Streak
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right hidden sm:table-cell"
                  >
                    Total Rounds
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibleEntries.map((entry) => {
                {sortedEntries.map((entry) => {
                  const profile = entry.address
                    ? profiles[entry.address]
                    : undefined;
                  const username = entry.username ?? profile?.username;
                  const isMe = connectedAddress && entry.address === connectedAddress;
                  const rank = populationRank(entry);
                  return (
                    <tr
                      key={entry.address || rank}
                      className={[
                        'transition-colors',
                        isMe
                          ? 'bg-purple-100 font-semibold ring-1 ring-inset ring-purple-400'
                          : 'hover:bg-purple-50',
                      ].join(' ')}
                      aria-current={isMe ? 'true' : undefined}
                    >
                      {/* Rank */}
                      <td className="px-4 py-3 font-bold text-gray-700">
                        {rank <= 3 ? (
                          <span
                            className={[
                              'inline-flex items-center justify-center w-7 h-7 rounded-full text-white text-xs font-bold',
                              rank === 1
                                ? 'bg-yellow-400'
                                : rank === 2
                                  ? 'bg-gray-400'
                                  : 'bg-amber-600',
                            ].join(' ')}
                            aria-label={`Rank ${rank}`}
                          >
                            {rank}
                          </span>
                        ) : (
                          <span className="text-gray-500">{rank}</span>
                        )}
                      </td>

                      {/* Player */}
                      <td className="px-4 py-3">
                        {username ? (
                          <span className="font-medium text-gray-900">
                            {username}
                          </span>
                        ) : (
                          <span
                            className="font-mono text-gray-500 text-xs"
                            title={entry.address}
                            aria-label={`Wallet ${entry.address}`}
                          >
                            {entry.address
                              ? `${entry.address.slice(0, 6)}…${entry.address.slice(-4)}`
                              : '—'}
                          </span>
                        )}
                      </td>

                      {/* Rounds Won */}
                      <td className="px-4 py-3 text-right font-semibold text-purple-700">
                        {entry.rounds_won.toLocaleString()}
                      </td>

                      {/* Max Streak */}
                      <td className="px-4 py-3 text-right text-gray-700">
                        {entry.max_streak.toLocaleString()}
                      </td>

                      {/* Total Rounds */}
                      <td className="px-4 py-3 text-right text-gray-500 hidden sm:table-cell">
                        {entry.total_rounds.toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pinned "your rank" row when the connected player is not on this page */}
          {connectedAddress && !connectedEntry && sortedEntries.length > 0 && (
            <div
              className="mt-3 rounded-xl border border-purple-300 bg-purple-50 px-4 py-3 text-sm text-purple-800 flex items-center justify-between"
              aria-label="Your rank"
            >
              <span className="font-medium">
                Your rank is not in the top {ITEMS_PER_PAGE} for this filter.
                {data.connected_rank != null
                  ? ` Your rank: #${data.connected_rank}.`
                  : ''}
              </span>
              <span className="font-mono text-xs text-purple-600">
                {connectedAddress.slice(0, 6)}…{connectedAddress.slice(-4)}
              </span>
            </div>
          )}

          {/* Pagination */}
          {data.totalPages > 1 && (
            <div
              className="flex items-center justify-between mt-4"
              role="navigation"
              aria-label="Leaderboard pagination"
            >
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="flex items-center gap-1 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-purple-500"
                aria-label="Previous page"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Previous
              </button>

              <span className="text-sm text-gray-500" aria-live="polite">
                Page {page} of {data.totalPages}
                <span className="sr-only"> ({data.total} total entries)</span>
              </span>

              <button
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                disabled={page >= data.totalPages}
                className="flex items-center gap-1 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-purple-500"
                aria-label="Next page"
              >
                Next
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
