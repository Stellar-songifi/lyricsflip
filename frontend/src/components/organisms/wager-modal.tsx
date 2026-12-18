'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/atoms/select';
import { useModalStore } from '@/store/modal-store';
import { useState } from 'react';
import { Button } from '../atoms/button';
import { Input } from '../atoms/input';
import { Modal } from './modal';
import { WagerSummaryContent } from './wager-summary-modal';
import { WagerDetails, useStore } from '@/store';
import { useRouter } from 'next/navigation';
import { useStellar } from '@/lib/stellar/hooks/use-stellar';
import { createConfig } from '@/lib/stellar/stellar-config';
import { GENRE_OPTIONS } from '@/lib/stellar/genres';
import type { Genre } from '@/lib/stellar/types';
import {
  useXlmBalance,
  MIN_FEE_STROOPS,
} from '@/lib/stellar/hooks/use-xlm-balance';
import {
  WAGER_ASSET_CODE,
  STELLAR_DECIMALS,
  MIN_WAGER_STROOPS,
  MAX_WAGER_STROOPS,
  formatAmount,
  parseAmountToStroops,
} from '@/lib/utils';

// Map form genre values to contract Genre enum variants and labels
export const GENRE_MAPPING: Record<
  string,
  { variant: Genre; display: string }
> = Object.fromEntries(
  GENRE_OPTIONS.map(({ value, label }) => [
    value,
    { variant: value, display: label },
  ]),
);

export type GenreKey = keyof typeof GENRE_MAPPING;

export interface WagerTokenConfig {
  symbol: string;
  network: string;
  contractId: string;
}

export interface WagerModalProps {
  wageringEnabled?: boolean;
  token?: WagerTokenConfig;
  maxWagerStroops?: bigint;
}

interface WagerConfirmationPayload {
  genre: string;
  difficulty: string;
  wagerAmount: string;
  stakeStroops: string;
  potentialWin: string;
  assetCode: string;
  network: string;
  contractId: string;
}

export function WagerModal({
  wageringEnabled,
  token,
  maxWagerStroops = MAX_WAGER_STROOPS,
}: WagerModalProps = {}) {
  const router = useRouter();
  const { isOpen, openModal, closeModal, modalType } = useModalStore();
  const stellarConfig = createConfig();
  const isWageringEnabled = wageringEnabled ?? stellarConfig.wageringEnabled;
  const activeAssetCode = token?.symbol ?? WAGER_ASSET_CODE;
  const activeNetwork = token?.network ?? stellarConfig.networkPassphrase;
  const activeContractId =
    token?.contractId ??
    (stellarConfig.lyricsflipEscrowContractId ||
      stellarConfig.lyricsflipContractId);

  const [stage, setStage] = useState<'form' | 'summary'>('form');
  const [confirmationPayload, setConfirmationPayload] =
    useState<WagerConfirmationPayload | null>(null);
  const [wagerDetails, setWagerDetails] = useState<WagerDetails>({
    genre: '',
    difficulty: 'medium',
    wagerAmount: '5',
    potentialWin: `5 ${activeAssetCode}`,
    stakeStroops: parseAmountToStroops(5).toString(),
    assetCode: activeAssetCode,
    network: activeNetwork,
    contractId: activeContractId,
  });
  const [formErrors, setFormErrors] = useState<{ [key: string]: string }>({});
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const startGame = useStore((state) => state.game.startGame);
  const isModalOpen = isOpen && modalType === 'wager';

  const { setup, account } = useStellar();
  const {
    formatted: walletBalanceFormatted,
    isBelowRequired,
  } = useXlmBalance();

  const invalidateConfirmation = () => {
    setConfirmationPayload(null);
    setStage('form');
  };

  const handleClose = () => {
    setConfirmationPayload(null);
    setStage('form');
    setFormErrors({});
    setSubmissionError(null);
    closeModal();
  };

  const handleWagerChange = (amountStr: string) => {
    const stakeStroops = parseAmountToStroops(amountStr);
    invalidateConfirmation();
    setWagerDetails((prev) => ({
      ...prev,
      wagerAmount: amountStr,
      stakeStroops: stakeStroops.toString(),
      potentialWin: `${stakeStroops > BigInt(0) ? formatAmount(stakeStroops) : '0'} ${activeAssetCode}`,
      assetCode: activeAssetCode,
      network: activeNetwork,
      contractId: activeContractId,
    }));
  };

  const validateForm = (): boolean => {
    const errors: { [key: string]: string } = {};

    if (!wagerDetails.genre) {
      errors.genre = 'Genre is required';
    } else if (!GENRE_MAPPING[wagerDetails.genre as GenreKey]) {
      errors.genre = 'Invalid genre selected';
    }

    if (!wagerDetails.difficulty) {
      errors.difficulty = 'Difficulty is required';
    }

    const stakeStroops = parseAmountToStroops(wagerDetails.wagerAmount);
    if (wagerDetails.wagerAmount.split('.')[1]?.length > STELLAR_DECIMALS) {
      errors.wagerAmount = `Wager amount supports up to ${STELLAR_DECIMALS} decimal places`;
    } else if (!wagerDetails.wagerAmount || stakeStroops <= BigInt(0)) {
      errors.wagerAmount = 'A positive wager amount is required';
    } else if (stakeStroops < MIN_WAGER_STROOPS) {
      errors.wagerAmount = `Minimum wager is ${formatAmount(MIN_WAGER_STROOPS)} ${activeAssetCode}`;
    } else if (stakeStroops > maxWagerStroops) {
      errors.wagerAmount = `Maximum wager is ${formatAmount(maxWagerStroops)} ${activeAssetCode}`;
    } else if (isBelowRequired(stakeStroops + MIN_FEE_STROOPS)) {
      errors.wagerAmount = `Insufficient balance: you need at least ${formatAmount(stakeStroops + MIN_FEE_STROOPS)} ${activeAssetCode} including transaction fees.`;
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleProceedToSummary = () => {
    if (validateForm()) {
      const stakeStroops = parseAmountToStroops(wagerDetails.wagerAmount);
      const formattedStake = formatAmount(stakeStroops);
      setConfirmationPayload({
        genre: wagerDetails.genre,
        difficulty: wagerDetails.difficulty,
        wagerAmount: wagerDetails.wagerAmount,
        stakeStroops: stakeStroops.toString(),
        potentialWin: `${formattedStake} ${activeAssetCode}`,
        assetCode: activeAssetCode,
        network: activeNetwork,
        contractId: activeContractId,
      });
      setStage('summary');
      setFormErrors({});
      setSubmissionError(null);
    }
  };

  const handleStartGame = async () => {
    setSubmissionError(null);
    setIsSubmitting(true);

    try {
      const currentStakeStroops = parseAmountToStroops(
        wagerDetails.wagerAmount,
      ).toString();
      const isPayloadFresh =
        confirmationPayload !== null &&
        confirmationPayload.wagerAmount === wagerDetails.wagerAmount &&
        confirmationPayload.stakeStroops === currentStakeStroops &&
        confirmationPayload.genre === wagerDetails.genre &&
        confirmationPayload.difficulty === wagerDetails.difficulty &&
        confirmationPayload.assetCode === activeAssetCode &&
        confirmationPayload.network === activeNetwork &&
        confirmationPayload.contractId === activeContractId;

      if (!isPayloadFresh) {
        invalidateConfirmation();
        setSubmissionError(
          'Wager details changed. Please review the updated summary before confirming.',
        );
        setIsSubmitting(false);
        return;
      }

      if (!account) {
        setSubmissionError('No account connected. Please connect your wallet.');
        setIsSubmitting(false);
        return;
      }

      if (!setup?.systemCalls) {
        setSubmissionError('Game system not initialized. Please try again.');
        setIsSubmitting(false);
        return;
      }

      const genreKey = confirmationPayload.genre as GenreKey;
      const genreInfo = GENRE_MAPPING[genreKey];

      if (!genreInfo) {
        setSubmissionError('Invalid genre selected.');
        setIsSubmitting(false);
        return;
      }

      const stakeStroops = BigInt(confirmationPayload.stakeStroops);
      if (stakeStroops < MIN_WAGER_STROOPS) {
        setSubmissionError(
          `Minimum wager is ${formatAmount(MIN_WAGER_STROOPS)} ${activeAssetCode}`,
        );
        setIsSubmitting(false);
        return;
      }

      if (isBelowRequired(stakeStroops + MIN_FEE_STROOPS)) {
        setSubmissionError(
          `Insufficient balance. You need at least ${formatAmount(stakeStroops + MIN_FEE_STROOPS)} ${activeAssetCode} for stake and network reserve.`,
        );
        setIsSubmitting(false);
        return;
      }

      // The solo round is created by the game page with `create_solo_round`
      // (one signature that also starts it and draws the first card, LF-297).
      // Start game in store with exact integer-converted stake units
      startGame({
        genre: confirmationPayload.genre,
        difficulty: confirmationPayload.difficulty,
        duration: '75s',
        odds: 1,
        wagerAmount: Number(formatAmount(stakeStroops).replace(/,/g, '')),
        stakeStroops: confirmationPayload.stakeStroops,
      });

      closeModal();
      router.push(`/single-player?genre=${genreInfo.variant}`);
      setWagerDetails({
        genre: '',
        difficulty: 'medium',
        wagerAmount: '5',
        potentialWin: `5 ${activeAssetCode}`,
        stakeStroops: parseAmountToStroops(5).toString(),
        assetCode: activeAssetCode,
        network: activeNetwork,
        contractId: activeContractId,
      });
      setConfirmationPayload(null);
      setStage('form');
    } catch (err) {
      console.error('Error creating round:', err);
      setSubmissionError(
        err instanceof Error
          ? err.message
          : 'Failed to create round. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentStakeStroops = parseAmountToStroops(wagerDetails.wagerAmount);
  const isBalanceInsufficient = isBelowRequired(
    currentStakeStroops + MIN_FEE_STROOPS,
  );

  const renderWagerForm = () => (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <label htmlFor="genre" className="text-sm font-medium">
          Genre
        </label>
        <Select
          value={wagerDetails.genre}
          onValueChange={(value) => {
            invalidateConfirmation();
            setWagerDetails((prev) => ({ ...prev, genre: value }));
          }}
        >
          <SelectTrigger className={formErrors.genre ? 'border-red-500' : ''}>
            <SelectValue placeholder="Select genre" />
          </SelectTrigger>
          <SelectContent>
            {GENRE_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {formErrors.genre && (
          <p className="text-red-500 text-xs">{formErrors.genre}</p>
        )}
      </div>

      <div className="grid gap-2">
        <label htmlFor="difficulty" className="text-sm font-medium">
          Difficulty Level
        </label>
        <Select
          value={wagerDetails.difficulty}
          onValueChange={(value) => {
            invalidateConfirmation();
            setWagerDetails((prev) => ({ ...prev, difficulty: value }));
          }}
        >
          <SelectTrigger
            className={formErrors.difficulty ? 'border-red-500' : ''}
          >
            <SelectValue placeholder="Select difficulty" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="easy">Easy (1x points)</SelectItem>
            <SelectItem value="medium">Medium (2x points)</SelectItem>
            <SelectItem value="hard">Hard (3x points)</SelectItem>
          </SelectContent>
        </Select>
        {formErrors.difficulty && (
          <p className="text-red-500 text-xs">{formErrors.difficulty}</p>
        )}
      </div>

      {/* Configured Round Parameters (Replaces unsupported duration and odds fields) */}
      <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1">
        <span className="font-semibold text-foreground">
          Configured Round Rules:
        </span>
        <div className="flex justify-between text-muted-foreground">
          <span>Cards per Round:</span>
          <span className="font-medium text-foreground">5 Questions</span>
        </div>
        <div className="flex justify-between text-muted-foreground">
          <span>Answer Window:</span>
          <span className="font-medium text-foreground">
            15s per Question (~75s total)
          </span>
        </div>
        <div className="flex justify-between text-muted-foreground">
          <span>Escrow Pot:</span>
          <span className="font-medium text-foreground">Winner takes all</span>
        </div>
      </div>

      {/* Escrow Deposit & Balance Section */}
      <div className="bg-muted/30 p-4 rounded-lg flex flex-col gap-3 border border-border">
        <div className="flex justify-between items-center text-xs">
          <span className="font-medium text-muted-foreground">
            Wallet Balance:
          </span>
          <span className="font-semibold text-primary">
            {walletBalanceFormatted ?? '0'} {activeAssetCode}
          </span>
        </div>

        <div className="flex justify-between items-center text-[11px] text-muted-foreground">
          <span>
            Min Wager: {formatAmount(MIN_WAGER_STROOPS)} {activeAssetCode}
          </span>
          <span>
            Max Wager: {formatAmount(maxWagerStroops)} {activeAssetCode}
          </span>
        </div>

        <div className="text-sm flex flex-col gap-2">
          <label className="text-sm font-medium" htmlFor="your-wager">
            Your Wager Stake
          </label>
          <div className="flex bg-background border border-input focus-within:ring-1 focus-within:ring-ring p-2 rounded-[4px] items-center">
            <Input
              type="number"
              min="1"
              max={formatAmount(maxWagerStroops).replace(/,/g, '')}
              step="0.1"
              name="your-wager"
              id="your-wager"
              value={wagerDetails.wagerAmount}
              aria-invalid={Boolean(formErrors.wagerAmount)}
              onChange={(e) => handleWagerChange(e.target.value)}
              className={`border-none shadow-none focus-visible:ring-0 ${formErrors.wagerAmount ? 'border-red-500' : ''}`}
              placeholder="e.g. 5"
            />
            <span className="text-xs font-semibold px-2 text-muted-foreground">
              {activeAssetCode}
            </span>
          </div>
          {formErrors.wagerAmount && (
            <p className="text-red-500 text-xs">{formErrors.wagerAmount}</p>
          )}
          {isBalanceInsufficient && !formErrors.wagerAmount && (
            <p className="text-amber-500 text-xs">
              Warning: Insufficient balance to cover stake and transaction fee
              reserve.
            </p>
          )}
        </div>
      </div>

      {submissionError && (
        <p className="text-red-500 text-sm mt-2">{submissionError}</p>
      )}
    </div>
  );

  const renderDisabledWagering = () => (
    <div className="space-y-4">
      <div
        role="status"
        className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300 space-y-2"
      >
        <p className="font-semibold">Wagering is currently disabled</p>
        <p className="text-xs">
          Escrow wagering is disabled in this environment&apos;s feature
          configuration. You can play Practice Mode for free without a wallet.
        </p>
      </div>
    </div>
  );

  const handleOpenPractice = () => {
    setConfirmationPayload(null);
    setStage('form');
    openModal('practice');
  };

  if (!isWageringEnabled) {
    return (
      <Modal
        isOpen={isModalOpen}
        onClose={handleClose}
        title="Wagering Unavailable"
        description="Escrow wagering is not enabled right now."
        primaryActionLabel="Play Practice Mode"
        onPrimaryAction={handleOpenPractice}
      >
        {renderDisabledWagering()}
      </Modal>
    );
  }

  return (
    <Modal
      isOpen={isModalOpen}
      onClose={handleClose}
      title={
        stage === 'form' ? 'Wager (Single Player)' : 'Escrow Deposit Summary'
      }
      description={
        stage === 'form'
          ? 'Select your genre, specify your stake to escrow in the contract, and answer questions before time runs out.'
          : undefined
      }
      primaryActionLabel={
        stage === 'form' ? 'Proceed to Summary' : undefined
      }
      onPrimaryAction={
        stage === 'form' ? handleProceedToSummary : undefined
      }
      footerContent={
        stage === 'summary' ? (
          <div className="flex w-full gap-3">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => {
                invalidateConfirmation();
                setSubmissionError(null);
              }}
              disabled={isSubmitting}
            >
              Back to Edit
            </Button>
            <Button
              type="button"
              variant="purple"
              className="flex-1"
              onClick={handleStartGame}
              disabled={isSubmitting || !confirmationPayload}
            >
              {isSubmitting
                ? 'Transferring to Escrow...'
                : 'Confirm & Deposit Stake'}
            </Button>
          </div>
        ) : undefined
      }
    >
      {stage === 'form' ? (
        renderWagerForm()
      ) : confirmationPayload ? (
        <div className="space-y-4">
          <WagerSummaryContent {...confirmationPayload} />
          {submissionError && (
            <p className="text-red-500 text-sm">{submissionError}</p>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
