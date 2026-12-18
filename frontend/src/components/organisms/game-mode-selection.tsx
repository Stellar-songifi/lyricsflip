'use client';

import { GameCard } from '../molecules/game-mode-card';
import { Button } from '@/components/atoms/button';
import { createConfig } from '@/lib/stellar/stellar-config';

const WAGER_MODES = new Set(['single-player', 'multi-player']);

export type GameOption = {
  id: string;
  title: string;
  description: string;
  icon: string;
  color: string;
  bgPattern: string;
  bgColor: string;
  borderColor: string;
};

const gameOptions: GameOption[] = [
  {
    id: 'quick-game',
    title: 'Quick Game',
    description: 'Jump straight in — no setup required. Guess lyrics across all genres and beat the clock.',
    icon: '/quick.svg',
    color: 'bg-[#9747FF]',
    bgPattern: '/cardline.svg',
    bgColor: 'bg-[#EDE9F2]',
    borderColor: 'border-[#E0D9E8]',
  },
  {
    id: 'single-player',
    title: 'Wager (Single Player)',
    description: 'Choose your genre, set a wager, and race solo to identify as many lyrics as possible.',
    icon: '/wagersingle.svg',
    color: 'bg-[#3F8AB6]',
    bgPattern: '/card2line.svg',
    bgColor: 'bg-[#E1EDF4]',
    borderColor: 'border-[#D2E4EF]',
  },
  {
    id: 'multi-player',
    title: 'Wager (Multi Player)',
    description: 'Create a round, invite friends, and compete head-to-head. Winner takes the pot.',
    icon: '/wagermulti.svg',
    color: 'bg-[#DF7A16]',
    bgPattern: '/card3line.svg',
    bgColor: 'bg-[#F6EDE5]',
    borderColor: 'border-[#EFE0D2]',
  },
  {
    id: 'challenge',
    title: 'Join a Challenge',
    description: 'Accept a challenge from a friend and go head-to-head to prove who knows more lyrics.',
    icon: '/join.svg',
    color: 'bg-[#7D1D3F]',
    bgPattern: '/card4line.svg',
    bgColor: 'bg-[#F2E6EA]',
    borderColor: 'border-[#EAD7DD]',
  },
];

export function GameOptions({
  onSelectGame,
  wageringEnabled,
}: {
  onSelectGame?: (gameId: string) => void;
  wageringEnabled?: boolean;
}) {
  const isWageringEnabled =
    wageringEnabled ?? createConfig().wageringEnabled;

  return (
    <div className="flex flex-col gap-5">
      {!isWageringEnabled && (
        <div
          role="status"
          className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300"
        >
          Wagering is currently disabled in this environment. You can still play
          Quick Game or Practice Mode below without a wallet.
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2 w-full">
        {gameOptions.map((game) => {
          const isWagerDisabled = !isWageringEnabled && WAGER_MODES.has(game.id);
          return (
            <GameCard
              key={game.id}
              game={game}
              disabled={isWagerDisabled}
              disabledReason={
                isWagerDisabled
                  ? 'Wagering is currently disabled. Try Practice Mode below.'
                  : undefined
              }
              onSelect={
                !isWagerDisabled && onSelectGame
                  ? () => onSelectGame(game.id)
                  : undefined
              }
            />
          );
        })}
      </div>

      {/* Practice mode CTA — no wallet required */}
      <div className="flex flex-col items-center gap-2 pt-2">
        <Button
          variant="outlinePurple"
          size="lg"
          onClick={() => onSelectGame?.('practice')}
          className="rounded-full px-8"
        >
          Try it — No Wallet Needed
        </Button>
        <p className="text-xs text-gray-400">
          Play 5 practice cards for free. Results are not recorded.
        </p>
      </div>
    </div>
  );
}
