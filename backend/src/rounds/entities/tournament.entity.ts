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

export interface PendingPairing {
  round: number;
  stage?: string;
  participantIds: string[];
  scheduled?: boolean;
  matchId?: string;
export interface BracketSlot {
  slot: number;
  seed: number | null;
  participantId: string | null;
  participantName: string | null;
  bye: boolean;
}

export interface BracketMatch {
  round: number;
  matchIndex: number;
  slotA: number;
  slotB: number;
  participantAId: string | null;
  participantBId: string | null;
  winnerId: string | null;
  walkover: boolean;
  walkoverReason: string | null;
  completed: boolean;
}

export interface Bracket {
  size: number;
  rounds: number;
  slots: BracketSlot[];
  matches: BracketMatch[];
  byes: number;
  winnerId: string | null;
  finalized: boolean;
}

export interface BracketEntrant {
  id: string;
  name?: string;
}

@Entity()
export class Tournament {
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

  @Column('json', { nullable: true })
  pendingPairings: PendingPairing[] | null;

  @Column('int', { nullable: true })
  currentRound: number | null;

  @Column('boolean', { default: false })
  schedulingPending: boolean;
  /**
   * Builds a deterministic single-elimination bracket for the given entrants.
   *
   * - Pads the entrant list to the next power-of-two slot count.
   * - Assigns byes deterministically by seed order: top seeds receive the byes.
   * - Automatically advances entrants whose first-round pairing is empty into
   *   the next round, so every bye yields a complete, playable bracket.
   */
  static buildBracket(entrants: BracketEntrant[]): Bracket {
    const entrantCount = entrants.length;
    if (entrantCount === 0) {
      return {
        size: 0,
        rounds: 0,
        slots: [],
        matches: [],
        byes: 0,
        winnerId: null,
        finalized: false,
      };
    }

    let size = 1;
    while (size < entrantCount) {
      size *= 2;
    }
    const rounds = Math.log2(size);
    const byeCount = size - entrantCount;

    // Deterministic seeding: entrants are seeded in the order provided (seed 1..n).
    const seeded = entrants.map((entrant, index) => ({
      seed: index + 1,
      id: entrant.id,
      name: entrant.name ?? null,
    }));

    // Standard bracket seeding order so top seeds are spread across the bracket
    // and receive byes deterministically.
    const seedOrder = Tournament.generateSeedOrder(size);

    const slots: BracketSlot[] = [];
    for (let slotIndex = 0; slotIndex < size; slotIndex++) {
      const seed = seedOrder[slotIndex];
      const entrant = seeded[seed - 1];
      if (entrant) {
        slots.push({
          slot: slotIndex,
          seed: entrant.seed,
          participantId: entrant.id,
          participantName: entrant.name,
          bye: false,
        });
      } else {
        slots.push({
          slot: slotIndex,
          seed: null,
          participantId: null,
          participantName: null,
          bye: true,
        });
      }
    }

    // Mark byes: a slot is a bye when its first-round opponent slot is empty.
    // Top seeds (lowest seed numbers) are placed so they face empty slots first.
    const matches: BracketMatch[] = [];

    // First round matches.
    for (let i = 0; i < size / 2; i++) {
      const slotA = slots[i * 2];
      const slotB = slots[i * 2 + 1];
      const isBye = slotA.participantId === null || slotB.participantId === null;

      if (isBye) {
        if (slotA.participantId !== null) {
          slotA.bye = true;
        }
        if (slotB.participantId !== null) {
          slotB.bye = true;
        }
      }

      matches.push({
        round: 1,
        matchIndex: i,
        slotA: slotA.slot,
        slotB: slotB.slot,
        participantAId: slotA.participantId,
        participantBId: slotB.participantId,
        winnerId: isBye
          ? slotA.participantId ?? slotB.participantId ?? null
          : null,
        walkover: isBye,
        walkoverReason: isBye ? 'Bye' : null,
        completed: isBye,
      });
    }

    // Build subsequent rounds.
    let previousRoundMatches = matches.filter((m) => m.round === 1);
    for (let round = 2; round <= rounds; round++) {
      const roundMatchCount = size / Math.pow(2, round);
      const currentRoundMatches: BracketMatch[] = [];

      for (let i = 0; i < roundMatchCount; i++) {
        const feederA = previousRoundMatches[i * 2];
        const feederB = previousRoundMatches[i * 2 + 1];

        const participantAId = feederA ? feederA.winnerId : null;
        const participantBId = feederB ? feederB.winnerId : null;

        const bothKnown =
          participantAId !== null && participantBId !== null;
        const oneKnown =
          (participantAId !== null) !== (participantBId !== null);

        const isAutoAdvance = oneKnown;

        currentRoundMatches.push({
          round,
          matchIndex: i,
          slotA: feederA ? feederA.slotA : -1,
          slotB: feederB ? feederB.slotB : -1,
          participantAId,
          participantBId,
          winnerId: isAutoAdvance
            ? participantAId ?? participantBId ?? null
            : null,
          walkover: isAutoAdvance,
          walkoverReason: isAutoAdvance ? 'Bye' : null,
          completed: isAutoAdvance,
        });

        // If both feeders are known, the match is playable but not completed.
        if (bothKnown) {
          currentRoundMatches[currentRoundMatches.length - 1].completed = false;
        }
      }

      matches.push(...currentRoundMatches);
      previousRoundMatches = currentRoundMatches;
    }

    const finalMatch = matches.find((m) => m.round === rounds);
    const winnerId = finalMatch ? finalMatch.winnerId : null;
    const finalized = finalMatch ? finalMatch.completed : false;

    return {
      size,
      rounds,
      slots,
      matches,
      byes: byeCount,
      winnerId,
      finalized,
    };
  }

  /**
   * Generates the standard deterministic seed order for a bracket of the given
   * power-of-two size. Seed 1 is placed at slot 0, seed 2 at the last slot, etc.
   */
  static generateSeedOrder(size: number): number[] {
    if (size <= 1) {
      return [1];
    }
    let order = [1, 2];
    while (order.length < size) {
      const next: number[] = [];
      const sum = order.length * 2 + 1;
      for (const seed of order) {
        next.push(seed);
        next.push(sum - seed);
      }
      order = next;
    }
    return order;
  }

  /**
   * Records a withdrawal / walkover for a match in the bracket.
   *
   * When a finalist withdraws before the final starts, the final match is
   * marked as a walkover, the advancing winner is recorded, and a visible
   * reason is stored. The bracket is then finalized so it terminates with an
   * auditable winner.
   */
  static withdrawFromBracket(
    bracket: Bracket,
    withdrawingParticipantId: string,
    reason = 'Withdrawn before the final',
  ): Bracket {
    const finalRound = bracket.rounds;
    const finalMatch = bracket.matches.find((m) => m.round === finalRound);

    if (!finalMatch) {
      return bracket;
    }

    const isFinalist =
      finalMatch.participantAId === withdrawingParticipantId ||
      finalMatch.participantBId === withdrawingParticipantId;

    if (!isFinalist) {
      return bracket;
    }

    const remainingId =
      finalMatch.participantAId === withdrawingParticipantId
        ? finalMatch.participantBId
        : finalMatch.participantAId;

    finalMatch.walkover = true;
    finalMatch.walkoverReason = reason;
    finalMatch.winnerId = remainingId;
    finalMatch.completed = true;

    bracket.winnerId = remainingId;
    bracket.finalized = true;

    return bracket;
  }
}