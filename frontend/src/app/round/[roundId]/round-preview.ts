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
