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

/**
 * Contract error codes that mean the selected genre does not have enough
 * playable cards to start a solo round (Issue #1097 / D014).
 */
const INSUFFICIENT_CARDS_ERROR_CODES = new Set([
  'InsufficientCards',
  'NotEnoughCards',
  'EmptyGenre',
  'NoCards',
]);

/**
 * Detect whether a solo round creation failure is caused by the chosen genre
 * lacking enough playable cards, so we can surface an actionable selection
 * error instead of a generic failure.
 */
function isInsufficientCardsError(err: unknown): boolean {
  const code = getContractErrorCode(err);
  if (code && INSUFFICIENT_CARDS_ERROR_CODES.has(code)) return true;
  const parsed = parseContractError(err);
  const message = (parsed?.message ?? '').toLowerCase();
  return (
    message.includes('not enough cards') ||
    message.includes('insufficient cards') ||
    message.includes('empty genre') ||
    message.includes('no cards')
  );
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
  // Tracks the wallet address that owns the current solo session so pending
  // card requests from a previous account can be discarded after a switch
  // (Issue #1098 / D015).
  const sessionAddressRef = useRef<string | null>(account ?? null);
  // Monotonic token bumped on every account switch; async responses capture
  // the token at request time and are ignored if it has since changed.
  const sessionTokenRef = useRef(0);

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

  // ── Account switch isolation (Issue #1098 / D015) ─────────────────────────
  // When the wallet address changes, invalidate any in-flight card requests
  // and clear all session state so the new player never sees controls or
  // results belonging to the previous address.
  useEffect(() => {
    const nextAddress = account ?? null;
    if (sessionAddressRef.current === nextAddress) return;
    sessionAddressRef.current = nextAddress;
    sessionTokenRef.current += 1;
    hasStartedRef.current = false;
    nextStartedAtMsRef.current = null;
    setRound(null);
    setRoundId(roundIdParam ? BigInt(roundIdParam) : null);
    setIsLoading(true);
    setError(null);
    setIsGameStarted(false);
    setQuestion(null);
    setNextQuestion(null);
    setTotalCards(0);
    setAnsweredCount(0);
    setTxStatus(null);
    setSelectedOption(null);
    setCorrectOption(null);
    setIsCardFlipped(false);
    setScore(0);
    setCardStartedAtMs(null);
    setIsSubmitting(false);
    setLastPoints(0);
    setAnswerResult(null);
    setIsFinalizing(false);
    setIsRoundFinalized(false);
    setShowResultModal(false);
    setEarnedBadgeQueue([]);
  }, [account, roundIdParam]);

  // ── Contract data fetching ────────────────────────────────────────────────
  const showQuestion = useCallback(
    (next: QuestionCard, startedAtMs: number | null) => {
      setSelectedOption(null);
      setCorrectOption(null);
      setAnswerRes

/* … truncated 4755 chars — edit only what you need near the top … */
