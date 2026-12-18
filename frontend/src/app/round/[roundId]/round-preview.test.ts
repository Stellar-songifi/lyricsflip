import {
  clampLabel,
  IMAGE_GENRE_MAX_CHARS,
  pickPublicRoundPreview,
} from './round-preview';

// Maximum-length player names are bounded by the share-image label clamp.
const LONG_NAME_A = 'A'.repeat(64);
const LONG_NAME_B = 'B'.repeat(64);

describe('share image labels — long names (#1182)', () => {
  it('clamps two maximum-length names to the same bounded width', () => {
    const a = clampLabel(LONG_NAME_A, 20);
    const b = clampLabel(LONG_NAME_B, 20);

    expect(a.length).toBeLessThanOrEqual(20);
    expect(b.length).toBeLessThanOrEqual(20);
    expect(a.endsWith('…')).toBe(true);
    expect(b.endsWith('…')).toBe(true);
  });

  it('keeps a long genre within the score-safe slot', () => {
    const genre = clampLabel('G'.repeat(200), IMAGE_GENRE_MAX_CHARS);
    expect(genre.length).toBeLessThanOrEqual(IMAGE_GENRE_MAX_CHARS);
  });

  it('leaves short labels untouched', () => {
    expect(clampLabel('Pop', IMAGE_GENRE_MAX_CHARS)).toBe('Pop');
  });
});

describe('pickPublicRoundPreview (#1181 allowlist)', () => {
  it('falls back to safe defaults for a malformed payload', () => {
    expect(pickPublicRoundPreview(null)).toEqual({
      score: 0,
      genre: 'Unknown',
      rank: 0,
    });
  });
});
