import type { contract } from '@stellar/stellar-sdk';
import { withManagedTx } from '@/lib/stellar/tx-manager';
import { useTxStore } from '@/store/tx-store';

const mockPoll = jest.fn();
jest.mock('@stellar/stellar-sdk', () => ({
  rpc: { Server: jest.fn(() => ({ pollTransaction: mockPoll })) },
}));
jest.mock('sonner', () => ({
  toast: { loading: jest.fn(), success: jest.fn(), error: jest.fn() },
}));

function transaction() {
  return {
    signed: {
      hash: () => Buffer.from('abcd', 'hex'),
      timeBounds: { maxTime: Date.now() / 1000 + 10 },
    },
    options: { rpcUrl: 'https://example.test', parseResultXdr: () => 42 },
    sign: jest.fn(),
    send: jest.fn().mockResolvedValue({ result: 42 }),
  };
}

beforeEach(() => useTxStore.setState({ transactions: [] }));
afterEach(() => {
  jest.useRealTimers();
});

it('releases an expired signature and builds again on player retry', async () => {
  jest.useFakeTimers();
  const first = transaction();
  first.sign.mockImplementation(() => jest.advanceTimersByTime(11000));
  const build = jest
    .fn()
    .mockResolvedValueOnce(first)
    .mockImplementation(async () => transaction());
  const submit = () => withManagedTx(build, 'testnet', { label: 'Join' });
  await expect(submit()).rejects.toThrow(/expired.*sign/i);
  expect(first.send).not.toHaveBeenCalled();
  expect(useTxStore.getState().transactions[0].status).toBe('failed');
  await expect(submit()).resolves.toBe(42);
  expect(build).toHaveBeenCalledTimes(2);
});

it('recovers the original receipt after a lost submission response', async () => {
  const tx = transaction();
  tx.send.mockRejectedValue(new Error('Connection reset'));
  mockPoll.mockResolvedValue({ status: 'SUCCESS', returnValue: {} });
  await expect(
    withManagedTx(
      async () => tx as unknown as contract.AssembledTransaction<number>,
      'testnet',
      { label: 'Join' },
    ),
  ).resolves.toBe(42);
  expect(mockPoll).toHaveBeenCalledWith('abcd');
  expect(tx.sign).toHaveBeenCalledTimes(1);
  expect(useTxStore.getState().transactions[0]).toMatchObject({
    hash: 'abcd',
    status: 'success',
  });
});
