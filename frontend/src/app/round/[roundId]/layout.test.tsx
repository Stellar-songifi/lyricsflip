import { generateMetadata } from './layout';
import { SHARE_CACHE_SECONDS } from './round-preview';

const INVITE_TOKEN = 'INVITE-SECRET-7f3a9c';

describe('round share metadata — private lobby (#1181)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('exposes no invitation token in tags or image URLs for a private match', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        score: 42,
        genre: 'Pop',
        rank: 1,
        winner: 'GWINNER',
        is_private: true,
        inviteCode: INVITE_TOKEN,
        invite_hash: INVITE_TOKEN,
      }),
    }) as unknown as typeof fetch;

    const metadata = await generateMetadata({ params: { roundId: '12' } });
    const serialized = JSON.stringify(metadata);

    expect(serialized).not.toContain(INVITE_TOKEN);
    expect(serialized).not.toContain('inviteCode');
    expect(serialized).not.toContain('invite');
    expect(metadata.title).toBe('42 pts in Pop | LyricsFlip');
  });

  it('encodes the round ID so it cannot alter the URLs it builds', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: async () => ({}),
    }) as unknown as typeof fetch;

    const metadata = await generateMetadata({
      params: { roundId: '1?invite=x#y' },
    });
    const serialized = JSON.stringify(metadata);

    expect(serialized).not.toContain('?invite=x');
    expect(serialized).not.toContain('#y');
    expect(serialized).toContain('1%3Finvite%3Dx%23y');
  });

  it('stops advertising active play once a match completes (#1183)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ score: 0, genre: 'Rock', rank: 0 }),
    }) as unknown as typeof fetch;

    const metadata = await generateMetadata({ params: { roundId: '7' } });

    expect(metadata.description).not.toMatch(/Play/);
    expect(metadata.description).toContain('Round complete');
    expect(
      (global.fetch as jest.Mock).mock.calls[0][1].next.revalidate,
    ).toBe(SHARE_CACHE_SECONDS);
    expect(SHARE_CACHE_SECONDS).toBeLessThanOrEqual(60);
  });
});
