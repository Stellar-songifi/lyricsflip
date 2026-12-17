/**
 * /profile/[address] — Player profile and stats page (LF-058, #475)
 *
 * Shows:
 *  - Avatar (generated from address initials), username, truncated address
 *  - On-chain stats from `get_player_stat`: total rounds, rounds won,
 *    current streak, max streak, derived win rate
 *  - Edit username button (links to /set-username) when viewing own profile
 *
 * This is a server component that exports `generateMetadata` (LF-205) and
 * renders the interactive client view from `./profile-view`.
 */

import type { Metadata } from 'next';
import ProfileView from './profile-view';

// ---------------------------------------------------------------------------
// Metadata (LF-205)
// ---------------------------------------------------------------------------

/** Truncate a Stellar address: first 6 + … + last 4 chars */
const truncateAddress = (addr: string) =>
  addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;

/**
 * Validate a Stellar public key (G... 56-char StrKey) before issuing any
 * profile requests. Malformed/truncated addresses must not trigger fetches
 * or generate canonical/OG metadata.
 */
const isValidStellarAddress = (addr: string | undefined): addr is string =>
  typeof addr === 'string' && /^G[A-Z2-7]{55}$/.test(addr);

interface ProfilePageProps {
  params: Promise<{ address: string }>;
}

export async function generateMetadata({
  params,
}: ProfilePageProps): Promise<Metadata> {
  const { address } = await params;

  if (!isValidStellarAddress(address)) {
    return {
      title: 'Invalid Address | Profile',
      description:
        'This profile address is invalid. Return home to explore LyricsFlip.',
      robots: { index: false, follow: false },
    };
  }

  const short = truncateAddress(address);
  const title = `${short} | Profile`;
  const description = `View ${short}'s on-chain LyricsFlip stats — total rounds, rounds won, win rate, and streaks.`;

  return {
    title,
    description,
    alternates: { canonical: `/profile/${address}` },
    openGraph: {
      title,
      description,
      type: 'profile',
      url: `/profile/${address}`,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
  };
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default async function ProfilePage({ params }: ProfilePageProps) {
  const { address } = await params;
  const valid = isValidStellarAddress(address);
  return <ProfileView address={address} isValidAddress={valid} />;
}
