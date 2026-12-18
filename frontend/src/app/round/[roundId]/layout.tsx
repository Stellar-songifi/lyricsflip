/**
 * Server layout for /round/[roundId].
 *
 * Generates Twitter card and OpenGraph metadata server-side so that link
 * previews on X/Twitter and Discord pick up the round's real genre, winner,
 * and score via the opengraph-image route handler.
 *
 * The page itself is a client component (useParams, useEffect); the layout
 * is a server component so metadata can be generated here without breaking
 * the client boundary.
 *
 * Part of Issue #906 / LF-320.
 */
import type { Metadata } from "next";
import { pickPublicRoundPreview, SHARE_CACHE_SECONDS } from "./round-preview";
import {
  describeRoundResult,
  fetchRoundResult,
} from "@/services/round-result-service";

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL ??
  process.env.NEXT_PUBLIC_SITE_URL ??
  "https://lyricsflip.xyz";

export async function generateMetadata({
  params,
}: {
  params: { roundId: string };
}): Promise<Metadata> {
  const { roundId } = params;
  // Encode the ID so it cannot change the path or query of the URLs below.
  const safeId = encodeURIComponent(roundId);

  // Try to fetch real round data for a richer description; fall back
  // gracefully so the layout never throws.
  let description = `See the results for LyricsFlip round ${safeId}.`;
  let title = "Round Results | LyricsFlip";

  try {
    const res = await fetch(`${APP_URL}/api/rounds/${safeId}`, {
      next: { revalidate: SHARE_CACHE_SECONDS },
    });
    if (res.ok) {
      const { score, genre, rank } = pickPublicRoundPreview(await res.json());
      title = `${score} pts in ${genre} | LyricsFlip`;
      description = `Scored ${score} points in ${genre}${rank > 0 ? `, ranked #${rank}` : ""}. Round complete on LyricsFlip.`;
  // Use the same indexer record as the results page so the preview reports
  // the same outcome. Fall back gracefully so the layout never throws.
  let description = `See the results for LyricsFlip round ${roundId}.`;
  let title = "Round Results | LyricsFlip";

  try {
    const result = await fetchRoundResult(roundId);
    if (result) {
      title = `${result.score.toLocaleString()} pts in ${result.genre} | LyricsFlip`;
      description = `${describeRoundResult(result)}. Play LyricsFlip!`;
    }
  } catch {
    // Ignore — fall back to defaults above
  }

  const ogImageUrl = `${APP_URL}/round/${safeId}/opengraph-image`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      url: `${APP_URL}/round/${safeId}`,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: description,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default function RoundLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
