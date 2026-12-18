import { render, screen, waitFor } from '@testing-library/react';
import RoundResultsPage from './page';

jest.mock('next/navigation', () => ({
  useParams: () => ({ roundId: '999999' }),
}));

describe('RoundResultsPage — unknown round (#1180)', () => {
  const originalFetch = global.fetch;
  const originalIndexer = process.env.NEXT_PUBLIC_INDEXER_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_INDEXER_URL = 'https://indexer.example.com';
    global.fetch = jest.fn().mockResolvedValue({
      status: 404,
      ok: false,
      json: async () => ({}),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.NEXT_PUBLIC_INDEXER_URL = originalIndexer;
  });

  it('shows a dedicated unavailable state for an unknown round ID', async () => {
    render(<RoundResultsPage />);

    expect(await screen.findByTestId('round-unavailable')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Round unavailable' }),
    ).toBeInTheDocument();
  });

  it('links the visitor back to game selection from the missing round', async () => {
    render(<RoundResultsPage />);

    await waitFor(() =>
      expect(screen.getByTestId('round-unavailable')).toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: 'Choose a game' })).toHaveAttribute(
      'href',
      '/',
    );
  });
});
