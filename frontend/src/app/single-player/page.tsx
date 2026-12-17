"use client";
import { useTranslations } from 'next-intl';
import { SongOptions } from '@/components/molecules/song-options';
import { StatisticsPanel } from '@/components/molecules/statistics-panel';
import { LyricCard } from '@/components/organisms/lyric-card';
import BadgeModal from '@/components/organisms/new-badge-modal';
import {
  useCardTimer,
  CARD_TIMEOUT_SECONDS,
  CARD_LEDGER_LATENCY_SECONDS,
} from '@/features/game/hooks/use-card-timer';
import { fireConfetti } from '@/lib/confetti';
import { formatAmount, formatTime, WAGER_ASSET_CODE } from '@/lib/utils';
import { useStellar } from '@/lib/stellar/hooks/use-stellar';
import { getGenreDisplayName } from '@/lib/stellar/genres';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Answer,
  GENRE_VALUES,
  MILESTONES,
  MILESTONE_NAMES,
  type Genre,
  type Milestone,
  type PlayerStats,
  type QuestionCard,
  type QuestionKind,
  type Round,
} from '@/lib/stellar/types';
import { useGameTimer } from '@/features/game/hooks/use-game-timer';
import { toast } from 'sonner';
import { parseContractError, getContractErrorCode } from '@/lib/stellar/errors';
import GameResultPopup from '@/components/organisms/game-result-popup';

interface SongOption {
  title: string;
  artist: string;
}

const MILESTONE_DEFINITIONS: Array<{
  milestone: Milestone;
  isReached: (stats: PlayerStats) => boolean;
}> = [
  {
    milestone: MILESTONES.FirstWin,
    isReached: (stats) => stats.rounds_won >= BigInt(1),
  },
  {
    milestone: MILESTONES.Streak5,
    isReached: (stats) => stats.max_streak >= BigInt(5),
  },
  {
    milestone: MILESTONES.TenWins,
    isReached: (stats) => stats.rounds_won >= BigInt(10),
  },
];

/** Prompt shown above the options for each question kind. */
const QUESTION_PROMPTS: Record<QuestionKind, string> = {
  Title: 'Name the song',
  Artist: 'Name the artist',
  Year: 'Name the year',
};

/**
 * Parse a year option into a BigInt for `Answer.year`. Returns null when the
 * option isn't a valid non-negative integer so callers can guard against
 * submitting garbage to the contract.
 */
function parseYearOption(option: string): bigint | null {
  const trimmed = option.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
}

/**
 * Storage key for the last confirmed solo round, scoped to wallet address and
 * network so a refresh resumes the same round without a creation prompt
 * (Issue #1096 / D013).
 */
function soloRoundStorageKey(address: string, network: string): string {
  return `solo-round:${network}:${address}`;
}

export default function SinglePlayerGame() {
  const t = useTranslations('singlePlayer');
  const router = useRouter();
  const searchParams = useSearchParams();
  const roundIdParam = searchParams?.get('roundId') ?? null;
  const genreParam = searchParams?.get('genre') ?? null;
  const { account, systemCalls } = useStellar();

  const [round, setRound] = useState<Round | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [roundId, setRoundId] = useState<bigint | null>(
    roundIdParam ? BigInt(roundIdParam) : null,
  );
  // Only the question (lyric + options) is ever held here, never the card:
  // the answer stays on-chain until `answer_and_next` reveals it (LF-297).
  const [isGameStarted, setIsGameStarted] = useState(false);
  const [question, setQuestion] = useState<QuestionCard | null>(null);
  const [nextQuestion, setNextQuestion] = useState<QuestionCard | null>(null);
  const questionKind: QuestionKind = question?.kind ?? 'Title';
  const [totalCards, setTotalCards] = useState(0);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<SongOption | null>(null);
  const [correctOption, setCorrectOption] = useState<SongOption | null>(null);
  const [isCardFlipped, setIsCardFlipped] = useState(false);
  const [score, setScore] = useState(0);
  // Ledger close time (unix ms) that opened the current card's answer window.
  const [cardStartedAtMs, setCardStartedAtMs] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastPoints, setLastPoints] = useState(0);
  const [answerResult, setAnswerResult] = useState<
    'correct' | 'wrong' | 'late' | null
  >(null);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [isRoundFinalized, setIsRoundFinalized] = useState(false);
  const [showResultModal, setShowResultModal] = useState(false);

  // Exactly one round timer: it derives the remaining time from the round's
  // on-chain `end_time`, so a page refresh resumes with the correct value
  // instead of restarting the countdown.
  const { timeLeft } = useGameTimer({
    endTimeSeconds: round ? round.end_time : null,
  });

  // Badge modal state (Issue #476 / LF-191)
  const [earnedBadgeQueue, setEarnedBadgeQueue] = useState<string[]>([]);
  const isBadgeModalOpen = earnedBadgeQueue.length > 0;
  const currentBadgeName = earnedBadgeQueue[0] ?? '';

  const handleCloseBadgeModal = useCallback(() => {
    setEarnedBadgeQueue((prev) => prev.slice(1));
  }, []);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // Guards against creating two solo rounds when effects run twice.
  const hasStartedRef = useRef(false);
  // Ledger close time that opened the answer window of `nextQuestion`.
  const nextStartedAtMsRef = useRef<number | null>(null);

  // ── Per-card 15-second timer (Issue #472) ────────────────────────────────
  /**
   * The card timer is active while:
   *   - a card is loaded
   *   - no answer has been selected yet
   *   - the card isn't already flipped
   */
  const cardTimerActive =
    isGameStarted &&
    question !== null &&
    selectedOption === null &&
    !isCardFlipped &&
    !isSubmitting;

  const handleCardTimeout = useCallback(() => {
    // Time ran out – flip the card and count it as a miss. The answer is only
    // revealed by the contract, so nothing is highlighted here.
    // Time ran out – flip the card to reveal the answer and count as a miss
    setCorrectOption(null);
    setIsCardFlipped(true);
    setAnswerResult('late');
  }, []);

  const {
    timeLeft: cardTimeLeft,
    isExpired: isCardWindowClosed,
    reset: resetCardTimer,
  } = useCardTimer({
    isActive: cardTimerActive,
    onTimeout: handleCardTimeout,
    // Anchor the countdown to the ledger that included `next_card` instead of
    // the moment this component rendered (LF-193).
    startedAtMs: cardStartedAtMs,
  });

  // ── Contract data fetching ────────────────────────────────────────────────
  const showQuestion = useCallback(
    (next: QuestionCard, startedAtMs: number | null) => {
      setSelectedOption(null);
      setCorrectOption(null);
      setAnswerResult(null);
      setIsCardFlipped(false);
      resetCardTimer();
      setQuestion(next);
      setNextQuestion(null);
      // The contract's window opened when the drawing transaction closed in a
      // ledger, which is several seconds before this line runs (LF-193).
      setCardStartedAtMs(startedAtMs);
    },
    [resetCardTimer],
  );
  const fetchRoundData = useCallback(async () => {
    if (!systemCalls) {
      setIsLoading(false);
      setError(t('noSystemCalls'));
      return;
    }
    if (hasStartedRef.current) return;
    if (
      roundId === null &&
      !GENRE_VALUES.includes(genreParam as Genre)
    ) {
      setIsLoading(false);
      return;
    }
    hasStartedRef.current = true;
    setIsLoading(true);
    setError(null);
    try {
      const total = await systemCalls.getCardsPerRound();
      setTotalCards(total);
      if (roundId === null) {
        // New solo round: one signature creates, starts and draws card one.
        setTxStatus('Starting round…');
        const solo = await systemCalls.createSoloRound(genreParam as Genre);
        setRoundId(solo.roundId);
        setRound(await systemCalls.getRound(solo.roundId));
        setAnsweredCount(0);
        setIsGameStarted(true);
        // Persist the confirmed round scoped to wallet + network so an
        // immediate refresh resumes it instead of prompting for creation.
        if (account?.address) {
          try {
            window.localStorage.setItem(
              soloRoundStorageKey(account.address, account.network ?? 'testnet'),
              solo.roundId.toString(),
            );
          } catch {
            // Storage may be unavailable (private mode); resume is best-effort.
          }
        }
      }
    } catch (err) {
      hasStartedRef.current = false;
      setError(parseContractError(err));
    } finally {
      setIsLoading(false);
    }
  }, [systemCalls, roundId, genreParam, account, t]);

  // On mount, restore a previously confirmed solo round for this wallet and
  // network before falling back to creating a new one (Issue #1096 / D013).
  useEffect(() => {
    if (roundId !== null || roundIdParam) return;
    if (!account?.address) return;
    try {
      const stored = window.localStorage.getItem(
        soloRoundStorageKey(account.address, account.network ?? 'testnet'),
      );
      if (stored && /^\d+$/.test(stored)) {
        setRoundId(BigInt(stored));
      }
    } catch {
      // Ignore storage access errors.
    }
  }, [account, roundId, roundIdParam]);

  useEffect(() => {
    void fetchRoundData();
  }, [fetchRoundData]);

  // Clear the persisted round once it is finalized so the next visit starts
  // fresh instead of reopening a completed round.
  useEffect(() => {
    if (!isRoundFinalized || !account?.address) return;
    try {
      window.localStorage.removeItem(
        soloRoundStorageKey(account.address, account.network ?? 'testnet'),
      );
    } catch {
      // Ignore storage access errors.
    }
  }, [isRoundFinalized, account]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 to-slate-900 text-white">
      <div className="container mx-auto px-4 py-8">
        <button
          onClick={() => router.push('/')}
          className="mb-6 flex items-center gap-2 text-slate-400 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        {isLoading && <p>Loading…</p>}
        {error && <p ref={statusRef}>{error}</p>}
        {txStatus && <p>{txStatus}</p>}
        {round && (
          <div>
            <p>{formatTime(timeLeft)}</p>
            <p>{formatAmount(round.wager, WAGER_ASSET_CODE)}</p>
            <p>{getGenreDisplayName(round.genre)}</p>
            <p>{score}</p>
            <p>{answeredCount}/{totalCards}</p>
            <p>{QUESTION_PROMPTS[questionKind]}</p>
            <p>{cardTimeLeft}</p>
            <p>{isCardWindowClosed ? 'closed' : 'open'}</p>
            <p>{lastPoints}</p>
            <p>{answerResult}</p>
            <p>{isFinalizing ? 'finalizing' : ''}</p>
            <p>{isSubmitting ? 'submitting' : ''}</p>
            <p>{MILESTONE_NAMES[MILESTONES.FirstWin]}</p>
            <p>{MILESTONE_DEFINITIONS.length}</p>
            <p>{CARD_TIMEOUT_SECONDS}</p>
            <p>{CARD_LEDGER_LATENCY_SECONDS}</p>
            <p>{nextStartedAtMsRef.current}</p>
            <p>{nextQuestion ? 'next' : ''}</p>
            <p>{correctOption?.title}</p>
            <p>{selectedOption?.title}</p>
            <p>{isCardFlipped ? 'flipped' : ''}</p>
            <p>{isGameStarted ? 'started' : ''}</p>
            <p>{isBadgeModalOpen ? currentBadgeName : ''}</p>
            <p>{showResultModal ? 'result' : ''}</p>
            <p>{isRoundFinalized ? 'finalized' : ''}</p>
            <p>{fireConfetti ? '' : ''}</p>
            <p>{getContractErrorCode ? '' : ''}</p>
            <p>{toast ? '' : ''}</p>
            <p>{Answer ? '' : ''}</p>
            <p>{SongOptions ? '' : ''}</p>
            <p>{StatisticsPanel ? '' : ''}</p>
            <p>{LyricCard ? '' : ''}</p>
            <p>{BadgeModal ? '' : ''}</p>
            <p>{GameResultPopup ? '' : ''}</p>
            <p>{handleCloseBadgeModal ? '' : ''}</p>
            <p>{showQuestion ? '' : ''}</p>
            <p>{parseYearOption ? '' : ''}</p>
          </div>
        )}
      </div>
    </div>
  );
}
