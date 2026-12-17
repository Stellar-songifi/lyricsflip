import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { useXlmBalance } from '@/lib/stellar/hooks/use-xlm-balance';

let mockAddress: string | undefined;
jest.mock('@/lib/stellar/hooks/use-stellar', () => ({
  useStellar: () => ({ account: mockAddress && { address: mockAddress } }),
}));
jest.mock('@/env', () => ({
  env: {
    NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  },
}));

const originalFetch = global.fetch;
const fetchBalance = jest.fn();
const funded = {
  ok: true,
  json: async () => ({
    balances: [{ asset_type: 'native', balance: '0.0000001' }],
  }),
};

function connect() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderHook(useXlmBalance, {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  mockAddress = 'wallet';
  global.fetch = fetchBalance.mockReset();
});
afterEach(() => {
  global.fetch = originalFetch;
});

it('drops a pending account response after disconnect', async () => {
  let finish!: (response: typeof funded) => void;
  fetchBalance.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { result, rerender } = connect();
  const signal = fetchBalance.mock.calls[0][1].signal;
  mockAddress = undefined;
  rerender();
  expect(signal.aborted).toBe(true);
  await act(async () => {
    finish(funded);
  });
  expect(result.current.balance).toBeUndefined();
  expect(result.current.formatted).toBeNull();
});

it('offers testnet funding after a 404 and displays one stroop after funding', async () => {
  fetchBalance
    .mockResolvedValueOnce({ status: 404 })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(funded);
  const { result } = connect();
  await waitFor(() => expect(result.current.isUnfunded).toBe(true));
  expect(result.current.isTestnet).toBe(true);
  await act(() => result.current.fundWithFriendbot());
  await waitFor(() => expect(result.current.formatted).toBe('0.0000001'));
  expect(result.current.isUnfunded).toBe(false);
  expect(result.current.balance).toBe(BigInt(1));
});
