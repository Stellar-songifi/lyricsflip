/**
 * Public fields that may reach link previews (OpenGraph, Twitter, image).
 *
 * Private rounds carry an invitation token. It must never be copied into
 * metadata, so nothing outside this allowlist is read from the round payload.
 */
export type PublicRoundPreview = {
  score: number;
  genre: string;
  rank: number;
};

export function pickPublicRoundPreview(payload: unknown): PublicRoundPreview {
  const data =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  return {
    score: typeof data.score === "number" ? data.score : 0,
    genre: typeof data.genre === "string" ? data.genre : "Unknown",
    rank: typeof data.rank === "number" ? data.rank : 0,
  };
}

/** Max characters for a genre label on the share image (~44px font, 1072px usable width). */
export const IMAGE_GENRE_MAX_CHARS = 32;

/** Clamps a display label so it fits its measured slot on the share image. */
export function clampLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}

/**
 * How long share previews (metadata and OG/Twitter images) may be served from
 * cache. A round's result is final once it completes, so a preview fetched
 * before completion stops advertising active play within this interval.
 */
export const SHARE_CACHE_SECONDS = 60;

/** Footer label for a share image. Finished rounds never advertise play. */
export function shareFooterLabel(rank: number): string {
  return rank > 0 ? `Rank #${rank}` : "Round complete";
}
