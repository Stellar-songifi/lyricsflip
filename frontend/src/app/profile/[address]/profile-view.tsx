'use client';

/**
 * /profile/[address] — Player profile and stats page (LF-058, #475)
 *
 * Shows:
 *  - Avatar (generated from address initials), username, truncated address
 *  - On-chain stats from `get_player_stat`: total rounds, rounds won,
 *    current streak, max streak, derived win rate
 *  - Edit username button (links to /set-username) when viewing own profile
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Trophy,
  Zap,
  Target,
  TrendingUp,
  Edit2,
  Copy,
  Check,
} from 'lucide-react';
import { useStellar } from '@/lib/stellar/hooks/use-stellar';
import { useProfileStore } from '@/store/use-profile-store';
import type { PlayerStats } from '@/lib/stellar/types';
import { Skeleton } from '@/components/atoms/skeleton';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Truncate a Stellar address: first 6 + … + last 4 chars */
const truncateAddress = (addr: string) =>
  addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;

/** Derive initials from a username or address for the avatar placeholder */
const getInitials = (nameOrAddress: string): string => {
  if (!nameOrAddress) return '?';
  const clean = nameOrAddress.replace(/[^a-zA-Z0-9]/g, '');
  if (clean.length === 0) return '?';
  return clean.slice(0, 2).toUpperCase();
};

/** Deterministic background colour from address (for the avatar) */
const addressToColor = (address: string): string => {
  const palette = [
    '#9747FF', // purplePrimary5
    '#70E3C7', // tealPrimary1
    '#4C2480', // purplePrimary4
    '#11624A', // tealPrimary2
    '#490878', // purplePrimary1
    '#0AC660', // greenSecondary1
  ];
  let hash = 0;
  for (let i = 0; i < address.length; i++) {
    hash = (hash * 31 + address.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
};

/** Stellar StrKey public key: 56 chars, starts with G, base32 alphabet */
const STELLAR_ADDRESS_REGEX = /^G[A-Z2-7]{55}$/;

const isValidStellarAddress = (addr: string | undefined | null): boolean =>
  typeof addr === 'string' && STELLAR_ADDRESS_REGEX.test(addr);

/**
 * Convert a numeric value (bigint, string, or number) to an exact bigint.
 * Strings are parsed directly so values beyond Number.MAX_SAFE_INTEGER keep
 * every digit. Returns null when the value cannot be represented exactly.
 */
const toExactBigInt = (value: unknown): bigint | null => {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) return null;
    try {
      return BigInt(trimmed);
    } catch {
      return null;
    }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
    return BigInt(value);
  }
  return null;
};

/** Group digits with thousands separators using BigInt (no precision loss) */
const formatExactNumber = (value: unknown): string => {
  const exact = toExactBigInt(value);
  if (exact === null) return '—';
  const negative = exact < 0n;
  const digits = (negative ? -exact : exact).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative ? `-${grouped}` : grouped;
};

const formatBigInt = (value: bigint | string | undefined | null): string =>
  value !== undefined && value !== null ? formatExactNumber(value) : '—';

const computeWinRate = (stats: PlayerStats): string => {
  const total = toExactBigInt(stats.total_rounds);
  const won = toExactBigInt(stats.rounds_won);
  if (total === null || won === null || total === 0n) return '—';
  // Compute percentage with BigInt arithmetic to avoid precision loss
  const pct = (won * 100n + total / 2n) / total;
  return `${pct.toString()}%`;
};

/** True when the stats payload represents a profile with no activity yet */
const isEmptyStats = (stats: PlayerStats | null | undefined): boolean => {
  if (!stats) return true;
  const fields = [
    stats.total_rounds,
    stats.rounds_won,
    stats.current_streak,
    stats.max_streak,
  ];
  return fields.every((f) => {
    const exact = toExactBigInt(f);
    return exact === null || exact === 0n;
  });
};
=======

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface StatCardProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  accent?: string;
}

const StatCard = ({ icon, label, value, accent = 'text-purplePrimary5' }: StatCardProps) => (
  <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 shadow-sm border border-gray-100 dark:border-gray-700 flex flex-col gap-2">
    <div className={`${accent} mb-1`}>{icon}</div>
    <p className="text-gray-500 dark:text-gray-400 text-sm">{label}</p>
    <p className="text-2xl font-bold text-gray-900 dark:text-white">{value}</p>
  </div>
);

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function ProfileView({
  address,
  avatarUrl,
}: {
  address: string;
  avatarUrl?: string | null;
}) {
  const router = useRouter();

  const { account, systemCalls, isLoading: walletLoading } = useStellar();
  const { getUsername } = useProfileStore();

  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [imageLoadError, setImageLoadError] = useState(false);

  const addressIsValid = isValidStellarAddress(address);
  // Tracks the active route address and latest stats request so delayed
  // responses for a previous wallet can be discarded.
  const addressRef = useRef(address);
  const statsRequestIdRef = useRef(0);

  const isOwnProfile = account?.address === address;
  const username = addressIsValid ? getUsername(address) : undefined;

  // Fetch on-chain stats, scoped to the active route address.
  // A request id + address comparison guards against stale responses when the
  // route address changes while an earlier request is still in flight.
  const fetchStats = useCallback(async () => {
    // Never issue a profile request for a missing or malformed address
    if (!isValidStellarAddress(address)) {
      setStats(null);
      setStatsError(null);
      setStatsLoading(false);
      return;
    }
    if (!address) return;
    const requestId = ++statsRequestIdRef.current;
    const requestedAddress = address;
    setStatsLoading(true);
    setStatsError(null);
    try {
      // Read-only: works without a connected wallet
      const sc = systemCalls;
      if (!sc) {
        // systemCalls not ready yet — will retry when it becomes available
        return;
      }
      const playerStats = await sc.getPlayerStat(address);
      setStats(playerStats ?? null);
      const playerStats = await sc.getPlayerStat(requestedAddress);
      // Ignore responses that belong to a superseded request/address
      if (
        requestId !== statsRequestIdRef.current ||
        requestedAddress !== addressRef.current
      ) {
        return;
      }
      setStats(playerStats);
    } catch (err) {
      if (
        requestId !== statsRequestIdRef.current ||
        requestedAddress !== addressRef.current
      ) {
        return;
      }
      setStatsError(
        err instanceof Error ? err.message : 'Failed to load on-chain stats',
      );
    } finally {
      if (
        requestId === statsRequestIdRef.current &&
        requestedAddress === addressRef.current
      ) {
        setStatsLoading(false);
      }
    }
  }, [address, systemCalls]);

  // Reset profile-scoped state whenever the route address changes so no
  // statistics from a previous wallet remain visible.
  useEffect(() => {
    addressRef.current = address;
    statsRequestIdRef.current += 1;
    setStats(null);
    setStatsError(null);
    setStatsLoading(true);
    setCopied(false);
  }, [address]);

  useEffect(() => {
    if (!isValidStellarAddress(address)) {
      setStats(null);
      setStatsError(null);
      setStatsLoading(false);
      return;
    }
    fetchStats();
  }, [address, fetchStats]);
=======

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard not available (e.g. in SSR/test env)
    }
  };

  if (!addressIsValid) {
    return (
      <main className="container mx-auto max-w-4xl px-4 pb-24 mt-24 lg:mt-32">
        <div
          role="alert"
          className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl p-6 text-center"
        >
          <p className="text-red-600 dark:text-red-400 font-semibold mb-2">
            Invalid profile address.
          </p>
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
            The address provided is not a valid Stellar public key. Check the
            link and try again.
          </p>
          <Link
            href="/"
            className="inline-block bg-purplePrimary5 text-white px-6 py-2 rounded-full hover:bg-purplePrimary5/90 transition-colors"
          >
            Back to Home
          </Link>
        </div>
      </main>
    );
  }

  const avatarBg = addressToColor(address);
  const initials = getInitials(username ?? address);
  const showAvatarImage = Boolean(avatarUrl) && !imageLoadError;
  const hasNoActivity = !statsLoading && !statsError && isEmptyStats(stats);
=======

  return (
    <main className="container mx-auto max-w-4xl px-4 pb-24 mt-24 lg:mt-32">
      {/* Back button */}
      <button
        onClick={() => router.back()}
        className="flex items-center gap-1 text-gray-500 dark:text-gray-400 hover:text-purplePrimary5 transition-colors mb-6"
      >
        <ArrowLeft className="h-4 w-4" />
        <span className="text-sm">Back</span>
      </button>

      {/* Profile header card */}
      <div className="bg-white dark:bg-gray-800 rounded-3xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 md:p-8 mb-6">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
          {/* Avatar */}
          {showAvatarImage ? (
            <img
              src={avatarUrl as string}
              alt={`Avatar for ${username ?? address}`}
              className="w-20 h-20 rounded-full object-cover shrink-0 select-none"
              onError={() => setImageLoadError(true)}
            />
          ) : (
            <div
              role="img"
              className="w-20 h-20 rounded-full flex items-center justify-center text-white text-2xl font-bold shrink-0 select-none"
              style={{ backgroundColor: avatarBg }}
              aria-label={`Avatar for ${username ?? address}`}
            >
              {initials}
            </div>
          )}
=======

          {/* Info */}
          <div className="flex-1 text-center sm:text-left">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 mb-1">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
                {username ?? 'Anonymous Player'}
              </h1>
              {isOwnProfile && (
                <Link
                  href="/set-username"
                  className="inline-flex items-center gap-1 text-xs text-purplePrimary5 border border-purplePrimary5 rounded-full px-2 py-0.5 hover:bg-purplePrimary5 hover:text-white transition-colors"
                  aria-label="Edit username"
                >
                  <Edit2 className="h-3 w-3" />
                  Edit
                </Link>
              )}
            </div>

            <button
              onClick={copyAddress}
              className="flex items-center gap-1 text-gray-400 dark:text-gray-500 text-sm hover:text-purplePrimary5 transition-colors mx-auto sm:mx-0"
              aria-label="Copy address"
            >
              <span className="font-mono">{truncateAddress(address)}</span>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-green-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>

            {isOwnProfile && (
              <span className="mt-2 inline-block text-xs bg-purplePrimary5/10 text-purplePrimary5 rounded-full px-3 py-0.5">
                Your profile
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Stats section */}
      <section aria-labelledby="stats-heading">
        <h2
          id="stats-heading"
          className="text-lg font-semibold text-gray-700 dark:text-gray-300 mb-4"
        >
          On-chain Stats
        </h2>

        {statsError && (
          <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 mb-4 text-red-600 dark:text-red-400 text-sm">
            {statsError}
            <button
              onClick={fetchStats}
              className="ml-2 underline hover:no-underline"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {statsLoading ? (
            // Skeleton placeholders while loading
            Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="bg-white dark:bg-gray-800 rounded-2xl p-5 shadow-sm border border-gray-100 dark:border-gray-700"
              >
                <Skeleton height="1.5rem" width="40%" className="mb-2" />
                <Skeleton height="1rem" width="60%" className="mb-3" />
                <Skeleton height="2rem" width="50%" />
              </div>
            ))
          ) : statsError ? null : hasNoActivity ? (
            <div className="col-span-full bg-purplePrimary5/5 dark:bg-purplePrimary5/10 border border-purplePrimary5/20 rounded-2xl p-6 text-center">
              <p className="text-gray-700 dark:text-gray-300 font-semibold mb-1">
                No activity yet
              </p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                This player hasn&apos;t played any rounds yet. Their first
                activity will appear here once they join a game.
              </p>
            </div>
          ) : stats ? (
            <>
              <StatCard
                icon={<Target className="h-5 w-5" />}
                label="Total Rounds"
                value={formatBigInt(stats.total_rounds)}
              />
              <StatCard
                icon={<Trophy className="h-5 w-5" />}
                label="Rounds Won"
                value={formatBigInt(stats.rounds_won)}
                accent="text-yellow-500"
              />
              <StatCard
                icon={<TrendingUp className="h-5 w-5" />}
                label="Win Rate"
                value={computeWinRate(stats)}
                accent="text-tealPrimary1"
              />
              <StatCard
                icon={<Zap className="h-5 w-5" />}
                label="Current Streak"
                value={formatBigInt(stats.current_streak)}
                accent="text-orange-500"
              />
              <StatCard
                icon={<Zap className="h-5 w-5" />}
                label="Best Streak"
                value={formatBigInt(stats.max_streak)}
                accent="text-pink-500"
              />
            </>
          ) : (
            <p className="col-span-full text-gray-500 dark:text-gray-400 text-sm">
              No on-chain stats found for this address yet.
            </p>
          )}
=======
        </div>
      </section>

      {/* CTA for own profile with no username */}
      {isOwnProfile && !username && (
        <div className="mt-8 bg-purplePrimary5/5 dark:bg-purplePrimary5/10 border border-purplePrimary5/20 rounded-2xl p-6 text-center">
          <p className="text-gray-600 dark:text-gray-400 mb-3">
            You haven&apos;t set a username yet.
          </p>
          <Link
            href="/set-username"
            className="inline-block bg-purplePrimary5 text-white px-6 py-2 rounded-full hover:bg-purplePrimary5/90 transition-colors"
          >
            Set Username
          </Link>
        </div>
      )}

      {/* Wallet not loading but no systemCalls — prompt to connect */}
      {!walletLoading && !systemCalls && (
        <p className="mt-6 text-sm text-gray-400 dark:text-gray-500 text-center">
          Connect your wallet to see live on-chain stats.
        </p>
      )}
    </main>
  );
}
