import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToMany,
  OneToMany,
  JoinTable,
} from 'typeorm';
import { User } from '../../user/user.entity';
import { GameSession } from '../../game-session/game-session.entity';

/**
 * Published tie-resolution rule used when a match is finalized with
 * co-winners (more than one player sharing the top result).
 *
 * Rule (deterministic, documented in `Tournament.TIE_RESOLUTION_RULE`):
 *   1. If the match carries a `rematch` flag, the co-winners are ordered by
 *      their earliest recorded submission time (ascending) — the player who
 *      submitted first wins the tie.
 *   2. If submission times are missing or equal, the co-winners are ordered
 *      by their stable player id (lexicographic ascending) — the lowest id
 *      wins the tie.
 *
 * In every case exactly one player advances to the next stage.
 */
export interface MatchCompletionEvent {
  /** Identity of the match being finalized. Used to guard advancement. */
  matchId: string;
  /** Stage the match belongs to (0-based). */
  stage: number;
  /** Players that finished the match as co-winners (one or more). */
  winners: Array<{
    playerId: string;
    /** Optional earliest submission time for this player. */
    submittedAt?: Date | string | null;
  }>;
  /** When true, the tie is resolved by earliest submission time first. */
  rematch?: boolean;
}

export interface AdvancementResult {
  /** Whether this call actually advanced a player (false when idempotent). */
  advanced: boolean;
  /** The single player that occupies the next-stage slot. */
  winnerId: string | null;
  /** Stage the winner advanced into. */
  nextStage: number | null;
}

@Entity()
export class Tournament {
  /** Human-readable description of the published tie-resolution rule. */
  static readonly TIE_RESOLUTION_RULE =
    'Co-winners are resolved by earliest submission time, then by lowest player id. Exactly one player advances.';

  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column('timestamp')
  startTime: Date;

  @Column('timestamp')
  endTime: Date;

  @Column('json', { nullable: true })
  rules: Record<string, any>;

  @ManyToMany(() => User, { eager: true })
  @JoinTable()
  participants: User[];

  @OneToMany(() => GameSession, (gameSession) => gameSession.tournament)
  matches: GameSession[];

  /**
   * Ids of matches that have already been finalized and advanced.
   * Guards advancement by match identity so delivering the same completion
   * event twice is idempotent.
   */
  @Column('json', { nullable: true, default: () => "'[]'" })
  advancedMatchIds: string[];

  /**
   * Next-stage slots keyed by stage number. Each entry holds the single
   * winner advanced from the previous stage, guaranteeing one slot per
   * finalized match.
   */
  @Column('json', { nullable: true, default: () => "'{}'" })
  stageSlots: Record<string, string[]>;

  /**
   * Resolve co-winners to exactly one advancing player using the published
   * tie-resolution rule.
   */
  static resolveTie(
    winners: MatchCompletionEvent['winners'],
    rematch = false,
  ): string | null {
    if (!winners || winners.length === 0) {
      return null;
    }
    if (winners.length === 1) {
      return winners[0].playerId;
    }

    const toTime = (value?: Date | string | null): number => {
      if (value === null || value === undefined) {
        return Number.POSITIVE_INFINITY;
      }
      const time = value instanceof Date ? value.getTime() : Date.parse(value);
      return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
    };

    const sorted = [...winners].sort((a, b) => {
      if (rematch) {
        const timeDiff = toTime(a.submittedAt) - toTime(b.submittedAt);
        if (timeDiff !== 0) {
          return timeDiff;
        }
      }
      // Stable player-id ordering as the deterministic fallback.
      return a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;
    });

    return sorted[0].playerId;
  }

  /**
   * Finalize a match and advance exactly one winner into the next stage.
   *
   * Idempotent: guarded by `matchId`, so delivering the same completion
   * event twice produces a single slot for the winner in the next stage.
   */
  finalizeMatch(event: MatchCompletionEvent): AdvancementResult {
    if (!this.advancedMatchIds) {
      this.advancedMatchIds = [];
    }
    if (!this.stageSlots) {
      this.stageSlots = {};
    }

    const nextStage = event.stage + 1;

    // Guard advancement by match identity.
    if (this.advancedMatchIds.includes(event.matchId)) {
      const existing = this.stageSlots[String(nextStage)] ?? [];
      return {
        advanced: false,
        winnerId: existing.length > 0 ? existing[0] : null,
        nextStage,
      };
    }

    const winnerId = Tournament.resolveTie(event.winners, event.rematch);
    if (!winnerId) {
      return { advanced: false, winnerId: null, nextStage: null };
    }

    const key = String(nextStage);
    const slots = this.stageSlots[key] ?? [];
    // Exactly one slot for the winner of this match.
    if (!slots.includes(winnerId)) {
      slots.push(winnerId);
    }
    this.stageSlots[key] = slots;
    this.advancedMatchIds.push(event.matchId);

    return { advanced: true, winnerId, nextStage };
  }
}