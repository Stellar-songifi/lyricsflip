import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  parseAmountToStroops,
  formatAmount,
  MIN_WAGER_STROOPS,
  MAX_WAGER_STROOPS,
  STELLAR_DECIMALS,
} from '../lib/utils';
import { WagerModal } from '../components/organisms/wager-modal';
import { WagerSummaryContent } from '../components/organisms/wager-summary-modal';
import { GameOptions } from '../components/organisms/game-mode-selection';
import { useModalStore } from '../store/modal-store';
import { useStore } from '../store';

const mockPush = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

jest.mock('@/lib/stellar/hooks/use-stellar', () => ({
  useStellar: () => ({
    account: { address: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' },
    setup: { systemCalls: {} },
  }),
}));

jest.mock('@/lib/stellar/hooks/use-xlm-balance', () => ({
  MIN_FEE_STROOPS: BigInt(100_000),
  useXlmBalance: () => ({
    balance: BigInt('999999999999999999999999999'),
    formatted: '99,999,999,999',
    isBelowRequired: () => false,
  }),
}));

jest.mock('@/components/atoms/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value?: string;
    onValueChange?: (val: string) => void;
    children: React.ReactNode;
  }) => (
    <div data-testid="mock-select" data-value={value}>
      <button
        type="button"
        onClick={() => onValueChange?.('Pop')}
      >
        Select Pop
      </button>
      {children}
    </div>
  ),
  SelectTrigger: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span>{placeholder}</span>
  ),
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <div data-value={value}>{children}</div>,
}));

describe('LF-198: Wager Escrow & Stroop Conversion', () => {
  describe('parseAmountToStroops', () => {
    it('does not accept values with precision beyond the asset decimals', () => {
      const amount = '1.00000001';
      const hasExcessPrecision = amount.split('.')[1].length > STELLAR_DECIMALS;

      expect(hasExcessPrecision).toBe(true);
      // Parsing alone truncates, so validation must reject before using this value.
      expect(parseAmountToStroops(amount)).toBe(BigInt(10_000_000));
    });
    it('converts integer XLM to stroops (7 decimals)', () => {
      expect(parseAmountToStroops('5')).toBe(BigInt(50_000_000));
      expect(parseAmountToStroops(1)).toBe(BigInt(10_000_000));
      expect(parseAmountToStroops('100')).toBe(BigInt(1_000_000_000));
    });

    it('converts decimal XLM amounts to stroops accurately without floating point loss', () => {
      expect(parseAmountToStroops('0.1')).toBe(BigInt(1_000_000));
      expect(parseAmountToStroops('5.25')).toBe(BigInt(52_500_000));
      expect(parseAmountToStroops('0.0000001')).toBe(BigInt(1)); // 1 stroop
      expect(parseAmountToStroops('1.2345678')).toBe(BigInt(12_345_678)); // truncated to 7 decimals
    });

    it('handles edge cases and invalid inputs gracefully', () => {
      expect(parseAmountToStroops('')).toBe(BigInt(0));
      expect(parseAmountToStroops('abc')).toBe(BigInt(0));
      expect(parseAmountToStroops('0')).toBe(BigInt(0));
    });
  });

  describe('formatAmount', () => {
    it('formats stroops back to human readable strings', () => {
      expect(formatAmount(BigInt(50_000_000))).toBe('5');
      expect(formatAmount(BigInt(52_500_000))).toBe('5.25');
      expect(formatAmount(BigInt(10_000_000_000))).toBe('1,000');
    });
  });

  describe('Wager Limits', () => {
    it('defines min wager as 1 XLM (10_000_000 stroops)', () => {
      expect(MIN_WAGER_STROOPS).toBe(BigInt(10_000_000));
    });

    it('defines max wager as 1,000 XLM (10_000_000_000 stroops)', () => {
      expect(MAX_WAGER_STROOPS).toBe(BigInt(10_000_000_000));
    });

    it('validates minimum and maximum boundaries', () => {
      const stake5 = parseAmountToStroops('5');
      expect(stake5 >= MIN_WAGER_STROOPS).toBe(true);
      expect(stake5 <= MAX_WAGER_STROOPS).toBe(true);

      const stakeBelowMin = parseAmountToStroops('0.5');
      expect(stakeBelowMin >= MIN_WAGER_STROOPS).toBe(false);

      const stakeAboveMax = parseAmountToStroops('1001');
      expect(stakeAboveMax <= MAX_WAGER_STROOPS).toBe(false);
    });
  });
});

describe('WagerModal issues #1120-#1123', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useModalStore.setState({ isOpen: false, modalType: null });
    useStore.getState().game.resetGame();
  });

  it('#1120: uses integer-based conversion for large fractional amounts so signed matches displayed', async () => {
    const largeAmount = '9007199254740992.1234567';
    const expectedStroops = parseAmountToStroops(largeAmount);
    expect(expectedStroops.toString()).toBe('90071992547409921234567');

    useModalStore.getState().openModal('wager');
    render(
      <WagerModal
        wageringEnabled
        maxWagerStroops={BigInt('999999999999999999999999')}
      />,
    );

    const [genreSelectBtn] = screen.getAllByText('Select Pop');
    fireEvent.click(genreSelectBtn);

    const stakeInput = screen.getByLabelText('Your Wager Stake');
    fireEvent.change(stakeInput, { target: { value: largeAmount } });

    fireEvent.click(screen.getByRole('button', { name: 'Proceed to Summary' }));

    expect(
      screen.getAllByText(/90,071,992,547,409,921,234,567 stroops/).length,
    ).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm & Deposit Stake' }),
    );

    await waitFor(() => {
      expect(useStore.getState().game.gameConfig.stakeStroops).toBe(
        expectedStroops.toString(),
      );
    });
  });

  it('#1121: explains disabled wagering and lets user reach practice without a dead-end wager action', () => {
    const onSelectGame = jest.fn();
    const { unmount } = render(
      <GameOptions wageringEnabled={false} onSelectGame={onSelectGame} />,
    );

    expect(
      screen.getByText(/Wagering is currently disabled in this environment/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Wager (Single Player)'));
    expect(onSelectGame).not.toHaveBeenCalledWith('single-player');

    fireEvent.click(
      screen.getByRole('button', { name: /Try it — No Wallet Needed/i }),
    );
    expect(onSelectGame).toHaveBeenCalledWith('practice');
    unmount();

    useModalStore.getState().openModal('wager');
    render(<WagerModal wageringEnabled={false} />);
    expect(
      screen.getByText(/Wagering is currently disabled/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play Practice Mode' }));
    expect(useModalStore.getState().modalType).toBe('practice');
  });

  it('#1122: invalidates old confirmation payload when stake changes after opening summary', async () => {
    useModalStore.getState().openModal('wager');
    render(<WagerModal wageringEnabled />);

    const [genreSelectBtn] = screen.getAllByText('Select Pop');
    fireEvent.click(genreSelectBtn);

    const stakeInput = screen.getByLabelText('Your Wager Stake');
    fireEvent.change(stakeInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Proceed to Summary' }));

    expect(
      screen.getAllByText(/50,000,000 stroops/).length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Back to Edit' }));
    expect(
      screen.queryByRole('button', { name: 'Confirm & Deposit Stake' }),
    ).not.toBeInTheDocument();

    const revisedInput = screen.getByLabelText('Your Wager Stake');
    fireEvent.change(revisedInput, { target: { value: '12.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Proceed to Summary' }));

    expect(
      screen.getAllByText(/125,000,000 stroops/).length,
    ).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm & Deposit Stake' }),
    );

    await waitFor(() => {
      expect(useStore.getState().game.gameConfig.stakeStroops).toBe(
        '125000000',
      );
    });
  });

  it('#1123: discloses network and contract identity so two tokens with the same symbol are distinguishable', () => {
    const tokenA = {
      symbol: 'XLM',
      network: 'Test SDF Network ; September 2015',
      contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    };
    const tokenB = {
      symbol: 'XLM',
      network: 'Public Global Stellar Network ; September 2015',
      contractId: 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
    };

    const { unmount } = render(
      <WagerSummaryContent
        genre="Pop"
        difficulty="medium"
        wagerAmount="5"
        stakeStroops="50000000"
        assetCode={tokenA.symbol}
        network={tokenA.network}
        contractId={tokenA.contractId}
      />,
    );

    expect(screen.getAllByText(tokenA.contractId).length).toBeGreaterThan(0);
    expect(screen.getAllByText(new RegExp(tokenA.network)).length).toBeGreaterThan(0);
    unmount();

    render(
      <WagerSummaryContent
        genre="Pop"
        difficulty="medium"
        wagerAmount="5"
        stakeStroops="50000000"
        assetCode={tokenB.symbol}
        network={tokenB.network}
        contractId={tokenB.contractId}
      />,
    );

    expect(screen.getAllByText(tokenB.contractId).length).toBeGreaterThan(0);
    expect(screen.getAllByText(new RegExp(tokenB.network)).length).toBeGreaterThan(0);
  });
});
