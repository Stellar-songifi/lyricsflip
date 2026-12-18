'use client';

import Image from 'next/image';
import { cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/atoms/card';
import { GameOption } from '../organisms/game-mode-selection';

interface GameCardProps {
  game: GameOption;
  onSelect?: () => void;
  disabled?: boolean;
  disabledReason?: string;
}

export function GameCard({
  game,
  onSelect,
  disabled = false,
  disabledReason,
}: GameCardProps) {
  const { title, description, icon, color, bgPattern, bgColor, borderColor } =
    game;

  return (
    <Card
      aria-disabled={disabled || undefined}
      className={cn(
        'relative overflow-hidden px-5 py-5 lg:p-10 rounded-md border max-w-[20rem] mx-auto sm:max-w-none w-full',
        disabled
          ? 'opacity-65 cursor-not-allowed'
          : 'transition-transform hover:scale-[1.02] cursor-pointer',
        bgColor,
        borderColor,
      )}
      onClick={disabled ? undefined : onSelect}
    >
      <div className="absolute inset-0 z-0 ">
        <Image src={bgPattern} alt="" fill priority className="object-cover" />
      </div>
      <CardContent className="relative z-10 flex flex-col gap-5 p-0 lg:max-w-[21rem] lg:px-3">
        <div
          className={cn(
            'rounded-full w-12 h-12 items-center flex justify-center',
            color,
          )}
        >
          <Image
            src={icon}
            alt={title}
            width={24}
            height={24}
            priority
            className="object-cover"
          />
        </div>
        <div className="flex flex-col gap-1 ">
          <h3 className="text-darkgeist  font-sans text-sm md:text-xl font-semibold leading-[30px]">
            {title}
          </h3>
          <p className="text-darkgeist  font-sans text-xs md:text-sm font-normal leading-[26px]">
            {description}
          </p>
          {disabled && disabledReason && (
            <p className="text-xs font-medium text-amber-800 dark:text-amber-300 mt-1">
              {disabledReason}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
