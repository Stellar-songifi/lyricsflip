import type { contract } from '@stellar/stellar-sdk';
import { toast } from 'sonner';
import { withManagedTx } from '@/lib/stellar/tx-manager';
import { useTxStore } from '@/store/tx-store';

jest.mock('sonner', () => ({
  toast: {
    loading: jest.fn(() => 'toast-id'),
    error: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
  },
}));

describe('withManagedTx simulation failures', () => {
  beforeEach(() => {
    useTxStore.setState({ transactions: [] });
    jest.clearAllMocks();
  });

  it('returns the decoded contract cause without opening the wallet', async () => {
    const sign = jest.fn();
    const simulationError = new Error('Simulation failed: Error(Contract, #2)');

    await expect(
      withManagedTx(
        async () => {
          throw simulationError;
        },
        'Test SDF Network ; September 2015',
        { label: 'Join round #42' },
      ),
    ).rejects.toMatchObject({
      message: 'That round does not exist.',
      cause: simulationError,
    });

    expect(sign).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      'Join round #42 — failed: That round does not exist.',
      { id: 'toast-id' },
    );
    expect(useTxStore.getState().transactions[0]).toMatchObject({
      status: 'failed',
      error: 'That round does not exist.',
    });
  });
});
